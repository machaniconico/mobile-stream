package com.mobilelivecaster.streaming

import android.media.MediaCodec
import com.pedro.encoder.BaseEncoder
import com.pedro.encoder.audio.AudioEncoder
import com.pedro.encoder.video.VideoEncoder
import com.pedro.library.base.StreamBase
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidRootEncoderCodecBindingTest {
    @Test
    fun `pinned RootEncoder exposes prepared encoder identity contract`() {
        val videoGetter = resolveRootEncoderVideoEncoderGetter()
        val audioGetter = resolveRootEncoderAudioEncoderGetter()
        val codecField = resolveRootEncoderMediaCodecField()

        assertEquals(StreamBase::class.java, videoGetter.declaringClass)
        assertEquals(VideoEncoder::class.java, videoGetter.returnType)
        assertTrue(videoGetter.isAccessible)
        assertEquals(StreamBase::class.java, audioGetter.declaringClass)
        assertEquals(AudioEncoder::class.java, audioGetter.returnType)
        assertTrue(audioGetter.isAccessible)
        assertEquals(BaseEncoder::class.java, codecField.declaringClass)
        assertEquals(MediaCodec::class.java, codecField.type)
        assertTrue(codecField.isAccessible)
    }

    @Test
    fun `direct MediaCodec mode keeps the platform default probe selector`() {
        assertEquals(
            AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT,
            resolveAndroidMediaCodecProbeSelectionMode("mediacodec")
        )
        assertEquals(
            AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT,
            resolveAndroidMediaCodecProbeSelectionMode("rootencoder")
        )
    }

    @Test
    fun `RootEncoder policy follows first compatible codec as candidate order changes`() {
        val firstCandidates = listOf(
            TestCodecCandidate("codec-a", supportsSurfaceInput = false),
            TestCodecCandidate("codec-b", supportsSurfaceInput = true),
            TestCodecCandidate("codec-c", supportsSurfaceInput = true)
        )
        val laterCandidates = listOf(
            TestCodecCandidate("codec-c", supportsSurfaceInput = true),
            TestCodecCandidate("codec-b", supportsSurfaceInput = true)
        )

        assertEquals(
            "codec-b",
            AndroidRootEncoderDefaultCodecPolicy
                .selectVideo(firstCandidates, TestCodecCandidate::supportsSurfaceInput)
                ?.name
        )
        assertEquals(
            "codec-c",
            AndroidRootEncoderDefaultCodecPolicy
                .selectVideo(laterCandidates, TestCodecCandidate::supportsSurfaceInput)
                ?.name
        )
        assertEquals(
            "codec-a",
            AndroidRootEncoderDefaultCodecPolicy.selectAudio(firstCandidates)?.name
        )
        assertEquals(
            "codec-c",
            AndroidRootEncoderDefaultCodecPolicy.selectAudio(laterCandidates)?.name
        )
    }

    @Test
    fun `direct probe contract requires and configures CBR`() {
        val selectionMode = AndroidMediaCodecProbeSelectionMode.PLATFORM_DEFAULT

        assertTrue(AndroidMediaCodecProbeVideoContract.requiresCbr(selectionMode))
        assertTrue(
            AndroidMediaCodecProbeVideoContract.includesCbrBitrateMode(
                selectionMode,
                cbrSupported = false
            )
        )
    }

    @Test
    fun `RootEncoder probe contract falls back to default bitrate mode`() {
        val selectionMode = AndroidMediaCodecProbeSelectionMode.ROOT_ENCODER_DEFAULT

        assertEquals(false, AndroidMediaCodecProbeVideoContract.requiresCbr(selectionMode))
        assertEquals(
            false,
            AndroidMediaCodecProbeVideoContract.includesCbrBitrateMode(
                selectionMode,
                cbrSupported = false
            )
        )
        assertTrue(
            AndroidMediaCodecProbeVideoContract.includesCbrBitrateMode(
                selectionMode,
                cbrSupported = true
            )
        )
    }

    @Test
    fun `each start binds to its current probe across multiple codec identities`() {
        AndroidRootEncoderCodecBinding.requireMatch(
            preflight = probe("codec-a", "audio-a"),
            prepared = AndroidEncoderCodecIdentity("codec-a", "audio-a")
        )

        assertThrows(AndroidRootEncoderCodecMismatchException::class.java) {
            AndroidRootEncoderCodecBinding.requireMatch(
                preflight = probe("codec-b", "audio-b"),
                prepared = AndroidEncoderCodecIdentity("codec-a", "audio-a")
            )
        }

        AndroidRootEncoderCodecBinding.requireMatch(
            preflight = probe("codec-b", "audio-b"),
            prepared = AndroidEncoderCodecIdentity("codec-b", "audio-b")
        )
    }

    @Test
    fun `preparation gate verifies current codecs before publisher start`() {
        val events = mutableListOf<String>()

        AndroidRootEncoderPreparationBindingGate.prepareAndRequireMatch(
            preflight = probe("codec-a", "audio-a"),
            prepareVideo = {
                events += "prepare-video"
                true
            },
            prepareAudio = {
                events += "prepare-audio"
                true
            },
            inspectPrepared = {
                events += "inspect-prepared"
                AndroidEncoderCodecIdentity("codec-a", "audio-a")
            }
        )
        events += "start-publisher"

        assertEquals(
            listOf("prepare-video", "prepare-audio", "inspect-prepared", "start-publisher"),
            events
        )
    }

    @Test
    fun `preparation mismatch fails before publisher start`() {
        val events = mutableListOf<String>()

        assertThrows(AndroidRootEncoderCodecMismatchException::class.java) {
            AndroidRootEncoderPreparationBindingGate.prepareAndRequireMatch(
                preflight = probe("codec-b", "audio-b"),
                prepareVideo = {
                    events += "prepare-video"
                    true
                },
                prepareAudio = {
                    events += "prepare-audio"
                    true
                },
                inspectPrepared = {
                    events += "inspect-prepared"
                    AndroidEncoderCodecIdentity("codec-a", "audio-a")
                }
            )
            events += "start-publisher"
        }

        assertEquals(listOf("prepare-video", "prepare-audio", "inspect-prepared"), events)
    }

    @Test
    fun `prepare failure fails before identity inspection and publisher start`() {
        val events = mutableListOf<String>()

        assertThrows(IllegalStateException::class.java) {
            AndroidRootEncoderPreparationBindingGate.prepareAndRequireMatch(
                preflight = probe("codec-a", "audio-a"),
                prepareVideo = {
                    events += "prepare-video"
                    false
                },
                prepareAudio = {
                    events += "prepare-audio"
                    true
                },
                inspectPrepared = {
                    events += "inspect-prepared"
                    AndroidEncoderCodecIdentity("codec-a", "audio-a")
                }
            )
            events += "start-publisher"
        }

        assertEquals(listOf("prepare-video", "prepare-audio"), events)
    }

    @Test
    fun `video or audio mismatch fails closed before publishing`() {
        assertThrows(AndroidRootEncoderCodecMismatchException::class.java) {
            AndroidRootEncoderCodecBinding.requireMatch(
                preflight = probe("codec-a", "audio-a"),
                prepared = AndroidEncoderCodecIdentity("codec-b", "audio-a")
            )
        }
        assertThrows(AndroidRootEncoderCodecMismatchException::class.java) {
            AndroidRootEncoderCodecBinding.requireMatch(
                preflight = probe("codec-a", "audio-a"),
                prepared = AndroidEncoderCodecIdentity("codec-a", "audio-b")
            )
        }
    }

    @Test
    fun `codec identity comparison tolerates case and surrounding whitespace only`() {
        AndroidRootEncoderCodecBinding.requireMatch(
            preflight = probe(" c2.vendor.avc.encoder ", "OMX.vendor.aac.encoder"),
            prepared = AndroidEncoderCodecIdentity(
                videoCodecName = "C2.VENDOR.AVC.ENCODER",
                audioCodecName = "omx.vendor.aac.encoder"
            )
        )
    }

    private fun probe(videoCodecName: String, audioCodecName: String) = NativeRuntimeEncoderProbe(
        status = "pass",
        videoCodecName = videoCodecName,
        audioCodecName = audioCodecName
    )

    private data class TestCodecCandidate(
        val name: String,
        val supportsSurfaceInput: Boolean
    )
}
