package com.mobilelivecaster.streaming

internal data class AndroidFaceLandmarkPoint(
    val x: Double,
    val y: Double,
    val confidence: Double
) {
    fun bridgeValues(): Map<String, Any?> = mapOf(
        "x" to x,
        "y" to y,
        "confidence" to confidence
    )
}

internal data class AndroidFaceLandmarkAnalysis(
    val confidence: Double,
    val faceCenter: AndroidFaceLandmarkPoint,
    val leftEye: AndroidFaceLandmarkPoint?,
    val rightEye: AndroidFaceLandmarkPoint?,
    val mouthCenter: AndroidFaceLandmarkPoint?,
    val hairLineY: Double,
    val shoulderLineY: Double
) {
    fun bridgeValues(): Map<String, Any?> = mapOf(
        "confidence" to confidence,
        "faceCenter" to faceCenter.bridgeValues(),
        "leftEye" to leftEye?.bridgeValues(),
        "rightEye" to rightEye?.bridgeValues(),
        "mouthCenter" to mouthCenter?.bridgeValues(),
        "hairLineY" to hairLineY,
        "shoulderLineY" to shoulderLineY
    )
}

internal data class NativeFaceFrame(
    val yaw: Double,
    val pitch: Double,
    val roll: Double,
    val mouthOpen: Double,
    val leftBlink: Double,
    val rightBlink: Double,
    val smile: Double,
    val browRaise: Double,
    val confidence: Double,
    val timestamp: Double,
    val faceLandmarkAnalysis: AndroidFaceLandmarkAnalysis?
) {
    /** Fresh nested maps on every call; safe to bridge repeatedly. */
    fun bridgeValues(): Map<String, Any?> = mapOf(
        "yaw" to yaw,
        "pitch" to pitch,
        "roll" to roll,
        "mouthOpen" to mouthOpen,
        "leftBlink" to leftBlink,
        "rightBlink" to rightBlink,
        "smile" to smile,
        "browRaise" to browRaise,
        "confidence" to confidence,
        "timestamp" to timestamp,
        "faceLandmarkAnalysis" to faceLandmarkAnalysis?.bridgeValues()
    )
}
