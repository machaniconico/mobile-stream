package com.mobilelivecaster.streaming

internal object AndroidInitialQualityDiagnosisLatch {
    @Synchronized
    fun claim(isClaimed: () -> Boolean, commitClaim: () -> Boolean): Boolean =
        runCatching { !isClaimed() && commitClaim() }.getOrDefault(false)
}
