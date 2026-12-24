package com.mobilelivecaster.streaming

internal object AndroidOnboardingStateStore {
    const val PREFS_NAME = "mobile_live_caster_first_run"
    const val KEY = "onboarding_state_v1"
    const val MAX_LENGTH = 256
    private val canonical = Regex("""^\{"version":1,"status":"(?:pending|skipped)","lastStepIndex":[0-3]\}$|^\{"version":1,"status":"completed","lastStepIndex":[0-3](?:,"completedAt":"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}\.[0-9]{3}Z")?\}$""")

    fun isCanonical(json: String) = json.length in 1..MAX_LENGTH && canonical.matches(json)

    @Synchronized
    fun load(read: () -> String?): String? {
        val value = read() ?: return null
        check(value.length <= MAX_LENGTH)
        return value.ifEmpty { null }
    }

    @Synchronized
    fun save(json: String, write: (String) -> Boolean, remove: () -> Boolean, read: () -> String?): Boolean =
        try {
            when {
                json.isEmpty() -> remove() && read() == null
                !isCanonical(json) -> false
                else -> write(json) && read() == json
            }
        } catch (_: Exception) {
            false
        }
}
