package com.mobilelivecaster.streaming

import java.util.concurrent.ConcurrentHashMap

internal class AndroidSessionListenerRegistry<Listener : Any> {
    private class Registration<Listener : Any>(val listener: Listener) {
        var active: Boolean = true
    }

    private val registrations = ConcurrentHashMap<Listener, Registration<Listener>>()

    fun <Snapshot> add(
        listener: Listener,
        snapshotFactory: () -> Snapshot,
        notify: (Listener, Snapshot) -> Unit
    ) {
        val registration = Registration(listener)
        val previousRegistration = registrations.put(listener, registration)
        previousRegistration?.let(::deactivate)

        if (!isCurrent(registration)) return
        val snapshot = snapshotFactory()
        notifySafely(registration) { notify(listener, snapshot) }
    }

    fun remove(listener: Listener) {
        registrations.remove(listener)?.let(::deactivate)
    }

    fun <Snapshot> dispatch(
        snapshotFactory: () -> Snapshot,
        notify: (Listener, Snapshot) -> Unit
    ) {
        val registrationSnapshot = registrations.values.toList()
        registrationSnapshot.forEach { registration ->
            if (!isCurrent(registration)) return@forEach
            val snapshot = snapshotFactory()
            notifySafely(registration) { notify(registration.listener, snapshot) }
        }
    }

    private fun isCurrent(registration: Registration<Listener>): Boolean =
        registrations[registration.listener] === registration

    private fun notifySafely(registration: Registration<Listener>, notify: () -> Unit) {
        synchronized(registration) {
            if (!registration.active || !isCurrent(registration)) return
            try {
                notify()
            } catch (_: Throwable) {
                registration.active = false
                registrations.remove(registration.listener, registration)
            }
        }
    }

    private fun deactivate(registration: Registration<Listener>) {
        synchronized(registration) {
            registration.active = false
        }
    }
}
