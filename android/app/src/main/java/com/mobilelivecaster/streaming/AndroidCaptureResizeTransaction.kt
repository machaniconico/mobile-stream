package com.mobilelivecaster.streaming

import java.util.ArrayDeque
import java.util.concurrent.atomic.AtomicReference

internal data class AndroidCaptureResizeTransactionResult<Reader : Any>(
    val reader: Reader,
    val previousReaderCloseFailure: Throwable?
)

internal class AndroidCaptureResizeMailbox {
    private val pendingSize = AtomicReference<AndroidVideoCaptureSize?>(null)

    fun request(size: AndroidVideoCaptureSize) {
        pendingSize.set(size)
    }

    fun takePending(): AndroidVideoCaptureSize? = pendingSize.getAndSet(null)

    fun clear() {
        pendingSize.set(null)
    }
}

internal class AndroidRetainedCloseQueue<Resource : Any> {
    private val resources = ArrayDeque<Resource>()

    @Synchronized
    fun retain(resource: Resource) {
        if (resources.none { it === resource }) {
            resources.addLast(resource)
        }
    }

    @Synchronized
    fun drain(): List<Resource> = buildList(resources.size) {
        while (resources.isNotEmpty()) {
            add(resources.removeFirst())
        }
    }

    @Synchronized
    fun size(): Int = resources.size
}

internal object AndroidCaptureResizeTransaction {
    fun <Reader : Any, Surface : Any> execute(
        currentSize: AndroidVideoCaptureSize,
        nextSize: AndroidVideoCaptureSize,
        previousReader: Reader?,
        createReader: (AndroidVideoCaptureSize) -> Reader,
        surfaceOf: (Reader) -> Surface,
        setSurface: (Surface?) -> Unit,
        resizeDisplay: (AndroidVideoCaptureSize) -> Unit,
        closeReader: (Reader) -> Unit,
        retainReaderForCloseRetry: (Reader) -> Unit
    ): AndroidCaptureResizeTransactionResult<Reader> {
        val nextReader = createReader(nextSize)
        try {
            setSurface(null)
            resizeDisplay(nextSize)
            setSurface(surfaceOf(nextReader))
        } catch (error: Throwable) {
            try {
                closeReader(nextReader)
            } catch (cleanupError: Throwable) {
                addDistinctSuppressed(error, cleanupError)
                try {
                    retainReaderForCloseRetry(nextReader)
                } catch (ownershipError: Throwable) {
                    addDistinctSuppressed(error, ownershipError)
                }
            }
            try {
                resizeDisplay(currentSize)
            } catch (resizeRollbackError: Throwable) {
                addDistinctSuppressed(error, resizeRollbackError)
            }
            try {
                setSurface(previousReader?.let(surfaceOf))
            } catch (surfaceRollbackError: Throwable) {
                addDistinctSuppressed(error, surfaceRollbackError)
            }
            throw error
        }

        val previousReaderCloseFailure = previousReader?.let { reader ->
            try {
                closeReader(reader)
                null
            } catch (error: Throwable) {
                try {
                    retainReaderForCloseRetry(reader)
                } catch (ownershipError: Throwable) {
                    addDistinctSuppressed(error, ownershipError)
                }
                error
            }
        }
        return AndroidCaptureResizeTransactionResult(
            reader = nextReader,
            previousReaderCloseFailure = previousReaderCloseFailure
        )
    }

    private fun addDistinctSuppressed(primary: Throwable, secondary: Throwable) {
        if (primary !== secondary) {
            primary.addSuppressed(secondary)
        }
    }
}
