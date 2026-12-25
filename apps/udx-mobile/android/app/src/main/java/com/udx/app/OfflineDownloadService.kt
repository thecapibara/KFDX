package com.udx.app

import android.app.Notification
import android.content.Context
import android.net.Uri
import android.os.StatFs
import androidx.annotation.OptIn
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
    android.R.string.ok,
    0
) {
    companion object {
        const val CHANNEL_ID = "udx_offline_downloads"
        const val FOREGROUND_NOTIFICATION_ID = 4201
        private const val JOB_ID = 4202
        private const val PREFS_NAME = "udx_offline_meta"
        private const val KEY_ITEMS = "items_json"

        @Volatile
        private var cacheInstance: SimpleCache? = null

        @Volatile
        private var managerInstance: DownloadManager? = null

        @Volatile
        private var notificationHelperInstance: DownloadNotificationHelper? = null

        private val metaMap = ConcurrentHashMap<String, JSONObject>()
        private var onStateChanged: ((String) -> Unit)? = null

        fun setStateListener(listener: ((String) -> Unit)?) {
            onStateChanged = listener
        }

        fun getDownloadDir(context: Context): File {
            val base = context.getExternalFilesDir(null) ?: context.filesDir
            return File(base, "downloads").apply { mkdirs() }
        }

        fun getCache(context: Context): SimpleCache {
            return cacheInstance ?: synchronized(this) {
                cacheInstance ?: SimpleCache(
                    getDownloadDir(context.applicationContext),
                    NoOpCacheEvictor(),
                    StandaloneDatabaseProvider(context.applicationContext)
                ).also { cacheInstance = it }
            }
        }

        fun getManager(context: Context, okHttpClient: OkHttpClient): DownloadManager {
            return managerInstance ?: synchronized(this) {
                managerInstance ?: run {
                    loadMeta(context.applicationContext)
                    val db = StandaloneDatabaseProvider(context.applicationContext)
                    val dataSourceFactory = OkHttpDataSource.Factory(okHttpClient)
                        .setUserAgent("Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36")
                    val dm = DownloadManager(
                        context.applicationContext,
                        db,
                        getCache(context.applicationContext),
                        dataSourceFactory,
                        Executors.newFixedThreadPool(3)
                    ).apply {
                        maxParallelDownloads = 2
                        requirements = Requirements(Requirements.NETWORK_UNMETERED)
                        addListener(object : DownloadManager.Listener {
                            override fun onDownloadChanged(
                                downloadManager: DownloadManager,
                                download: Download,
                                finalException: Exception?
                            ) {
                                onStateChanged?.invoke(snapshotJson(context.applicationContext))
                            }

                            override fun onDownloadRemoved(
                                downloadManager: DownloadManager,
                                download: Download
                            ) {
                                metaMap.remove(download.request.id)
                                saveMeta(context.applicationContext)
                                onStateChanged?.invoke(snapshotJson(context.applicationContext))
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
                val raw = context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .getString(KEY_ITEMS, "[]") ?: "[]"
                val arr = JSONArray(raw)
                for (i in 0 until arr.length()) {
                    val obj = arr.getJSONObject(i)
                    val id = obj.optString("id")
                    if (id.isNotEmpty()) metaMap[id] = obj
                }
            } catch (_: Exception) {}
        }

        private fun saveMeta(context: Context) {
            try {
                val arr = JSONArray()
                for (obj in metaMap.values) arr.put(obj)
                context.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE)
                    .edit()
                    .putString(KEY_ITEMS, arr.toString())
                    .apply()
            } catch (_: Exception) {}
        }

        fun enqueue(context: Context, okHttpClient: OkHttpClient, payloadJson: String) {
            val obj = JSONObject(payloadJson)
            val id = obj.getString("id")
            val streamUrl = obj.getString("streamUrl")
            metaMap[id] = obj
            saveMeta(context)
            getManager(context, okHttpClient)
            val req = DownloadRequest.Builder(id, Uri.parse(streamUrl)).build()
            sendAddDownload(context, OfflineDownloadService::class.java, req, true)
        }

        fun pause(context: Context, id: String) {
            sendSetStopReason(context, OfflineDownloadService::class.java, id, 1, true)
        }

        fun resume(context: Context, id: String) {
            sendSetStopReason(context, OfflineDownloadService::class.java, id, Download.STOP_REASON_NONE, true)
        }

        fun remove(context: Context, id: String) {
            metaMap.remove(id)
            saveMeta(context)
            sendRemoveDownload(context, OfflineDownloadService::class.java, id, true)
        }

        fun setWifiOnly(context: Context, okHttpClient: OkHttpClient, wifiOnly: Boolean) {
            val dm = getManager(context, okHttpClient)
            dm.requirements = Requirements(
                if (wifiOnly) Requirements.NETWORK_UNMETERED else Requirements.NETWORK
            )
        }

        fun snapshotJson(context: Context): String {
            loadMeta(context)
            val out = JSONArray()
            val dm = managerInstance ?: return out.toString()
            val cursor = dm.downloadIndex.getDownloads()
            cursor.use { c ->
                while (c.moveToNext()) {
                    val dl = c.download
                    val meta = metaMap[dl.request.id] ?: JSONObject().apply {
                        put("id", dl.request.id)
                        put("streamUrl", dl.request.uri.toString())
                    }
                    val copy = JSONObject(meta.toString())
                    val status = when (dl.state) {
                        Download.STATE_COMPLETED -> "completed"
                        Download.STATE_FAILED -> "failed"
                        Download.STATE_STOPPED -> "paused"
                        Download.STATE_DOWNLOADING -> "downloading"
                        else -> "queued"
                    }
                    copy.put("status", status)
                    copy.put("progress", dl.percentDownloaded.coerceIn(0f, 100f).toDouble())
                    copy.put("bytesDownloaded", dl.bytesDownloaded)
                    copy.put("totalBytes", if (dl.contentLength > 0) dl.contentLength else 0L)
                    out.put(copy)
                }
            }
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
        val client = OkHttpClient.Builder().followRedirects(true).build()
        return getManager(this, client)
    }

    override fun getScheduler(): Scheduler? {
        return PlatformScheduler(this, JOB_ID)
    }

    override fun getForegroundNotification(
        downloads: MutableList<Download>,
        notMetRequirements: Int
    ): Notification {
        val helper = notificationHelperInstance ?: DownloadNotificationHelper(this, CHANNEL_ID)
            .also { notificationHelperInstance = it }
        return helper.buildProgressNotification(
            this,
            android.R.drawable.stat_sys_download,
            null,
            "Завантаження для офлайну",
            downloads,
            notMetRequirements
        )
    }
}
