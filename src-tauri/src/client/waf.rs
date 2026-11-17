//! TLS-fingerprint-aware HTTP client built on `wreq`.
//!
//! Some mirrors (notably `uakino.best`) sit behind a WAF that rejects requests
//! based on the TLS/HTTP2 fingerprint rather than on headers or cookies.
//! `reqwest`/rustls-style handshakes are trivially fingerprinted, so requests
//! through [`crate::client::HttpClient`] get a blocked response while a real
//! browser sails through. `wreq` (BoringSSL) can emulate a genuine Chrome
//! handshake (JA3/JA4 + HTTP/2 SETTINGS/pseudo-header order), which is what this
//! module exposes.
//!
//! Cookies are shared with [`PersistentCookieStore`] through a small bridge
//! implementing [`wreq::cookie::CookieStore`]: every `Set-Cookie` is mirrored
//! into the JSON store (so cookies captured by the captcha bridge window are
//! visible here) and reads fall back to the JSON store when the in-memory jar
//! has nothing for the host.
//!
//! DoH IP pinning is applied lazily per host: before every request the client
//! asks the shared [`HttpClient`] whether the host was ISP-spoofed and, if so,
//! rebuilds itself once with `ClientBuilder::resolve(host, ip)`.

use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex, RwLock};
use std::time::Duration;

use url::Url;

use super::{HttpClient, PersistentCookieStore};

/// Chrome profile used for emulation. Verified against `wreq-util 0.2.1`
/// (`Profile::Chrome149` is the newest Chrome variant shipped by the crate).
pub const EMULATION_PROFILE: &str = "chrome_149";

/// Calls that authenticate via the captcha bridge window need the real
/// `Accept-Language` the site expects; emulation defaults to `en-US`.
const ACCEPT_LANGUAGE_VALUE: &str = "uk-UA,uk;q=0.9,en-US;q=0.8,en;q=0.7";

/// Translates between `wreq`'s in-memory cookie jar and the app's persistent
/// JSON cookie store.
struct BridgeCookieStore {
    persistent: Arc<PersistentCookieStore>,
    jar: wreq::cookie::Jar,
}

impl wreq::cookie::CookieStore for BridgeCookieStore {
    fn set_cookies(
        &self,
        cookie_headers: &mut dyn Iterator<Item = &wreq::header::HeaderValue>,
        uri: &http::Uri,
    ) {
        let collected: Vec<wreq::header::HeaderValue> = cookie_headers.cloned().collect();
        if collected.is_empty() {
            return;
        }

        // Native RFC 6265 handling (domain/path/expiry) first.
        self.jar
            .set_cookies(&mut collected.iter(), uri);

        // Mirror into the persistent store so restarts and the captcha bridge
        // share the same view of the session.
        if let Some(url) = Url::parse(&uri.to_string()).ok() {
            let raw: Vec<&str> = collected
                .iter()
                .filter_map(|h| h.to_str().ok())
                .collect();
            self.persistent.store_set_cookie_headers(&url, raw);
        }
    }

    fn cookies(
        &self,
        uri: &http::Uri,
        version: http::Version,
    ) -> wreq::cookie::Cookies {
        // The in-memory jar is authoritative for expiry/path, the persistent
        // store additionally carries cookies solved by the captcha webview.
        // Merge both, with the jar winning on name collisions.
        let jar_cookies = self.jar.cookies(uri, version);
        let jar_pairs: Vec<(String, String)> = match &jar_cookies {
            wreq::cookie::Cookies::Compressed(value) => value
                .to_str()
                .ok()
                .map(|s| s.to_string())
                .unwrap_or_default()
                .split("; ")
                .filter_map(split_pair)
                .collect(),
            wreq::cookie::Cookies::Uncompressed(values) => values
                .iter()
                .filter_map(|v| v.to_str().ok())
                .filter_map(split_pair)
                .collect(),
            wreq::cookie::Cookies::Empty => Vec::new(),
            _ => Vec::new(),
        };

        let persisted: Vec<(String, String)> = Url::parse(&uri.to_string())
            .ok()
            .and_then(|url| self.persistent.get_cookie_header_for_url(&url))
            .map(|header| header.split("; ").filter_map(split_pair).collect())
            .unwrap_or_default();

        let mut pairs = jar_pairs;
        for (name, value) in persisted {
            if !pairs.iter().any(|(existing, _)| *existing == name) {
                pairs.push((name, value));
            }
        }

        if pairs.is_empty() {
            return wreq::cookie::Cookies::Empty;
        }

        if matches!(version, http::Version::HTTP_2 | http::Version::HTTP_3) {
            // HTTP/2 may split cookies into separate field lines.
            let values: Vec<wreq::header::HeaderValue> = pairs
                .into_iter()
                .filter_map(|(name, value)| {
                    wreq::header::HeaderValue::from_str(&format!("{}={}", name, value)).ok()
                })
                .collect();
            if values.is_empty() {
                wreq::cookie::Cookies::Empty
            } else {
                wreq::cookie::Cookies::Uncompressed(values)
            }
        } else {
            let header = pairs
                .into_iter()
                .map(|(name, value)| format!("{}={}", name, value))
                .collect::<Vec<_>>()
                .join("; ");
            match wreq::header::HeaderValue::from_str(&header) {
                Ok(value) => wreq::cookie::Cookies::Compressed(value),
                Err(_) => wreq::cookie::Cookies::Empty,
            }
        }
    }
}

fn split_pair(raw: &str) -> Option<(String, String)> {
    let (name, value) = raw.split_once('=')?;
    let name = name.trim();
    if name.is_empty() {
        return None;
    }
    Some((name.to_string(), value.trim().to_string()))
}

pub struct WafClient {
    client: RwLock<wreq::Client>,
    proxy_url: Mutex<Option<String>>,
    cookie_store: Arc<PersistentCookieStore>,
    /// Shared resolver owner: provides ISP-DNS-vs-DoH comparison results.
    http: Arc<HttpClient>,
    /// DoH overrides currently baked into the underlying `wreq::Client`.
    doh_overrides: Mutex<HashMap<String, Option<IpAddr>>>,
}

impl WafClient {
    pub fn new(
        cookie_store: Arc<PersistentCookieStore>,
        proxy_url: Option<&str>,
        http: Arc<HttpClient>,
    ) -> Result<Self, wreq::Error> {
        let proxy_clean = proxy_url
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        let client = Self::build_client(&cookie_store, proxy_clean.as_deref(), &HashMap::new())?;

        Ok(Self {
            client: RwLock::new(client),
            proxy_url: Mutex::new(proxy_clean),
            cookie_store,
            http,
            doh_overrides: Mutex::new(HashMap::new()),
        })
    }

    fn build_client(
        cookie_store: &Arc<PersistentCookieStore>,
        proxy_url: Option<&str>,
        doh_overrides: &HashMap<String, Option<IpAddr>>,
    ) -> Result<wreq::Client, wreq::Error> {
        let emulation = wreq_util::Emulation::builder()
            .profile(wreq_util::Profile::Chrome149)
            .platform(wreq_util::Platform::Linux)
            .http2(true)
            .build();

        // DoH-pinned addresses: bypass ISP DNS spoofing exactly like HttpClient.
        let mut builder = wreq::Client::builder()
            .emulation(emulation)
            .cookie_provider(Arc::new(BridgeCookieStore {
                persistent: cookie_store.clone(),
                jar: wreq::cookie::Jar::default(),
            }))
            .timeout(Duration::from_secs(20))
            .connect_timeout(Duration::from_secs(12))
            .tcp_nodelay(true)
            .pool_max_idle_per_host(16)
            .pool_idle_timeout(Duration::from_secs(90))
            .tcp_keepalive(Duration::from_secs(30))
            .redirect(wreq::redirect::Policy::limited(10));

        for (host, maybe_ip) in doh_overrides {
            if let Some(ip) = maybe_ip {
                builder = builder.resolve(host.clone(), SocketAddr::new(*ip, 443));
            }
        }

        if let Some(proxy) = proxy_url {
            if !proxy.trim().is_empty() {
                if let Ok(p) = wreq::Proxy::all(proxy) {
                    builder = builder.proxy(p);
                }
            }
        }

        builder.build()
    }

    /// Recreates the underlying client (and its cookie jar) after a proxy change.
    pub fn set_proxy(&self, proxy_url: Option<&str>) {
        let clean = proxy_url
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());

        if let Ok(mut g) = self.proxy_url.lock() {
            *g = clean;
        }

        self.rebuild_client();
    }

    /// Rebuilds the `wreq::Client` keeping the current proxy and DoH overrides.
    fn rebuild_client(&self) {
        let proxy = self.proxy_url.lock().ok().and_then(|g| g.clone());
        let overrides = self
            .doh_overrides
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default();

        if let Ok(client) = Self::build_client(&self.cookie_store, proxy.as_deref(), &overrides) {
            if let Ok(mut w) = self.client.write() {
                *w = client;
            }
        }
    }

    /// Asks the shared `HttpClient` whether this host is ISP-spoofed and, if a
    /// new DoH-pinned IP shows up, rebuilds the client once with that override.
    async fn ensure_doh(&self, url: &str) {
        let Ok(parsed) = Url::parse(url) else {
            return;
        };
        let Some(host) = parsed.host_str().map(|h| h.trim().to_lowercase()) else {
            return;
        };
        if host.is_empty() || host.parse::<IpAddr>().is_ok() {
            return;
        }

        self.http.ensure_host_resolved(&host).await;

        let Some(ip) = self.http.doh_ip_for(&host) else {
            return;
        };

        let needs_rebuild = match self.doh_overrides.lock() {
            Ok(mut g) => {
                if g.get(&host).copied().flatten() == Some(ip) {
                    false
                } else {
                    g.insert(host, Some(ip));
                    true
                }
            }
            Err(_) => false,
        };

        if needs_rebuild {
            self.rebuild_client();
        }
    }

    pub fn cookie_store(&self) -> &Arc<PersistentCookieStore> {
        &self.cookie_store
    }

    fn get_client(&self) -> wreq::Client {
        self.client.read().unwrap().clone()
    }

    fn prepare_headers(
        &self,
        referer: Option<&str>,
        is_ajax: bool,
    ) -> Vec<(wreq::header::HeaderName, wreq::header::HeaderValue)> {
        let mut headers = Vec::new();
        if let Ok(value) = wreq::header::HeaderValue::from_str(ACCEPT_LANGUAGE_VALUE) {
            headers.push((wreq::header::ACCEPT_LANGUAGE, value));
        }
        if let Some(ref_str) = referer {
            if let Ok(value) = wreq::header::HeaderValue::from_str(ref_str) {
                headers.push((wreq::header::REFERER, value));
            }
        }
        if is_ajax {
            headers.push((
                wreq::header::HeaderName::from_static("x-requested-with"),
                wreq::header::HeaderValue::from_static("XMLHttpRequest"),
            ));
        }
        headers
    }

    /// GET a page and return the decoded body text.
    pub async fn get_html(
        &self,
        url: &str,
        referer: Option<&str>,
    ) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
        let resp = self.get_response(url, referer, false).await?;
        Ok(resp.text().await?)
    }

    /// GET an AJAX endpoint (with `X-Requested-With: XMLHttpRequest`) and return the body text.
    pub async fn get_ajax(
        &self,
        url: &str,
        referer: Option<&str>,
    ) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
        let resp = self.get_response(url, referer, true).await?;
        Ok(resp.text().await?)
    }

    /// GET a page and return `(status_code, body_text)`. Used by mirror health probes.
    pub async fn get_status_text(
        &self,
        url: &str,
        referer: Option<&str>,
    ) -> Result<(u16, String), Box<dyn std::error::Error + Send + Sync>> {
        let resp = self.get_response(url, referer, false).await?;
        let status = resp.status().as_u16();
        let text = resp.text().await?;
        Ok((status, text))
    }

    async fn get_response(
        &self,
        url: &str,
        referer: Option<&str>,
        is_ajax: bool,
    ) -> Result<wreq::Response, Box<dyn std::error::Error + Send + Sync>> {
        self.ensure_doh(url).await;
        let client = self.get_client();
        let mut req = client.get(url);
        for (name, value) in self.prepare_headers(referer, is_ajax) {
            req = req.header(name, value);
        }
        Ok(req.send().await?)
    }

    /// POST an AJAX request (X-Requested-With) and return the decoded body text.
    pub async fn post_ajax(
        &self,
        url: &str,
        params: &[(&str, &str)],
        referer: Option<&str>,
    ) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
        let form: HashMap<&str, &str> = params.iter().copied().collect();
        self.post_form_map(url, &form, referer, true).await
    }

    /// POST an `application/x-www-form-urlencoded` body and return the body text.
    pub async fn post_form(
        &self,
        url: &str,
        form: &HashMap<String, String>,
        referer: Option<&str>,
    ) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
        let fields: HashMap<&str, &str> = form
            .iter()
            .map(|(k, v)| (k.as_str(), v.as_str()))
            .collect();
        self.post_form_map(url, &fields, referer, false).await
    }

    async fn post_form_map(
        &self,
        url: &str,
        form: &HashMap<&str, &str>,
        referer: Option<&str>,
        is_ajax: bool,
    ) -> Result<String, Box<dyn std::error::Error + Send + Sync>> {
        self.ensure_doh(url).await;
        // `wreq`'s `form` feature is not enabled, so encode the body manually.
        let body = form
            .iter()
            .map(|(k, v)| format!("{}={}", urlencoding::encode(k), urlencoding::encode(v)))
            .collect::<Vec<_>>()
            .join("&");

        let client = self.get_client();
        let mut req = client.post(url).header(
            wreq::header::CONTENT_TYPE,
            wreq::header::HeaderValue::from_static("application/x-www-form-urlencoded"),
        );
        for (name, value) in self.prepare_headers(referer, is_ajax) {
            req = req.header(name, value);
        }
        let resp = req.body(body).send().await?;
        Ok(resp.text().await?)
    }
}
