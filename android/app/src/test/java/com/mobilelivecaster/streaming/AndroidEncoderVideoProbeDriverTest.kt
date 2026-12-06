package com.mobilelivecaster.streaming

import com.mobilelivecaster.streaming.AndroidEncoderVideoProbeOutput.Buffer
import com.mobilelivecaster.streaming.AndroidEncoderVideoProbeOutput.FormatChanged
import com.mobilelivecaster.streaming.AndroidEncoderVideoProbeOutput.TryAgainLater
import kotlin.math.max
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/**
 * R3 受け入れテスト: video encoder probe で EOS が Surface 入力を追い越す競合。
 *
 * 前提と解釈(ツール禁止の指示に従い、提示された SPEC と既存コードの抜粋だけを根拠に作成しています):
 * - 仮想時計を持つ純 Kotlin の fake だけを使います。実時計、sleep、スレッドは使いません。
 *   run 開始時刻は fake の時刻 0 です。
 * - dequeue(timeoutUs) の timeout は待機の上限として扱います。
 *   - 上限内に次の論理イベント(出力またはフレーム受理)があれば、その時刻まで進めて論理順で返します。
 *   - 上限内に何もなければ timeout 分だけ進めて TryAgainLater を返します。
 *   - timeout が 0 のときは時刻を進めません。dequeue(0) の空回しは 10,000 回の呼び出しガードで止まります。
 *   - timeout が負(無期限待ち)で今後の出力がなければ、実機ではハングするため AssertionError にします。
 * - 出力の論理順は FormatChanged → config(32B) → payload(1024B) → EOS Buffer です。
 *   EOS 後も、受理済みで遅延している payload は早まりも消えもしません。EOS Buffer は必ずその後に出ます。
 * - payload として数えるのは「非 config かつ sizeBytes > 0」の Buffer だけです。EOS フラグ付きでも、payload を持てば数えます。
 *   config と 0B は数えません。
 * - 合格の判定は (A)→(B) の順に行います。
 *   (A) S0 固有の順序違反(受理前のフレームを EOS が破棄した)を専用メッセージで先に判別する。
 *   (B) 戦略に依存しない要件(受理 1 件以上、payload 1 件以上、件数の一致、evaluator 合格、1.5 秒以内)を確認する。
 * - S0 での期待色: T1/T3/T5 は (A) のアサーション失敗で赤、T2/T4/T6/T7/T8/T9/T11 は緑。T10 は指定なし。
 * - T5 は提案値の 250ms を使います。
 * - T10 は受理 20ms、payload を絶対時刻 1490ms または 1510ms に独立して遅延させます。
 * - 失敗系の「期限内に戻る」は「1.5 秒 + 観測された最大の dequeue timeout 1 回分以内」と解釈します。
 *   T6 と同じ基準です。
 * - T12 は既存の native contract と predicate のスイートで扱うため、ここには含めません(cache の注入はしません)。
 */
class AndroidEncoderVideoProbeDriverTest {

    // ---------------------------------------------------------------- T1–T5: 合格系

    @Test
    fun t01_acceptLatency20ms_immediate_passes() {
        val fake = FakeSurfaceEncoder(acceptLatencyNanos = ms(20), mode = Mode.Immediate)
        val observation = AndroidEncoderVideoProbeDriver.run(fake)
        assertProbePasses("T1 L=20ms Immediate", fake, observation)
    }

    @Test
    fun t02_acceptLatency0_immediate_passes() {
        val fake = FakeSurfaceEncoder(acceptLatencyNanos = 0L, mode = Mode.Immediate)
        val observation = AndroidEncoderVideoProbeDriver.run(fake)
        assertProbePasses("T2 L=0 Immediate", fake, observation)
    }

    @Test
    fun t03_acceptLatency20ms_heldUntilEos_passesWithExactlyOneEos() {
        // false: payload と 0B の EOS Buffer を別々に出す。true: payload を EOS Buffer に載せる(これも数えるべき)。
        for (payloadOnEosBuffer in listOf(false, true)) {
            val scenario = "T3 L=20ms HeldUntilEos payloadOnEosBuffer=$payloadOnEosBuffer"
            val fake = FakeSurfaceEncoder(
                acceptLatencyNanos = ms(20),
                mode = Mode.HeldUntilEos,
                payloadRidesOnEosBuffer = payloadOnEosBuffer
            )
            val observation = AndroidEncoderVideoProbeDriver.run(fake)
            assertProbePasses(scenario, fake, observation)
            assertEquals("[$scenario] signalEndOfInputStream はちょうど 1 回 ${fake.describe()}", 1, fake.eosCount)
        }
    }

    @Test
    fun t04_acceptLatency0_heldUntilEos_sendsEosWithoutPayloadAndPasses() {
        val scenario = "T4 L=0 HeldUntilEos"
        val fake = FakeSurfaceEncoder(acceptLatencyNanos = 0L, mode = Mode.HeldUntilEos)
        val observation = AndroidEncoderVideoProbeDriver.run(fake)
        assertProbePasses(scenario, fake, observation)
        assertEquals("[$scenario] payload が無くても EOS をちょうど 1 回送る ${fake.describe()}", 1, fake.eosCount)
    }

    @Test
    fun t05_acceptLatency250ms_bothModes_pass() {
        for (mode in listOf(Mode.Immediate, Mode.HeldUntilEos)) {
            val scenario = "T5 L=250ms $mode"
            val fake = FakeSurfaceEncoder(acceptLatencyNanos = ms(250), mode = mode)
            val observation = AndroidEncoderVideoProbeDriver.run(fake)
            assertProbePasses(scenario, fake, observation)
        }
    }

    // ---------------------------------------------------------------- T6–T9: 不合格系と境界

    @Test
    fun t06_frameNeverAccepted_returnsWithoutExceptionAndFails() {
        val scenario = "T6 never accepted"
        val fake = FakeSurfaceEncoder(acceptLatencyNanos = NEVER, mode = Mode.Immediate)
        val observation = AndroidEncoderVideoProbeDriver.run(fake) // 例外が出た時点でテストは失敗する
        assertEquals("[$scenario] 前提: fake はフレームを受理しない ${fake.describe()}", 0, fake.acceptedFrames)
        assertEquals("[$scenario] payload は 0 件 ${fake.describe()}", 0L, observation.encodedOutputCount)
        assertFalse(
            "[$scenario] evaluator が合格になった ${fake.describe()}",
            evaluate(observation).passed
        )
        assertReturnedWithinDeadlinePlusOneTimeout(scenario, fake)
    }

    @Test
    fun t07_onlyConfigAndEmptyBuffersAfterAcceptance_isEncodedOutputMissing() {
        val scenario = "T7 config + 0B only"
        val fake = FakeSurfaceEncoder(acceptLatencyNanos = 0L, mode = Mode.ConfigAndEmptyOnly)
        val observation = AndroidEncoderVideoProbeDriver.run(fake)
        assertTrue("[$scenario] 前提: フレームが受理されている ${fake.describe()}", fake.acceptedFrames >= 1)
        assertTrue(
            "[$scenario] config か 0B の Buffer を 1 件以上 dequeue している ${fake.describe()}",
            fake.deliveredNonPayloadBuffers >= 1
        )
        assertEquals("[$scenario] fake は payload を出さない ${fake.describe()}", 0, fake.deliveredPayloadBuffers)
        assertEquals("[$scenario] config と 0B は数えない ${fake.describe()}", 0L, observation.encodedOutputCount)
        assertFailsAt(scenario, fake, observation, "video-encoded-output-missing", "temporarily-unavailable")
        assertReturnedWithinDeadlinePlusOneTimeout(scenario, fake)
    }

    @Test
    fun t08_negotiated1280x704_isSizeMismatchUnsupported() {
        val scenario = "T8 1280x704"
        val fake = FakeSurfaceEncoder(
            acceptLatencyNanos = 0L,
            mode = Mode.Immediate,
            format = FormatChanged(width = 1280, height = 704, frameRate = 30.0)
        )
        val observation = AndroidEncoderVideoProbeDriver.run(fake)
        assertTrue("[$scenario] 前提: payload が出ている ${fake.describe()}", fake.deliveredPayloadBuffers >= 1)
        assertEquals("[$scenario] observation.width", 1280, observation.width)
        assertEquals("[$scenario] observation.height", 704, observation.height)
        assertFailsAt(scenario, fake, observation, "video-output-size-mismatch", "unsupported")
    }

    @Test
    fun t09_frameRateToleranceBoundary() {
        // 既存ポリシーでは、30fps の許容幅は max(0.75, 30 * 0.03) = 0.9。
        for (inside in listOf(30.9, 29.1)) {
            assertTrue("前提: $inside fps は既存の許容内", AndroidEncoderFrameRatePolicy.matches(30, inside))
            val scenario = "T9 inside ${inside}fps"
            val fake = FakeSurfaceEncoder(
                acceptLatencyNanos = 0L,
                mode = Mode.Immediate,
                format = FormatChanged(width = 1280, height = 720, frameRate = inside)
            )
            val observation = AndroidEncoderVideoProbeDriver.run(fake)
            assertProbePasses(scenario, fake, observation)
        }
        for (outside in listOf(30.91, 29.09)) {
            assertFalse("前提: $outside fps は既存の許容外", AndroidEncoderFrameRatePolicy.matches(30, outside))
            val scenario = "T9 outside ${outside}fps"
            val fake = FakeSurfaceEncoder(
                acceptLatencyNanos = 0L,
                mode = Mode.Immediate,
                format = FormatChanged(width = 1280, height = 720, frameRate = outside)
            )
            val observation = AndroidEncoderVideoProbeDriver.run(fake)
            assertFailsAt(scenario, fake, observation, "video-output-frame-rate-mismatch", "unsupported")
        }
    }

    // ---------------------------------------------------------------- T10–T11: 期限と例外

    @Test
    fun t10_payloadDelayedTo1490msPasses_1510msFailsWithinDeadline() {
        // フレームは 20ms で受理され、payload だけが絶対時刻へ遅延する。EOS は payload を早めも消しもしない。
        val early = FakeSurfaceEncoder(
            acceptLatencyNanos = ms(20),
            mode = Mode.Immediate,
            payloadNotBeforeNanos = ms(1490)
        )
        val earlyObservation = AndroidEncoderVideoProbeDriver.run(early)
        assertProbePasses("T10 payload@1490ms", early, earlyObservation)

        val scenario = "T10 payload@1510ms"
        val late = FakeSurfaceEncoder(
            acceptLatencyNanos = ms(20),
            mode = Mode.Immediate,
            payloadNotBeforeNanos = ms(1510)
        )
        val lateObservation = AndroidEncoderVideoProbeDriver.run(late)
        assertTrue("[$scenario] 前提: フレームは受理されている ${late.describe()}", late.acceptedFrames >= 1)
        assertEquals(
            "[$scenario] 期限後の payload を observation に含めない(期限を延長しない) ${late.describe()}",
            0L,
            lateObservation.encodedOutputCount
        )
        assertFailsAt(scenario, late, lateObservation, "video-encoded-output-missing", "temporarily-unavailable")
        assertReturnedWithinDeadlinePlusOneTimeout(scenario, late)
    }

    @Test
    fun t11_thirdDequeueThrows_propagatesAndStopsCallingPort() {
        val fake = FakeSurfaceEncoder(acceptLatencyNanos = 0L, mode = Mode.Immediate, failOnDequeueCall = 3)
        val thrown: Throwable? = try {
            AndroidEncoderVideoProbeDriver.run(fake)
            null
        } catch (t: Throwable) {
            t
        }
        assertNotNull("[T11] 3 回目の dequeue に到達していない thrown=$thrown ${fake.describe()}", fake.injectedFailure)
        assertSame(
            "[T11] IllegalStateException が握りつぶされたか置き換えられた thrown=$thrown",
            fake.injectedFailure,
            thrown
        )
        assertEquals("[T11] 例外の後に port が呼ばれた ${fake.describe()}", 0, fake.portCallsAfterFailure)
    }

    // ---------------------------------------------------------------- アサーション補助

    private fun assertProbePasses(
        scenario: String,
        fake: FakeSurfaceEncoder,
        observation: AndroidEncoderVideoOutputObservation
    ) {
        // (A) S0 固有の順序違反を、戦略非依存の要件より先に専用メッセージで判別する。
        if (fake.acceptedFrames == 0 && fake.discardedByEos > 0) {
            fail(
                "[$scenario] S0 順序違反: 受理前のフレームを signalEndOfInputStream が追い越して破棄した " +
                    fake.describe()
            )
        }
        // (B) 戦略に依存しない要件。
        assertTrue("[$scenario] 受理されたフレームが 1 件もない ${fake.describe()}", fake.acceptedFrames >= 1)
        assertTrue(
            "[$scenario] payload を 1 件も dequeue していない ${fake.describe()}",
            fake.deliveredPayloadBuffers >= 1
        )
        assertEquals(
            "[$scenario] encodedOutputCount が、dequeue した payload Buffer(非 config かつ sizeBytes>0、EOS 付きを含む)の件数と一致しない ${fake.describe()}",
            fake.deliveredPayloadBuffers.toLong(),
            observation.encodedOutputCount
        )
        val evaluation = evaluate(observation)
        assertTrue(
            "[$scenario] evaluator 不合格: stage=${evaluation.failureStage} ${evaluation.message} ${fake.describe()}",
            evaluation.passed
        )
        assertTrue(
            "[$scenario] 1.5 秒の期限を超過した ${fake.describe()}",
            fake.nowNanos <= DEADLINE_NANOS
        )
    }

    private fun assertFailsAt(
        scenario: String,
        fake: FakeSurfaceEncoder,
        observation: AndroidEncoderVideoOutputObservation,
        stage: String,
        kind: String
    ) {
        val evaluation = evaluate(observation)
        assertFalse("[$scenario] evaluator が合格になった ${fake.describe()}", evaluation.passed)
        assertEquals("[$scenario] failureStage ${fake.describe()}", stage, evaluation.failureStage)
        assertEquals("[$scenario] failureKind ${fake.describe()}", kind, evaluation.failureKind)
    }

    private fun assertReturnedWithinDeadlinePlusOneTimeout(scenario: String, fake: FakeSurfaceEncoder) {
        assertTrue(
            "[$scenario] 1.5 秒 + timeout 1 回分(${fake.maxDequeueTimeoutUs}us)以内に戻っていない ${fake.describe()}",
            fake.nowNanos <= fake.deadlinePlusOneTimeoutNanos()
        )
    }

    private fun evaluate(observation: AndroidEncoderVideoOutputObservation): AndroidEncoderVideoOutputEvaluation =
        AndroidEncoderVideoOutputEvaluator.evaluate(TARGET, observation)

    // ---------------------------------------------------------------- Fake

    private enum class Mode {
        /** payload は受理時刻に出る(payloadNotBeforeNanos があればその時刻まで遅れる)。 */
        Immediate,

        /** payload は EOS の後に出る。 */
        HeldUntilEos,

        /** 受理後は config と 0B の非 config Buffer だけを出す(T7)。 */
        ConfigAndEmptyOnly
    }

    /**
     * 仮想時計付きの Surface 入力 encoder。
     * - 時刻 t に submitFrame されたフレームは t+L に受理される。
     * - signalEndOfInputStream は未受理フレームを破棄する。2 回目は AssertionError。
     * - 全フレームが破棄された場合は FormatChanged と EOS だけを出す。
     * - ガード: port の呼び出しが 10,000 回を超えるか、仮想時刻が 3 秒を超えると AssertionError。
     */
    private class FakeSurfaceEncoder(
        private val acceptLatencyNanos: Long,
        private val mode: Mode,
        private val format: FormatChanged = DEFAULT_FORMAT,
        private val payloadNotBeforeNanos: Long = 0L,
        private val payloadRidesOnEosBuffer: Boolean = false,
        private val failOnDequeueCall: Int = 0
    ) : AndroidEncoderVideoProbePort {

        init {
            require(acceptLatencyNanos >= 0L) { "acceptLatencyNanos must be >= 0" }
            require(payloadNotBeforeNanos >= 0L) { "payloadNotBeforeNanos must be >= 0" }
            require(!payloadRidesOnEosBuffer || mode == Mode.HeldUntilEos) {
                "payloadRidesOnEosBuffer は HeldUntilEos でだけ使う"
            }
        }

        private class Frame(val acceptAtNanos: Long, val ptsUs: Long)

        private class Scheduled(val atNanos: Long, val seq: Long, val output: AndroidEncoderVideoProbeOutput)

        private val scheduleOrder = compareBy<Scheduled>({ it.atNanos }, { it.seq })
        private val frames = ArrayList<Frame>()
        private var settledFrames = 0
        private val queue = ArrayList<Scheduled>()
        private val heldPayloadPtsUs = ArrayList<Long>()
        private var nextSeq = 0L
        private var formatScheduled = false
        private var portCalls = 0

        var nowNanos = 0L
            private set
        var submitCount = 0
            private set
        var acceptedFrames = 0
            private set
        var discardedByEos = 0
            private set
        var ignoredAfterEos = 0
            private set
        var eosCount = 0
            private set
        var eosAtNanos = -1L
            private set
        var dequeueCount = 0
            private set
        var deliveredPayloadBuffers = 0
            private set
        var deliveredNonPayloadBuffers = 0
            private set
        var maxDequeueTimeoutUs = 0L
            private set
        var injectedFailure: IllegalStateException? = null
            private set
        var portCallsAfterFailure = 0
            private set

        override fun nanoTime(): Long {
            countPortCall()
            return nowNanos
        }

        override fun submitFrame() {
            countPortCall()
            submitCount++
            if (eosCount > 0) {
                ignoredAfterEos++ // 実機の "EOS is sent, ignoring frame" に相当する
                return
            }
            val acceptAt = if (acceptLatencyNanos == NEVER) NEVER else saturatingAdd(nowNanos, acceptLatencyNanos)
            frames += Frame(acceptAtNanos = acceptAt, ptsUs = nowNanos / 1_000L)
            settleAcceptances()
        }

        override fun signalEndOfInputStream() {
            countPortCall()
            if (eosCount > 0) {
                throw AssertionError("fake: signalEndOfInputStream が 2 回呼ばれた ${describe()}")
            }
            eosCount = 1
            eosAtNanos = nowNanos
            settleAcceptances()
            discardedByEos += frames.size - settledFrames
            settledFrames = frames.size
            if (!formatScheduled) {
                formatScheduled = true
                schedule(nowNanos, format)
            }
            val payloadAt = max(nowNanos, payloadNotBeforeNanos)
            val held = heldPayloadPtsUs.toList()
            heldPayloadPtsUs.clear()
            val mergeLast = payloadRidesOnEosBuffer && held.isNotEmpty()
            val separate = if (mergeLast) held.dropLast(1) else held
            separate.forEach { schedule(payloadAt, payloadBuffer(it)) }
            val eosAt = maxOf(nowNanos, latestScheduledNanos(), if (mergeLast) payloadAt else 0L)
            val eosBuffer = if (mergeLast) {
                Buffer(sizeBytes = PAYLOAD_BYTES, codecConfig = false, endOfStream = true, presentationTimeUs = held.last())
            } else {
                Buffer(sizeBytes = 0, codecConfig = false, endOfStream = true, presentationTimeUs = nowNanos / 1_000L)
            }
            schedule(eosAt, eosBuffer)
        }

        override fun dequeue(timeoutUs: Long): AndroidEncoderVideoProbeOutput {
            countPortCall()
            dequeueCount++
            if (dequeueCount == failOnDequeueCall) {
                val failure = IllegalStateException("fake: dequeue #$dequeueCount で注入した失敗")
                injectedFailure = failure
                throw failure
            }
            if (timeoutUs > maxDequeueTimeoutUs) maxDequeueTimeoutUs = timeoutUs
            val limitNanos: Long? = when {
                timeoutUs < 0L -> null
                timeoutUs > (Long.MAX_VALUE - nowNanos) / 1_000L -> Long.MAX_VALUE
                else -> nowNanos + timeoutUs * 1_000L
            }
            while (true) {
                val ready = queue.minWithOrNull(scheduleOrder)?.takeIf { it.atNanos <= nowNanos }
                if (ready != null) return deliver(ready)
                val next = nextEventNanos()
                if (next != null && (limitNanos == null || next <= limitNanos)) {
                    advanceTo(next)
                    continue
                }
                if (limitNanos == null) {
                    throw AssertionError("fake: 無期限の dequeue だが今後の出力がない(実機ではハングする) ${describe()}")
                }
                advanceTo(limitNanos)
                return TryAgainLater
            }
        }

        fun deadlinePlusOneTimeoutNanos(): Long =
            if (maxDequeueTimeoutUs > (Long.MAX_VALUE - DEADLINE_NANOS) / 1_000L) {
                Long.MAX_VALUE
            } else {
                DEADLINE_NANOS + maxDequeueTimeoutUs * 1_000L
            }

        fun describe(): String =
            "(now=${nowNanos}ns submit=$submitCount accepted=$acceptedFrames discardedByEos=$discardedByEos " +
                "ignoredAfterEos=$ignoredAfterEos eos=$eosCount@${eosAtNanos}ns dequeue=$dequeueCount " +
                "payloadDelivered=$deliveredPayloadBuffers nonPayloadDelivered=$deliveredNonPayloadBuffers " +
                "maxTimeoutUs=$maxDequeueTimeoutUs)"

        private fun countPortCall() {
            if (injectedFailure != null) portCallsAfterFailure++
            portCalls++
            if (portCalls > MAX_PORT_CALLS) {
                throw AssertionError("fake guard: port の呼び出しが $MAX_PORT_CALLS 回を超えた ${describe()}")
            }
        }

        private fun advanceTo(targetNanos: Long) {
            check(targetNanos >= nowNanos) { "fake: 時刻は戻せない" }
            if (targetNanos > MAX_VIRTUAL_NANOS) {
                throw AssertionError("fake guard: 仮想時刻が 3 秒を超える (target=${targetNanos}ns) ${describe()}")
            }
            nowNanos = targetNanos
            settleAcceptances()
        }

        /** 受理時刻を迎えた未受理フレームを順に受理する。フレームの受理時刻は単調非減少。 */
        private fun settleAcceptances() {
            while (settledFrames < frames.size) {
                val frame = frames[settledFrames]
                if (frame.acceptAtNanos > nowNanos) return
                settledFrames++
                acceptedFrames++
                if (!formatScheduled) {
                    formatScheduled = true
                    schedule(frame.acceptAtNanos, format)
                    schedule(
                        frame.acceptAtNanos,
                        Buffer(sizeBytes = CONFIG_BYTES, codecConfig = true, endOfStream = false, presentationTimeUs = 0L)
                    )
                }
                when (mode) {
                    Mode.Immediate ->
                        schedule(max(frame.acceptAtNanos, payloadNotBeforeNanos), payloadBuffer(frame.ptsUs))
                    Mode.HeldUntilEos ->
                        heldPayloadPtsUs += frame.ptsUs
                    Mode.ConfigAndEmptyOnly ->
                        schedule(
                            frame.acceptAtNanos,
                            Buffer(sizeBytes = 0, codecConfig = false, endOfStream = false, presentationTimeUs = frame.ptsUs)
                        )
                }
            }
        }

        private fun nextEventNanos(): Long? {
            val nextOutput = queue.minOfOrNull { it.atNanos }
            val nextAcceptance = frames.getOrNull(settledFrames)?.acceptAtNanos?.takeIf { it != NEVER }
            return listOfNotNull(nextOutput, nextAcceptance).minOrNull()
        }

        private fun latestScheduledNanos(): Long = queue.maxOfOrNull { it.atNanos } ?: nowNanos

        private fun schedule(atNanos: Long, output: AndroidEncoderVideoProbeOutput) {
            queue += Scheduled(atNanos = atNanos, seq = nextSeq++, output = output)
        }

        private fun deliver(item: Scheduled): AndroidEncoderVideoProbeOutput {
            queue.remove(item)
            val output = item.output
            if (output is Buffer) {
                if (!output.codecConfig && output.sizeBytes > 0) {
                    deliveredPayloadBuffers++
                } else {
                    deliveredNonPayloadBuffers++
                }
            }
            return output
        }

        private fun payloadBuffer(ptsUs: Long): Buffer =
            Buffer(sizeBytes = PAYLOAD_BYTES, codecConfig = false, endOfStream = false, presentationTimeUs = ptsUs)
    }

    private companion object {
        const val DEADLINE_NANOS = 1_500_000_000L
        const val MAX_VIRTUAL_NANOS = 3_000_000_000L
        const val MAX_PORT_CALLS = 10_000
        const val NEVER = Long.MAX_VALUE
        const val CONFIG_BYTES = 32
        const val PAYLOAD_BYTES = 1024

        val TARGET = AndroidEncoderVideoOutputTarget(width = 1280, height = 720, nominalFrameRate = 30)
        val DEFAULT_FORMAT = FormatChanged(width = 1280, height = 720, frameRate = 30.0)

        fun ms(value: Long): Long = value * 1_000_000L

        fun saturatingAdd(a: Long, b: Long): Long = if (b > Long.MAX_VALUE - a) Long.MAX_VALUE else a + b
    }
}
