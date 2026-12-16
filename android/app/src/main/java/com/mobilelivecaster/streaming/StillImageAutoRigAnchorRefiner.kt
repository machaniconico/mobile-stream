package com.mobilelivecaster.streaming

import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Dark-stroke refinement for pixel-feature anchors, matching the browser fallback. */
internal object StillImageAutoRigAnchorRefiner {
    private const val ALPHA_THRESHOLD = 16
    private const val MINIMUM_LUMA_DROP = 24.0
    private const val SEARCH_RADIUS_X = 0.1
    private const val SEARCH_RADIUS_Y = 0.035
    private const val MAXIMUM_STROKE_WIDTH = 0.16
    private const val MAXIMUM_STROKE_HEIGHT = 0.07
    private const val MINIMUM_STROKE_PIXELS = 3
    private const val REQUIRED_SCORE_LEAD = 1.25

    data class Point(val x: Double, val y: Double) {
        fun isInsideImage() = x in 0.0..1.0 && y in 0.0..1.0
    }

    data class Anchors(val leftEye: Point, val rightEye: Point, val mouthCenter: Point)
    private data class Stroke(val point: Point, val score: Double)

    /** A null result leaves all baseline anchors in place. */
    fun refine(
        pixels: IntArray,
        width: Int,
        height: Int,
        leftEye: Point?,
        rightEye: Point?,
        mouthCenter: Point?,
        foregroundBoundsHeight: Double? = null
    ): Anchors? {
        if (leftEye?.isInsideImage() != true || rightEye?.isInsideImage() != true ||
            mouthCenter?.isInsideImage() != true
        ) return null
        if (width <= 0 || height <= 0 || pixels.size < width.toLong() * height) return null

        val boundsHeight = foregroundBoundsHeight?.takeIf { it.isFinite() && it > 0.0 } ?: 1.0
        val foregroundHeight = boundsHeight * height
        val distance = max(2, (0.02 * foregroundHeight).roundToInt())
        if (distance >= height) return null

        fun opaqueLuma(x: Int, y: Int): Double? {
            val argb = pixels[y * width + x]
            if (argb ushr 24 <= ALPHA_THRESHOLD) return null
            return 0.2126 * (argb ushr 16 and 0xff) +
                0.7152 * (argb ushr 8 and 0xff) + 0.0722 * (argb and 0xff)
        }

        fun contrast(x: Int, y: Int): Double {
            if (y < distance || y >= height - distance) return 0.0
            val center = opaqueLuma(x, y) ?: return 0.0
            val above = opaqueLuma(x, y - distance) ?: return 0.0
            val below = opaqueLuma(x, y + distance) ?: return 0.0
            val drop = min(above, below) - center
            return if (drop >= MINIMUM_LUMA_DROP) drop else 0.0
        }

        val refinedLeft = findStroke(width, height, ::contrast, leftEye) ?: return null
        val refinedRight = findStroke(width, height, ::contrast, rightEye) ?: return null
        val refinedMouth = findStroke(width, height, ::contrast, mouthCenter) ?: return null
        val eyeMouthGap = refinedMouth.y - (refinedLeft.y + refinedRight.y) / 2.0
        if (!(refinedLeft.x < refinedMouth.x && refinedMouth.x < refinedRight.x) ||
            eyeMouthGap !in 0.1..0.34
        ) return null

        return Anchors(refinedLeft, refinedRight, refinedMouth)
    }

    private fun findStroke(
        width: Int,
        height: Int,
        contrast: (Int, Int) -> Double,
        seed: Point
    ): Point? {
        val minX = max(0, floor((seed.x - SEARCH_RADIUS_X) * width).toInt())
        val maxX = min(width - 1, ceil((seed.x + SEARCH_RADIUS_X) * width).toInt())
        val minY = max(0, floor((seed.y - SEARCH_RADIUS_Y) * height).toInt())
        val maxY = min(height - 1, ceil((seed.y + SEARCH_RADIUS_Y) * height).toInt())
        val visited = BooleanArray(width * height)
        val strokes = mutableListOf<Stroke>()

        for (startY in minY..maxY) {
            for (startX in minX..maxX) {
                val start = startY * width + startX
                if (visited[start] || contrast(startX, startY) == 0.0) continue

                // Follow the whole stroke so a fringe or collar cannot pass as a short line.
                val stack = ArrayDeque<Int>()
                stack.addLast(start)
                visited[start] = true
                var score = 0.0
                var sumX = 0.0
                var sumY = 0.0
                var count = 0
                var left = startX
                var right = startX
                var top = startY
                var bottom = startY
                while (stack.isNotEmpty()) {
                    val index = stack.removeLast()
                    val x = index % width
                    val y = index / width
                    val weight = contrast(x, y)
                    score += weight
                    sumX += (x + 0.5) * weight
                    sumY += (y + 0.5) * weight
                    count += 1
                    left = min(left, x)
                    right = max(right, x)
                    top = min(top, y)
                    bottom = max(bottom, y)
                    for (nextY in max(0, y - 1)..min(height - 1, y + 1)) {
                        for (nextX in max(0, x - 1)..min(width - 1, x + 1)) {
                            val next = nextY * width + nextX
                            if (!visited[next] && contrast(nextX, nextY) > 0.0) {
                                visited[next] = true
                                stack.addLast(next)
                            }
                        }
                    }
                }
                val centroidX = sumX / score
                val centroidY = sumY / score
                if (count >= MINIMUM_STROKE_PIXELS &&
                    right - left + 1 <= MAXIMUM_STROKE_WIDTH * width &&
                    bottom - top + 1 <= MAXIMUM_STROKE_HEIGHT * height &&
                    centroidX >= minX && centroidX <= maxX + 1 &&
                    centroidY >= minY && centroidY <= maxY + 1
                ) {
                    strokes.add(Stroke(Point(centroidX / width, centroidY / height), score))
                }
            }
        }

        strokes.sortByDescending { it.score }
        val best = strokes.firstOrNull() ?: return null
        val runnerUp = strokes.getOrNull(1)
        return best.point.takeIf { runnerUp == null || best.score >= runnerUp.score * REQUIRED_SCORE_LEAD }
    }
}
