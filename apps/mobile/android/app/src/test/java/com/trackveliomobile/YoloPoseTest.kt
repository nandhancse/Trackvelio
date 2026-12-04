package com.trackveliomobile

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class YoloPoseTest {
    @Test
    fun suppressesDuplicateBoxesAndKeepsSeparateRunners() {
        val tensor = samples(0.25f to 0.9f, 0.26f to 0.7f, 0.75f to 0.8f)
        val people = YoloPose.decode(tensor, { it }, { it })

        assertEquals(listOf(0.9f, 0.8f), people.map { it.score })
        assertEquals(0.15f, people[0].box[0], 0.00001f)
        assertEquals(0.85f, people[1].box[2], 0.00001f)
        assertEquals(List(17) { PosePoint(0.75f, 0.5f, 0.88f) }, people[1].points)
    }

    @Test
    fun filtersLowConfidenceAndMalformedAnchors() {
        val tensor = samples(0.2f to 0.34f, Float.POSITIVE_INFINITY to 0.91f, 0.6f to 0.75f)
        tensor[6][2] = Float.NaN

        assertTrue(YoloPose.decode(tensor, { it.coerceIn(0f, 1f) }, { it }).isEmpty())
    }

    @Test
    fun mapsBoxAndKeypointsBackThroughLetterbox() {
        val tensor = samples(0.5f to 0.91f)
        tensor[6][0] = 0.375f
        val person = YoloPose.decode(tensor, { it }, { (it - 0.25f) / 0.5f }).single()

        assertEquals(0.3f, person.box[1], 0.00001f)
        assertEquals(0.25f, person.points[0].y, 0.00001f)
    }

    private fun samples(vararg anchors: Pair<Float, Float>) = Array(YoloPose.FEATURES) { channel ->
        FloatArray(anchors.size) { index ->
            val (x, score) = anchors[index]
            when (channel) {
                0 -> x
                1 -> 0.5f
                2, 3 -> 0.2f
                4 -> score
                else -> when ((channel - 5) % 3) {
                    0 -> x
                    1 -> 0.5f
                    else -> 0.88f
                }
            }
        }
    }
}
