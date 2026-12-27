package com.kfdx.mobile

import android.app.Notification
import android.content.Context
import android.net.Uri
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import androidx.annotation.OptIn
import androidx.media3.common.MimeTypes
import androidx.media3.common.util.UnstableApi
import androidx.media3.database.StandaloneDatabaseProvider
import androidx.media3.datasource.cache.NoOpCacheEvictor
import androidx.media3.datasource.cache.SimpleCache
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.offline.Download
import androidx.media3.exoplayer.offline.DownloadManager
import androidx.media3.exoplayer.offline.DownloadNotificationHelper
import androidx.media3.exoplayer.offline.DownloadRequest
import androidx.media3.exoplayer.offline.DownloadService
import androidx.media3.exoplayer.scheduler.PlatformScheduler
import androidx.media3.exoplayer.scheduler.Requirements
import androidx.media3.exoplayer.scheduler.Scheduler
import okhttp3.Call
import okhttp3.OkHttpClient
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

@OptIn(UnstableApi::class)
class OfflineDownloadService : DownloadService(
    FOREGROUND_NOTIFICATION_ID,
    DEFAULT_FOREGROUND_NOTIFICATION_UPDATE_INTERVAL,
    CHANNEL_ID,
    R.string.kfdx_download_channel_name,
    R.string.kfdx_download_channel_desc
) {
    companion object {
        const val CHANNEL_ID = "kfdx_offline_downloads"
        const val FOREGROUND_NOTIFICATION_ID = 4201
        private const val JOB_ID = 4202
        private const val PREFS_NAME = "kfdx_offline_meta"
        private const val KEY_ITEMS = "items_json"
        private const val KEY_WIFI_ONLY = "wifi_only"

        @Volatile
        private var dbInstance: StandaloneDatabaseProvider? = null

        @Volatile
        private var cacheInstance: SimpleCache? = null

        @Volatile
        private var managerInstance: DownloadManager? = null

        @Volatile
        private var notificationHelperInstance: DownloadNotificationHelper? = null

        private val mainHandler = Handler(Looper.getMainLooper())
        private val metaMap = ConcurrentHashMap<String, JSONObject>()
        @Volatile private var onStateChanged: ((String) -> Unit)? = null
        @Volatile private var appContextRef: Context? = null
        @Volatile private var polling = false

        private val progressPoller = object : Runnable {
            override fun run() {
                val ctx = appContextRef
                val dm = managerInstance
                if (ctx == null || dm == null) {
                    polling = false
                    return
                }
                onStateChanged?.invoke(snapshotJson(ctx))
                if (dm.currentDownloads.isNotEmpty()) {
                    mainHandler.postDelayed(this, 1000)
                } else {
                    polling = false
                }
            }
        }

        private fun ensurePolling() {
            if (polling) return
            polling = true
            mainHandler.removeCallbacks(progressPoller)
            mainHandler.postDelayed(progressPoller, 1000)
        }

        fun setStateListener(listener: ((String) -> Unit)?) {
            onStateChanged = listener
        }

        fun getDownloadDir(context: Context): File {
            val base = context.getExternalFilesDir(null) ?: context.filesDir
            return File(base, "downloads").apply { mkdirs() }
        }

        private fun getDatabase(context: Context): StandaloneDatabaseProvider {
            return dbInstance ?: synchronized(this) {
                dbInstance ?: StandaloneDatabaseProvider(context.applicationContext)
                    .also { dbInstance = it }
            }
        }

        fun getCache(context: Context): SimpleCache {
            return cacheInstance ?: synchronized(this) {
                cacheInstance ?: SimpleCache(
                    getDownloadDir(context.applicationContext),
                    NoOpCacheEvictor(),
                    getDatabase(context.applicationContext)
                ).also { cacheInstance = it }
            }
        }

        private fun getPersistedWifiOnly(context: Context): Boolean {
            return try {
                context.getSharedPreferences("${context.packageName}.offline_meta", Context.MODE_PRIVATE)
                    .getBoolean(KEY_WIFI_ONLY, true)
            } catch (_: Exception) {
                true
            }
        }

        fun getManager(context: Context, okHttpClient: OkHttpClient = KfdxHttpClient.getClient(context)): DownloadManager {
            val appCtx = context.applicationContext
            appContextRef = appCtx
            return managerInstance ?: synchronized(this) {
                managerInstance ?: run {
                    loadMeta(appCtx)
                    val dynamicCallFactory = Call.Factory { req ->
                        KfdxHttpClient.getClient(appCtx).newCall(req)
                    }
                    val dataSourceFactory = OkHttpDataSource.Factory(dynamicCallFactory)
                        .setUserAgent(KfdxHttpClient.DEFAULT_UA)
                    val wifiOnly = getPersistedWifiOnly(appCtx)
                    val dm = DownloadManager(
                        appCtx,
                        getDatabase(appCtx),
                        getCache(appCtx),
                        dataSourceFactory,
                        Executors.newFixedThreadPool(3)
                    ).apply {
                        maxParallelDownloads = 2
                        requirements = Requirements(
                            if (wifiOnly) Requirements.NETWORK_UNMETERED else Requirements.NETWORK
                        )
                        addListener(object : DownloadManager.Listener {
                            override fun onDownloadChanged(
                                downloadManager: DownloadManager,
                                download: Download,
                                finalException: Exception?
                            ) {
                                onStateChanged?.invoke(snapshotJson(appCtx))
                                if (downloadManager.currentDownloads.isNotEmpty()) {
                                    ensurePolling()
                                }
                            }

                            override fun onDownloadRemoved(
                                downloadManager: DownloadManager,
                                download: Download
                            ) {
                                metaMap.remove(download.request.id)
                                saveMeta(appCtx)
                                onStateChanged?.invoke(snapshotJson(appCtx))
                            }
                        })
                    }
                    managerInstance = dm
                    dm
                }
            }
        }

        private fun loadMeta(context: Context) {
            if (metaMap.isNotEmpty()) return
            try {
                val raw = context.getSharedPreferences("${context.packageName}.offline_meta", Context.MODE_PRIVATE)
                    .getString(KEY_ITEMS, "[]") ?: "[]"
                val arr = JSONArray(raw)
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val id = obj.optString("id")
                    if (id.isNotEmpty()) {
                        metaMap[id] = obj
                        val streamUrl = obj.optString("streamUrl")
                        val referer = obj.optString("referer")
                        if (streamUrl.isNotBlank() && referer.isNotBlank()) {
                            KfdxHttpClient.registerReferer(streamUrl, referer)
                        }
                    }
                }
            } catch (_: Exception) {}
        }

        private fun saveMeta(context: Context) {
            try {
                val arr = JSONArray()
                for (obj in metaMap.values) arr.put(obj)
                context.getSharedPreferences("${context.packageName}.offline_meta", Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_ITEMS, arr.toString())
                    .apply()
            } catch (_: Exception) {}
        }

        fun enqueue(context: Context, okHttpClient: OkHttpClient, payloadJson: String) {
            val obj = JSONObject(payloadJson)
            val id = obj.getString("id")
            val streamUrl = obj.getString("streamUrl")
            val referer = obj.optString("referer", "")
            if (referer.isNotBlank()) {
                KfdxHttpClient.registerReferer(streamUrl, referer)
            }
            metaMap[id] = obj
            saveMeta(context)
            getManager(context, okHttpClient)
            val reqBuilder = DownloadRequest.Builder(id, Uri.parse(streamUrl))
                .setData(payloadJson.toByteArray(Charsets.UTF_8))
            if (streamUrl.contains(".m3u8", ignoreCase = true) || streamUrl.contains("hls", ignoreCase = true)) {
                reqBuilder.setMimeType(MimeTypes.APPLICATION_M3U8)
            }
            sendAddDownload(context, OfflineDownloadService::class.java, reqBuilder.build(), true)
            ensurePolling()
        }

        fun pause(context: Context, id: String) {
            sendSetStopReason(context, OfflineDownloadService::class.java, id, 1, false)
        }

        fun resume(context: Context, id: String) {
            val existing = try {
                managerInstance?.downloadIndex?.getDownload(id)
            } catch (_: Exception) {
                null
            }
            if (existing?.state == Download.STATE_FAILED) {
                sendAddDownload(context, OfflineDownloadService::class.java, existing.request, true)
            } else {
                sendSetStopReason(context, OfflineDownloadService::class.java, id, Download.STOP_REASON_NONE, true)
            }
            ensurePolling()
        }

        fun remove(context: Context, id: String) {
            metaMap.remove(id)
            saveMeta(context)
            sendRemoveDownload(context, OfflineDownloadService::class.java, id, false)
        }

        fun clearAll(context: Context) {
            metaMap.clear()
            saveMeta(context)
            sendRemoveAllDownloads(context, OfflineDownloadService::class.java, false)
        }

        fun setWifiOnly(context: Context, okHttpClient: OkHttpClient, wifiOnly: Boolean) {
            try {
                context.getSharedPreferences("${context.packageName}.offline_meta", Context.MODE_PRIVATE)
                    .edit()
                    .putBoolean(KEY_WIFI_ONLY, wifiOnly)
                    .apply()
            } catch (_: Exception) {}
            val req = Requirements(
                if (wifiOnly) Requirements.NETWORK_UNMETERED else Requirements.NETWORK
            )
            getManager(context, okHttpClient).requirements = req
            try {
                sendSetRequirements(context, OfflineDownloadService::class.java, req, false)
            } catch (_: Exception) {}
        }

        fun getDownloadRequest(id: String, streamUrl: String): DownloadRequest? {
            val dm = managerInstance ?: return null
            return try {
                if (id.isNotBlank()) {
                    dm.downloadIndex.getDownload(id)?.let { dl ->
                        if (dl.state == Download.STATE_COMPLETED) return dl.request
                    }
                }
                dm.downloadIndex.getDownloads().use { c ->
                    while (c.moveToNext()) {
                        val dl = c.download
                        if (dl.state == Download.STATE_COMPLETED && dl.request.uri.toString() == streamUrl) {
                            return dl.request
                        }
                    }
                }
                null
            } catch (_: Exception) {
                null
            }
        }

        private fun failureMessage(reason: Int): String? {
            return when (reason) {
                Download.FAILURE_REASON_NONE -> null
                Download.FAILURE_REASON_UNKNOWN -> "Помилка завантаження"
                else -> "Помилка мережі ($reason)"
            }
        }

        fun snapshotJson(context: Context): String {
            loadMeta(context)
            val list = mutableListOf<JSONObject>()
            val dm = managerInstance ?: return "[]"
            val cursor = dm.downloadIndex.getDownloads()
            cursor.use { c ->
                while (c.moveToNext()) {
                    val dl = c.download
                    if (dl.state == Download.STATE_REMOVING) continue
                    val meta = metaMap[dl.request.id]
                        ?: try {
                            if (dl.request.data.isNotEmpty()) {
                                JSONObject(String(dl.request.data, Charsets.UTF_8))
                            } else null
                        } catch (_: Exception) {
                            null
                        }
                        ?: JSONObject().apply {
                            put("id", dl.request.id)
                            put("streamUrl", dl.request.uri.toString())
                        }
                    val copy = JSONObject(meta.toString())
                    val status = when {
                        dl.state == Download.STATE_COMPLETED -> "completed"
                        dl.state == Download.STATE_FAILED -> "failed"
                        dl.state == Download.STATE_STOPPED && dl.stopReason != Download.STOP_REASON_NONE -> "paused"
                        dl.state == Download.STATE_STOPPED -> "queued"
                        dl.state == Download.STATE_DOWNLOADING -> "downloading"
                        else -> "queued"
                    }
                    copy.put("status", status)
                    val waitingWifi = status == "queued" && getPersistedWifiOnly(context)
                    copy.put("waitingWifi", waitingWifi)
                    val pct = if (dl.state == Download.STATE_COMPLETED) {
                        100.0
                    } else {
                        dl.percentDownloaded.takeIf { it >= 0f }?.coerceIn(0f, 100f)?.toDouble() ?: 0.0
                    }
                    copy.put("progress", pct)
                    copy.put("bytesDownloaded", dl.bytesDownloaded)
                    copy.put(
                        "totalBytes",
                        if (dl.contentLength > 0) dl.contentLength else if (dl.state == Download.STATE_COMPLETED) dl.bytesDownloaded else 0L
                    )
                    failureMessage(dl.failureReason)?.let { copy.put("error", it) }
                    list.add(copy)
                }
            }
            list.sortByDescending { it.optLong("addedAt", 0L) }
            val out = JSONArray()
            for (item in list) out.put(item)
            return out.toString()
        }

        fun storageInfoJson(context: Context): String {
            val dir = getDownloadDir(context)
            val used = cacheInstance?.cacheSpace ?: dir.walkTopDown().filter { it.isFile }.sumOf { it.length() }
            val free = try {
                StatFs(dir.absolutePath).availableBytes
            } catch (_: Exception) {
                0L
            }
            return JSONObject().apply {
                put("usedBytes", used)
                put("freeBytes", free)
            }.toString()
        }
    }

    override fun getDownloadManager(): DownloadManager {
        return getManager(this, KfdxHttpClient.getClient(this))
    }

    override fun getScheduler(): Scheduler? {
        return PlatformScheduler(this, JOB_ID)
    }

    override fun onTimeout(startId: Int, fgsType: Int) {
        stopSelf()
    }

    override fun getForegroundNotification(
        downloads: MutableList<Download>,
        notMetRequirements: Int
    ): Notification {
        val helper = notificationHelperInstance ?: DownloadNotificationHelper(this, CHANNEL_ID)
            .also { notificationHelperInstance = it }
        val msg = if (notMetRequirements != 0) {
            "Очікує підключення Wi-Fi"
        } else {
            "Завантаження для офлайну"
        }
        return helper.buildProgressNotification(
            this,
            android.R.drawable.stat_sys_download,
            null,
            msg,
            downloads,
            notMetRequirements
        )
    }
}
