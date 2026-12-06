package com.mobilelivecaster.streaming

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidEncoderVideoProbeTimingTest {
    private class FakePort : AndroidEncoderVideoProbePort {
        var nowUs = 0L
        val submitStartsUs = mutableListOf<Long>()
        val acceptedAtUs = mutableListOf<Long>()
        val eosAtUs = mutableListOf<Long>()
        val events = mutableListOf<String>()
        var payloadSeenAtUs: Long? = null
        private var dequeueCalls = 0
        private var emitted = 0

        override fun nanoTime(): Long = nowUs * 1_000L

        override fun submitFrame() {
            check(submitStartsUs.size < 64) { "unbounded submit loop: $events" }
            val start = nowUs
            submitStartsUs += start
            if (eosAtUs.isEmpty()) acceptedAtUs += start + SUBMIT_US + ACCEPT_US
            nowUs = start + SUBMIT_US
            events += "submit@$start..$nowUs"
        }

        override fun signalEndOfInputStream() {
            eosAtUs += nowUs
            acceptedAtUs.removeAll { it > nowUs } // early EOS drops frames not yet accepted
            events += "eos@$nowUs"
        }

        private fun schedule(): List<Pair<Long, AndroidEncoderVideoProbeOutput>> {
            val accepted = acceptedAtUs.firstOrNull() ?: return emptyList()
            val out = mutableListOf<Pair<Long, AndroidEncoderVideoProbeOutput>>(
                accepted to AndroidEncoderVideoProbeOutput.FormatChanged(1280, 720, 30.0),
                accepted to AndroidEncoderVideoProbeOutput.Buffer(32, true, false, 0L),
            )
            val eos = eosAtUs.firstOrNull() ?: return out
            out += (eos + PAYLOAD_DELAY_US) to AndroidEncoderVideoProbeOutput.Buffer(4096, false, false, 0L)
            out += (eos + PAYLOAD_DELAY_US) to AndroidEncoderVideoProbeOutput.Buffer(0, false, true, 33_333L)
            return out
        }

        override fun dequeue(timeoutUs: Long): AndroidEncoderVideoProbeOutput {
            check(++dequeueCalls <= 10_000) { "unbounded dequeue loop: $events" }
            check(timeoutUs >= 0) { "infinite dequeue timeout $timeoutUs" }
            check(nowUs <= 10_000_000L) { "virtual time runaway: $events" }
            val next = schedule().getOrNull(emitted)
            if (next == null || next.first > nowUs + timeoutUs) {
                nowUs += timeoutUs
                return AndroidEncoderVideoProbeOutput.TryAgainLater
            }
            nowUs = maxOf(nowUs, next.first)
            emitted++
            val output = next.second
            if (output is AndroidEncoderVideoProbeOutput.Buffer && output.sizeBytes > 0 &&
                !output.codecConfig && payloadSeenAtUs == null) payloadSeenAtUs = nowUs
            events += "$output@$nowUs"
            return output
        }
    }

    @Test
    fun slowSubmitAcceptsFirstFrameThenObservesDelayedPayloadWithinBudget() {
        val port = FakePort()
        val observation = AndroidEncoderVideoProbeDriver.run(port)
        val trace = port.events.joinToString()
        val firstAccept = port.acceptedAtUs.firstOrNull()
        assertNotNull("first frame never accepted: $trace", firstAccept)
        assertEquals("first accept latency: $trace", port.submitStartsUs.first() + 800_000L, firstAccept)
        assertEquals("exactly one EOS: $trace", 1, port.eosAtUs.size)
        val eos = port.eosAtUs.single()
        assertTrue("first frame accepted after EOS: $trace", firstAccept!! < eos)
        assertTrue("EOS at ${eos}us outside 1100..1120ms: $trace", eos in 1_100_000L..1_120_000L)
        assertEquals("payload timing: $trace", eos + PAYLOAD_DELAY_US, port.payloadSeenAtUs)
        assertTrue("payload not counted: $trace", observation.encodedOutputCount >= 1)
        assertTrue("format not observed: $trace", observation.formatObserved)
        assertTrue("ended ${port.nowUs}us > 1.5s budget: $trace", port.nowUs <= BUDGET_US)
        val result = AndroidEncoderVideoOutputEvaluator.evaluate(AndroidEncoderVideoOutputTarget(1280, 720, 30), observation)
        assertTrue("evaluator rejected: $trace", result.passed)
    }

    private companion object {
        const val SUBMIT_US = 550_000L
        const val ACCEPT_US = 250_000L
        const val PAYLOAD_DELAY_US = 300_000L
        const val BUDGET_US = 1_500_000L
    }
}
