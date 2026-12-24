use serde::{Deserialize, Serialize};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, LogicalSize, Manager, PhysicalPosition, PhysicalSize, State};

use crate::client::HttpClient;
use crate::downloader::{get_downloads_dir as resolve_downloads_dir, DownloadManager};
use crate::mirror::{MirrorManager, MirrorStatus};
use crate::parser::{EpisodeTab, MediaCard, MediaDetails, SearchItem, SeasonTab, StreamData};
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
    pub stream_cache: Arc<tokio::sync::RwLock<std::collections::HashMap<String, StreamData>>>,
    pub lazy_episode_urls: Arc<tokio::sync::RwLock<std::collections::HashMap<String, String>>>,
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
    use crate::parser::eneyida::{EneyidaParser, ENEYIDA_BASE};

    let mut items = state
        .storage
        .get_continue_watching(limit.unwrap_or(20))
        .map_err(|e| e.to_string())?;

    let mut healed_count = 0usize;
    for item in &mut items {
        if !item.poster_url.trim().is_empty() || !item.media_url.starts_with("http") {
            continue;
        }
        if healed_count >= 5 {
            break;
        }
        healed_count += 1;

        let poster = if item.media_url.contains("eneyida.") {
            match state
                .client
                .get_html(&item.media_url, Some(ENEYIDA_BASE))
                .await
            {
                Ok(html) => EneyidaParser::extract_poster_from_html(&html, ENEYIDA_BASE),
                Err(_) => String::new(),
            }
        } else {
            match fetch_provider_details(&state.client, &item.media_url).await {
                Ok((det, _, _)) => det.poster,
                Err(_) => String::new(),
            }
        };

        if !poster.trim().is_empty() {
            let _ = state
                .storage
                .heal_missing_poster(&item.media_id, &item.media_url, &poster);
            item.poster_url = poster;
        }
    }

    Ok(items)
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

    let sem = std::sync::Arc::new(tokio::sync::Semaphore::new(4));
    let mut set = tokio::task::JoinSet::new();

    for mut bm in pending {
        let client = state.client.clone();
        let permit_sem = sem.clone();
        set.spawn(async move {
            let _permit = permit_sem.acquire_owned().await.ok();
            let (det, _, _) = fetch_provider_details(&client, &bm.media_url).await.ok()?;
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

// ==================== Parser & Streaming Commands ====================

fn round_robin_mix(mut iters: Vec<std::vec::IntoIter<MediaCard>>) -> Vec<MediaCard> {
    let mut mixed = Vec::new();
    loop {
        let mut added = false;
        for it in &mut iters {
            if let Some(c) = it.next() {
                mixed.push(c);
                added = true;
            }
        }
        if !added {
            break;
        }
    }
    mixed
}

#[tauri::command]
pub async fn get_home_catalog(
    state: State<'_, AppState>,
    filter: Option<String>,
    genre: Option<String>,
    page: Option<u32>,
) -> Result<Vec<MediaCard>, String> {
    use crate::parser::eneyida::{EneyidaParser, ENEYIDA_BASE};
    use crate::parser::uafix::{UafixParser, UAFIX_BASE};
    use crate::parser::uaserials::{UaserialsParser, UASERIALS_BASE};

    let (
        en_res,
        uas_films,
        uas_series,
        uas_cartoons,
        uas_anime,
        uf_films,
        uf_series,
        uf_cartoons,
        uf_anime,
    ) = tokio::join!(
        EneyidaParser::get_catalog(
            &state.client,
            ENEYIDA_BASE,
            "new",
            genre.as_deref(),
            filter.as_deref(),
            page,
            None,
            None,
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            "films",
            None,
            filter.as_deref(),
            page
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            "series",
            None,
            filter.as_deref(),
            page
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            "cartoons",
            None,
            filter.as_deref(),
            page
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            "anime",
            None,
            filter.as_deref(),
            page
        ),
        UafixParser::get_catalog(
            &state.client,
            UAFIX_BASE,
            "films",
            None,
            filter.as_deref(),
            page
        ),
        UafixParser::get_catalog(
            &state.client,
            UAFIX_BASE,
            "series",
            None,
            filter.as_deref(),
            page
        ),
        UafixParser::get_catalog(
            &state.client,
            UAFIX_BASE,
            "cartoons",
            None,
            filter.as_deref(),
            page
        ),
        UafixParser::get_catalog(
            &state.client,
            UAFIX_BASE,
            "anime",
            None,
            filter.as_deref(),
            page
        )
    );

    if let Err(ref e) = en_res {
        eprintln!("[UDX] Eneyida home error: {}", e);
    }

    let uas_cards = round_robin_mix(vec![
        uas_films.unwrap_or_default().into_iter(),
        uas_series.unwrap_or_default().into_iter(),
        uas_cartoons.unwrap_or_default().into_iter(),
        uas_anime.unwrap_or_default().into_iter(),
    ]);
    let uf_cards = round_robin_mix(vec![
        uf_films.unwrap_or_default().into_iter(),
        uf_series.unwrap_or_default().into_iter(),
        uf_cartoons.unwrap_or_default().into_iter(),
        uf_anime.unwrap_or_default().into_iter(),
    ]);

    let combined = crate::parser::dedup::interleave_multi(vec![
        en_res.unwrap_or_default(),
        uas_cards,
        uf_cards,
    ]);

    if combined.is_empty() {
        return Err("Не вдалося завантажити каталог з джерел".to_string());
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
    year_from: Option<u32>,
    year_to: Option<u32>,
) -> Result<Vec<MediaCard>, String> {
    use crate::parser::anitube::{AnitubeParser, ANITUBE_BASE};
    use crate::parser::eneyida::{EneyidaParser, ENEYIDA_BASE};
    use crate::parser::uafix::{UafixParser, UAFIX_BASE};
    use crate::parser::uaserials::{UaserialsParser, UASERIALS_BASE};

    if year_from.is_some() || year_to.is_some() {
        return EneyidaParser::get_catalog(
            &state.client,
            ENEYIDA_BASE,
            &category,
            genre.as_deref(),
            filter.as_deref(),
            page,
            year_from,
            year_to,
        )
        .await;
    }

    let is_anime =
        category == "animation" || category == "anime" || genre.as_deref() == Some("animation");

    if is_anime {
        let (en_res, uas_res, uf_res, at_res) = tokio::join!(
            EneyidaParser::get_catalog(
                &state.client,
                ENEYIDA_BASE,
                &category,
                genre.as_deref(),
                filter.as_deref(),
                page,
                None,
                None,
            ),
            UaserialsParser::get_catalog(
                &state.client,
                UASERIALS_BASE,
                &category,
                genre.as_deref(),
                filter.as_deref(),
                page,
            ),
            UafixParser::get_catalog(
                &state.client,
                UAFIX_BASE,
                &category,
                genre.as_deref(),
                filter.as_deref(),
                page,
            ),
            AnitubeParser::get_catalog(&state.client, ANITUBE_BASE, page)
        );
        if let Err(ref e) = at_res {
            eprintln!("[UDX] AniTube category '{}' error: {}", category, e);
        }
        return Ok(crate::parser::dedup::interleave_multi(vec![
            en_res.unwrap_or_default(),
            uas_res.unwrap_or_default(),
            uf_res.unwrap_or_default(),
            at_res.unwrap_or_default(),
        ]));
    }

    let (en_res, uas_res, uf_res) = tokio::join!(
        EneyidaParser::get_catalog(
            &state.client,
            ENEYIDA_BASE,
            &category,
            genre.as_deref(),
            filter.as_deref(),
            page,
            None,
            None,
        ),
        UaserialsParser::get_catalog(
            &state.client,
            UASERIALS_BASE,
            &category,
            genre.as_deref(),
            filter.as_deref(),
            page,
        ),
        UafixParser::get_catalog(
            &state.client,
            UAFIX_BASE,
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
    if let Err(ref e) = uf_res {
        eprintln!("[UDX] UAFLIX category '{}' error: {}", category, e);
    }

    Ok(crate::parser::dedup::interleave_multi(vec![
        en_res.unwrap_or_default(),
        uas_res.unwrap_or_default(),
        uf_res.unwrap_or_default(),
    ]))
}

async fn search_all_providers(client: &HttpClient, query: &str) -> Vec<MediaCard> {
    use crate::parser::anitube::{AnitubeParser, ANITUBE_BASE};
    use crate::parser::eneyida::{EneyidaParser, ENEYIDA_BASE};
    use crate::parser::uafix::{UafixParser, UAFIX_BASE};
    use crate::parser::uaserials::{UaserialsParser, UASERIALS_BASE};

    let (en_res, uas_res, uf_res, at_res) = tokio::join!(
        EneyidaParser::search_media(client, ENEYIDA_BASE, query),
        UaserialsParser::search_media(client, UASERIALS_BASE, query),
        UafixParser::search_media(client, UAFIX_BASE, query),
        AnitubeParser::search_media(client, ANITUBE_BASE, query)
    );

    if let Err(ref e) = en_res {
        eprintln!("[UDX] Eneyida search '{}' error: {}", query, e);
    }
    if let Err(ref e) = uas_res {
        eprintln!("[UDX] UASerials search '{}' error: {}", query, e);
    }
    if let Err(ref e) = uf_res {
        eprintln!("[UDX] UAFLIX search '{}' error: {}", query, e);
    }
    if let Err(ref e) = at_res {
        eprintln!("[UDX] AniTube search '{}' error: {}", query, e);
    }

    crate::parser::dedup::interleave_multi(vec![
        en_res.unwrap_or_default(),
        uas_res.unwrap_or_default(),
        uf_res.unwrap_or_default(),
        at_res.unwrap_or_default(),
    ])
}

#[tauri::command]
pub async fn search_media(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<MediaCard>, String> {
    let raw_results = search_all_providers(&state.client, &query).await;
    let (mut results, strong_count) =
        crate::parser::dedup::filter_irrelevant_search_results(raw_results, &query);
    let mut best_results = results.clone();
    let mut best_strong = strong_count;

    // Fuzzy typo-tolerant fallback (e.g. "Ганстер" -> "гангстер", "Гарри Потер" -> "гаррі поттер").
    // Run it when the provider search has fewer than three relevant hits, not merely when the
    // raw (noisy) list is short.
    if strong_count < 3 && query.trim().chars().count() >= 3 {
        let corrections =
            crate::parser::fuzzy::suggest_typo_corrections(&state.client, &state.tmdb, &query)
                .await;
        if !corrections.is_empty() {
            for corr in &corrections {
                let extra = search_all_providers(&state.client, corr).await;
                if !extra.is_empty() {
                    results.extend(extra);
                }
            }
            results = crate::parser::dedup::deduplicate_cards(results);

            // Score the original query and each correction against the combined pool and keep
            // the interpretation with the most strong matches. This prevents a typo query from
            // returning dozens of unrelated titles just because its direct hits were weak.
            let mut candidates = Vec::with_capacity(corrections.len() + 1);
            candidates.push(query.clone());
            candidates.extend(corrections);
            for cand in candidates {
                let (filtered, cand_strong) =
                    crate::parser::dedup::filter_irrelevant_search_results(results.clone(), &cand);
                if cand_strong > best_strong {
                    best_strong = cand_strong;
                    best_results = filtered;
                }
            }
        }
    }

    Ok(best_results)
}

#[tauri::command]
pub async fn search_autocomplete(
    state: State<'_, AppState>,
    query: String,
) -> Result<Vec<SearchItem>, String> {
    use crate::parser::anitube::{AnitubeParser, ANITUBE_BASE};
    use crate::parser::eneyida::{EneyidaParser, ENEYIDA_BASE};
    use crate::parser::uafix::{UafixParser, UAFIX_BASE};
    use crate::parser::uaserials::{UaserialsParser, UASERIALS_BASE};

    let (en_res, uas_res, uf_res, at_res) = tokio::join!(
        EneyidaParser::search_autocomplete(&state.client, ENEYIDA_BASE, &query),
        UaserialsParser::search_autocomplete(&state.client, UASERIALS_BASE, &query),
        UafixParser::search_autocomplete(&state.client, UAFIX_BASE, &query),
        AnitubeParser::search_autocomplete(&state.client, ANITUBE_BASE, &query)
    );

    Ok(
        crate::parser::dedup::interleave_and_dedup_search_items_multi(
            vec![
                en_res.unwrap_or_default(),
                uas_res.unwrap_or_default(),
                uf_res.unwrap_or_default(),
                at_res.unwrap_or_default(),
            ],
            12,
        ),
    )
}

async fn fetch_provider_details(
    client: &HttpClient,
    url: &str,
) -> Result<
    (
        MediaDetails,
        std::collections::HashMap<String, StreamData>,
        std::collections::HashMap<String, String>,
    ),
    String,
> {
    use crate::parser::anitube::AnitubeParser;
    use crate::parser::eneyida::EneyidaParser;
    use crate::parser::uafix::UafixParser;
    use crate::parser::uaserials::UaserialsParser;

    if url.contains("uaserials.") {
        let (det, streams) = UaserialsParser::get_details_with_streams(client, url).await?;
        Ok((det, streams, std::collections::HashMap::new()))
    } else if url.contains("uafix.net") {
        UafixParser::get_details_with_streams(client, url).await
    } else if url.contains("anitube.in.ua") {
        AnitubeParser::get_details_with_streams(client, url).await
    } else {
        let (det, streams) = EneyidaParser::get_details_with_streams(client, url).await?;
        Ok((det, streams, std::collections::HashMap::new()))
    }
}

async fn resolve_lazy_stream(
    client: &HttpClient,
    payload: &str,
    referer_url: &str,
) -> Result<StreamData, String> {
    use crate::parser::anitube::AnitubeParser;
    use crate::parser::uafix::UafixParser;

    if let Some(rest) = payload.strip_prefix("page|") {
        if let Some((tab_str, ep_url)) = rest.split_once('|') {
            let tab_idx = tab_str.parse::<usize>().unwrap_or(0);
            return UafixParser::resolve_episode_page(client, ep_url, tab_idx).await;
        }
    } else if let Some(embed_url) = payload.strip_prefix("embed|") {
        return AnitubeParser::resolve_embed_url(client, embed_url, referer_url).await;
    }
    Err("Невідомий формат потоку".to_string())
}

fn extract_short_stream_key(key: &str) -> &str {
    if key.matches('|').count() >= 3 {
        key.split_once('|').map(|(_, rest)| rest).unwrap_or(key)
    } else {
        key
    }
}

fn provider_domain_hint(translator_id: &str) -> Option<&'static str> {
    if translator_id.starts_with("uafix:") {
        Some("uafix.")
    } else if translator_id.starts_with("anitube:") {
        Some("anitube.")
    } else if translator_id.starts_with("uas:") {
        Some("uaserials.")
    } else if translator_id.starts_with("eneyida:") {
        Some("eneyida.")
    } else {
        None
    }
}

fn resolve_provider_url_for_translator(
    storage: &Storage,
    referer_url: &str,
    translator_id: &str,
) -> String {
    let Some(hint) = provider_domain_hint(translator_id) else {
        return referer_url.to_string();
    };
    if referer_url.to_lowercase().contains(hint) {
        return referer_url.to_string();
    }
    if let Ok(alts) = storage.get_media_alt_urls(referer_url) {
        if let Some(found) = alts.into_iter().find(|u| u.to_lowercase().contains(hint)) {
            return found;
        }
    }
    referer_url.to_string()
}

async fn populate_provider_caches(
    state: &AppState,
    media_id: &str,
    streams_map: &std::collections::HashMap<String, StreamData>,
    lazy_urls: &std::collections::HashMap<String, String>,
) {
    if !streams_map.is_empty() {
        let mut cache = state.stream_cache.write().await;
        if cache.len() > 2000 {
            cache.clear();
        }
        for (k, v) in streams_map {
            let short = extract_short_stream_key(k);
            cache.insert(format!("{}|{}", media_id, short), v.clone());
        }
    }
    if !lazy_urls.is_empty() {
        let mut lazy = state.lazy_episode_urls.write().await;
        if lazy.len() > 4000 {
            lazy.clear();
        }
        for (k, v) in lazy_urls {
            let short = extract_short_stream_key(k);
            lazy.insert(format!("{}|{}", media_id, short), v.clone());
        }
    }
}

#[tauri::command]
pub async fn get_media_details(
    state: State<'_, AppState>,
    item_url: String,
    alt_urls: Option<Vec<String>>,
) -> Result<MediaDetails, String> {
    let mut effective_alts: Vec<String> = Vec::new();
    if let Some(alts) = alt_urls {
        for raw in alts {
            let trimmed = raw.trim();
            if !trimmed.is_empty()
                && trimmed != item_url
                && !effective_alts.iter().any(|u| u == trimmed)
            {
                effective_alts.push(trimmed.to_string());
                if effective_alts.len() >= 3 {
                    break;
                }
            }
        }
        if !effective_alts.is_empty() {
            let _ = state
                .storage
                .save_media_alt_urls(&item_url, &effective_alts);
        }
    }
    if effective_alts.is_empty() {
        if let Ok(saved_alts) = state.storage.get_media_alt_urls(&item_url) {
            for raw in saved_alts {
                let trimmed = raw.trim();
                if !trimmed.is_empty()
                    && trimmed != item_url
                    && !effective_alts.iter().any(|u| u == trimmed)
                {
                    effective_alts.push(trimmed.to_string());
                    if effective_alts.len() >= 3 {
                        break;
                    }
                }
            }
        }
    }

    // Fetch primary + alternative providers concurrently (capped at 4s per alt source)
    let mut join_set = tokio::task::JoinSet::new();
    for (idx, alt_url) in effective_alts.iter().cloned().enumerate() {
        let alt_client = Arc::clone(&state.client);
        join_set.spawn(async move {
            let res = tokio::time::timeout(
                std::time::Duration::from_secs(4),
                fetch_provider_details(&alt_client, &alt_url),
            )
            .await
            .ok()
            .and_then(|r| r.ok());
            (idx, res)
        });
    }

    let primary_fut = fetch_provider_details(&state.client, &item_url);
    let alts_fut = async {
        let mut collected = Vec::new();
        while let Some(res) = join_set.join_next().await {
            if let Ok((idx, Some(val))) = res {
                collected.push((idx, val));
            }
        }
        collected.sort_by_key(|(idx, _)| *idx);
        collected
    };

    let (primary_res, alt_results) = tokio::join!(primary_fut, alts_fut);
    let (mut details, mut all_streams, mut all_lazy) = primary_res?;

    fn merge_alt_provider_details(
        details: &mut MediaDetails,
        all_streams: &mut std::collections::HashMap<String, StreamData>,
        all_lazy: &mut std::collections::HashMap<String, String>,
        alt_det: MediaDetails,
        alt_streams: std::collections::HashMap<String, StreamData>,
        alt_lazy: std::collections::HashMap<String, String>,
    ) {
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
        let weak_poster =
            details.poster.trim().is_empty() || details.poster.to_lowercase().contains("uafix.");
        let better_poster =
            !alt_det.poster.trim().is_empty() && !alt_det.poster.to_lowercase().contains("uafix.");
        if weak_poster && better_poster {
            details.poster = alt_det.poster;
        }
        if details.high_res_poster.is_none() && alt_det.high_res_poster.is_some() {
            details.high_res_poster = alt_det.high_res_poster;
        }
        if details.orig_title.is_none() && alt_det.orig_title.is_some() {
            details.orig_title = alt_det.orig_title;
        }
        if details.imdb_rating.is_none() && alt_det.imdb_rating.is_some() {
            details.imdb_rating = alt_det.imdb_rating;
        }
        let is_seo_boilerplate = |s: &str| {
            let low = s.trim().to_lowercase();
            low.starts_with("дивитись нові серії")
                || low.starts_with("дивитися нові серії")
                || low.starts_with("дивитись онлайн")
                || low.starts_with("дивитися онлайн")
        };
        let weak_desc =
            details.description.trim().is_empty() || is_seo_boilerplate(&details.description);
        let better_desc =
            !alt_det.description.trim().is_empty() && !is_seo_boilerplate(&alt_det.description);
        if weak_desc && better_desc {
            details.description = alt_det.description;
        }
        if details.initial_streams.is_none() {
            details.initial_streams = alt_det.initial_streams;
        }
        all_streams.extend(alt_streams);
        all_lazy.extend(alt_lazy);
    }

    // Merge translators & streams across all linked provider URLs (Eneyida + UASerials + UAFLIX + AniTube)
    for (_, (alt_det, alt_streams, alt_lazy)) in alt_results {
        merge_alt_provider_details(
            &mut details,
            &mut all_streams,
            &mut all_lazy,
            alt_det,
            alt_streams,
            alt_lazy,
        );
    }

    // On-demand fallback if primary/known alts still yield zero playable streams (e.g. direct card without alt_urls)
    if details.translators.is_empty() || details.initial_streams.is_none() {
        let year_hint = details
            .info_table
            .iter()
            .find(|(k, _)| {
                let low = k.to_lowercase();
                low.contains("рік") || low.contains("дата") || low.contains("год")
            })
            .map(|(_, v)| v.trim().to_string())
            .filter(|v| !v.is_empty());

        let misc_info = match (&year_hint, &details.orig_title) {
            (Some(y), Some(o)) => format!("{} • {}", y, o),
            (Some(y), None) => y.clone(),
            (None, Some(o)) => o.clone(),
            (None, None) => String::new(),
        };

        let synthetic_card = MediaCard {
            id: details.id.clone(),
            url: details.url.clone(),
            title: details.title.clone(),
            poster: details.poster.clone(),
            entity_type: if details.seasons.is_empty() {
                "Фільм".to_string()
            } else {
                "Серіал".to_string()
            },
            series_info: None,
            misc_info,
            rating: details.imdb_rating.clone(),
            alt_urls: vec![],
        };

        let mut search_pool = Vec::new();
        if let Ok(found) = tokio::time::timeout(
            std::time::Duration::from_secs(4),
            search_all_providers(&state.client, &details.title),
        )
        .await
        {
            search_pool.extend(found);
        }
        if let Some(ref orig) = details.orig_title {
            if search_pool.is_empty() && !orig.trim().is_empty() {
                if let Ok(found) = tokio::time::timeout(
                    std::time::Duration::from_secs(4),
                    search_all_providers(&state.client, orig),
                )
                .await
                {
                    search_pool.extend(found);
                }
            }
        }

        if !search_pool.is_empty() {
            let mut combined = Vec::with_capacity(search_pool.len() + 1);
            combined.push(synthetic_card);
            combined.extend(search_pool);
            let deduped = crate::parser::dedup::deduplicate_cards(combined);
            if let Some(matched) = deduped.into_iter().find(|c| c.url == details.url) {
                let fallback_urls: Vec<String> = matched
                    .alt_urls
                    .into_iter()
                    .filter(|u| !u.is_empty() && *u != details.url && !effective_alts.contains(u))
                    .take(2)
                    .collect();

                if !fallback_urls.is_empty() {
                    let mut fb_join = tokio::task::JoinSet::new();
                    for (idx, alt_url) in fallback_urls.iter().cloned().enumerate() {
                        let alt_client = Arc::clone(&state.client);
                        fb_join.spawn(async move {
                            let res = tokio::time::timeout(
                                std::time::Duration::from_secs(4),
                                fetch_provider_details(&alt_client, &alt_url),
                            )
                            .await
                            .ok()
                            .and_then(|r| r.ok());
                            (idx, res)
                        });
                    }
                    let mut fb_results = Vec::new();
                    while let Some(res) = fb_join.join_next().await {
                        if let Ok((idx, Some(val))) = res {
                            fb_results.push((idx, val));
                        }
                    }
                    fb_results.sort_by_key(|(idx, _)| *idx);
                    for (_, (alt_det, alt_streams, alt_lazy)) in fb_results {
                        merge_alt_provider_details(
                            &mut details,
                            &mut all_streams,
                            &mut all_lazy,
                            alt_det,
                            alt_streams,
                            alt_lazy,
                        );
                    }
                    effective_alts.extend(fallback_urls);
                    effective_alts.truncate(3);
                    let _ = state
                        .storage
                        .save_media_alt_urls(&item_url, &effective_alts);
                }
            }
        }
    }

    crate::parser::dedup::disambiguate_translator_names(&mut details.translators);

    if !details.poster.trim().is_empty() {
        let _ = state
            .storage
            .heal_missing_poster(&details.id, &details.url, &details.poster);
        for alt_url in &effective_alts {
            let _ = state
                .storage
                .heal_missing_poster("", alt_url, &details.poster);
        }
        let _ = state
            .storage
            .heal_uafix_poster_by_title(&details.title, &details.poster);
    }

    populate_provider_caches(&state, &details.id, &all_streams, &all_lazy).await;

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
    is_series: bool,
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

    let target_url = resolve_provider_url_for_translator(&state.storage, &referer_url, &tid);

    let lazy_payload = {
        let lazy = state.lazy_episode_urls.read().await;
        lazy.get(&full_key)
            .or_else(|| lazy.get(&short_key))
            .cloned()
    };
    if let Some(payload) = lazy_payload {
        if let Ok(resolved) = resolve_lazy_stream(&state.client, &payload, &target_url).await {
            {
                let mut cache = state.stream_cache.write().await;
                cache.insert(full_key.clone(), resolved.clone());
            }
            let mut wrapped = resolved;
            crate::stream_proxy::wrap_stream_data(&mut wrapped);
            return Ok(wrapped);
        }
    }

    // Cache miss (e.g. direct resume from history): fetch target provider details and populate cache
    if let Ok((det, streams_map, lazy_urls)) =
        fetch_provider_details(&state.client, &target_url).await
    {
        populate_provider_caches(&state, &media_id, &streams_map, &lazy_urls).await;
        if let Some((_, found)) = streams_map
            .iter()
            .find(|(k, _)| extract_short_stream_key(k) == short_key)
        {
            let mut wrapped = found.clone();
            crate::stream_proxy::wrap_stream_data(&mut wrapped);
            return Ok(wrapped);
        }
        if let Some((_, payload)) = lazy_urls
            .iter()
            .find(|(k, _)| extract_short_stream_key(k) == short_key)
        {
            if let Ok(resolved) = resolve_lazy_stream(&state.client, payload, &target_url).await {
                let mut wrapped = resolved.clone();
                crate::stream_proxy::wrap_stream_data(&mut wrapped);
                let mut cache = state.stream_cache.write().await;
                cache.insert(full_key, resolved);
                return Ok(wrapped);
            }
        }
        if let Some(found) = det.initial_streams.as_ref().filter(|_| !is_series) {
            let mut wrapped = found.clone();
            crate::stream_proxy::wrap_stream_data(&mut wrapped);
            return Ok(wrapped);
        }
    }

    if is_series {
        Err("Ця серія ще недоступна для обраного перекладу".to_string())
    } else {
        Err("Потоки відтворення недоступні для обраного перекладу".to_string())
    }
}

fn collect_keyed_episodes<V: Clone>(
    map: &std::collections::HashMap<String, V>,
    prefix: &str,
) -> Vec<(i32, i32, V)> {
    let mut entries = Vec::new();
    for (k, v) in map {
        if let Some(rest) = k.strip_prefix(prefix) {
            let mut parts = rest.split('|');
            if let (Some(s_str), Some(e_str), None) = (parts.next(), parts.next(), parts.next()) {
                if let (Ok(s_num), Ok(e_num)) = (s_str.parse::<i32>(), e_str.parse::<i32>()) {
                    entries.push((s_num, e_num, v.clone()));
                }
            }
        }
    }
    entries
}

fn build_tabs_from_entries<V>(entries: &[(i32, i32, V)]) -> (Vec<SeasonTab>, Vec<EpisodeTab>) {
    let mut seasons = Vec::new();
    let mut seen_seasons = std::collections::HashSet::new();
    let mut episodes = Vec::with_capacity(entries.len());

    for (s_num, e_num, _) in entries {
        if seen_seasons.insert(*s_num) {
            seasons.push(SeasonTab {
                id: s_num.to_string(),
                title: format!("{} сезон", s_num),
            });
        }
        episodes.push(EpisodeTab {
            season_id: s_num.to_string(),
            episode_id: e_num.to_string(),
            title: format!("Серія {}", e_num),
        });
    }

    (seasons, episodes)
}

fn collect_sorted_by_translator<V: Clone>(
    map: &std::collections::HashMap<String, V>,
    media_id: &str,
    translator_id: &str,
) -> Vec<(i32, i32, V)> {
    let full_prefix = format!("{}|{}|", media_id, translator_id);
    let mut entries = collect_keyed_episodes(map, &full_prefix);
    if entries.is_empty() {
        let short_prefix = format!("{}|", translator_id);
        entries = collect_keyed_episodes(map, &short_prefix);
    }
    entries.sort_by_key(|(s, e, _)| (*s, *e));
    entries.dedup_by(|a, b| a.0 == b.0 && a.1 == b.1);
    entries
}

fn build_episodes_from_cache(
    cache: &std::collections::HashMap<String, StreamData>,
    media_id: &str,
    translator_id: &str,
) -> Option<EpisodesData> {
    let entries = collect_sorted_by_translator(cache, media_id, translator_id);
    if entries.is_empty() {
        return None;
    }
    let (seasons, episodes) = build_tabs_from_entries(&entries);
    let first_stream = entries.into_iter().next().map(|(_, _, stream)| stream);

    Some(EpisodesData {
        seasons,
        episodes,
        stream_data: first_stream,
    })
}

#[tauri::command]
pub async fn get_episodes(
    state: State<'_, AppState>,
    media_id: String,
    translator_id: String,
    referer_url: String,
) -> Result<EpisodesData, String> {
    let target_url =
        resolve_provider_url_for_translator(&state.storage, &referer_url, &translator_id);

    let cached_entries = {
        let cache = state.stream_cache.read().await;
        collect_sorted_by_translator(&cache, &media_id, &translator_id)
    };
    let lazy_entries = {
        let lazy = state.lazy_episode_urls.read().await;
        collect_sorted_by_translator(&lazy, &media_id, &translator_id)
    };

    if lazy_entries.len() > cached_entries.len() {
        let (seasons, episodes) = build_tabs_from_entries(&lazy_entries);
        let (first_s, first_e, ref first_payload) = lazy_entries[0];
        let mut first_stream = cached_entries
            .iter()
            .find(|(s, e, _)| *s == first_s && *e == first_e)
            .map(|(_, _, st)| st.clone());
        if first_stream.is_none() {
            first_stream = resolve_lazy_stream(&state.client, first_payload, &target_url)
                .await
                .ok();
            if let Some(ref stream) = first_stream {
                let mut cache = state.stream_cache.write().await;
                cache.insert(
                    format!("{}|{}|{}|{}", media_id, translator_id, first_s, first_e),
                    stream.clone(),
                );
            }
        }
        if let Some(ref mut s) = first_stream {
            crate::stream_proxy::wrap_stream_data(s);
        }
        return Ok(EpisodesData {
            seasons,
            episodes,
            stream_data: first_stream,
        });
    }

    if !cached_entries.is_empty() {
        let (seasons, episodes) = build_tabs_from_entries(&cached_entries);
        let mut first_stream = cached_entries.into_iter().next().map(|(_, _, s)| s);
        if let Some(ref mut s) = first_stream {
            crate::stream_proxy::wrap_stream_data(s);
        }
        return Ok(EpisodesData {
            seasons,
            episodes,
            stream_data: first_stream,
        });
    }

    let (det, streams_map, lazy_urls) = fetch_provider_details(&state.client, &target_url).await?;
    populate_provider_caches(&state, &media_id, &streams_map, &lazy_urls).await;

    let fetched_cached = collect_sorted_by_translator(&streams_map, &det.id, &translator_id);
    let fetched_lazy = collect_sorted_by_translator(&lazy_urls, &det.id, &translator_id);

    if fetched_lazy.len() > fetched_cached.len() {
        let (seasons, episodes) = build_tabs_from_entries(&fetched_lazy);
        let (first_s, first_e, ref first_payload) = fetched_lazy[0];
        let mut first_stream = fetched_cached
            .iter()
            .find(|(s, e, _)| *s == first_s && *e == first_e)
            .map(|(_, _, st)| st.clone());
        if first_stream.is_none() {
            first_stream = resolve_lazy_stream(&state.client, first_payload, &target_url)
                .await
                .ok();
            if let Some(ref stream) = first_stream {
                let mut cache = state.stream_cache.write().await;
                cache.insert(
                    format!("{}|{}|{}|{}", media_id, translator_id, first_s, first_e),
                    stream.clone(),
                );
            }
        }
        if let Some(ref mut s) = first_stream {
            crate::stream_proxy::wrap_stream_data(s);
        }
        return Ok(EpisodesData {
            seasons,
            episodes,
            stream_data: first_stream,
        });
    }

    if let Some(mut built) = build_episodes_from_cache(&streams_map, &det.id, &translator_id) {
        if let Some(ref mut s) = built.stream_data {
            crate::stream_proxy::wrap_stream_data(s);
        }
        return Ok(built);
    }

    let mut first_stream = streams_map
        .iter()
        .find(|(k, _)| extract_short_stream_key(k).starts_with(&format!("{}|", translator_id)))
        .map(|(_, v)| v.clone())
        .or(det.initial_streams);

    if let Some(ref mut s) = first_stream {
        crate::stream_proxy::wrap_stream_data(s);
    }

    Ok(EpisodesData {
        seasons: det.seasons,
        episodes: det.episodes,
        stream_data: first_stream,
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
    let tmdb_sem = std::sync::Arc::new(tokio::sync::Semaphore::new(8));
    let mut set = tokio::task::JoinSet::new();

    for item in items.into_iter().take(60) {
        let tmdb = state.tmdb.clone();
        let tmdb_permit_sem = tmdb_sem.clone();
        set.spawn(async move {
            let poster = {
                let _permit = tmdb_permit_sem.acquire_owned().await.ok();
                tmdb.get_poster(&item.title, item.year.as_deref()).await
            };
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
    let cache_key = format!(
        "tandem:{}:{}:{}:{}",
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
        let exclude_clone = exclude.clone();
        let expected_type = media_type.clone();

        join_set.spawn(async move {
            let mut results = search_all_providers(&client, &rec.title).await;
            if results.is_empty() {
                if let Some(ref orig) = rec.orig_title {
                    results = search_all_providers(&client, orig).await;
                }
            }

            let best = results.into_iter().find(|card| {
                if !exclude_clone.is_empty() && card.id == exclude_clone {
                    return false;
                }
                if let Some(ref exp_t) = expected_type {
                    let et_low = card.entity_type.to_lowercase();
                    let is_card_series = et_low.contains("серіал")
                        || et_low.contains("сериал")
                        || card.series_info.is_some()
                        || card.url.contains("/series/")
                        || (card.url.ends_with(".html")
                            && (card.url.contains("-s20") || card.url.contains("-s19")));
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

#[cfg(test)]
mod tests {
    use super::build_episodes_from_cache;
    use crate::parser::{StreamData, StreamQuality};
    use std::collections::HashMap;

    #[test]
    fn test_build_episodes_from_cache_filters_by_translator_and_sorts() {
        let mk_stream = |url: &str| StreamData {
            qualities: vec![StreamQuality {
                label: "1080p".to_string(),
                hls_url: Some(url.to_string()),
                mp4_url: None,
            }],
            subtitles: vec![],
            default_quality: "1080p".to_string(),
            thumbnails: None,
            is_premium: false,
            cdn_host: None,
            cdn_ping_ms: None,
        };

        let mut cache = HashMap::new();
        cache.insert(
            "en-100|eneyida:0|1|2".to_string(),
            mk_stream("https://a.test/en_s1e2.m3u8"),
        );
        cache.insert(
            "en-100|eneyida:0|1|1".to_string(),
            mk_stream("https://a.test/en_s1e1.m3u8"),
        );
        cache.insert(
            "en-100|uaserials:1|2|1".to_string(),
            mk_stream("https://b.test/ua_s2e1.m3u8"),
        );
        cache.insert(
            "en-100|uaserials:1|1|10".to_string(),
            mk_stream("https://b.test/ua_s1e10.m3u8"),
        );
        cache.insert(
            "en-100|uaserials:1|1|2".to_string(),
            mk_stream("https://b.test/ua_s1e2.m3u8"),
        );

        let ua_data = build_episodes_from_cache(&cache, "en-100", "uaserials:1").unwrap();
        assert_eq!(ua_data.seasons.len(), 2);
        assert_eq!(ua_data.seasons[0].id, "1");
        assert_eq!(ua_data.seasons[1].id, "2");
        assert_eq!(ua_data.episodes.len(), 3);
        assert_eq!(ua_data.episodes[0].season_id, "1");
        assert_eq!(ua_data.episodes[0].episode_id, "2");
        assert_eq!(ua_data.episodes[1].season_id, "1");
        assert_eq!(ua_data.episodes[1].episode_id, "10");
        assert_eq!(ua_data.episodes[2].season_id, "2");
        assert_eq!(ua_data.episodes[2].episode_id, "1");
        assert_eq!(
            ua_data.stream_data.unwrap().qualities[0].hls_url.as_deref(),
            Some("https://b.test/ua_s1e2.m3u8")
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn test_resolve_appimage_path() {
        assert_eq!(super::resolve_appimage_path(None), None);
        assert_eq!(super::resolve_appimage_path(Some("   ")), None);
        assert_eq!(
            super::resolve_appimage_path(Some("/non/existent/UDX.AppImage")),
            None
        );

        let exe = std::env::current_exe().unwrap();
        let resolved = super::resolve_appimage_path(exe.to_str());
        assert_eq!(resolved, Some(exe));
    }

    #[test]
    fn test_extract_short_stream_key_normalizes_alt_provider_keys() {
        assert_eq!(
            super::extract_short_stream_key("uf-harry|uafix:0|1|1"),
            "uafix:0|1|1"
        );
        assert_eq!(
            super::extract_short_stream_key("at-6085|anitube:2|1|5"),
            "anitube:2|1|5"
        );
        assert_eq!(
            super::extract_short_stream_key("eneyida:0|1|1"),
            "eneyida:0|1|1"
        );
        assert_eq!(super::extract_short_stream_key("uas:1|2|3"), "uas:1|2|3");
    }
}

/// Fetches a subtitle track in Rust and returns ready-to-use WebVTT text.
#[tauri::command]
pub async fn fetch_subtitle(
    state: State<'_, AppState>,
    url: String,
    referer: Option<String>,
) -> Result<String, String> {
    let target = kfdx_tauri_core::subtitle::validate_subtitle_url(&url)?;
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
        if len > kfdx_tauri_core::subtitle::MAX_SUBTITLE_BYTES as u64 {
            return Err(format!(
                "subtitle too large: {} bytes (limit {})",
                len,
                kfdx_tauri_core::subtitle::MAX_SUBTITLE_BYTES
            ));
        }
    }

    let bytes = response
        .bytes()
        .await
        .map_err(|e| format!("subtitle body read failed: {}", e))?;
    if bytes.len() > kfdx_tauri_core::subtitle::MAX_SUBTITLE_BYTES {
        return Err(format!(
            "subtitle too large: {} bytes (limit {})",
            bytes.len(),
            kfdx_tauri_core::subtitle::MAX_SUBTITLE_BYTES
        ));
    }

    let raw = match String::from_utf8(bytes.to_vec()) {
        Ok(text) => text,
        Err(err) => String::from_utf8_lossy(err.as_bytes()).into_owned(),
    };

    Ok(kfdx_tauri_core::subtitle::ensure_webvtt(&raw))
}

/// Returns native OS battery level & charging state for Eco-Mode (`auto_battery`).
#[tauri::command]
pub fn get_battery_status() -> Option<kfdx_tauri_core::battery::BatteryStatus> {
    kfdx_tauri_core::battery::read_battery_status()
}
