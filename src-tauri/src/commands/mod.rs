use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State, WebviewUrl, WebviewWindowBuilder};
use serde::{Deserialize, Serialize};

use crate::client::HttpClient;
use crate::downloader::{get_downloads_dir as resolve_downloads_dir, DownloadManager};
use crate::mirror::{MirrorManager, MirrorStatus, SmartRotationResult, PRESET_MIRRORS};
use crate::parser::{
    EpisodeTab, MediaCard, MediaDetails, RezkaParser, SearchItem, SeasonTab, StreamData,
};
use crate::storage::{AppSettings, Bookmark, DownloadItem, EpisodeProgress, Storage, WatchProgress};

pub struct AppState {
    pub storage: Arc<Storage>,
    pub client: Arc<HttpClient>,
    pub mpris: Arc<crate::mpris::MprisState>,
    pub downloader: Arc<DownloadManager>,
    pub tmdb: Arc<crate::tmdb::TmdbService>,
    pub discord: Arc<crate::discord_rpc::DiscordRpcState>,
    pub remote: Arc<crate::remote::RemoteControlState>,
    pub stream_cache: Arc<tokio::sync::RwLock<std::collections::HashMap<String, StreamData>>>,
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
pub async fn update_settings(state: State<'_, AppState>, settings: AppSettings) -> Result<(), String> {
    state.client.set_proxy(Some(&settings.proxy_url));
    if !settings.discord_rpc {
        state.discord.disconnect();
    }
    state.storage.update_settings(&settings).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn save_watch_progress(state: State<'_, AppState>, progress: WatchProgress) -> Result<(), String> {
    state.storage.save_watch_progress(&progress).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_watch_progress(state: State<'_, AppState>, media_id: String) -> Result<Option<WatchProgress>, String> {
    state.storage.get_watch_progress(&media_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_continue_watching(state: State<'_, AppState>, limit: Option<usize>) -> Result<Vec<WatchProgress>, String> {
    state.storage.get_continue_watching(limit.unwrap_or(20)).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn delete_watch_progress(state: State<'_, AppState>, media_id: String) -> Result<bool, String> {
    state.storage.delete_watch_progress(&media_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_episode_progress(
    state: State<'_, AppState>,
    media_id: String,
) -> Result<Vec<EpisodeProgress>, String> {
    state.storage.get_episode_progress(&media_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn toggle_bookmark(state: State<'_, AppState>, bookmark: Bookmark) -> Result<bool, String> {
    state.storage.toggle_bookmark(&bookmark).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn get_bookmarks(state: State<'_, AppState>, category: Option<String>) -> Result<Vec<Bookmark>, String> {
    state.storage.get_bookmarks(category.as_deref()).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn is_bookmarked(state: State<'_, AppState>, media_id: String) -> Result<Option<String>, String> {
    state.storage.is_bookmarked(&media_id).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn check_pending_bookmark_releases(state: State<'_, AppState>) -> Result<Vec<Bookmark>, String> {
    let pending = state
        .storage
        .get_pending_release_bookmarks()
        .map_err(|e| e.to_string())?;
    if pending.is_empty() {
        return Ok(vec![]);
    }

    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
    let mut set = tokio::task::JoinSet::new();

    for mut bm in pending {
        let client = state.client.clone();
        let permit_sem = sem.clone();
        set.spawn(async move {
            let _permit = permit_sem.acquire_owned().await.ok();
            let (det, _) = fetch_provider_details(&client, &bm.media_url).await.ok()?;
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
pub async fn resume_all_downloads(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.downloader.resume_all(app)
}

#[tauri::command]
pub async fn clear_completed_downloads(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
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
            let target = if p.is_dir() { p } else { p.parent().unwrap_or(p) };
            let _ = std::process::Command::new("explorer")
                .arg(target)
                .spawn();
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
            let target = if p.is_dir() { p } else { p.parent().unwrap_or(p) };
            let _ = std::process::Command::new("open")
                .arg(target)
                .spawn();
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
        let _ = std::process::Command::new("xdg-open")
            .arg(target)
            .spawn();
        return Ok(());
    }

    #[allow(unreachable_code)]
    Ok(())
}

#[tauri::command]
pub async fn open_url(url: String) -> Result<(), String> {
    #[cfg(target_os = "windows")]
    {
        std::process::Command::new("cmd")
            .args(["/c", "start", "", &url])
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    {
        std::process::Command::new("open")
            .arg(&url)
            .spawn()
            .map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "linux")]
    {
        std::process::Command::new("xdg-open")
            .arg(&url)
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
        if let Some(appimage_path) = resolve_appimage_path(std::env::var("APPIMAGE").ok().as_deref()) {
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
pub async fn check_mirror_status(state: State<'_, AppState>, mirror_url: String) -> Result<MirrorStatus, String> {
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
pub async fn set_active_mirror(state: State<'_, AppState>, mirror_url: String) -> Result<(), String> {
    let mut settings = state.storage.get_settings().map_err(|e| e.to_string())?;
    settings.active_mirror = MirrorManager::normalize_url(&mirror_url);
    state.storage.update_settings(&settings).map_err(|e| e.to_string())
}

/// Pulls cookies out of the captcha bridge webview for `url` and mirrors them
/// into the persistent cookie store so `HttpClient` reuses the solved session.
fn harvest_captcha_cookies(app_handle: &AppHandle, url: &url::Url) {
    use tauri::Emitter;

    let app = app_handle.clone();
    let url = url.clone();

    // `cookies_for_url` blocks on the platform cookie store and can deadlock if
    // called from a webview event handler (notably on Windows WebView2), so run
    // it on a dedicated thread.
    std::thread::spawn(move || {
        let Some(window) = app.get_webview_window("captcha_bridge") else {
            return;
        };

        let cookies = window
            .cookies_for_url(url.clone())
            .or_else(|_| window.cookies())
            .unwrap_or_default();

        if cookies.is_empty() {
            return;
        }

        let guard = app.state::<AppState>();
        let store = guard.client.cookie_store();

        let mut harvested: Vec<(String, String, String)> = Vec::with_capacity(cookies.len());
        for cookie in &cookies {
            let domain = cookie
                .domain()
                .unwrap_or_else(|| url.host_str().unwrap_or_default())
                .trim_start_matches('.')
                .to_string();
            if domain.is_empty() || cookie.name().is_empty() {
                continue;
            }
            harvested.push((
                domain,
                cookie.name().to_string(),
                cookie.value().to_string(),
            ));
        }

        if harvested.is_empty() {
            return;
        }

        store.set_cookies(&harvested);
        // Persist by domain so the frontend can invalidate/refresh its state.
        let mut domains: Vec<String> = harvested.iter().map(|(d, _, _)| d.clone()).collect();
        domains.sort();
        domains.dedup();
        for domain in domains {
            let _ = app.emit("captcha-cookies-updated", domain);
        }
    });
}

#[tauri::command]
pub async fn open_captcha_window(app_handle: AppHandle, state: State<'_, AppState>, mirror_url: Option<String>) -> Result<(), String> {
    let target_url = if let Some(url) = mirror_url {
        url
    } else {
        state.storage.get_settings().map_err(|e| e.to_string())?.active_mirror
    };

    let parsed_url: url::Url = target_url.parse().map_err(|e: url::ParseError| e.to_string())?;
    let window_url = WebviewUrl::External(parsed_url);

    let handle_for_load = app_handle.clone();
    WebviewWindowBuilder::new(&app_handle, "captcha_bridge", window_url)
        .title("UDX — Перевірка захисту")
        .inner_size(860.0, 680.0)
        .resizable(true)
        // Allow every navigation (the challenge flow may bounce through
        // Cloudflare endpoints) and harvest cookies once a page settles.
        .on_navigation(|_url| true)
        .on_page_load(move |_window, payload| {
            if matches!(payload.event(), tauri::webview::PageLoadEvent::Finished) {
                harvest_captcha_cookies(&handle_for_load, payload.url());
            }
        })
        .build()
        .map_err(|e| format!("Failed to open captcha window: {}", e))?;

    Ok(())
}

// ==================== Parser & Streaming Commands ====================

#[allow(dead_code)]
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

fn is_uaserials_active(state: &AppState) -> bool {
    state
        .storage
        .get_settings()
        .map(|s| s.active_mirror.contains("uaserials."))
        .unwrap_or(false)
}

fn interleave_and_dedup(
    en_cards: Vec<MediaCard>,
    uas_cards: Vec<MediaCard>,
    uaserials_first: bool,
) -> Vec<MediaCard> {
    use crate::parser::dedup::deduplicate_cards;

    let (mut first, second) = if uaserials_first {
        (uas_cards, en_cards)
    } else {
        (en_cards, uas_cards)
    };
    first.extend(second);
    deduplicate_cards(first)
}

#[tauri::command]
pub async fn get_home_catalog(
    state: State<'_, AppState>,
    filter: Option<String>,
    genre: Option<String>,
    page: Option<u32>,
) -> Result<Vec<MediaCard>, String> {
    use crate::parser::eneyida::{EneyidaParser, ENEYIDA_BASE};
    use crate::parser::uaserials::{UaserialsParser, UASERIALS_BASE};

    let uaserials_first = is_uaserials_active(&state);
    let (en_res, uas_films, uas_series, uas_cartoons, uas_anime) = tokio::join!(
        EneyidaParser::get_catalog(
            &state.client,
            ENEYIDA_BASE,
            "new",
            genre.as_deref(),
            filter.as_deref(),
            page,
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            "films",
            None,
            filter.as_deref(),
            page,
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            "series",
            None,
            filter.as_deref(),
            page,
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            "cartoons",
            None,
            filter.as_deref(),
            page,
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            "anime",
            None,
            filter.as_deref(),
            page,
        )
    );

    if let Err(ref e) = en_res {
        eprintln!("[UDX] Eneyida home error: {}", e);
    }

    // Round-robin mix across UASerials categories so Home has films, series, cartoons, and anime
    let mut uas_iters = [
        uas_films.unwrap_or_default().into_iter(),
        uas_series.unwrap_or_default().into_iter(),
        uas_cartoons.unwrap_or_default().into_iter(),
        uas_anime.unwrap_or_default().into_iter(),
    ];
    let mut uas_cards = Vec::new();
    loop {
        let mut added = false;
        for it in &mut uas_iters {
            if let Some(c) = it.next() {
                uas_cards.push(c);
                added = true;
            }
        }
        if !added {
            break;
        }
    }

    let combined = interleave_and_dedup(
        en_res.unwrap_or_default(),
        uas_cards,
        uaserials_first,
    );

    if combined.is_empty() {
        return Err("Не вдалося завантажити каталог з Eneyida та UASerials".to_string());
    }

    Ok(combined)
}

#[tauri::command]
pub async fn get_category_catalog(
    state: State<'_, AppState>,
    category: String,
    genre: Option<String>,
    filter: Option<String>,
    page: Option<u32>,
) -> Result<Vec<MediaCard>, String> {
    use crate::parser::eneyida::{EneyidaParser, ENEYIDA_BASE};
    use crate::parser::uaserials::{UaserialsParser, UASERIALS_BASE};

    let uaserials_first = is_uaserials_active(&state);
    let (en_res, uas_res) = tokio::join!(
        EneyidaParser::get_catalog(
            &state.client,
            ENEYIDA_BASE,
            &category,
            genre.as_deref(),
            filter.as_deref(),
            page,
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            &category,
            genre.as_deref(),
            filter.as_deref(),
            page,
        )
    );

    if let Err(ref e) = en_res {
        eprintln!("[UDX] Eneyida category '{}' error: {}", category, e);
    }
    if let Err(ref e) = uas_res {
        eprintln!("[UDX] UASerials category '{}' error: {}", category, e);
    }

    Ok(interleave_and_dedup(
        en_res.unwrap_or_default(),
        uas_res.unwrap_or_default(),
        uaserials_first,
    ))
}

#[tauri::command]
pub async fn search_media(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<MediaCard>, String> {
    use crate::parser::eneyida::{EneyidaParser, ENEYIDA_BASE};
    use crate::parser::uaserials::{UaserialsParser, UASERIALS_BASE};

    let uaserials_first = is_uaserials_active(&state);
    let (en_res, uas_res) = tokio::join!(
        EneyidaParser::search_media(&state.client, ENEYIDA_BASE, &query),
        UaserialsParser::search_media(&state.client, UASERIALS_BASE, &query)
    );

    if let Err(ref e) = en_res {
        eprintln!("[UDX] Eneyida search '{}' error: {}", query, e);
    }
    if let Err(ref e) = uas_res {
        eprintln!("[UDX] UASerials search '{}' error: {}", query, e);
    }

    Ok(interleave_and_dedup(
        en_res.unwrap_or_default(),
        uas_res.unwrap_or_default(),
        uaserials_first,
    ))
}

#[tauri::command]
pub async fn search_autocomplete(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<SearchItem>, String> {
    use crate::parser::eneyida::{EneyidaParser, ENEYIDA_BASE};
    use crate::parser::uaserials::{UaserialsParser, UASERIALS_BASE};

    let (en_res, uas_res) = tokio::join!(
        EneyidaParser::search_autocomplete(&state.client, ENEYIDA_BASE, &query),
        UaserialsParser::search_autocomplete(&state.client, UASERIALS_BASE, &query)
    );

    let mut combined = en_res.unwrap_or_default();
    let mut seen_titles: std::collections::HashSet<String> = combined
        .iter()
        .map(|s| s.title.to_lowercase())
        .collect();

    if let Ok(uas_items) = uas_res {
        for item in uas_items {
            if seen_titles.insert(item.title.to_lowercase()) {
                combined.push(item);
            }
        }
    } else if let Err(ref e) = uas_res {
        eprintln!("[UDX] UASerials autocomplete '{}' error: {}", query, e);
    }

    Ok(combined.into_iter().take(10).collect())
}

async fn fetch_provider_details(
    client: &HttpClient,
    url: &str,
) -> Result<(MediaDetails, std::collections::HashMap<String, StreamData>), String> {
    use crate::parser::eneyida::EneyidaParser;
    use crate::parser::uaserials::UaserialsParser;

    if url.contains("uaserials.") {
        UaserialsParser::get_details_with_streams(client, url).await
    } else {
        EneyidaParser::get_details_with_streams(client, url).await
    }
}

#[tauri::command]
pub async fn get_media_details(
    state: State<'_, AppState>,
    item_url: String,
    alt_urls: Option<Vec<String>>,
) -> Result<MediaDetails, String> {
    let (mut details, mut all_streams) = fetch_provider_details(&state.client, &item_url).await?;

    // If this card was merged from both Eneyida & UASerials, fetch translators from alt_urls too
    if let Some(alts) = alt_urls {
        for alt_url in alts.into_iter().take(2) {
            if alt_url == item_url {
                continue;
            }
            if let Ok((alt_det, alt_streams)) = fetch_provider_details(&state.client, &alt_url).await {
                for mut tr in alt_det.translators {
                    tr.is_active = false;
                    if !details.translators.iter().any(|t| t.id == tr.id) {
                        details.translators.push(tr);
                    }
                }
                if details.seasons.is_empty() && !alt_det.seasons.is_empty() {
                    details.seasons = alt_det.seasons;
                }
                if details.episodes.is_empty() && !alt_det.episodes.is_empty() {
                    details.episodes = alt_det.episodes;
                }
                if details.initial_streams.is_none() {
                    details.initial_streams = alt_det.initial_streams;
                }
                all_streams.extend(alt_streams);
            }
        }
    }

    {
        let mut cache = state.stream_cache.write().await;
        if cache.len() > 2000 {
            cache.clear();
        }
        for (k, v) in all_streams {
            cache.insert(format!("{}|{}", details.id, k), v.clone());
            cache.insert(k, v);
        }
    }

    if let Some(ref mut s) = details.initial_streams {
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
    _is_series: bool,
    referer_url: String,
) -> Result<StreamData, String> {
    let tid = translator_id.unwrap_or_else(|| "eneyida:0".to_string());
    let s = season.unwrap_or(1);
    let e = episode.unwrap_or(1);

    let full_key = format!("{}|{}|{}|{}", media_id, tid, s, e);
    let short_key = format!("{}|{}|{}", tid, s, e);

    {
        let cache = state.stream_cache.read().await;
        if let Some(stream) = cache.get(&full_key).or_else(|| cache.get(&short_key)) {
            let mut wrapped = stream.clone();
            crate::stream_proxy::wrap_stream_data(&mut wrapped);
            return Ok(wrapped);
        }
    }

    // Cache miss (e.g. direct resume from history): fetch details and populate cache
    if let Ok((det, streams_map)) = fetch_provider_details(&state.client, &referer_url).await {
        let mut cache = state.stream_cache.write().await;
        for (k, v) in &streams_map {
            cache.insert(format!("{}|{}", det.id, k), v.clone());
            cache.insert(k.clone(), v.clone());
        }
        if let Some(found) = streams_map.get(&short_key).or(det.initial_streams.as_ref()) {
            let mut wrapped = found.clone();
            crate::stream_proxy::wrap_stream_data(&mut wrapped);
            return Ok(wrapped);
        }
    }

    Err("Потоки відтворення недоступні для обраного перекладу".to_string())
}

#[tauri::command]
pub async fn get_episodes(
    state: State<'_, AppState>,
    media_id: String,
    translator_id: String,
    referer_url: String,
) -> Result<EpisodesData, String> {
    let (det, streams_map) = fetch_provider_details(&state.client, &referer_url).await?;
    {
        let mut cache = state.stream_cache.write().await;
        for (k, v) in &streams_map {
            cache.insert(format!("{}|{}", det.id, k), v.clone());
            cache.insert(k.clone(), v.clone());
        }
    }

    let mut first_stream = streams_map
        .iter()
        .find(|(k, _)| k.starts_with(&format!("{}|", translator_id)))
        .map(|(_, v)| v.clone())
        .or(det.initial_streams);

    if let Some(ref mut s) = first_stream {
        crate::stream_proxy::wrap_stream_data(s);
    }

    let _ = media_id;
    Ok(EpisodesData {
        seasons: det.seasons,
        episodes: det.episodes,
        stream_data: first_stream,
    })
}

#[tauri::command]
pub async fn select_fastest_cdn(state: State<'_, AppState>, stream_url: String) -> Result<(String, u64), String> {
    Ok(crate::cdn::CdnSelector::select_fastest_cdn(&state.client, &stream_url).await)
}

// ==================== Window & Player Helper Commands ====================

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
        let size = window.inner_size().unwrap_or_else(|_| PhysicalSize::new(1440, 900));
        let pos = window.outer_position().unwrap_or_else(|_| PhysicalPosition::new(100, 100));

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
                let _ = std::process::Command::new("niri").args(["msg", "action", "move-window-to-floating"]).status();
                let _ = std::process::Command::new("niri").args(["msg", "action", "set-window-width", "520"]).status();
                let _ = std::process::Command::new("niri").args(["msg", "action", "set-window-height", "292"]).status();
            }
        }
    } else {
        #[cfg(target_os = "linux")]
        {
            if std::env::var_os("NIRI_SOCKET").is_some() {
                let _ = std::process::Command::new("niri").args(["msg", "action", "move-window-to-tiling"]).status();
                let _ = std::process::Command::new("niri").args(["msg", "action", "reset-window-height"]).status();
            }
        }

        let _ = window.set_always_on_top(false);
        let _ = window.set_decorations(true);
        let _ = window.set_min_size(Some(LogicalSize::new(960.0, 600.0)));

        let saved = get_saved_window_state().lock().ok().and_then(|mut g| g.take());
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
            if let (Ok(win_size), Ok(Some(monitor))) = (window.inner_size(), window.current_monitor()) {
                let mon_size = monitor.size();
                let is_currently_full = win_size.width >= mon_size.width.saturating_sub(2)
                    && win_size.height >= mon_size.height.saturating_sub(2);
                if enabled && !is_currently_full {
                    let _ = std::process::Command::new("niri")
                        .args(["msg", "action", "fullscreen-window"])
                        .status();
                } else if !enabled && is_currently_full {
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
    // Try mpv first, then vlc
    let mut mpv_cmd = std::process::Command::new("mpv");
    mpv_cmd.arg(&stream_url);
    mpv_cmd.arg("--ontop");
    if let Some(pos) = position_sec {
        if pos > 0.0 {
            mpv_cmd.arg(format!("--start={}", pos));
        }
    }
    if let Some(t) = title.as_deref() {
        mpv_cmd.arg(format!("--force-media-title={}", t));
    }

    if mpv_cmd.spawn().is_ok() {
        return Ok(());
    }

    let mut vlc_cmd = std::process::Command::new("vlc");
    vlc_cmd.arg(&stream_url);
    if let Some(pos) = position_sec {
        if pos > 0.0 {
            vlc_cmd.arg(format!("--start-time={}", pos as u64));
        }
    }
    if let Some(t) = title.as_deref() {
        vlc_cmd.arg(format!("--meta-title={}", t));
    }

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
    state.mpris.update(&app, title, artist, album, poster, duration_sec, position_sec, is_playing);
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
                        poster = RezkaParser::get_poster_from_page(&client, &mirror_clone, item_url).await;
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
        state.tmdb.cache_recommendations(cache_key, cards.clone()).await;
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
            if std::env::var(env_var).map(|v| !v.is_empty()).unwrap_or(false) {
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

#[cfg(all(test, target_os = "linux"))]
mod tests {
    use super::resolve_appimage_path;

    #[test]
    fn test_resolve_appimage_path() {
        assert_eq!(resolve_appimage_path(None), None);
        assert_eq!(resolve_appimage_path(Some("   ")), None);
        assert_eq!(resolve_appimage_path(Some("/non/existent/UDX.AppImage")), None);

        let exe = std::env::current_exe().unwrap();
        let resolved = resolve_appimage_path(exe.to_str());
        assert_eq!(resolved, Some(exe));
    }
}



