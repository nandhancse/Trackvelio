package com.trackveliomobile

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Matrix
import android.graphics.Paint
import android.graphics.Rect
import android.media.ExifInterface
import android.os.SystemClock
import com.google.android.gms.tasks.Task
import com.google.android.gms.tasks.Tasks
import com.google.mlkit.vision.common.InputImage
import com.google.mlkit.vision.text.Text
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
import java.util.concurrent.ExecutionException
import java.util.concurrent.Executor
import java.util.concurrent.TimeUnit
import java.util.concurrent.TimeoutException
import kotlin.math.roundToInt

internal enum class PoseModel(val asset: String, val label: String) {
    YOLO("yolo11n-pose.tflite", "YOLO11n Pose"),
    MOVENET("pose.tflite", "MoveNet");

    companion object {
        fun included(context: Context): PoseModel? {
            val assets = context.assets.list("").orEmpty()
            return entries.firstOrNull { it.asset in assets }
        }
    }
}

internal class PoseEngine(context: Context) : AutoCloseable {
    private val kind = checkNotNull(PoseModel.included(context))
    private val model = context.assets.openFd(kind.asset).use { asset ->
        FileInputStream(asset.fileDescriptor).use { file ->
            file.channel.map(FileChannel.MapMode.READ_ONLY, asset.startOffset, asset.declaredLength)
        }
    }
    private val interpreter = Interpreter(model, Interpreter.Options().setNumThreads(2))
    private val recognizer = lazy { TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS) }
    private var pendingOcr: Task<Text>? = null
    private val size: Int
    private val input: ByteBuffer
    private val modelImage: Bitmap
    private val colors: IntArray
    private val paint = Paint(Paint.FILTER_BITMAP_FLAG)
    private val output: Array<Array<FloatArray>>
    private val bib = Regex("[0-9]{1,4}")

    init {
        try {
            require(interpreter.inputTensorCount == 1 && interpreter.outputTensorCount == 1)
            val tensor = interpreter.getInputTensor(0)
            if (kind == PoseModel.YOLO) {
                val shape = tensor.shape()
                require(tensor.dataType() == DataType.FLOAT32 && shape.size == 4 && shape[0] == 1 &&
                    shape[1] in 32..640 && shape[1] % 32 == 0 && shape[1] == shape[2] && shape[3] == 3)
                size = shape[1]
            } else {
                size = 256
                require(tensor.dataType() == DataType.UINT8 && tensor.shapeSignature().contentEquals(intArrayOf(1, -1, -1, 3)))
                interpreter.resizeInput(0, intArrayOf(1, size, size, 3), true)
            }
            interpreter.allocateTensors()
            val result = interpreter.getOutputTensor(0)
            val shape = result.shape()
            require(result.dataType() == DataType.FLOAT32 && shape.size == 3 && shape[0] == 1)
            if (kind == PoseModel.YOLO) {
                require(shape[1] == YoloPose.FEATURES && shape[2] in 1..8400)
            } else {
                require(shape[2] == 56 && shape[1] > 0)
            }
            output = Array(1) { Array(shape[1]) { FloatArray(shape[2]) } }
            input = ByteBuffer.allocateDirect(interpreter.getInputTensor(0).numBytes()).order(ByteOrder.nativeOrder())
            colors = IntArray(size * size)
            modelImage = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
        } catch (failure: Exception) {
            interpreter.close()
            throw failure
        }
    }

    fun inspect(file: File): JSONObject = inspect(file, recognizeBibs = true)

    fun inspectLive(file: File): JSONObject = inspect(file, recognizeBibs = false)

    private fun inspect(file: File, recognizeBibs: Boolean): JSONObject {
        val image = uprightImage(file)
        try {
            val mark = SystemClock.elapsedRealtimeNanos()
            val ratio = minOf(size.toFloat() / image.width, size.toFloat() / image.height)
            val width = maxOf(1, (image.width * ratio).roundToInt())
            val height = maxOf(1, (image.height * ratio).roundToInt())
            val left = (size - width) / 2
            val top = (size - height) / 2
            modelImage.eraseColor(if (kind == PoseModel.YOLO) Color.rgb(114, 114, 114) else Color.BLACK)
            Canvas(modelImage).drawBitmap(image, null, Rect(left, top, left + width, top + height), paint)
            modelImage.getPixels(colors, 0, size, 0, 0, size, size)
            input.clear()
            if (kind == PoseModel.YOLO) {
                for (color in colors) {
                    input.putFloat((color shr 16 and 0xff) / 255f)
                    input.putFloat((color shr 8 and 0xff) / 255f)
                    input.putFloat((color and 0xff) / 255f)
                }
            } else {
                for (color in colors) input.put((color shr 16).toByte()).put((color shr 8).toByte()).put(color.toByte())
            }
            input.rewind()
            val inferenceStarted = SystemClock.elapsedRealtimeNanos()
            interpreter.run(input, output)
            val inferenceEnded = SystemClock.elapsedRealtimeNanos()
            val people = JSONArray()

            fun x(value: Float) = ((value * size - left) / width).coerceIn(0f, 1f)
            fun y(value: Float) = ((value * size - top) / height).coerceIn(0f, 1f)

            val detections = if (kind == PoseModel.YOLO) YoloPose.decode(output[0], ::x, ::y) else {
                output[0].filter { it.all(Float::isFinite) && it[55] >= 0.35f }.map { row ->
                    val points = List(17) { index -> PosePoint(x(row[index * 3 + 1]), y(row[index * 3]), row[index * 3 + 2]) }
                    val box = floatArrayOf(x(row[52]), y(row[51]), x(row[54]), y(row[53]))
                    PoseDetection(row[55], box, points)
                }
            }
            val ocrDeadline = SystemClock.elapsedRealtime() + 8_000
            for (person in detections) {
                val entry = JSONObject()
                    .put("score", person.score)
                    .put("box", JSONArray(person.box.toList()))
                if (recognizeBibs) {
                    val crop = chestCrop(person.points, person.box, image.width, image.height)
                    val candidate = crop?.let { recognize(image, it, ocrDeadline - SystemClock.elapsedRealtime()) }
                    entry.put("points", JSONArray(person.points.map { JSONArray(listOf(it.x, it.y, it.score)) }))
                        .put("possible_number", candidate ?: JSONObject.NULL)
                } else {
                    entry.put("torso", JSONArray(listOf(5, 6, 11, 12).map { index ->
                        val point = person.points[index]
                        JSONObject().put("x", point.x).put("y", point.y).put("confidence", point.score)
                    }))
                }
                people.put(entry)
            }
            val done = SystemClock.elapsedRealtimeNanos()
            return JSONObject().put("model", kind.label).put("people", people).put("preprocess_ms", (inferenceStarted - mark) / 1e6)
                .put("inference_ms", (inferenceEnded - inferenceStarted) / 1e6)
                .put("decode_ocr_ms", (done - inferenceEnded) / 1e6)
        } finally { image.recycle() }
    }

    private fun chestCrop(points: List<PosePoint>, box: FloatArray, w: Int, h: Int): Rect? {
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

    private fun recognize(image: Bitmap, crop: Rect, remainingMs: Long): String? {
        if (remainingMs <= 0 || pendingOcr?.isComplete == false) return null
        val chest = Bitmap.createBitmap(image, crop.left, crop.top, crop.width(), crop.height())
        val task = try {
            recognizer.value.process(InputImage.fromBitmap(chest, 0))
        } catch (_: RuntimeException) {
            if (chest !== image) chest.recycle()
            return null
        }
        pendingOcr = task
        // ML Kit may still be using the crop after the wait expires.
        if (chest !== image) task.addOnCompleteListener(Executor { it.run() }) { chest.recycle() }
        return try {
            val text = Tasks.await(task, remainingMs, TimeUnit.MILLISECONDS)
            text.textBlocks.flatMap { block -> block.lines }.flatMap { it.elements }
                .map { it.text.trim() }.filter(bib::matches).distinct().singleOrNull()
        } catch (_: TimeoutException) {
            null
        } catch (_: ExecutionException) {
            null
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
        if (recognizer.isInitialized()) recognizer.value.close()
    }
}
