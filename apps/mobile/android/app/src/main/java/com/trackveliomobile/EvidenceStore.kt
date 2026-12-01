package com.trackveliomobile

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONObject
import java.io.File
import java.util.UUID

internal class EvidenceStore(private val context: Context) :
    SQLiteOpenHelper(context, "trackvelio-outbox.db", null, 1) {
    data class Counts(val pending: Int, val failed: Int)

    private val folder = File(context.filesDir, "outbox")

    override fun onCreate(db: SQLiteDatabase) = db.execSQL("""
        CREATE TABLE evidence (
            id TEXT NOT NULL PRIMARY KEY, scope TEXT NOT NULL, race TEXT NOT NULL,
            payload TEXT NOT NULL, stage TEXT NOT NULL DEFAULT 'event', queued_at INTEGER NOT NULL
        )
    """.trimIndent())

    override fun onUpgrade(db: SQLiteDatabase, previous: Int, current: Int) {
        error("An offline evidence migration is required.")
    }

    fun enqueue(scope: String, race: String, id: String, payload: String, imagePath: String) {
        val image = File(imagePath).canonicalFile
        require(image.path.startsWith(context.cacheDir.canonicalPath + File.separator))
        require(image.isFile && image.length() in 1..5L * 1024 * 1024)
        val name = UUID.fromString(id).toString()
        require(name == id && JSONObject(payload).getString("id") == id)
        folder.mkdirs()
        val target = File(folder, "$name.jpg")
        val db = writableDatabase
        db.beginTransaction()
        var copied = false
        var committed = false
        try {
            check(!target.exists())
            val used = folder.listFiles().orEmpty().sumOf { it.length() }
            check(used + image.length() <= 50L * 1024 * 1024)
            copied = true
            image.copyTo(target)
            db.insertOrThrow("evidence", null, ContentValues().apply {
                put("id", id)
                put("scope", scope)
                put("race", race)
                put("payload", payload)
                put("queued_at", System.currentTimeMillis())
            })
            db.setTransactionSuccessful()
            committed = true
        } finally {
            db.endTransaction()
            if (committed) image.delete()
            else if (copied) target.delete()
        }
    }

    fun next(scope: String): String? = readableDatabase.rawQuery(
        "SELECT id, race, payload, stage FROM evidence WHERE scope = ? AND stage != 'failed' ORDER BY queued_at LIMIT 1",
        arrayOf(scope),
    ).use { rows ->
        if (!rows.moveToFirst()) return@use null
        JSONObject().put("id", rows.getString(0)).put("race", rows.getString(1))
            .put("payload", JSONObject(rows.getString(2))).put("stage", rows.getString(3))
            .put("photo", File(folder, "${rows.getString(0)}.jpg").absolutePath).toString()
    }

    fun mark(scope: String, id: String, stage: String) {
        val args = arrayOf(scope, id)
        when (stage) {
            "confirmed" -> {
                if (writableDatabase.delete("evidence", "scope = ? AND id = ? AND stage = 'photo'", args) == 1) {
                    File(folder, "$id.jpg").delete()
                }
            }
            "photo", "failed" -> writableDatabase.update("evidence", ContentValues().apply {
                put("stage", stage)
            }, "scope = ? AND id = ?", args)
            else -> error("Invalid evidence state.")
        }
    }

    fun counts(scope: String): Counts = readableDatabase.rawQuery(
        "SELECT COUNT(*), COUNT(CASE WHEN stage = 'failed' THEN 1 END) FROM evidence WHERE scope = ?",
        arrayOf(scope),
    ).use { rows ->
        rows.moveToFirst()
        val failed = rows.getInt(1)
        Counts(pending = rows.getInt(0) - failed, failed = failed)
    }

    fun retryFailed(scope: String) {
        // Retrying the original event ID is safe even if only its photo was rejected.
        writableDatabase.update("evidence", ContentValues().apply { put("stage", "event") },
            "scope = ? AND stage = 'failed'", arrayOf(scope))
    }
}
