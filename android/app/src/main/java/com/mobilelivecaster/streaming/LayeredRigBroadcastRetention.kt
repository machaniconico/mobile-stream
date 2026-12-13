package com.mobilelivecaster.streaming

import java.io.File
import java.util.concurrent.locks.ReentrantLock
import kotlin.concurrent.withLock
import org.json.JSONArray
import org.json.JSONObject

/**
 * Package directories that the native session received while it was not idle. Staging and discard never remove a
 * package whose id is in this ledger. Lock order: the `LiveCasterSession` monitor or the staging process lock may be
 * held when [lock] is taken; never call back into `LiveCasterSession` while holding [lock].
 */
internal object LayeredRigBroadcastRetention {
    val lock: ReentrantLock = ReentrantLock()

    private val directories = LinkedHashSet<String>()

    fun resetTo(renderGraphJson: String) {
        val extracted = packageDirectories(renderGraphJson)
        lock.withLock {
            directories.clear()
            directories.addAll(extracted)
        }
    }

    fun add(renderGraphJson: String, transitionJson: String) {
        val extracted = packageDirectories(renderGraphJson) + transitionPackageDirectories(transitionJson)
        lock.withLock { directories.addAll(extracted) }
    }

    fun clear() {
        lock.withLock { directories.clear() }
    }

    /** The ledger's directories that pass `LayeredRigPackageReferencePolicy.resolve`, reduced to their final element. */
    fun packageIds(packagesRoot: File): Set<String> {
        val snapshot = lock.withLock { directories.toList() }
        return snapshot.mapNotNullTo(LinkedHashSet()) { LayeredRigPackageReferencePolicy.resolve(it, packagesRoot)?.name }
    }

    /** Pure. `payload.packageDirectory` of every `layered-rig` node in a render graph array; never throws. */
    fun packageDirectories(renderGraphJson: String): Set<String> =
        try {
            directoriesIn(JSONArray(renderGraphJson))
        } catch (_: Exception) {
            emptySet()
        }

    /** Pure. The same extraction over `outgoingRenderGraph` of a native scene transition; never throws. */
    fun transitionPackageDirectories(transitionJson: String): Set<String> =
        try {
            val outgoing = JSONObject(transitionJson).opt("outgoingRenderGraph")
            if (outgoing is JSONArray) directoriesIn(outgoing) else emptySet()
        } catch (_: Exception) {
            emptySet()
        }

    private fun directoriesIn(graph: JSONArray): Set<String> {
        val result = LinkedHashSet<String>()
        for (index in 0 until graph.length()) {
            val node = graph.opt(index) as? JSONObject ?: continue
            if (node.opt("kind") != LayeredRigSourcePayload.KIND) continue
            val payload = node.opt("payload") as? JSONObject ?: continue
            val directory = payload.opt("packageDirectory") as? String ?: continue
            if (directory.isNotEmpty()) result.add(directory)
        }
        return result
    }
}
