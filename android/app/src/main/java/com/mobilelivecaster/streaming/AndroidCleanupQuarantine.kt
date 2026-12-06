package com.mobilelivecaster.streaming

import java.util.ArrayDeque

internal class AndroidCleanupQuarantine<Owner : Any> {
    private val owners = ArrayDeque<Owner>()

    @Synchronized
    fun retain(owner: Owner) {
        if (owners.none { it === owner }) {
            owners.addLast(owner)
        }
    }

    @Synchronized
    fun release(owner: Owner) {
        owners.removeAll { it === owner }
    }

    fun complete(owner: Owner, released: Boolean) {
        if (released) {
            release(owner)
        }
    }

    @Synchronized
    fun contains(owner: Owner): Boolean = owners.any { it === owner }

    @Synchronized
    fun size(): Int = owners.size
}

internal object AndroidDirectStreamCleanupQuarantine {
    private val quarantine = AndroidCleanupQuarantine<AndroidMediaCodecDirectStream>()

    fun retain(stream: AndroidMediaCodecDirectStream) {
        quarantine.retain(stream)
    }

    fun release(stream: AndroidMediaCodecDirectStream) {
        quarantine.release(stream)
    }

    fun complete(stream: AndroidMediaCodecDirectStream, released: Boolean) {
        quarantine.complete(stream, released)
    }

    fun contains(stream: AndroidMediaCodecDirectStream): Boolean = quarantine.contains(stream)
}
