package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Test

class AndroidLive2DEvidenceSummaryTest {
    private val noSdk = Live2DNativeSdkStatus(
        available = false,
        coreVersion = 0L,
        fingerprint = "",
        mode = "none",
        releaseTrustVerified = false
    )
    private val releaseSdk = Live2DNativeSdkStatus(
        available = true,
        coreVersion = 6_000_000L,
        fingerprint = "a".repeat(64),
        mode = "release",
        releaseTrustVerified = true
    )
    private val developmentSdk = releaseSdk.copy(mode = "development", releaseTrustVerified = false)

    private fun poseSummary(sourceCount: Int) = AndroidLive2DPoseSummary(
        sourceCount = sourceCount,
        posePayloadCount = sourceCount,
        activePoseCount = sourceCount,
        missingPoseCount = 0,
        runtimeStatuses = setOf("active")
    )

    private fun evidence(
        status: String,
        backend: String,
        rendered: Int = 1,
        missing: Int = 0,
        failure: Int = 0
    ) = AndroidLive2DRendererEvidence(
        backendAvailable = true,
        status = status,
        backend = backend,
        modelLoadedCount = 1,
        renderedSourceCount = rendered,
        renderMissingCount = missing,
        renderFailureCount = failure,
        renderAttemptCount = 3L,
        renderSuccessCount = 3L,
        renderedPixelCount = 98304L,
        poseAppliedSourceCount = 1,
        coalescedRequestCount = 2L,
        lastFailureCode = "none"
    )

    private fun merge(
        sourceCount: Int,
        evidence: AndroidLive2DRendererEvidence,
        sdk: Live2DNativeSdkStatus
    ) = mergeLive2DRendererEvidence(poseSummary(sourceCount), evidence, sdk)

    @Test
    fun activeRendererMetricsReachTheNativeCompositionSnapshot() {
        val measured = evidence(status = "ready", backend = Live2DRenderBackendNames.CUBISM_OPENGLES).copy(
            lastRenderDurationMs = 180L,
            maxRenderDurationMs = 1_240L,
            lastFailureCode = "memory-pressure"
        )
        val composition = AndroidCompositionResult(
            appliedCount = 1,
            skippedCount = 0,
            skippedKinds = emptySet(),
            live2dPoseSummary = merge(1, measured, releaseSdk)
        ).toNativeRuntimeComposition()

        assertEquals(2L, composition.live2dRenderCoalescedRequestCount)
        assertEquals(180L, composition.live2dLastRenderDurationMs)
        assertEquals(1_240L, composition.live2dMaxRenderDurationMs)
        assertEquals("memory-pressure", composition.live2dLastRenderFailureCode)
    }

    @Test
    fun inactiveOrUnavailableRendererDoesNotReuseOldMetrics() {
        val measured = evidence(status = "failed", backend = Live2DRenderBackendNames.CUBISM_OPENGLES).copy(
            lastRenderDurationMs = 180L,
            maxRenderDurationMs = 1_240L,
            lastFailureCode = "model-io"
        )
        listOf(
            merge(0, measured, releaseSdk),
            merge(1, measured.copy(backendAvailable = false), releaseSdk)
        ).forEach { summary ->
            assertEquals(0L, summary.renderCoalescedRequestCount)
            assertEquals(0L, summary.lastRenderDurationMs)
            assertEquals(0L, summary.maxRenderDurationMs)
            assertEquals("none", summary.lastRenderFailureCode)
        }
    }

    @Test
    fun zeroSourcesIsNotRequired() {
        val merged = merge(0, AndroidLive2DRendererEvidence(), noSdk)
        assertEquals("not-required", merged.rendererStatus)
        assertEquals("none", merged.rendererBackend)
        assertEquals(0, merged.renderedSourceCount)
        assertEquals(0, merged.renderMissingCount)
        assertEquals(0, merged.renderFailureCount)
        assertEquals(0L, merged.renderAttemptCount)
        assertEquals(0L, merged.renderSuccessCount)
        assertEquals(0L, merged.renderedPixelCount)
        assertEquals(0, merged.poseAppliedSourceCount)
        assertEquals(0, merged.modelLoadedCount)
    }

    @Test
    fun noBackendAndNoSdkStaysUnavailableWithEveryRenderCountZero() {
        val merged = merge(2, AndroidLive2DRendererEvidence(), noSdk)
        assertEquals("unavailable", merged.rendererStatus)
        assertEquals("none", merged.rendererBackend)
        assertEquals(2, merged.renderMissingCount)
        assertEquals(0, merged.modelLoadedCount)
        assertEquals(0, merged.renderedSourceCount)
        assertEquals(0, merged.renderFailureCount)
        assertEquals(0L, merged.renderAttemptCount)
        assertEquals(0L, merged.renderSuccessCount)
        assertEquals(0L, merged.renderedPixelCount)
        assertEquals(0, merged.poseAppliedSourceCount)
        assertFalse(merged.sdkAvailable)
        assertEquals(2, merged.sourceCount)
        assertEquals(2, merged.posePayloadCount)
        assertEquals(2, merged.activePoseCount)
        assertEquals(0, merged.missingPoseCount)
        assertEquals(setOf("active"), merged.runtimeStatuses)
    }

    @Test
    fun noBackendWithSdkReportsSdkBoundRendererMissing() {
        val merged = merge(2, AndroidLive2DRendererEvidence(), releaseSdk)
        assertEquals("sdk-bound-renderer-missing", merged.rendererStatus)
        assertEquals("cubism-native-opengles-binding", merged.rendererBackend)
        assertEquals(2, merged.renderMissingCount)
        assertEquals(0, merged.renderedSourceCount)
        assertEquals(0L, merged.renderedPixelCount)
        assertEquals(0L, merged.renderSuccessCount)
        assertEquals(0, merged.poseAppliedSourceCount)
        assertEquals(true, merged.sdkAvailable)
        assertEquals(6_000_000L, merged.sdkCoreVersion)
        assertEquals(true, merged.sdkFingerprintVerified)
        assertEquals("release", merged.sdkMode)
        assertEquals(true, merged.sdkReleaseTrustVerified)
    }

    @Test
    fun nonProductionBackendNeverReportsReady() {
        val ready = evidence(status = "ready", backend = "fake-test-pattern")

        val withSdk = merge(1, ready, releaseSdk)
        assertEquals("sdk-bound-renderer-missing", withSdk.rendererStatus)
        assertEquals("fake-test-pattern", withSdk.rendererBackend)
        assertEquals(1, withSdk.modelLoadedCount)
        assertEquals(1, withSdk.renderedSourceCount)
        assertEquals(3L, withSdk.renderAttemptCount)
        assertEquals(3L, withSdk.renderSuccessCount)
        assertEquals(98304L, withSdk.renderedPixelCount)
        assertEquals(1, withSdk.poseAppliedSourceCount)

        val withoutSdk = merge(1, ready, noSdk)
        assertEquals("unavailable", withoutSdk.rendererStatus)
        assertEquals("fake-test-pattern", withoutSdk.rendererBackend)
        assertEquals(1, withoutSdk.renderedSourceCount)
        assertEquals(98304L, withoutSdk.renderedPixelCount)
        assertEquals(1, withoutSdk.poseAppliedSourceCount)
    }

    @Test
    fun productionBackendNameWithoutSdkNeverReportsReady() {
        val merged = merge(1, evidence(status = "ready", backend = "cubism-native-opengles"), noSdk)
        assertEquals("unavailable", merged.rendererStatus)
    }

    @Test
    fun onlyProductionBackendWithAvailableSdkPassesReadyThroughAndOtherStatusesPassUnchanged() {
        val production = "cubism-native-opengles"
        val ready = merge(1, evidence(status = "ready", backend = production), releaseSdk)
        assertEquals("ready", ready.rendererStatus)
        assertEquals(production, ready.rendererBackend)
        assertEquals(
            "ready",
            merge(1, evidence(status = "ready", backend = production), developmentSdk).rendererStatus
        )

        listOf("loading", "failed").forEach { status ->
            listOf(production, "fake-test-pattern").forEach { backend ->
                listOf(noSdk, developmentSdk, releaseSdk).forEach { sdk ->
                    val merged = merge(
                        1,
                        evidence(
                            status = status,
                            backend = backend,
                            rendered = 0,
                            missing = 1,
                            failure = if (status == "failed") 1 else 0
                        ),
                        sdk
                    )
                    assertEquals("$status/$backend/${sdk.mode}", status, merged.rendererStatus)
                    assertEquals(backend, merged.rendererBackend)
                }
            }
        }
    }
}
