package com.mobilelivecaster.streaming

import com.mobilelivecaster.BuildConfig
import java.io.File

/**
 * Layered-rig constants exported to JS through `LiveCasterNativeModule.getConstants()`.
 * `layeredRigEnabled` mirrors the build-time flag; `layeredRigPackagesRoot` is the absolute root that
 * `LayeredRigSourcePayload` accepts for `packageDirectory`.
 */
internal object LayeredRigNativeConstants {
    const val ENABLED_KEY = "layeredRigEnabled"
    const val PACKAGES_ROOT_KEY = "layeredRigPackagesRoot"

    fun values(filesDir: File, enabled: Boolean = BuildConfig.LAYERED_RIG_ENABLED): Map<String, Any> = mapOf(
        ENABLED_KEY to enabled,
        PACKAGES_ROOT_KEY to LayeredRigPackageReferencePolicy.packagesRoot(filesDir).absolutePath
    )
}
