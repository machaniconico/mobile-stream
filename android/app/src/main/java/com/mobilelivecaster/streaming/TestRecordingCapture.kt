package com.mobilelivecaster.streaming

import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.Bitmap
import android.graphics.PixelFormat
import android.graphics.Rect
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.*
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.view.Surface
import androidx.core.app.NotificationCompat
import androidx.core.content.ContextCompat
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import org.json.JSONObject

class TestRecordingService : Service() {
    companion object {
        internal val pending = ConcurrentHashMap<String, ((() -> Unit)?) -> Unit>()

        internal fun start(context: Context, id: String, mic: Boolean) {
            val intent = Intent(context, TestRecordingService::class.java).setAction(id).putExtra("mic", mic)
            ContextCompat.startForegroundService(context, intent)
        }
    }
    override fun onBind(intent: Intent?) = null
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val grant = pending.remove(intent?.action ?: "")
        val channel = "local-recording"
        try {
            if (Build.VERSION.SDK_INT >= 26) {
                getSystemService(NotificationManager::class.java).createNotificationChannel(
                    NotificationChannel(channel, "テスト録画", NotificationManager.IMPORTANCE_LOW))
            }
            val notification = NotificationCompat.Builder(this, channel).setContentTitle("テスト録画中")
                .setSmallIcon(android.R.drawable.ic_menu_camera).setOngoing(true).build()
            if (Build.VERSION.SDK_INT >= 29) {
                var types = ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION
                if (Build.VERSION.SDK_INT >= 30 && intent?.getBooleanExtra("mic", false) == true)
                    types = types or ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE
                startForeground(7311, notification, types)
            } else startForeground(7311, notification)
            if (grant == null) stopSelf(startId) else grant { stopSelf(startId) }
        } catch (_: Exception) {
            grant?.invoke(null)
            stopSelf(startId)
        }
        return START_NOT_STICKY
    }
}

internal class TestRecordingMuxTimeline(private val startUs: Long) {
    private var muxOriginUs: Long? = null
    var lastVideoUs = 0L
        private set
    private var lastAudioUs = 0L

    fun timestamp(isVideo: Boolean, key: Boolean, ptsUs: Long): Long? {
        // Surface timestamps use the monotonic clock. AAC input starts at frame zero.
        val elapsedUs = if (isVideo) ptsUs - startUs else ptsUs
        val origin = muxOriginUs ?: run {
            if (!isVideo || !key) return null
            muxOriginUs = elapsedUs
            elapsedUs
        }
        if (elapsedUs < origin) return null
        val relative = elapsedUs - origin
        return if (isVideo) maxOf(lastVideoUs, relative).also { lastVideoUs = it }
        else maxOf(lastAudioUs, relative).also { lastAudioUs = it }
    }
}

internal class TestRecordingCapture(private val context: Context, private val handler: Handler) : TestRecordingPipeline {
    var graph = ""
    var profile = JSONObject()
    var consent: Intent? = null
    var endService: (() -> Unit)? = null
    private var projection: MediaProjection? = null
    private var display: VirtualDisplay? = null
    private var reader: ImageReader? = null
    private var surface: Surface? = null
    private var bitmap: Bitmap? = null
    private var scene: AndroidSceneCompositor.CanvasComposition? = null
    private var video: MediaCodec? = null
    private var audio: MediaCodec? = null
    private var mixer: MicProcessingEffect? = null
    private var playback: AndroidPlaybackAudioCapture? = null
    private var mic: AndroidMicrophoneAudioCapture? = null
    private val delivery = AndroidPlaybackAudioDeliveryResult()
    private var muxer: MediaMuxer? = null
    private var running = false
    private var videoTrack = -1
    private var audioTrack = -1
    private var videoSamples = 0L
    private var audioSamples = 0L
    private lateinit var timeline: TestRecordingMuxTimeline
    private var written = 0L
    private var startNs = 0L
    private var nextFrame = 0L
    private var audioFrames = 0L
    private var revoked = false
    private lateinit var request: TestRecordingRequest

    override fun start(outputFile: File, request: TestRecordingRequest) {
        this.request = request
        val capture = checkNotNull(context.getSystemService(MediaProjectionManager::class.java)
            .getMediaProjection(Activity.RESULT_OK, checkNotNull(consent)))
        projection = capture
        revoked = false
        capture.registerCallback(object : MediaProjection.Callback() {
            override fun onStop() { if (projection === capture) revoked = true }
        }, handler)
        val w = request.width
        val h = request.height
        scene = AndroidSceneCompositor.prepareCanvas(context, graph).also { it.adopt(context) }
        reader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 3)
        display = checkNotNull(capture.createVirtualDisplay("Local preview", w, h, context.resources.displayMetrics.densityDpi,
            DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR, reader!!.surface, null, handler))
        video = MediaCodec.createEncoderByType("video/avc")
        video!!.configure(MediaFormat.createVideoFormat("video/avc", w, h).apply {
            setInteger(MediaFormat.KEY_COLOR_FORMAT, MediaCodecInfo.CodecCapabilities.COLOR_FormatSurface)
            setInteger(MediaFormat.KEY_BIT_RATE, request.videoBitrateKbps * 1000)
            setInteger(MediaFormat.KEY_FRAME_RATE, request.fps)
            setInteger(MediaFormat.KEY_I_FRAME_INTERVAL, 1)
        }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        surface = video!!.createInputSurface()
        video!!.start()
        val channels = LiveCasterSession.parseBroadcastMixer(profile.optJSONObject("broadcastMixer"))
        mixer = MicProcessingEffect(context, LiveCasterSession.parseMicEffects(profile.optJSONObject("micEffects")),
            channels, 48000).also { it.soundboard = LiveCasterSession.soundboard.mixer }
        val permitted = context.checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == 0
        if (permitted && request.includeMic && channels.mic.effectiveVolume() > 0) {
            mic = AndroidMicrophoneAudioCapture(context, 48000, AudioFormat.CHANNEL_IN_MONO, 2048) {}
            mic?.start()
        }
        if (permitted && channels.appAudio.effectiveVolume() > 0) {
            playback = AndroidPlaybackAudioCapture.create(context, capture, 48000, AudioFormat.CHANNEL_IN_STEREO, 2, 4096)
            playback?.start()
        }
        audio = MediaCodec.createEncoderByType("audio/mp4a-latm")
        audio!!.configure(MediaFormat.createAudioFormat("audio/mp4a-latm", 48000, 2).apply {
            setInteger(MediaFormat.KEY_AAC_PROFILE, MediaCodecInfo.CodecProfileLevel.AACObjectLC)
            setInteger(MediaFormat.KEY_BIT_RATE, request.audioBitrateKbps * 1000)
        }, null, null, MediaCodec.CONFIGURE_FLAG_ENCODE)
        audio!!.start()
        muxer = try { MediaMuxer(outputFile.path, MediaMuxer.OutputFormat.MUXER_OUTPUT_MPEG_4) }
            catch (_: Exception) { throw TestRecordingMuxerError() }
        videoSamples = 0
        audioSamples = 0
        written = 0
        audioFrames = 0
        nextFrame = 0
        startNs = System.nanoTime()
        timeline = TestRecordingMuxTimeline(startNs / 1000)
    }

    private fun feedAudio(eos: Boolean): Boolean {
        val codec = audio!!
        val index = codec.dequeueInputBuffer(0)
        if (index < 0) return false
        val pts = audioFrames * 1_000_000 / 48000
        if (eos) {
            codec.queueInputBuffer(index, 0, 0, pts, MediaCodec.BUFFER_FLAG_END_OF_STREAM)
            return true
        }
        val mono = ByteArray(2048)
        val count = mic?.readInto(mono) ?: 0
        val app = ByteArray(4096)
        playback?.readInto(app, app.size, delivery)
        val stereo = Pcm16AudioMixer.upmixCapturedMonoToStereo(mono, count)
        val pcm = mixer!!.processForBroadcast(stereo.pcm, stereo.validByteCount, app,
            if (playback == null) 0 else delivery.bytesRead, delivery.captureGeneration).pcm
        codec.getInputBuffer(index)!!.put(pcm)
        codec.queueInputBuffer(index, 0, pcm.size, pts, 0)
        audioFrames += pcm.size / 4
        return true
    }

    fun tick(session: TestRecordingSession) {
        val ns = System.nanoTime() - startNs
        if (revoked) { session.onEncoderFailure(); return }
        for (i in 0..3) if (audioFrames * 1_000_000_000 / 48000 <= ns && !feedAudio(false)) break
        drain(audio!!, false)
        if (ns >= nextFrame) {
            reader!!.acquireLatestImage()?.use { image ->
                val plane = image.planes.first()
                val width = plane.rowStride / plane.pixelStride
                val frame = bitmap ?: Bitmap.createBitmap(width, image.height, Bitmap.Config.ARGB_8888).also { bitmap = it }
                frame.copyPixelsFromBuffer(plane.buffer)
            }
            val w = request.width
            val h = request.height
            surface!!.withMediaCodecHardwareCanvas { canvas ->
                scene!!.draw(canvas, bitmap, bitmap?.let { Rect(0, 0, w, h) }, w, h)
            }
            val period = 1_000_000_000L / request.fps
            nextFrame = (ns / period + 1) * period
        }
        drain(video!!, true)
        session.onProgress(maxOf(timeline.lastVideoUs / 1000, ns / 1_000_000), written)
    }

    private fun drain(codec: MediaCodec, isVideo: Boolean): Boolean {
        val info = MediaCodec.BufferInfo()
        while (true) {
            val index = codec.dequeueOutputBuffer(info, 0)
            if (index == MediaCodec.INFO_TRY_AGAIN_LATER) return false
            try {
                if (index == MediaCodec.INFO_OUTPUT_FORMAT_CHANGED) {
                    val track = muxer!!.addTrack(codec.outputFormat)
                    if (isVideo) videoTrack = track else audioTrack = track
                    if (videoTrack >= 0 && audioTrack >= 0) {
                        muxer!!.start()
                        running = true
                    }
                } else if (index >= 0) {
                    val key = info.flags and MediaCodec.BUFFER_FLAG_KEY_FRAME != 0
                    if (running && info.size > 0 && info.flags and MediaCodec.BUFFER_FLAG_CODEC_CONFIG == 0 &&
                        written + info.size <= request.maxBytes) {
                        timeline.timestamp(isVideo, key, info.presentationTimeUs)?.let { pts ->
                            info.presentationTimeUs = pts
                            muxer!!.writeSampleData(if (isVideo) videoTrack else audioTrack, codec.getOutputBuffer(index)!!, info)
                            if (isVideo) videoSamples++ else audioSamples++
                            written += info.size
                        }
                    } else if (written + info.size > request.maxBytes) written = request.maxBytes
                    codec.releaseOutputBuffer(index, false)
                    if (info.flags and MediaCodec.BUFFER_FLAG_END_OF_STREAM != 0) return true
                }
            } catch (_: Exception) { throw TestRecordingMuxerError() }
        }
    }

    override fun stop(): TestRecordingPipelineResult {
        video!!.signalEndOfInputStream()
        val deadline = System.nanoTime() + 2_000_000_000
        var sent = false
        var videoDone = false
        var audioDone = false
        while (!videoDone || !audioDone) {
            check(System.nanoTime() < deadline)
            if (!sent) sent = feedAudio(true)
            if (!audioDone) audioDone = drain(audio!!, false)
            if (!videoDone) videoDone = drain(video!!, true)
            if (!audioDone || !videoDone) Thread.sleep(2)
        }
        if (running) muxer!!.stop()
        return TestRecordingPipelineResult(videoSamples, timeline.lastVideoUs / 1000, audioSamples > 0)
    }

    override fun release() {
        runCatching { mic?.stop() }
        runCatching { playback?.stop() }
        val deadline = System.nanoTime() + 1_000_000_000
        runCatching { mic?.awaitStopped(deadline) }
        runCatching { playback?.awaitStopped(deadline) }
        runCatching { mixer?.release() }
        runCatching { display?.release() }
        runCatching { projection?.stop() }
        runCatching { reader?.close() }
        runCatching { video?.release() }
        runCatching { audio?.release() }
        runCatching { surface?.release() }
        runCatching { muxer?.release() }
        if (scene != null) runCatching { AndroidSceneCompositor.release() }
        scene = null
        bitmap = null
        mic = null
        playback = null
        mixer = null
        display = null
        projection = null
        reader = null
        surface = null
        video = null
        audio = null
        muxer = null
        videoTrack = -1
        audioTrack = -1
        running = false
        consent = null
        profile = JSONObject()
        graph = ""
        endService?.invoke()
        endService = null
    }
}
