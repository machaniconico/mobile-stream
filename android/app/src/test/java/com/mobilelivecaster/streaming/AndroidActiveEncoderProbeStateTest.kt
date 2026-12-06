package com.mobilelivecaster.streaming

import android.media.MediaFormat
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidActiveEncoderProbeStateTest {
    @Test
    fun `active probe passes only after both streaming codecs produce encoded output`() {
        val state = AndroidActiveEncoderProbeState()
        val videoCodec = Any()
        val audioCodec = Any()

        state.recordVideoConfigured(videoCodec, "c2.vendor.avc.encoder")
        state.recordVideoStarted(videoCodec)
        state.recordAudioConfigured(audioCodec, "c2.vendor.aac.encoder")
        state.recordAudioStarted(audioCodec)
        state.recordVideoOutputFormat(
            videoCodec,
            MediaFormat.MIMETYPE_VIDEO_AVC,
            width = 1280,
            height = 720,
            fps = 30.0,
            colorFormat = "surface",
            bitrateMode = "cbr"
        )
        state.recordAudioOutputFormat(
            audioCodec,
            MediaFormat.MIMETYPE_AUDIO_AAC,
            sampleRate = 44_100,
            channelCount = 2
        )

        val waitingForOutput = snapshot(state)
        assertEquals("unknown", waitingForOutput.status)
        assertFalse(waitingForOutput.activeEncoderInstancesVerified)
        assertEquals(0L, waitingForOutput.videoEncodedOutputCount)
        assertEquals(0L, waitingForOutput.audioEncodedOutputCount)

        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 0L)
        val waitingForAudio = snapshot(state)
        assertEquals("unknown", waitingForAudio.status)
        assertFalse(waitingForAudio.activeEncoderInstancesVerified)
        assertEquals(1L, waitingForAudio.videoEncodedOutputCount)
        assertEquals(0L, waitingForAudio.audioEncodedOutputCount)

        state.recordAudioEncodedOutput(audioCodec)
        val proof = snapshot(state)

        assertEquals("pass", proof.status)
        assertTrue(proof.activeEncoderInstancesVerified)
        assertEquals(1L, proof.videoEncodedOutputCount)
        assertEquals(1L, proof.audioEncodedOutputCount)
        assertTrue(proof.videoConfigured)
        assertTrue(proof.audioConfigured)
        assertEquals(AndroidMediaCodecRtmpPublisher.VIDEO_BACKEND, proof.videoBackend)
        assertEquals(AndroidMediaCodecRtmpPublisher.AUDIO_BACKEND, proof.audioBackend)
        assertEquals(1280, proof.videoWidth)
        assertEquals(720, proof.videoHeight)
        assertEquals(30, proof.videoFps)
        assertEquals(44_100, proof.audioSampleRate)
        assertEquals(2, proof.audioChannelCount)
    }

    @Test
    fun `output from a different codec instance fails closed`() {
        val state = AndroidActiveEncoderProbeState()

        state.recordVideoConfigured(Any(), "c2.vendor.avc.encoder")
        state.recordVideoStarted(Any())

        val proof = snapshot(state)

        assertEquals("fail", proof.status)
        assertFalse(proof.activeEncoderInstancesVerified)
        assertEquals(0L, proof.videoEncodedOutputCount)
        assertEquals(0L, proof.audioEncodedOutputCount)
        assertTrue(proof.message.contains("different encoder instance"))
    }

    @Test
    fun `identity mismatch after completed output permanently invalidates active proof`() {
        val state = AndroidActiveEncoderProbeState()
        completeProbe(state)
        assertTrue(snapshot(state).activeEncoderInstancesVerified)

        state.recordVideoEncodedOutput(Any(), presentationTimeUs = 1L)
        val proof = snapshot(state)

        assertEquals("fail", proof.status)
        assertFalse(proof.activeEncoderInstancesVerified)
        assertEquals(1L, proof.videoEncodedOutputCount)
        assertEquals(1L, proof.audioEncodedOutputCount)
        assertTrue(proof.message.contains("different encoder instance"))
    }

    @Test
    fun `actual output mismatch fails and preserves measured values`() {
        val state = AndroidActiveEncoderProbeState()
        completeProbe(state, width = 1920, height = 1080, fps = 60.0)

        val proof = snapshot(state)

        assertEquals("fail", proof.status)
        assertTrue(proof.activeEncoderInstancesVerified)
        assertEquals(1L, proof.videoEncodedOutputCount)
        assertEquals(1L, proof.audioEncodedOutputCount)
        assertEquals(1920, proof.videoWidth)
        assertEquals(1080, proof.videoHeight)
        assertEquals(60, proof.videoFps)
    }

    @Test
    fun `same resolution 24 fps output cannot satisfy a 30 fps target`() {
        val state = AndroidActiveEncoderProbeState()
        completeProbe(state, fps = 24.0)

        val proof = snapshot(state)

        assertEquals("fail", proof.status)
        assertTrue(proof.activeEncoderInstancesVerified)
        assertEquals(1280, proof.videoWidth)
        assertEquals(720, proof.videoHeight)
        assertEquals(24, proof.videoFps)
        assertTrue(proof.message.contains("requested output match"))
    }

    @Test
    fun `fractional broadcast frame rates satisfy matching integer targets within tolerance`() {
        val state = AndroidActiveEncoderProbeState()
        completeProbe(state, fps = 29.97)

        val proof = snapshot(state)

        assertEquals("pass", proof.status)
        assertTrue(proof.activeEncoderInstancesVerified)
        assertEquals(30, proof.videoFps)

        val highFrameRateState = AndroidActiveEncoderProbeState()
        completeProbe(highFrameRateState, fps = 59.94)

        val highFrameRateProof = snapshot(highFrameRateState, requestedVideoFps = 60)

        assertEquals("pass", highFrameRateProof.status)
        assertTrue(highFrameRateProof.activeEncoderInstancesVerified)
        assertEquals(60, highFrameRateProof.videoFps)
    }

    @Test
    fun `stopped streaming codecs cannot retain pass status`() {
        val state = AndroidActiveEncoderProbeState()
        val videoCodec = completeProbe(state)
        assertEquals("pass", snapshot(state).status)

        state.recordStopped()
        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 33_333L)
        val stoppedProof = snapshot(state, running = false)

        assertEquals("fail", stoppedProof.status)
        assertFalse(stoppedProof.activeEncoderInstancesVerified)
        assertEquals(1L, stoppedProof.videoEncodedOutputCount)
        assertEquals(1L, stoppedProof.audioEncodedOutputCount)
        assertEquals(0.0, stoppedProof.videoMeasuredFps, 0.0)
        assertEquals(0, stoppedProof.videoMeasuredFrameIntervalSampleCount)
        assertFalse(stoppedProof.videoConfigured)
        assertFalse(stoppedProof.audioConfigured)
        assertEquals("none", stoppedProof.videoBackend)
        assertEquals("none", stoppedProof.audioBackend)
    }

    @Test
    fun `active encoder error invalidates completed proof`() {
        val state = AndroidActiveEncoderProbeState()
        completeProbe(state)
        assertEquals("pass", snapshot(state).status)

        state.recordFailure("video encoder drain failed")
        val failedProof = snapshot(state)

        assertEquals("fail", failedProof.status)
        assertTrue(failedProof.message.contains("video encoder drain failed"))
    }

    @Test
    fun `publisher backend mismatch fails closed`() {
        val state = AndroidActiveEncoderProbeState()
        completeProbe(state)

        val proof = snapshot(state, publisherVideoBackend = "rootencoder")

        assertEquals("fail", proof.status)
        assertEquals("rootencoder", proof.videoBackend)
        assertEquals(AndroidMediaCodecRtmpPublisher.AUDIO_BACKEND, proof.audioBackend)
    }

    @Test
    fun `measures 30 fps from encoded output presentation timestamps`() {
        val state = AndroidActiveEncoderProbeState()
        val videoCodec = completeProbe(state)

        recordVideoFrames(state, videoCodec, fps = 30, firstFrame = 1, lastFrame = 150)
        val proof = snapshot(state)

        assertEquals(30, proof.videoFps)
        assertEquals(30.0, proof.videoMeasuredFps, 0.01)
        assertEquals(150, proof.videoMeasuredFrameIntervalSampleCount)
    }

    @Test
    fun `measures 60 fps from encoded output presentation timestamps`() {
        val state = AndroidActiveEncoderProbeState()
        val videoCodec = completeProbe(state, fps = 60.0)

        recordVideoFrames(state, videoCodec, fps = 60, firstFrame = 1, lastFrame = 300)
        val proof = snapshot(state)

        assertEquals(60, proof.videoFps)
        assertEquals(60.0, proof.videoMeasuredFps, 0.01)
        assertEquals(300, proof.videoMeasuredFrameIntervalSampleCount)
    }

    @Test
    fun `measured fps follows slow encoded PTS instead of nominal output format`() {
        val state = AndroidActiveEncoderProbeState()
        val videoCodec = completeProbe(state, fps = 30.0)

        recordVideoFrames(state, videoCodec, fps = 24, firstFrame = 1, lastFrame = 120)
        val proof = snapshot(state)

        assertEquals(30, proof.videoFps)
        assertEquals(24.0, proof.videoMeasuredFps, 0.01)
        assertEquals(120, proof.videoMeasuredFrameIntervalSampleCount)
    }

    @Test
    fun `non monotonic PTS restarts the measured window without a negative interval`() {
        val state = AndroidActiveEncoderProbeState()
        val videoCodec = completeProbe(state)
        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 33_333L)
        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 66_667L)
        assertEquals(2, snapshot(state).videoMeasuredFrameIntervalSampleCount)

        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 50_000L)
        val restarted = snapshot(state)
        assertEquals(0.0, restarted.videoMeasuredFps, 0.0)
        assertEquals(0, restarted.videoMeasuredFrameIntervalSampleCount)

        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 91_667L)
        val recovered = snapshot(state)
        assertEquals(24.0, recovered.videoMeasuredFps, 0.01)
        assertEquals(1, recovered.videoMeasuredFrameIntervalSampleCount)
    }

    @Test
    fun `abnormally large PTS values discard unsafe intervals and recover`() {
        val state = AndroidActiveEncoderProbeState()
        val videoCodec = completeProbe(state)
        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 33_333L)

        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = Long.MAX_VALUE)
        assertEquals(0, snapshot(state).videoMeasuredFrameIntervalSampleCount)

        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = Long.MIN_VALUE)
        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 0L)
        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 41_667L)
        val recovered = snapshot(state)
        assertEquals(24.0, recovered.videoMeasuredFps, 0.01)
        assertEquals(1, recovered.videoMeasuredFrameIntervalSampleCount)
    }

    @Test
    fun `measurement prunes to five seconds and reset clears all interval evidence`() {
        val state = AndroidActiveEncoderProbeState()
        val videoCodec = completeProbe(state)

        recordVideoFrames(state, videoCodec, fps = 30, firstFrame = 1, lastFrame = 180)
        val pruned = snapshot(state)
        assertEquals(30.0, pruned.videoMeasuredFps, 0.01)
        assertEquals(150, pruned.videoMeasuredFrameIntervalSampleCount)

        state.reset()
        val reset = snapshot(state)
        assertEquals(0.0, reset.videoMeasuredFps, 0.0)
        assertEquals(0, reset.videoMeasuredFrameIntervalSampleCount)
    }

    private fun completeProbe(
        state: AndroidActiveEncoderProbeState,
        width: Int = 1280,
        height: Int = 720,
        fps: Double = 30.0
    ): Any {
        val videoCodec = Any()
        val audioCodec = Any()
        state.recordVideoConfigured(videoCodec, "c2.vendor.avc.encoder")
        state.recordVideoStarted(videoCodec)
        state.recordAudioConfigured(audioCodec, "c2.vendor.aac.encoder")
        state.recordAudioStarted(audioCodec)
        state.recordVideoOutputFormat(
            videoCodec,
            MediaFormat.MIMETYPE_VIDEO_AVC,
            width,
            height,
            fps,
            colorFormat = "surface",
            bitrateMode = "cbr"
        )
        state.recordAudioOutputFormat(
            audioCodec,
            MediaFormat.MIMETYPE_AUDIO_AAC,
            sampleRate = 44_100,
            channelCount = 2
        )
        state.recordVideoEncodedOutput(videoCodec, presentationTimeUs = 0L)
        state.recordAudioEncodedOutput(audioCodec)
        return videoCodec
    }

    private fun recordVideoFrames(
        state: AndroidActiveEncoderProbeState,
        videoCodec: Any,
        fps: Int,
        firstFrame: Int,
        lastFrame: Int
    ) {
        for (frame in firstFrame..lastFrame) {
            state.recordVideoEncodedOutput(
                videoCodec,
                presentationTimeUs = frame * 1_000_000L / fps
            )
        }
    }

    private fun snapshot(
        state: AndroidActiveEncoderProbeState,
        running: Boolean = true,
        requestedVideoFps: Int = 30,
        publisherVideoBackend: String = AndroidMediaCodecRtmpPublisher.VIDEO_BACKEND,
        publisherAudioBackend: String = AndroidMediaCodecRtmpPublisher.AUDIO_BACKEND
    ): NativeRuntimeEncoderProbe = state.snapshot(
        running = running,
        publisherConfigured = true,
        requestedVideoWidth = 1280,
        requestedVideoHeight = 720,
        requestedVideoFps = requestedVideoFps,
        expectedAudioSampleRate = 44_100,
        expectedAudioChannelCount = 2,
        publisherVideoBackend = publisherVideoBackend,
        publisherAudioBackend = publisherAudioBackend,
        externalError = ""
    )
}
