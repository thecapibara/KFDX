package com.kfdx.mobile

import android.Manifest
import android.annotation.SuppressLint
import android.app.PendingIntent
import android.app.PictureInPictureParams
import android.app.RemoteAction
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ActivityInfo
import android.content.pm.PackageManager
import android.content.res.Configuration
import android.graphics.Color
import android.graphics.drawable.Icon
import android.media.AudioManager
import android.media.audiofx.LoudnessEnhancer
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Log
import android.util.Rational
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.PermissionRequest
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.contract.ActivityResultContracts
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.MimeTypes
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.TrackSelectionOverride
import androidx.media3.common.Tracks
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.DefaultLoadControl
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.trackselection.DefaultTrackSelector
import androidx.media3.session.MediaSession
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.webkit.WebViewAssetLoader
import okhttp3.Request
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.util.concurrent.Executors

@OptIn(UnstableApi::class)
open class KfdxMobileActivity : AppCompatActivity() {

    companion object {
        private const val ACTION_PIP_CONTROL = "com.kfdx.mobile.PIP_CONTROL"
        private const val EXTRA_CONTROL_TYPE = "control_type"
        private const val CONTROL_PLAY_PAUSE = 1
        private const val CONTROL_REWIND = 2
        private const val CONTROL_FORWARD = 3
        private const val REQ_NOTIFICATIONS = 1001
        private const val PLAYER_TARGET_BUFFER_BYTES = 16 * 1024 * 1024
    }

    private lateinit var webView: WebView
    private lateinit var playerView: PlayerView
    private var exoPlayer: ExoPlayer? = null
    private var trackSelector: DefaultTrackSelector? = null
    private var mediaSession: MediaSession? = null
    private var loudnessEnhancer: LoudnessEnhancer? = null
    private var boundAudioSessionId = C.AUDIO_SESSION_ID_UNSET
    private lateinit var rootContainer: FrameLayout

    @Volatile private var isAppReady = false
    private var isVideoPlaying = false
    private var isPlayerActive = false
    private var currentStreamUrl = ""
    private var currentReferer = ""
    private var currentSubtitleUrl = ""
    private var currentDownloadId = ""
    private var pendingBoostPercent = 100
    @Volatile private var pendingEffectsJson = ""
    private var appliedEffectsJson = ""
    private var activeEffectsApplied = false
    @Volatile private var effectsDisabledByError = false
    private var pendingEffectsRunnable: Runnable? = null
    @Volatile private var updatingApk = false
    private var selectedMaxHeight = 0
    private var lastSafeCss = ""
    private var pendingCameraPermissionRequest: PermissionRequest? = null

    private val cameraPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestPermission()
    ) { granted ->
        val req = pendingCameraPermissionRequest
        pendingCameraPermissionRequest = null
        if (req != null) {
            if (granted) req.grant(req.resources) else req.deny()
        }
    }

    private val mainHandler = Handler(Looper.getMainLooper())
    private val ioExecutor = Executors.newFixedThreadPool(4)

    private val pipReceiver = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            val p = exoPlayer ?: return
            when (intent?.getIntExtra(EXTRA_CONTROL_TYPE, 0)) {
                CONTROL_PLAY_PAUSE -> {
                    if (p.isPlaying) p.pause() else p.play()
                }
                CONTROL_REWIND -> p.seekTo((p.currentPosition - 10_000L).coerceAtLeast(0L))
                CONTROL_FORWARD -> {
                    val dur = if (p.duration > 0) p.duration else Long.MAX_VALUE
                    p.seekTo((p.currentPosition + 10_000L).coerceAtMost(dur))
                }
            }
        }
    }

    private val stateEmitter = object : Runnable {
        override fun run() {
            val p = exoPlayer
            if (p != null && isPlayerActive) {
                val obj = JSONObject().apply {
                    put("playing", p.isPlaying)
                    put("buffering", p.playbackState == Player.STATE_BUFFERING)
                    put("positionSec", p.currentPosition / 1000.0)
                    put("durationSec", if (p.duration > 0) p.duration / 1000.0 else 0.0)
                    put("bufferedSec", p.bufferedPosition / 1000.0)
                    put("ended", p.playbackState == Player.STATE_ENDED)
                }
                dispatchEvent("kfdx-mobile-player-state", obj.toString())
                mainHandler.postDelayed(this, 500)
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        val splash = installSplashScreen()
        splash.setKeepOnScreenCondition { !isAppReady }
        mainHandler.postDelayed({ isAppReady = true }, 2500)

        super.onCreate(savedInstanceState)
        WindowCompat.setDecorFitsSystemWindows(window, false)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            window.attributes = window.attributes.apply {
                layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES
            }
        }
        window.statusBarColor = Color.TRANSPARENT
        window.navigationBarColor = Color.TRANSPARENT

        val root = FrameLayout(this).apply {
            setBackgroundColor(Color.BLACK)
        }
        rootContainer = root

        playerView = PlayerView(this).apply {
            useController = false
            visibility = View.GONE
            setShutterBackgroundColor(Color.BLACK)
        }
        root.addView(
            playerView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        val assetLoader = WebViewAssetLoader.Builder()
            .addPathHandler("/assets/", WebViewAssetLoader.AssetsPathHandler(this))
            .build()

        webView = WebView(this).apply {
            setBackgroundColor(Color.TRANSPARENT)
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            settings.mediaPlaybackRequiresUserGesture = false
            settings.mixedContentMode = WebSettings.MIXED_CONTENT_ALWAYS_ALLOW
            addJavascriptInterface(JsBridge(), "KFDXMobile")
            webViewClient = object : WebViewClient() {
                override fun shouldOverrideUrlLoading(
                    view: WebView,
                    request: WebResourceRequest
                ): Boolean {
                    val uri = request.url
                    if (uri.host == "appassets.androidplatform.net") return false
                    val scheme = uri.scheme?.lowercase()
                    if (scheme == "http" || scheme == "https") {
                        try {
                            startActivity(Intent(Intent.ACTION_VIEW, uri))
                        } catch (_: Exception) {}
                        return true
                    }
                    return true
                }

                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)

                override fun onPageFinished(view: WebView?, url: String?) {
                    super.onPageFinished(view, url)
                    if (lastSafeCss.isNotEmpty()) {
                        view?.evaluateJavascript(lastSafeCss, null)
                    }
                }
            }
            webChromeClient = object : WebChromeClient() {
                override fun onPermissionRequest(request: PermissionRequest) {
                    mainHandler.post {
                        if (request.resources.contains(PermissionRequest.RESOURCE_VIDEO_CAPTURE)) {
                            if (ContextCompat.checkSelfPermission(
                                    this@KfdxMobileActivity,
                                    Manifest.permission.CAMERA
                                ) == PackageManager.PERMISSION_GRANTED
                            ) {
                                request.grant(arrayOf(PermissionRequest.RESOURCE_VIDEO_CAPTURE))
                            } else {
                                pendingCameraPermissionRequest?.deny()
                                pendingCameraPermissionRequest = request
                                cameraPermissionLauncher.launch(Manifest.permission.CAMERA)
                            }
                        } else {
                            request.deny()
                        }
                    }
                }
            }
        }
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        ViewCompat.setOnApplyWindowInsetsListener(root) { _, insets ->
            val bars = insets.getInsets(
                WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout()
            )
            val ime = insets.getInsets(WindowInsetsCompat.Type.ime())
            root.setPadding(0, 0, 0, if (isPlayerActive) 0 else ime.bottom)
            val density = resources.displayMetrics.density.takeIf { it > 0f } ?: 1f
            val topDp = (bars.top / density).toInt()
            val bottomDp = (bars.bottom / density).toInt()
            val leftDp = (bars.left / density).toInt()
            val rightDp = (bars.right / density).toInt()
            lastSafeCss = "(function(){var s=document.documentElement.style;" +
                "s.setProperty('--safe-top','${topDp}px');" +
                "s.setProperty('--safe-bottom','${bottomDp}px');" +
                "s.setProperty('--safe-left','${leftDp}px');" +
                "s.setProperty('--safe-right','${rightDp}px');})();"
            webView.evaluateJavascript(lastSafeCss, null)
            insets
        }

        setContentView(root)

        val filter = IntentFilter(ACTION_PIP_CONTROL)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            registerReceiver(pipReceiver, filter, Context.RECEIVER_NOT_EXPORTED)
        } else {
            @Suppress("UnspecifiedRegisterReceiverFlag")
            registerReceiver(pipReceiver, filter)
        }

        OfflineDownloadService.getManager(this, KfdxHttpClient.getClient(this))
        OfflineDownloadService.setStateListener { json ->
            mainHandler.post { dispatchEvent("kfdx-mobile-downloads-update", json) }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (!isAppReady) {
                    finish()
                    return
                }
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('kfdx-mobile-back'));",
                    null
                )
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
    }

    override fun onPause() {
        super.onPause()
        if (!isInPictureInPictureMode) {
            webView.onPause()
        }
    }

    override fun onResume() {
        super.onResume()
        webView.onResume()
        if (isPlayerActive && exoPlayer != null) {
            mainHandler.removeCallbacks(stateEmitter)
            mainHandler.post(stateEmitter)
        }
    }

    override fun onStop() {
        super.onStop()
        if (!isInPictureInPictureMode) {
            exoPlayer?.pause()
            mainHandler.removeCallbacks(stateEmitter)
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (isVideoPlaying && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            enterPipMode()
        }
    }

    override fun onPictureInPictureModeChanged(
        isInPictureInPictureMode: Boolean,
        newConfig: Configuration
    ) {
        super.onPictureInPictureModeChanged(isInPictureInPictureMode, newConfig)
        if (isInPictureInPictureMode) {
            webView.visibility = View.GONE
        } else {
            webView.visibility = View.VISIBLE
            if (lifecycle.currentState == Lifecycle.State.CREATED) {
                exoPlayer?.pause()
                mainHandler.removeCallbacks(stateEmitter)
                webView.onPause()
            } else if (isPlayerActive) {
                setFullscreenSystemBars(true)
                mainHandler.removeCallbacks(stateEmitter)
                mainHandler.post(stateEmitter)
            }
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && isPlayerActive && !isInPictureInPictureMode) {
            setFullscreenSystemBars(true)
        }
    }

    private fun setFullscreenSystemBars(hidden: Boolean) {
        val controller = WindowCompat.getInsetsController(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        if (hidden) {
            controller.hide(WindowInsetsCompat.Type.systemBars())
        } else {
            controller.show(WindowInsetsCompat.Type.systemBars())
        }
    }

    private fun buildPipParams(): PictureInPictureParams? {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return null
        val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        val rewIntent = PendingIntent.getBroadcast(
            this,
            CONTROL_REWIND,
            Intent(ACTION_PIP_CONTROL).setPackage(packageName).putExtra(EXTRA_CONTROL_TYPE, CONTROL_REWIND),
            flags
        )
        val ppIntent = PendingIntent.getBroadcast(
            this,
            CONTROL_PLAY_PAUSE,
            Intent(ACTION_PIP_CONTROL).setPackage(packageName).putExtra(EXTRA_CONTROL_TYPE, CONTROL_PLAY_PAUSE),
            flags
        )
        val fwdIntent = PendingIntent.getBroadcast(
            this,
            CONTROL_FORWARD,
            Intent(ACTION_PIP_CONTROL).setPackage(packageName).putExtra(EXTRA_CONTROL_TYPE, CONTROL_FORWARD),
            flags
        )
        val ppIcon = if (isVideoPlaying) android.R.drawable.ic_media_pause else android.R.drawable.ic_media_play
        val ppTitle = if (isVideoPlaying) "Пауза" else "Пуск"
        val actions = listOf(
            RemoteAction(Icon.createWithResource(this, android.R.drawable.ic_media_rew), "-10с", "Назад 10 с", rewIntent),
            RemoteAction(Icon.createWithResource(this, ppIcon), ppTitle, ppTitle, ppIntent),
            RemoteAction(Icon.createWithResource(this, android.R.drawable.ic_media_ff), "+10с", "Вперед 10 с", fwdIntent)
        )
        return PictureInPictureParams.Builder()
            .setAspectRatio(Rational(16, 9))
            .setActions(actions)
            .build()
    }

    private fun updatePipParams() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && isPlayerActive) {
            try {
                buildPipParams()?.let { setPictureInPictureParams(it) }
            } catch (_: Exception) {}
        }
    }

    private fun enterPipMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            try {
                buildPipParams()?.let { enterPictureInPictureMode(it) }
            } catch (_: Exception) {}
        }
    }

    private fun dispatchEvent(name: String, detailJson: String) {
        if (isDestroyed || isFinishing) return
        val js = "window.dispatchEvent(new CustomEvent('$name', { detail: $detailJson }));"
        webView.evaluateJavascript(js, null)
    }

    private fun applyAudioBoost(percent: Int) {
        pendingBoostPercent = percent.coerceIn(100, 200)
        val p = exoPlayer ?: return
        val sessionId = p.audioSessionId
        if (sessionId == C.AUDIO_SESSION_ID_UNSET || sessionId == 0) return
        try {
            if (sessionId != boundAudioSessionId) {
                try { loudnessEnhancer?.release() } catch (_: Exception) {}
                loudnessEnhancer = null
                boundAudioSessionId = C.AUDIO_SESSION_ID_UNSET
            }
            if (pendingBoostPercent <= 100) {
                loudnessEnhancer?.enabled = false
                loudnessEnhancer?.setTargetGain(0)
            } else {
                val enhancer = loudnessEnhancer ?: LoudnessEnhancer(sessionId).also {
                    loudnessEnhancer = it
                    boundAudioSessionId = sessionId
                }
                val gainMb = ((pendingBoostPercent - 100) * 15).coerceIn(0, 1500)
                enhancer.setTargetGain(gainMb)
                enhancer.enabled = true
            }
        } catch (_: Exception) {}
    }

    private fun emitVideoTracks(tracks: Tracks) {
        val heights = sortedSetOf<Int>(compareByDescending { it })
        var activeHeight = 0
        for (group in tracks.groups) {
            if (group.type != C.TRACK_TYPE_VIDEO) continue
            for (i in 0 until group.length) {
                if (!group.isTrackSupported(i)) continue
                val h = group.getTrackFormat(i).height
                if (h > 0) {
                    heights.add(h)
                    if (group.isTrackSelected(i)) activeHeight = h
                }
            }
        }
        val arr = JSONArray()
        for (h in heights) arr.put(h)
        val obj = JSONObject().apply {
            put("heights", arr)
            put("selectedHeight", selectedMaxHeight)
            put("activeHeight", activeHeight)
        }
        dispatchEvent("kfdx-mobile-player-tracks", obj.toString())
    }

    private fun applyVideoQuality(maxHeight: Int) {
        selectedMaxHeight = maxHeight
        val p = exoPlayer ?: return
        val selector = trackSelector ?: return
        val builder = selector.buildUponParameters().clearOverridesOfType(C.TRACK_TYPE_VIDEO)
        if (maxHeight > 0) {
            for (group in p.currentTracks.groups) {
                if (group.type != C.TRACK_TYPE_VIDEO) continue
                var bestIdx = -1
                var bestDiff = Int.MAX_VALUE
                for (i in 0 until group.length) {
                    if (!group.isTrackSupported(i)) continue
                    val h = group.getTrackFormat(i).height
                    val diff = kotlin.math.abs(h - maxHeight)
                    if (h > 0 && diff < bestDiff) {
                        bestDiff = diff
                        bestIdx = i
                    }
                }
                if (bestIdx >= 0) {
                    builder.setOverrideForType(TrackSelectionOverride(group.mediaTrackGroup, listOf(bestIdx)))
                    break
                }
            }
        }
        selector.setParameters(builder)
    }

    private fun buildMediaItem(url: String, subtitleUrl: String, downloadId: String): MediaItem {
        val offlineReq = OfflineDownloadService.getDownloadRequest(downloadId, url)
        val baseItem = offlineReq?.toMediaItem() ?: MediaItem.fromUri(Uri.parse(url))
        if (subtitleUrl.isBlank()) return baseItem

        val mime = when {
            subtitleUrl.contains(".srt", ignoreCase = true) -> MimeTypes.APPLICATION_SUBRIP
            subtitleUrl.contains(".ass", ignoreCase = true) -> MimeTypes.TEXT_SSA
            else -> MimeTypes.TEXT_VTT
        }
        val subCfg = MediaItem.SubtitleConfiguration.Builder(Uri.parse(subtitleUrl))
            .setMimeType(mime)
            .setLanguage("uk")
            .setSelectionFlags(C.SELECTION_FLAG_DEFAULT)
            .build()
        return baseItem.buildUpon()
            .setSubtitleConfigurations(listOf(subCfg))
            .build()
    }

    private fun releasePlayer() {
        pendingEffectsRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingEffectsRunnable = null
        mainHandler.removeCallbacks(stateEmitter)
        try { loudnessEnhancer?.release() } catch (_: Exception) {}
        loudnessEnhancer = null
        boundAudioSessionId = C.AUDIO_SESSION_ID_UNSET
        try { mediaSession?.release() } catch (_: Exception) {}
        mediaSession = null
        playerView.player = null
        try { exoPlayer?.release() } catch (_: Exception) {}
        exoPlayer = null
        trackSelector = null
        activeEffectsApplied = false
    }

    private fun startPlayback(
        url: String,
        referer: String,
        startSec: Double,
        subtitleUrl: String,
        downloadId: String = "",
        autoPlay: Boolean = true
    ) {
        mainHandler.post {
            pendingEffectsRunnable?.let { mainHandler.removeCallbacks(it) }
            pendingEffectsRunnable = null
            currentStreamUrl = url
            currentReferer = referer
            currentSubtitleUrl = subtitleUrl
            currentDownloadId = downloadId
            isPlayerActive = true

            if (referer.isNotBlank()) {
                KfdxHttpClient.registerReferer(url, referer)
            }

            setFullscreenSystemBars(true)
            rootContainer.setPadding(0, 0, 0, 0)
            playerView.visibility = View.VISIBLE
            effectsDisabledByError = false

            val effects = if (effectsDisabledByError) emptyList() else VideoEffectsHelper.buildEffects(pendingEffectsJson)
            // Never reuse a MediaCodecVideoRenderer / PlaybackVideoGraphWrapper across video-effects transitions
            if (exoPlayer != null && (effects.isNotEmpty() || activeEffectsApplied)) {
                releasePlayer()
            }

            val upstreamFactory = OkHttpDataSource.Factory(KfdxHttpClient.getClient(this))
                .setUserAgent(KfdxHttpClient.DEFAULT_UA)
                .apply {
                    if (referer.isNotBlank()) {
                        setDefaultRequestProperties(mapOf("Referer" to referer))
                    }
                }
            // Read-only cache lookup so online streaming NEVER fills SimpleCache permanently
            val cacheFactory = CacheDataSource.Factory()
                .setCache(OfflineDownloadService.getCache(this))
                .setUpstreamDataSourceFactory(upstreamFactory)
                .setCacheWriteDataSinkFactory(null)
                .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
            val mediaSourceFactory = DefaultMediaSourceFactory(cacheFactory)

            val player = exoPlayer ?: run {
                val selector = DefaultTrackSelector(this).also { trackSelector = it }
                val loadControl = DefaultLoadControl.Builder()
                    .setTargetBufferBytes(PLAYER_TARGET_BUFFER_BYTES)
                    .setPrioritizeTimeOverSizeThresholds(false)
                    .build()
                val renderersFactory = DefaultRenderersFactory(this)
                    .setEnableDecoderFallback(true)
                ExoPlayer.Builder(this, renderersFactory)
                    .setTrackSelector(selector)
                    .setLoadControl(loadControl)
                    .setMediaSourceFactory(mediaSourceFactory)
                    .setHandleAudioBecomingNoisy(true)
                    .setAudioAttributes(
                        AudioAttributes.Builder()
                            .setUsage(C.USAGE_MEDIA)
                            .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                            .build(),
                        true
                    )
                    .build()
                    .also { p ->
                        exoPlayer = p
                        playerView.player = p
                        mediaSession = try {
                            MediaSession.Builder(this, p).build()
                        } catch (_: Exception) {
                            null
                        }
                        p.addListener(object : Player.Listener {
                            override fun onIsPlayingChanged(playing: Boolean) {
                                isVideoPlaying = playing
                                if (playing) {
                                    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                                } else {
                                    window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                                }
                                updatePipParams()
                            }

                            override fun onAudioSessionIdChanged(audioSessionId: Int) {
                                applyAudioBoost(pendingBoostPercent)
                            }

                            override fun onTracksChanged(tracks: Tracks) {
                                if (selectedMaxHeight > 0) {
                                    applyVideoQuality(selectedMaxHeight)
                                }
                                emitVideoTracks(tracks)
                            }

                            override fun onPlayerError(error: PlaybackException) {
                                Log.e("KFDXPlayer", "onPlayerError [${error.errorCodeName}]: ${error.message}", error)
                                val isEffectsError = activeEffectsApplied && (
                                    error.errorCode == PlaybackException.ERROR_CODE_VIDEO_FRAME_PROCESSOR_INIT_FAILED ||
                                    error.errorCode == PlaybackException.ERROR_CODE_VIDEO_FRAME_PROCESSING_FAILED ||
                                    error.errorCode == PlaybackException.ERROR_CODE_FAILED_RUNTIME_CHECK ||
                                    error.errorCode == PlaybackException.ERROR_CODE_UNSPECIFIED ||
                                    error.message?.contains("VideoFrame", ignoreCase = true) == true ||
                                    error.cause?.stackTraceToString()?.contains("media3.effect", ignoreCase = true) == true
                                )
                                if (isEffectsError) {
                                    val resumeSec = p.currentPosition.coerceAtLeast(0L) / 1000.0
                                    effectsDisabledByError = true
                                    val fallbackJson = JSONObject().apply {
                                        put("reason", error.errorCodeName)
                                    }
                                    releasePlayer()
                                    dispatchEvent("kfdx-mobile-labs-fallback", fallbackJson.toString())
                                    startPlayback(
                                        currentStreamUrl,
                                        currentReferer,
                                        resumeSec,
                                        currentSubtitleUrl,
                                        currentDownloadId,
                                        autoPlay = true
                                    )
                                    return
                                }
                                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                                val errJson = JSONObject().apply {
                                    put("playing", false)
                                    put("buffering", false)
                                    put("positionSec", p.currentPosition / 1000.0)
                                    put("durationSec", if (p.duration > 0) p.duration / 1000.0 else 0.0)
                                    put("bufferedSec", 0.0)
                                    put("error", error.message ?: "Помилка відтворення")
                                }
                                dispatchEvent("kfdx-mobile-player-state", errJson.toString())
                            }
                        })
                    }
            }

            // Configure video effects strictly BEFORE setMediaSource / prepare()
            try {
                player.setVideoEffects(effects)
                activeEffectsApplied = effects.isNotEmpty()
                appliedEffectsJson = pendingEffectsJson
            } catch (e: Exception) {
                Log.e("KFDXPlayer", "setVideoEffects failed", e)
                activeEffectsApplied = false
                try { player.setVideoEffects(emptyList()) } catch (_: Exception) {}
            }

            val mediaItem = buildMediaItem(url, subtitleUrl, downloadId)
            val mediaSource = mediaSourceFactory.createMediaSource(mediaItem)
            if (startSec > 0) {
                player.setMediaSource(mediaSource, (startSec * 1000).toLong())
            } else {
                player.setMediaSource(mediaSource)
            }
            player.prepare()
            player.playWhenReady = autoPlay
            applyAudioBoost(pendingBoostPercent)
            if (selectedMaxHeight > 0) {
                applyVideoQuality(selectedMaxHeight)
            }
            mainHandler.removeCallbacks(stateEmitter)
            mainHandler.post(stateEmitter)
        }
    }

    private fun applyVideoEffectsLive(configJson: String) {
        val p = exoPlayer ?: return
        if (!isPlayerActive || currentStreamUrl.isBlank()) return
        if (configJson == appliedEffectsJson && !effectsDisabledByError) return
        val effects = VideoEffectsHelper.buildEffects(configJson)
        if (effects.isEmpty() && !activeEffectsApplied) {
            appliedEffectsJson = configJson
            return
        }
        val posSec = p.currentPosition.coerceAtLeast(0L) / 1000.0
        val wasPlaying = p.playWhenReady
        releasePlayer()
        startPlayback(currentStreamUrl, currentReferer, posSec, currentSubtitleUrl, currentDownloadId, autoPlay = wasPlaying)
    }

    private fun requestNotificationPermissionIfNeeded() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED
            ) {
                ActivityCompat.requestPermissions(
                    this,
                    arrayOf(Manifest.permission.POST_NOTIFICATIONS),
                    REQ_NOTIFICATIONS
                )
            }
        }
    }

    override fun onDestroy() {
        pendingCameraPermissionRequest?.deny()
        pendingCameraPermissionRequest = null
        pendingEffectsRunnable?.let { mainHandler.removeCallbacks(it) }
        pendingEffectsRunnable = null
        mainHandler.removeCallbacks(stateEmitter)
        try {
            unregisterReceiver(pipReceiver)
        } catch (_: Exception) {}
        OfflineDownloadService.setStateListener(null)
        try {
            loudnessEnhancer?.release()
        } catch (_: Exception) {}
        loudnessEnhancer = null
        mediaSession?.release()
        mediaSession = null
        exoPlayer?.release()
        exoPlayer = null
        ioExecutor.shutdownNow()
        webView.destroy()
        super.onDestroy()
    }

    inner class JsBridge {
        @JavascriptInterface
        fun notifyAppReady() {
            isAppReady = true
        }

        @JavascriptInterface
        fun httpRequest(payloadJson: String): String {
            return KfdxHttpClient.executeRequest(this@KfdxMobileActivity, payloadJson).toString()
        }

        @JavascriptInterface
        fun httpRequestAsync(requestId: String, payloadJson: String) {
            ioExecutor.execute {
                val resJson = KfdxHttpClient.executeRequest(this@KfdxMobileActivity, payloadJson).toString()
                mainHandler.post {
                    if (isDestroyed || isFinishing) return@post
                    val escaped = JSONObject.quote(resJson)
                    val idEscaped = JSONObject.quote(requestId)
                    webView.evaluateJavascript(
                        "window.__kfdxMobileHttpCallback && window.__kfdxMobileHttpCallback($idEscaped, $escaped);",
                        null
                    )
                }
            }
        }

        @JavascriptInterface
        fun setNetworkConfig(dohEnabled: Boolean, proxyUrl: String) {
            KfdxHttpClient.configure(this@KfdxMobileActivity, dohEnabled, proxyUrl)
        }

        @JavascriptInterface
        fun play(url: String, referer: String, startSec: Double, subtitleUrl: String) {
            startPlayback(url, referer, startSec, subtitleUrl, "")
        }

        @JavascriptInterface
        fun pause() {
            mainHandler.post { exoPlayer?.pause() }
        }

        @JavascriptInterface
        fun resume() {
            mainHandler.post { exoPlayer?.play() }
        }

        @JavascriptInterface
        fun seek(sec: Double) {
            mainHandler.post { exoPlayer?.seekTo((sec * 1000).toLong()) }
        }

        @JavascriptInterface
        fun setSpeed(speed: Float) {
            mainHandler.post { exoPlayer?.playbackParameters = PlaybackParameters(speed) }
        }

        @JavascriptInterface
        fun setAspect(mode: String) {
            mainHandler.post {
                playerView.resizeMode = when (mode) {
                    "fill" -> AspectRatioFrameLayout.RESIZE_MODE_FILL
                    "zoom" -> AspectRatioFrameLayout.RESIZE_MODE_ZOOM
                    else -> AspectRatioFrameLayout.RESIZE_MODE_FIT
                }
            }
        }

        @JavascriptInterface
        fun setVideoQuality(maxHeight: Int) {
            mainHandler.post { applyVideoQuality(maxHeight) }
        }

        @JavascriptInterface
        fun setSubtitle(url: String) {
            mainHandler.post {
                val p = exoPlayer ?: return@post
                if (currentStreamUrl.isBlank()) return@post
                val curSec = p.currentPosition / 1000.0
                val wasPlaying = p.playWhenReady
                startPlayback(currentStreamUrl, currentReferer, curSec, url, currentDownloadId, autoPlay = wasPlaying)
            }
        }

        @JavascriptInterface
        fun setAudioBoost(percent: Int) {
            mainHandler.post { applyAudioBoost(percent) }
        }

        @JavascriptInterface
        fun setVideoEffects(configJson: String) {
            pendingEffectsJson = configJson
            effectsDisabledByError = false
            mainHandler.post {
                if (!isPlayerActive) return@post
                pendingEffectsRunnable?.let { mainHandler.removeCallbacks(it) }
                val r = Runnable { applyVideoEffectsLive(configJson) }
                pendingEffectsRunnable = r
                mainHandler.postDelayed(r, 450L)
            }
        }

        @JavascriptInterface
        fun stop() {
            mainHandler.post {
                pendingEffectsRunnable?.let { mainHandler.removeCallbacks(it) }
                pendingEffectsRunnable = null
                isPlayerActive = false
                isVideoPlaying = false
                mainHandler.removeCallbacks(stateEmitter)
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                val lp = window.attributes
                lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                window.attributes = lp
                setFullscreenSystemBars(false)
                exoPlayer?.stop()
                exoPlayer?.playbackParameters = PlaybackParameters.DEFAULT
                selectedMaxHeight = 0
                trackSelector?.let { sel ->
                    sel.setParameters(sel.buildUponParameters().clearOverridesOfType(C.TRACK_TYPE_VIDEO))
                }
                playerView.resizeMode = AspectRatioFrameLayout.RESIZE_MODE_FIT
                playerView.visibility = View.GONE
            }
        }

        @JavascriptInterface
        fun enterPip() {
            mainHandler.post { enterPipMode() }
        }

        @JavascriptInterface
        fun setBrightness(value: Float) {
            mainHandler.post {
                val lp = window.attributes
                lp.screenBrightness = value.coerceIn(0.05f, 1.0f)
                window.attributes = lp
            }
        }

        @JavascriptInterface
        fun setVolume(value: Float) {
            mainHandler.post {
                val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
                val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
                val target = (value.coerceIn(0f, 1f) * max).toInt()
                am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
            }
        }

        @JavascriptInterface
        fun setOrientation(mode: String) {
            mainHandler.post {
                requestedOrientation = when (mode) {
                    "landscape" -> ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                    "portrait" -> ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
                    else -> ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
                }
            }
        }

        @JavascriptInterface
        fun startDownload(payloadJson: String) {
            mainHandler.post { requestNotificationPermissionIfNeeded() }
            OfflineDownloadService.enqueue(this@KfdxMobileActivity, KfdxHttpClient.getClient(this@KfdxMobileActivity), payloadJson)
        }

        @JavascriptInterface
        fun pauseDownload(id: String) {
            OfflineDownloadService.pause(this@KfdxMobileActivity, id)
        }

        @JavascriptInterface
        fun resumeDownload(id: String) {
            OfflineDownloadService.resume(this@KfdxMobileActivity, id)
        }

        @JavascriptInterface
        fun removeDownload(id: String) {
            OfflineDownloadService.remove(this@KfdxMobileActivity, id)
        }

        @JavascriptInterface
        fun clearDownloadCache() {
            OfflineDownloadService.clearAll(this@KfdxMobileActivity)
        }

        @JavascriptInterface
        fun getDownloads(): String = OfflineDownloadService.snapshotJson(this@KfdxMobileActivity)

        @JavascriptInterface
        fun setWifiOnlyDownloads(enabled: Boolean) {
            OfflineDownloadService.setWifiOnly(this@KfdxMobileActivity, KfdxHttpClient.getClient(this@KfdxMobileActivity), enabled)
        }

        @JavascriptInterface
        fun getStorageInfo(): String = OfflineDownloadService.storageInfoJson(this@KfdxMobileActivity)

        @JavascriptInterface
        fun openUrl(url: String) {
            mainHandler.post {
                try {
                    startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)))
                } catch (_: Exception) {}
            }
        }

        @JavascriptInterface
        fun exitApp() {
            mainHandler.post { finish() }
        }

        @JavascriptInterface
        fun installUpdateApk(url: String) {
            if (updatingApk) return
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
                val errJson = JSONObject().apply {
                    put("status", "error")
                    put("progress", 0)
                    put("error", "Дозвольте встановлення з невідомих джерел і натисніть ще раз")
                }.toString()
                mainHandler.post {
                    dispatchEvent("kfdx-mobile-ota-progress", errJson)
                    try {
                        startActivity(
                            Intent(
                                Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                                Uri.parse("package:$packageName")
                            )
                        )
                    } catch (_: Exception) {}
                }
                return
            }
            updatingApk = true
            ioExecutor.execute {
                try {
                    val dir = File(cacheDir, "updates").apply { mkdirs() }
                    val apkFile = File(dir, "update.apk")
                    val req = Request.Builder().url(url).build()
                    KfdxHttpClient.getClient(this@KfdxMobileActivity).newCall(req).execute().use { res ->
                        if (!res.isSuccessful) {
                            throw IllegalStateException("HTTP ${res.code}")
                        }
                        val body = res.body ?: throw IllegalStateException("Empty body")
                        val total = body.contentLength()
                        var readTotal = 0L
                        var lastEmit = 0L
                        body.byteStream().use { input ->
                            FileOutputStream(apkFile).use { output ->
                                val buf = ByteArray(16 * 1024)
                                while (true) {
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    output.write(buf, 0, n)
                                    readTotal += n
                                    val now = System.currentTimeMillis()
                                    if (now - lastEmit >= 200) {
                                        lastEmit = now
                                        val pct = if (total > 0) (readTotal * 100 / total).toInt() else 0
                                        val progressJson = JSONObject().apply {
                                            put("status", "downloading")
                                            put("progress", pct)
                                        }.toString()
                                        mainHandler.post { dispatchEvent("kfdx-mobile-ota-progress", progressJson) }
                                    }
                                }
                            }
                        }
                    }
                    val doneJson = JSONObject().apply {
                        put("status", "installing")
                        put("progress", 100)
                    }.toString()
                    mainHandler.post {
                        dispatchEvent("kfdx-mobile-ota-progress", doneJson)
                        val uri = FileProvider.getUriForFile(
                            this@KfdxMobileActivity,
                            "${packageName}.fileprovider",
                            apkFile
                        )
                        val installIntent = Intent(Intent.ACTION_VIEW).apply {
                            setDataAndType(uri, "application/vnd.android.package-archive")
                            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
                        }
                        startActivity(installIntent)
                    }
                } catch (e: Exception) {
                    val errJson = JSONObject().apply {
                        put("status", "error")
                        put("progress", 0)
                        put("error", e.message ?: "Download failed")
                    }.toString()
                    mainHandler.post { dispatchEvent("kfdx-mobile-ota-progress", errJson) }
                } finally {
                    updatingApk = false
                }
            }
        }
    }
}
