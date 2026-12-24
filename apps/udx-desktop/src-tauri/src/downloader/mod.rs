use std::collections::HashMap;
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};
use tokio::fs::OpenOptions;
use tokio::io::{AsyncWriteExt, BufWriter};
use tokio::sync::watch;

use url::Url;

use crate::storage::{DownloadItem, Storage};

#[derive(Debug, Clone, PartialEq, Eq)]
struct HlsVariant {
    width: u32,
    height: u32,
    bandwidth: u64,
    url: String,
}

fn resolve_hls_url(base_url: &Url, raw_ref: &str) -> String {
    let t = raw_ref.trim();
    if t.starts_with("http://") || t.starts_with("https://") {
        return t.to_string();
    }
    let safe_rel = if !t.starts_with('/')
        && !t.starts_with("./")
        && !t.starts_with("../")
        && t.contains(':')
    {
        format!("./{}", t)
    } else {
        t.to_string()
    };
    base_url
        .join(&safe_rel)
        .map(|u| u.to_string())
        .unwrap_or_else(|_| t.to_string())
}

fn parse_hls_master_variants(manifest: &str, base_url: &Url) -> Vec<HlsVariant> {
    let mut variants = Vec::new();
    let mut pending: Option<(u32, u32, u64)> = None;

    for raw_line in manifest.lines() {
        let line = raw_line.trim();
        if line.is_empty() {
            continue;
        }
        if line.starts_with("#EXT-X-STREAM-INF:") {
            let mut width = 0u32;
            let mut height = 0u32;
            let mut bandwidth = 0u64;
            for part in line.trim_start_matches("#EXT-X-STREAM-INF:").split(',') {
                let p = part.trim();
                if let Some(res) = p.strip_prefix("RESOLUTION=") {
                    if let Some((w, h)) = res.split_once('x') {
                        width = w.trim().parse().unwrap_or(0);
                        height = h.trim().parse().unwrap_or(0);
                    }
                } else if let Some(bw) = p.strip_prefix("BANDWIDTH=") {
                    bandwidth = bw.trim().parse().unwrap_or(0);
                }
            }
            pending = Some((width, height, bandwidth));
            continue;
        }
        if line.starts_with('#') {
            continue;
        }
        if let Some((width, height, bandwidth)) = pending.take() {
            variants.push(HlsVariant {
                width,
                height,
                bandwidth,
                url: resolve_hls_url(base_url, line),
            });
        }
    }

    variants
}

fn variant_resolution_bucket(width: u32, height: u32) -> u32 {
    if width >= 3800 || height >= 2000 {
        2160
    } else if width >= 2500 || height >= 1400 {
        1440
    } else if width >= 1800 || height >= 1000 {
        1080
    } else if width >= 1200 || height >= 700 {
        720
    } else if width >= 800 || height >= 460 {
        480
    } else if width >= 600 || height >= 340 {
        360
    } else {
        height
    }
}

fn select_hls_variant<'a>(
    variants: &'a [HlsVariant],
    preferred_quality: &str,
) -> Option<&'a HlsVariant> {
    if variants.is_empty() {
        return None;
    }
    let digits: String = preferred_quality
        .chars()
        .filter(|c| c.is_ascii_digit())
        .collect();
    if let Ok(target) = digits.parse::<u32>() {
        if let Some(best_match) = variants
            .iter()
            .filter(|v| variant_resolution_bucket(v.width, v.height) == target)
            .max_by_key(|v| v.bandwidth)
        {
            return Some(best_match);
        }
    }
    variants
        .iter()
        .max_by_key(|v| (variant_resolution_bucket(v.width, v.height), v.bandwidth))
}

fn parse_hls_media_segments(manifest: &str, base_url: &Url) -> Vec<String> {
    manifest
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty() && !l.starts_with('#'))
        .map(|l| resolve_hls_url(base_url, l))
        .collect()
}

pub const MAX_CONCURRENT_DOWNLOADS: usize = 3;

pub fn get_downloads_dir() -> PathBuf {
    if let Some(dir) = dirs::data_local_dir() {
        let target = dir.join("udx").join("downloads");
        let _ = std::fs::create_dir_all(&target);
        target
    } else {
        let target = PathBuf::from("downloads");
        let _ = std::fs::create_dir_all(&target);
        target
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActiveDownloadProgress {
    pub id: String,
    pub downloaded_bytes: u64,
    pub total_bytes: u64,
    pub speed_bytes_sec: u64,
    pub status: String,
}

pub struct DownloadManager {
    storage: Arc<Storage>,
    active_tokens: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
    active_progress: Arc<Mutex<HashMap<String, ActiveDownloadProgress>>>,
    client: reqwest::Client,
}

impl DownloadManager {
    pub fn new(storage: Arc<Storage>) -> Self {
        let client = reqwest::Client::builder()
            .connect_timeout(Duration::from_secs(15))
            .read_timeout(Duration::from_secs(30))
            .user_agent("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36")
            .build()
            .unwrap_or_default();

        // On startup: reset any stuck "downloading" tasks from previous session to "queued"
        let _ = storage.reset_interrupted_downloads();

        Self {
            storage,
            active_tokens: Arc::new(Mutex::new(HashMap::new())),
            active_progress: Arc::new(Mutex::new(HashMap::new())),
            client,
        }
    }

    pub fn get_all_active_progress(&self) -> HashMap<String, ActiveDownloadProgress> {
        self.active_progress
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner())
            .clone()
    }

    pub async fn start_download(
        &self,
        item: DownloadItem,
        app: AppHandle,
    ) -> Result<DownloadItem, String> {
        let id = item.id.clone();
        let mut initial_item = item.clone();

        let active_count = {
            let guard = self
                .active_tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.len()
        };

        // If concurrency limit reached, mark as queued and let the worker queue pick it up
        if active_count >= MAX_CONCURRENT_DOWNLOADS {
            initial_item.status = "queued".to_string();
            initial_item.error_message = None;

            self.storage
                .add_or_update_download(&initial_item)
                .map_err(|e| format!("DB error: {e}"))?;

            {
                let mut p_guard = self
                    .active_progress
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                p_guard.insert(
                    id.clone(),
                    ActiveDownloadProgress {
                        id: id.clone(),
                        downloaded_bytes: initial_item.downloaded_bytes,
                        total_bytes: initial_item.total_bytes,
                        speed_bytes_sec: 0,
                        status: "queued".to_string(),
                    },
                );
            }

            let _ = app.emit(
                "download://progress",
                serde_json::json!({
                    "id": &id,
                    "downloaded_bytes": initial_item.downloaded_bytes,
                    "total_bytes": initial_item.total_bytes,
                    "speed_bytes_sec": 0,
                    "status": "queued",
                }),
            );

            return Ok(initial_item);
        }

        // Slot is available: start downloading!
        initial_item.status = "downloading".to_string();
        initial_item.error_message = None;

        self.storage
            .add_or_update_download(&initial_item)
            .map_err(|e| format!("DB error: {e}"))?;

        // Set up cancellation / pause watch channel
        let (tx, rx) = watch::channel(false);
        {
            let mut guard = self
                .active_tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.insert(id.clone(), tx);
        }

        // Register initial active progress
        {
            let mut p_guard = self
                .active_progress
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            p_guard.insert(
                id.clone(),
                ActiveDownloadProgress {
                    id: id.clone(),
                    downloaded_bytes: initial_item.downloaded_bytes,
                    total_bytes: initial_item.total_bytes,
                    speed_bytes_sec: 0,
                    status: "downloading".to_string(),
                },
            );
        }

        let _ = app.emit(
            "download://progress",
            serde_json::json!({
                "id": &id,
                "downloaded_bytes": initial_item.downloaded_bytes,
                "total_bytes": initial_item.total_bytes,
                "speed_bytes_sec": 0,
                "status": "downloading",
            }),
        );

        // Spawn background download worker task
        let storage = self.storage.clone();
        let tokens = self.active_tokens.clone();
        let progress = self.active_progress.clone();
        let client = self.client.clone();

        tokio::spawn(async move {
            Self::run_download_task(initial_item, client, storage, tokens, progress, rx, app).await;
        });

        Ok(item)
    }

    pub fn pause_download(&self, id: &str, app: AppHandle) -> Result<(), String> {
        let mut guard = self
            .active_tokens
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if let Some(tx) = guard.remove(id) {
            let _ = tx.send(true);
        }

        let progress_snapshot = {
            let mut p_guard = self
                .active_progress
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            p_guard.get_mut(id).map(|p| {
                p.status = "paused".to_string();
                p.speed_bytes_sec = 0;
                (p.downloaded_bytes, p.total_bytes)
            })
        };

        let (downloaded_bytes, total_bytes) =
            Self::resolve_paused_bytes(&self.storage, id, progress_snapshot);

        let _ = self.storage.update_download_progress(
            id,
            downloaded_bytes,
            total_bytes,
            "paused",
            None,
        );

        let _ = app.emit(
            "download://progress",
            serde_json::json!({
                "id": id,
                "downloaded_bytes": downloaded_bytes,
                "total_bytes": total_bytes,
                "speed_bytes_sec": 0,
                "status": "paused",
            }),
        );

        // Check if there are queued downloads waiting for this freed slot
        Self::spawn_check_next(
            self.storage.clone(),
            self.active_tokens.clone(),
            self.active_progress.clone(),
            self.client.clone(),
            app,
        );

        Ok(())
    }

    pub async fn resume_download(&self, id: &str, app: AppHandle) -> Result<(), String> {
        let item = self
            .storage
            .get_download_by_id(id)
            .map_err(|e| e.to_string())?
            .ok_or_else(|| "Download not found".to_string())?;

        self.start_download(item, app).await?;
        Ok(())
    }

    pub async fn cancel_download(&self, id: &str, app: AppHandle) -> Result<(), String> {
        // Stop active task
        {
            let mut guard = self
                .active_tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(tx) = guard.remove(id) {
                let _ = tx.send(true);
            }
        }

        {
            let mut p_guard = self
                .active_progress
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            p_guard.remove(id);
        }

        // Remove .part and .seg files if they exist
        if let Ok(Some(item)) = self.storage.get_download_by_id(id) {
            let temp_path = PathBuf::from(&item.temp_path);
            if temp_path.exists() {
                let _ = tokio::fs::remove_file(&temp_path).await;
            }
            let seg_path = PathBuf::from(format!("{}.seg", item.temp_path));
            if seg_path.exists() {
                let _ = tokio::fs::remove_file(&seg_path).await;
            }
        }

        // Delete from database
        self.storage
            .delete_download(id)
            .map_err(|e| format!("DB delete error: {e}"))?;

        // Slot freed: start next queued
        Self::spawn_check_next(
            self.storage.clone(),
            self.active_tokens.clone(),
            self.active_progress.clone(),
            self.client.clone(),
            app,
        );

        Ok(())
    }

    pub async fn delete_download(&self, id: &str, app: AppHandle) -> Result<(), String> {
        {
            let mut guard = self
                .active_tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(tx) = guard.remove(id) {
                let _ = tx.send(true);
            }
        }

        {
            let mut p_guard = self
                .active_progress
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            p_guard.remove(id);
        }

        if let Ok(Some(item)) = self.storage.get_download_by_id(id) {
            let file_path = PathBuf::from(&item.file_path);
            if file_path.exists() {
                let _ = tokio::fs::remove_file(&file_path).await;
            }
            let temp_path = PathBuf::from(&item.temp_path);
            if temp_path.exists() {
                let _ = tokio::fs::remove_file(&temp_path).await;
            }
            let seg_path = PathBuf::from(format!("{}.seg", item.temp_path));
            if seg_path.exists() {
                let _ = tokio::fs::remove_file(&seg_path).await;
            }
        }

        self.storage
            .delete_download(id)
            .map_err(|e| format!("DB delete error: {e}"))?;

        Self::spawn_check_next(
            self.storage.clone(),
            self.active_tokens.clone(),
            self.active_progress.clone(),
            self.client.clone(),
            app,
        );

        Ok(())
    }

    pub fn pause_all(&self, app: AppHandle) -> Result<(), String> {
        {
            let mut guard = self
                .active_tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            for (_, tx) in guard.drain() {
                let _ = tx.send(true);
            }
        }

        {
            let mut p_guard = self
                .active_progress
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            for p in p_guard.values_mut() {
                p.status = "paused".to_string();
                p.speed_bytes_sec = 0;
            }
        }

        self.storage
            .pause_all_downloads()
            .map_err(|e| format!("DB error: {e}"))?;

        let _ = app.emit("download://reload", ());

        Ok(())
    }

    pub fn resume_all(&self, app: AppHandle) -> Result<(), String> {
        self.storage
            .resume_all_downloads()
            .map_err(|e| format!("DB error: {e}"))?;

        Self::spawn_check_next(
            self.storage.clone(),
            self.active_tokens.clone(),
            self.active_progress.clone(),
            self.client.clone(),
            app.clone(),
        );

        let _ = app.emit("download://reload", ());

        Ok(())
    }

    pub fn clear_completed(&self, app: AppHandle) -> Result<(), String> {
        self.storage
            .clear_completed_downloads()
            .map_err(|e| format!("DB error: {e}"))?;

        let _ = app.emit("download://reload", ());

        Ok(())
    }

    fn spawn_check_next(
        storage: Arc<Storage>,
        tokens: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
        progress: Arc<Mutex<HashMap<String, ActiveDownloadProgress>>>,
        client: reqwest::Client,
        app: AppHandle,
    ) {
        tokio::spawn(async move {
            Self::check_and_start_next(storage, tokens, progress, client, app).await;
        });
    }

    pub async fn check_and_start_next(
        storage: Arc<Storage>,
        tokens: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
        progress: Arc<Mutex<HashMap<String, ActiveDownloadProgress>>>,
        client: reqwest::Client,
        app: AppHandle,
    ) {
        loop {
            let active_count = {
                let guard = tokens
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                guard.len()
            };

            if active_count >= MAX_CONCURRENT_DOWNLOADS {
                break;
            }

            // Find next queued download in DB
            let next_item = match storage.get_next_queued_download() {
                Ok(Some(item)) => item,
                _ => break,
            };

            let id = next_item.id.clone();
            let mut initial_item = next_item;
            initial_item.status = "downloading".to_string();
            initial_item.error_message = None;

            let _ = storage.add_or_update_download(&initial_item);

            let (tx, rx) = watch::channel(false);
            {
                let mut guard = tokens
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                guard.insert(id.clone(), tx);
            }

            {
                let mut p_guard = progress
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                p_guard.insert(
                    id.clone(),
                    ActiveDownloadProgress {
                        id: id.clone(),
                        downloaded_bytes: initial_item.downloaded_bytes,
                        total_bytes: initial_item.total_bytes,
                        speed_bytes_sec: 0,
                        status: "downloading".to_string(),
                    },
                );
            }

            let _ = app.emit(
                "download://progress",
                serde_json::json!({
                    "id": &id,
                    "downloaded_bytes": initial_item.downloaded_bytes,
                    "total_bytes": initial_item.total_bytes,
                    "speed_bytes_sec": 0,
                    "status": "downloading",
                }),
            );

            let s = storage.clone();
            let t = tokens.clone();
            let p = progress.clone();
            let c = client.clone();
            let a = app.clone();

            tokio::spawn(async move {
                Self::run_download_task(initial_item, c, s, t, p, rx, a).await;
            });
        }
    }

    fn record_download_state(
        progress: &Arc<Mutex<HashMap<String, ActiveDownloadProgress>>>,
        storage: &Arc<Storage>,
        app: &AppHandle,
        id: &str,
        downloaded: u64,
        total: u64,
        speed: u64,
        status: &str,
        err_msg: Option<&str>,
    ) {
        {
            let mut p_guard = progress
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            if let Some(p) = p_guard.get_mut(id) {
                p.downloaded_bytes = downloaded;
                p.total_bytes = total;
                p.speed_bytes_sec = speed;
                p.status = status.to_string();
            }
        }
        let _ = storage.update_download_progress(id, downloaded, total, status, err_msg);
        let _ = app.emit(
            "download://progress",
            serde_json::json!({
                "id": id,
                "downloaded_bytes": downloaded,
                "total_bytes": total,
                "speed_bytes_sec": speed,
                "status": status,
            }),
        );
    }

    async fn fetch_text_with_referer(
        client: &reqwest::Client,
        url: &str,
        referer: &str,
    ) -> Result<(String, Url), String> {
        let resp = client
            .get(url)
            .header("Referer", referer)
            .send()
            .await
            .map_err(|e| format!("Network error: {e}"))?;
        let status = resp.status();
        if !status.is_success() {
            return Err(format!("HTTP error: {status}"));
        }
        let final_url = resp.url().clone();
        let body = resp
            .text()
            .await
            .map_err(|e| format!("Playlist read error: {e}"))?;
        Ok((body, final_url))
    }

    async fn run_hls_download(
        item: &DownloadItem,
        client: &reqwest::Client,
        storage: &Arc<Storage>,
        progress: &Arc<Mutex<HashMap<String, ActiveDownloadProgress>>>,
        abort_rx: &watch::Receiver<bool>,
        app: &AppHandle,
        temp_path: &PathBuf,
    ) -> Option<u64> {
        let id = &item.id;
        let seg_state_path = PathBuf::from(format!("{}.seg", item.temp_path));
        let Ok(parsed_root) = Url::parse(&item.stream_url) else {
            Self::record_download_state(
                progress,
                storage,
                app,
                id,
                0,
                0,
                0,
                "error",
                Some("Invalid HLS stream URL"),
            );
            return None;
        };
        let referer = parsed_root
            .host_str()
            .map(|h| format!("https://{}/", h))
            .unwrap_or_default();

        let (initial_body, initial_final_url) =
            match Self::fetch_text_with_referer(client, &item.stream_url, &referer).await {
                Ok(res) => res,
                Err(msg) => {
                    Self::record_download_state(
                        progress,
                        storage,
                        app,
                        id,
                        0,
                        0,
                        0,
                        "error",
                        Some(&msg),
                    );
                    return None;
                }
            };

        let (media_body, media_base_url) = if initial_body.contains("#EXT-X-STREAM-INF:") {
            let variants = parse_hls_master_variants(&initial_body, &initial_final_url);
            let Some(chosen) = select_hls_variant(&variants, &item.quality) else {
                Self::record_download_state(
                    progress,
                    storage,
                    app,
                    id,
                    0,
                    0,
                    0,
                    "error",
                    Some("No playable quality variant found in HLS playlist"),
                );
                return None;
            };
            match Self::fetch_text_with_referer(client, &chosen.url, &referer).await {
                Ok(res) => res,
                Err(msg) => {
                    Self::record_download_state(
                        progress,
                        storage,
                        app,
                        id,
                        0,
                        0,
                        0,
                        "error",
                        Some(&msg),
                    );
                    return None;
                }
            }
        } else {
            (initial_body, initial_final_url)
        };

        let segments = parse_hls_media_segments(&media_body, &media_base_url);
        if segments.is_empty() {
            Self::record_download_state(
                progress,
                storage,
                app,
                id,
                0,
                0,
                0,
                "error",
                Some("HLS playlist contains no segments"),
            );
            return None;
        }

        let total_segments = segments.len();
        let saved_idx: usize = tokio::fs::read_to_string(&seg_state_path)
            .await
            .ok()
            .and_then(|s| s.trim().parse().ok())
            .unwrap_or(0);

        let part_exists = tokio::fs::metadata(temp_path).await.is_ok();
        let (start_idx, mut downloaded_bytes, append_mode) =
            if part_exists && saved_idx > 0 && saved_idx <= total_segments {
                let bytes = tokio::fs::metadata(temp_path)
                    .await
                    .map(|m| m.len())
                    .unwrap_or(0);
                (saved_idx, bytes, true)
            } else {
                (0usize, 0u64, false)
            };

        let open_res = if append_mode {
            OpenOptions::new()
                .create(true)
                .append(true)
                .write(true)
                .open(temp_path)
                .await
        } else {
            OpenOptions::new()
                .create(true)
                .truncate(true)
                .write(true)
                .open(temp_path)
                .await
        };

        let mut writer = match open_res {
            Ok(f) => BufWriter::with_capacity(256 * 1024, f),
            Err(e) => {
                let msg = format!("File open error: {e}");
                Self::record_download_state(
                    progress,
                    storage,
                    app,
                    id,
                    downloaded_bytes,
                    item.total_bytes,
                    0,
                    "error",
                    Some(&msg),
                );
                return None;
            }
        };

        let mut est_total_bytes = item.total_bytes.max(downloaded_bytes);
        let mut speed_calc_time = Instant::now();
        let mut bytes_since_calc: u64 = 0;
        let mut last_emit_time = Instant::now();
        let mut last_db_save = Instant::now();

        for (idx, seg_url) in segments.iter().enumerate().skip(start_idx) {
            if *abort_rx.borrow() {
                let _ = writer.flush().await;
                let _ = tokio::fs::write(&seg_state_path, idx.to_string()).await;
                Self::record_download_state(
                    progress,
                    storage,
                    app,
                    id,
                    downloaded_bytes,
                    est_total_bytes,
                    0,
                    "paused",
                    None,
                );
                return None;
            }

            let mut seg_bytes_opt = None;
            let mut last_err = String::new();
            for attempt in 0..3 {
                if *abort_rx.borrow() {
                    break;
                }
                match client.get(seg_url).header("Referer", &referer).send().await {
                    Ok(resp) if resp.status().is_success() => match resp.bytes().await {
                        Ok(b) => {
                            seg_bytes_opt = Some(b);
                            break;
                        }
                        Err(e) => last_err = format!("Segment read error: {e}"),
                    },
                    Ok(resp) => last_err = format!("HTTP error on segment: {}", resp.status()),
                    Err(e) => last_err = format!("Connection error on segment: {e}"),
                }
                if attempt < 2 {
                    tokio::time::sleep(Duration::from_millis((attempt as u64 + 1) * 800)).await;
                }
            }

            if *abort_rx.borrow() {
                let _ = writer.flush().await;
                let _ = tokio::fs::write(&seg_state_path, idx.to_string()).await;
                Self::record_download_state(
                    progress,
                    storage,
                    app,
                    id,
                    downloaded_bytes,
                    est_total_bytes,
                    0,
                    "paused",
                    None,
                );
                return None;
            }

            let Some(seg_bytes) = seg_bytes_opt else {
                let _ = writer.flush().await;
                let _ = tokio::fs::write(&seg_state_path, idx.to_string()).await;
                Self::record_download_state(
                    progress,
                    storage,
                    app,
                    id,
                    downloaded_bytes,
                    est_total_bytes,
                    0,
                    "error",
                    Some(&last_err),
                );
                return None;
            };

            if let Err(e) = writer.write_all(&seg_bytes).await {
                let msg = format!("Download write error: {e}");
                Self::record_download_state(
                    progress,
                    storage,
                    app,
                    id,
                    downloaded_bytes,
                    est_total_bytes,
                    0,
                    "error",
                    Some(&msg),
                );
                return None;
            }

            let len = seg_bytes.len() as u64;
            downloaded_bytes += len;
            bytes_since_calc += len;

            let completed_segments = (idx + 1) as f64;
            est_total_bytes = if idx + 1 >= total_segments {
                downloaded_bytes
            } else {
                ((downloaded_bytes as f64 / completed_segments) * total_segments as f64).round()
                    as u64
            }
            .max(downloaded_bytes);

            if last_emit_time.elapsed() >= Duration::from_millis(350) || idx + 1 == total_segments {
                let elapsed = speed_calc_time.elapsed().as_secs_f64().max(0.05);
                let current_speed = (bytes_since_calc as f64 / elapsed) as u64;
                speed_calc_time = Instant::now();
                bytes_since_calc = 0;
                last_emit_time = Instant::now();

                let _ = tokio::fs::write(&seg_state_path, (idx + 1).to_string()).await;
                {
                    let mut p_guard = progress
                        .lock()
                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                    if let Some(p) = p_guard.get_mut(id) {
                        p.downloaded_bytes = downloaded_bytes;
                        p.total_bytes = est_total_bytes;
                        p.speed_bytes_sec = current_speed;
                        p.status = "downloading".to_string();
                    }
                }
                let _ = app.emit(
                    "download://progress",
                    serde_json::json!({
                        "id": id,
                        "downloaded_bytes": downloaded_bytes,
                        "total_bytes": est_total_bytes,
                        "speed_bytes_sec": current_speed,
                        "status": "downloading",
                    }),
                );
            }

            if last_db_save.elapsed() >= Duration::from_secs(2) {
                last_db_save = Instant::now();
                let _ = tokio::fs::write(&seg_state_path, (idx + 1).to_string()).await;
                let _ = storage.update_download_progress(
                    id,
                    downloaded_bytes,
                    est_total_bytes,
                    "downloading",
                    None,
                );
            }
        }

        if let Err(e) = writer.flush().await {
            let msg = format!("Download flush error: {e}");
            Self::record_download_state(
                progress,
                storage,
                app,
                id,
                downloaded_bytes,
                downloaded_bytes,
                0,
                "error",
                Some(&msg),
            );
            return None;
        }
        drop(writer);
        Some(downloaded_bytes)
    }

    async fn run_download_task(
        item: DownloadItem,
        client: reqwest::Client,
        storage: Arc<Storage>,
        tokens: Arc<Mutex<HashMap<String, watch::Sender<bool>>>>,
        progress: Arc<Mutex<HashMap<String, ActiveDownloadProgress>>>,
        abort_rx: watch::Receiver<bool>,
        app: AppHandle,
    ) {
        let id = item.id.clone();
        let temp_path = PathBuf::from(&item.temp_path);
        let final_path = PathBuf::from(&item.file_path);
        let seg_state_path = PathBuf::from(format!("{}.seg", item.temp_path));
        let is_hls = item.stream_url.to_ascii_lowercase().contains(".m3u8");

        if let Some(parent) = temp_path.parent() {
            let _ = tokio::fs::create_dir_all(parent).await;
        }

        let mut existing_bytes = tokio::fs::metadata(&temp_path)
            .await
            .map(|m| m.len())
            .unwrap_or(0);

        let success = if is_hls {
            match Self::run_hls_download(
                &item, &client, &storage, &progress, &abort_rx, &app, &temp_path,
            )
            .await
            {
                Some(bytes) => {
                    existing_bytes = bytes;
                    true
                }
                None => false,
            }
        } else {
            let mut retry_count = 0;
            const MAX_RETRIES: u32 = 3;

            loop {
                if *abort_rx.borrow() {
                    {
                        let mut p_guard = progress
                            .lock()
                            .unwrap_or_else(|poisoned| poisoned.into_inner());
                        if let Some(p) = p_guard.get_mut(&id) {
                            p.status = "paused".to_string();
                            p.speed_bytes_sec = 0;
                            p.downloaded_bytes = existing_bytes;
                        }
                    }
                    let _ = storage.update_download_progress(
                        &id,
                        existing_bytes,
                        item.total_bytes,
                        "paused",
                        None,
                    );
                    let _ = app.emit(
                        "download://progress",
                        serde_json::json!({
                            "id": &id,
                            "downloaded_bytes": existing_bytes,
                            "total_bytes": item.total_bytes,
                            "speed_bytes_sec": 0,
                            "status": "paused",
                        }),
                    );
                    break false;
                }

                let mut req = client.get(&item.stream_url);
                if existing_bytes > 0 {
                    req = req.header("Range", format!("bytes={}-", existing_bytes));
                }

                match req.send().await {
                    Ok(resp) => {
                        let status = resp.status();
                        if !status.is_success() && status != reqwest::StatusCode::PARTIAL_CONTENT {
                            if retry_count < MAX_RETRIES {
                                retry_count += 1;
                                tokio::time::sleep(Duration::from_secs(retry_count as u64 * 2))
                                    .await;
                                continue;
                            }
                            let msg = format!("HTTP error: {}", status);
                            {
                                let mut p_guard = progress
                                    .lock()
                                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                                if let Some(p) = p_guard.get_mut(&id) {
                                    p.status = "error".to_string();
                                    p.speed_bytes_sec = 0;
                                }
                            }
                            let _ = storage.update_download_progress(
                                &id,
                                existing_bytes,
                                item.total_bytes,
                                "error",
                                Some(&msg),
                            );
                            let _ = app.emit(
                                "download://progress",
                                serde_json::json!({
                                    "id": &id,
                                    "downloaded_bytes": existing_bytes,
                                    "total_bytes": item.total_bytes,
                                    "speed_bytes_sec": 0,
                                    "status": "error",
                                }),
                            );
                            break false;
                        }

                        // Content length resolution
                        let content_len = resp.content_length().unwrap_or(0);
                        let total_bytes = if status == reqwest::StatusCode::PARTIAL_CONTENT {
                            existing_bytes + content_len
                        } else {
                            // Server doesn't support Range, starts from 0
                            existing_bytes = 0;
                            content_len
                        };

                        {
                            let mut p_guard = progress
                                .lock()
                                .unwrap_or_else(|poisoned| poisoned.into_inner());
                            if let Some(p) = p_guard.get_mut(&id) {
                                p.total_bytes = total_bytes;
                                p.downloaded_bytes = existing_bytes;
                                p.status = "downloading".to_string();
                            }
                        }

                        let _ = app.emit(
                            "download://progress",
                            serde_json::json!({
                                "id": &id,
                                "downloaded_bytes": existing_bytes,
                                "total_bytes": total_bytes,
                                "speed_bytes_sec": 0,
                                "status": "downloading",
                            }),
                        );

                        let open_res = OpenOptions::new()
                            .create(true)
                            .append(true)
                            .write(true)
                            .open(&temp_path)
                            .await;

                        let mut writer = match open_res {
                            Ok(f) => BufWriter::with_capacity(256 * 1024, f),
                            Err(e) => {
                                let msg = format!("File open error: {e}");
                                {
                                    let mut p_guard = progress
                                        .lock()
                                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                                    if let Some(p) = p_guard.get_mut(&id) {
                                        p.status = "error".to_string();
                                        p.speed_bytes_sec = 0;
                                    }
                                }
                                let _ = storage.update_download_progress(
                                    &id,
                                    existing_bytes,
                                    total_bytes,
                                    "error",
                                    Some(&msg),
                                );
                                break false;
                            }
                        };

                        let mut resp = resp;
                        let mut speed_calc_time = Instant::now();
                        let mut bytes_since_calc: u64 = 0;
                        let mut current_speed: u64;
                        let mut last_db_save = Instant::now();

                        let mut stream_err = false;
                        let mut was_paused = false;

                        loop {
                            // Check if paused or cancelled by user
                            if *abort_rx.borrow() {
                                let _ = writer.flush().await;
                                {
                                    let mut p_guard = progress
                                        .lock()
                                        .unwrap_or_else(|poisoned| poisoned.into_inner());
                                    if let Some(p) = p_guard.get_mut(&id) {
                                        p.status = "paused".to_string();
                                        p.speed_bytes_sec = 0;
                                        p.downloaded_bytes = existing_bytes;
                                    }
                                }
                                let _ = storage.update_download_progress(
                                    &id,
                                    existing_bytes,
                                    total_bytes,
                                    "paused",
                                    None,
                                );
                                let _ = app.emit(
                                    "download://progress",
                                    serde_json::json!({
                                        "id": &id,
                                        "downloaded_bytes": existing_bytes,
                                        "total_bytes": total_bytes,
                                        "speed_bytes_sec": 0,
                                        "status": "paused",
                                    }),
                                );
                                was_paused = true;
                                break;
                            }

                            match resp.chunk().await {
                                Ok(Some(chunk)) => {
                                    if let Err(e) = writer.write_all(&chunk).await {
                                        eprintln!("Download write error: {e}");
                                        stream_err = true;
                                        break;
                                    }

                                    let len = chunk.len() as u64;
                                    existing_bytes += len;
                                    bytes_since_calc += len;

                                    // Update speed measurement every 400ms
                                    let elapsed = speed_calc_time.elapsed();
                                    if elapsed >= Duration::from_millis(400) {
                                        current_speed = (bytes_since_calc as f64
                                            / elapsed.as_secs_f64())
                                            as u64;
                                        speed_calc_time = Instant::now();
                                        bytes_since_calc = 0;

                                        {
                                            let mut p_guard = progress
                                                .lock()
                                                .unwrap_or_else(|poisoned| poisoned.into_inner());
                                            if let Some(p) = p_guard.get_mut(&id) {
                                                p.downloaded_bytes = existing_bytes;
                                                p.total_bytes = total_bytes;
                                                p.speed_bytes_sec = current_speed;
                                                p.status = "downloading".to_string();
                                            }
                                        }

                                        let _ = app.emit(
                                            "download://progress",
                                            serde_json::json!({
                                                "id": &id,
                                                "downloaded_bytes": existing_bytes,
                                                "total_bytes": total_bytes,
                                                "speed_bytes_sec": current_speed,
                                                "status": "downloading",
                                            }),
                                        );
                                    }

                                    // Persist progress to SQLite every 2 seconds
                                    if last_db_save.elapsed() >= Duration::from_secs(2) {
                                        last_db_save = Instant::now();
                                        let _ = storage.update_download_progress(
                                            &id,
                                            existing_bytes,
                                            total_bytes,
                                            "downloading",
                                            None,
                                        );
                                    }
                                }
                                Ok(None) => {
                                    // End of stream
                                    break;
                                }
                                Err(e) => {
                                    eprintln!("Download stream chunk error: {e}");
                                    stream_err = true;
                                    break;
                                }
                            }
                        }

                        if let Err(e) = writer.flush().await {
                            eprintln!("Download flush error: {e}");
                            if !was_paused {
                                stream_err = true;
                            }
                        }

                        if was_paused {
                            break false;
                        }

                        if stream_err {
                            if retry_count < MAX_RETRIES {
                                retry_count += 1;
                                tokio::time::sleep(Duration::from_secs(retry_count as u64 * 2))
                                    .await;
                                continue;
                            }
                            {
                                let mut p_guard = progress
                                    .lock()
                                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                                if let Some(p) = p_guard.get_mut(&id) {
                                    p.status = "error".to_string();
                                    p.speed_bytes_sec = 0;
                                }
                            }
                            let _ = storage.update_download_progress(
                                &id,
                                existing_bytes,
                                total_bytes,
                                "error",
                                Some("Network dropout"),
                            );
                            break false;
                        }

                        // Completed successfully
                        break true;
                    }
                    Err(e) => {
                        if retry_count < MAX_RETRIES {
                            retry_count += 1;
                            tokio::time::sleep(Duration::from_secs(retry_count as u64 * 2)).await;
                            continue;
                        }
                        let msg = format!("Connection error: {e}");
                        {
                            let mut p_guard = progress
                                .lock()
                                .unwrap_or_else(|poisoned| poisoned.into_inner());
                            if let Some(p) = p_guard.get_mut(&id) {
                                p.status = "error".to_string();
                                p.speed_bytes_sec = 0;
                            }
                        }
                        let _ = storage.update_download_progress(
                            &id,
                            existing_bytes,
                            item.total_bytes,
                            "error",
                            Some(&msg),
                        );
                        break false;
                    }
                }
            }
        };

        // Always remove token on task exit
        {
            let mut guard = tokens
                .lock()
                .unwrap_or_else(|poisoned| poisoned.into_inner());
            guard.remove(&id);
        }

        if success {
            {
                let mut p_guard = progress
                    .lock()
                    .unwrap_or_else(|poisoned| poisoned.into_inner());
                p_guard.remove(&id);
            }

            let mut moved_ok = false;
            if is_hls {
                // Remux concatenated MPEG-TS segments into faststart MP4 if ffmpeg is available
                let temp_str = temp_path.to_string_lossy().to_string();
                let final_str = final_path.to_string_lossy().to_string();
                let ffmpeg_res = tokio::process::Command::new("ffmpeg")
                    .args([
                        "-y",
                        "-loglevel",
                        "error",
                        "-i",
                        &temp_str,
                        "-c",
                        "copy",
                        "-movflags",
                        "+faststart",
                        &final_str,
                    ])
                    .status()
                    .await;
                if matches!(ffmpeg_res, Ok(st) if st.success())
                    && tokio::fs::metadata(&final_path)
                        .await
                        .map(|m| m.len() > 0)
                        .unwrap_or(false)
                {
                    let _ = tokio::fs::remove_file(&temp_path).await;
                    moved_ok = true;
                }
            }

            if !moved_ok {
                if let Err(e) = tokio::fs::rename(&temp_path, &final_path).await {
                    eprintln!("Failed to finalize download file: {e}");
                    let _ = storage.update_download_progress(
                        &id,
                        existing_bytes,
                        existing_bytes,
                        "error",
                        Some("Failed to rename completed file"),
                    );
                } else {
                    moved_ok = true;
                }
            }

            if moved_ok {
                let _ = tokio::fs::remove_file(&seg_state_path).await;
                let final_size = tokio::fs::metadata(&final_path)
                    .await
                    .map(|m| m.len())
                    .unwrap_or(existing_bytes);
                let _ = storage.update_download_progress(
                    &id,
                    final_size,
                    final_size,
                    "completed",
                    None,
                );

                let _ = app.emit(
                    "download://complete",
                    serde_json::json!({
                        "id": &id,
                        "file_path": final_path.to_string_lossy().to_string(),
                    }),
                );

                let _ = app.emit(
                    "download://progress",
                    serde_json::json!({
                        "id": &id,
                        "downloaded_bytes": final_size,
                        "total_bytes": final_size,
                        "speed_bytes_sec": 0,
                        "status": "completed",
                    }),
                );

                // Desktop Notification on complete
                #[cfg(target_os = "linux")]
                {
                    let title = &item.title;
                    let ep_str = match (item.season, item.episode) {
                        (Some(s), Some(e)) => format!(" S{:02}E{:02}", s, e),
                        _ => String::new(),
                    };
                    let body = format!(
                        "🎬 {}{} успішно завантажено в офлайн-бібліотеку!",
                        title, ep_str
                    );
                    let _ = std::process::Command::new("notify-send")
                        .arg("-a")
                        .arg("UDX Cinema")
                        .arg("UDX — Завантаження завершено")
                        .arg(&body)
                        .spawn();
                }
            }
        }

        // Trigger next queued download!
        Self::spawn_check_next(storage, tokens, progress, client, app);
    }

    fn resolve_paused_bytes(
        storage: &Storage,
        id: &str,
        active_snapshot: Option<(u64, u64)>,
    ) -> (u64, u64) {
        if let Some((dl, total)) = active_snapshot {
            return (dl, total);
        }
        storage
            .get_download_by_id(id)
            .ok()
            .flatten()
            .map(|item| (item.downloaded_bytes, item.total_bytes))
            .unwrap_or((0, 0))
    }
}

#[cfg(test)]
mod tests {
    use super::{
        parse_hls_master_variants, parse_hls_media_segments, select_hls_variant, DownloadItem,
        DownloadManager, Storage,
    };
    use url::Url;

    #[test]
    fn test_resolve_paused_bytes_prefers_active_and_falls_back_to_storage() {
        let storage = Storage::in_memory().expect("in memory db");
        let item = DownloadItem {
            id: "dl-1".to_string(),
            media_id: "m1".to_string(),
            media_url: "https://example.com/1".to_string(),
            title: "Test".to_string(),
            orig_title: None,
            poster_url: String::new(),
            media_type: "movie".to_string(),
            genres: String::new(),
            translator_id: String::new(),
            translator_name: String::new(),
            season: None,
            episode: None,
            quality: "1080p".to_string(),
            stream_url: "https://example.com/v.mp4".to_string(),
            file_path: "/tmp/test.mp4".to_string(),
            temp_path: "/tmp/test.mp4.part".to_string(),
            total_bytes: 10_000_000,
            downloaded_bytes: 5_000_000,
            status: "downloading".to_string(),
            error_message: None,
            created_at: 1,
            completed_at: None,
            speed_bytes_sec: None,
        };
        storage
            .add_or_update_download(&item)
            .expect("insert download");

        assert_eq!(
            DownloadManager::resolve_paused_bytes(&storage, "dl-1", Some((6_000_000, 10_000_000))),
            (6_000_000, 10_000_000)
        );
        assert_eq!(
            DownloadManager::resolve_paused_bytes(&storage, "dl-1", None),
            (5_000_000, 10_000_000)
        );
        assert_eq!(
            DownloadManager::resolve_paused_bytes(&storage, "missing", None),
            (0, 0)
        );
    }

    #[test]
    fn test_parse_hls_master_variants_and_select() {
        let base = Url::parse("https://s30.hdvbua.pro/media2/hls/index.m3u8").unwrap();
        let master = "\
#EXTM3U
#EXT-X-STREAM-INF:RESOLUTION=1920x796,BANDWIDTH=2128000
https://s30.hdvbua.pro/media2/1080/index.m3u8
#EXT-X-STREAM-INF:RESOLUTION=1280x530,BANDWIDTH=1096000
https://s30.hdvbua.pro/media2/720/index.m3u8
#EXT-X-STREAM-INF:RESOLUTION=854x354,BANDWIDTH=714000
480/index.m3u8
";
        let variants = parse_hls_master_variants(master, &base);
        assert_eq!(variants.len(), 3);
        assert_eq!(
            variants[2].url,
            "https://s30.hdvbua.pro/media2/hls/480/index.m3u8"
        );

        // Widescreen 1920x796 matches "1080p"
        let picked_1080 = select_hls_variant(&variants, "1080p").unwrap();
        assert_eq!(picked_1080.width, 1920);
        assert_eq!(
            picked_1080.url,
            "https://s30.hdvbua.pro/media2/1080/index.m3u8"
        );

        // "720p" picks 1280x530
        let picked_720 = select_hls_variant(&variants, "720p").unwrap();
        assert_eq!(picked_720.width, 1280);

        // "Auto" falls back to highest resolution/bandwidth
        let picked_auto = select_hls_variant(&variants, "Auto").unwrap();
        assert_eq!(picked_auto.width, 1920);
    }

    #[test]
    fn test_parse_hls_media_segments() {
        let base = Url::parse("https://s30.hdvbua.pro/media2/1080/index.m3u8").unwrap();
        let playlist = "\
#EXTM3U
#EXT-X-VERSION:3
#EXTINF:5.17,
segment1.ts
#EXTINF:4.96,
/media2/1080/segment2.ts
#EXT-X-ENDLIST
";
        let segs = parse_hls_media_segments(playlist, &base);
        assert_eq!(
            segs,
            vec![
                "https://s30.hdvbua.pro/media2/1080/segment1.ts",
                "https://s30.hdvbua.pro/media2/1080/segment2.ts",
            ]
        );
    }
}
