package com.trackveliomobile

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.media.ExifInterface
import android.os.SystemClock
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.TextRecognition
import com.google.mlkit.vision.text.latin.TextRecognizerOptions
import org.json.JSONArray
import org.json.JSONObject
import org.tensorflow.lite.DataType
import org.tensorflow.lite.Interpreter
import java.io.File
import java.io.FileInputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import java.util.concurrent.TimeUnit
import kotlin.math.roundToInt

internal class PoseEngine(context: Context) : AutoCloseable {
    private val size = 256
    private val input = ByteBuffer.allocateDirect(size * size * 3).order(ByteOrder.nativeOrder())
    private val model = context.assets.openFd("pose.tflite").use { asset ->
        FileInputStream(asset.fileDescriptor).use { file ->
            file.channel.map(FileChannel.MapMode.READ_ONLY, asset.startOffset, asset.declaredLength)
        }
    }
    private val interpreter = Interpreter(model, Interpreter.Options().setNumThreads(2))
    private val recognizer by lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }
    private val modelImage = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val colors = IntArray(size * size)
    private val output: Array<Array<FloatArray>>
    private val bib = Regex("[0-9]{1,4}")

    init {
        try {
            require(interpreter.inputTensorCount == 1 && interpreter.outputTensorCount == 1)
            val tensor = interpreter.getInputTensor(0)
            require(tensor.dataType() == DataType.UINT8 && tensor.shapeSignature().contentEquals(intArrayOf(1, -1, -1, 3)))
            interpreter.resizeInput(0, intArrayOf(1, size, size, 3), true)
            interpreter.allocateTensors()
            val result = interpreter.getOutputTensor(0)
            val shape = result.shape()
            require(result.dataType() == DataType.FLOAT32 && shape.size == 3 && shape[0] == 1 && shape[2] == 56)
            output = Array(1) { Array(shape[1]) { FloatArray(shape[2]) } }
        } catch (failure: Exception) {
            interpreter.close()
            modelImage.recycle()
            throw failure
        }
    }

    fun inspect(file: File): JSONObject {
        val image = uprightImage(file)
        try {
            val mark = SystemClock.elapsedRealtimeNanos()
            val ratio = minOf(size.toFloat() / image.width, size.toFloat() / image.height)
            val width = maxOf(1, (image.width * ratio).roundToInt())
            val height = maxOf(1, (image.height * ratio).roundToInt())
            val left = (size - width) / 2
            val top = (size - height) / 2
            modelImage.eraseColor(android.graphics.Color.BLACK)
            Canvas(modelImage).drawBitmap(image, null, Rect(left, top, left + width, top + height), paint)
            modelImage.getPixels(colors, 0, size, 0, 0, size, size)
            input.clear()
            for (color in colors) input.put((color shr 16).toByte()).put((color shr 8).toByte()).put(color.toByte())
            input.rewind()
            val inferenceStarted = SystemClock.elapsedRealtimeNanos()
            interpreter.run(input, output)
            val inferenceEnded = SystemClock.elapsedRealtimeNanos()
            val people = JSONArray()

            fun x(value: Float) = ((value * size - left) / width).coerceIn(0f, 1f)
            fun y(value: Float) = ((value * size - top) / height).coerceIn(0f, 1f)

            for (row in output[0]) {
                if (!row[55].isFinite() || row[55] < 0.35) continue
                val points = (0 until 17).map { index -> Point(x(row[index * 3 + 1]), y(row[index * 3]), row[index * 3 + 2]) }
                val box = floatArrayOf(x(row[52]), y(row[51]), x(row[54]), y(row[53]))
                val crop = chestCrop(points, box, image.width, image.height)
                val candidate = crop?.let { recognize(image, it) }
                people.put(JSONObject()
                    .put("score", row[55])
                    .put("box", JSONArray(box.toList()))
                    .put("points", JSONArray(points.map { JSONArray(listOf(it.x, it.y, it.score)) }))
                    .put("possible_number", candidate ?: JSONObject.NULL))
            }
            val done = SystemClock.elapsedRealtimeNanos()
            return JSONObject().put("people", people).put("preprocess_ms", (inferenceStarted - mark) / 1e6)
                .put("inference_ms", (inferenceEnded - inferenceStarted) / 1e6)
                .put("decode_ocr_ms", (done - inferenceEnded) / 1e6)
        } finally { image.recycle() }
    }

    private data class Point(val x: Float, val y: Float, val score: Float)

    private fun chestCrop(points: List<Point>, box: FloatArray, w: Int, h: Int): Rect? {
        val torso = listOf(points[5], points[6], points[11], points[12])
        val (left, top, right, bottom) = if (torso.all { it.score >= 0.35f }) {
            val shoulder = (points[5].y + points[6].y) / 2f
            val hip = (points[11].y + points[12].y) / 2f
            val span = hip - shoulder
            if (span <= 0f) return null
            floatArrayOf(torso.minOf { it.x }, shoulder + span * 0.08f, torso.maxOf { it.x }, shoulder + span * 0.77f)
        } else {
            val width = box[2] - box[0]
            val height = box[3] - box[1]
            floatArrayOf(box[0] + width * 0.22f, box[1] + height * 0.23f,
                box[2] - width * 0.22f, box[1] + height * 0.53f)
        }
        return Rect((left * w).roundToInt().coerceIn(0, w), (top * h).roundToInt().coerceIn(0, h),
            (right * w).roundToInt().coerceIn(0, w), (bottom * h).roundToInt().coerceIn(0, h))
            .takeIf { it.width() >= 48 && it.height() >= 32 }
    }

    private fun recognize(image: Bitmap, crop: Rect): String? {
        val chest = Bitmap.createBitmap(image, crop.left, crop.top, crop.width(), crop.height())
        var finished = false
        try {
            val task = recognizer.process(InputImage.fromBitmap(chest, 0))
            val text = Tasks.await(task, 3, TimeUnit.SECONDS)
            finished = true
            return text.textBlocks.flatMap { block -> block.lines }.flatMap { it.elements }
                .map { it.text.trim() }.filter(bib::matches).distinct().singleOrNull()
        } catch (_: java.util.concurrent.TimeoutException) {
            return null
        } finally {
            if (finished && chest !== image) chest.recycle()
        }
    }

    private fun uprightImage(file: File): Bitmap {
        val bounds = BitmapFactory.Options().apply { inJustDecodeBounds = true }
        BitmapFactory.decodeFile(file.absolutePath, bounds)
        require(bounds.outWidth > 0 && bounds.outHeight > 0)
        val options = BitmapFactory.Options()
        while (maxOf(bounds.outWidth, bounds.outHeight) / maxOf(1, options.inSampleSize) > 4096) {
            options.inSampleSize = maxOf(1, options.inSampleSize) * 2
        }
        val raw = requireNotNull(BitmapFactory.decodeFile(file.absolutePath, options))
        val transform = Matrix()
        val orientation = ExifInterface(file.absolutePath).getAttributeInt(
            ExifInterface.TAG_ORIENTATION, ExifInterface.ORIENTATION_NORMAL,
        )
        when (orientation) {
            ExifInterface.ORIENTATION_FLIP_HORIZONTAL -> transform.setScale(-1f, 1f)
            ExifInterface.ORIENTATION_FLIP_VERTICAL -> transform.setScale(1f, -1f)
            ExifInterface.ORIENTATION_ROTATE_90 -> transform.setRotate(90f)
            ExifInterface.ORIENTATION_ROTATE_180 -> transform.setRotate(180f)
            ExifInterface.ORIENTATION_ROTATE_270 -> transform.setRotate(270f)
            ExifInterface.ORIENTATION_TRANSPOSE -> {
                transform.setRotate(90f)
                transform.postScale(-1f, 1f)
            }
            ExifInterface.ORIENTATION_TRANSVERSE -> {
                transform.setRotate(270f)
                transform.postScale(-1f, 1f)
            }
        }
        if (transform.isIdentity) return raw
        return Bitmap.createBitmap(raw, 0, 0, raw.width, raw.height, transform, true).also {
            if (it !== raw) raw.recycle()
        }
    }

    override fun close() {
        interpreter.close()
        modelImage.recycle()
        recognizer.close()
    }
}
