package com.trackvelio.app

import android.graphics.ImageFormat
import android.graphics.Rect
import android.graphics.YuvImage
import android.media.ExifInterface
import androidx.camera.core.ImageProxy
import java.io.File

internal data class FrameStamp(
    val sensorNs: Long,
    val deliveredNs: Long,
    val captureElapsedNs: Long,
    val width: Int,
    val height: Int,
    val rotation: Int,
    val sequence: Long,
    val realtimeSensor: Boolean,
)

internal data class BufferedFrame(val stamp: FrameStamp, val nv21: ByteArray)

internal class CameraFrames {
    private class Slot(val bytes: ByteArray, var stamp: FrameStamp? = null)
    private var slots = emptyArray<Slot>()
    private var next = 0
    private var lastSample = Long.MIN_VALUE

    @Synchronized
    fun retain(image: ImageProxy, stamp: FrameStamp) {
        if (lastSample != Long.MIN_VALUE && stamp.deliveredNs - lastSample < 66_000_000L) return
        val width = stamp.width
        val height = stamp.height
        if (width % 2 != 0 || height % 2 != 0 || image.planes.size != 3) return
        val size = width.toLong() * height * 3 / 2
        if (size !in 1L..MAX_BYTES.toLong()) return
        if (slots.firstOrNull()?.bytes?.size != size.toInt()) {
            slots = Array(minOf(6, MAX_BYTES / size.toInt())) { Slot(ByteArray(size.toInt())) }
            next = 0
        }
        val slot = slots[next]
        slot.stamp = null
        copyNv21(image, slot.bytes)
        slot.stamp = stamp
        next = (next + 1) % slots.size
        lastSample = stamp.deliveredNs
    }

    @Synchronized
    fun clear() {
        slots = emptyArray()
        next = 0
        lastSample = Long.MIN_VALUE
    }

    @Synchronized
    fun bytesHeld(): Int = slots.sumOf { it.bytes.size }

    // Readers own one copy and can process it after CameraX has released the ImageProxy.
    @Synchronized
    fun copyLatest(afterSequence: Long = 0): BufferedFrame? {
        val slot = slots.maxByOrNull { it.stamp?.sequence ?: 0 } ?: return null
        val stamp = slot.stamp?.takeIf { it.sequence > afterSequence } ?: return null
        return BufferedFrame(stamp, slot.bytes.copyOf())
    }

    fun saveLatest(file: File): FrameStamp {
        val (stamp, pixels) = copyLatest() ?: error("Wait for a camera frame before saving.")
        file.parentFile?.mkdirs()
        try {
            file.outputStream().buffered().use { output ->
                val yuv = YuvImage(pixels, ImageFormat.NV21, stamp.width, stamp.height, null)
                check(yuv.compressToJpeg(Rect(0, 0, stamp.width, stamp.height), 88, output)) {
                    "The frame could not be saved."
                }
            }
            val orientation = when (stamp.rotation) {
                90 -> ExifInterface.ORIENTATION_ROTATE_90
                180 -> ExifInterface.ORIENTATION_ROTATE_180
                270 -> ExifInterface.ORIENTATION_ROTATE_270
                else -> ExifInterface.ORIENTATION_NORMAL
            }
            ExifInterface(file.absolutePath).apply {
                setAttribute(ExifInterface.TAG_ORIENTATION, orientation.toString())
                saveAttributes()
            }
            return stamp
        } catch (failure: Exception) {
            file.delete()
            throw failure
        }
    }

    private fun copyNv21(image: ImageProxy, output: ByteArray) {
        val width = image.width
        val height = image.height
        val (y, u, v) = image.planes
        val yBuffer = y.buffer.duplicate()
        val yStart = yBuffer.position()
        for (row in 0 until height) {
            val start = yStart + row * y.rowStride
            if (y.pixelStride == 1) {
                yBuffer.position(start)
                yBuffer.get(output, row * width, width)
            } else {
                for (column in 0 until width) output[row * width + column] = yBuffer.get(start + column * y.pixelStride)
            }
        }
        val ub = u.buffer
        val vb = v.buffer
        val uStart = ub.position()
        val vStart = vb.position()
        var index = width * height
        for (row in 0 until height / 2) {
            val uRow = uStart + row * u.rowStride
            val vRow = vStart + row * v.rowStride
            for (column in 0 until width / 2) {
                output[index++] = vb.get(vRow + column * v.pixelStride)
                output[index++] = ub.get(uRow + column * u.pixelStride)
            }
        }
    }

    companion object { private const val MAX_BYTES = 16 * 1024 * 1024 }
}
