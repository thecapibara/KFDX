use std::collections::{HashMap, HashSet, VecDeque};
use std::io::ErrorKind;
use std::net::TcpListener as StdTcpListener;
use std::sync::{Arc, Mutex, OnceLock, RwLock};
use std::time::{Duration, Instant};

use reqwest::{Client, Method};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::{TcpListener, TcpStream};
use url::Url;

use crate::client::{HttpClient, DEFAULT_USER_AGENT};
use crate::parser::models::StreamData;
use crate::security::{generate_token, token_matches};

static PROXY_PORT: OnceLock<u16> = OnceLock::new();
static PROXY_TOKEN: OnceLock<String> = OnceLock::new();
static SHARED_HTTP_CLIENT: OnceLock<Arc<HttpClient>> = OnceLock::new();

const MAX_PREFETCH_ENTRIES: usize = 3;
const MAX_PREFETCH_TOTAL_BYTES: usize = 12 * 1024 * 1024; // 12 MiB RAM ceiling
const MAX_PREFETCH_SINGLE_BYTES: usize = 6 * 1024 * 1024; // skip huge segments
const PREFETCH_TTL_SECS: u64 = 60;
const MAX_NEXT_MAP_ENTRIES: usize = 4096;

struct CachedSegment {
    content_type: String,
    bytes: Vec<u8>,
    inserted_at: Instant,
}

#[derive(Default)]
struct PrefetchCache {
    order: VecDeque<String>,
    entries: HashMap<String, CachedSegment>,
    total_bytes: usize,
    in_flight: HashSet<String>,
}

impl PrefetchCache {
    fn take(&mut self, url: &str) -> Option<CachedSegment> {
        let seg = self.entries.remove(url)?;
        self.total_bytes = self.total_bytes.saturating_sub(seg.bytes.len());
        self.order.retain(|k| k != url);
        if seg.inserted_at.elapsed().as_secs() > PREFETCH_TTL_SECS {
            return None;
        }
        Some(seg)
    }

    fn try_begin_prefetch(&mut self, url: &str) -> bool {
        if self.entries.contains_key(url) || self.in_flight.contains(url) {
            return false;
        }
        self.in_flight.insert(url.to_string());
        true
    }

    fn finish_prefetch(&mut self, url: &str, seg: Option<CachedSegment>) {
        self.in_flight.remove(url);
        let Some(seg) = seg else { return };
        if seg.bytes.is_empty() || seg.bytes.len() > MAX_PREFETCH_SINGLE_BYTES {
            return;
        }
        if let Some(old) = self.entries.remove(url) {
            self.total_bytes = self.total_bytes.saturating_sub(old.bytes.len());
            self.order.retain(|k| k != url);
        }
        while self.entries.len() >= MAX_PREFETCH_ENTRIES
            || self.total_bytes + seg.bytes.len() > MAX_PREFETCH_TOTAL_BYTES
        {
            let Some(oldest) = self.order.pop_front() else {
                break;
            };
            if let Some(removed) = self.entries.remove(&oldest) {
                self.total_bytes = self.total_bytes.saturating_sub(removed.bytes.len());
            }
        }
        self.total_bytes += seg.bytes.len();
        self.order.push_back(url.to_string());
        self.entries.insert(url.to_string(), seg);
    }
}

static NEXT_SEGMENT_MAP: OnceLock<RwLock<HashMap<String, String>>> = OnceLock::new();
static PREFETCH_CACHE: OnceLock<Mutex<PrefetchCache>> = OnceLock::new();

fn next_segment_map() -> &'static RwLock<HashMap<String, String>> {
    NEXT_SEGMENT_MAP.get_or_init(|| RwLock::new(HashMap::new()))
}

fn prefetch_cache() -> &'static Mutex<PrefetchCache> {
    PREFETCH_CACHE.get_or_init(|| Mutex::new(PrefetchCache::default()))
}

fn register_segment_chain(segments: &[String]) {
    if segments.len() < 2 {
        return;
    }
    let Ok(mut map) = next_segment_map().write() else {
        return;
    };
    if map.len() + segments.len() > MAX_NEXT_MAP_ENTRIES {
        map.clear();
    }
    for pair in segments.windows(2) {
        map.insert(pair[0].clone(), pair[1].clone());
    }
}

fn spawn_next_segment_prefetch(current_url: &str, upstream_client: Client) {
    let next_url = next_segment_map()
        .read()
        .ok()
        .and_then(|m| m.get(current_url).cloned());
    let Some(next_url) = next_url else { return };

    let Ok(parsed) = Url::parse(&next_url) else {
        return;
    };
    if !is_safe_remote_url(&parsed) {
        return;
    }

    let should_fetch = prefetch_cache()
        .lock()
        .map(|mut c| c.try_begin_prefetch(&next_url))
        .unwrap_or(false);
    if !should_fetch {
        return;
    }

    tokio::spawn(async move {
        let fetched = async {
            let resp = upstream_client
                .get(parsed)
                .header("Accept", "*/*")
                .header("Accept-Encoding", "identity")
                .send()
                .await
                .ok()?;
            if !resp.status().is_success() {
                return None;
            }
            if let Some(cl) = resp.content_length() {
                if cl as usize > MAX_PREFETCH_SINGLE_BYTES {
                    return None;
                }
            }
            let content_type = resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok())
                .unwrap_or("video/mp2t")
                .to_string();
            let bytes = resp.bytes().await.ok()?.to_vec();
            if bytes.len() > MAX_PREFETCH_SINGLE_BYTES {
                return None;
            }
            Some(CachedSegment {
                content_type,
                bytes,
                inserted_at: Instant::now(),
            })
        }
        .await;

        if let Ok(mut cache) = prefetch_cache().lock() {
            cache.finish_prefetch(&next_url, fetched);
        }
    });
}

/// Attaches the shared anti-bot [`HttpClient`] so every proxied CDN request
/// automatically inherits DoH host overrides and configured SOCKS5/HTTP proxies.
pub fn set_http_client(client: Arc<HttpClient>) {
    let _ = SHARED_HTTP_CLIENT.set(client);
}

/// Starts the local loopback (`127.0.0.1:<ephemeral>`) CORS & HLS/MP4 stream proxy once.
/// Enables WebKitGTK / WebView2 / WKWebView to play HLS manifests, `.ts` segments, Range `.mp4`
/// streams, and WebVTT sprite thumbnails with a same-app CORS allowlist so WebGL2/WebGL1
/// `texSubImage2D` (Frame Boost 60 FPS & Smart Upscaler), Ambilight, Screenshots, and WebAudio work
/// on every CDN storage edge regardless of upstream 302 redirect CORS headers.
fn proxy_token() -> &'static str {
    PROXY_TOKEN.get().map(String::as_str).unwrap_or("")
}

/// Origins that are allowed to read responses from the loopback proxy. The app
/// WebView uses one of these depending on platform and dev/prod mode.
const ALLOWED_ORIGINS: [&str; 5] = [
    "http://tauri.localhost",
    "https://tauri.localhost",
    "tauri://localhost",
    "http://localhost:1420",
    "http://127.0.0.1:1420",
];

fn cors_headers(origin: Option<&str>) -> String {
    match origin {
        Some(value) if ALLOWED_ORIGINS.iter().any(|a| a.eq_ignore_ascii_case(value)) => {
            format!("Access-Control-Allow-Origin: {}\r\nVary: Origin\r\n", value)
        }
        _ => String::new(),
    }
}

pub fn ensure_started() -> Option<u16> {
    if let Some(&port) = PROXY_PORT.get() {
        return Some(port);
    }

    let std_listener = StdTcpListener::bind("127.0.0.1:0").ok()?;
    std_listener.set_nonblocking(true).ok()?;
    let port = std_listener.local_addr().ok()?.port();

    if PROXY_PORT.set(port).is_ok() {
        let token = generate_token();
        let _ = PROXY_TOKEN.set(token.clone());
        let client = Client::builder()
            .connect_timeout(Duration::from_secs(12))
            .read_timeout(Duration::from_secs(30))
            .tcp_nodelay(true)
            .pool_max_idle_per_host(16)
            .pool_idle_timeout(Duration::from_secs(90))
            .redirect(safe_redirect_policy())
            .user_agent(DEFAULT_USER_AGENT)
            .build()
            .unwrap_or_default();

        tauri::async_runtime::spawn(async move {
            let Ok(listener) = TcpListener::from_std(std_listener) else {
                return;
            };
            loop {
                match listener.accept().await {
                    Ok((socket, _)) => {
                        let _ = socket.set_nodelay(true);
                        let c = client.clone();
                        let t = token.clone();
                        tokio::spawn(async move {
                            let _ = handle_connection(socket, c, port, t).await;
                        });
                    }
                    Err(e) if e.kind() == ErrorKind::Interrupted => continue,
                    Err(_) => {
                        tokio::time::sleep(Duration::from_millis(25)).await;
                    }
                }
            }
        });
    }

    PROXY_PORT.get().copied()
}

pub fn wrap_url_with_port(port: u16, raw_url: &str) -> String {
    let trimmed = raw_url.trim();
    if trimmed.is_empty()
        || trimmed.starts_with("http://127.0.0.1:")
        || trimmed.starts_with("data:")
        || trimmed.starts_with("blob:")
        || trimmed.starts_with("asset:")
    {
        return trimmed.to_string();
    }
    format!(
        "http://127.0.0.1:{}/proxy?url={}&token={}",
        port,
        urlencoding::encode(trimmed),
        proxy_token()
    )
}

pub fn unwrap_url(maybe_proxied: &str) -> String {
    if maybe_proxied.starts_with("http://127.0.0.1:") && maybe_proxied.contains("/proxy?") {
        if let Ok(parsed) = Url::parse(maybe_proxied) {
            for (k, v) in parsed.query_pairs() {
                if k == "url" && !v.is_empty() {
                    return v.into_owned();
                }
            }
        }
    }
    maybe_proxied.to_string()
}

pub fn wrap_stream_data(stream: &mut StreamData) {
    let Some(port) = ensure_started() else {
        return;
    };

    for q in &mut stream.qualities {
        if let Some(ref hls) = q.hls_url {
            q.hls_url = Some(wrap_url_with_port(port, hls));
        }
        if let Some(ref mp4) = q.mp4_url {
            q.mp4_url = Some(wrap_url_with_port(port, mp4));
        }
    }

    for sub in &mut stream.subtitles {
        sub.url = wrap_url_with_port(port, &sub.url);
    }

    if let Some(ref thumbs) = stream.thumbnails {
        stream.thumbnails = Some(wrap_url_with_port(port, thumbs));
    }
}

pub fn is_blocked_ipv4(ip: std::net::Ipv4Addr) -> bool {
    let o = ip.octets();
    ip.is_loopback()
        || ip.is_private()
        || ip.is_link_local()
        || ip.is_broadcast()
        || ip.is_multicast()
        || ip.is_unspecified()
        || o[0] == 0
        || (o[0] == 100 && (o[1] & 0xc0) == 64)
        || (o[0] == 192 && o[1] == 0 && o[2] == 0)
        || (o[0] == 192 && o[1] == 0 && o[2] == 2)
        || (o[0] == 198 && (o[1] == 18 || o[1] == 19))
        || (o[0] == 198 && o[1] == 51 && o[2] == 100)
        || (o[0] == 203 && o[1] == 0 && o[2] == 113)
        || o[0] >= 240
}

pub fn is_blocked_ip(ip: std::net::IpAddr) -> bool {
    match ip {
        std::net::IpAddr::V4(v4) => is_blocked_ipv4(v4),
        std::net::IpAddr::V6(v6) => {
            if let Some(mapped) = v6.to_ipv4_mapped() {
                return is_blocked_ipv4(mapped);
            }
            if let Some(compat) = v6.to_ipv4() {
                return is_blocked_ipv4(compat);
            }
            let segs = v6.segments();
            v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                || (segs[0] & 0xfe00) == 0xfc00
                || (segs[0] & 0xffc0) == 0xfe80
        }
    }
}

pub fn is_safe_remote_url(u: &Url) -> bool {
    let scheme = u.scheme();
    if scheme != "http" && scheme != "https" {
        return false;
    }
    if !u.username().is_empty() || u.password().is_some() {
        return false;
    }
    match u.host() {
        Some(url::Host::Ipv4(v4)) => !is_blocked_ipv4(v4),
        Some(url::Host::Ipv6(v6)) => !is_blocked_ip(std::net::IpAddr::V6(v6)),
        Some(url::Host::Domain(dom)) => {
            let lower = dom.trim_end_matches('.').to_ascii_lowercase();
            if lower.is_empty()
                || lower == "localhost"
                || lower.ends_with(".localhost")
                || lower.ends_with(".local")
                || lower.ends_with(".internal")
                || lower.ends_with(".localdomain")
            {
                return false;
            }
            if let Ok(ip) = lower.parse::<std::net::IpAddr>() {
                return !is_blocked_ip(ip);
            }
            true
        }
        None => false,
    }
}

pub fn safe_redirect_policy() -> reqwest::redirect::Policy {
    reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() >= 10 {
            attempt.error("too many redirects")
        } else if !is_safe_remote_url(attempt.url()) {
            attempt.error("unsafe redirect target blocked")
        } else {
            attempt.follow()
        }
    })
}

fn resolve_relative_or_abs(base_url: &Url, raw_ref: &str) -> String {
    let t = raw_ref.trim();
    if t.starts_with("http://") || t.starts_with("https://") {
        return t.to_string();
    }
    let safe_rel = if !t.starts_with('/') && !t.starts_with("./") && !t.starts_with("../") && t.contains(':') {
        // Prevent RFC 3986 from treating Voidboost `1080.mp4:hls:seg-1.ts` as a `1080.mp4:` URL scheme!
        format!("./{}", t)
    } else {
        t.to_string()
    };
    base_url
        .join(&safe_rel)
        .map(|u| u.to_string())
        .unwrap_or_else(|_| t.to_string())
}

fn rewrite_uri_attribute(line: &str, base: &Url, port: u16) -> String {
    let Some(start_idx) = line.find("URI=\"") else {
        return line.to_string();
    };
    let after_quote = start_idx + 5;
    let Some(rel_end) = line[after_quote..].find('"') else {
        return line.to_string();
    };
    let raw_uri = &line[after_quote..after_quote + rel_end];
    let resolved = resolve_relative_or_abs(base, raw_uri);
    let proxied = wrap_url_with_port(port, &resolved);
    format!(
        "{}{}{}",
        &line[..after_quote],
        proxied,
        &line[after_quote + rel_end..]
    )
}

fn rewrite_m3u8(manifest: &str, base_url: &Url, port: u16) -> String {
    let mut out = String::with_capacity(manifest.len() + 1024);
    let mut is_media_playlist = false;
    let mut segments: Vec<String> = Vec::new();
    for raw_line in manifest.lines() {
        let trimmed = raw_line.trim();
        if trimmed.is_empty() {
            out.push('\n');
            continue;
        }
        if trimmed.starts_with('#') {
            if trimmed.starts_with("#EXTINF:") {
                is_media_playlist = true;
            }
            if trimmed.contains("URI=\"") {
                out.push_str(&rewrite_uri_attribute(trimmed, base_url, port));
            } else {
                out.push_str(trimmed);
            }
            out.push('\n');
            continue;
        }

        let resolved = resolve_relative_or_abs(base_url, trimmed);
        if is_media_playlist {
            segments.push(resolved.clone());
        }
        out.push_str(&wrap_url_with_port(port, &resolved));
        out.push('\n');
    }
    if is_media_playlist && segments.len() >= 2 {
        register_segment_chain(&segments);
    }
    out
}

fn rewrite_vtt_sprites(vtt: &str, base_url: &Url, port: u16) -> String {
    if !vtt.contains("#xywh=") {
        return vtt.to_string();
    }
    let mut out = String::with_capacity(vtt.len() + 512);
    for raw_line in vtt.lines() {
        let trimmed = raw_line.trim();
        if let Some(hash_idx) = trimmed.find("#xywh=") {
            if !trimmed.starts_with('#') && !trimmed.contains("-->") {
                let img_part = &trimmed[..hash_idx];
                let xywh_part = &trimmed[hash_idx..];
                let resolved = base_url
                    .join(img_part)
                    .map(|u| u.to_string())
                    .unwrap_or_else(|_| img_part.to_string());
                out.push_str(&wrap_url_with_port(port, &resolved));
                out.push_str(xywh_part);
                out.push('\n');
                continue;
            }
        }
        out.push_str(raw_line);
        out.push('\n');
    }
    out
}

async fn handle_connection(
    mut socket: TcpStream,
    client: Client,
    port: u16,
    expected_token: String,
) -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let mut buf = vec![0u8; 16384];
    let mut filled = 0usize;

    loop {
        if filled >= buf.len() {
            return Ok(());
        }
        let n = tokio::time::timeout(Duration::from_secs(10), socket.read(&mut buf[filled..])).await??;
        if n == 0 {
            return Ok(());
        }
        filled += n;
        if buf[..filled].windows(4).any(|w| w == b"\r\n\r\n") {
            break;
        }
    }

    let req_str = String::from_utf8_lossy(&buf[..filled]);
    let mut lines = req_str.lines();
    let Some(first_line) = lines.next() else {
        return Ok(());
    };

    let mut parts = first_line.split_whitespace();
    let method_str = parts.next().unwrap_or("");
    let target = parts.next().unwrap_or("");

    let origin = req_str
        .lines()
        .skip(1)
        .take_while(|line| !line.is_empty())
        .find_map(|line| {
            let (name, value) = line.split_once(':')?;
            name.trim()
                .eq_ignore_ascii_case("origin")
                .then(|| value.trim().to_string())
        });
    let cors = cors_headers(origin.as_deref());

    if method_str.eq_ignore_ascii_case("OPTIONS") {
        if cors.is_empty() {
            socket
                .write_all(b"HTTP/1.1 403 Forbidden\r\nContent-Length: 0\r\nConnection: close\r\n\r\n")
                .await?;
            return Ok(());
        }
        let cors_preflight = format!(
            "HTTP/1.1 204 No Content\r\n{}Access-Control-Allow-Methods: GET, HEAD, OPTIONS\r\nAccess-Control-Allow-Headers: *\r\nAccess-Control-Max-Age: 86400\r\nConnection: close\r\n\r\n",
            cors
        );
        socket.write_all(cors_preflight.as_bytes()).await?;
        return Ok(());
    }

    let is_head = method_str.eq_ignore_ascii_case("HEAD");
    if !is_head && !method_str.eq_ignore_ascii_case("GET") {
        let resp = format!(
            "HTTP/1.1 405 Method Not Allowed\r\n{}Content-Length: 0\r\nConnection: close\r\n\r\n",
            cors
        );
        socket.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let dummy_base = format!("http://127.0.0.1:{}{}", port, target);
    let Ok(parsed_local) = Url::parse(&dummy_base) else {
        let resp = format!(
            "HTTP/1.1 400 Bad Request\r\n{}Content-Length: 0\r\nConnection: close\r\n\r\n",
            cors
        );
        socket.write_all(resp.as_bytes()).await?;
        return Ok(());
    };

    let mut provided_token: Option<String> = None;
    let mut remote_raw = None;
    for (key, value) in parsed_local.query_pairs() {
        match key.as_ref() {
            "token" => provided_token = Some(value.into_owned()),
            "url" if !value.is_empty() => remote_raw = Some(value.into_owned()),
            _ => {}
        }
    }

    let token_ok = provided_token
        .as_deref()
        .map(|token| token_matches(&expected_token, token))
        .unwrap_or(false);
    if !token_ok {
        let resp = format!(
            "HTTP/1.1 403 Forbidden\r\n{}Content-Length: 0\r\nConnection: close\r\n\r\n",
            cors
        );
        socket.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let Some(remote_str) = remote_raw else {
        let resp = format!(
            "HTTP/1.1 400 Bad Request\r\n{}Content-Length: 0\r\nConnection: close\r\n\r\n",
            cors
        );
        socket.write_all(resp.as_bytes()).await?;
        return Ok(());
    };

    let Ok(remote_url) = Url::parse(&remote_str) else {
        let resp = format!(
            "HTTP/1.1 400 Bad Request\r\n{}Content-Length: 0\r\nConnection: close\r\n\r\n",
            cors
        );
        socket.write_all(resp.as_bytes()).await?;
        return Ok(());
    };

    if !is_safe_remote_url(&remote_url) {
        let resp = format!(
            "HTTP/1.1 403 Forbidden\r\n{}Content-Length: 0\r\nConnection: close\r\n\r\n",
            cors
        );
        socket.write_all(resp.as_bytes()).await?;
        return Ok(());
    }

    let mut range_header: Option<String> = None;
    for line in lines {
        if line.is_empty() {
            break;
        }
        if let Some((name, val)) = line.split_once(':') {
            if name.trim().eq_ignore_ascii_case("range") {
                range_header = Some(val.trim().to_string());
                break;
            }
        }
    }

    // Pull the live reqwest::Client from the shared HttpClient so DoH host
    // overrides and SOCKS5/HTTP proxy updates take effect immediately.
    let upstream_client = SHARED_HTTP_CLIENT
        .get()
        .map(|shared| shared.current_reqwest())
        .unwrap_or(client);

    // Fast-path: serve prefetched HLS segment straight from RAM (0ms CDN latency)
    if !is_head && range_header.is_none() {
        let cached = prefetch_cache()
            .lock()
            .ok()
            .and_then(|mut c| c.take(&remote_str));
        if let Some(seg) = cached {
            spawn_next_segment_prefetch(&remote_str, upstream_client.clone());
            let hdr = format!(
                "HTTP/1.1 200 OK\r\nContent-Type: {}\r\nContent-Length: {}\r\n{}Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\nAccept-Ranges: bytes\r\nConnection: close\r\n\r\n",
                seg.content_type,
                seg.bytes.len(),
                cors
            );
            socket.write_all(hdr.as_bytes()).await?;
            socket.write_all(&seg.bytes).await?;
            return Ok(());
        }
        // Kick off background prefetch of segment N+1 while N is being fetched
        spawn_next_segment_prefetch(&remote_str, upstream_client.clone());
    }

    let mut req_builder = upstream_client
        .request(if is_head { Method::HEAD } else { Method::GET }, remote_url.clone())
        .header("Accept", "*/*")
        // Request identity encoding so binary Content-Length / Content-Range match byte-for-byte
        .header("Accept-Encoding", "identity");

    if let Some(ref rng) = range_header {
        req_builder = req_builder.header("Range", rng);
    }

    let resp = match req_builder.send().await {
        Ok(r) => r,
        Err(_) => {
            let resp = format!(
                "HTTP/1.1 502 Bad Gateway\r\n{}Content-Length: 0\r\nConnection: close\r\n\r\n",
                cors
            );
            socket.write_all(resp.as_bytes()).await?;
            return Ok(());
        }
    };

    let status_code = resp.status().as_u16();
    let reason = resp.status().canonical_reason().unwrap_or("OK");
    let final_url = resp.url().clone();
    let content_type = resp
        .headers()
        .get("content-type")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("application/octet-stream")
        .to_string();

    let is_m3u8 = !is_head
        && (200..300).contains(&status_code)
        && (final_url.path().ends_with(".m3u8")
            || remote_str.contains(".m3u8")
            || content_type.to_ascii_lowercase().contains("mpegurl"));

    if is_m3u8 {
        let body_text = resp.text().await.unwrap_or_default();
        let rewritten = rewrite_m3u8(&body_text, &final_url, port);
        let bytes = rewritten.as_bytes();
        let header = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: application/vnd.apple.mpegurl\r\nContent-Length: {}\r\n{}Access-Control-Expose-Headers: Content-Length\r\nCache-Control: no-cache\r\nConnection: close\r\n\r\n",
            bytes.len(),
            cors
        );
        socket.write_all(header.as_bytes()).await?;
        socket.write_all(bytes).await?;
        return Ok(());
    }

    let is_vtt = !is_head
        && (200..300).contains(&status_code)
        && (final_url.path().ends_with(".vtt")
            || remote_url.path().ends_with(".vtt")
            || remote_str.contains(".vtt")
            || content_type.to_ascii_lowercase().contains("text/vtt"));

    if is_vtt {
        let body_text = resp.text().await.unwrap_or_default();
        let rewritten = rewrite_vtt_sprites(&body_text, &final_url, port);
        let bytes = rewritten.as_bytes();
        let header = format!(
            "HTTP/1.1 200 OK\r\nContent-Type: text/vtt; charset=utf-8\r\nContent-Length: {}\r\n{}Cache-Control: public, max-age=600\r\nConnection: close\r\n\r\n",
            bytes.len(),
            cors
        );
        socket.write_all(header.as_bytes()).await?;
        socket.write_all(bytes).await?;
        return Ok(());
    }

    let mut hdr = format!(
        "HTTP/1.1 {} {}\r\nContent-Type: {}\r\n{}Access-Control-Expose-Headers: Content-Length, Content-Range, Accept-Ranges\r\nAccept-Ranges: bytes\r\n",
        status_code, reason, content_type, cors
    );

    if let Some(cl) = resp.headers().get("content-length").and_then(|v| v.to_str().ok()) {
        hdr.push_str(&format!("Content-Length: {}\r\n", cl));
    }
    if let Some(cr) = resp.headers().get("content-range").and_then(|v| v.to_str().ok()) {
        hdr.push_str(&format!("Content-Range: {}\r\n", cr));
    }
    hdr.push_str("Connection: close\r\n\r\n");

    socket.write_all(hdr.as_bytes()).await?;

    if !is_head {
        let mut resp = resp;
        while let Ok(Some(chunk)) = resp.chunk().await {
            if socket.write_all(&chunk).await.is_err() {
                break;
            }
        }
    }

    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_prefetch_cache_eviction_and_consume() {
        let mut cache = PrefetchCache::default();
        assert!(cache.try_begin_prefetch("https://cdn.test/seg-1.ts"));
        assert!(!cache.try_begin_prefetch("https://cdn.test/seg-1.ts")); // deduplicated

        cache.finish_prefetch(
            "https://cdn.test/seg-1.ts",
            Some(CachedSegment {
                content_type: "video/mp2t".to_string(),
                bytes: vec![1, 2, 3, 4],
                inserted_at: Instant::now(),
            }),
        );
        assert_eq!(cache.total_bytes, 4);

        let hit = cache.take("https://cdn.test/seg-1.ts").expect("cache hit");
        assert_eq!(hit.bytes, vec![1, 2, 3, 4]);
        assert_eq!(cache.total_bytes, 0);
        assert!(cache.take("https://cdn.test/seg-1.ts").is_none());
    }

    #[test]
    fn test_rewrite_m3u8_registers_next_segment_chain() {
        let manifest = "#EXTM3U\n#EXTINF:4.0,\nseg-1.ts\n#EXTINF:4.0,\nseg-2.ts\n#EXTINF:4.0,\nseg-3.ts\n";
        let base = Url::parse("https://cdn.example.com/hls/index.m3u8").unwrap();
        let rewritten = rewrite_m3u8(manifest, &base, 45678);
        assert!(rewritten.contains("http://127.0.0.1:45678/proxy?url="));

        let map = next_segment_map().read().unwrap();
        assert_eq!(
            map.get("https://cdn.example.com/hls/seg-1.ts").map(String::as_str),
            Some("https://cdn.example.com/hls/seg-2.ts")
        );
        assert_eq!(
            map.get("https://cdn.example.com/hls/seg-2.ts").map(String::as_str),
            Some("https://cdn.example.com/hls/seg-3.ts")
        );
    }

    #[test]
    fn test_is_safe_remote_url_blocks_ssrf_targets() {
        let blocked = [
            "file:///etc/passwd",
            "ftp://example.com/video.mp4",
            "http://user:pass@cdn.example.com/v.mp4",
            "http://localhost/secret",
            "http://foo.localhost/secret",
            "http://printer.local/status",
            "http://meta.internal/",
            "http://127.0.0.1:8080/a",
            "http://127.0.0.2/",
            "http://2130706433/",
            "http://0.0.0.0/",
            "http://10.0.0.1/",
            "http://172.16.5.4/",
            "http://192.168.1.1/",
            "http://169.254.169.254/latest/meta-data/",
            "http://100.64.0.1/",
            "http://[::1]/",
            "http://[::ffff:127.0.0.1]/",
            "http://[::ffff:169.254.169.254]/",
            "http://[fc00::1]/",
            "http://[fe80::1]/",
        ];
        for raw in blocked {
            let u = Url::parse(raw).unwrap_or_else(|e| panic!("failed to parse {raw}: {e}"));
            assert!(!is_safe_remote_url(&u), "expected blocked: {raw}");
        }

        let allowed = [
            "https://cdn.example.com/hls/index.m3u8",
            "https://s30.hdvbua.pro/media2/1080/index.m3u8",
            "http://93.184.216.34/video.mp4",
        ];
        for raw in allowed {
            let u = Url::parse(raw).unwrap();
            assert!(is_safe_remote_url(&u), "expected allowed: {raw}");
        }
    }
}
