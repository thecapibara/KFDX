use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{
    AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl,
    WebviewWindowBuilder,
};

use crate::client::HttpClient;
use crate::downloader::{get_downloads_dir as resolve_downloads_dir, DownloadManager};
use crate::mirror::{MirrorManager, MirrorStatus, SmartRotationResult, PRESET_MIRRORS};
use crate::parser::{
    EpisodeTab, MediaCard, MediaDetails, RezkaParser, SearchItem, SeasonTab, StreamData,
};
use crate::storage::{
    AppSettings, Bookmark, DownloadItem, EpisodeProgress, Storage, WatchProgress,
};

pub struct AppState {
    pub storage: Arc<Storage>,
    pub client: Arc<HttpClient>,
    pub mpris: Arc<crate::mpris::MprisState>,
    pub downloader: Arc<DownloadManager>,
    pub tmdb: Arc<crate::tmdb::TmdbService>,
    pub discord: Arc<crate::discord_rpc::DiscordRpcState>,
    pub remote: Arc<crate::remote::RemoteControlState>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpisodesData {
    pub seasons: Vec<SeasonTab>,
    pub episodes: Vec<EpisodeTab>,
    pub stream_data: Option<StreamData>,
}

// ==================== Storage Commands ====================

#[tauri::command]
pub async fn get_settings(state: State<'_, AppState>) -> Result<AppSettings, String> {
    state.storage.get_settings().map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn update_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<(), String> {
    state.client.set_proxy(Some(&settings.proxy_url));
    if !settings.discord_rpc {
        state.discord.disconnect();
    }
    state
        .storage
        .update_settings(&settings)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_watch_progress(
    state: State<'_, AppState>,
    progress: WatchProgress,
) -> Result<(), String> {
    state
        .storage
        .save_watch_progress(&progress)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_watch_progress(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Option<WatchProgress>, String> {
    state
        .storage
        .get_watch_progress(&media_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_continue_watching(
    state: State<'_, AppState>,
    limit: Option<usize>,
) -> Result<Vec<WatchProgress>, String> {
    state
        .storage
        .get_continue_watching(limit.unwrap_or(20))
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_watch_progress(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<bool, String> {
    state
        .storage
        .delete_watch_progress(&media_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_episode_progress(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Vec<EpisodeProgress>, String> {
    state
        .storage
        .get_episode_progress(&media_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_bookmark(
    state: State<'_, AppState>,
    bookmark: Bookmark,
) -> Result<bool, String> {
    state
        .storage
        .toggle_bookmark(&bookmark)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_bookmarks(
    state: State<'_, AppState>,
    category: Option<String>,
) -> Result<Vec<Bookmark>, String> {
    state
        .storage
        .get_bookmarks(category.as_deref())
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn is_bookmarked(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Option<String>, String> {
    state
        .storage
        .is_bookmarked(&media_id)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn check_pending_bookmark_releases(
    state: State<'_, AppState>,
) -> Result<Vec<Bookmark>, String> {
    let pending = state
        .storage
        .get_pending_release_bookmarks()
        .map_err(|e| e.to_string())?;
    if pending.is_empty() {
        return Ok(vec![]);
    }

    let mirror = state
        .storage
        .get_settings()
        .map_err(|e| e.to_string())?
        .active_mirror;

    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
    let mut set = tokio::task::JoinSet::new();

    for mut bm in pending {
        let client = state.client.clone();
        let mirror_clone = mirror.clone();
        let permit_sem = sem.clone();
        set.spawn(async move {
            let _permit = permit_sem.acquire_owned().await.ok();
            let det = RezkaParser::get_media_details(&client, &mirror_clone, &bm.media_url)
                .await
                .ok()?;
            let has_release = !det.translators.is_empty() || det.initial_streams.is_some();
            if has_release {
                if !det.poster.is_empty() {
                    bm.poster_url = det.poster;
                }
                bm.awaiting_release = false;
                Some(bm)
            } else {
                None
            }
        });
    }

    let mut released = Vec::new();
    while let Some(res) = set.join_next().await {
        if let Ok(Some(bm)) = res {
            let _ = state.storage.clear_bookmark_awaiting_release(&bm.media_id);
            released.push(bm);
        }
    }

    Ok(released)
}

// ==================== Downloads Commands ====================

#[tauri::command]
pub async fn start_download(
    app: AppHandle,
    state: State<'_, AppState>,
    media_id: String,
    media_url: String,
    title: String,
    orig_title: Option<String>,
    poster_url: String,
    media_type: String,
    genres: String,
    translator_id: String,
    translator_name: String,
    season: Option<i32>,
    episode: Option<i32>,
    quality: String,
    stream_url: String,
) -> Result<DownloadItem, String> {
    let clean_title = title
        .replace(|c: char| !c.is_alphanumeric() && c != ' ' && c != '-', "")
        .trim()
        .replace(' ', "_");
    let ep_suffix = if let (Some(s), Some(e)) = (season, episode) {
        format!("_s{:02}e{:02}", s, e)
    } else {
        String::new()
    };
    let clean_trans = translator_name
        .replace(|c: char| !c.is_alphanumeric() && c != '-', "")
        .trim()
        .replace(' ', "_");

    let downloads_dir = resolve_downloads_dir();
    let filename_base = format!("{}_{}{}_{}", clean_title, clean_trans, ep_suffix, quality);
    let final_path = downloads_dir.join(format!("{}.mp4", filename_base));
    let temp_path = downloads_dir.join(format!("{}.part", filename_base));

    let id = format!(
        "{}_{}_{}_{}_{}",
        media_id,
        translator_id,
        quality,
        season.unwrap_or(0),
        episode.unwrap_or(0)
    );

    let item = DownloadItem {
        id,
        media_id,
        media_url,
        title,
        orig_title,
        poster_url,
        media_type,
        genres,
        translator_id,
        translator_name,
        season,
        episode,
        quality,
        stream_url: crate::stream_proxy::unwrap_url(&stream_url),
        file_path: final_path.to_string_lossy().to_string(),
        temp_path: temp_path.to_string_lossy().to_string(),
        total_bytes: 0,
        downloaded_bytes: 0,
        status: "downloading".to_string(),
        error_message: None,
        created_at: chrono::Utc::now().timestamp_millis(),
        completed_at: None,
        speed_bytes_sec: Some(0),
    };

    state.downloader.start_download(item, app).await
}

#[tauri::command]
pub async fn pause_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state.downloader.pause_download(&id, app)
}

#[tauri::command]
pub async fn resume_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state.downloader.resume_download(&id, app).await
}

#[tauri::command]
pub async fn cancel_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state.downloader.cancel_download(&id, app).await
}

#[tauri::command]
pub async fn delete_download(
    app: AppHandle,
    state: State<'_, AppState>,
    id: String,
) -> Result<(), String> {
    state.downloader.delete_download(&id, app).await
}

#[tauri::command]
pub async fn get_downloads(state: State<'_, AppState>) -> Result<Vec<DownloadItem>, String> {
    let mut items = state.storage.get_downloads().map_err(|e| e.to_string())?;
    let active = state.downloader.get_all_active_progress();
    for item in &mut items {
        if let Some(prog) = active.get(&item.id) {
            item.downloaded_bytes = prog.downloaded_bytes;
            if prog.total_bytes > 0 {
                item.total_bytes = prog.total_bytes;
            }
            item.speed_bytes_sec = Some(prog.speed_bytes_sec);
            item.status = prog.status.clone();
        }
    }
    Ok(items)
}

#[tauri::command]
pub async fn get_downloads_dir() -> Result<String, String> {
    Ok(resolve_downloads_dir().to_string_lossy().to_string())
}

#[tauri::command]
pub async fn pause_all_downloads(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.downloader.pause_all(app)
}

#[tauri::command]
pub async fn resume_all_downloads(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.downloader.resume_all(app)
}

#[tauri::command]
pub async fn clear_completed_downloads(
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.downloader.clear_completed(app)
}

#[tauri::command]
pub async fn show_in_folder(path: String) -> Result<(), String> {
    let p = std::path::Path::new(&path);

    #[cfg(target_os = "windows")]
    {
        if p.exists() && p.is_file() {
            let _ = std::process::Command::new("explorer")
                .arg(format!("/select,{}", path))
                .spawn();
        } else {
            let target = if p.is_dir() {
                p
            } else {
                p.parent().unwrap_or(p)
            };
            let _ = std::process::Command::new("explorer").arg(target).spawn();
        }
        return Ok(());
    }

    #[cfg(target_os = "macos")]
    {
        if p.exists() && p.is_file() {
            let _ = std::process::Command::new("open")
                .arg("-R")
                .arg(&path)
                .spawn();
        } else {
            let target = if p.is_dir() {
                p
            } else {
                p.parent().unwrap_or(p)
            };
            let _ = std::process::Command::new("open").arg(target).spawn();
        }
        return Ok(());
    }

    #[cfg(target_os = "linux")]
    {
        let target = if p.exists() && p.is_dir() {
            p
        } else {
            p.parent().unwrap_or(p)
        };
        let _ = std::process::Command::new("xdg-open").arg(target).spawn();
        return Ok(());
    }

    #[allow(unreachable_code)]
    Ok(())
}

#[tauri::command]
pub async fn open_url(url: String) -> Result<(), String> {
    // Only web links may be handed to the OS. Parsing with `url` rejects
    // control characters and non-http schemes (file:, javascript:, etc.).
    let parsed = url::Url::parse(url.trim()).map_err(|e| format!("invalid url: {}", e))?;
    match parsed.scheme() {
        "http" | "https" => {}
        _ => return Err("only http/https links can be opened".to_string()),
    }
    if parsed.host_str().is_none() {
        return Err("url has no host".to_string());
    }
    let safe_url = parsed.as_str();

    #[cfg(target_os = "windows")]
    {
        // `rundll32` receives the URL as a single argument and never re-parses
        // it as a cmd.exe command line, unlike `cmd /c start`.
        std::process::Command::new("rundll32")
            .args(["url.dll,FileProtocolHandler", safe_url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(safe_url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(safe_url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(target_os = "linux")]
fn resolve_appimage_path(raw: Option<&str>) -> Option<std::path::PathBuf> {
    let path_str = raw?.trim();
    if path_str.is_empty() {
        return None;
    }
    let path = std::path::PathBuf::from(path_str);
    if path.exists() {
        Some(path)
    } else {
        None
    }
}

#[tauri::command]
pub async fn restart_app(app_handle: tauri::AppHandle) -> Result<(), String> {
    #[cfg(target_os = "linux")]
    {
        if let Some(appimage_path) =
            resolve_appimage_path(std::env::var("APPIMAGE").ok().as_deref())
        {
            if std::process::Command::new(&appimage_path).spawn().is_ok() {
                app_handle.exit(0);
                return Ok(());
            }
        }
    }
    app_handle.restart();
}

// ==================== Mirror Commands ====================

#[tauri::command]
pub async fn check_mirror_status(
    state: State<'_, AppState>,
    mirror_url: String,
) -> Result<MirrorStatus, String> {
    let status = MirrorManager::check_mirror_status(&state.client, &mirror_url).await;
    Ok(status)
}

#[tauri::command]
pub async fn check_all_mirrors(
    state: State<'_, AppState>,
    mirror_urls: Vec<String>,
) -> Result<Vec<MirrorStatus>, String> {
    let statuses = MirrorManager::check_all_mirrors(state.client.clone(), mirror_urls).await;
    Ok(statuses)
}

#[tauri::command]
pub async fn smart_select_mirror(
    state: State<'_, AppState>,
    force_rotate: Option<bool>,
) -> Result<SmartRotationResult, String> {
    let mut settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    let current_active = MirrorManager::normalize_url(&settings.active_mirror);

    let mut extra = vec![current_active.clone()];
    for m in &settings.custom_mirrors {
        extra.push(m.clone());
    }

    let statuses = MirrorManager::discover_mirrors(state.client.clone(), &extra).await;

    // Persist any newly discovered working public mirrors into custom_mirrors
    let preset_set: Vec<String> = PRESET_MIRRORS.iter().map(|s| s.to_string()).collect();
    let mut custom_changed = false;
    for st in &statuses {
        if st.online
            && st.catalog_available
            && !preset_set.contains(&st.mirror_url)
            && !settings.custom_mirrors.contains(&st.mirror_url)
        {
            settings.custom_mirrors.push(st.mirror_url.clone());
            custom_changed = true;
        }
    }

    let working: Vec<&MirrorStatus> = statuses
        .iter()
        .filter(|s| s.online && s.catalog_available)
        .collect();

    let chosen = if force_rotate.unwrap_or(false) && working.len() > 1 {
        working
            .iter()
            .find(|s| s.mirror_url != current_active)
            .copied()
            .or_else(|| working.first().copied())
    } else {
        working.first().copied()
    };

    let (selected_mirror, switched) = if let Some(best) = chosen {
        let changed = best.mirror_url != current_active;
        if changed || custom_changed {
            settings.active_mirror = best.mirror_url.clone();
            let _ = state.storage.update_settings(&settings);
        }
        (best.mirror_url.clone(), changed)
    } else {
        if custom_changed {
            let _ = state.storage.update_settings(&settings);
        }
        (current_active, false)
    };

    Ok(SmartRotationResult {
        selected_mirror,
        switched,
        statuses,
    })
}

#[tauri::command]
pub async fn get_active_mirror(state: State<'_, AppState>) -> Result<String, String> {
    let settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    Ok(settings.active_mirror)
}

#[tauri::command]
pub async fn set_active_mirror(
    state: State<'_, AppState>,
    mirror_url: String,
) -> Result<(), String> {
    let mut settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    settings.active_mirror = MirrorManager::normalize_url(&mirror_url);
    state
        .storage
        .update_settings(&settings)
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_captcha_window(
    app_handle: AppHandle,
    state: State<'_, AppState>,
    mirror_url: Option<String>,
) -> Result<(), String> {
    use std::sync::atomic::{AtomicBool, Ordering};

    let raw_url = match mirror_url {
        Some(url) => url,
        None => {
            state
                .storage
                .get_settings()
                .map_err(|e| e.to_string())?
                .active_mirror
        }
    };
    let target_url = MirrorManager::normalize_url(&raw_url);

    // A second click focuses the existing bridge instead of erroring out.
    if let Some(existing) = app_handle.get_webview_window(CAPTCHA_WINDOW_LABEL) {
        let _ = existing.set_focus();
        return Ok(());
    }

    let parsed_url: url::Url = target_url
        .parse()
        .map_err(|e: url::ParseError| e.to_string())?;
    let window_url = WebviewUrl::External(parsed_url);

    let window = WebviewWindowBuilder::new(&app_handle, CAPTCHA_WINDOW_LABEL, window_url)
        .title("RDX — Перевірка захисту")
        .inner_size(860.0, 680.0)
        .resizable(true)
        // The WebView MUST present the same User-Agent as our reqwest client,
        // otherwise the cf_clearance solved here is bound to a different UA and
        // every subsequent Rust request gets 403.
        .user_agent(crate::client::DEFAULT_USER_AGENT)
        .build()
        .map_err(|e| format!("Failed to open captcha window: {}", e))?;

    let client = state.client.clone();
    let mirror = target_url;
    let handled = std::sync::Arc::new(AtomicBool::new(false));

    let app_for_event = app_handle.clone();
    let client_for_event = client.clone();
    let mirror_for_event = mirror.clone();
    let window_for_event = window.clone();
    let handled_for_event = handled.clone();

    window.on_window_event(move |event| match event {
        // CloseRequested fires *before* the WebView is torn down, so cookies are
        // still readable. We hold the window open until extraction completes.
        tauri::WindowEvent::CloseRequested { api, .. } => {
            if handled_for_event.swap(true, Ordering::SeqCst) {
                return;
            }
            api.prevent_close();

            let app = app_for_event.clone();
            let client = client_for_event.clone();
            let mirror = mirror_for_event.clone();
            let window = window_for_event.clone();
            tauri::async_runtime::spawn(async move {
                finalize_captcha_bridge(&app, &client, &mirror, Some(&window)).await;
                let _ = window.destroy();
            });
        }
        // Fallback: destroyed by other means (e.g. OS close, destroy from JS).
        tauri::WindowEvent::Destroyed => {
            if handled_for_event.swap(true, Ordering::SeqCst) {
                return;
            }
            let app = app_for_event.clone();
            let client = client_for_event.clone();
            let mirror = mirror_for_event.clone();
            tauri::async_runtime::spawn(async move {
                finalize_captcha_bridge(&app, &client, &mirror, None).await;
            });
        }
        _ => {}
    });

    Ok(())
}

const CAPTCHA_WINDOW_LABEL: &str = "captcha_bridge";

/// Harvests the anti-bot cookies from the Captcha Bridge WebView, persists them,
/// notifies the UI and re-checks the mirror.
///
/// `window` is `None` when the bridge was already destroyed (nothing to read);
/// the mirror is still re-checked so the UI gets a fresh status.
async fn finalize_captcha_bridge(
    app: &AppHandle,
    client: &HttpClient,
    mirror: &str,
    window: Option<&tauri::WebviewWindow>,
) {
    use tauri::Emitter;

    let parsed = url::Url::parse(mirror).ok();
    let domain = parsed
        .as_ref()
        .and_then(|u| u.host_str())
        .unwrap_or_default()
        .to_string();

    let mut cookies_count = 0usize;
    if let (Some(window), Some(url)) = (window, parsed) {
        // `cookies_for_url` is a blocking (and on Windows potentially deadlocking
        // inside sync handlers) call — keep it off the async worker thread.
        let window = window.clone();
        match tokio::task::spawn_blocking(move || window.cookies_for_url(url)).await {
            Ok(Ok(cookies)) => {
                for cookie in cookies {
                    if crate::client::is_session_cookie(cookie.name()) {
                        client
                            .cookie_store()
                            .set_cookie(&domain, cookie.name(), cookie.value());
                        cookies_count += 1;
                    }
                }
            }
            Ok(Err(e)) => eprintln!("[RDX Captcha] cookie extraction failed: {}", e),
            Err(e) => eprintln!("[RDX Captcha] cookie extraction task failed: {}", e),
        }
    }

    let _ = app.emit(
        "captcha-solved",
        serde_json::json!({
            "mirror": mirror,
            "cookies_count": cookies_count,
        }),
    );

    // Re-check the mirror with the freshly merged cookies so the UI can drop the
    // "captcha required" banner immediately.
    let status = MirrorManager::check_mirror_status(client, mirror).await;
    let _ = app.emit("mirror-status-updated", &status);
}

// ==================== Parser & Streaming Commands ====================

async fn failover_to_best_mirror(state: &AppState, failed_mirror: &str) -> Option<String> {
    let mut settings = state.storage.get_settings().ok()?;
    let failed_norm = MirrorManager::normalize_url(failed_mirror);

    let mut extra = vec![MirrorManager::normalize_url(&settings.active_mirror)];
    for m in &settings.custom_mirrors {
        extra.push(m.clone());
    }

    let statuses = MirrorManager::discover_mirrors(state.client.clone(), &extra).await;

    // Persist any newly discovered working public mirrors into custom_mirrors
    let preset_set: Vec<String> = PRESET_MIRRORS.iter().map(|s| s.to_string()).collect();
    for st in &statuses {
        if st.online
            && st.catalog_available
            && !preset_set.contains(&st.mirror_url)
            && !settings.custom_mirrors.contains(&st.mirror_url)
        {
            settings.custom_mirrors.push(st.mirror_url.clone());
        }
    }

    let mut candidates: Vec<&MirrorStatus> = statuses
        .iter()
        .filter(|s| s.online && s.catalog_available && s.mirror_url != failed_norm)
        .collect();

    candidates.sort_by(|a, b| {
        b.stream_available
            .cmp(&a.stream_available)
            .then_with(|| b.health_score.cmp(&a.health_score))
            .then_with(|| a.latency_ms.cmp(&b.latency_ms))
    });

    let best = candidates.first()?;
    let best_url = best.mirror_url.clone();

    settings.active_mirror = best_url.clone();
    let _ = state.storage.update_settings(&settings);

    Some(best_url)
}

#[tauri::command]
pub async fn get_home_catalog(
    state: State<'_, AppState>,
    filter: Option<String>,
    genre: Option<String>,
    page: Option<u32>,
) -> Result<Vec<MediaCard>, String> {
    let mirror = state
        .storage
        .get_settings()
        .map_err(|e| e.to_string())?
        .active_mirror;
    RezkaParser::get_home_catalog(
        &state.client,
        &mirror,
        filter.as_deref(),
        genre.as_deref(),
        page,
    )
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_category_catalog(
    state: State<'_, AppState>,
    category: String,
    genre: Option<String>,
    filter: Option<String>,
    page: Option<u32>,
    year: Option<u32>,
) -> Result<Vec<MediaCard>, String> {
    let mirror = state
        .storage
        .get_settings()
        .map_err(|e| e.to_string())?
        .active_mirror;
    RezkaParser::get_category_catalog(
        &state.client,
        &mirror,
        &category,
        genre.as_deref(),
        filter.as_deref(),
        page,
        year,
    )
    .await
    .map_err(|e| e.to_string())
}

fn phonetic_normalize(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut prev: Option<char> = None;
    for ch in s.chars().flat_map(|c| c.to_lowercase()) {
        let mapped = match ch {
            'і' | 'ї' | 'ы' => 'и',
            'ґ' => 'г',
            'є' | 'ё' => 'е',
            c if c.is_alphanumeric() => c,
            _ => ' ',
        };
        if mapped == ' ' {
            if prev != Some(' ') && !out.is_empty() {
                out.push(' ');
                prev = Some(' ');
            }
            continue;
        }
        // Collapse doubled letters ("гарри" / "гарі", "поттер" / "потер")
        if prev != Some(mapped) {
            out.push(mapped);
            prev = Some(mapped);
        }
    }
    out.trim().to_string()
}

fn fuzzy_title_score(card_title: &str, targets: &[String]) -> i32 {
    let norm_card = phonetic_normalize(card_title);
    let card_tokens: Vec<&str> = norm_card.split_whitespace().collect();
    let mut best = 0;

    for target in targets {
        let norm_t = phonetic_normalize(target);
        if norm_t.is_empty() {
            continue;
        }
        if norm_card == norm_t {
            best = best.max(1000);
        } else if norm_card.contains(&norm_t) {
            best = best.max(600);
        } else {
            let t_tokens: Vec<&str> = norm_t.split_whitespace().collect();
            let mut hits = 0i32;
            for tt in &t_tokens {
                if card_tokens
                    .iter()
                    .any(|ct| ct.contains(tt) || tt.contains(ct))
                {
                    hits += 1;
                }
            }
            if !t_tokens.is_empty() {
                best = best.max((hits * 300) / (t_tokens.len() as i32));
            }
        }
    }
    best
}

#[tauri::command]
pub async fn search_media(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<MediaCard>, String> {
    let mirror = state
        .storage
        .get_settings()
        .map_err(|e| e.to_string())?
        .active_mirror;
    let (direct_res, orig_titles) = tokio::join!(
        RezkaParser::search_media(&state.client, &mirror, &query),
        state.tmdb.search_original_titles(&query)
    );

    let mut combined = direct_res.unwrap_or_default();
    let mut seen_ids: std::collections::HashSet<String> =
        combined.iter().map(|c| c.id.clone()).collect();

    if !orig_titles.is_empty() {
        let mut set = tokio::task::JoinSet::new();
        for orig in orig_titles.iter().take(3) {
            let orig = orig.clone();
            let client = state.client.clone();
            let mirror_clone = mirror.clone();
            set.spawn(async move {
                RezkaParser::search_media(&client, &mirror_clone, &orig)
                    .await
                    .unwrap_or_default()
            });
        }
        while let Some(res) = set.join_next().await {
            if let Ok(cards) = res {
                for card in cards {
                    if seen_ids.insert(card.id.clone()) {
                        combined.push(card);
                    }
                }
            }
        }
    }

    let mut targets = vec![query];
    targets.extend(orig_titles);
    combined.sort_by(|a, b| {
        fuzzy_title_score(&b.title, &targets).cmp(&fuzzy_title_score(&a.title, &targets))
    });

    Ok(combined)
}

#[tauri::command]
pub async fn search_autocomplete(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<SearchItem>, String> {
    let mirror = state
        .storage
        .get_settings()
        .map_err(|e| e.to_string())?
        .active_mirror;
    let direct = RezkaParser::search_autocomplete(&state.client, &mirror, &query)
        .await
        .unwrap_or_default();
    if !direct.is_empty() {
        return Ok(direct);
    }

    let orig_titles = state.tmdb.search_original_titles(&query).await;
    if let Some(first_orig) = orig_titles.into_iter().next() {
        return RezkaParser::search_autocomplete(&state.client, &mirror, &first_orig)
            .await
            .map_err(|e| e.to_string());
    }

    Ok(direct)
}

#[tauri::command]
pub async fn get_media_details(
    state: State<'_, AppState>,
    item_url: String,
) -> Result<MediaDetails, String> {
    let mirror = state
        .storage
        .get_settings()
        .map_err(|e| e.to_string())?
        .active_mirror;
    let start = std::time::Instant::now();
    let initial_res = RezkaParser::get_media_details(&state.client, &mirror, &item_url).await;

    let mut details = match initial_res {
        Ok(d) => {
            MirrorManager::record_outcome(&mirror, true, start.elapsed().as_millis() as u64, None);
            d
        }
        Err(e) => {
            MirrorManager::record_outcome(&mirror, false, 0, None);
            if let Some(new_mirror) = failover_to_best_mirror(&state, &mirror).await {
                let retry_start = std::time::Instant::now();
                match RezkaParser::get_media_details(&state.client, &new_mirror, &item_url).await {
                    Ok(d) => {
                        MirrorManager::record_outcome(
                            &new_mirror,
                            true,
                            retry_start.elapsed().as_millis() as u64,
                            None,
                        );
                        d
                    }
                    Err(retry_err) => return Err(retry_err.to_string()),
                }
            } else {
                return Err(e.to_string());
            }
        }
    };

    if let Some(ref mut s) = details.initial_streams {
        crate::cdn::CdnSelector::optimize_stream(&state.client, s).await;
        crate::stream_proxy::wrap_stream_data(s);
    }

    Ok(details)
}

#[tauri::command]
pub async fn get_stream(
    state: State<'_, AppState>,
    media_id: String,
    translator_id: Option<String>,
    season: Option<i32>,
    episode: Option<i32>,
    is_series: bool,
    referer_url: String,
) -> Result<StreamData, String> {
    let mirror = state
        .storage
        .get_settings()
        .map_err(|e| e.to_string())?
        .active_mirror;
    let start = std::time::Instant::now();
    let initial_res = RezkaParser::get_stream(
        &state.client,
        &mirror,
        &media_id,
        translator_id.as_deref(),
        season,
        episode,
        is_series,
        &referer_url,
    )
    .await;

    let is_bad = match &initial_res {
        Ok(s) => s.qualities.is_empty() && !s.is_premium,
        Err(_) => true,
    };

    let mut stream = if !is_bad {
        MirrorManager::record_outcome(
            &mirror,
            true,
            start.elapsed().as_millis() as u64,
            Some(true),
        );
        initial_res.map_err(|e| e.to_string())?
    } else {
        // Step A (Session Warmup on current mirror)
        let warmup_details = RezkaParser::get_media_details(&state.client, &mirror, &referer_url)
            .await
            .ok();
        let warmup_favs = warmup_details
            .as_ref()
            .map(|d| d.favs.clone())
            .unwrap_or_default();
        let retry_start = std::time::Instant::now();
        let step_a_res = RezkaParser::get_stream_with_favs(
            &state.client,
            &mirror,
            &media_id,
            translator_id.as_deref(),
            season,
            episode,
            is_series,
            &referer_url,
            &warmup_favs,
        )
        .await;

        let step_a_bad = match &step_a_res {
            Ok(s) => s.qualities.is_empty() && !s.is_premium,
            Err(_) => true,
        };

        if !step_a_bad {
            MirrorManager::record_outcome(
                &mirror,
                true,
                retry_start.elapsed().as_millis() as u64,
                Some(true),
            );
            step_a_res.map_err(|e| e.to_string())?
        } else if let Some(fallback) = warmup_details
            .and_then(|d| d.initial_streams)
            .filter(|s| !s.qualities.is_empty() || s.is_premium)
        {
            MirrorManager::record_outcome(
                &mirror,
                true,
                retry_start.elapsed().as_millis() as u64,
                Some(true),
            );
            fallback
        } else {
            // Step B (Zero-Downtime Mirror Failover)
            MirrorManager::record_outcome(&mirror, false, 0, Some(false));
            if let Some(new_mirror) = failover_to_best_mirror(&state, &mirror).await {
                let new_warmup_details =
                    RezkaParser::get_media_details(&state.client, &new_mirror, &referer_url)
                        .await
                        .ok();
                let new_warmup_favs = new_warmup_details
                    .as_ref()
                    .map(|d| d.favs.clone())
                    .unwrap_or_default();
                let step_b_start = std::time::Instant::now();
                let step_b_res = RezkaParser::get_stream_with_favs(
                    &state.client,
                    &new_mirror,
                    &media_id,
                    translator_id.as_deref(),
                    season,
                    episode,
                    is_series,
                    &referer_url,
                    &new_warmup_favs,
                )
                .await;

                match step_b_res {
                    Ok(s) if !s.qualities.is_empty() || s.is_premium => {
                        MirrorManager::record_outcome(
                            &new_mirror,
                            true,
                            step_b_start.elapsed().as_millis() as u64,
                            Some(true),
                        );
                        s
                    }
                    _ => {
                        if let Some(fallback) = new_warmup_details
                            .and_then(|d| d.initial_streams)
                            .filter(|s| !s.qualities.is_empty() || s.is_premium)
                        {
                            MirrorManager::record_outcome(
                                &new_mirror,
                                true,
                                step_b_start.elapsed().as_millis() as u64,
                                Some(true),
                            );
                            fallback
                        } else {
                            MirrorManager::record_outcome(&new_mirror, false, 0, Some(false));
                            return Err(
                                "Потоки відтворення недоступні для обраного перекладу".to_string()
                            );
                        }
                    }
                }
            } else {
                return Err(initial_res
                    .err()
                    .map(|e| e.to_string())
                    .unwrap_or_else(|| "Потоки недоступні".to_string()));
            }
        }
    };

    crate::cdn::CdnSelector::optimize_stream(&state.client, &mut stream).await;
    crate::stream_proxy::wrap_stream_data(&mut stream);
    Ok(stream)
}

#[tauri::command]
pub async fn get_episodes(
    state: State<'_, AppState>,
    media_id: String,
    translator_id: String,
    referer_url: String,
) -> Result<EpisodesData, String> {
    let mirror = state
        .storage
        .get_settings()
        .map_err(|e| e.to_string())?
        .active_mirror;
    let start = std::time::Instant::now();
    let initial_res = RezkaParser::get_episodes(
        &state.client,
        &mirror,
        &media_id,
        &translator_id,
        &referer_url,
    )
    .await;

    let (seasons, episodes, mut stream_data) = match initial_res {
        Ok(data) => {
            MirrorManager::record_outcome(&mirror, true, start.elapsed().as_millis() as u64, None);
            data
        }
        Err(e) => {
            MirrorManager::record_outcome(&mirror, false, 0, None);
            if let Some(new_mirror) = failover_to_best_mirror(&state, &mirror).await {
                let retry_start = std::time::Instant::now();
                // Pull the title-page `favs` hash, which HDRezka requires for
                // `/ajax/get_cdn_series/` on some mirrors.
                let favs = RezkaParser::get_media_details(&state.client, &new_mirror, &referer_url)
                    .await
                    .map(|d| d.favs)
                    .unwrap_or_default();
                match RezkaParser::get_episodes_with_favs(
                    &state.client,
                    &new_mirror,
                    &media_id,
                    &translator_id,
                    &referer_url,
                    &favs,
                )
                .await
                {
                    Ok(data) => {
                        MirrorManager::record_outcome(
                            &new_mirror,
                            true,
                            retry_start.elapsed().as_millis() as u64,
                            None,
                        );
                        data
                    }
                    Err(retry_err) => return Err(retry_err.to_string()),
                }
            } else {
                return Err(e.to_string());
            }
        }
    };

    if let Some(ref mut s) = stream_data {
        crate::cdn::CdnSelector::optimize_stream(&state.client, s).await;
        crate::stream_proxy::wrap_stream_data(s);
    }

    Ok(EpisodesData {
        seasons,
        episodes,
        stream_data,
    })
}

#[tauri::command]
pub async fn select_fastest_cdn(
    state: State<'_, AppState>,
    stream_url: String,
) -> Result<(String, u64), String> {
    Ok(crate::cdn::CdnSelector::select_fastest_cdn(&state.client, &stream_url).await)
}

// ==================== Window & Player Helper Commands ====================

// ==================== Subtitle Commands ====================

/// Hard cap for subtitle payloads (8 MiB). Real `.vtt`/`.srt` tracks are a few
/// hundred KiB at most; anything larger is either a bug or an abuse attempt.
const MAX_SUBTITLE_BYTES: usize = 8 * 1024 * 1024;

/// Validates a subtitle URL before any network access happens.
///
/// Only `http`/`https` are accepted: `file://`, `ftp://`, `data:` etc. would let
/// the webview (or a compromised frontend) read local files through Rust.
pub(crate) fn validate_subtitle_url(raw: &str) -> Result<reqwest::Url, String> {
    let parsed =
        reqwest::Url::parse(raw.trim()).map_err(|e| format!("invalid subtitle url: {}", e))?;
    match parsed.scheme() {
        "http" | "https" => Ok(parsed),
        _ => Err("unsupported subtitle url scheme".to_string()),
    }
}

/// Returns a string that always starts with the `WEBVTT` header.
///
/// Valid WebVTT input is returned unchanged (minus a leading BOM), so calling
/// this twice is a no-op. SRT input is upgraded: header added, `,` → `.` inside
/// timecodes and numeric cue indices dropped. Cue text (including HTML tags) is
/// preserved byte-for-byte.
pub(crate) fn ensure_webvtt(raw: &str) -> String {
    let cleaned = raw.trim_start_matches('\u{feff}').trim_start();
    let already_vtt = cleaned
        .get(..6)
        .map(|head| head.eq_ignore_ascii_case("WEBVTT"))
        .unwrap_or(false);

    if already_vtt {
        return cleaned.to_string();
    }

    let body = srt_body_to_vtt(cleaned);
    if body.is_empty() {
        "WEBVTT\n\n".to_string()
    } else {
        format!("WEBVTT\n\n{}\n", body)
    }
}

/// Normalises line endings and rewrites an SRT cue list into WebVTT cue syntax.
fn srt_body_to_vtt(input: &str) -> String {
    let normalised = input.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalised.split('\n').collect();

    let mut out: Vec<String> = Vec::with_capacity(lines.len());
    let mut idx = 0usize;
    while idx < lines.len() {
        let line = lines[idx];
        let trimmed = line.trim();

        // SRT cue counter (`1`, `2`, …) directly above a timing line. WebVTT
        // accepts it as a cue id, but dropping it keeps the output canonical.
        let next_is_timing = lines
            .get(idx + 1)
            .map(|next| next.contains("-->"))
            .unwrap_or(false);
        let is_cue_index = !trimmed.is_empty() && trimmed.chars().all(|c| c.is_ascii_digit());
        if is_cue_index && next_is_timing {
            idx += 1;
            continue;
        }

        if line.contains("-->") {
            out.push(normalize_timing_line(line));
        } else {
            out.push(line.to_string());
        }
        idx += 1;
    }

    out.join("\n").trim().to_string()
}

fn normalize_timing_line(line: &str) -> String {
    line.split_whitespace()
        .map(|token| {
            if token.contains(':') && token.contains(',') {
                token.replace(',', ".")
            } else {
                token.to_string()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

/// Fetches a subtitle track in Rust and hands the frontend ready-to-use WebVTT
/// text (it turns that into a blob URL).
///
/// CDNs serving HDRezka/Voidboost subtitles send no CORS headers, so a plain
/// `<track src="https://cdn…/x.vtt">` is blocked inside the WebView. Fetching
/// here reuses the anti-bot session (DoH resolution, cookies, UA, Referer) and
/// sidesteps CORS entirely.
#[tauri::command]
pub async fn fetch_subtitle(
    state: State<'_, AppState>,
    url: String,
    referer: Option<String>,
) -> Result<String, String> {
    let target = validate_subtitle_url(&url)?;
    let referer = referer
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());

    let response = state
        .client
        .execute_with_anti_bot(reqwest::Method::GET, target.as_str(), None, referer, false)
        .await
        .map_err(|e| format!("subtitle fetch failed: {}", e))?;

    let status = response.status();
    if !status.is_success() {
        return Err(format!(
            "subtitle fetch failed with HTTP {}",
            status.as_u16()
        ));
    }

    if let Some(len) = response.content_length() {
        if len > MAX_SUBTITLE_BYTES as u64 {
            return Err(format!(
                "subtitle too large: {} bytes (limit {})",
                len, MAX_SUBTITLE_BYTES
            ));
        }
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("subtitle body read failed: {}", e))?;

    if bytes.len() > MAX_SUBTITLE_BYTES {
        return Err(format!(
            "subtitle too large: {} bytes (limit {})",
            bytes.len(),
            MAX_SUBTITLE_BYTES
        ));
    }

    let raw = match String::from_utf8(bytes.to_vec()) {
        Ok(text) => text,
        Err(err) => String::from_utf8_lossy(err.as_bytes()).into_owned(),
    };

    Ok(ensure_webvtt(&raw))
}

#[derive(Debug, Clone, Copy)]
struct SavedWindowState {
    size: PhysicalSize<u32>,
    position: PhysicalPosition<i32>,
    is_maximized: bool,
}

static SAVED_WINDOW_STATE: OnceLock<Mutex<Option<SavedWindowState>>> = OnceLock::new();

fn get_saved_window_state() -> &'static Mutex<Option<SavedWindowState>> {
    SAVED_WINDOW_STATE.get_or_init(|| Mutex::new(None))
}

#[tauri::command]
pub async fn set_mini_player_mode(app_handle: AppHandle, enabled: bool) -> Result<(), String> {
    let window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    if enabled {
        let is_max = window.is_maximized().unwrap_or(false);
        let size = window
            .inner_size()
            .unwrap_or_else(|_| PhysicalSize::new(1440, 900));
        let pos = window
            .outer_position()
            .unwrap_or_else(|_| PhysicalPosition::new(100, 100));

        if let Ok(mut state_guard) = get_saved_window_state().lock() {
            if state_guard.is_none() {
                *state_guard = Some(SavedWindowState {
                    size,
                    position: pos,
                    is_maximized: is_max,
                });
            }
        }

        if is_max {
            let _ = window.unmaximize();
        }

        let _ = window.set_min_size(Some(LogicalSize::new(320.0, 180.0)));
        let _ = window.set_always_on_top(true);
        let _ = window.set_decorations(false);
        let _ = window.set_size(LogicalSize::new(520.0, 292.0));

        #[cfg(target_os = "linux")]
        {
            if std::env::var_os("NIRI_SOCKET").is_some() {
                let _ = std::process::Command::new("niri")
                    .args(["msg", "action", "move-window-to-floating"])
                    .status();
                let _ = std::process::Command::new("niri")
                    .args(["msg", "action", "set-window-width", "520"])
                    .status();
                let _ = std::process::Command::new("niri")
                    .args(["msg", "action", "set-window-height", "292"])
                    .status();
            }
        }
    } else {
        #[cfg(target_os = "linux")]
        {
            if std::env::var_os("NIRI_SOCKET").is_some() {
                let _ = std::process::Command::new("niri")
                    .args(["msg", "action", "move-window-to-tiling"])
                    .status();
                let _ = std::process::Command::new("niri")
                    .args(["msg", "action", "reset-window-height"])
                    .status();
            }
        }

        let _ = window.set_always_on_top(false);
        let _ = window.set_decorations(true);
        let _ = window.set_min_size(Some(LogicalSize::new(960.0, 600.0)));

        let saved = get_saved_window_state()
            .lock()
            .ok()
            .and_then(|mut g| g.take());
        if let Some(prev) = saved {
            let _ = window.set_size(prev.size);
            let _ = window.set_position(prev.position);
            if prev.is_maximized {
                let _ = window.maximize();
            }
        } else {
            let _ = window.set_size(LogicalSize::new(1440.0, 900.0));
            let _ = window.center();
        }
    }

    Ok(())
}

#[tauri::command]
pub async fn set_fullscreen_mode(app_handle: AppHandle, enabled: bool) -> Result<bool, String> {
    let window = app_handle
        .get_webview_window("main")
        .ok_or_else(|| "Main window not found".to_string())?;

    let _ = window.set_fullscreen(enabled);

    #[cfg(target_os = "linux")]
    {
        if std::env::var_os("NIRI_SOCKET").is_some() {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            if let (Ok(win_size), Ok(Some(monitor))) =
                (window.inner_size(), window.current_monitor())
            {
                let mon_size = monitor.size();
                let is_currently_full = win_size.width >= mon_size.width.saturating_sub(2)
                    && win_size.height >= mon_size.height.saturating_sub(2);
                if enabled != is_currently_full {
                    let _ = std::process::Command::new("niri")
                        .args(["msg", "action", "fullscreen-window"])
                        .status();
                }
            }
        }
    }

    Ok(enabled)
}

#[tauri::command]
pub async fn start_drag_window(app_handle: AppHandle) -> Result<(), String> {
    if let Some(window) = app_handle.get_webview_window("main") {
        let _ = window.start_dragging();
    }
    Ok(())
}

#[tauri::command]
pub async fn open_in_external_player(
    stream_url: String,
    position_sec: Option<f64>,
    title: Option<String>,
) -> Result<(), String> {
    let stream_url = crate::stream_proxy::unwrap_url(&stream_url);
    let parsed_stream =
        url::Url::parse(&stream_url).map_err(|e| format!("invalid stream url: {}", e))?;
    match parsed_stream.scheme() {
        "http" | "https" => {}
        _ => return Err("only http/https streams can be opened externally".to_string()),
    }
    // Try mpv first, then vlc. `--` terminates mpv option parsing so a hostile
    // URL can never be interpreted as a player flag.
    let mut mpv_cmd = std::process::Command::new("mpv");
    mpv_cmd.arg("--ontop");
    if let Some(pos) = position_sec {
        if pos > 0.0 {
            mpv_cmd.arg(format!("--start={}", pos));
        }
    }
    if let Some(t) = title.as_deref() {
        mpv_cmd.arg(format!("--force-media-title={}", t));
    }
    mpv_cmd.arg("--").arg(&stream_url);

    if mpv_cmd.spawn().is_ok() {
        return Ok(());
    }

    let mut vlc_cmd = std::process::Command::new("vlc");
    if let Some(pos) = position_sec {
        if pos > 0.0 {
            vlc_cmd.arg(format!("--start-time={}", pos as u64));
        }
    }
    if let Some(t) = title.as_deref() {
        vlc_cmd.arg(format!("--meta-title={}", t));
    }
    vlc_cmd.arg(&stream_url);

    if vlc_cmd.spawn().is_ok() {
        return Ok(());
    }

    Err("Neither mpv nor vlc could be launched. Please ensure MPV or VLC is installed on your system.".into())
}

// ==================== MPRIS Remote Commands ====================

#[tauri::command]
pub async fn update_mpris_state(
    app: AppHandle,
    state: State<'_, AppState>,
    title: String,
    artist: Option<String>,
    album: Option<String>,
    poster: Option<String>,
    duration_sec: Option<f64>,
    position_sec: Option<f64>,
    is_playing: bool,
) -> Result<(), String> {
    state.mpris.update(
        &app,
        title,
        artist,
        album,
        poster,
        duration_sec,
        position_sec,
        is_playing,
    );
    Ok(())
}

#[tauri::command]
pub async fn clear_mpris_state(state: State<'_, AppState>) -> Result<(), String> {
    state.mpris.clear();
    Ok(())
}

// ==================== Audio Commands ====================

#[tauri::command]
pub fn play_startup_sound(volume: Option<f32>) {
    crate::audio::play_startup_sound(volume);
}

#[tauri::command]
pub fn play_ui_sound(sound_type: String) {
    crate::audio::play_ui_sound(&sound_type);
}

// ==================== TMDB Backdrop Commands ====================

#[tauri::command]
pub async fn get_backdrop(
    title: String,
    orig_title: Option<String>,
    year: Option<String>,
    media_type: Option<String>,
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    Ok(state
        .tmdb
        .get_backdrop(
            &title,
            orig_title.as_deref(),
            year.as_deref(),
            media_type.as_deref(),
        )
        .await)
}

#[derive(Debug, Deserialize)]
pub struct FranchisePosterQuery {
    pub id: String,
    pub title: String,
    pub year: Option<String>,
    #[serde(default)]
    pub url: Option<String>,
}

#[tauri::command]
pub async fn get_franchise_posters(
    items: Vec<FranchisePosterQuery>,
    state: State<'_, AppState>,
) -> Result<std::collections::HashMap<String, String>, String> {
    let mirror = state
        .storage
        .get_settings()
        .map(|s| s.active_mirror)
        .unwrap_or_default();

    let tmdb_sem = std::sync::Arc::new(tokio::sync::Semaphore::new(8));
    let rezka_sem = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
    let mut set = tokio::task::JoinSet::new();

    for item in items.into_iter().take(60) {
        let tmdb = state.tmdb.clone();
        let client = state.client.clone();
        let mirror_clone = mirror.clone();
        let tmdb_permit_sem = tmdb_sem.clone();
        let rezka_permit_sem = rezka_sem.clone();
        set.spawn(async move {
            let mut poster = {
                let _permit = tmdb_permit_sem.acquire_owned().await.ok();
                tmdb.get_poster(&item.title, item.year.as_deref()).await
            };
            if poster.is_none() {
                if let Some(ref item_url) = item.url {
                    if !mirror_clone.is_empty() && !item_url.is_empty() {
                        let _permit = rezka_permit_sem.acquire_owned().await.ok();
                        poster =
                            RezkaParser::get_poster_from_page(&client, &mirror_clone, item_url)
                                .await;
                    }
                }
            }
            (item.id, poster)
        });
    }

    let mut out = std::collections::HashMap::new();
    while let Some(res) = set.join_next().await {
        if let Ok((id, Some(poster))) = res {
            out.insert(id, poster);
        }
    }
    Ok(out)
}

#[tauri::command]
pub async fn get_tmdb_recommendations(
    title: String,
    orig_title: Option<String>,
    year: Option<String>,
    media_type: Option<String>,
    exclude_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<MediaCard>, String> {
    let mirror = state
        .storage
        .get_settings()
        .map_err(|e| e.to_string())?
        .active_mirror;

    let cache_key = format!(
        "{}:{}:{}:{}:{}",
        mirror,
        title.trim(),
        orig_title.as_deref().unwrap_or("").trim(),
        year.as_deref().unwrap_or("").trim(),
        media_type.as_deref().unwrap_or("").trim()
    );

    if let Some(cached) = state.tmdb.get_cached_recommendations(&cache_key).await {
        return Ok(cached);
    }

    let recs = state
        .tmdb
        .get_recommendations_list(
            &title,
            orig_title.as_deref(),
            year.as_deref(),
            media_type.as_deref(),
        )
        .await;

    if recs.is_empty() {
        return Ok(vec![]);
    }

    let mut join_set = tokio::task::JoinSet::new();
    let exclude = exclude_id.unwrap_or_default();

    for (idx, rec) in recs.into_iter().enumerate() {
        let client = state.client.clone();
        let mirror_clone = mirror.clone();
        let exclude_clone = exclude.clone();
        let expected_type = media_type.clone();

        join_set.spawn(async move {
            let mut results = RezkaParser::search_media(&client, &mirror_clone, &rec.title)
                .await
                .unwrap_or_default();
            if results.is_empty() {
                if let Some(ref orig) = rec.orig_title {
                    results = RezkaParser::search_media(&client, &mirror_clone, orig)
                        .await
                        .unwrap_or_default();
                }
            }

            let best = results.into_iter().find(|card| {
                if !exclude_clone.is_empty() && card.id == exclude_clone {
                    return false;
                }
                if let Some(ref exp_t) = expected_type {
                    let is_card_series = card.entity_type.to_lowercase().contains("сериал")
                        || card.entity_type.to_lowercase().contains("серіал")
                        || card.url.contains("/series/");
                    if exp_t == "tv" && !is_card_series {
                        return false;
                    }
                    if exp_t == "movie" && is_card_series {
                        return false;
                    }
                }
                if let Some(ref rec_y) = rec.year {
                    if card.misc_info.contains(rec_y) {
                        return true;
                    }
                }
                true
            });

            best.map(|card| (idx, card))
        });
    }

    let mut matched: Vec<(usize, MediaCard)> = Vec::new();
    let mut seen_ids = std::collections::HashSet::new();
    while let Some(res) = join_set.join_next().await {
        if let Ok(Some((idx, card))) = res {
            if seen_ids.insert(card.id.clone()) {
                matched.push((idx, card));
            }
        }
    }

    matched.sort_by_key(|(idx, _)| *idx);
    let cards: Vec<MediaCard> = matched.into_iter().map(|(_, c)| c).collect();

    if !cards.is_empty() {
        state
            .tmdb
            .cache_recommendations(cache_key, cards.clone())
            .await;
    }

    Ok(cards)
}

// ==================== System & Clock Commands ====================

#[tauri::command]
pub fn get_system_time() -> String {
    chrono::Local::now().format("%H:%M").to_string()
}

// ==================== Discord Rich Presence Commands ====================

#[tauri::command]
pub fn get_discord_rpc_status(
    state: State<'_, AppState>,
) -> Result<crate::discord_rpc::DiscordRpcStatus, String> {
    let settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    Ok(state
        .discord
        .status(settings.discord_rpc, &settings.discord_client_id))
}

#[tauri::command]
pub fn update_discord_presence(
    state: State<'_, AppState>,
    payload: crate::discord_rpc::DiscordActivityPayload,
) -> Result<(), String> {
    let settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    state
        .discord
        .update_activity(settings.discord_rpc, &settings.discord_client_id, &payload);
    Ok(())
}

#[tauri::command]
pub fn clear_discord_presence(state: State<'_, AppState>) {
    state.discord.clear_activity();
}

// ==================== Wi-Fi Phone Remote Control Commands ====================

#[tauri::command]
pub fn get_remote_info(state: State<'_, AppState>) -> crate::remote::RemoteServerInfo {
    state.remote.info()
}

#[tauri::command]
pub fn set_remote_enabled(
    app: AppHandle,
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<crate::remote::RemoteServerInfo, String> {
    let mut settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    settings.remote_enabled = enabled;
    state
        .storage
        .update_settings(&settings)
        .map_err(|e| e.to_string())?;

    if enabled {
        state.remote.start(app)
    } else {
        Ok(state.remote.stop())
    }
}

#[tauri::command]
pub fn update_remote_state(
    state: State<'_, AppState>,
    payload: crate::remote::RemotePlaybackState,
) {
    state.remote.update_playback(payload);
}

#[tauri::command]
pub fn clear_remote_state(state: State<'_, AppState>) {
    state.remote.clear_playback();
}

/// Detects whether the app is running under a Linux tiling window manager
/// (e.g. Hyprland, Sway, i3, bspwm, dwm, awesome, niri, river, qtile).
#[tauri::command]
pub fn is_tiling_wm() -> bool {
    #[cfg(target_os = "linux")]
    {
        for env_var in [
            "HYPRLAND_INSTANCE_SIGNATURE",
            "SWAYSOCK",
            "I3SOCK",
            "BSPWM_SOCKET",
        ] {
            if std::env::var(env_var)
                .map(|v| !v.is_empty())
                .unwrap_or(false)
            {
                return true;
            }
        }

        let desktop = format!(
            "{} {}",
            std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_default(),
            std::env::var("DESKTOP_SESSION").unwrap_or_default()
        )
        .to_lowercase();

        const TILING_WMS: &[&str] = &[
            "hyprland",
            "sway",
            "i3",
            "bspwm",
            "dwm",
            "awesome",
            "xmonad",
            "qtile",
            "river",
            "niri",
            "wayfire",
            "herbstluftwm",
            "leftwm",
            "spectrwm",
        ];

        TILING_WMS.iter().any(|wm| desktop.contains(wm))
    }

    #[cfg(not(target_os = "linux"))]
    {
        false
    }
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct BatteryStatus {
    /// Normalized battery level in `0.0..=1.0`.
    pub level: f64,
    /// `true` when plugged into AC / charging / full.
    pub charging: bool,
}

#[cfg(target_os = "linux")]
pub(crate) fn parse_linux_battery_fields(
    capacity_str: &str,
    status_str: &str,
) -> Option<BatteryStatus> {
    let cap: f64 = capacity_str.trim().parse().ok()?;
    let level = (cap / 100.0).clamp(0.0, 1.0);
    let status_lower = status_str.trim().to_ascii_lowercase();
    let charging = status_lower != "discharging";
    Some(BatteryStatus { level, charging })
}

/// Returns native OS battery level & charging state for Eco-Mode (`auto_battery`),
/// filling the gap where WebKitGTK / WKWebView do not implement `navigator.getBattery()`.
#[tauri::command]
pub fn get_battery_status() -> Option<BatteryStatus> {
    #[cfg(target_os = "linux")]
    {
        let entries = std::fs::read_dir("/sys/class/power_supply").ok()?;
        for entry in entries.flatten() {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            let is_bat = name.starts_with("BAT")
                || std::fs::read_to_string(path.join("type"))
                    .map(|t| t.trim().eq_ignore_ascii_case("Battery"))
                    .unwrap_or(false);
            if !is_bat {
                continue;
            }
            let Ok(cap) = std::fs::read_to_string(path.join("capacity")) else {
                continue;
            };
            let status = std::fs::read_to_string(path.join("status")).unwrap_or_default();
            if let Some(parsed) = parse_linux_battery_fields(&cap, &status) {
                return Some(parsed);
            }
        }
        None
    }

    #[cfg(target_os = "macos")]
    {
        let out = std::process::Command::new("pmset")
            .args(["-g", "batt"])
            .output()
            .ok()?;
        let text = String::from_utf8_lossy(&out.stdout);
        let pct_idx = text.find('%')?;
        let before = &text[..pct_idx];
        let digits: String = before
            .chars()
            .rev()
            .take_while(|c| c.is_ascii_digit())
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        let cap: f64 = digits.parse().ok()?;
        let lower = text.to_ascii_lowercase();
        let charging =
            lower.contains("ac power") || lower.contains("charging;") || lower.contains("charged;");
        Some(BatteryStatus {
            level: (cap / 100.0).clamp(0.0, 1.0),
            charging,
        })
    }

    #[cfg(not(any(target_os = "linux", target_os = "macos")))]
    {
        None
    }
}

#[cfg(test)]
mod subtitle_tests {
    use super::{ensure_webvtt, validate_subtitle_url};

    #[test]
    fn srt_is_upgraded_to_webvtt() {
        let srt = "1\n00:00:01,000 --> 00:00:02,500\nПривіт\n";
        let vtt = ensure_webvtt(srt);

        assert!(vtt.starts_with("WEBVTT"), "missing header: {:?}", vtt);
        assert!(
            vtt.contains("00:00:01.000 --> 00:00:02.500"),
            "timestamps not converted: {:?}",
            vtt
        );
        assert!(vtt.contains("Привіт"), "cue text lost: {:?}", vtt);
        // The SRT cue counter must not survive as a cue id.
        assert!(!vtt.contains("\n1\n"), "cue index kept: {:?}", vtt);
    }

    #[test]
    fn srt_keeps_html_tags_and_multiple_cues() {
        let srt = "1\r\n00:00:01,000 --> 00:00:02,500\r\n<i>Hello</i>\r\n\r\n2\r\n00:00:03,000 --> 00:00:04,000\r\nWorld\r\n";
        let vtt = ensure_webvtt(srt);

        assert!(vtt.starts_with("WEBVTT\n\n"));
        assert!(vtt.contains("<i>Hello</i>"));
        assert!(vtt.contains("00:00:03.000 --> 00:00:04.000"));
        assert!(!vtt.contains(','));
    }

    #[test]
    fn valid_webvtt_is_idempotent() {
        let vtt = "WEBVTT\n\n00:00:01.000 --> 00:00:02.500\nПривіт\n";
        assert_eq!(ensure_webvtt(vtt), vtt);

        let twice = ensure_webvtt(&ensure_webvtt(vtt));
        assert_eq!(twice, vtt);
        assert_eq!(twice.matches("WEBVTT").count(), 1);
    }

    #[test]
    fn bom_is_stripped() {
        let raw = "\u{feff}WEBVTT\n\n00:00:01.000 --> 00:00:02.000\nHi\n";
        let out = ensure_webvtt(raw);
        assert!(out.starts_with("WEBVTT"));
        assert!(!out.contains('\u{feff}'));
        assert_eq!(out.matches("WEBVTT").count(), 1);
    }

    #[test]
    fn empty_body_still_yields_header() {
        assert_eq!(ensure_webvtt(""), "WEBVTT\n\n");
        assert_eq!(ensure_webvtt("   \n"), "WEBVTT\n\n");
    }

    #[test]
    fn subtitle_url_validation() {
        assert!(validate_subtitle_url("file:///etc/passwd").is_err());
        assert_eq!(
            validate_subtitle_url("file:///etc/passwd").unwrap_err(),
            "unsupported subtitle url scheme"
        );
        assert!(validate_subtitle_url("ftp://example.com/x.vtt").is_err());
        assert!(validate_subtitle_url("data:text/vtt,WEBVTT").is_err());
        assert!(validate_subtitle_url("not a url").is_err());

        let ok = validate_subtitle_url("https://cdn.example.com/sub/x.vtt").expect("https allowed");
        assert_eq!(ok.scheme(), "https");
        assert_eq!(ok.host_str(), Some("cdn.example.com"));

        let http = validate_subtitle_url("  http://cdn.example.com/x.srt  ").expect("http allowed");
        assert_eq!(http.scheme(), "http");
    }
}

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::{parse_linux_battery_fields, resolve_appimage_path};

    #[test]
    fn test_parse_linux_battery_fields() {
        let discharging = parse_linux_battery_fields("28\n", "Discharging\n").unwrap();
        assert!((discharging.level - 0.28).abs() < 1e-6);
        assert!(!discharging.charging);

        let charging = parse_linux_battery_fields("100", "Full").unwrap();
        assert!((charging.level - 1.0).abs() < 1e-6);
        assert!(charging.charging);

        assert!(parse_linux_battery_fields("invalid", "Discharging").is_none());
    }

    #[test]
    fn test_resolve_appimage_path() {
        assert_eq!(resolve_appimage_path(None), None);
        assert_eq!(resolve_appimage_path(Some("   ")), None);
        assert_eq!(
            resolve_appimage_path(Some("/non/existent/RDX.AppImage")),
            None
        );

        let exe = std::env::current_exe().unwrap();
        let resolved = resolve_appimage_path(exe.to_str());
        assert_eq!(resolved, Some(exe));
    }
}
