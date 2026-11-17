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
    LazyLock::new(|| Selector::parse(".movie-item, .short-item, article.short").unwrap());
static TITLE_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("a.movie-title, .movie-title a, .short-title a, a.short_title").unwrap());
static IMG_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".movie-img img, .short-img img, img").unwrap());
static SEASON_INFO_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".full-season").unwrap());
static H1_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("h1, .solototle").unwrap());
static DESC_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".full-text, .fdesc, meta[name=\"description\"]").unwrap());
static IFRAME_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("iframe[src]").unwrap());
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

            out.push(MediaCard {
                id,
                url,
                title,
                poster,
                entity_type: default_type.to_string(),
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
            "films" => "ua/filmy",
            "series" => "ua/seriesss",
            "cartoons" => "ua/cartoon",
            "animation" | "anime" => "ua/animeukr",
            _ => "ua/filmy",
        };
        let default_type = match category {
            "series" => "Серіал",
            "cartoons" => "Мультфільм",
            "animation" | "anime" => "Аніме",
            _ => "Фільм",
        };
        let mut url = format!("{}/{}/", base, cat_path);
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
                .select(&IMG_SEL)
                .next()
                .and_then(|img| img.value().attr("data-src").or_else(|| img.value().attr("src")))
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
            let news_id = ID_RE
                .captures(item_url)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().to_string())
                .or_else(|| {
                    PLAYLIST_AJAX_RE
                        .captures(&html)
                        .and_then(|c| c.get(1))
                        .map(|m| m.as_str().to_string())
                });

            if let Some(nid) = news_id {
                let ajax_url = format!("{}/engine/ajax/playlists.php?news_id={}&xfield=playlist", base, nid);
                if let Ok(ajax_html) = client.get_html(&ajax_url, Some(item_url)).await {
                    let ajax_items: Vec<(String, String)> = {
                        let ajax_doc = Html::parse_document(&ajax_html);
                        ajax_doc
                            .select(&PLAYLIST_ITEM_SEL)
                            .enumerate()
                            .filter_map(|(idx, li)| {
                                let file_url = li.value().attr("data-file")?;
                                let name = li.text().collect::<String>().trim().to_string();
                                let label = if name.is_empty() {
                                    format!("Озвучка {}", idx + 1)
                                } else {
                                    name
                                };
                                Some((Self::normalize_url(file_url, base), label))
                            })
                            .collect()
                    };

                    for (idx, (normalized, label)) in ajax_items.into_iter().enumerate() {
                        if let Ok(p_html) = client.get_html(&normalized, Some(item_url)).await {
                            if let Some(parsed) = parse_playerjs_html(&p_html, &format!("uakino_{}", idx), &label) {
                                if initial_streams.is_none() {
                                    initial_streams = parsed.default_stream;
                                }
                                translators.extend(parsed.translators);
                                if seasons.is_empty() {
                                    seasons = parsed.seasons;
                                }
                                if episodes.is_empty() {
                                    episodes = parsed.episodes;
                                }
                                streams_map.extend(parsed.streams_map);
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
}
