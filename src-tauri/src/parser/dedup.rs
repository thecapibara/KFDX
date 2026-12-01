use std::collections::HashMap;
use std::sync::LazyLock;
use regex::Regex;

use crate::parser::models::MediaCard;

static YEAR_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(19\d{2}|20\d{2})\b").unwrap());
static SERIES_SLUG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"-s(?:19|20)\d{2}\.html$").unwrap());
static SEASON_SUFFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s*\(?\s*\d+\s*сезон[^)]*\)?").unwrap());

fn normalize_title_for_dedup(title: &str) -> String {
    // Take primary Ukrainian title before '/' if dual-title is present
    let primary = title.split('/').next().unwrap_or(title).trim();
    let without_season = SEASON_SUFFIX_RE.replace_all(primary, "");

    let mut out = String::with_capacity(without_season.len());
    let mut prev_space = true;
    for ch in without_season.chars() {
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(lc);
            }
            prev_space = false;
        } else if !prev_space && !matches!(ch, '\'' | '’' | 'ʼ' | '`') {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn card_kind(card: &MediaCard) -> &'static str {
    let et = card.entity_type.to_lowercase();
    let url = card.url.to_lowercase();
    if card.series_info.is_some()
        || et.contains("серіал")
        || et.contains("сезон")
        || url.contains("/series/")
        || SERIES_SLUG_RE.is_match(&url)
    {
        "series"
    } else {
        "film"
    }
}

fn extract_year(card: &MediaCard) -> Option<String> {
    YEAR_RE
        .find(&card.misc_info)
        .map(|m| m.as_str().to_string())
}

/// Deduplicates cards across providers (Eneyida + UASerials), keeping a single card per release
/// and merging alternate provider URLs into `alt_urls`.
pub fn deduplicate_cards(cards: Vec<MediaCard>) -> Vec<MediaCard> {
    let mut result: Vec<MediaCard> = Vec::with_capacity(cards.len());
    let mut by_exact_key: HashMap<String, usize> = HashMap::new();
    let mut by_title_kind: HashMap<String, Vec<(Option<String>, usize)>> = HashMap::new();
    let mut by_url: HashMap<String, usize> = HashMap::new();

    for card in cards {
        if card.url.is_empty() {
            continue;
        }
        if let Some(&idx) = by_url.get(&card.url) {
            if result[idx].rating.is_none() && card.rating.is_some() {
                result[idx].rating = card.rating;
            }
            continue;
        }

        let norm_title = normalize_title_for_dedup(&card.title);
        let kind = card_kind(&card);
        let year = extract_year(&card);

        let exact_key = format!("{}|{}|{}", norm_title, year.as_deref().unwrap_or(""), kind);
        let title_kind_key = format!("{}|{}", norm_title, kind);

        let mut matched_idx = by_exact_key.get(&exact_key).copied();

        // If exact key didn't match because one provider omits year, match by title+kind when years don't conflict
        if matched_idx.is_none() && !norm_title.is_empty() {
            if let Some(candidates) = by_title_kind.get(&title_kind_key) {
                for (existing_year, idx) in candidates {
                    let years_compatible = match (&year, existing_year) {
                        (Some(y1), Some(y2)) => y1 == y2,
                        _ => true,
                    };
                    if years_compatible {
                        matched_idx = Some(*idx);
                        break;
                    }
                }
            }
        }

        if let Some(idx) = matched_idx {
            let existing = &mut result[idx];
            if existing.url != card.url && !existing.alt_urls.contains(&card.url) {
                existing.alt_urls.push(card.url.clone());
            }
            for alt in card.alt_urls {
                if existing.url != alt && !existing.alt_urls.contains(&alt) {
                    existing.alt_urls.push(alt);
                }
            }
            if existing.rating.is_none() && card.rating.is_some() {
                existing.rating = card.rating;
            }
            if existing.series_info.is_none() && card.series_info.is_some() {
                existing.series_info = card.series_info;
            }
            by_url.insert(card.url, idx);
        } else {
            let idx = result.len();
            by_url.insert(card.url.clone(), idx);
            if !norm_title.is_empty() {
                by_exact_key.insert(exact_key, idx);
                by_title_kind
                    .entry(title_kind_key)
                    .or_default()
                    .push((year, idx));
            }
            result.push(card);
        }
    }

    result
}

#[cfg(test)]
mod tests {
    use super::*;

    fn make_card(id: &str, url: &str, title: &str, misc: &str, series: Option<&str>) -> MediaCard {
        MediaCard {
            id: id.to_string(),
            url: url.to_string(),
            title: title.to_string(),
            poster: "https://example.com/p.jpg".to_string(),
            entity_type: if series.is_some() { "Серіал" } else { "Фільм" }.to_string(),
            series_info: series.map(|s| s.to_string()),
            misc_info: misc.to_string(),
            rating: None,
            alt_urls: vec![],
        }
    }

    #[test]
    fn test_dedup_merges_eneyida_and_uaserials_into_single_card() {
        let c1 = make_card(
            "en-9866",
            "https://eneyida.tv/9866-dekster-voskresinnia.html",
            "Декстер: Воскресіння / Dexter: Resurrection",
            "2025 • США • Трилер",
            Some("1 сезон"),
        );
        let mut c2 = make_card(
            "uas_5511",
            "https://uaserials.com/5511-dekster-voskresinnia-s2025.html",
            "Декстер: Воскресіння (1 сезон)",
            "2025",
            Some("1 сезон 10 серій"),
        );
        c2.rating = Some("9.1".to_string());

        let deduped = deduplicate_cards(vec![c1, c2]);
        assert_eq!(deduped.len(), 1);
        assert_eq!(
            deduped[0].alt_urls,
            vec!["https://uaserials.com/5511-dekster-voskresinnia-s2025.html"]
        );
        assert_eq!(deduped[0].rating.as_deref(), Some("9.1"));
    }

    #[test]
    fn test_dedup_keeps_different_years_separate() {
        let c1 = make_card("1", "https://eneyida.tv/1-dune.html", "Дюна", "1984", None);
        let c2 = make_card("2", "https://uaserials.com/2-dune.html", "Дюна", "2021", None);

        let deduped = deduplicate_cards(vec![c1, c2]);
        assert_eq!(deduped.len(), 2);
    }
}
