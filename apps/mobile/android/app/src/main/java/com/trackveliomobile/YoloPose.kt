package com.trackveliomobile

import kotlin.math.max
import kotlin.math.min

internal data class PosePoint(val x: Float, val y: Float, val score: Float)
internal data class PoseDetection(val score: Float, val box: FloatArray, val points: List<PosePoint>)

internal object YoloPose {
    const val KEYPOINTS = 17
    const val FEATURES = 5 + KEYPOINTS * 3
    private const val MIN_CONFIDENCE = 0.35f
    private const val MAX_OVERLAP = 0.45f
    private const val MAX_PEOPLE = 12

    fun decode(tensor: Array<FloatArray>, x: (Float) -> Float, y: (Float) -> Float): List<PoseDetection> {
        val scores = tensor[4]
        val selected = ArrayList<PoseDetection>()
        for (anchor in scores.indices.filter { scores[it] in MIN_CONFIDENCE..1f }.sortedByDescending { scores[it] }) {
            val centerX = tensor[0][anchor]
            val centerY = tensor[1][anchor]
            val halfWidth = tensor[2][anchor] / 2
            val halfHeight = tensor[3][anchor] / 2
            if (!centerX.isFinite() || !centerY.isFinite() || !halfWidth.isFinite() || !halfHeight.isFinite() ||
                halfWidth <= 0 || halfHeight <= 0) continue
            val box = floatArrayOf(x(centerX - halfWidth), y(centerY - halfHeight), x(centerX + halfWidth), y(centerY + halfHeight))
            if (!box.all(Float::isFinite) || box[0] >= box[2] || box[1] >= box[3] ||
                selected.any { overlap(it.box, box) > MAX_OVERLAP }) continue
            val points = List(KEYPOINTS) { index ->
                val channel = 5 + index * 3
                PosePoint(tensor[channel][anchor], tensor[channel + 1][anchor], tensor[channel + 2][anchor])
            }
            if (points.any { !it.x.isFinite() || !it.y.isFinite() || !it.score.isFinite() }) continue
            selected.add(PoseDetection(scores[anchor], box, points.map { PosePoint(x(it.x), y(it.y), it.score) }))
            if (selected.size == MAX_PEOPLE) break
        }
        return selected
    }

    private fun overlap(a: FloatArray, b: FloatArray): Float {
        val commonWidth = max(0f, min(a[2], b[2]) - max(a[0], b[0]))
        val commonHeight = max(0f, min(a[3], b[3]) - max(a[1], b[1]))
        val common = commonWidth * commonHeight
        val total = (a[2] - a[0]) * (a[3] - a[1]) + (b[2] - b[0]) * (b[3] - b[1]) - common
        return common / total
    }
}
