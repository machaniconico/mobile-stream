package com.mobilelivecaster.streaming

internal class Live2DEvidenceLogger(
    private val nowMs: () -> Long,
    private val schedule: (Runnable, Long) -> Unit,
    private val cancel: (Runnable) -> Unit,
    private val log: (String) -> Unit
) {
    private var lastLogged: String? = null
    private var nextLogAtMs = 0L
    private var pending: String? = null
    private val trailingLog = Runnable { drain() }

    @Synchronized
    fun submit(json: String) {
        pending = json.takeUnless { it == lastLogged }
        drain()
    }

    @Synchronized
    fun flush() {
        cancel(trailingLog)
        logPending(nowMs())
    }

    @Synchronized
    private fun drain() {
        cancel(trailingLog)
        if (pending == null) return

        val now = nowMs()
        val remainingMs = nextLogAtMs - now
        if (remainingMs > 0L) {
            schedule(trailingLog, remainingMs)
        } else {
            logPending(now)
        }
    }

    private fun logPending(now: Long) {
        val json = pending ?: return
        pending = null
        log(json)
        lastLogged = json
        nextLogAtMs = now + 1_000L
    }
}
