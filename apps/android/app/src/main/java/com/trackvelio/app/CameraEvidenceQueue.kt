package com.trackvelio.app

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import kotlin.random.Random

internal data class NativeEvidenceSummary(val pending: Int, val failed: Int)

internal class CameraEvidenceQueue(context: Context) : SQLiteOpenHelper(context, "trackvelio-evidence.db", null, 1) {
    companion object {
        private var instance: CameraEvidenceQueue? = null

        @Synchronized
        fun get(context: Context): CameraEvidenceQueue = instance ?: CameraEvidenceQueue(context.applicationContext)
            .also { instance = it }
    }

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE evidence (
                id TEXT PRIMARY KEY, session_id TEXT NOT NULL, device_id TEXT NOT NULL, race_id TEXT NOT NULL,
                payload TEXT NOT NULL, photo BLOB, created_at INTEGER NOT NULL,
                event_status TEXT NOT NULL DEFAULT 'pending', photo_status TEXT NOT NULL DEFAULT 'pending',
                attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, error TEXT
            )
        """.trimIndent())
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) =
        error("An explicit evidence storage migration is required.")

    fun enqueue(grant: CameraGrant, raceId: String, event: JSONObject, photo: ByteArray) {
        require(photo.size in 1..1_048_576) { "Use a sample photo no larger than 1 MiB." }
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.rawQuery("SELECT COUNT(*), COALESCE(SUM(LENGTH(photo)), 0) FROM evidence", null).use { usage ->
                usage.moveToFirst()
                if (usage.getInt(0) >= 500) {
                    val retired = db.delete("evidence", """
                        id = (SELECT id FROM evidence WHERE photo_status = 'acknowledged' ORDER BY created_at LIMIT 1)
                    """.trimIndent(), null)
                    check(retired == 1) { "The queue is full. Sync existing evidence first." }
                }
                check(usage.getLong(1) + photo.size <= 50L * 1024 * 1024) { "Local photo storage is full." }
            }
            db.insertOrThrow("evidence", null, ContentValues().apply {
                put("id", event.getString("id"))
                put("session_id", grant.activeSessionId)
                put("device_id", grant.deviceId)
                put("race_id", raceId)
                put("payload", event.toString())
                put("photo", photo)
                put("created_at", System.currentTimeMillis())
            })
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun summary(grant: CameraGrant): NativeEvidenceSummary = readableDatabase.rawQuery("""
        SELECT COUNT(*), COUNT(CASE WHEN event_status = 'failed' OR photo_status = 'failed' THEN 1 END)
        FROM evidence WHERE session_id = ? AND device_id = ? AND photo_status != 'acknowledged'
    """.trimIndent(), arrayOf(grant.activeSessionId, grant.deviceId)).use {
        it.moveToFirst()
        NativeEvidenceSummary(it.getInt(0), it.getInt(1))
    }

    fun retry(grant: CameraGrant) {
        writableDatabase.execSQL("""
            UPDATE evidence SET event_status = CASE WHEN event_status = 'failed' THEN 'pending' ELSE event_status END,
              photo_status = CASE WHEN photo_status = 'failed' THEN 'pending' ELSE photo_status END,
              attempts = 0, due = 0, error = NULL
            WHERE session_id = ? AND device_id = ? AND (event_status = 'failed' OR photo_status = 'failed')
        """.trimIndent(), arrayOf(grant.activeSessionId, grant.deviceId))
    }

    private data class Transfer(
        val id: String, val race: String, val payload: String, val image: ByteArray,
        val stage: String, val attempts: Int, val lease: Long,
    )

    private fun claim(grant: CameraGrant): Transfer? {
        val db = writableDatabase
        val now = System.currentTimeMillis()
        db.beginTransaction()
        try {
            val row = db.rawQuery("""
                SELECT id, race_id, payload, photo, event_status, attempts
                FROM evidence WHERE session_id = ? AND device_id = ? AND due <= ?
                    AND (event_status IN ('pending', 'uploading') OR
                         (event_status = 'acknowledged' AND photo_status IN ('pending', 'uploading')))
                ORDER BY created_at LIMIT 1
            """.trimIndent(), arrayOf(grant.activeSessionId, grant.deviceId, now.toString())).use {
                if (!it.moveToFirst()) null else Transfer(it.getString(0), it.getString(1), it.getString(2),
                    it.getBlob(3), if (it.getString(4) == "acknowledged") "photo_status" else "event_status",
                    it.getInt(5) + 1, now + 20_000)
            }
            if (row != null) {
                db.update("evidence", ContentValues().apply {
                    put(row.stage, if (row.attempts > 5) "failed" else "uploading")
                    put("attempts", row.attempts)
                    put("due", row.lease)
                }, "id = ?", arrayOf(row.id))
            }
            db.setTransactionSuccessful()
            return row?.takeIf { it.attempts <= 5 }
        } finally {
            db.endTransaction()
        }
    }

    suspend fun syncNext(grant: CameraGrant): Boolean {
        val row = claim(grant) ?: return false
        try {
            val photoStage = row.stage == "photo_status"
            val receipt = if (photoStage) PairingApi.snapshot(grant, row.race, row.id, row.image)
                else PairingApi.crossing(grant, row.race, JSONObject(row.payload))
            check(receipt.optString("id") == row.id && receipt.optString("camera_id") == grant.deviceId &&
                receipt.optString("race_id") == row.race && (!photoStage || receipt.optBoolean("snapshot_available"))) {
                "The server receipt did not match this evidence."
            }
            update(row, ContentValues().apply {
                put(row.stage, "acknowledged")
                put("attempts", 0)
                put("due", 0)
                putNull("error")
                if (photoStage) putNull("photo")
            })
        } catch (cancelled: CancellationException) {
            update(row, ContentValues().apply {
                put(row.stage, "pending")
                put("attempts", row.attempts - 1)
                put("due", 0)
            })
            throw cancelled
        } catch (failure: Exception) {
            val status = (failure as? PairingFailure)?.status
            val permanent = status != null && status in 400..499 && status !in listOf(408, 429)
            update(row, ContentValues().apply {
                put(row.stage, if (permanent || row.attempts >= 5) "failed" else "pending")
                put("due", System.currentTimeMillis() + (1000L shl (row.attempts - 1)) + Random.nextLong(500))
                put("error", failure.message)
            })
        }
        return true
    }

    private fun update(row: Transfer, changes: ContentValues) {
        writableDatabase.update("evidence", changes, "id = ? AND due = ?", arrayOf(row.id, row.lease.toString()))
    }
}
