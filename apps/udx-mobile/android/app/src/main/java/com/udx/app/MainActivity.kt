package com.udx.app

import android.annotation.SuppressLint
import android.app.PictureInPictureParams
import android.content.Context
import android.content.pm.ActivityInfo
import android.content.res.Configuration
import android.graphics.Color
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Rational
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import androidx.activity.OnBackPressedCallback
import androidx.annotation.OptIn
import androidx.appcompat.app.AppCompatActivity
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.Lifecycle
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.PlaybackException
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.cache.CacheDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.ui.AspectRatioFrameLayout
import androidx.media3.ui.PlayerView
import androidx.webkit.WebViewAssetLoader
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.dnsoverhttps.DnsOverHttps
import org.json.JSONObject
import java.net.InetAddress
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var playerView: PlayerView
    private var exoPlayer: ExoPlayer? = null
    private var isAppReady = false
    private var isVideoPlaying = false

    private val mainHandler = Handler(Looper.getMainLooper())
    private val cookieStore = ConcurrentHashMap<String, MutableList<Cookie>>()

    private val okHttpClient: OkHttpClient by lazy {
        val bootstrap = OkHttpClient.Builder()
            .connectTimeout(8, TimeUnit.SECONDS)
            .readTimeout(12, TimeUnit.SECONDS)
            .build()
        val doh = DnsOverHttps.Builder()
            .client(bootstrap)
            .url("https://1.1.1.1/dns-query".toHttpUrl())
            .bootstrapDnsHosts(
                InetAddress.getByName("1.1.1.1"),
                InetAddress.getByName("8.8.8.8")
            )
            .build()
        bootstrap.newBuilder()
            .dns(doh)
            .cookieJar(object : CookieJar {
                override fun saveFromResponse(url: HttpUrl, cookies: List<Cookie>) {
                    val list = cookieStore.getOrPut(url.host) { mutableListOf() }
                    synchronized(list) {
                        for (c in cookies) {
                            list.removeAll { it.name == c.name }
                            list.add(c)
                        }
                    }
                }

                override fun loadForRequest(url: HttpUrl): List<Cookie> {
                    val list = cookieStore[url.host] ?: return emptyList()
                    synchronized(list) {
                        return list.filter { it.expiresAt >= System.currentTimeMillis() }
                    }
                }
            })
            .followRedirects(true)
            .build()
    }

    private val stateEmitter = object : Runnable {
        override fun run() {
            val p = exoPlayer
            if (p != null) {
                val obj = JSONObject().apply {
                    put("playing", p.isPlaying)
                    put("buffering", p.playbackState == Player.STATE_BUFFERING)
                    put("positionSec", p.currentPosition / 1000.0)
                    put("durationSec", if (p.duration > 0) p.duration / 1000.0 else 0.0)
                    put("bufferedSec", p.bufferedPosition / 1000.0)
                    put("ended", p.playbackState == Player.STATE_ENDED)
                }
                dispatchEvent("kfdx-mobile-player-state", obj.toString())
            }
            mainHandler.postDelayed(this, 500)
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
                override fun shouldInterceptRequest(
                    view: WebView,
                    request: WebResourceRequest
                ): WebResourceResponse? = assetLoader.shouldInterceptRequest(request.url)
            }
        }
        root.addView(
            webView,
            FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
            )
        )

        setContentView(root)

        OfflineDownloadService.getManager(this, okHttpClient)
        OfflineDownloadService.setStateListener { json ->
            mainHandler.post { dispatchEvent("kfdx-mobile-downloads-update", json) }
        }

        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                webView.evaluateJavascript(
                    "window.dispatchEvent(new CustomEvent('kfdx-mobile-back'));",
                    null
                )
            }
        })

        webView.loadUrl("https://appassets.androidplatform.net/assets/www/index.html")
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
                // Dismissed PiP via × / drag-to-close -> pause playback instead of background audio
                exoPlayer?.pause()
            } else if (isVideoPlaying) {
                setFullscreenSystemBars(true)
            }
        }
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus && isVideoPlaying && !isInPictureInPictureMode) {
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

    private fun enterPipMode() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val params = PictureInPictureParams.Builder()
                .setAspectRatio(Rational(16, 9))
                .build()
            enterPictureInPictureMode(params)
        }
    }

    private fun dispatchEvent(name: String, detailJson: String) {
        val js = "window.dispatchEvent(new CustomEvent('$name', { detail: $detailJson }));"
        webView.evaluateJavascript(js, null)
    }

    @OptIn(UnstableApi::class)
    private fun startPlayback(url: String, referer: String, startSec: Double) {
        mainHandler.post {
            setFullscreenSystemBars(true)
            window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
            playerView.visibility = View.VISIBLE

            val upstreamFactory = OkHttpDataSource.Factory(okHttpClient)
                .setUserAgent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36")
                .apply {
                    if (referer.isNotBlank()) {
                        setDefaultRequestProperties(mapOf("Referer" to referer))
                    }
                }
            val cacheFactory = CacheDataSource.Factory()
                .setCache(OfflineDownloadService.getCache(this))
                .setUpstreamDataSourceFactory(upstreamFactory)
                .setFlags(CacheDataSource.FLAG_IGNORE_CACHE_ON_ERROR)
            val mediaSourceFactory = DefaultMediaSourceFactory(cacheFactory)

            val player = exoPlayer ?: ExoPlayer.Builder(this)
                .setMediaSourceFactory(mediaSourceFactory)
                .setAudioAttributes(
                    AudioAttributes.Builder()
                        .setUsage(C.USAGE_MEDIA)
                        .setContentType(C.AUDIO_CONTENT_TYPE_MOVIE)
                        .build(),
                    true
                )
                .build()
                .also {
                    exoPlayer = it
                    playerView.player = it
                    it.addListener(object : Player.Listener {
                        override fun onIsPlayingChanged(playing: Boolean) {
                            isVideoPlaying = playing
                        }

                        override fun onPlayerError(error: PlaybackException) {
                            val errJson = JSONObject().apply {
                                put("playing", false)
                                put("buffering", false)
                                put("positionSec", 0.0)
                                put("durationSec", 0.0)
                                put("bufferedSec", 0.0)
                                put("error", error.message ?: "Помилка відтворення")
                            }
                            dispatchEvent("kfdx-mobile-player-state", errJson.toString())
                        }
                    })
                }

            val mediaSource = mediaSourceFactory.createMediaSource(MediaItem.fromUri(Uri.parse(url)))
            player.setMediaSource(mediaSource)
            player.prepare()
            if (startSec > 0) player.seekTo((startSec * 1000).toLong())
            player.playWhenReady = true
            mainHandler.removeCallbacks(stateEmitter)
            mainHandler.post(stateEmitter)
        }
    }

    override fun onStop() {
        super.onStop()
        if (!isInPictureInPictureMode) {
            exoPlayer?.pause()
        }
    }

    override fun onDestroy() {
        mainHandler.removeCallbacks(stateEmitter)
        OfflineDownloadService.setStateListener(null)
        exoPlayer?.release()
        exoPlayer = null
        super.onDestroy()
    }

    inner class JsBridge {
        @JavascriptInterface
        fun notifyAppReady() {
            isAppReady = true
        }

        @JavascriptInterface
        fun httpRequest(payloadJson: String): String {
            return try {
                val obj = JSONObject(payloadJson)
                val url = obj.getString("url")
                val method = obj.optString("method", "GET")
                val headersObj = obj.optJSONObject("headers")
                val bodyStr = if (obj.isNull("body")) null else obj.optString("body")
                val builder = Request.Builder().url(url)
                if (headersObj != null) {
                    val keys = headersObj.keys()
                    while (keys.hasNext()) {
                        val k = keys.next()
                        builder.header(k, headersObj.getString(k))
                    }
                }
                val reqBody = if (method == "POST") {
                    (bodyStr ?: "").toRequestBody("application/x-www-form-urlencoded".toMediaTypeOrNull())
                } else null
                builder.method(method, reqBody)

                okHttpClient.newCall(builder.build()).execute().use { res ->
                    JSONObject().apply {
                        put("status", res.code)
                        put("ok", res.isSuccessful)
                        put("url", res.request.url.toString())
                        put("body", res.body?.string() ?: "")
                    }.toString()
                }
            } catch (e: Exception) {
                JSONObject().apply {
                    put("status", 0)
                    put("ok", false)
                    put("url", "")
                    put("body", "")
                    put("error", e.message ?: "Network error")
                }.toString()
            }
        }

        @JavascriptInterface
        fun play(url: String, referer: String, startSec: Double, @Suppress("UNUSED_PARAMETER") subtitleUrl: String) {
            startPlayback(url, referer, startSec)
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
        fun stop() {
            mainHandler.post {
                mainHandler.removeCallbacks(stateEmitter)
                window.clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
                val lp = window.attributes
                lp.screenBrightness = WindowManager.LayoutParams.BRIGHTNESS_OVERRIDE_NONE
                window.attributes = lp
                setFullscreenSystemBars(false)
                exoPlayer?.stop()
                isVideoPlaying = false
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
            val am = getSystemService(Context.AUDIO_SERVICE) as AudioManager
            val max = am.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
            val target = (value.coerceIn(0f, 1f) * max).toInt()
            am.setStreamVolume(AudioManager.STREAM_MUSIC, target, 0)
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
            OfflineDownloadService.enqueue(this@MainActivity, okHttpClient, payloadJson)
        }

        @JavascriptInterface
        fun pauseDownload(id: String) {
            OfflineDownloadService.pause(this@MainActivity, id)
        }

        @JavascriptInterface
        fun resumeDownload(id: String) {
            OfflineDownloadService.resume(this@MainActivity, id)
        }

        @JavascriptInterface
        fun removeDownload(id: String) {
            OfflineDownloadService.remove(this@MainActivity, id)
        }

        @JavascriptInterface
        fun getDownloads(): String = OfflineDownloadService.snapshotJson(this@MainActivity)

        @JavascriptInterface
        fun setWifiOnlyDownloads(enabled: Boolean) {
            OfflineDownloadService.setWifiOnly(this@MainActivity, okHttpClient, enabled)
        }

        @JavascriptInterface
        fun getStorageInfo(): String = OfflineDownloadService.storageInfoJson(this@MainActivity)
    }
}
