use std::collections::HashMap;
use std::sync::LazyLock;
use regex::Regex;
use scraper::{Html, Selector};

use crate::client::waf::WafClient;
use crate::parser::models::{
    EpisodeTab, FranchisePart, MediaCard, MediaDetails, SearchItem, SeasonTab, StreamData,
    Translator,
};
use crate::parser::playerjs::parse_playerjs_html;

pub const UAKINO_BASE: &str = "https://uakino.best";

static ITEM_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".movie-item:not(.swiper-slide), .short-item, article.short").unwrap());
static TITLE_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("a.movie-title, .movie-title a, .short-title a, a.short_title").unwrap());
static IMG_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".movie-img img, .short-img img, img").unwrap());
static DETAIL_POSTER_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".film-poster img, .fposter img, meta[property=\"og:image\"]").unwrap());
static SEASON_INFO_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".full-season").unwrap());
static H1_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("h1, .solototle").unwrap());
static DESC_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".full-text, .fdesc, meta[name=\"description\"]").unwrap());
static IFRAME_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("iframe[src]").unwrap());
static PLAYLIST_LIST_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".playlists-lists li[data-id]").unwrap());
static PLAYLIST_ITEM_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".playlists-videos li[data-file], li[data-file]").unwrap());
static ID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"/(\d+)-[^/]+\.html").unwrap());
static YEAR_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(19\d{2}|20\d{2})\b").unwrap());
static PLAYLIST_AJAX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"news_id\s*[:=]\s*['"]?(\d+)['"]?"#).unwrap());

pub struct UakinoParser;

impl UakinoParser {
    fn normalize_url(raw: &str, base_url: &str) -> String {
        let trimmed = raw.trim();
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            trimmed.to_string()
        } else if trimmed.starts_with("//") {
            format!("https:{}", trimmed)
        } else {
            format!("{}/{}", base_url.trim_end_matches('/'), trimmed.trim_start_matches('/'))
        }
    }

    pub fn parse_cards(html: &str, base_url: &str, default_type: &str) -> Vec<MediaCard> {
        let doc = Html::parse_document(html);
        let mut out = Vec::new();
        let mut seen = std::collections::HashSet::new();

        for el in doc.select(&ITEM_SEL) {
            let Some(title_el) = el.select(&TITLE_SEL).next() else {
                continue;
            };
            let title = title_el.text().collect::<String>().trim().to_string();
            if title.is_empty() {
                continue;
            }
            let Some(href) = title_el.value().attr("href") else {
                continue;
            };
            let url = Self::normalize_url(href, base_url);
            let id = ID_RE
                .captures(&url)
                .and_then(|c| c.get(1))
                .map(|m| format!("ua-{}", m.as_str()))
                .unwrap_or_else(|| url.clone());

            if !seen.insert(id.clone()) {
                continue;
            }

            let poster = el
                .select(&IMG_SEL)
                .next()
                .and_then(|img| img.value().attr("data-src").or_else(|| img.value().attr("src")))
                .map(|s| Self::normalize_url(s, base_url))
                .unwrap_or_default();

            let series_info = el
                .select(&SEASON_INFO_SEL)
                .next()
                .map(|s| s.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty());

            let text_blob = el.text().collect::<String>();
            let misc_info = YEAR_RE
                .find(&text_blob)
                .map(|m| m.as_str().to_string())
                .unwrap_or_default();

            let inferred_type = if url.contains("/seriesss/") {
                "Серіал"
            } else if url.contains("/cartoon/") {
                "Мультфільм"
            } else if url.contains("/animeukr/") {
                "Аніме"
            } else if url.contains("/filmy/") {
                "Фільм"
            } else {
                default_type
            };

            out.push(MediaCard {
                id,
                url,
                title,
                poster,
                entity_type: inferred_type.to_string(),
                series_info,
                misc_info,
                rating: None,
                alt_urls: vec![],
            });
        }
        out
    }

    pub async fn get_catalog(
        client: &WafClient,
        base_url: &str,
        category: &str,
        page: Option<u32>,
    ) -> Result<Vec<MediaCard>, String> {
        let base = base_url.trim_end_matches('/');
        let cat_path = match category {
            "new" | "home" => "",
            "films" => "filmy",
            "series" => "seriesss",
            "cartoons" => "cartoon",
            "animation" | "anime" => "animeukr",
            _ => "filmy",
        };
        let default_type = match category {
            "series" => "Серіал",
            "cartoons" => "Мультфільм",
            "animation" | "anime" => "Аніме",
            _ => "Фільм",
        };
        let mut url = if cat_path.is_empty() {
            format!("{}/", base)
        } else {
            format!("{}/{}/", base, cat_path)
        };
        if let Some(p) = page.filter(|&p| p > 1) {
            url.push_str(&format!("page/{}/", p));
        }
        let html = client.get_html(&url, None).await.map_err(|e| e.to_string())?;
        Ok(Self::parse_cards(&html, base, default_type))
    }

    pub async fn search_media(client: &WafClient, base_url: &str, query: &str) -> Result<Vec<MediaCard>, String> {
        let base = base_url.trim_end_matches('/');
        let url = format!("{}/index.php?do=search", base);
        let mut form = HashMap::new();
        form.insert("do".to_string(), "search".to_string());
        form.insert("subaction".to_string(), "search".to_string());
        form.insert("story".to_string(), query.trim().to_string());

        let html = client
            .post_form(&url, &form, Some(base))
            .await
            .map_err(|e| e.to_string())?;
        Ok(Self::parse_cards(&html, base, "Фільм"))
    }

    pub async fn search_autocomplete(client: &WafClient, base_url: &str, query: &str) -> Result<Vec<SearchItem>, String> {
        let cards = Self::search_media(client, base_url, query).await?;
        Ok(cards
            .into_iter()
            .take(8)
            .map(|c| SearchItem {
                title: c.title,
                orig_title: None,
                year: YEAR_RE.find(&c.misc_info).map(|m| m.as_str().to_string()),
                entity_type: Some(c.entity_type),
                rating: c.rating,
                url: c.url,
            })
            .collect())
    }

    pub async fn get_details_with_streams(
        client: &WafClient,
        item_url: &str,
    ) -> Result<(MediaDetails, HashMap<String, StreamData>), String> {
        let base = UAKINO_BASE;
        let html = client.get_html(item_url, Some(base)).await.map_err(|e| e.to_string())?;

        let (title, description, poster, player_url) = {
            let doc = Html::parse_document(&html);

            let title = doc
                .select(&H1_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Без назви".to_string());

            let description = doc
                .select(&DESC_SEL)
                .next()
                .map(|el| {
                    el.value()
                        .attr("content")
                        .map(|c| c.to_string())
                        .unwrap_or_else(|| el.text().collect::<String>())
                })
                .map(|s| s.trim().to_string())
                .unwrap_or_default();

            let poster = doc
                .select(&DETAIL_POSTER_SEL)
                .next()
                .and_then(|el| {
                    el.value()
                        .attr("content")
                        .or_else(|| el.value().attr("data-src"))
                        .or_else(|| el.value().attr("src"))
                })
                .map(|s| Self::normalize_url(s, base))
                .unwrap_or_default();

            let mut player_url: Option<String> = None;
            for ifr in doc.select(&IFRAME_SEL) {
                if let Some(src) = ifr.value().attr("src") {
                    let low = src.to_lowercase();
                    if low.contains("youtube") || low.contains("youtu.be") {
                        continue;
                    }
                    if low.contains("ashdi") || low.contains("tortuga") || low.contains("hdvbua") || low.contains("/vod/") || low.contains("/embed/") {
                        player_url = Some(Self::normalize_url(src, base));
                        break;
                    }
                }
            }

            (title, description, poster, player_url)
        };

        let mut translators: Vec<Translator> = Vec::new();
        let mut seasons: Vec<SeasonTab> = Vec::new();
        let mut episodes: Vec<EpisodeTab> = Vec::new();
        let mut initial_streams: Option<StreamData> = None;
        let mut streams_map: HashMap<String, StreamData> = HashMap::new();

        if let Some(p_url) = player_url {
            if let Ok(p_html) = client.get_html(&p_url, Some(item_url)).await {
                if let Some(parsed) = parse_playerjs_html(&p_html, "uakino", "UAKino (Українська)") {
                    translators = parsed.translators;
                    seasons = parsed.seasons;
                    episodes = parsed.episodes;
                    initial_streams = parsed.default_stream;
                    streams_map = parsed.streams_map;
                }
            }
        }

        // 2. If empty, try DLE AJAX playlists.php
        if translators.is_empty() {
            if let Some(playlist_groups) = Self::fetch_playlist_groups(client, item_url, Some(&html)).await {
                for (tr_idx, (tr_id, tr_name, ep_list)) in playlist_groups.iter().enumerate() {
                    translators.push(Translator {
                        id: tr_id.clone(),
                        name: tr_name.clone(),
                        language: Some("uk".to_string()),
                        is_active: tr_idx == 0,
                        is_premium: false,
                    });

                    if tr_idx == 0 && (ep_list.len() > 1 || ep_list.first().is_some_and(|(n, _)| n.to_lowercase().contains("сері"))) {
                        seasons = vec![SeasonTab {
                            id: "1".to_string(),
                            title: "Сезон 1".to_string(),
                        }];
                        episodes = ep_list
                            .iter()
                            .enumerate()
                            .map(|(ep_idx, (ep_name, _))| EpisodeTab {
                                season_id: "1".to_string(),
                                episode_id: (ep_idx + 1).to_string(),
                                title: if ep_name.is_empty() {
                                    format!("Серія {}", ep_idx + 1)
                                } else {
                                    ep_name.clone()
                                },
                            })
                            .collect();
                    }

                    // Fetch Episode 1 for each translator so details & translator switching are instant
                    if let Some((_, first_file_url)) = ep_list.first() {
                        if let Ok(p_html) = client.get_html(first_file_url, Some(item_url)).await {
                            if let Some(parsed) = parse_playerjs_html(&p_html, tr_id, tr_name) {
                                if let Some(stream) = parsed.default_stream {
                                    if initial_streams.is_none() {
                                        initial_streams = Some(stream.clone());
                                    }
                                    streams_map.insert(format!("{}|1|1", tr_id), stream);
                                }
                            }
                        }
                    }
                }
            }
        }

        let media_id = ID_RE
            .captures(item_url)
            .and_then(|c| c.get(1))
            .map(|m| format!("ua-{}", m.as_str()))
            .unwrap_or_else(|| item_url.to_string());

        let details = MediaDetails {
            id: media_id,
            url: item_url.to_string(),
            title,
            orig_title: None,
            poster,
            high_res_poster: None,
            imdb_rating: None,
            kp_rating: None,
            description,
            info_table: vec![],
            translators,
            seasons,
            episodes,
            initial_streams,
            related: vec![],
            franchise: Vec::<FranchisePart>::new(),
        };

        Ok((details, streams_map))
    }

    async fn fetch_playlist_groups(
        client: &WafClient,
        item_url: &str,
        page_html: Option<&str>,
    ) -> Option<Vec<(String, String, Vec<(String, String)>)>> {
        let base = UAKINO_BASE;
        let news_id = ID_RE
            .captures(item_url)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str().to_string())
            .or_else(|| {
                page_html.and_then(|h| {
                    PLAYLIST_AJAX_RE
                        .captures(h)
                        .and_then(|c| c.get(1))
                        .map(|m| m.as_str().to_string())
                })
            })?;

        let ajax_url = format!("{}/engine/ajax/playlists.php?news_id={}&xfield=playlist", base, news_id);
        let ajax_raw = client.get_ajax(&ajax_url, Some(item_url)).await.ok()?;
        let groups = Self::parse_playlists_response(&ajax_raw, base);
        if groups.is_empty() {
            None
        } else {
            Some(groups)
        }
    }

    /// Parses UAKino `playlists.php` JSON (`{"success":true,"response":"..."}`) or raw HTML
    /// into `(translator_id, translator_name, Vec<(episode_name, normalized_player_url)>)`.
    pub fn parse_playlists_response(
        ajax_raw: &str,
        base_url: &str,
    ) -> Vec<(String, String, Vec<(String, String)>)> {
        let trimmed = ajax_raw.trim();
        let html_owned: String;
        let html = if trimmed.starts_with('{') {
            if let Ok(val) = serde_json::from_str::<serde_json::Value>(trimmed) {
                html_owned = val["response"].as_str().unwrap_or("").to_string();
                html_owned.as_str()
            } else {
                trimmed
            }
        } else {
            trimmed
        };

        if html.is_empty() {
            return Vec::new();
        }

        let doc = Html::parse_document(html);
        let mut list_names: HashMap<String, String> = HashMap::new();
        for li in doc.select(&PLAYLIST_LIST_SEL) {
            if let Some(did) = li.value().attr("data-id") {
                let name = li.text().collect::<String>().trim().to_string();
                if !name.is_empty() {
                    list_names.insert(did.to_string(), name);
                }
            }
        }

        let mut order: Vec<String> = Vec::new();
        let mut names_by_id: HashMap<String, String> = HashMap::new();
        let mut eps_by_id: HashMap<String, Vec<(String, String)>> = HashMap::new();

        for (idx, li) in doc.select(&PLAYLIST_ITEM_SEL).enumerate() {
            let Some(file_url) = li.value().attr("data-file") else {
                continue;
            };
            let did = li
                .value()
                .attr("data-id")
                .map(|s| s.to_string())
                .unwrap_or_else(|| idx.to_string());
            let voice = li
                .value()
                .attr("data-voice")
                .map(|s| s.trim().to_string())
                .filter(|s| !s.is_empty())
                .or_else(|| list_names.get(&did).cloned())
                .unwrap_or_else(|| format!("Озвучка {}", order.len() + 1));

            let ep_name = li.text().collect::<String>().trim().to_string();
            let normalized = Self::normalize_url(file_url, base_url);

            if !eps_by_id.contains_key(&did) {
                order.push(did.clone());
                names_by_id.insert(did.clone(), voice);
            }
            eps_by_id.entry(did).or_default().push((ep_name, normalized));
        }

        order
            .into_iter()
            .filter_map(|did| {
                let name = names_by_id.remove(&did)?;
                let eps = eps_by_id.remove(&did)?;
                Some((format!("uakino_{}", did), name, eps))
            })
            .collect()
    }

    /// Fetches a single episode stream on demand (used by `get_stream` on cache miss).
    pub async fn get_episode_stream(
        client: &WafClient,
        item_url: &str,
        translator_id: &str,
        episode: i32,
    ) -> Option<StreamData> {
        let groups = Self::fetch_playlist_groups(client, item_url, None).await?;
        let ep_idx = (episode.max(1) - 1) as usize;
        let (_, tr_name, eps) = groups
            .iter()
            .find(|(tid, _, _)| tid == translator_id)
            .or_else(|| groups.first())?;
        let (_, file_url) = eps.get(ep_idx).or_else(|| eps.first())?;
        let p_html = client.get_html(file_url, Some(item_url)).await.ok()?;
        let parsed = parse_playerjs_html(&p_html, translator_id, tr_name)?;
        parsed.default_stream
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_uakino_cards_and_type_inference() {
        let html = r#"
        <div class="swiper-slide movie-item">
            <a class="movie-title" href="/filmy/genre_adventure/33715-odisseja.html">Одіссея</a>
        </div>
        <div class="movie-item short-item">
            <div class="movie-img-1">
                <img alt="Одіссея" src="/uploads/mini/custom-film/43/bf339ceecd577e6cc74b2f102ee493.jpg"/>
            </div>
            <a class="movie-title" href="/filmy/genre_adventure/33715-odisseja.html">Одіссея</a>
            <div class="movie-desc"><a href="/find/year/2026/">2026</a></div>
        </div>
        <div class="movie-item">
            <div class="movie-img"><img data-src="/uploads/mini/s.jpg"/></div>
            <a class="movie-title" href="/seriesss/drama/12345-test-series.html">Тест Серіал</a>
            <div class="full-season">1 сезон 1-8 серія</div>
        </div>
        "#;

        let cards = UakinoParser::parse_cards(html, UAKINO_BASE, "Фільм");
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0].id, "ua-33715");
        assert_eq!(cards[0].entity_type, "Фільм");
        assert_eq!(cards[0].misc_info, "2026");
        assert_eq!(cards[1].id, "ua-12345");
        assert_eq!(cards[1].entity_type, "Серіал");
        assert_eq!(cards[1].series_info.as_deref(), Some("1 сезон 1-8 серія"));
    }

    #[tokio::test]
    #[ignore]
    async fn live_uakino_catalog_and_details() {
        let cookie_path = std::env::temp_dir().join("udx_test_uakino_cookies.json");
        let store = std::sync::Arc::new(crate::client::PersistentCookieStore::new(Some(cookie_path)));
        let http = std::sync::Arc::new(crate::client::HttpClient::new(store.clone(), None).unwrap());
        let waf = WafClient::new(store, None, http).unwrap();

        let home_cards = UakinoParser::get_catalog(&waf, UAKINO_BASE, "new", None).await.unwrap();
        println!("HOME CARDS: {}", home_cards.len());
        for c in home_cards.iter().take(5) {
            println!("  - {} [{}] {}", c.title, c.entity_type, c.url);
        }
        assert!(!home_cards.is_empty(), "Expected UAKino home cards");

        let film_cards = UakinoParser::get_catalog(&waf, UAKINO_BASE, "films", None).await.unwrap();
        println!("FILM CARDS: {}", film_cards.len());
        assert!(!film_cards.is_empty(), "Expected UAKino film cards");

        let first = &film_cards[0];
        let (details, streams) = UakinoParser::get_details_with_streams(&waf, &first.url).await.unwrap();
        println!(
            "DETAILS: {} | translators: {} | streams: {} | initial: {}",
            details.title,
            details.translators.len(),
            streams.len(),
            details.initial_streams.is_some()
        );

        let db_url = "https://uakino.best/animeukr/anime-series/36629-dragon-bol-super-birus-1-sezon.html";
        let (db_det, db_streams) = UakinoParser::get_details_with_streams(&waf, db_url).await.unwrap();
        println!(
            "DRAGON BALL: {} | poster={} | translators={} | seasons={} | episodes={} | streams={} | initial={}",
            db_det.title,
            db_det.poster,
            db_det.translators.len(),
            db_det.seasons.len(),
            db_det.episodes.len(),
            db_streams.len(),
            db_det.initial_streams.is_some()
        );
        assert!(!db_det.poster.contains("custom-news-side"), "Poster must not be sidebar card");
        assert!(!db_det.translators.is_empty(), "Expected translators for Dragon Ball");
        assert!(!db_det.episodes.is_empty(), "Expected episodes for Dragon Ball");
        assert!(db_det.initial_streams.is_some(), "Expected initial_streams for Dragon Ball");

        let ep2 = UakinoParser::get_episode_stream(&waf, db_url, &db_det.translators[0].id, 2).await;
        assert!(ep2.is_some(), "Expected episode 2 stream on demand");

        // Also test a known series from home_cards
        if let Some(series_card) = home_cards.iter().find(|c| c.url.contains("/seriesss/")) {
            let (s_det, s_streams) = UakinoParser::get_details_with_streams(&waf, &series_card.url).await.unwrap();
            println!(
                "SERIES DETAILS: {} | translators={} | seasons={} | episodes={} | streams={}",
                s_det.title,
                s_det.translators.len(),
                s_det.seasons.len(),
                s_det.episodes.len(),
                s_streams.len()
            );
            assert!(!s_det.translators.is_empty(), "Expected translators for series");
        }
    }
}
