use regex::Regex;
use scraper::{Html, Selector};
use std::collections::HashMap;
use std::sync::LazyLock;

use crate::client::HttpClient;
use crate::parser::models::{
    EpisodeTab, FranchisePart, MediaCard, MediaDetails, SearchItem, SeasonTab, StreamData,
    Translator,
};
use crate::parser::playerjs::parse_playerjs_html;

pub const ENEYIDA_BASE: &str = "https://eneyida.tv";

static SHORT_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("article.short, div.short").unwrap());
static SHORT_TITLE_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("a.short_title, .short_title a, .short_title").unwrap());
static SHORT_SUBTITLE_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".short_subtitle").unwrap());
static SHORT_META_BOTTOM_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".metaBottom").unwrap());
static SHORT_IMG_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".short_img img, img").unwrap());
static H1_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("h1").unwrap());
static META_DESC_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(r#"meta[name="description"]"#).unwrap());
static FULL_DESC_P_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("#full_content-desc p, .full_content-desc p").unwrap());
static FULL_SUBTITLE_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".full_header-subtitle").unwrap());
static FULL_IMDB_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".r_imdb span, .r_imdb").unwrap());
static FULL_BG_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(".full_header__bg-img").unwrap());
static FULL_INFO_LI_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse("#full_info li").unwrap());
static FULL_IMG_SEL: LazyLock<Selector> = LazyLock::new(|| {
    Selector::parse(".full_content-poster img, .full_img img, .fposter img, .poster img").unwrap()
});
static OG_IMG_SEL: LazyLock<Selector> =
    LazyLock::new(|| Selector::parse(r#"meta[property="og:image"]"#).unwrap());
static IFRAME_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("iframe[src]").unwrap());
static SPAN_SEL: LazyLock<Selector> = LazyLock::new(|| Selector::parse("span").unwrap());
static ID_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"/(\d+)-[^/]+\.html").unwrap());
static YEAR_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(19\d{2}|20\d{2})\b").unwrap());
static BG_URL_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"url\(['"]?([^'")]+)['"]?\)"#).unwrap());

pub struct EneyidaParser;

impl EneyidaParser {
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

    pub fn parse_cards(html: &str, base_url: &str, default_type: &str) -> Vec<MediaCard> {
        let doc = Html::parse_document(html);
        let mut out = Vec::new();
        let mut seen = std::collections::HashSet::new();

        for el in doc.select(&SHORT_SEL) {
            let Some(title_el) = el.select(&SHORT_TITLE_SEL).next() else {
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
                .map(|m| format!("en-{}", m.as_str()))
                .unwrap_or_else(|| url.clone());

            if !seen.insert(id.clone()) {
                continue;
            }

            let poster = el
                .select(&SHORT_IMG_SEL)
                .next()
                .and_then(|img| {
                    img.value()
                        .attr("data-src")
                        .or_else(|| img.value().attr("src"))
                })
                .map(|s| Self::normalize_url(s, base_url))
                .unwrap_or_default();

            let subtitle = el
                .select(&SHORT_SUBTITLE_SEL)
                .next()
                .map(|s| {
                    s.text()
                        .collect::<String>()
                        .replace('\u{2022}', " • ")
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .unwrap_or_default();

            let misc_info = subtitle;

            let series_info = el
                .select(&SHORT_META_BOTTOM_SEL)
                .next()
                .map(|m| {
                    m.text()
                        .collect::<String>()
                        .split_whitespace()
                        .collect::<Vec<_>>()
                        .join(" ")
                })
                .filter(|s| {
                    let low = s.to_lowercase();
                    !s.is_empty() && (low.contains("сезон") || low.contains("сері"))
                });

            let entity_type = if default_type == "Аніме" || default_type == "Мультфільм"
            {
                default_type.to_string()
            } else if series_info.is_some() {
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

    pub fn build_catalog_url(
        base_url: &str,
        category: &str,
        genre: Option<&str>,
        filter: Option<&str>,
        page: Option<u32>,
        year_from: Option<u32>,
        year_to: Option<u32>,
    ) -> String {
        let base = base_url.trim_end_matches('/');

        // "new" (Новинки) maps optional sub-category filter (`films`, `series`, `cartoons`, `animation`)
        if category == "new" {
            let sub = match genre {
                Some("films") => "films/",
                Some("series") => "series/",
                Some("cartoons") => "cartoon/",
                Some("animation") | Some("anime") => "anime/",
                _ => "",
            };
            let mut url = format!("{}/{}", base, sub);
            if filter == Some("popular") && !sub.is_empty() {
                let p_cat = match genre {
                    Some("series") => "2",
                    Some("cartoons") => "3",
                    Some("animation") | Some("anime") => "5",
                    _ => "1",
                };
                url = format!("{}/f/p.cat={}/sort=rating/order=desc/", base, p_cat);
            }
            if let Some(p) = page.filter(|&p| p > 1) {
                url.push_str(&format!("page/{}/", p));
            }
            return url;
        }

        let (cat_path, p_cat) = match category {
            "films" => ("films", "1"),
            "series" => ("series", "2"),
            "cartoons" => ("cartoon", "3"),
            "animation" | "anime" => ("anime", "5"),
            _ => ("films", "1"),
        };

        let o_cat = genre.and_then(|g| match g {
            "action" => Some("6"),
            "western" => Some("7"),
            "military" => Some("8"),
            "detective" => Some("9"),
            "documentary" => Some("10"),
            "drama" => Some("11"),
            "horror" => Some("12"),
            "historical" => Some("13"),
            "comedy" => Some("14"),
            "crime" => Some("15"),
            "musical" => Some("16"),
            "adventures" => Some("17"),
            "melodrama" | "romance" => Some("18"),
            "family" => Some("19"),
            "thriller" => Some("20"),
            "fiction" => Some("21"),
            "fantasy" => Some("22"),
            "biographical" => Some("29"),
            _ => None,
        });

        let has_year = year_from.is_some() || year_to.is_some();
        let is_popular = filter == Some("popular");
        let mut url = if o_cat.is_some() || is_popular || has_year {
            let mut parts = vec![format!("{}/f", base)];
            if let Some(oc) = o_cat {
                parts.push(format!("o.cat={}", oc));
            }
            parts.push(format!("p.cat={}", p_cat));
            if has_year {
                let from = year_from.unwrap_or(1950);
                let to = year_to.unwrap_or(2026);
                parts.push(format!("r.year={};{}", from, to));
            }
            if is_popular {
                parts.push("sort=rating/order=desc".to_string());
            }
            format!("{}/", parts.join("/"))
        } else {
            format!("{}/{}/", base, cat_path)
        };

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
        year_from: Option<u32>,
        year_to: Option<u32>,
    ) -> Result<Vec<MediaCard>, String> {
        let base = base_url.trim_end_matches('/');
        let default_type = match category {
            "series" => "Серіал",
            "cartoons" => "Мультфільм",
            "animation" | "anime" => "Аніме",
            _ => "Фільм",
        };
        let url = Self::build_catalog_url(base, category, genre, filter, page, year_from, year_to);
        let html = client
            .get_html(&url, None)
            .await
            .map_err(|e| e.to_string())?;
        Ok(Self::parse_cards(&html, base, default_type))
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
        Ok(Self::parse_cards(&html, base, "Фільм"))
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

    pub fn extract_poster_from_html(html: &str, base: &str) -> String {
        let doc = Html::parse_document(html);
        Self::extract_poster_from_doc(&doc, base)
    }

    fn extract_poster_from_doc(doc: &Html, base: &str) -> String {
        doc.select(&FULL_IMG_SEL)
            .filter_map(|img| {
                img.value()
                    .attr("src")
                    .map(str::trim)
                    .filter(|s| !s.is_empty() && !s.starts_with("data:"))
                    .or_else(|| {
                        img.value()
                            .attr("data-src")
                            .map(str::trim)
                            .filter(|s| !s.is_empty() && !s.starts_with("data:"))
                    })
            })
            .next()
            .or_else(|| {
                doc.select(&OG_IMG_SEL)
                    .next()
                    .and_then(|m| m.value().attr("content"))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
            })
            .map(|s| Self::normalize_url(s, base))
            .unwrap_or_default()
    }

    fn parse_detail_html(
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
        Option<String>,
        Vec<MediaCard>,
        Option<String>,
    ) {
        let doc = Html::parse_document(html);

        let title = doc
            .select(&H1_SEL)
            .next()
            .map(|el| el.text().collect::<String>().trim().to_string())
            .filter(|s| !s.is_empty())
            .unwrap_or_else(|| "Без назви".to_string());

        let full_desc: String = doc
            .select(&FULL_DESC_P_SEL)
            .map(|p| {
                p.text()
                    .collect::<String>()
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .filter(|s| !s.is_empty())
            .collect::<Vec<_>>()
            .join("\n\n");

        let description = if !full_desc.is_empty() {
            full_desc
        } else {
            doc.select(&META_DESC_SEL)
                .next()
                .and_then(|m| m.value().attr("content"))
                .map(|s| s.trim().to_string())
                .unwrap_or_default()
        };

        let poster = Self::extract_poster_from_doc(&doc, base);

        let high_res_poster = doc
            .select(&FULL_BG_SEL)
            .next()
            .and_then(|el| el.value().attr("style"))
            .and_then(|style| BG_URL_RE.captures(style))
            .and_then(|c| c.get(1))
            .map(|m| Self::normalize_url(m.as_str(), base));

        let imdb_rating = doc
            .select(&FULL_IMDB_SEL)
            .next()
            .map(|el| el.text().collect::<String>().trim().to_string())
            .filter(|s| {
                s.parse::<f32>()
                    .map(|v| v > 0.0)
                    .unwrap_or_else(|_| s.chars().any(|c| c.is_ascii_digit()))
            });

        let mut info_table: Vec<(String, String)> = Vec::new();
        let mut orig_title = doc
            .select(&FULL_SUBTITLE_SEL)
            .next()
            .map(|el| {
                el.text()
                    .collect::<String>()
                    .split_whitespace()
                    .collect::<Vec<_>>()
                    .join(" ")
            })
            .filter(|s| !s.is_empty());

        for li in doc.select(&FULL_INFO_LI_SEL) {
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
            let full_li = li.text().collect::<String>();
            let val = full_li
                .trim()
                .strip_prefix(&format!("{}:", label))
                .unwrap_or(&full_li)
                .trim()
                .to_string();
            if !label.is_empty() && !val.is_empty() {
                if orig_title.is_none() && label.to_lowercase().contains("оригінал") {
                    orig_title = Some(val.clone());
                }
                info_table.push((label, val));
            }
        }

        let related = Self::parse_cards(html, base, "Фільм")
            .into_iter()
            .filter(|c| c.url != item_url)
            .take(12)
            .collect();

        let mut player_url: Option<String> = None;
        for ifr in doc.select(&IFRAME_SEL) {
            if let Some(src) = ifr.value().attr("src") {
                let low = src.to_lowercase();
                if low.contains("youtube") || low.contains("youtu.be") {
                    continue;
                }
                if low.contains("hdvbua")
                    || low.contains("ashdi")
                    || low.contains("tortuga")
                    || low.contains("/embed/")
                {
                    player_url = Some(Self::normalize_url(src, base));
                    break;
                }
            }
        }

        (
            title,
            description,
            poster,
            high_res_poster,
            imdb_rating,
            info_table,
            orig_title,
            related,
            player_url,
        )
    }

    pub async fn get_details_with_streams(
        client: &HttpClient,
        item_url: &str,
    ) -> Result<(MediaDetails, HashMap<String, StreamData>), String> {
        let base = ENEYIDA_BASE;
        let html = client
            .get_html(item_url, Some(base))
            .await
            .map_err(|e| e.to_string())?;

        let (
            title,
            description,
            poster,
            high_res_poster,
            imdb_rating,
            info_table,
            orig_title,
            related,
            player_url,
        ) = Self::parse_detail_html(&html, item_url, base);

        let mut translators: Vec<Translator> = Vec::new();
        let mut seasons: Vec<SeasonTab> = Vec::new();
        let mut episodes: Vec<EpisodeTab> = Vec::new();
        let mut initial_streams: Option<StreamData> = None;
        let mut streams_map: HashMap<String, StreamData> = HashMap::new();

        if let Some(p_url) = player_url {
            if let Ok(p_html) = client.get_html(&p_url, Some(item_url)).await {
                if let Some(parsed) = parse_playerjs_html(&p_html, "eneyida", "Українська")
                {
                    translators = parsed.translators;
                    seasons = parsed.seasons;
                    episodes = parsed.episodes;
                    initial_streams = parsed.default_stream;
                    streams_map = parsed.streams_map;
                }
            }
        }

        let media_id = ID_RE
            .captures(item_url)
            .and_then(|c| c.get(1))
            .map(|m| format!("en-{}", m.as_str()))
            .unwrap_or_else(|| item_url.to_string());

        let details = MediaDetails {
            id: media_id,
            url: item_url.to_string(),
            title,
            orig_title,
            poster,
            high_res_poster,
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
    fn test_parse_eneyida_short_card() {
        let html = r##"
        <article class="short related_item ignore-select clearfix">
            <div class="short_in">
                <a class="short_img img_box with_mask" href="https://eneyida.tv/10188-vyprobuvannia-vognem.html">
                    <img data-src="/uploads/posts/2026-08/images.webp" alt="Poster">
                </a>
                <a class="short_title" href="https://eneyida.tv/10188-vyprobuvannia-vognem.html">Випробування вогнем / Серця у вогні</a>
                <div class="short_subtitle"><a href="#">2026</a> &bull; Hearts on Fire</div>
            </div>
        </article>
        "##;
        let cards = EneyidaParser::parse_cards(html, ENEYIDA_BASE, "Фільм");
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].id, "en-10188");
        assert_eq!(cards[0].title, "Випробування вогнем / Серця у вогні");
        assert_eq!(
            cards[0].poster,
            "https://eneyida.tv/uploads/posts/2026-08/images.webp"
        );
        assert_eq!(cards[0].entity_type, "Фільм");
        assert_eq!(cards[0].series_info, None);
        assert_eq!(cards[0].misc_info, "2026 • Hearts on Fire");
    }

    #[test]
    fn test_parse_eneyida_series_card_with_meta_bottom() {
        let html = r##"
        <article class="short related_item ignore-select clearfix">
            <div class="short_in">
                <a class="short_img img_box with_mask" href="https://eneyida.tv/8177-korol-talsy-2022.html">
                    <img data-src="/uploads/posts/2022-11/tulsa-king-2022.jpg" alt="Poster">
                    <div class="metaBottom label_quel-camrip">4 сезон 9 серія</div>
                </a>
                <a class="short_title" href="https://eneyida.tv/8177-korol-talsy-2022.html">Король Талси</a>
                <div class="short_subtitle"><a href="#">2022</a> &bull; Tulsa King</div>
            </div>
        </article>
        "##;
        let cards = EneyidaParser::parse_cards(html, ENEYIDA_BASE, "Фільм");
        assert_eq!(cards.len(), 1);
        assert_eq!(cards[0].id, "en-8177");
        assert_eq!(cards[0].entity_type, "Серіал");
        assert_eq!(cards[0].series_info.as_deref(), Some("4 сезон 9 серія"));
        assert_eq!(cards[0].misc_info, "2022 • Tulsa King");
    }

    #[test]
    fn test_parse_eneyida_detail_page_poster_and_metadata() {
        let html = r##"
        <html>
        <head>
            <meta name="description" content="Truncated meta description..." />
        </head>
        <body>
            <header class="full_header">
                <div class="full_header-bg">
                    <div class="full_header__bg-img" style="background-image: url(/uploads/posts/2019-11/1573754274_1.jpg);"></div>
                </div>
                <div class="full_header-inner">
                    <div class="full_header-title">
                        <div class="full_content-poster img_box">
                            <img src="/uploads/posts/2020-10/1602611460_1.jpg" alt="Постер до Гаррі Поттер" />
                        </div>
                        <h1>Гаррі Поттер і філософський камінь</h1>
                        <div class="full_header-subtitle">Harry Potter and the Philosopher's Stone</div>
                    </div>
                </div>
            </header>
            <div class="full_content fx_row">
                <div class="full_content-poster img_box">
                    <img data-src="/uploads/posts/2020-10/1602611460_1.jpg" alt="Fallback" />
                </div>
                <ul class="full_info" id="full_info">
                    <li><span>Рік:</span> <a href="#">2001</a></li>
                    <li><span>Тривалість:</span> 02:32:22</li>
                </ul>
                <div class="r_imdb" data-label="IMDb"> <span>7.6</span></div>
            </div>
            <article class="full_content-desc" id="full_content-desc">
                <p>Повний опис фільму про хлопчика, який вижив.</p>
                <p>Другий абзац опису без обрізання.</p>
            </article>
            <iframe src="https://hdvbua.pro/embed/12345"></iframe>
        </body>
        </html>
        "##;

        let (
            title,
            desc,
            poster,
            high_res_poster,
            imdb_rating,
            info_table,
            orig_title,
            _related,
            player_url,
        ) = EneyidaParser::parse_detail_html(
            html,
            "https://eneyida.tv/1451-garri-potter-i-filosofskyy-kamin-2001.html",
            ENEYIDA_BASE,
        );

        assert_eq!(title, "Гаррі Поттер і філософський камінь");
        assert_eq!(
            poster,
            "https://eneyida.tv/uploads/posts/2020-10/1602611460_1.jpg"
        );
        assert_eq!(
            high_res_poster.as_deref(),
            Some("https://eneyida.tv/uploads/posts/2019-11/1573754274_1.jpg")
        );
        assert_eq!(
            orig_title.as_deref(),
            Some("Harry Potter and the Philosopher's Stone")
        );
        assert_eq!(imdb_rating.as_deref(), Some("7.6"));
        assert_eq!(
            desc,
            "Повний опис фільму про хлопчика, який вижив.\n\nДругий абзац опису без обрізання."
        );
        assert!(info_table.iter().any(|(k, v)| k == "Рік" && v == "2001"));
        assert_eq!(
            player_url.as_deref(),
            Some("https://hdvbua.pro/embed/12345")
        );
    }
}
