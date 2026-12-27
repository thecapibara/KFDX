package com.kfdx.mobile

import android.content.Context
import okhttp3.Cookie
import okhttp3.CookieJar
import okhttp3.Dns
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.dnsoverhttps.DnsOverHttps
import org.json.JSONObject
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Proxy
import java.net.URI
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit

object KfdxHttpClient {
    const val DEFAULT_UA =
        "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36"
    private const val MAX_BODY_BYTES = 4L * 1024L * 1024L

    private val cookieStore = ConcurrentHashMap<String, MutableList<Cookie>>()
    private val refererByHost = ConcurrentHashMap<String, String>()
    private val refererByUrl = ConcurrentHashMap<String, String>()

    @Volatile
    private var dohEnabled: Boolean = true

    @Volatile
    private var proxyUrl: String = ""

    @Volatile
    private var cachedClient: OkHttpClient? = null

    fun registerReferer(url: String, referer: String) {
        if (referer.isBlank()) return
        refererByUrl[url] = referer
        try {
            val host = URI(url).host
            if (!host.isNullOrBlank()) {
                refererByHost[host] = referer
            }
        } catch (_: Exception) {}
    }

    fun resolveReferer(url: String): String? {
        refererByUrl[url]?.let { return it }
        return try {
            val host = URI(url).host
            if (!host.isNullOrBlank()) refererByHost[host] else null
        } catch (_: Exception) {
            null
        }
    }

    fun configure(context: Context, doh: Boolean, proxy: String) {
        val cleanProxy = proxy.trim()
        if (dohEnabled == doh && proxyUrl == cleanProxy && cachedClient != null) return
        dohEnabled = doh
        proxyUrl = cleanProxy
        synchronized(this) {
            cachedClient = buildClient()
        }
        try {
            context.getSharedPreferences("${context.packageName}.net", Context.MODE_PRIVATE)
                .edit()
                .putBoolean("doh_enabled", dohEnabled)
                .putString("proxy_url", proxyUrl)
                .apply()
        } catch (_: Exception) {}
    }

    fun getClient(context: Context? = null): OkHttpClient {
        cachedClient?.let { return it }
        return synchronized(this) {
            cachedClient ?: run {
                if (context != null) {
                    try {
                        val sp = context.applicationContext.getSharedPreferences(
                            "${context.packageName}.net",
                            Context.MODE_PRIVATE
                        )
                        dohEnabled = sp.getBoolean("doh_enabled", true)
                        proxyUrl = sp.getString("proxy_url", "") ?: ""
                    } catch (_: Exception) {}
                }
                buildClient().also { cachedClient = it }
            }
        }
    }

    private fun buildClient(): OkHttpClient {
        val refererInterceptor = Interceptor { chain ->
            val req = chain.request()
            val builder = req.newBuilder()
            if (req.header("User-Agent").isNullOrBlank()) {
                builder.header("User-Agent", DEFAULT_UA)
            }
            if (req.header("Referer").isNullOrBlank()) {
                resolveReferer(req.url.toString())?.let { builder.header("Referer", it) }
            }
            chain.proceed(builder.build())
        }

        val bootstrapBuilder = OkHttpClient.Builder()
            .connectTimeout(10, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .writeTimeout(15, TimeUnit.SECONDS)
            .followRedirects(true)
            .followSslRedirects(true)

        if (proxyUrl.isNotBlank()) {
            try {
                val normalized = if (proxyUrl.contains("://")) proxyUrl else "http://$proxyUrl"
                val u = URI(normalized)
                val scheme = (u.scheme ?: "http").lowercase()
                val proxyType = if (scheme.startsWith("socks")) Proxy.Type.SOCKS else Proxy.Type.HTTP
                val port = if (u.port > 0) u.port else if (proxyType == Proxy.Type.SOCKS) 1080 else 8080
                if (!u.host.isNullOrBlank()) {
                    bootstrapBuilder.proxy(Proxy(proxyType, InetSocketAddress(u.host, port)))
                }
            } catch (_: Exception) {}
        }

        val bootstrap = bootstrapBuilder.build()
        val finalBuilder = bootstrap.newBuilder()
            .addInterceptor(refererInterceptor)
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
                    val now = System.currentTimeMillis()
                    synchronized(list) {
                        return list.filter { it.expiresAt >= now }
                    }
                }
            })

        if (dohEnabled && proxyUrl.isBlank()) {
            try {
                val doh = DnsOverHttps.Builder()
                    .client(bootstrap)
                    .url("https://1.1.1.1/dns-query".toHttpUrl())
                    .bootstrapDnsHosts(
                        InetAddress.getByName("1.1.1.1"),
                        InetAddress.getByName("1.0.0.1"),
                        InetAddress.getByName("8.8.8.8")
                    )
                    .build()
                finalBuilder.dns(object : Dns {
                    override fun lookup(hostname: String): List<InetAddress> {
                        return try {
                            doh.lookup(hostname)
                        } catch (_: Exception) {
                            Dns.SYSTEM.lookup(hostname)
                        }
                    }
                })
            } catch (_: Exception) {}
        }

        return finalBuilder.build()
    }

    fun executeRequest(context: Context, payloadJson: String): JSONObject {
        return try {
            val obj = JSONObject(payloadJson)
            val url = obj.getString("url")
            val method = obj.optString("method", "GET").uppercase()
            val headersObj = obj.optJSONObject("headers")
            val bodyStr = if (obj.isNull("body")) null else obj.optString("body")
            val timeoutMs = obj.optLong("timeoutMs", 12_000L).coerceIn(2_000L, 45_000L)

            val builder = Request.Builder().url(url)
            var explicitContentType: String? = null
            if (headersObj != null) {
                val keys = headersObj.keys()
                while (keys.hasNext()) {
                    val k = keys.next()
                    val v = headersObj.getString(k)
                    if (k.equals("Content-Type", ignoreCase = true)) {
                        explicitContentType = v
                    }
                    builder.header(k, v)
                }
            }
            if (method == "POST" || method == "PUT") {
                val mediaType = (explicitContentType ?: "application/x-www-form-urlencoded; charset=UTF-8")
                    .toMediaTypeOrNull()
                builder.method(method, (bodyStr ?: "").toRequestBody(mediaType))
            } else {
                builder.method(method, null)
            }

            val client = getClient(context).newBuilder()
                .callTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .build()

            client.newCall(builder.build()).execute().use { res ->
                val text = res.peekBody(MAX_BODY_BYTES).string()
                JSONObject().apply {
                    put("status", res.code)
                    put("ok", res.isSuccessful)
                    put("url", res.request.url.toString())
                    put("body", text)
                    put("dohBypass", dohEnabled && proxyUrl.isBlank())
                }
            }
        } catch (e: Exception) {
            JSONObject().apply {
                put("status", 0)
                put("ok", false)
                put("url", "")
                put("body", "")
                put("dohBypass", false)
                put("error", e.message ?: "Network error")
            }
        }
    }
}
