package com.mobilelivecaster.streaming

import com.mobilelivecaster.streaming.AndroidFaceCameraOwner.StartResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

class AndroidFaceCameraOwnerTest {
    private class Dev(val name: String) { override fun toString() = "Dev($name)" }
    private class Frame(val name: String) { override fun toString() = "Frame($name)" }
    private class Acks { var n = 0 }
    private class Live(val run: Long, val dev: Dev, val results: List<StartResult>)

    private class FakeDriver : AndroidFaceCameraOwner.Driver<Dev> {
        var permitted = true
        var openFailure: Throwable? = null
        val log = mutableListOf<String>()
        val prompts = mutableListOf<Long>()
        val opens = mutableListOf<Long>()
        val configures = mutableListOf<Pair<Long, Dev>>()
        val retires = mutableListOf<Long>()
        val closes = mutableListOf<Pair<Long, Dev>>()
        val releases = mutableListOf<Long>()
        override fun hasPermission() = permitted
        override fun requestPermission(prompt: Long) { log += "prompt:$prompt"; prompts += prompt }
        override fun open(run: Long) { log += "open:$run"; opens += run; openFailure?.let { throw it } }
        override fun configure(run: Long, device: Dev) { log += "configure:$run:$device"; configures += run to device }
        override fun retire(run: Long) { log += "retire:$run"; retires += run }
        override fun close(run: Long, device: Dev) { log += "close:$run:$device"; closes += run to device }
        override fun release(run: Long) { log += "release:$run"; releases += run }
    }

    private val driver = FakeDriver()
    private val owner = AndroidFaceCameraOwner<Dev, Frame>(driver)
    private val started = listOf<StartResult>(StartResult.Started)
    private val cancelled = listOf<StartResult>(StartResult.Cancelled)

    private fun start(): MutableList<StartResult> = mutableListOf<StartResult>().also { r -> owner.start { r += it } }
    private fun stop(): Acks = Acks().also { a -> owner.stop { a.n++ } }
    private fun running(name: String): Live {
        val r = start()
        val run = driver.opens.last()
        val dev = Dev(name)
        owner.deviceOpened(run, dev)
        owner.captureReady(run, dev)
        assertEquals(started, r)
        return Live(run, dev, r)
    }

    @Test fun startSucceedsOnlyAfterCaptureReady() {
        val r = start()
        val run = driver.opens.single()
        assertTrue(r.isEmpty())
        val dev = Dev("a")
        owner.deviceOpened(run, dev)
        assertEquals(listOf(run to dev), driver.configures)
        assertTrue(r.isEmpty())
        owner.captureReady(run, dev)
        assertEquals(started, r)
        val frame = Frame("f")
        assertTrue(owner.publish(run, frame))
        assertSame(frame, owner.readFrame())
    }

    @Test fun stopBeforeOpenCancelsStartAndAcksOnlyOnMatchingClose() {
        val r = start()
        val run = driver.opens.single()
        val s = stop()
        assertEquals(cancelled, r)
        assertEquals(listOf(run), driver.retires)
        assertEquals(0, s.n)
        val late = Dev("late")
        owner.deviceOpened(run, late)
        assertTrue(driver.configures.isEmpty())
        assertFalse(owner.canConfigure(run, late))
        assertEquals(listOf(run to late), driver.closes)
        assertEquals(0, s.n)
        owner.deviceClosed(run, Dev("other"))
        assertEquals(0, s.n)
        assertTrue(driver.releases.isEmpty())
        owner.deviceClosed(run, late)
        assertEquals(1, s.n)
        assertEquals(listOf(run), driver.releases)
        assertEquals(cancelled, r)
    }

    @Test fun stopAfterRunningWaitsForOwnDeviceClosure() {
        val a = running("a")
        val s = stop()
        assertEquals(listOf(a.run), driver.retires)
        assertEquals(listOf(a.run to a.dev), driver.closes)
        assertFalse(owner.publish(a.run, Frame("late")))
        assertEquals(0, s.n)
        owner.deviceClosed(a.run, Dev("mismatch"))
        assertEquals(0, s.n)
        owner.deviceClosed(a.run, a.dev)
        assertEquals(1, s.n)
        assertEquals(listOf(a.run), driver.releases)
        assertEquals(started, a.results)
    }

    @Test fun synchronousOpenFailureFailsStartAndTearsDownLocally() {
        val boom = IllegalStateException("boom")
        driver.openFailure = boom
        val r = start()
        val failed = r.single() as StartResult.Failed
        assertEquals("face_tracker_start_failed", failed.code)
        assertSame(boom, failed.error)
        assertTrue(driver.closes.isEmpty())
        assertEquals(driver.opens, driver.releases)
        assertEquals(1, stop().n)
    }

    @Test fun stopThenStartWhileClosingQueuesUntilOldDeviceClosed() {
        val a = running("a")
        val s = stop()
        val rB = start()
        assertEquals(1, driver.opens.size)
        owner.deviceClosed(a.run, Dev("wrong"))
        assertEquals(1, driver.opens.size)
        assertEquals(0, s.n)
        owner.deviceClosed(a.run, a.dev)
        assertEquals(1, s.n)
        assertEquals(2, driver.opens.size)
        val runB = driver.opens[1]
        assertNotEquals(a.run, runB)
        assertTrue(driver.log.indexOf("release:${a.run}") < driver.log.indexOf("open:$runB"))
        val devB = Dev("b")
        owner.deviceOpened(runB, devB)
        assertTrue(rB.isEmpty())
        owner.captureReady(runB, devB)
        assertEquals(started, rB)
    }

    @Test fun staleRunEventsCannotDisturbNewerRun() {
        val a = running("a")
        stop()
        val rB = start()
        owner.deviceClosed(a.run, a.dev)
        val runB = driver.opens.last()
        val devB = Dev("b")
        owner.deviceOpened(runB, devB)
        owner.captureReady(runB, devB)
        val frame = Frame("b")
        assertTrue(owner.publish(runB, frame))
        val staleDev = Dev("a2")
        owner.deviceOpened(a.run, staleDev)
        assertTrue(driver.closes.contains(a.run to staleDev))
        owner.setupFailed(a.run, a.dev, RuntimeException("stale setup"))
        owner.deviceFailed(a.run, a.dev, RuntimeException("stale error"))
        owner.deviceClosed(a.run, a.dev)
        owner.deviceClosed(a.run, staleDev)
        owner.captureReady(a.run, a.dev)
        assertFalse(owner.publish(a.run, Frame("stale")))
        assertFalse(owner.canConfigure(a.run, a.dev))
        assertTrue(driver.closes.none { it.first == runB || it.second === devB })
        assertFalse(runB in driver.retires)
        assertFalse(runB in driver.releases)
        assertSame(frame, owner.readFrame())
        assertEquals(started, rB)
        val s = stop()
        assertEquals(0, s.n)
        owner.deviceClosed(runB, devB)
        assertEquals(1, s.n)
    }

    @Test fun duplicateStartsShareOneSetupAndStopsJoin() {
        val r1 = start()
        val r2 = start()
        assertEquals(1, driver.opens.size)
        val run = driver.opens.single()
        val dev = Dev("a")
        owner.deviceOpened(run, dev)
        assertEquals(1, driver.configures.size)
        owner.captureReady(run, dev)
        assertEquals(started, r1)
        assertEquals(started, r2)
        val s1 = stop()
        val s2 = stop()
        assertEquals(listOf(run to dev), driver.closes)
        assertEquals(0, s1.n + s2.n)
        owner.deviceClosed(run, dev)
        assertEquals(1, s1.n)
        assertEquals(1, s2.n)
    }

    @Test fun repeatedStopDropsQueuedStart() {
        val a = running("a")
        val s1 = stop()
        val rB = start()
        val s2 = stop()
        assertEquals(cancelled, rB)
        assertEquals(0, s1.n + s2.n)
        owner.deviceClosed(a.run, a.dev)
        assertEquals(1, s1.n)
        assertEquals(1, s2.n)
        assertEquals(1, driver.opens.size)
    }

    @Test fun grantWithoutWaitingStartDoesNotOpen() {
        driver.permitted = false
        val rA = start()
        val prompt = driver.prompts.single()
        val s = stop()
        assertEquals(cancelled, rA)
        assertEquals(1, s.n)
        driver.permitted = true
        owner.permissionResult(prompt)
        assertTrue(driver.opens.isEmpty())
        assertEquals(cancelled, rA)
    }

    @Test fun waitingStartReusesOutstandingPromptAndStaleIdIsIgnored() {
        driver.permitted = false
        val rA = start()
        val prompt = driver.prompts.single()
        stop()
        val rB = start()
        assertEquals(listOf(prompt), driver.prompts)
        driver.permitted = true
        owner.permissionResult(prompt + 100)
        assertTrue(driver.opens.isEmpty())
        assertTrue(rB.isEmpty())
        owner.permissionResult(prompt)
        val run = driver.opens.single()
        val dev = Dev("b")
        owner.deviceOpened(run, dev)
        owner.captureReady(run, dev)
        assertEquals(cancelled, rA)
        assertEquals(started, rB)
    }

    @Test fun deniedPermissionFailsCurrentStartWithMissingCode() {
        driver.permitted = false
        val r = start()
        val prompt = driver.prompts.single()
        owner.permissionResult(prompt)
        assertEquals("camera_permission_missing", (r.single() as StartResult.Failed).code)
        assertTrue(driver.opens.isEmpty())
        assertEquals(1, stop().n)
        start()
        assertEquals(2, driver.prompts.size)
        assertNotEquals(prompt, driver.prompts[1])
    }

    @Test fun runtimeDeviceErrorClosesOwnDeviceWithoutResettlingStart() {
        val a = running("a")
        owner.deviceFailed(a.run, a.dev, RuntimeException("disconnected"))
        assertEquals(listOf(a.run to a.dev), driver.closes)
        assertEquals(started, a.results)
        val s = stop()
        assertEquals(0, s.n)
        owner.deviceClosed(a.run, a.dev)
        assertEquals(1, s.n)
        assertEquals(started, a.results)
    }
}
