package com.trackvelio.app

import android.content.Context
import androidx.room.*
import androidx.room.migration.Migration
import androidx.sqlite.db.SupportSQLiteDatabase
import kotlinx.coroutines.CancellationException
import org.json.JSONObject
import java.io.File
import java.util.UUID
import kotlin.random.Random

@Entity(tableName = "evidence")
internal data class EvidenceRow(
    @PrimaryKey val id: String,
    @ColumnInfo(name = "session_id") val sessionId: String,
    @ColumnInfo(name = "device_id") val deviceId: String,
    @ColumnInfo(name = "race_id") val raceId: String,
    val payload: String,
    val photo: ByteArray? = null,
    @ColumnInfo(name = "photo_path") val photoPath: String? = null,
    @ColumnInfo(name = "created_at") val createdAt: Long,
    @ColumnInfo(name = "event_status", defaultValue = "'pending'") val eventStatus: String = "pending",
    @ColumnInfo(name = "photo_status", defaultValue = "'pending'") val photoStatus: String = "pending",
    @ColumnInfo(defaultValue = "0") val attempts: Int = 0,
    @ColumnInfo(defaultValue = "0") val due: Long = 0,
    val error: String? = null,
)

internal data class NativeEvidenceSummary(val pending: Int = 0, val failed: Int = 0)

@Dao
internal interface EvidenceDao {
    @Insert suspend fun insert(row: EvidenceRow)
    @Query("SELECT COUNT(*) FROM evidence") suspend fun count(): Int
    @Query("SELECT COALESCE(SUM(LENGTH(photo)), 0) FROM evidence") suspend fun legacyBytes(): Long
    @Query("DELETE FROM evidence WHERE id = (SELECT id FROM evidence WHERE photo_status = 'acknowledged' ORDER BY created_at LIMIT 1)")
    suspend fun retireAcknowledged(): Int

    @Query("""
        SELECT COUNT(*) AS pending, COUNT(CASE WHEN event_status = 'failed' OR photo_status = 'failed' THEN 1 END) AS failed
        FROM evidence WHERE session_id = :session AND device_id = :device AND photo_status != 'acknowledged'
    """)
    suspend fun summary(session: String, device: String): NativeEvidenceSummary

    @Query("""
        UPDATE evidence SET event_status = CASE WHEN event_status = 'failed' THEN 'pending' ELSE event_status END,
          photo_status = CASE WHEN photo_status = 'failed' THEN 'pending' ELSE photo_status END,
          attempts = 0, due = 0, error = NULL
        WHERE session_id = :session AND device_id = :device AND (event_status = 'failed' OR photo_status = 'failed')
    """)
    suspend fun retry(session: String, device: String)

    @Query("""
        SELECT * FROM evidence WHERE session_id = :session AND device_id = :device AND due <= :now
          AND (event_status IN ('pending', 'uploading') OR
               (event_status = 'acknowledged' AND photo_status IN ('pending', 'uploading')))
        ORDER BY created_at LIMIT 1
    """)
    suspend fun next(session: String, device: String, now: Long): EvidenceRow?

    @Query("""
        UPDATE evidence SET event_status = :event, photo_status = :photo, attempts = :attempts, due = :due,
          error = :error, photo = CASE WHEN :release THEN NULL ELSE photo END,
          photo_path = CASE WHEN :release THEN NULL ELSE photo_path END
        WHERE id = :id AND due = :expected
    """)
    suspend fun transfer(id: String, expected: Long, event: String, photo: String,
                         attempts: Int, due: Long, error: String?, release: Boolean = false): Int
}

@Database(entities = [EvidenceRow::class], version = 2, exportSchema = false)
internal abstract class EvidenceDatabase : RoomDatabase() { abstract fun evidence(): EvidenceDao }

private val SQL_TO_ROOM = object : Migration(1, 2) {
    override fun migrate(db: SupportSQLiteDatabase) {
        db.execSQL("""
            CREATE TABLE evidence_v2 (
                id TEXT NOT NULL PRIMARY KEY, session_id TEXT NOT NULL, device_id TEXT NOT NULL,
                race_id TEXT NOT NULL, payload TEXT NOT NULL, photo BLOB, photo_path TEXT, created_at INTEGER NOT NULL,
                event_status TEXT NOT NULL DEFAULT 'pending', photo_status TEXT NOT NULL DEFAULT 'pending',
                attempts INTEGER NOT NULL DEFAULT 0, due INTEGER NOT NULL DEFAULT 0, error TEXT
            )
        """.trimIndent())
        db.execSQL("""
            INSERT INTO evidence_v2 (id,session_id,device_id,race_id,payload,photo,created_at,event_status,photo_status,attempts,due,error)
            SELECT id,session_id,device_id,race_id,payload,photo,created_at,event_status,photo_status,attempts,due,error FROM evidence
        """.trimIndent())
        db.execSQL("DROP TABLE evidence")
        db.execSQL("ALTER TABLE evidence_v2 RENAME TO evidence")
    }
}

internal class CameraEvidenceQueue private constructor(context: Context) {
    private val folder = File(context.filesDir, "evidence-outbox")
    private val database = Room.databaseBuilder(context, EvidenceDatabase::class.java, "trackvelio-evidence.db")
        .addMigrations(SQL_TO_ROOM).build()
    private val dao = database.evidence()

    suspend fun enqueue(grant: CameraGrant, raceId: String, event: JSONObject, savedFrame: File) {
        val id = UUID.fromString(event.getString("id")).toString()
        val bytes = savedFrame.length()
        require(bytes in 1..5L * 1024 * 1024) { "Use a saved JPEG no larger than 5 MiB." }
        folder.mkdirs()
        val stored = File(folder, "$id.jpg")
        var copied = false
        try {
            database.withTransaction {
                if (dao.count() >= 500) check(dao.retireAcknowledged() == 1) {
                    "The queue is full. Sync existing evidence first."
                }
                val used = folder.listFiles().orEmpty().sumOf { it.length() } + dao.legacyBytes()
                check(used + bytes <= 50L * 1024 * 1024) { "Local photo storage is full." }
                check(!stored.exists()) { "This observation is already saved." }
                copied = true
                savedFrame.copyTo(stored)
                dao.insert(EvidenceRow(id, grant.activeSessionId, grant.deviceId, raceId, event.toString(),
                    photoPath = stored.name, createdAt = System.currentTimeMillis()))
            }
        } catch (failure: Exception) {
            if (copied) stored.delete()
            throw failure
        }
    }

    suspend fun summary(grant: CameraGrant) = dao.summary(grant.activeSessionId, grant.deviceId)
    suspend fun retry(grant: CameraGrant) = dao.retry(grant.activeSessionId, grant.deviceId)

    suspend fun syncNext(grant: CameraGrant): Boolean {
        val now = System.currentTimeMillis()
        val row = database.withTransaction {
            val current = dao.next(grant.activeSessionId, grant.deviceId, now) ?: return@withTransaction null
            val photoStage = current.eventStatus == "acknowledged"
            val status = if (current.attempts >= 5) "failed" else "uploading"
            val leased = current.copy(
                eventStatus = if (photoStage) current.eventStatus else status,
                photoStatus = if (photoStage) status else current.photoStatus,
                attempts = current.attempts + 1, due = now + 20_000,
            )
            dao.transfer(current.id, current.due, leased.eventStatus, leased.photoStatus, leased.attempts,
                leased.due, if (status == "failed") "The last upload was interrupted." else current.error)
            leased.takeIf { status == "uploading" }
        } ?: return false
        val photoStage = row.eventStatus == "acknowledged"
        val file = row.photoPath?.let { File(folder, File(it).name) }
        try {
            val receipt = if (photoStage) PairingApi.snapshot(grant, row.raceId, row.id, file, row.photo)
                else PairingApi.crossing(grant, row.raceId, JSONObject(row.payload))
            check(receipt.optString("id") == row.id && receipt.optString("camera_id") == grant.deviceId &&
                receipt.optString("race_id") == row.raceId && (!photoStage || receipt.optBoolean("snapshot_available"))) {
                "The server receipt did not match this observation."
            }
            val confirmed = dao.transfer(row.id, row.due, "acknowledged",
                if (photoStage) "acknowledged" else "pending", 0, 0, null, photoStage)
            if (photoStage && confirmed == 1) file?.delete()
        } catch (cancelled: CancellationException) {
            // A retry after the lease expires keeps the same ID and bytes.
            throw cancelled
        } catch (failure: Exception) {
            val status = (failure as? PairingFailure)?.status
            val permanent = status != null && status in 400..499 && status !in listOf(408, 429)
            val next = if (permanent || row.attempts >= 5) "failed" else "pending"
            val due = System.currentTimeMillis() + (1000L shl (row.attempts - 1)) + Random.nextLong(500)
            dao.transfer(row.id, row.due, if (photoStage) "acknowledged" else next,
                if (photoStage) next else "pending", row.attempts, due, failure.message)
        }
        return true
    }

    companion object {
        private var instance: CameraEvidenceQueue? = null
        @Synchronized
        fun get(context: Context) = instance ?: CameraEvidenceQueue(context.applicationContext).also { instance = it }
    }
}
