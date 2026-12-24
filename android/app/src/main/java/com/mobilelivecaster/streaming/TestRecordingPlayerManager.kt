package com.mobilelivecaster.streaming

import android.widget.MediaController
import android.widget.VideoView
import com.facebook.react.uimanager.SimpleViewManager
import com.facebook.react.uimanager.ThemedReactContext
import com.facebook.react.uimanager.annotations.ReactProp

internal class TestRecordingPlayerManager : SimpleViewManager<VideoView>() {
    override fun getName() = "LiveCasterTestRecordingPlayerView"
    override fun createViewInstance(context: ThemedReactContext) = VideoView(context).apply {
        setMediaController(MediaController(context))
        setOnErrorListener { _, _, _ -> visibility = android.view.View.INVISIBLE; true }
    }

    @ReactProp(name = "clipId")
    fun setClipId(view: VideoView, clipId: String?) {
        view.stopPlayback()
        view.visibility = android.view.View.INVISIBLE
        val file = TestRecordingPlayerSource.resolve(TestRecordingClipStore(view.context.cacheDir), clipId) ?: return
        view.visibility = android.view.View.VISIBLE
        view.setVideoPath(file.path)
        view.seekTo(1)
    }

    override fun onDropViewInstance(view: VideoView) {
        view.stopPlayback()
        super.onDropViewInstance(view)
    }
}
