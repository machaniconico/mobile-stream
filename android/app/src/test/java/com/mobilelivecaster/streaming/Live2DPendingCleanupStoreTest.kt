package com.mobilelivecaster.streaming

import android.app.Application
import android.content.Context
import android.content.SharedPreferences
import org.junit.Assert.assertEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [24], application = Application::class)
class Live2DPendingCleanupStoreTest {
    private lateinit var preferences: SharedPreferences
    private lateinit var store: Live2DPendingCleanupStore

    @Before
    fun setUp() {
        preferences = RuntimeEnvironment.getApplication()
            .getSharedPreferences("live2d-cleanup-test", Context.MODE_PRIVATE)
        preferences.edit().clear().commit()
        store = Live2DPendingCleanupStore(preferences, maximumEntries = 2)
    }

    @Test
    fun `persists unique cleanup records and removes them idempotently`() {
        store.add("file:///models/first.model3.json")
        store.add("file:///models/first.model3.json")
        store.add("file:///models/second.model3.json")

        val restartedStore = Live2DPendingCleanupStore(preferences, maximumEntries = 2)
        assertEquals(
            setOf(
                "file:///models/first.model3.json",
                "file:///models/second.model3.json"
            ),
            restartedStore.pendingUris()
        )

        store.remove("file:///models/first.model3.json")
        store.remove("file:///models/first.model3.json")
        assertEquals(setOf("file:///models/second.model3.json"), store.pendingUris())
    }

    @Test
    fun `bounds and validates persisted cleanup records`() {
        store.add("file:///models/first.model3.json")
        store.add("file:///models/second.model3.json")

        assertThrows(IllegalArgumentException::class.java) {
            store.add("file:///models/third.model3.json")
        }
        val blankError = assertThrows(IllegalArgumentException::class.java) { store.add(" ") }
        assertTrue(blankError.message.orEmpty().contains("invalid"))
    }
}
