use regex::Regex;
use scraper::{Html, Selector};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::sync::LazyLock;

use crate::client::HttpClient;
use crate::parser::models::{
    EpisodeTab, FranchisePart, MediaCard, MediaDetails, SearchItem, SeasonTab, StreamData,
    Translator,
};
use crate::parser::playerjs::parse_playerjs_html;

pub const UAFIX_BASE: &str = "https://uafix.net";

static VIDEO_ITEM_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".video-item").unwrap());
static VI_IMG_LINK_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("a.vi-img").unwrap());
static VI_TITLE_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".vi-title").unwrap());
static IMG_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("img").unwrap());

static SRES_WRAP_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("a.sres-wrap").unwrap());
static SRES_IMG_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".sres-img img").unwrap());
static SRES_TITLE_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".sres-text h2").unwrap());
static SRES_DESC_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".sres-desc").unwrap());

static H1_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("h1#ftitle, h1").unwrap());
static ORIG_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".eng-rus").unwrap());
static META_ALT_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(r#"meta[itemprop="alternativeHeadline"]"#).unwrap());
static IMDB_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".rat-imdb").unwrap());
static POSTER_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".fposter2 img, .fposter3 img").unwrap());
static OG_IMG_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(r#"meta[property="og:image"]"#).unwrap());
static DESC_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(r#"[itemprop="description"]"#).unwrap());
static META_DESC_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(r#"meta[name="description"]"#).unwrap());
static FINFO_LI_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("#finfo li").unwrap());
static SPAN_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("span").unwrap());
static TAB_LINK_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".tabs-sel .tabs-link").unwrap());
static TAB_IFRAME_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".tabs-b iframe[src], #fplayer iframe[src]").unwrap());
static ANY_IFRAME_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("iframe[src], iframe[data-src]").unwrap());
static ALL_LINKS_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("a[href]").unwrap());

static EPISODE_LINK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"/season-(\d+)-episode-(\d+)/?$").unwrap());
static YEAR_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(19\d{2}|20\d{2})\b").unwrap());
static WATCH_ONLINE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s+дивитись\s+онлайн.*$").unwrap());

pub struct UafixParser;

impl UafixParser {
    fn normalize_url(raw: &str, base_url: &str) -> String {
        let trimmed = raw.trim();
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            trimmed.to_string()
        } else if trimmed.starts_with("//") {
            format!("https:{}", trimmed)
        } else {
            format!(
                "{}/{}",
                base_url.trim_end_matches('/'),
                trimmed.trim_start_matches('/')
            )
        }
    }

    fn extract_slug_id(url: &str) -> String {
        let trimmed = url.trim_end_matches('/');
        let slug = trimmed.rsplit('/').next().unwrap_or(trimmed);
        format!("uf-{}", slug)
    }

    fn extract_img_src(img: scraper::ElementRef<'_>, base_url: &str) -> Option<String> {
        let cand = img
            .value()
            .attr("data-src")
            .map(str::trim)
            .filter(|s| !s.is_empty() && !s.contains("lazy-poster") && !s.starts_with("data:"))
            .or_else(|| {
                img.value().attr("src").map(str::trim).filter(|s| {
                    !s.is_empty() && !s.contains("lazy-poster") && !s.starts_with("data:")
                })
            })?;
        Some(Self::normalize_url(cand, base_url))
    }

    fn infer_entity_type(url: &str, default_type: &str) -> String {
        if default_type == "Аніме" || default_type == "Мультфільм" {
            return default_type.to_string();
        }
        let low = url.to_lowercase();
        if low.contains("/serials/") {
            "Серіал".to_string()
        } else if low.contains("/cartoons/") {
            "Мультфільм".to_string()
        } else if low.contains("/anime/") {
            "Аніме".to_string()
        } else if low.contains("/films/") && default_type != "Серіал" {
            "Фільм".to_string()
        } else {
            default_type.to_string()
        }
    }

    fn split_title_and_orig(raw_alt: &str, fallback_title: &str) -> (String, String) {
        let parts: Vec<&str> = raw_alt
            .split('/')
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .collect();
        if parts.is_empty() {
            return (fallback_title.trim().to_string(), String::new());
        }
        let uk = if !fallback_title.trim().is_empty() {
            fallback_title.trim().to_string()
        } else {
            parts[0].to_string()
        };
        let orig = parts
            .iter()
            .skip(1)
            .copied()
            .filter(|p| !p.eq_ignore_ascii_case(&uk))
            .collect::<Vec<_>>()
            .join(" / ");
        (uk, orig)
    }

    pub fn parse_catalog_cards(html: &str, base_url: &str, default_type: &str) -> Vec<MediaCard> {
        let doc = Html::parse_document(html);
        let mut out = Vec::new();
        let mut seen = HashSet::new();

        for item in doc.select(&VIDEO_ITEM_SEL) {
            let Some(link) = item.select(&VI_IMG_LINK_SEL).next() else {
                continue;
            };
            let Some(href) = link.value().attr("href") else {
                continue;
            };
            let url = Self::normalize_url(href, base_url);
            if EPISODE_LINK_RE.is_match(&url) {
                continue;
            }
            let id = Self::extract_slug_id(&url);
            if !seen.insert(id.clone()) {
                continue;
            }

            let raw_title = item
                .select(&VI_TITLE_SEL)
                .next()
                .map(|el| {
                    el.text()
                        .collect::<String>()
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_default();

            let img_el = item.select(&IMG_SEL).next();
            let poster = img_el
                .and_then(|img| Self::extract_img_src(img, base_url))
                .unwrap_or_default();

            let raw_alt = link
                .value()
                .attr("alt")
                .or_else(|| img_el.and_then(|img| img.value().attr("alt")))
                .unwrap_or("");
            let (title, misc_info) = Self::split_title_and_orig(raw_alt, &raw_title);
            if title.is_empty() {
                continue;
            }

            let entity_type = Self::infer_entity_type(&url, default_type);
            out.push(MediaCard {
                id,
                url,
                title,
                poster,
                entity_type,
                series_info: None,
                misc_info,
                rating: None,
                alt_urls: vec![],
            });
        }

        out
    }

    pub fn parse_search_cards(html: &str, base_url: &str) -> Vec<MediaCard> {
        let doc = Html::parse_document(html);
        let mut out = Vec::new();
        let mut seen = HashSet::new();

        for el in doc.select(&SRES_WRAP_SEL) {
            let Some(href) = el.value().attr("href") else {
                continue;
            };
            let url = Self::normalize_url(href, base_url);
            if EPISODE_LINK_RE.is_match(&url) {
                continue;
            }
            let id = Self::extract_slug_id(&url);
            if !seen.insert(id.clone()) {
                continue;
            }

            let full_title = el
                .select(&SRES_TITLE_SEL)
                .next()
                .map(|h| {
                    h.text()
                        .collect::<String>()
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_default();
            if full_title.is_empty() {
                continue;
            }

            let (title, mut misc_info) = Self::split_title_and_orig(&full_title, "");
            if let Some(desc) = el.select(&SRES_DESC_SEL).next() {
                let text = desc.text().collect::<String>();
                if let Some(y) = YEAR_RE.find(&text) {
                    let yr = y.as_str();
                    if misc_info.is_empty() {
                        misc_info = yr.to_string();
                    } else if !misc_info.contains(yr) {
                        misc_info = format!("{} • {}", yr, misc_info);
                    }
                }
            }

            let poster = el
                .select(&SRES_IMG_SEL)
                .next()
                .and_then(|img| Self::extract_img_src(img, base_url))
                .unwrap_or_default();

            let entity_type = Self::infer_entity_type(&url, "Фільм");
            out.push(MediaCard {
                id,
                url,
                title,
                poster,
                entity_type,
                series_info: None,
                misc_info,
                rating: None,
                alt_urls: vec![],
            });
        }

        if out.is_empty() {
            return Self::parse_catalog_cards(html, base_url, "Фільм");
        }
        out
    }

    pub fn build_catalog_url(
        base_url: &str,
        category: &str,
        genre: Option<&str>,
        _filter: Option<&str>,
        page: Option<u32>,
    ) -> String {
        let base = base_url.trim_end_matches('/');
        let path = match category {
            "new" => match genre {
                Some("films") => "/films/new_netflix_ua/",
                Some("series") => "/serials/",
                Some("cartoons") => "/cartoons/",
                Some("animation") | Some("anime") => "/anime/",
                _ => "/films/new_netflix_ua/",
            },
            "series" => "/serials/",
            "cartoons" => "/cartoons/",
            "animation" | "anime" => "/anime/",
            _ => match genre {
                Some("action") => "/films/action/",
                Some("horror") => "/films/films_horror/",
                Some("comedy") => "/films/comedy/",
                Some("melodrama") | Some("romance") | Some("drama") => "/films/melodrama/",
                Some("fiction") | Some("fantasy") => "/films/fantastics/",
                Some("documentary") => "/films/documental_films/",
                _ => "/films/",
            },
        };

        let mut url = format!("{}{}", base, path);
        if let Some(p) = page.filter(|&p| p > 1) {
            url.push_str(&format!("page/{}/", p));
        }
        url
    }

    pub async fn get_catalog(
        client: &HttpClient,
        base_url: &str,
        category: &str,
        genre: Option<&str>,
        filter: Option<&str>,
        page: Option<u32>,
    ) -> Result<Vec<MediaCard>, String> {
        let base = base_url.trim_end_matches('/');
        let default_type = match category {
            "series" => "Серіал",
            "cartoons" => "Мультфільм",
            "animation" | "anime" => "Аніме",
            _ => "Фільм",
        };
        let url = Self::build_catalog_url(base, category, genre, filter, page);
        let html = client
            .get_html(&url, Some(base))
            .await
            .map_err(|e| e.to_string())?;
        Ok(Self::parse_catalog_cards(&html, base, default_type))
    }

    pub async fn search_media(
        client: &HttpClient,
        base_url: &str,
        query: &str,
    ) -> Result<Vec<MediaCard>, String> {
        let base = base_url.trim_end_matches('/');
        let encoded = urlencoding::encode(query.trim());
        let url = format!(
            "{}/index.php?do=search&subaction=search&story={}",
            base, encoded
        );
        let html = client
            .get_html(&url, Some(base))
            .await
            .map_err(|e| e.to_string())?;
        Ok(Self::parse_search_cards(&html, base))
    }

    pub async fn search_autocomplete(
        client: &HttpClient,
        base_url: &str,
        query: &str,
    ) -> Result<Vec<SearchItem>, String> {
        let cards = Self::search_media(client, base_url, query).await?;
        Ok(cards
            .into_iter()
            .take(8)
            .map(|c| SearchItem {
                title: c.title,
                orig_title: if c.misc_info.is_empty() {
                    None
                } else {
                    Some(c.misc_info)
                },
                year: None,
                entity_type: Some(c.entity_type),
                rating: c.rating,
                url: c.url,
            })
            .collect())
    }

    fn clean_tab_label(raw: &str, idx: usize) -> String {
        let t = raw.split_whitespace().collect::<Vec<_>>().join(" ");
        let low = t.to_lowercase();
        if low.contains("субтитр") {
            "Субтитри".to_string()
        } else if t.is_empty()
            || low.contains("дивитись онлайн")
            || low.starts_with("плеєр 1")
            || low == "плеєр #1"
        {
            if idx == 0 {
                "Українська".to_string()
            } else {
                format!("Озвучення {}", idx + 1)
            }
        } else {
            t
        }
    }

    fn extract_player_iframes_from_doc(doc: &Html, base: &str) -> Vec<(String, String)> {
        let tab_labels: Vec<String> = doc
            .select(&TAB_LINK_SEL)
            .map(|el| el.text().collect::<String>().trim().to_string())
            .collect();

        let mut iframes: Vec<(String, String)> = Vec::new();
        let mut seen_urls = HashSet::new();
        let mut candidates: Vec<_> = doc.select(&TAB_IFRAME_SEL).collect();
        if candidates.is_empty() {
            candidates = doc.select(&ANY_IFRAME_SEL).collect();
        }

        for ifr in candidates {
            let Some(src) = ifr
                .value()
                .attr("src")
                .or_else(|| ifr.value().attr("data-src"))
            else {
                continue;
            };
            let low = src.to_lowercase();
            if low.contains("youtube") || low.contains("youtu.be") {
                continue;
            }
            if low.contains("zetvideo")
                || low.contains("ashdi")
                || low.contains("tortuga")
                || low.contains("hdvbua")
                || low.contains("/vod/")
                || low.contains("/embed/")
            {
                let norm = Self::normalize_url(src, base);
                if seen_urls.insert(norm.clone()) {
                    let idx = iframes.len();
                    let label = tab_labels
                        .get(idx)
                        .map(|s| Self::clean_tab_label(s, idx))
                        .unwrap_or_else(|| Self::clean_tab_label("", idx));
                    iframes.push((label, norm));
                }
            }
        }
        iframes
    }

    pub fn parse_detail_html(
        html: &str,
        item_url: &str,
        base: &str,
    ) -> (
        String,
        String,
        String,
        Option<String>,
        Option<String>,
        Vec<(String, String)>,
        Vec<(String, String)>,
        Vec<(i32, i32, String)>,
        Vec<MediaCard>,
    ) {
        let doc = Html::parse_document(html);

        let raw_title = doc
            .select(&H1_SEL)
            .next()
            .map(|el| {
                el.text()
                    .collect::<String>()
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .unwrap_or_default();
        let title = WATCH_ONLINE_RE.replace(&raw_title, "").trim().to_string();
        let title = if title.is_empty() {
            "Без назви".to_string()
        } else {
            title
        };

        let orig_title = doc
            .select(&ORIG_SEL)
            .next()
            .map(|el| el.text().collect::<String>().trim().to_string())
            .filter(|s| !s.is_empty())
            .or_else(|| {
                doc.select(&META_ALT_SEL)
                    .next()
                    .and_then(|m| m.value().attr("content"))
                    .map(|s| s.trim().to_string())
                    .filter(|s| !s.is_empty())
            });

        let imdb_rating = doc
            .select(&IMDB_SEL)
            .next()
            .map(|el| el.text().collect::<String>().trim().to_string())
            .filter(|s| s.chars().any(|c| c.is_ascii_digit()));

        let poster = doc
            .select(&POSTER_SEL)
            .filter_map(|img| Self::extract_img_src(img, base))
            .next()
            .or_else(|| {
                doc.select(&OG_IMG_SEL)
                    .next()
                    .and_then(|m| m.value().attr("content"))
                    .map(|s| Self::normalize_url(s, base))
            })
            .unwrap_or_default();

        let description = doc
            .select(&DESC_SEL)
            .next()
            .map(crate::parser::clean_element_text)
            .filter(|s| !s.is_empty())
            .or_else(|| {
                doc.select(&META_DESC_SEL)
                    .next()
                    .and_then(|m| m.value().attr("content"))
                    .map(|s| s.trim().to_string())
            })
            .unwrap_or_default();

        let mut info_table = Vec::new();
        for li in doc.select(&FINFO_LI_SEL) {
            let label = li
                .select(&SPAN_SEL)
                .next()
                .map(|s| {
                    s.text()
                        .collect::<String>()
                        .trim()
                        .trim_end_matches(':')
                        .to_string()
                })
                .unwrap_or_default();
            let full = li
                .text()
                .collect::<String>()
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            let val = full
                .strip_prefix(&format!("{}:", label))
                .unwrap_or(&full)
                .trim()
                .to_string();
            if !label.is_empty() && !val.is_empty() {
                info_table.push((label, val));
            }
        }

        let item_base_path = item_url.trim_end_matches('/');
        let mut ep_map: BTreeMap<(i32, i32), String> = BTreeMap::new();
        for a in doc.select(&ALL_LINKS_SEL) {
            let Some(href) = a.value().attr("href") else {
                continue;
            };
            let full_href = Self::normalize_url(href, base);
            if !full_href.starts_with(item_base_path) && !item_url.contains("/season-") {
                // Allow relative episode links under same series slug
                let slug = item_base_path.rsplit('/').next().unwrap_or("");
                if slug.is_empty() || !full_href.contains(slug) {
                    continue;
                }
            }
            // UAFLIX lists announced episodes with a "Прем'єра. DD.MM.YYYY" badge before they air.
            // Those pages only contain a YouTube trailer, so treating them as playable produces
            // empty/wrong streams (e.g. Dexter S2E6-E7). Skip them until they actually release.
            let link_text = a.text().collect::<String>().to_lowercase();
            let is_upcoming = link_text.contains("прем'єр")
                || link_text.contains("прем’єр")
                || link_text.contains("премʼєр")
                || link_text.contains("премьер")
                || link_text.contains("скоро");
            if is_upcoming {
                continue;
            }
            if let Some(caps) = EPISODE_LINK_RE.captures(&full_href) {
                if let (Some(s_m), Some(e_m)) = (caps.get(1), caps.get(2)) {
                    if let (Ok(s_num), Ok(e_num)) =
                        (s_m.as_str().parse::<i32>(), e_m.as_str().parse::<i32>())
                    {
                        ep_map.entry((s_num, e_num)).or_insert(full_href);
                    }
                }
            }
        }
        let episode_links: Vec<(i32, i32, String)> =
            ep_map.into_iter().map(|((s, e), u)| (s, e, u)).collect();

        let movie_iframes = Self::extract_player_iframes_from_doc(&doc, base);
        let related = Self::parse_catalog_cards(html, base, "Фільм")
            .into_iter()
            .filter(|c| c.url != item_url)
            .take(12)
            .collect();

        (
            title,
            description,
            poster,
            imdb_rating,
            orig_title,
            info_table,
            movie_iframes,
            episode_links,
            related,
        )
    }

    pub async fn resolve_episode_page(
        client: &HttpClient,
        ep_url: &str,
        tab_idx: usize,
    ) -> Result<StreamData, String> {
        let ep_html = client
            .get_html(ep_url, Some(UAFIX_BASE))
            .await
            .map_err(|e| e.to_string())?;
        let iframes = {
            let doc = Html::parse_document(&ep_html);
            Self::extract_player_iframes_from_doc(&doc, UAFIX_BASE)
        };
        let target_url = iframes
            .get(tab_idx)
            .or_else(|| iframes.first())
            .map(|(_, u)| u.clone())
            .ok_or_else(|| "На сторінці серії відсутній відеоплеєр".to_string())?;

        let p_html = client
            .get_html(&target_url, Some(ep_url))
            .await
            .map_err(|e| e.to_string())?;
        parse_playerjs_html(&p_html, "uafix", "Українська")
            .and_then(|p| p.default_stream)
            .ok_or_else(|| "Не вдалося розпарсити потік плеєра".to_string())
    }

    pub async fn get_details_with_streams(
        client: &HttpClient,
        item_url: &str,
    ) -> Result<
        (
            MediaDetails,
            HashMap<String, StreamData>,
            HashMap<String, String>,
        ),
        String,
    > {
        let base = UAFIX_BASE;
        let html = client
            .get_html(item_url, Some(base))
            .await
            .map_err(|e| e.to_string())?;

        let (
            title,
            description,
            poster,
            imdb_rating,
            orig_title,
            info_table,
            movie_iframes,
            episode_links,
            related,
        ) = Self::parse_detail_html(&html, item_url, base);

        let media_id = Self::extract_slug_id(item_url);
        let mut translators: Vec<Translator> = Vec::new();
        let mut seasons: Vec<SeasonTab> = Vec::new();
        let mut episodes: Vec<EpisodeTab> = Vec::new();
        let mut initial_streams: Option<StreamData> = None;
        let mut streams_map: HashMap<String, StreamData> = HashMap::new();
        let mut lazy_urls: HashMap<String, String> = HashMap::new();

        if !episode_links.is_empty() {
            // Series: build Seasons & Episodes tabs cleanly from sorted episode links
            let mut seen_seasons = HashSet::new();
            for (s, e, _) in &episode_links {
                if seen_seasons.insert(*s) {
                    seasons.push(SeasonTab {
                        id: s.to_string(),
                        title: format!("{} сезон", s),
                    });
                }
                episodes.push(EpisodeTab {
                    season_id: s.to_string(),
                    episode_id: e.to_string(),
                    title: format!("Серія {}", e),
                });
            }

            // Probe first aired episode page (up to 3 candidates) to discover player tabs + initial stream
            let mut ep_iframes: Vec<(String, String)> = Vec::new();
            let mut probed_ep_url = String::new();
            let mut probed_se = (1, 1);
            for (s, e, ep_url) in episode_links.iter().take(3) {
                if let Ok(ep_html) = client.get_html(ep_url, Some(item_url)).await {
                    let found = {
                        let doc = Html::parse_document(&ep_html);
                        Self::extract_player_iframes_from_doc(&doc, base)
                    };
                    if !found.is_empty() {
                        ep_iframes = found;
                        probed_ep_url = ep_url.clone();
                        probed_se = (*s, *e);
                        break;
                    }
                }
            }

            // If no real player iframe was found (only trailers / upcoming episode), leave
            // `translators` empty so the UI can mark the title as "В очікуванні" instead of
            // offering a broken play button.

            for (tab_idx, (label, ifr_url)) in ep_iframes.iter().enumerate() {
                let tid = format!("uafix:{}", tab_idx);
                translators.push(Translator {
                    id: tid.clone(),
                    name: label.clone(),
                    language: Some("uk".to_string()),
                    is_active: tab_idx == 0,
                    is_premium: false,
                });

                for (s, e, ep_url) in &episode_links {
                    lazy_urls.insert(
                        format!("{}|{}|{}|{}", media_id, tid, s, e),
                        format!("page|{}|{}", tab_idx, ep_url),
                    );
                    lazy_urls.insert(
                        format!("{}|{}|{}", tid, s, e),
                        format!("page|{}|{}", tab_idx, ep_url),
                    );
                }

                if tab_idx == 0 && !ifr_url.is_empty() {
                    if let Ok(p_html) = client.get_html(ifr_url, Some(&probed_ep_url)).await {
                        if let Some(parsed) = parse_playerjs_html(&p_html, "uafix", label) {
                            if let Some(stream) = parsed.default_stream {
                                initial_streams = Some(stream.clone());
                                streams_map.insert(
                                    format!("{}|{}|{}", tid, probed_se.0, probed_se.1),
                                    stream,
                                );
                            }
                        }
                    }
                }
            }
        } else {
            // Movie: resolve embedded Playerjs iframes
            for (tab_idx, (label, ifr_url)) in movie_iframes.into_iter().take(4).enumerate() {
                if let Ok(p_html) = client.get_html(&ifr_url, Some(item_url)).await {
                    if let Some(parsed) = parse_playerjs_html(&p_html, "uafix", &label) {
                        if parsed.translators.len() > 1 && translators.is_empty() {
                            translators = parsed.translators;
                            streams_map.extend(parsed.streams_map);
                            if initial_streams.is_none() {
                                initial_streams = parsed.default_stream;
                            }
                        } else if let Some(stream) = parsed.default_stream {
                            let tid = format!("uafix:{}", tab_idx);
                            translators.push(Translator {
                                id: tid.clone(),
                                name: label,
                                language: Some("uk".to_string()),
                                is_active: translators.is_empty(),
                                is_premium: false,
                            });
                            if initial_streams.is_none() {
                                initial_streams = Some(stream.clone());
                            }
                            streams_map.insert(format!("{}|1|1", tid), stream);
                        }
                    }
                }
            }
        }

        let details = MediaDetails {
            id: media_id,
            url: item_url.to_string(),
            title,
            orig_title,
            poster,
            high_res_poster: None,
            imdb_rating,
            kp_rating: None,
            description,
            info_table,
            translators,
            seasons,
            episodes,
            initial_streams,
            related,
            franchise: Vec::<FranchisePart>::new(),
        };

        Ok((details, streams_map, lazy_urls))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_uafix_catalog_and_search_cards() {
        let cat_html = r##"
        <div class="video-item with-mask new-item">
            <div class="vi-in">
                <a class="vi-img img-resp-h" href="https://uafix.net/films/pabynia-kate1/" alt="Падіння кита / Whalefall">
                    <img class="lazy" src="/templates/uaflix/images/lazy-poster.png" data-src="/uploads/posts/2026-11/1796074285_1.jpg" alt="Падіння кита / Whalefall" />
                    <div class="vi-desc"><div class="vi-title">Падіння кита</div></div>
                </a>
            </div>
        </div>
        <div class="video-item">
            <div class="vi-in">
                <a class="vi-img" href="/serials/persi-dzhekson/" alt="Персі Джексон / Percy Jackson">
                    <img src="/uploads/posts/2026-01/pj.jpg" />
                    <div class="vi-desc"><div class="vi-title">Персі Джексон</div></div>
                </a>
            </div>
        </div>
        "##;

        let cards = UafixParser::parse_catalog_cards(cat_html, UAFIX_BASE, "Фільм");
        assert_eq!(cards.len(), 2);
        assert_eq!(cards[0].id, "uf-pabynia-kate1");
        assert_eq!(cards[0].title, "Падіння кита");
        assert_eq!(cards[0].misc_info, "Whalefall");
        assert_eq!(
            cards[0].poster,
            "https://uafix.net/uploads/posts/2026-11/1796074285_1.jpg"
        );
        assert_eq!(cards[0].entity_type, "Фільм");
        assert_eq!(cards[1].entity_type, "Серіал");

        let search_html = r##"
        <a class="sres-wrap clearfix" href="https://uafix.net/films/finding-harry/">
            <div class="sres-img"><img src="/uploads/posts/2026-04/hp.jpg" /></div>
            <div class="sres-text">
                <h2>Світ Гаррі Поттера / Finding Harry</h2>
                <div class="sres-desc">Опис фільму 2026 року...</div>
            </div>
        </a>
        "##;
        let scards = UafixParser::parse_search_cards(search_html, UAFIX_BASE);
        assert_eq!(scards.len(), 1);
        assert_eq!(scards[0].title, "Світ Гаррі Поттера");
        assert_eq!(scards[0].misc_info, "2026 • Finding Harry");
        assert_eq!(
            scards[0].poster,
            "https://uafix.net/uploads/posts/2026-04/hp.jpg"
        );
    }

    #[test]
    fn test_parse_uafix_movie_and_series_detail_html() {
        let html = r##"
        <html>
        <head><meta property="og:image" content="https://uafix.net/uploads/posts/2026-11/poster.jpg"/></head>
        <body>
            <h1 id="ftitle">Падіння кита дивитись онлайн</h1>
            <span class="eng-rus">Whalefall</span>
            <span class="rat-imdb">6.6</span>
            <div class="fposter2"><img src="/templates/uaflix/images/lazy-poster.png" data-src="/uploads/posts/2026-11/poster.jpg" /></div>
            <div itemprop="description">  У центрі історії аквалангіст.  </div>
            <ul id="finfo">
                <li><span>Рік виходу:</span> 2026</li>
                <li><span>Жанр:</span> драма, трилер</li>
            </ul>
            <div class="tabs-sel">
                <span class="tabs-link">Дивитись онлайн</span>
                <span class="tabs-link">Плеєр #2 (субтитри)</span>
            </div>
            <div class="tabs-b"><iframe src="https://zetvideo.net/vod/75566"></iframe></div>
            <div class="tabs-b"><iframe src="https://zetvideo.net/vod/75678"></iframe></div>
        </body>
        </html>
        "##;

        let (title, desc, poster, imdb, orig, info, iframes, eps, _) =
            UafixParser::parse_detail_html(
                html,
                "https://uafix.net/films/pabynia-kate1/",
                UAFIX_BASE,
            );

        assert_eq!(title, "Падіння кита");
        assert_eq!(orig.as_deref(), Some("Whalefall"));
        assert_eq!(imdb.as_deref(), Some("6.6"));
        assert_eq!(poster, "https://uafix.net/uploads/posts/2026-11/poster.jpg");
        assert_eq!(desc, "У центрі історії аквалангіст.");
        assert_eq!(info.len(), 2);
        assert_eq!(iframes.len(), 2);
        assert_eq!(iframes[0].0, "Українська");
        assert_eq!(iframes[1].0, "Субтитри");
        assert!(eps.is_empty());
    }

    #[test]
    fn test_parse_uafix_skips_announced_episodes_with_premiere_badge() {
        let html = r##"
        <html><body>
            <h1 id="ftitle">Декстер: Воскресіння</h1>
            <div class="video-item with-mask">
                <a class="vi-img img-resp-h" href="https://uafix.net/serials/dekster-voskresinnja/season-02-episode-05/">
                    <div class="vi-desc"><div class="vi-title">Сезон 2 Серія 5</div></div>
                </a>
            </div>
            <div class="video-item with-mask">
                <a class="vi-img img-resp-h" href="https://uafix.net/serials/dekster-voskresinnja/season-02-episode-06/">
                    <div class="vi-desc"><div class="vi-title">Прем'єра. 05.12.2026<br>Сезон 2 Серія 6</div></div>
                </a>
            </div>
            <div class="video-item with-mask">
                <a class="vi-img img-resp-h" href="https://uafix.net/serials/dekster-voskresinnja/season-02-episode-07/">
                    <div class="vi-desc"><div class="vi-title">Прем'єра. 12.12.2026<br>Сезон 2 Серія 7</div></div>
                </a>
            </div>
        </body></html>
        "##;

        let (_, _, _, _, _, _, _, eps, _) = UafixParser::parse_detail_html(
            html,
            "https://uafix.net/serials/dekster-voskresinnja/",
            UAFIX_BASE,
        );

        assert_eq!(eps.len(), 1);
        assert_eq!(eps[0].0, 2);
        assert_eq!(eps[0].1, 5);
    }
}
