package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * round2 の補助回帰テスト T13〜T20 です。凍結済みの Test.kt とは独立しています。
 * 仮想 nanoTime だけで時間を進め、実時間の sleep やスレッドは使いません。
 * フレーム時刻 t は、先頭の submitFrame() が復帰した時刻です。後続の送出は t を延ばさず、隠しもしません。
 */
class AndroidEncoderVideoProbeBoundaryTest {

    private enum class Fmt { OK, NONE, FAIL }
    private enum class Kind { FORMAT, PAYLOAD, FAIL, EOS }

    private class FakePort(
        private val latencyMs: Long?,                 // null のとき payload は永久に出ない
        private val held: Boolean = false,            // true のとき EOS まで出力を保持する
        private val submitCostNanos: Long = 0,        // 先頭 submitFrame() だけに掛かるコスト
        private val drainDelayNanos: Long = 0,
        private val fmt: Fmt = Fmt.OK,
        private val payloadAtNanos: Long? = null,     // run 開始を基準にした絶対時刻
        private val payloadReturnNanos: Long? = null, // payload を返す呼び出しの復帰時刻
    ) : AndroidEncoderVideoProbePort {
        private val base = 7_000_000_000L
        private var now = base
        private var frameAt: Long? = null
        private var formatSent = false
        private var payloadSent = false
        private var eosBufferSent = false
        private var threw = false
        var eosAt: Long? = null; private set
        var eosCount = 0; private set
        var eosBeforePayload = 0; private set
        var callsAfterThrow = 0; private set
        val dequeues = mutableListOf<Pair<Long, Long>>() // (発行時の経過 ns, timeoutUs)

        fun elapsed() = now - base
        private fun touch() { if (threw) callsAfterThrow++ }

        override fun nanoTime(): Long { touch(); return now }

        override fun submitFrame() {
            touch()
            if (frameAt != null) return
            now += submitCostNanos
            frameAt = elapsed()
        }

        override fun signalEndOfInputStream() {
            touch()
            eosCount++
            if (!payloadSent) eosBeforePayload++
            if (eosAt == null) eosAt = elapsed()
        }

        private fun payloadReady(f: Long): Long? {
            payloadAtNanos?.let { return it } // T17: 独立した受理時刻の絶対 override を維持
            val accepted = f + (latencyMs ?: return null) * MS
            val eos = eosAt
            if (eos != null && eos < accepted) return null // EOS が受理より厳密に先行した場合は破棄
            if (!held) return accepted
            return maxOf(accepted, (eos ?: return null) + drainDelayNanos)
        }

        private fun next(): Pair<Long, Kind>? {
            val f = frameAt
            if (f == null && eosAt == null) return null
            if (f != null && fmt == Fmt.OK && !formatSent) return f to Kind.FORMAT
            if (f != null && !payloadSent) {
                payloadReady(f)?.let { return it to Kind.PAYLOAD }
                if (eosAt == null) return null // 受理または held 解除がまだ起こり得る
            }
            if (fmt == Fmt.FAIL) return elapsed() to Kind.FAIL
            if (eosAt == null || eosBufferSent) return null
            return elapsed() to Kind.EOS
        }

        override fun dequeue(timeoutUs: Long): AndroidEncoderVideoProbeOutput {
            touch()
            if (dequeues.size > 100_000) throw AssertionError("dequeue が多すぎます")
            val start = elapsed()
            dequeues += start to timeoutUs
            // 期限後に発行された呼び出しには何も渡しません(後着の出力は数えない)。
            if (start >= BUDGET) return AndroidEncoderVideoProbeOutput.TryAgainLater
            val limit = start + timeoutUs.coerceIn(0, BUDGET) * 1000
            val (at, kind) = next() ?: (Long.MAX_VALUE to null)
            if (kind == null || at > limit) {
                now = base + limit
                return AndroidEncoderVideoProbeOutput.TryAgainLater
            }
            now = base + maxOf(at, start)
            return when (kind) {
                Kind.FORMAT -> {
                    formatSent = true
                    AndroidEncoderVideoProbeOutput.FormatChanged(1280, 720, 30.0)
                }
                Kind.PAYLOAD -> {
                    payloadSent = true
                    payloadReturnNanos?.let { now = base + it }
                    AndroidEncoderVideoProbeOutput.Buffer(4096, false, false, at / 1000)
                }
                // port 層での dequeue / output-format の失敗を模します。実 adapter の確認は別途行います。
                Kind.FAIL -> { threw = true; throw IllegalStateException("output format unavailable") }
                Kind.EOS -> {
                    eosBufferSent = true
                    AndroidEncoderVideoProbeOutput.Buffer(0, false, true, at / 1000)
                }
            }
        }
    }

    private fun probe(p: FakePort) =
        AndroidEncoderVideoOutputEvaluator.evaluate(TARGET, AndroidEncoderVideoProbeDriver.run(p))
            .also { assertAdmitted(p) }

    private fun assertAdmitted(p: FakePort) = p.dequeues.forEach { (at, us) ->
        assertTrue("期限後の dequeue: $at", at < BUDGET)
        assertTrue("timeout が残り時間を超えています: $at / $us", us >= 0 && us * 1000 <= BUDGET - at)
    }

    private fun assertEosWindow(p: FakePort) {
        assertEquals("EOS の回数", 1, p.eosCount)
        assertTrue("EOS の時刻: ${p.eosAt}", p.eosAt!! in 1_100 * MS..1_120 * MS)
    }

    @Test
    fun accepted800ms_immediate_survivesEos() {
        val p = FakePort(latencyMs = 800)
        assertTrue("L=800ms の Immediate は合格すべきです", probe(p).passed)
        assertEquals("payload 前の EOS", 0, p.eosBeforePayload)
    }

    @Test
    fun accepted800ms_heldUntilEos_drains() {
        val p = FakePort(latencyMs = 800, held = true)
        assertTrue("L=800ms の HeldUntilEos は合格すべきです", probe(p).passed)
        assertEosWindow(p)
    }

    @Test
    fun supportBoundary_bothModes() {
        val immediate = FakePort(latencyMs = 1_000)
        assertTrue("Immediate L=1000ms", probe(immediate).passed)
        assertEquals("payload 前の EOS", 0, immediate.eosBeforePayload)
        val held = FakePort(latencyMs = 1_000, held = true, drainDelayNanos = 300 * MS)
        assertTrue("Held L=1000ms drain=300ms", probe(held).passed)
        assertEosWindow(held)
    }

    @Test
    fun slowPost_boundIsRelativeToPost() {
        val p = FakePort(latencyMs = 700, submitCostNanos = 200 * MS)
        assertTrue("p0=200ms, L=700ms は合格すべきです", probe(p).passed)
    }

    // 前提: 凍結 T10 の fake は payload を絶対時刻で出します。
    @Test
    fun admittedDequeue_countsDespiteOvershoot() {
        val p = FakePort(latencyMs = null, payloadAtNanos = 1_499 * MS, payloadReturnNanos = BUDGET + 1)
        assertTrue("発行済み dequeue の出力は数えるべきです", probe(p).passed)
        assertEquals("payload が復帰していません", BUDGET + 1, p.elapsed())
        assertTrue("期限後に dequeue しています", p.dequeues.none { it.first >= BUDGET })
    }

    @Test
    fun noDequeueAtOrAfterDeadline() {
        val p = FakePort(latencyMs = null)
        assertFalse(probe(p).passed)
        assertTrue("dequeue が一度も発行されていません", p.dequeues.isNotEmpty())
    }

    @Test
    fun formatFailure_propagates() {
        val p = FakePort(latencyMs = 100, fmt = Fmt.FAIL)
        assertThrows(IllegalStateException::class.java) { AndroidEncoderVideoProbeDriver.run(p) }
        assertEquals("例外後の port 呼び出し", 0, p.callsAfterThrow)
    }

    @Test
    fun payloadWithoutFormat_failsClosed() {
        val verdict = probe(FakePort(latencyMs = 100, fmt = Fmt.NONE))
        assertFalse(verdict.passed)
        assertEquals("video-output-format-unobserved", verdict.failureStage)
    }

    private companion object {
        const val MS = 1_000_000L
        const val BUDGET = 1_500 * MS
        val TARGET = AndroidEncoderVideoOutputTarget(1280, 720, 30)
    }
}
