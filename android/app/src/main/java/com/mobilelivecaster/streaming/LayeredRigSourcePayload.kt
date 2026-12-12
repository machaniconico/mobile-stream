package com.mobilelivecaster.streaming

import java.io.File
import org.json.JSONObject

/** Identifies one staged package. [packageHash] is an opaque re-stage token in PR 4; it is not checked against content. */
internal data class LayeredRigBinding(val packageDirectory: String, val packageHash: String?)

internal sealed interface LayeredRigSourceParse {
    class Valid(
        val binding: LayeredRigBinding,
        val pose: AndroidLayeredRigPose,
        val invalidPoseFields: Set<String>,
    ) : LayeredRigSourceParse

    data class Invalid(val code: String) : LayeredRigSourceParse
}

/** Lexical policy only: no I/O, no canonicalisation, no trimming. */
internal object LayeredRigPackageReferencePolicy {
    const val ROOT_DIRECTORY_NAME = "layered-rig-packages"
    private const val MAX_PATH_LENGTH = 1024
    private val packageName = Regex("[A-Za-z0-9][A-Za-z0-9_-]{0,95}")

    fun packagesRoot(filesDir: File): File = File(filesDir, ROOT_DIRECTORY_NAME)

    fun resolve(packageDirectory: String, packagesRoot: File): File? {
        if (packageDirectory.isEmpty() || packageDirectory.length > MAX_PATH_LENGTH) return null
        val prefix = packagesRoot.absolutePath + "/"
        if (!packageDirectory.startsWith(prefix)) return null
        val name = packageDirectory.substring(prefix.length)
        if (!packageName.matches(name)) return null
        return File(packageDirectory)
    }
}

internal object LayeredRigSourcePayload {
    const val KIND = "layered-rig"
    const val PACKAGE_DIR_ERROR = "E_RIG_PAYLOAD_PACKAGE_DIR"
    const val PACKAGE_HASH_ERROR = "E_RIG_PAYLOAD_PACKAGE_HASH"
    val POSE_KEYS: Set<String> = linkedSetOf(
        "headYaw", "headPitch", "headRoll", "mouthOpen", "blink", "blinkL", "blinkR", "breathing",
    )
    private val packageHash = Regex("[0-9a-f]{64}")

    /** Pure function. Pose problems never hide the rig; package problems fail closed. */
    fun parse(payload: JSONObject, packagesRoot: File): LayeredRigSourceParse {
        val directory = payload.opt("packageDirectory") as? String
            ?: return LayeredRigSourceParse.Invalid(PACKAGE_DIR_ERROR)
        LayeredRigPackageReferencePolicy.resolve(directory, packagesRoot)
            ?: return LayeredRigSourceParse.Invalid(PACKAGE_DIR_ERROR)
        // Only an absent key means "no hash"; an explicit JSON null is a malformed hash.
        val hash = when (val raw = payload.opt("packageHash")) {
            null -> if (payload.has("packageHash")) return LayeredRigSourceParse.Invalid(PACKAGE_HASH_ERROR) else null
            JSONObject.NULL -> return LayeredRigSourceParse.Invalid(PACKAGE_HASH_ERROR)
            is String -> raw.takeIf(packageHash::matches) ?: return LayeredRigSourceParse.Invalid(PACKAGE_HASH_ERROR)
            else -> return LayeredRigSourceParse.Invalid(PACKAGE_HASH_ERROR)
        }

        val invalid = linkedSetOf<String>()
        // Clamp in Double first: a finite extreme such as 1e300 would become Infinity through toFloat().
        fun number(key: String, min: Double): Float? {
            if (!payload.has(key)) return null
            val value = (payload.opt(key) as? Number)?.toDouble()
            if (value == null || !value.isFinite()) {
                invalid.add(key)
                return null
            }
            return value.coerceIn(min, 1.0).toFloat()
        }

        val yaw = number("headYaw", -1.0)
        val pitch = number("headPitch", -1.0)
        val roll = number("headRoll", -1.0)
        val mouth = number("mouthOpen", 0.0)
        val blink = number("blink", 0.0)
        val blinkL = number("blinkL", 0.0)
        val blinkR = number("blinkR", 0.0)
        val breathing = number("breathing", 0.0)
        val pose = AndroidLayeredRigPose(
            headYaw = yaw ?: 0f,
            headPitch = pitch ?: 0f,
            headRoll = roll ?: 0f,
            eyeBlinkL = blinkL ?: blink ?: 0f,
            eyeBlinkR = blinkR ?: blink ?: 0f,
            mouthOpen = mouth ?: 0f,
            breath = breathing ?: 0f,
        )
        return LayeredRigSourceParse.Valid(LayeredRigBinding(directory, hash), pose, invalid)
    }
}
