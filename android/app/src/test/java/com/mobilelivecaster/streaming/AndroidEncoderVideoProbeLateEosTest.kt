package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

// R3 regression(base 365c80c)。仮想時間のみを使用し、sleep・スレッド・実時計は使わない。
// 実装を参照していないため、末尾の adapter 4 点(succeeded / selection / passing / passingResult)だけが
// 実 API 名に依存する。名前が異なる場合はその箇所のみ合わせること(判定ロジックは変更しない)。
private fun ms(v: Long): Long = v * 1_000_000L

class AndroidEncoderVideoProbeLateEosTest {

    private class FakePort(
        private val stallReturnMs: Long,
        private val emitFormat: Boolean = true,
        private val eosBuffer: AndroidEncoderVideoProbeOutput =
            AndroidEncoderVideoProbeOutput.Buffer(4096, codecConfig = false, endOfStream = true, presentationTimeUs = 0L)
    ) : AndroidEncoderVideoProbePort {
        private var nowNs = 0L
        private var clockReads = 0
        private var frameSubmitted = false
        private var formatDelivered = false
        val admissionsNs = mutableListOf<Pair<String, Long>>()
        var stallTargetNs: Long? = null
        var eosSignaledNs: Long? = null
        var eosOutputNs: Long? = null

        private fun admit(op: String) {
            if (admissionsNs.size >= 500) fail("fake guard: operation 数が上限を超過")
            admissionsNs += op to nowNs
        }

        override fun nanoTime(): Long {
            if (++clockReads > 10_000) fail("fake guard: 時刻取得のみの無限ループ")
            return nowNs
        }

        override fun submitFrame() {
            admit("submitFrame")
            if (!frameSubmitted) { frameSubmitted = true; nowNs = maxOf(nowNs, ms(550)) } // 初回 post は 550ms に返る
        }

        override fun signalEndOfInputStream() {
            admit("signalEndOfInputStream")
            if (eosSignaledNs == null) eosSignaledNs = nowNs
        }

        override fun dequeue(timeoutUs: Long): AndroidEncoderVideoProbeOutput {
            admit("dequeue")
            if (timeoutUs < 0) fail("fake guard: 無期限 dequeue は禁止")
            val targetNs = nowNs + timeoutUs * 1_000L
            if (emitFormat && frameSubmitted && !formatDelivered && ms(800) <= targetNs) {
                formatDelivered = true; nowNs = maxOf(nowNs, ms(800)) // 800ms に accept、実 format を通知
                return AndroidEncoderVideoProbeOutput.FormatChanged(1280, 720, 30.0)
            }
            val eosAt = eosSignaledNs?.plus(ms(300))
            if (eosAt != null && eosOutputNs == null && eosAt <= targetNs) {
                nowNs = maxOf(nowNs, eosAt); eosOutputNs = nowNs
                return eosBuffer
            }
            if (eosSignaledNs == null && stallTargetNs == null && targetNs >= ms(1100)) {
                stallTargetNs = targetNs; nowNs = maxOf(targetNs, ms(stallReturnMs)) // 1 回限りの scheduler stall
            } else {
                nowNs = targetNs
            }
            return AndroidEncoderVideoProbeOutput.TryAgainLater
        }
    }

    @Test
    fun r3_lateEos_1121_succeedsWithinBudget() {
        val port = FakePort(stallReturnMs = 1121)
        val observation = AndroidEncoderVideoProbeDriver.run(port)
        assertEquals("pre-EOS dequeue の目標は 1100ms", ms(1100), port.stallTargetNs)
        assertEquals("1100ms 以降の最初の機会(1121ms)に EOS", ms(1121), port.eosSignaledNs)
        assertEquals("EOS 出力は送信 +300ms", ms(1421), port.eosOutputNs)
        assertTrue("全 operation は 1500ms 未満で admit", port.admissionsNs.all { it.second < ms(1500) })
        assertTrue("実 format と H264 payload 付き EOS で成功", observation.succeeded())
    }

    @Test
    fun r3_deadlineExhausted_admitsNoNewOperation() {
        for (stallMs in listOf(1500L, 1501L, 1700L)) {
            val port = FakePort(stallReturnMs = stallMs)
            val observation = AndroidEncoderVideoProbeDriver.run(port)
            assertEquals("stall=$stallMs: 同一の pre-EOS dequeue", ms(1100), port.stallTargetNs)
            val late = port.admissionsNs.filter { it.second >= ms(1500) }
            assertEquals("stall=$stallMs: 1500ms 以降の新規 admit", emptyList<Pair<String, Long>>(), late)
            assertNull("stall=$stallMs: EOS は admit されない", port.eosSignaledNs)
            assertNull("stall=$stallMs: EOS 出力なし", port.eosOutputNs)
            assertFalse("stall=$stallMs: timeout 失敗", observation.succeeded())
        }
    }

    @Test
    fun r3_eosWithoutFormatOrBothPayloads_fails() {
        assertTrue("対照: payload 付き EOS は計上される", AndroidEncoderVideoProbeDriver.run(FakePort(1121)).succeeded())
        val driverVariants = mapOf(
            "format 欠落" to FakePort(1121, emitFormat = false),
            "空の EOS" to FakePort(1121, eosBuffer = AndroidEncoderVideoProbeOutput.Buffer(0, false, true, 0L)),
            "codec-config EOS" to FakePort(1121, eosBuffer = AndroidEncoderVideoProbeOutput.Buffer(512, true, true, 0L))
        )
        for ((label, port) in driverVariants) {
            assertFalse("driver: $label", AndroidEncoderVideoProbeDriver.run(port).succeeded())
        }
        val base = passingResult()
        assertTrue("対照: 基準結果は pass", passing(base))
        val broken = mapOf(
            "format 欠落(width)" to base.copy(probe = base.probe.copy(videoWidth = 0)),
            "format 欠落(height)" to base.copy(probe = base.probe.copy(videoHeight = 0)),
            "format 欠落(fps)" to base.copy(probe = base.probe.copy(videoFps = 0)),
            "H264 payload 欠落" to base.copy(probe = base.probe.copy(videoEncodedOutputCount = 0)),
            "AAC payload 欠落" to base.copy(probe = base.probe.copy(audioEncodedOutputCount = 0)),
            "video 未構成" to base.copy(probe = base.probe.copy(videoConfigured = false)),
            "audio 未構成" to base.copy(probe = base.probe.copy(audioConfigured = false)),
            "observation 未検証" to base.copy(videoOutputObservationVerified = false)
        )
        for ((label, result) in broken) {
            assertFalse("isPassing: $label", passing(result))
            try {
                selection.requirePassing(result)
                fail("requirePassing が通過: $label")
            } catch (expected: AndroidEncoderLaunchValidationFailedException) {
            }
        }
    }

    // ---- adapter(実 API 名への依存はここだけ) ----
    private fun AndroidEncoderVideoOutputObservation.succeeded(): Boolean =
        AndroidEncoderVideoOutputEvaluator.evaluate(AndroidEncoderVideoOutputTarget(1280, 720, 30), this).passed
    private val selection = AndroidMediaCodecProbe
    private fun passing(result: AndroidEncoderCompatibilityResult): Boolean = selection.isPassing(result)
    private fun passingResult() = AndroidEncoderCompatibilityResult(
        probe = NativeRuntimeEncoderProbe(
            status = "pass", message = "", videoConfigured = true, audioConfigured = true,
            activeEncoderInstancesVerified = true, videoWidth = 1280, videoHeight = 720, videoFps = 30,
            videoEncodedOutputCount = 1, audioEncodedOutputCount = 1
        ),
        videoOutputObservationVerified = true
    )
}
