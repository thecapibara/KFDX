use std::collections::HashMap;
use std::sync::LazyLock;

use aes::cipher::{block_padding::Pkcs7, BlockDecryptMut, KeyIvInit};
use base64::Engine;
use regex::Regex;
use scraper::{Html, Selector};
use serde::Deserialize;
use sha2::Sha512;

use crate::client::HttpClient;
use crate::parser::models::{
    EpisodeTab, FranchisePart, MediaCard, MediaDetails, SearchItem, SeasonTab, StreamData,
    StreamQuality, SubtitleTrack, Translator,
};

type Aes256CbcDec = cbc::Decryptor<aes::Aes256>;

pub const UASERIALS_BASE: &str = "https://uaserials.com";
const TAG_PASSPHRASE: &[u8] = b"297796CCB81D255125";

static SHORT_ITEM_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".short-item").unwrap());
static SHORT_IMG_A_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("a.short-img").unwrap());
static IMG_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("img").unwrap());
static TH_TITLE_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".th-title").unwrap());
static TH_ONAME_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".th-title-oname").unwrap());
static LABEL_1_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".short-label-level-1").unwrap());
static LABEL_2_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".short-label-level-2").unwrap());

static SEARCH_CARD_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("a.uas-card").unwrap());
static SEARCH_IMG_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("img.uas-card__img").unwrap());
static SEARCH_TITLE_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".uas-card__title").unwrap());
static SEARCH_ORIG_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".uas-card__orig").unwrap());
static SEARCH_YEAR_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".uas-card__year").unwrap());
static SEARCH_RATING_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".uas-card__rating").unwrap());

static ONAME_UA_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".oname_ua").unwrap());
static H1_TITLE_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("h1.short-title, h1").unwrap());
static ONAME_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".oname").unwrap());
static FPOSTER_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("img#fposter, .fimg img").unwrap());
static FTEXT_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".ftext.full-text, .full-text").unwrap());
static IMDB_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse(".short-rate-imdb span").unwrap());
static SHORT_LIST_LI_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("ul.short-list > li").unwrap());
static SPAN_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("span").unwrap());
static PLAYER_CONTROL_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("player-control").unwrap());

static ID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"/(\d+)-").unwrap());
static SLUG_YEAR_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:^|[-s])(19\d{2}|20\d{2})\.html$").unwrap());
static SERIES_SLUG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"-s(?:19|20)\d{2}\.html$").unwrap());
static TORTUGA_FILE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\bfile\s*:\s*"([^"]+)""#).unwrap());
static TORTUGA_SUB_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"\bsubtitle\s*:\s*"([^"]+)""#).unwrap());
static DUB_ENTRY_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\{([^}]+)\}(https?://[^(\s;]+)(?:\(subtitle:([^)]*)\))?").unwrap());
static SUB_TRACK_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?:\[([^\]]*)\])?(https?://[^\s,]+)").unwrap());
static NUM_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\d+").unwrap());

#[derive(Debug, Deserialize)]
struct EncryptedTag {
    ciphertext: String,
    iv: String,
    salt: String,
}

#[derive(Debug, Deserialize)]
struct PlayerTabEpisode {
    #[serde(default)]
    title: String,
    #[serde(default)]
    url: String,
}

#[derive(Debug, Deserialize)]
struct PlayerTab {
    #[serde(rename = "tabName", default)]
    tab_name: String,
    #[serde(default)]
    url: String,
    #[serde(default)]
    episodes: Vec<PlayerTabEpisode>,
}

#[derive(Debug, Deserialize)]
struct TortugaSeasonNode {
    #[serde(default)]
    title: String,
    #[serde(default)]
    number: String,
    #[serde(default)]
    season: Option<String>,
    #[serde(default)]
    folder: Vec<TortugaEpisodeNode>,
}

#[derive(Debug, Deserialize)]
struct TortugaEpisodeNode {
    #[serde(default)]
    title: String,
    #[serde(default)]
    number: String,
    #[serde(default)]
    file: String,
    #[serde(default)]
    subtitle: Option<String>,
}

pub struct UaserialsParser;

impl UaserialsParser {
    pub fn normalize_url(raw: &str, base: &str) -> String {
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            return String::new();
        }
        if trimmed.starts_with("//") {
            return format!("https:{}", trimmed);
        }
        if trimmed.starts_with("http://") || trimmed.starts_with("https://") {
            return trimmed.to_string();
        }
        let clean_base = base.trim_end_matches('/');
        if trimmed.starts_with('/') {
            format!("{}{}", clean_base, trimmed)
        } else {
            format!("{}/{}", clean_base, trimmed)
        }
    }

    /// Decrypts `<player-control data-tag1='...'>` JSON using PBKDF2-HMAC-SHA512 (999 iters) + AES-256-CBC.
    pub fn decrypt_player_tag(raw_json: &str) -> Option<String> {
        let tag: EncryptedTag = serde_json::from_str(raw_json.trim()).ok()?;
        let salt = hex::decode(tag.salt.trim()).ok()?;
        let iv = hex::decode(tag.iv.trim()).ok()?;
        let mut ct = base64::engine::general_purpose::STANDARD
            .decode(tag.ciphertext.trim())
            .ok()?;

        let mut key = [0u8; 32];
        pbkdf2::pbkdf2_hmac::<Sha512>(TAG_PASSPHRASE, &salt, 999, &mut key);

        let dec = Aes256CbcDec::new_from_slices(&key, &iv).ok()?;
        let plain_bytes = dec.decrypt_padded_mut::<Pkcs7>(&mut ct).ok()?;
        let plain = String::from_utf8(plain_bytes.to_vec()).ok()?;
        Some(plain.replace('\\', ""))
    }

    /// Decodes TortugaCore obfuscated strings: `btoa(seed_byte + xor_stream) + "=="`.
    pub fn decode_tortuga_string(encoded: &str) -> Option<String> {
        let trimmed = encoded.trim();
        if trimmed.is_empty() {
            return None;
        }
        let stripped = trimmed.strip_suffix("==").unwrap_or(trimmed);
        let raw = base64::engine::general_purpose::STANDARD
            .decode(stripped)
            .or_else(|_| {
                base64::engine::general_purpose::STANDARD_NO_PAD
                    .decode(stripped.trim_end_matches('='))
            })
            .ok()?;

        if raw.len() < 2 {
            return None;
        }
        let seed = raw[0];
        let mut out = Vec::with_capacity(raw.len() - 1);
        for (idx, &byte) in raw[1..].iter().enumerate() {
            let k = seed
                .wrapping_add(7u8.wrapping_mul((idx % 256) as u8))
                .wrapping_add(13);
            out.push(byte ^ k);
        }
        String::from_utf8(out).ok()
    }

    fn parse_subtitles(raw: &str) -> Vec<SubtitleTrack> {
        let mut tracks = Vec::new();
        for cap in SUB_TRACK_RE.captures_iter(raw.trim()) {
            let url = cap
                .get(2)
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            if url.is_empty() {
                continue;
            }
            let label = cap
                .get(1)
                .map(|m| m.as_str().trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Українські".to_string());
            if !tracks.iter().any(|t: &SubtitleTrack| t.url == url) {
                tracks.push(SubtitleTrack { label, url });
            }
        }
        tracks
    }

    fn genre_cat_id(section: &str, genre: &str) -> Option<&'static str> {
        match section {
            "/films" => match genre {
                "drama" => Some("29"),
                "comedy" => Some("30"),
                "melodrama" | "romance" => Some("31"),
                "fiction" => Some("32"),
                "fantasy" => Some("33"),
                "horror" => Some("34"),
                "thriller" => Some("35"),
                "detective" => Some("36"),
                "crime" => Some("37"),
                "action" => Some("38"),
                "western" => Some("39"),
                "family" => Some("40"),
                "adventures" => Some("41"),
                "historical" => Some("42"),
                "military" => Some("43"),
                "musical" => Some("44"),
                "biographical" => Some("46"),
                "documentary" => Some("47"),
                "sport" => Some("48"),
                "short" => Some("53"),
                _ => None,
            },
            "/series" => match genre {
                "miniseries" => Some("2"),
                "fiction" => Some("3"),
                "drama" => Some("4"),
                "detective" => Some("5"),
                "thriller" => Some("6"),
                "comedy" => Some("7"),
                "western" => Some("8"),
                "crime" => Some("9"),
                "biographical" => Some("10"),
                "horror" => Some("11"),
                "fantasy" => Some("12"),
                "action" => Some("13"),
                "melodrama" | "romance" => Some("14"),
                "adventures" => Some("16"),
                "historical" => Some("17"),
                "military" => Some("18"),
                "musical" => Some("19"),
                "family" => Some("20"),
                "documentary" => Some("25"),
                "reality" => Some("51"),
                "sport" => Some("54"),
                _ => None,
            },
            _ => None,
        }
    }

    pub fn build_catalog_url(
        base_url: &str,
        category: &str,
        genre: Option<&str>,
        filter: Option<&str>,
        page: Option<u32>,
    ) -> String {
        let base = base_url.trim_end_matches('/');

        if category == "new" || category == "home" {
            let sub = match genre {
                Some("films") => "/films",
                Some("series") => "/series",
                Some("cartoons") => "/fcartoon",
                Some("animation") | Some("anime") => "/anime",
                _ => "",
            };
            let mut url = if sub.is_empty() {
                format!("{}/", base)
            } else if filter == Some("popular") && sub != "/anime" {
                format!("{}{}/f/imdb=7.5;10/", base, sub)
            } else {
                format!("{}{}/", base, sub)
            };
            if let Some(p) = page.filter(|&p| p > 1) {
                url.push_str(&format!("page/{}/", p));
            }
            return url;
        }

        let section = match category {
            "films" => "/films",
            "series" => "/series",
            "cartoons" => {
                if genre == Some("cartoon_series") {
                    "/cartoons"
                } else {
                    "/fcartoon"
                }
            }
            "animation" | "anime" => "/anime",
            _ => "/films",
        };

        let mut segments: Vec<String> = Vec::new();
        if let Some(g) = genre {
            if let Some(cat_id) = Self::genre_cat_id(section, g) {
                segments.push(format!("cat={}", cat_id));
            }
        }
        if filter == Some("popular") && section != "/anime" {
            segments.push("imdb=7.5;10".to_string());
        }

        let mut url = if segments.is_empty() {
            format!("{}{}/", base, section)
        } else {
            format!("{}{}/f/{}/", base, section, segments.join("/"))
        };

        if let Some(p) = page.filter(|&p| p > 1) {
            url.push_str(&format!("page/{}/", p));
        }
        url
    }

    pub fn parse_catalog_cards(html: &str, base_url: &str, default_type: &str) -> Vec<MediaCard> {
        let doc = Html::parse_document(html);
        let base = base_url.trim_end_matches('/');
        let mut out = Vec::new();

        for item in doc.select(&SHORT_ITEM_SEL) {
            let link_el = match item.select(&SHORT_IMG_A_SEL).next() {
                Some(el) => el,
                None => continue,
            };
            let raw_href = match link_el.value().attr("href") {
                Some(h) if !h.trim().is_empty() => h.trim(),
                _ => continue,
            };
            let url = Self::normalize_url(raw_href, base);

            let id = ID_RE
                .captures(&url)
                .and_then(|c| c.get(1))
                .map(|m| format!("uas_{}", m.as_str()))
                .unwrap_or_else(|| url.clone());

            let poster = item
                .select(&IMG_SEL)
                .next()
                .and_then(|img| {
                    img.value()
                        .attr("data-src")
                        .or_else(|| img.value().attr("src").filter(|s| !s.contains("default.png")))
                })
                .map(|s| Self::normalize_url(s, base))
                .unwrap_or_default();

            let title = item
                .select(&TH_TITLE_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| {
                    item.select(&IMG_SEL)
                        .next()
                        .and_then(|img| img.value().attr("alt"))
                        .map(|s| s.trim().to_string())
                        .unwrap_or_default()
                });
            if title.is_empty() {
                continue;
            }

            let orig_title = item
                .select(&TH_ONAME_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(&title));

            let year_hint = SLUG_YEAR_RE
                .captures(&url)
                .and_then(|c| c.get(1))
                .map(|m| m.as_str().to_string());

            let misc_info = match (&year_hint, &orig_title) {
                (Some(y), Some(o)) => format!("{} • {}", y, o),
                (Some(y), None) => y.clone(),
                (None, Some(o)) => o.clone(),
                (None, None) => String::new(),
            };

            let l1 = item
                .select(&LABEL_1_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty());
            let l2 = item
                .select(&LABEL_2_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty());
            let series_info = match (l1, l2) {
                (Some(a), Some(b)) => Some(format!("{}, {}", a, b)),
                (Some(a), None) => Some(a),
                (None, Some(b)) => Some(b),
                (None, None) => None,
            };

            let entity_type = if default_type == "Аніме" || default_type == "Мультфільм" {
                default_type.to_string()
            } else if series_info.is_some() || SERIES_SLUG_RE.is_match(&url) {
                "Серіал".to_string()
            } else {
                default_type.to_string()
            };

            out.push(MediaCard {
                id,
                url,
                title,
                poster,
                entity_type,
                series_info,
                misc_info,
                rating: None,
                alt_urls: vec![],
            });
        }

        out
    }

    pub fn parse_search_cards(html: &str, base_url: &str) -> Vec<MediaCard> {
        let doc = Html::parse_document(html);
        let base = base_url.trim_end_matches('/');
        let mut out = Vec::new();

        for card in doc.select(&SEARCH_CARD_SEL) {
            let raw_href = match card.value().attr("href") {
                Some(h) if !h.trim().is_empty() => h.trim(),
                _ => continue,
            };
            let url = Self::normalize_url(raw_href, base);

            let id = card
                .value()
                .attr("data-uas-id")
                .map(|s| format!("uas_{}", s.trim()))
                .or_else(|| {
                    ID_RE
                        .captures(&url)
                        .and_then(|c| c.get(1))
                        .map(|m| format!("uas_{}", m.as_str()))
                })
                .unwrap_or_else(|| url.clone());

            let poster = card
                .select(&SEARCH_IMG_SEL)
                .next()
                .and_then(|img| {
                    img.value()
                        .attr("data-src")
                        .or_else(|| img.value().attr("src").filter(|s| !s.contains("default.png")))
                })
                .map(|s| Self::normalize_url(s, base))
                .unwrap_or_default();

            let title = card
                .select(&SEARCH_TITLE_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .unwrap_or_default();
            if title.is_empty() {
                continue;
            }

            let orig = card
                .select(&SEARCH_ORIG_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(&title));

            let year = card
                .select(&SEARCH_YEAR_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty());

            let rating = card
                .select(&SEARCH_RATING_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty() && s != "0" && s != "0.0");

            let misc_info = match (&year, &orig) {
                (Some(y), Some(o)) => format!("{} • {}", y, o),
                (Some(y), None) => y.clone(),
                (None, Some(o)) => o.clone(),
                (None, None) => String::new(),
            };

            let entity_type = if SERIES_SLUG_RE.is_match(&url) {
                "Серіал".to_string()
            } else {
                "Фільм".to_string()
            };

            out.push(MediaCard {
                id,
                url,
                title,
                poster,
                entity_type,
                series_info: None,
                misc_info,
                rating,
                alt_urls: vec![],
            });
        }

        if out.is_empty() {
            return Self::parse_catalog_cards(html, base, "Фільм");
        }
        out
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
            "cartoons" => {
                if genre == Some("cartoon_series") {
                    "Мультсеріал"
                } else {
                    "Мультфільм"
                }
            }
            "animation" | "anime" => "Аніме",
            _ => "Фільм",
        };

        // For the combined "cartoons" tab without an explicit sub-filter, fetch both
        // animated movies (/fcartoon/) and animated series (/cartoons/) and interleave them.
        if category == "cartoons" && genre.is_none() {
            let movies_url = Self::build_catalog_url(base, "cartoons", Some("cartoon_films"), filter, page);
            let series_url = Self::build_catalog_url(base, "cartoons", Some("cartoon_series"), filter, page);
            let (m_res, s_res) = tokio::join!(
                client.get_html(&movies_url, Some(base)),
                client.get_html(&series_url, Some(base)),
            );
            let m_cards = m_res
                .map(|h| Self::parse_catalog_cards(&h, base, "Мультфільм"))
                .unwrap_or_default();
            let s_cards = s_res
                .map(|h| Self::parse_catalog_cards(&h, base, "Мультфільм"))
                .unwrap_or_default();
            if m_cards.is_empty() && s_cards.is_empty() {
                return Err("Не вдалося завантажити мультфільми з UASerials".to_string());
            }
            let mut merged = Vec::with_capacity(m_cards.len() + s_cards.len());
            let mut m_it = m_cards.into_iter();
            let mut s_it = s_cards.into_iter();
            loop {
                match (m_it.next(), s_it.next()) {
                    (Some(a), Some(b)) => {
                        merged.push(a);
                        merged.push(b);
                    }
                    (Some(a), None) => merged.push(a),
                    (None, Some(b)) => merged.push(b),
                    (None, None) => break,
                }
            }
            return Ok(merged);
        }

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
        let url = format!("{}/index.php?do=search&subaction=search&story={}", base, encoded);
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
            .take(6)
            .map(|c| {
                let mut parts = c.misc_info.split(" • ");
                let year = parts
                    .next()
                    .map(|s| s.trim().to_string())
                    .filter(|s| s.len() == 4 && s.chars().all(|ch| ch.is_ascii_digit()));
                let orig_title = parts.next().map(|s| s.trim().to_string());
                SearchItem {
                    title: c.title,
                    orig_title,
                    year,
                    entity_type: Some(c.entity_type),
                    rating: c.rating,
                    url: c.url,
                }
            })
            .collect())
    }

    pub fn parse_tortuga_embed(
        embed_html: &str,
        fallback_dub: Option<&str>,
    ) -> Option<(
        Vec<Translator>,
        Vec<SeasonTab>,
        Vec<EpisodeTab>,
        HashMap<String, StreamData>,
        Option<StreamData>,
    )> {
        let enc_file = TORTUGA_FILE_RE
            .captures(embed_html)
            .and_then(|c| c.get(1))
            .map(|m| m.as_str())?;
        let decoded_file = Self::decode_tortuga_string(enc_file)?;
        let top_subs = TORTUGA_SUB_RE
            .captures(embed_html)
            .and_then(|c| c.get(1))
            .and_then(|m| Self::decode_tortuga_string(m.as_str()))
            .map(|s| Self::parse_subtitles(&s))
            .unwrap_or_default();

        let trimmed = decoded_file.trim();
        let mut translators: Vec<Translator> = Vec::new();
        let mut seasons: Vec<SeasonTab> = Vec::new();
        let mut episodes: Vec<EpisodeTab> = Vec::new();
        let mut streams_map: HashMap<String, StreamData> = HashMap::new();

        if trimmed.starts_with('[') {
            let season_nodes: Vec<TortugaSeasonNode> = serde_json::from_str(trimmed).ok()?;
            let mut dub_to_id: HashMap<String, String> = HashMap::new();

            for (s_idx, s_node) in season_nodes.into_iter().enumerate() {
                let s_num = s_node
                    .season
                    .as_deref()
                    .filter(|s| !s.is_empty())
                    .or_else(|| Some(s_node.number.as_str()).filter(|s| !s.is_empty()))
                    .and_then(|s| NUM_RE.find(s).map(|m| m.as_str().to_string()))
                    .unwrap_or_else(|| (s_idx + 1).to_string());
                let s_title = if s_node.title.trim().is_empty() {
                    format!("Сезон {}", s_num)
                } else {
                    s_node.title.trim().to_string()
                };

                if !seasons.iter().any(|s| s.id == s_num) {
                    seasons.push(SeasonTab {
                        id: s_num.clone(),
                        title: s_title,
                    });
                }

                for (e_idx, ep_node) in s_node.folder.into_iter().enumerate() {
                    let e_num = NUM_RE
                        .find(&ep_node.number)
                        .or_else(|| NUM_RE.find(&ep_node.title))
                        .map(|m| m.as_str().to_string())
                        .unwrap_or_else(|| (e_idx + 1).to_string());
                    let e_title = if ep_node.title.trim().is_empty() {
                        format!("Серія {}", e_num)
                    } else {
                        ep_node.title.trim().to_string()
                    };

                    if !episodes
                        .iter()
                        .any(|ep| ep.season_id == s_num && ep.episode_id == e_num)
                    {
                        episodes.push(EpisodeTab {
                            season_id: s_num.clone(),
                            episode_id: e_num.clone(),
                            title: e_title,
                        });
                    }

                    let ep_top_subs = ep_node
                        .subtitle
                        .as_deref()
                        .map(Self::parse_subtitles)
                        .unwrap_or_default();

                    let mut matched_any = false;
                    for cap in DUB_ENTRY_RE.captures_iter(&ep_node.file) {
                        matched_any = true;
                        let raw_dub = cap.get(1).map(|m| m.as_str().trim()).unwrap_or("Українська");
                        let hls_url = cap
                            .get(2)
                            .map(|m| m.as_str().trim().to_string())
                            .unwrap_or_default();
                        if hls_url.is_empty() {
                            continue;
                        }
                        let mut subs = cap
                            .get(3)
                            .map(|m| Self::parse_subtitles(m.as_str()))
                            .unwrap_or_default();
                        if subs.is_empty() {
                            subs = ep_top_subs.clone();
                        }

                        let tid = if let Some(existing) = dub_to_id.get(raw_dub) {
                            existing.clone()
                        } else {
                            let new_id = format!("uas:{}", translators.len());
                            let is_active = translators.is_empty();
                            translators.push(Translator {
                                id: new_id.clone(),
                                name: raw_dub.to_string(),
                                language: Some("Українська".to_string()),
                                is_active,
                                is_premium: false,
                            });
                            dub_to_id.insert(raw_dub.to_string(), new_id.clone());
                            new_id
                        };

                        let stream = StreamData {
                            qualities: vec![StreamQuality {
                                label: "1080p".to_string(),
                                hls_url: Some(hls_url),
                                mp4_url: None,
                            }],
                            default_quality: "1080p".to_string(),
                            subtitles: subs,
                            thumbnails: None,
                            is_premium: false,
                            cdn_host: None,
                            cdn_ping_ms: None,
                        };
                        streams_map.insert(format!("{}|{}|{}", tid, s_num, e_num), stream);
                    }

                    if !matched_any && ep_node.file.trim().starts_with("http") {
                        let raw_dub = fallback_dub.unwrap_or("Українська");
                        let tid = if let Some(existing) = dub_to_id.get(raw_dub) {
                            existing.clone()
                        } else {
                            let new_id = format!("uas:{}", translators.len());
                            let is_active = translators.is_empty();
                            translators.push(Translator {
                                id: new_id.clone(),
                                name: raw_dub.to_string(),
                                language: Some("Українська".to_string()),
                                is_active,
                                is_premium: false,
                            });
                            dub_to_id.insert(raw_dub.to_string(), new_id.clone());
                            new_id
                        };
                        let hls_url = ep_node.file.trim().to_string();
                        streams_map.insert(
                            format!("{}|{}|{}", tid, s_num, e_num),
                            StreamData {
                                qualities: vec![StreamQuality {
                                    label: "1080p".to_string(),
                                    hls_url: Some(hls_url),
                                    mp4_url: None,
                                }],
                                default_quality: "1080p".to_string(),
                                subtitles: ep_top_subs,
                                thumbnails: None,
                                is_premium: false,
                                cdn_host: None,
                                cdn_ping_ms: None,
                            },
                        );
                    }
                }
            }

            let default_stream = if let (Some(t), Some(ep)) = (translators.first(), episodes.first()) {
                streams_map
                    .get(&format!("{}|{}|{}", t.id, ep.season_id, ep.episode_id))
                    .cloned()
                    .or_else(|| streams_map.values().next().cloned())
            } else {
                streams_map.values().next().cloned()
            };

            return Some((translators, seasons, episodes, streams_map, default_stream));
        }

        // Single film (either `{Dub}url` list or plain `https://...m3u8`)
        let mut matched_any = false;
        for cap in DUB_ENTRY_RE.captures_iter(trimmed) {
            matched_any = true;
            let raw_dub = cap.get(1).map(|m| m.as_str().trim()).unwrap_or("Українська");
            let hls_url = cap
                .get(2)
                .map(|m| m.as_str().trim().to_string())
                .unwrap_or_default();
            if hls_url.is_empty() {
                continue;
            }
            let mut subs = cap
                .get(3)
                .map(|m| Self::parse_subtitles(m.as_str()))
                .unwrap_or_default();
            if subs.is_empty() {
                subs = top_subs.clone();
            }
            let tid = format!("uas:{}", translators.len());
            let is_active = translators.is_empty();
            translators.push(Translator {
                id: tid.clone(),
                name: raw_dub.to_string(),
                language: Some("Українська".to_string()),
                is_active,
                is_premium: false,
            });
            streams_map.insert(
                format!("{}|1|1", tid),
                StreamData {
                    qualities: vec![StreamQuality {
                        label: "1080p".to_string(),
                        hls_url: Some(hls_url),
                        mp4_url: None,
                    }],
                    default_quality: "1080p".to_string(),
                    subtitles: subs,
                    thumbnails: None,
                    is_premium: false,
                    cdn_host: None,
                    cdn_ping_ms: None,
                },
            );
        }

        if !matched_any && trimmed.starts_with("http") {
            let dub_name = fallback_dub
                .filter(|s| !s.trim().is_empty())
                .map(|s| s.trim().to_string())
                .unwrap_or_else(|| "Українська".to_string());
            let tid = "uas:0".to_string();
            translators.push(Translator {
                id: tid.clone(),
                name: dub_name,
                language: Some("Українська".to_string()),
                is_active: true,
                is_premium: false,
            });
            streams_map.insert(
                format!("{}|1|1", tid),
                StreamData {
                    qualities: vec![StreamQuality {
                        label: "1080p".to_string(),
                        hls_url: Some(trimmed.to_string()),
                        mp4_url: None,
                    }],
                    default_quality: "1080p".to_string(),
                    subtitles: top_subs,
                    thumbnails: None,
                    is_premium: false,
                    cdn_host: None,
                    cdn_ping_ms: None,
                },
            );
        }

        if streams_map.is_empty() {
            return None;
        }
        let default_stream = translators
            .first()
            .and_then(|t| streams_map.get(&format!("{}|1|1", t.id)))
            .cloned()
            .or_else(|| streams_map.values().next().cloned());

        Some((translators, seasons, episodes, streams_map, default_stream))
    }

    pub async fn get_details_with_streams(
        client: &HttpClient,
        item_url: &str,
    ) -> Result<(MediaDetails, HashMap<String, StreamData>), String> {
        let html = client
            .get_html(item_url, Some(UASERIALS_BASE))
            .await
            .map_err(|e| e.to_string())?;

        let (
            title,
            orig_title,
            media_id,
            poster,
            description,
            imdb_rating,
            info_table,
            default_dub,
            related,
            embed_targets,
        ) = {
            let doc = Html::parse_document(&html);

            let title = doc
                .select(&ONAME_UA_SEL)
                .next()
                .or_else(|| doc.select(&H1_TITLE_SEL).next())
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty())
                .unwrap_or_else(|| "Без назви".to_string());

            let oname_el = doc.select(&ONAME_SEL).next();
            let orig_title = oname_el
                .as_ref()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty() && !s.eq_ignore_ascii_case(&title));

            let media_id = oname_el
                .and_then(|el| el.value().attr("data-id"))
                .map(|id| format!("uas_{}", id.trim()))
                .or_else(|| {
                    ID_RE
                        .captures(item_url)
                        .and_then(|c| c.get(1))
                        .map(|m| format!("uas_{}", m.as_str()))
                })
                .unwrap_or_else(|| item_url.to_string());

            let poster = doc
                .select(&FPOSTER_SEL)
                .next()
                .and_then(|img| img.value().attr("src").or_else(|| img.value().attr("data-src")))
                .map(|s| Self::normalize_url(s, UASERIALS_BASE))
                .unwrap_or_default();

            let description = doc
                .select(&FTEXT_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .unwrap_or_default();

            let imdb_rating = doc
                .select(&IMDB_SEL)
                .next()
                .map(|el| el.text().collect::<String>().trim().to_string())
                .filter(|s| !s.is_empty());

            let mut info_table: Vec<(String, String)> = Vec::new();
            let mut default_dub: Option<String> = None;

            for li in doc.select(&SHORT_LIST_LI_SEL) {
                let label = li
                    .select(&SPAN_SEL)
                    .next()
                    .map(|s| s.text().collect::<String>().trim().trim_end_matches(':').to_string())
                    .unwrap_or_default();
                let low_label = label.to_lowercase();
                if label.is_empty()
                    || low_label.contains("списки")
                    || low_label.contains("добірки")
                {
                    continue;
                }
                let full_li = li.text().collect::<String>();
                let val = full_li
                    .trim()
                    .strip_prefix(&format!("{}:", label))
                    .unwrap_or(&full_li)
                    .trim()
                    .to_string();
                if val.is_empty() {
                    continue;
                }
                if low_label.contains("переклад") || low_label.contains("озвуч") {
                    default_dub = Some(val.clone());
                }
                info_table.push((label, val));
            }

            let related = Self::parse_catalog_cards(&html, UASERIALS_BASE, "Фільм")
                .into_iter()
                .filter(|c| c.url != item_url)
                .take(12)
                .collect::<Vec<_>>();

            let mut embed_targets: Vec<(Option<String>, String)> = Vec::new();
            let mut seen_urls: std::collections::HashSet<String> = std::collections::HashSet::new();
            if let Some(ctrl) = doc.select(&PLAYER_CONTROL_SEL).next() {
                for attr in ["data-tag1", "data-tag2"] {
                    if let Some(raw_tag) = ctrl.value().attr(attr) {
                        if let Some(decrypted) = Self::decrypt_player_tag(raw_tag) {
                            if let Ok(tabs) = serde_json::from_str::<Vec<PlayerTab>>(&decrypted) {
                                for tab in tabs {
                                    let low_name = tab.tab_name.to_lowercase();
                                    if low_name.contains("трейлер") || low_name.contains("trailer") {
                                        continue;
                                    }
                                    if !tab.url.trim().is_empty() {
                                        let norm = Self::normalize_url(&tab.url, UASERIALS_BASE);
                                        if seen_urls.insert(norm.clone()) {
                                            embed_targets.push((None, norm));
                                        }
                                    }
                                    for ep in tab.episodes {
                                        let low_ep = ep.title.to_lowercase();
                                        if low_ep.contains("трейлер") || low_ep.contains("trailer") {
                                            continue;
                                        }
                                        if !ep.url.trim().is_empty() {
                                            let norm = Self::normalize_url(&ep.url, UASERIALS_BASE);
                                            if seen_urls.insert(norm.clone()) {
                                                let dub = {
                                                    let t = ep.title.trim();
                                                    if t.is_empty() { None } else { Some(t.to_string()) }
                                                };
                                                embed_targets.push((dub, norm));
                                            }
                                        }
                                    }
                                }
                            }
                        }
                    }
                }
            }

            (
                title,
                orig_title,
                media_id,
                poster,
                description,
                imdb_rating,
                info_table,
                default_dub,
                related,
                embed_targets,
            )
        };

        let mut translators: Vec<Translator> = Vec::new();
        let mut seasons: Vec<SeasonTab> = Vec::new();
        let mut episodes: Vec<EpisodeTab> = Vec::new();
        let mut initial_streams: Option<StreamData> = None;
        let mut streams_map: HashMap<String, StreamData> = HashMap::new();

        for (dub_label, emb_url) in embed_targets.into_iter().take(8) {
            if let Ok(emb_html) = client.get_html(&emb_url, Some(UASERIALS_BASE)).await {
                if let Some((trs, seas, eps, map, def)) = Self::parse_tortuga_embed(
                    &emb_html,
                    dub_label.as_deref().or(default_dub.as_deref()),
                ) {
                    if !seas.is_empty() {
                        translators = trs;
                        seasons = seas;
                        episodes = eps;
                        streams_map = map;
                        initial_streams = def;
                        break;
                    }

                    for tr in trs {
                        let old_prefix = format!("{}|", tr.id);
                        let matching_entries: Vec<(String, StreamData)> = map
                            .iter()
                            .filter(|(k, _)| k.starts_with(&old_prefix))
                            .map(|(k, v)| (k[old_prefix.len()..].to_string(), v.clone()))
                            .collect();
                        let sample_hls = matching_entries
                            .first()
                            .and_then(|(_, st)| st.qualities.first())
                            .and_then(|q| q.hls_url.as_deref());
                        let dup_name = translators
                            .iter()
                            .any(|t| t.name.eq_ignore_ascii_case(tr.name.trim()));
                        let dup_hls = sample_hls.is_some_and(|hls| {
                            streams_map.values().any(|st| {
                                st.qualities
                                    .iter()
                                    .any(|q| q.hls_url.as_deref() == Some(hls))
                            })
                        });
                        if dup_name && dup_hls {
                            continue;
                        }

                        let new_tid = format!("uas:{}", translators.len());
                        let is_active = translators.is_empty();
                        translators.push(Translator {
                            id: new_tid.clone(),
                            name: tr.name,
                            language: tr.language,
                            is_active,
                            is_premium: tr.is_premium,
                        });
                        for (rest, st) in matching_entries {
                            streams_map.insert(format!("{}|{}", new_tid, rest), st);
                        }
                        if initial_streams.is_none() {
                            initial_streams = streams_map
                                .get(&format!("{}|1|1", new_tid))
                                .cloned()
                                .or_else(|| def.clone());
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

        Ok((details, streams_map))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_tortuga_xor_decode() {
        // Encode a known URL with seed=0x2a using the inverse of decode_tortuga_string
        let plain = "https://calypso.tortuga.tw/hls/test/index.m3u8";
        let seed = 0x2au8;
        let mut raw = vec![seed];
        for (idx, b) in plain.as_bytes().iter().enumerate() {
            let k = seed
                .wrapping_add(7u8.wrapping_mul((idx % 256) as u8))
                .wrapping_add(13);
            raw.push(b ^ k);
        }
        let encoded = format!(
            "{}==",
            base64::engine::general_purpose::STANDARD.encode(&raw)
        );
        let decoded = UaserialsParser::decode_tortuga_string(&encoded).expect("decode tortuga");
        assert_eq!(decoded, plain);
    }

    #[test]
    fn test_build_catalog_url_filters_and_genres() {
        assert_eq!(
            UaserialsParser::build_catalog_url(UASERIALS_BASE, "films", Some("horror"), None, None),
            "https://uaserials.com/films/f/cat=34/"
        );
        assert_eq!(
            UaserialsParser::build_catalog_url(
                UASERIALS_BASE,
                "series",
                Some("fiction"),
                Some("popular"),
                Some(2)
            ),
            "https://uaserials.com/series/f/cat=3/imdb=7.5;10/page/2/"
        );
        assert_eq!(
            UaserialsParser::build_catalog_url(
                UASERIALS_BASE,
                "cartoons",
                Some("cartoon_series"),
                None,
                None
            ),
            "https://uaserials.com/cartoons/"
        );
        assert_eq!(
            UaserialsParser::build_catalog_url(UASERIALS_BASE, "animation", None, None, None),
            "https://uaserials.com/anime/"
        );
    }

    #[test]
    fn test_parse_uaserials_catalog_and_search_cards() {
        let catalog_html = r#"
        <div class="short-item k592eab width-16">
            <div class="short-cols fx-row">
                <a class="short-img img-fit" href="https://uaserials.com/12865-12-12-12.html" data-ml>
                    <img class="lazyload" data-src="https://uaserials.com/posters/12865.jpg" src="/media/default.png" alt="12 12 12">
                    <div class="short-label short-label-level-1"><span>1 сезон</span></div>
                    <div class="short-label short-label-level-2"><span>4 серії з 8</span></div>
                </a>
                <div class="th-title truncate">12 12 12</div>
                <div class="th-title-oname truncate">Twelve</div>
            </div>
        </div>
        "#;
        let cards = UaserialsParser::parse_catalog_cards(catalog_html, UASERIALS_BASE, "Фільм");
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].id, "uas_12865");
        assert_eq!(cards[0].entity_type, "Серіал");
        assert_eq!(cards[0].series_info.as_deref(), Some("1 сезон, 4 серії з 8"));
        assert_eq!(cards[0].misc_info, "Twelve");

        let search_html = r#"
        <a class="uas-card" href="https://uaserials.com/5427-dyuna-2021.html" data-uas-id="5427">
            <span class="uas-card__poster">
                <img class="uas-card__img lazyload" data-src="/posters/5427.jpg" src="/media/default.png" />
                <span class="uas-card__rating">8.0</span>
                <span class="uas-card__year">2021</span>
            </span>
            <span class="uas-card__body">
                <span class="uas-card__title"><mark>Дюна</mark></span>
                <span class="uas-card__orig">Dune: Part One</span>
            </span>
        </a>
        "#;
        let scards = UaserialsParser::parse_search_cards(search_html, UASERIALS_BASE);
        assert_eq!(scards.len(), 1);
        assert_eq!(scards[0].id, "uas_5427");
        assert_eq!(scards[0].title, "Дюна");
        assert_eq!(scards[0].poster, "https://uaserials.com/posters/5427.jpg");
        assert_eq!(scards[0].rating.as_deref(), Some("8.0"));
        assert_eq!(scards[0].misc_info, "2021 • Dune: Part One");
    }

    #[test]
    fn test_parse_tortuga_series_tree_and_subtitles() {
        let tree_json = r#"[{"title":"Сезон 1","number":"1","season":"1","folder":[{"id":"1-1","title":"Серія 1","number":"1","file":"{ТакТребаПродакшн}https://cdn.example.com/a.m3u8(subtitle:[Українські]https://cdn.example.com/a.vtt);{Струґачка}https://cdn.example.com/b.m3u8(subtitle:)"}]}]"#;
        let seed = 0x55u8;
        let mut raw = vec![seed];
        for (idx, b) in tree_json.as_bytes().iter().enumerate() {
            let k = seed
                .wrapping_add(7u8.wrapping_mul((idx % 256) as u8))
                .wrapping_add(13);
            raw.push(b ^ k);
        }
        let encoded = format!(
            "{}==",
            base64::engine::general_purpose::STANDARD.encode(&raw)
        );
        let html = format!(r#"new TortugaCore({{id:"x",file:"{}",skin:"uaserials"}});"#, encoded);

        let (trs, seas, eps, map, def) =
            UaserialsParser::parse_tortuga_embed(&html, None).expect("parse tortuga");
        assert_eq!(trs.len(), 2);
        assert_eq!(trs[0].name, "ТакТребаПродакшн");
        assert_eq!(trs[1].name, "Струґачка");
        assert_eq!(seas.len(), 1);
        assert_eq!(eps.len(), 1);
        let s0 = map.get("uas:0|1|1").expect("first dub stream");
        assert_eq!(s0.qualities[0].hls_url.as_deref(), Some("https://cdn.example.com/a.m3u8"));
        assert_eq!(s0.subtitles.len(), 1);
        assert_eq!(s0.subtitles[0].url, "https://cdn.example.com/a.vtt");
        assert!(def.is_some());
    }

    #[tokio::test]
    #[ignore]
    async fn live_uaserials_end_to_end() {
        use std::sync::Arc;
        use crate::client::PersistentCookieStore;

        let store = Arc::new(PersistentCookieStore::in_memory());
        let client = HttpClient::new(store, None).expect("http client");

        // 1. Catalog + Genre + IMDb filter
        let films = UaserialsParser::get_catalog(&client, UASERIALS_BASE, "films", None, None, None)
            .await
            .expect("films catalog");
        assert!(!films.is_empty(), "films catalog should not be empty");

        let horror = UaserialsParser::get_catalog(
            &client,
            UASERIALS_BASE,
            "films",
            Some("horror"),
            Some("popular"),
            None,
        )
        .await
        .expect("horror popular catalog");
        assert!(!horror.is_empty(), "horror+popular should return cards");

        // 2. Search
        let search = UaserialsParser::search_media(&client, UASERIALS_BASE, "Дюна")
            .await
            .expect("search Дюна");
        assert!(!search.is_empty(), "search should return results");

        // 3. Film details & Tortuga HLS stream
        let (film_det, film_streams) = UaserialsParser::get_details_with_streams(
            &client,
            "https://uaserials.com/5427-dyuna-2021.html",
        )
        .await
        .expect("Dune details");
        assert!(!film_det.translators.is_empty(), "film should have translator");
        let hls = film_det
            .initial_streams
            .as_ref()
            .and_then(|s| s.qualities.first())
            .and_then(|q| q.hls_url.as_deref())
            .expect("film HLS URL");
        assert!(hls.contains(".m3u8"), "unexpected film URL: {}", hls);
        assert!(!film_streams.is_empty());

        // 4. Multi-season series details & streams
        let (ser_det, ser_streams) = UaserialsParser::get_details_with_streams(
            &client,
            "https://uaserials.com/853-dyvni-dyva-s2016.html",
        )
        .await
        .expect("Stranger Things details");
        assert!(ser_det.seasons.len() >= 4, "expected >= 4 seasons, got {}", ser_det.seasons.len());
        assert!(!ser_det.episodes.is_empty(), "series should have episodes");
        assert!(ser_det.translators.len() >= 2, "series should have >= 2 dubs");
        assert!(ser_streams.len() > 10, "expected many episode streams");
        println!(
            "[LIVE UASERIALS] films={}, horror={}, search={}, dune_hls={}, st_seasons={}, st_streams={}",
            films.len(),
            horror.len(),
            search.len(),
            hls,
            ser_det.seasons.len(),
            ser_streams.len()
        );
    }

    #[test]
    fn test_parse_uaserials_player_tab_with_episodes_array() {
        let json = r#"[
            {
                "tabName": "Плеєр",
                "autoswitch": false,
                "episodes": [
                    {"title": "1+1", "url": "https://tortuga.tw/vod/5775"},
                    {"title": "Новий канал", "url": "https://tortuga.tw/vod/133067"},
                    {"title": "Дубляж", "url": "https://tortuga.tw/vod/133066"}
                ]
            },
            {"tabName": "Трейлер", "url": "https://tortuga.tw/vod/5774"}
        ]"#;
        let tabs: Vec<PlayerTab> = serde_json::from_str(json).expect("parse PlayerTab array");
        assert_eq!(tabs.len(), 2);
        assert_eq!(tabs[0].episodes.len(), 3);
        assert_eq!(tabs[0].episodes[0].title, "1+1");
        assert_eq!(tabs[0].episodes[2].url, "https://tortuga.tw/vod/133066");
        assert_eq!(tabs[1].url, "https://tortuga.tw/vod/5774");
    }
}
