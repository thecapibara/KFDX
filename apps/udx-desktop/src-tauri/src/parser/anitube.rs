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

pub const ANITUBE_BASE: &str = "https://anitube.in.ua";

static STORY_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("article.story").unwrap());
static STORY_LINK_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("h2 a").unwrap());
static STORY_IMG_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".story_post img, img").unwrap());
static YEAR_LINK_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(r#"a[href*="/xfsearch/year/"]"#).unwrap());

static DETAIL_TITLE_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("h2[id-mal], .story_c h2, h1").unwrap());
static DETAIL_DESC_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".my-text").unwrap());
static META_DESC_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(r#"meta[name="description"]"#).unwrap());
static OG_IMG_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(r#"meta[property="og:image"]"#).unwrap());
static PLAYLISTS_AJAX_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("#playlists-ajax").unwrap());
static PLAYLIST_LIST_ITEM_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".playlists-lists li[data-id]").unwrap());
static PLAYLIST_VIDEO_ITEM_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".playlists-videos li[data-file]").unwrap());

static ID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"/(\d+)-[^/]+\.html").unwrap());
static HASH_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"dle_login_hash\s*=\s*['"]([^'"]+)['"]"#).unwrap());
static SEASON_NUM_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(\d+)\s*сезон").unwrap());
static NUM_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\d+").unwrap());
static YEAR_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(19\d{2}|20\d{2})\b").unwrap());

#[derive(Debug, Clone)]
pub struct ParsedAnitubeStudio {
    pub translator_id: String,
    pub translator_name: String,
    /// `(episode_num, embed_url)` sorted ascending by `episode_num`.
    pub episodes: Vec<(i32, String)>,
}

pub struct AnitubeParser;

impl AnitubeParser {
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

    pub fn parse_cards(html: &str, base_url: &str) -> Vec<MediaCard> {
        let doc = Html::parse_document(html);
        let mut out = Vec::new();
        let mut seen = HashSet::new();

        for el in doc.select(&STORY_SEL) {
            let Some(link_el) = el.select(&STORY_LINK_SEL).next() else {
                continue;
            };
            let title = link_el
                .text()
                .collect::<String>()
                .split_whitespace()
                .collect::<Vec<_>>()
                .join(" ");
            if title.is_empty() {
                continue;
            }
            let Some(href) = link_el.value().attr("href") else {
                continue;
            };
            let url = Self::normalize_url(href, base_url);
            let id = ID_RE
                .captures(&url)
                .and_then(|c| c.get(1))
                .map(|m| format!("at-{}", m.as_str()))
                .unwrap_or_else(|| url.clone());

            if !seen.insert(id.clone()) {
                continue;
            }

            let poster = el
                .select(&STORY_IMG_SEL)
                .filter_map(|img| {
                    img.value()
                        .attr("data-src")
                        .map(str::trim)
                        .filter(|s| {
                            !s.is_empty() && !s.contains("spacer.gif") && !s.starts_with("data:")
                        })
                        .or_else(|| {
                            img.value().attr("src").map(str::trim).filter(|s| {
                                !s.is_empty()
                                    && !s.contains("spacer.gif")
                                    && !s.starts_with("data:")
                            })
                        })
                })
                .next()
                .map(|s| Self::normalize_url(s, base_url))
                .unwrap_or_default();

            let misc_info = el
                .select(&YEAR_LINK_SEL)
                .next()
                .map(|y| y.text().collect::<String>().trim().to_string())
                .filter(|y| YEAR_RE.is_match(y))
                .unwrap_or_default();

            out.push(MediaCard {
                id,
                url,
                title,
                poster,
                entity_type: "Аніме".to_string(),
                series_info: None,
                misc_info,
                rating: None,
                alt_urls: vec![],
            });
        }

        out
    }

    pub fn build_catalog_url(base_url: &str, page: Option<u32>) -> String {
        let base = base_url.trim_end_matches('/');
        let mut url = format!("{}/anime/", base);
        if let Some(p) = page.filter(|&p| p > 1) {
            url.push_str(&format!("page/{}/", p));
        }
        url
    }

    pub async fn get_catalog(
        client: &HttpClient,
        base_url: &str,
        page: Option<u32>,
    ) -> Result<Vec<MediaCard>, String> {
        let base = base_url.trim_end_matches('/');
        let url = Self::build_catalog_url(base, page);
        let html = client
            .get_html(&url, Some(base))
            .await
            .map_err(|e| e.to_string())?;
        Ok(Self::parse_cards(&html, base))
    }

    pub async fn search_media(
        client: &HttpClient,
        base_url: &str,
        query: &str,
    ) -> Result<Vec<MediaCard>, String> {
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
        Ok(Self::parse_cards(&html, base))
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
                orig_title: None,
                year: YEAR_RE.find(&c.misc_info).map(|m| m.as_str().to_string()),
                entity_type: Some(c.entity_type),
                rating: c.rating,
                url: c.url,
            })
            .collect())
    }

    fn player_priority(url: &str) -> u8 {
        let low = url.to_lowercase();
        if low.contains("ashdi.vip") {
            0
        } else if low.contains("hdvbua") || low.contains("tortuga") || low.contains("zetvideo") {
            1
        } else {
            9
        }
    }

    /// Parses AniTube's `/engine/ajax/playlists.php` HTML fragment into ordered dub/sub studios.
    pub fn parse_playlists_html(resp_html: &str) -> Vec<ParsedAnitubeStudio> {
        let doc = Html::parse_fragment(resp_html);
        let mut labels: HashMap<String, String> = HashMap::new();
        for li in doc.select(&PLAYLIST_LIST_ITEM_SEL) {
            if let Some(id) = li.value().attr("data-id") {
                let text = li
                    .text()
                    .collect::<String>()
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ");
                if !text.is_empty() {
                    labels.insert(id.trim().to_string(), text);
                }
            }
        }

        // Key: (kind_order: 0=dub 1=sub, studio_key, ep_num) -> best (priority, url)
        let mut studio_meta: BTreeMap<(u8, String), String> = BTreeMap::new();
        let mut ep_best: HashMap<(String, i32), (u8, String)> = HashMap::new();

        for (seq, li) in doc.select(&PLAYLIST_VIDEO_ITEM_SEL).enumerate() {
            let Some(file_raw) = li.value().attr("data-file") else {
                continue;
            };
            let file_url = Self::normalize_url(file_raw, ANITUBE_BASE);
            let prio = Self::player_priority(&file_url);
            if prio == 9 {
                // Skip non-Playerjs third-party mirrors (e.g. fenixplay / moon) when ashdi exists
                continue;
            }

            let data_id = li.value().attr("data-id").unwrap_or("0_1_0").trim();
            let parts: Vec<&str> = data_id.split('_').collect();
            let category_id = if parts.len() >= 2 {
                format!("{}_{}", parts[0], parts[1])
            } else {
                "0_1".to_string()
            };
            let studio_key = if parts.len() >= 3 {
                format!("{}_{}_{}", parts[0], parts[1], parts[2])
            } else {
                category_id.clone()
            };

            let cat_label = labels
                .get(&category_id)
                .map(|s| s.to_lowercase())
                .unwrap_or_default();
            let is_sub = cat_label.contains("субтитр");
            let kind_order: u8 = if is_sub { 1 } else { 0 };

            let base_studio = labels
                .get(&studio_key)
                .cloned()
                .unwrap_or_else(|| "Українська".to_string());
            let display_name = if is_sub && !base_studio.to_lowercase().contains("субтитр") {
                format!("{} (Субтитри)", base_studio)
            } else {
                base_studio
            };
            studio_meta
                .entry((kind_order, studio_key.clone()))
                .or_insert(display_name);

            let ep_text = li.text().collect::<String>();
            let ep_num = NUM_RE
                .find(&ep_text)
                .and_then(|m| m.as_str().parse::<i32>().ok())
                .unwrap_or((seq + 1) as i32);

            let entry = ep_best
                .entry((studio_key, ep_num))
                .or_insert((prio, file_url.clone()));
            if prio < entry.0 {
                *entry = (prio, file_url);
            }
        }

        let mut studios = Vec::new();
        for (idx, ((_, studio_key), name)) in studio_meta.into_iter().enumerate() {
            let mut eps: Vec<(i32, String)> = ep_best
                .iter()
                .filter(|((sk, _), _)| sk == &studio_key)
                .map(|((_, ep_num), (_, url))| (*ep_num, url.clone()))
                .collect();
            eps.sort_by_key(|(ep, _)| *ep);
            if !eps.is_empty() {
                studios.push(ParsedAnitubeStudio {
                    translator_id: format!("anitube:{}", idx),
                    translator_name: name,
                    episodes: eps,
                });
            }
        }

        studios
    }

    pub async fn resolve_embed_url(
        client: &HttpClient,
        embed_url: &str,
        referer: &str,
    ) -> Result<StreamData, String> {
        let p_html = client
            .get_html(embed_url, Some(referer))
            .await
            .map_err(|e| e.to_string())?;
        parse_playerjs_html(&p_html, "anitube", "Українська")
            .and_then(|p| p.default_stream)
            .ok_or_else(|| "Не вдалося отримати відеопотік з плеєра AniTube".to_string())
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
        let base = ANITUBE_BASE;
        let html = client
            .get_html(item_url, Some(base))
            .await
            .map_err(|e| e.to_string())?;

        let (title, description, poster, news_id, login_hash, info_table, related) = {
            let doc = Html::parse_document(&html);

            let title = doc
                .select(&DETAIL_TITLE_SEL)
                .next()
                .map(|el| {
                    // Direct text nodes avoid nested moderation <ul> inside h2
                    let direct: String = el
                        .children()
                        .filter_map(|n| n.value().as_text().map(|t| t.as_ref()))
                        .collect::<Vec<_>>()
                        .join(" ");
                    let cleaned = direct.split_whitespace().collect::<Vec<_>>().join(" ");
                    if !cleaned.is_empty() {
                        cleaned
                    } else {
                        el.text()
                            .collect::<String>()
                            .split_whitespace()
                            .collect::<Vec<_>>()
                            .join(" ")
                    }
                })
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Без назви".to_string());

            let poster = doc
                .select(&OG_IMG_SEL)
                .next()
                .and_then(|m| m.value().attr("content"))
                .map(|s| Self::normalize_url(s, base))
                .or_else(|| {
                    doc.select(&STORY_IMG_SEL)
                        .filter_map(|img| {
                            img.value()
                                .attr("data-src")
                                .or_else(|| img.value().attr("src"))
                                .filter(|s| !s.contains("spacer.gif") && !s.starts_with("data:"))
                        })
                        .next()
                        .map(|s| Self::normalize_url(s, base))
                })
                .unwrap_or_default();

            let description = doc
                .select(&DETAIL_DESC_SEL)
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

            let news_id = doc
                .select(&PLAYLISTS_AJAX_SEL)
                .next()
                .and_then(|el| el.value().attr("data-news_id"))
                .map(str::to_string)
                .or_else(|| {
                    ID_RE
                        .captures(item_url)
                        .and_then(|c| c.get(1))
                        .map(|m| m.as_str().to_string())
                })
                .unwrap_or_default();

            let login_hash = HASH_RE
                .captures(&html)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().to_string())
                .unwrap_or_default();

            let mut info_table = Vec::new();
            if let Some(y) = doc.select(&YEAR_LINK_SEL).next() {
                let yr = y.text().collect::<String>().trim().to_string();
                if !yr.is_empty() {
                    info_table.push(("Рік".to_string(), yr));
                }
            }

            let related = Self::parse_cards(&html, base)
                .into_iter()
                .filter(|c| c.url != item_url)
                .take(12)
                .collect();

            (
                title,
                description,
                poster,
                news_id,
                login_hash,
                info_table,
                related,
            )
        };

        let season_num = SEASON_NUM_RE
            .captures(&title)
            .and_then(|c| c.get(1))
            .and_then(|m| m.as_str().parse::<i32>().ok())
            .unwrap_or(1);

        let mut translators: Vec<Translator> = Vec::new();
        let mut seasons: Vec<SeasonTab> = Vec::new();
        let mut episodes: Vec<EpisodeTab> = Vec::new();
        let mut initial_streams: Option<StreamData> = None;
        let mut streams_map: HashMap<String, StreamData> = HashMap::new();
        let mut lazy_urls: HashMap<String, String> = HashMap::new();

        let media_id = ID_RE
            .captures(item_url)
            .and_then(|c| c.get(1))
            .map(|m| format!("at-{}", m.as_str()))
            .unwrap_or_else(|| item_url.to_string());

        if !news_id.is_empty() {
            let ajax_url = if login_hash.is_empty() {
                format!(
                    "{}/engine/ajax/playlists.php?news_id={}&xfield=playlist",
                    base, news_id
                )
            } else {
                format!(
                    "{}/engine/ajax/playlists.php?news_id={}&xfield=playlist&user_hash={}",
                    base,
                    news_id,
                    urlencoding::encode(&login_hash)
                )
            };

            if let Ok(text) = client.get_ajax(&ajax_url, Some(item_url)).await {
                if let Ok(json) = serde_json::from_str::<serde_json::Value>(&text) {
                    if let Some(resp_html) = json.get("response").and_then(|v| v.as_str()) {
                        let studios = Self::parse_playlists_html(resp_html);
                        let is_multi_episode = studios.iter().any(|s| s.episodes.len() > 1);
                        if is_multi_episode {
                            seasons.push(SeasonTab {
                                id: season_num.to_string(),
                                title: format!("{} сезон", season_num),
                            });
                        }

                        for (idx, studio) in studios.into_iter().enumerate() {
                            translators.push(Translator {
                                id: studio.translator_id.clone(),
                                name: studio.translator_name.clone(),
                                language: Some("uk".to_string()),
                                is_active: idx == 0,
                                is_premium: false,
                            });

                            for (ep_idx, (ep_num, embed_url)) in studio.episodes.iter().enumerate()
                            {
                                if idx == 0 && is_multi_episode {
                                    episodes.push(EpisodeTab {
                                        season_id: season_num.to_string(),
                                        episode_id: ep_num.to_string(),
                                        title: format!("Серія {}", ep_num),
                                    });
                                }

                                let payload = format!("embed|{}", embed_url);
                                lazy_urls.insert(
                                    format!(
                                        "{}|{}|{}|{}",
                                        media_id, studio.translator_id, season_num, ep_num
                                    ),
                                    payload.clone(),
                                );
                                lazy_urls.insert(
                                    format!("{}|{}|{}", studio.translator_id, season_num, ep_num),
                                    payload,
                                );

                                if idx == 0 && ep_idx == 0 {
                                    if let Ok(stream) =
                                        Self::resolve_embed_url(client, embed_url, item_url).await
                                    {
                                        initial_streams = Some(stream.clone());
                                        streams_map.insert(
                                            format!(
                                                "{}|{}|{}",
                                                studio.translator_id, season_num, ep_num
                                            ),
                                            stream,
                                        );
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }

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
    fn test_parse_anitube_cards() {
        let html = r##"
        <article class="story">
            <div class="box">
                <div class="story_c">
                    <h2><a href="https://anitube.in.ua/6085-monolog-travnic-3-sezon.html">Монолог травниці (3 сезон)</a></h2>
                    <div class="story_c_l">
                        <a href="https://anitube.in.ua/6085-monolog-travnic-3-sezon.html">
                            <span class="story_post"><img data-src="/uploads/posts/2026-10/poster.jpg" /></span>
                        </a>
                        <a href="https://anitube.in.ua/xfsearch/year/2026/">2026</a>
                    </div>
                </div>
            </div>
        </article>
        "##;
        let cards = AnitubeParser::parse_cards(html, ANITUBE_BASE);
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].id, "at-6085");
        assert_eq!(cards[0].title, "Монолог травниці (3 сезон)");
        assert_eq!(
            cards[0].poster,
            "https://anitube.in.ua/uploads/posts/2026-10/poster.jpg"
        );
        assert_eq!(cards[0].entity_type, "Аніме");
        assert_eq!(cards[0].misc_info, "2026");
    }

    #[test]
    fn test_parse_anitube_playlists_html() {
        let frag = r##"
        <div class="playlists-player">
          <div class="playlists-lists">
            <div class="playlists-items"><ul><li data-id="0_0">СУБТИТРИ</li><li data-id="0_1">ОЗВУЧЕННЯ</li></ul></div>
            <div class="playlists-items"><ul><li data-id="0_0_0">Рідний Голос</li><li data-id="0_1_0">FanVoxUA</li></ul></div>
          </div>
          <div class="playlists-videos"><div class="playlists-items"><ul>
            <li data-file="https://ashdi.vip/vod/101" data-id="0_0_0_0">1 серія</li>
            <li data-file="https://ashdi.vip/vod/201" data-id="0_1_0_0">1 серія</li>
            <li data-file="https://fenixplay.xyz/vod/abc" data-id="0_1_0_1">1 серія</li>
            <li data-file="https://ashdi.vip/vod/202" data-id="0_1_0_0">2 серія</li>
          </ul></div></div>
        </div>
        "##;

        let studios = AnitubeParser::parse_playlists_html(frag);
        assert_eq!(studios.len(), 2);
        // Dubbing ordered before subtitles
        assert_eq!(studios[0].translator_id, "anitube:0");
        assert_eq!(studios[0].translator_name, "FanVoxUA");
        assert_eq!(studios[0].episodes.len(), 2);
        assert_eq!(
            studios[0].episodes[0],
            (1, "https://ashdi.vip/vod/201".to_string())
        );
        assert_eq!(
            studios[0].episodes[1],
            (2, "https://ashdi.vip/vod/202".to_string())
        );

        assert_eq!(studios[1].translator_id, "anitube:1");
        assert_eq!(studios[1].translator_name, "Рідний Голос (Субтитри)");
        assert_eq!(studios[1].episodes.len(), 1);
    }
}
