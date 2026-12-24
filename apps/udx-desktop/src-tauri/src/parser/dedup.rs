use regex::Regex;
use std::collections::HashMap;
use std::sync::LazyLock;

use crate::parser::models::{MediaCard, SearchItem, Translator};

static YEAR_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\b(19\d{2}|20\d{2})\b").unwrap());
static PURE_YEAR_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(19|20)\d{2}$").unwrap());
static SERIES_SLUG_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"-s(?:19|20)\d{2}\.html$").unwrap());
static SEASON_SUFFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i)\s*\(?\s*\d+\s*сезон[^)]*\)?").unwrap());

fn fold_latin_diacritic(ch: char) -> char {
    match ch {
        'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' => 'a',
        'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ĕ' | 'ė' | 'ę' | 'ě' => 'e',
        'ì' | 'í' | 'î' | 'ï' | 'ĩ' | 'ī' | 'ĭ' | 'į' => 'i',
        'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ø' | 'ō' | 'ŏ' | 'ő' => 'o',
        'ù' | 'ú' | 'û' | 'ü' | 'ũ' | 'ū' | 'ŭ' | 'ů' | 'ű' | 'ų' => 'u',
        'ç' | 'ć' | 'ĉ' | 'ċ' | 'č' => 'c',
        'ñ' | 'ń' | 'ņ' | 'ň' => 'n',
        'ý' | 'ÿ' | 'ŷ' => 'y',
        'ł' | 'ĺ' | 'ļ' | 'ľ' => 'l',
        'ś' | 'ŝ' | 'ş' | 'š' => 's',
        'ź' | 'ż' | 'ž' => 'z',
        'ř' | 'ŕ' | 'ŗ' => 'r',
        'ď' | 'đ' => 'd',
        'ť' | 'ţ' => 't',
        _ => ch,
    }
}

fn fold_char(ch: char) -> char {
    match ch {
        // Ukrainian/Russian spelling variants that should compare equal.
        'ґ' => 'г',
        'ё' => 'е',
        _ => fold_latin_diacritic(ch),
    }
}

fn normalize_key_part(raw: &str) -> String {
    let without_season = SEASON_SUFFIX_RE.replace_all(raw.trim(), "");

    let mut out = String::with_capacity(without_season.len());
    let mut prev_space = true;
    for ch in without_season.chars() {
        if ch.is_alphanumeric() {
            for lc in ch.to_lowercase() {
                out.push(fold_char(lc));
            }
            prev_space = false;
        } else if !prev_space && !matches!(ch, '\'' | '’' | 'ʼ' | '`') {
            out.push(' ');
            prev_space = true;
        }
    }
    out.trim().to_string()
}

fn push_unique_keys_from_text(text: &str, keys: &mut Vec<String>) {
    for part in text.split('/') {
        let trimmed = part.trim();
        if trimmed.is_empty() || PURE_YEAR_RE.is_match(trimmed) {
            continue;
        }
        let norm = normalize_key_part(trimmed);
        if norm.chars().count() >= 2 && !PURE_YEAR_RE.is_match(&norm) && !keys.contains(&norm) {
            keys.push(norm);
        }
    }
}

fn extract_all_dedup_keys(card: &MediaCard) -> Vec<String> {
    let mut keys = Vec::new();
    push_unique_keys_from_text(&card.title, &mut keys);
    for segment in card.misc_info.split('•') {
        push_unique_keys_from_text(segment, &mut keys);
    }
    keys
}

fn card_kind(card: &MediaCard) -> &'static str {
    let et = card.entity_type.to_lowercase();
    let url = card.url.to_lowercase();
    if et.contains("аніме") || url.contains("/anime/") || url.contains("anitube.") {
        "anime"
    } else if card.series_info.is_some()
        || et.contains("серіал")
        || et.contains("сезон")
        || url.contains("/series/")
        || url.contains("/serials/")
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

fn provider_tag(url: &str) -> &'static str {
    let low = url.to_lowercase();
    if low.contains("uaserials.") {
        "uaserials"
    } else if low.contains("eneyida.") {
        "eneyida"
    } else if low.contains("uafix.") {
        "uafix"
    } else if low.contains("anitube.") {
        "anitube"
    } else {
        "other"
    }
}

fn is_strong_cross_kind_key(k: &str) -> bool {
    k.chars().any(|c| c.is_ascii_alphabetic()) || k.split_whitespace().count() >= 2
}

/// Deduplicates cards across providers, keeping a single card per release
/// and merging alternate provider URLs into `alt_urls`.
/// Matches across all `/`-separated title variants and original titles in `misc_info`,
/// including cross-provider kind mismatches when guarded by year or strong multi-word/original keys.
pub fn deduplicate_cards(cards: Vec<MediaCard>) -> Vec<MediaCard> {
    let mut result: Vec<MediaCard> = Vec::with_capacity(cards.len());
    let mut by_key: HashMap<String, Vec<usize>> = HashMap::new();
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

        let keys = extract_all_dedup_keys(&card);
        let kind = card_kind(&card);
        let year = extract_year(&card);
        let prov = provider_tag(&card.url);

        let mut best_match: Option<(u8, usize)> = None;

        for k in &keys {
            let Some(candidates) = by_key.get(k) else {
                continue;
            };
            for &idx in candidates {
                let existing = &result[idx];
                let ex_year = extract_year(existing);
                let ex_kind = card_kind(existing);

                if let (Some(y1), Some(y2)) = (&year, &ex_year) {
                    if y1 != y2 {
                        continue;
                    }
                }

                let same_prov = prov != "other" && prov == provider_tag(&existing.url);
                let both_years = year.is_some() && ex_year.is_some();

                let rank = if kind == ex_kind {
                    if both_years {
                        0
                    } else {
                        1
                    }
                } else if same_prov {
                    continue;
                } else if both_years {
                    2
                } else if is_strong_cross_kind_key(k) {
                    3
                } else {
                    continue;
                };

                if best_match.is_none_or(|(best_rank, _)| rank < best_rank) {
                    best_match = Some((rank, idx));
                    if rank == 0 {
                        break;
                    }
                }
            }
            if best_match.is_some_and(|(rank, _)| rank == 0) {
                break;
            }
        }

        if let Some((_, idx)) = best_match {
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
            let existing_weak_poster = existing.poster.trim().is_empty()
                || existing.poster.to_lowercase().contains("uafix.");
            let incoming_better_poster =
                !card.poster.trim().is_empty() && !card.poster.to_lowercase().contains("uafix.");
            if existing_weak_poster && incoming_better_poster {
                existing.poster = card.poster;
            }
            if card.misc_info.len() > existing.misc_info.len() {
                existing.misc_info = card.misc_info;
            }
            for k in &keys {
                let entries = by_key.entry(k.clone()).or_default();
                if !entries.contains(&idx) {
                    entries.push(idx);
                }
            }
            by_url.insert(card.url, idx);
        } else {
            let idx = result.len();
            by_url.insert(card.url.clone(), idx);
            for k in &keys {
                let entries = by_key.entry(k.clone()).or_default();
                if !entries.contains(&idx) {
                    entries.push(idx);
                }
            }
            result.push(card);
        }
    }

    result
}

/// Interleaves search autocomplete items round-robin across N providers and deduplicates across title variants.
pub fn interleave_and_dedup_search_items_multi(
    lists: Vec<Vec<SearchItem>>,
    limit: usize,
) -> Vec<SearchItem> {
    let total: usize = lists.iter().map(|l| l.len()).sum();
    let mut mixed = Vec::with_capacity(total);
    let mut iters: Vec<_> = lists.into_iter().map(|l| l.into_iter()).collect();

    loop {
        let mut pushed = false;
        for it in &mut iters {
            if let Some(item) = it.next() {
                mixed.push(item);
                pushed = true;
            }
        }
        if !pushed {
            break;
        }
    }

    let mut out: Vec<SearchItem> = Vec::with_capacity(limit.min(mixed.len()));
    let mut seen_by_key: HashMap<String, Vec<Option<String>>> = HashMap::new();

    for item in mixed {
        if out.len() >= limit {
            break;
        }
        let mut keys = Vec::new();
        push_unique_keys_from_text(&item.title, &mut keys);
        if let Some(ref orig) = item.orig_title {
            push_unique_keys_from_text(orig, &mut keys);
        }
        let item_year = item
            .year
            .as_deref()
            .and_then(|y| YEAR_RE.find(y).map(|m| m.as_str().to_string()));

        let is_dup = keys.iter().any(|k| {
            seen_by_key.get(k).is_some_and(|years| {
                years
                    .iter()
                    .any(|existing_y| match (&item_year, existing_y) {
                        (Some(y1), Some(y2)) => y1 == y2,
                        _ => true,
                    })
            })
        });

        if is_dup {
            continue;
        }

        for k in keys {
            seen_by_key.entry(k).or_default().push(item_year.clone());
        }
        out.push(item);
    }

    out
}

/// Interleaves search autocomplete items 1:1 round-robin and deduplicates across title & original title variants.
pub fn interleave_and_dedup_search_items(
    a: Vec<SearchItem>,
    b: Vec<SearchItem>,
    limit: usize,
) -> Vec<SearchItem> {
    interleave_and_dedup_search_items_multi(vec![a, b], limit)
}

/// Interleaves cards from N providers round-robin (equal tandem) and deduplicates shared titles.
pub fn interleave_multi(lists: Vec<Vec<MediaCard>>) -> Vec<MediaCard> {
    let total: usize = lists.iter().map(|l| l.len()).sum();
    let mut mixed = Vec::with_capacity(total);
    let mut iters: Vec<_> = lists.into_iter().map(|l| l.into_iter()).collect();

    loop {
        let mut pushed = false;
        for it in &mut iters {
            if let Some(card) = it.next() {
                mixed.push(card);
                pushed = true;
            }
        }
        if !pushed {
            break;
        }
    }

    deduplicate_cards(mixed)
}

/// Interleaves two provider lists 1:1 round-robin (equal tandem) and deduplicates shared titles.
pub fn interleave_tandem(a: Vec<MediaCard>, b: Vec<MediaCard>) -> Vec<MediaCard> {
    interleave_multi(vec![a, b])
}

/// Appends provider suffix ONLY when two or more translators share the same normalized name,
/// plus always labels UAFLIX's generic single-dub names so it is clear which source it is.
pub fn disambiguate_translator_names(translators: &mut [Translator]) {
    let mut counts: HashMap<String, usize> = HashMap::new();
    for tr in translators.iter() {
        let key = normalize_key_part(&tr.name);
        if !key.is_empty() {
            *counts.entry(key).or_insert(0) += 1;
        }
    }
    let is_generic_uaflix_name = |name: &str| {
        let key = normalize_key_part(name);
        key == "українська"
            || key == "український"
            || key.starts_with("озвучення")
            || key.starts_with("плеєр")
    };
    for tr in translators.iter_mut() {
        let key = normalize_key_part(&tr.name);
        let needs_provider_tag = counts.get(&key).copied().unwrap_or(0) > 1
            || (tr.id.starts_with("uafix:") && is_generic_uaflix_name(&tr.name));
        if needs_provider_tag {
            let tag = if tr.id.starts_with("uas:") {
                Some("UASerials")
            } else if tr.id.starts_with("eneyida:") {
                Some("Eneyida")
            } else if tr.id.starts_with("uafix:") {
                Some("UAFLIX")
            } else if tr.id.starts_with("anitube:") {
                Some("AniTube")
            } else {
                None
            };
            if let Some(provider) = tag {
                if !tr.name.contains(provider) {
                    tr.name = format!("{} • {}", tr.name, provider);
                }
            }
        }
    }
}

fn search_relevance_tier(card: &MediaCard, q_norm: &str, q_words: &[&str]) -> u8 {
    let keys = extract_all_dedup_keys(card);
    let mut best = 5u8;
    for k in keys {
        let tier = if k == q_norm {
            0
        } else if k.starts_with(q_norm) {
            1
        } else if k.contains(q_norm) {
            2
        } else if q_words.len() >= 2 && q_words.iter().all(|w| k.contains(w)) {
            3
        } else if q_words
            .iter()
            .any(|w| w.chars().count() >= 3 && k.contains(w))
        {
            4
        } else {
            5
        };
        if tier < best {
            best = tier;
            if best == 0 {
                break;
            }
        }
    }
    best
}

/// Stable-ranks deduplicated search results by title relevance while preserving round-robin order within each tier.
pub fn rank_search_results(mut cards: Vec<MediaCard>, query: &str) -> Vec<MediaCard> {
    let q_norm = normalize_key_part(query);
    if q_norm.is_empty() {
        return cards;
    }
    let q_words: Vec<&str> = q_norm.split_whitespace().collect();
    cards.sort_by_key(|card| search_relevance_tier(card, &q_norm, &q_words));
    cards
}

/// Drops clearly unrelated provider hits (e.g. Harry Potter / Spider-Man when searching
/// for "Гарфілд") once the query already has at least three strong matches.
///
/// Provider search engines are fuzzy and return lots of noise, but a typo query may only
/// produce weak hits. In that case the full list is kept so the fuzzy-correction pass can
/// still recover the intended title.
pub fn filter_irrelevant_search_results(
    mut cards: Vec<MediaCard>,
    query: &str,
) -> (Vec<MediaCard>, usize) {
    let q_norm = normalize_key_part(query);
    if q_norm.is_empty() {
        return (cards, 0);
    }
    let q_words: Vec<&str> = q_norm.split_whitespace().collect();
    let mut scored: Vec<(u8, MediaCard)> = cards
        .drain(..)
        .map(|card| (search_relevance_tier(&card, &q_norm, &q_words), card))
        .collect();
    scored.sort_by_key(|(tier, _)| *tier);

    let strong = scored.iter().filter(|(tier, _)| *tier <= 3).count();
    if strong >= 3 {
        scored.retain(|(tier, _)| *tier <= 3);
    }

    (scored.into_iter().map(|(_, card)| card).collect(), strong)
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
            entity_type: if series.is_some() {
                "Серіал"
            } else {
                "Фільм"
            }
            .to_string(),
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
        let c2 = make_card(
            "2",
            "https://uaserials.com/2-dune.html",
            "Дюна",
            "2021",
            None,
        );

        let deduped = deduplicate_cards(vec![c1, c2]);
        assert_eq!(deduped.len(), 2);
    }

    #[test]
    fn test_interleave_tandem_alternates_equally_and_deduplicates() {
        let a = vec![
            make_card(
                "en-1",
                "https://eneyida.tv/1-alpha.html",
                "Альфа",
                "2024",
                None,
            ),
            make_card(
                "en-2",
                "https://eneyida.tv/2-shared.html",
                "Спільний фільм",
                "2025",
                None,
            ),
            make_card(
                "en-3",
                "https://eneyida.tv/3-gamma.html",
                "Гамма",
                "2023",
                None,
            ),
        ];
        let b = vec![
            make_card(
                "uas_1",
                "https://uaserials.com/1-beta.html",
                "Бета",
                "2024",
                None,
            ),
            make_card(
                "uas_2",
                "https://uaserials.com/2-shared.html",
                "Спільний фільм",
                "2025 • США • Бойовик",
                None,
            ),
            make_card(
                "uas_3",
                "https://uaserials.com/3-delta.html",
                "Дельта",
                "2022",
                None,
            ),
        ];

        let merged = interleave_tandem(a, b);
        let titles: Vec<&str> = merged.iter().map(|c| c.title.as_str()).collect();
        assert_eq!(
            titles,
            vec!["Альфа", "Бета", "Спільний фільм", "Гамма", "Дельта"]
        );
        assert_eq!(
            merged[2].alt_urls,
            vec!["https://uaserials.com/2-shared.html"]
        );
        assert_eq!(merged[2].misc_info, "2025 • США • Бойовик");
    }

    #[test]
    fn test_dedup_merges_by_slash_variant_and_original_title() {
        let c1 = make_card(
            "en-wind",
            "https://eneyida.tv/100-viter-duzhchaie.html",
            "Вітер дужчає / Здійнявся вітер",
            "2013 • Kaze tachinu",
            None,
        );
        let c2 = make_card(
            "uas_wind",
            "https://uaserials.com/200-zdijnyavsya-viter.html",
            "Здійнявся вітер",
            "2013 • Kaze tachinu",
            None,
        );
        let merged = interleave_tandem(vec![c1], vec![c2]);
        assert_eq!(merged.len(), 1);
        assert_eq!(
            merged[0].alt_urls,
            vec!["https://uaserials.com/200-zdijnyavsya-viter.html"]
        );
    }

    #[test]
    fn test_dedup_merges_different_ukrainian_translations_with_same_orig_title() {
        let c1 = make_card(
            "en-wind",
            "https://eneyida.tv/100-viter-duzhchaie.html",
            "Вітер дужчає",
            "2013 • Kaze tachinu",
            None,
        );
        let c2 = make_card(
            "uas_wind",
            "https://uaserials.com/200-zdijnyavsya-viter.html",
            "Здійнявся вітер",
            "2013 • Kaze tachinu",
            None,
        );
        let merged = interleave_tandem(vec![c1], vec![c2]);
        assert_eq!(merged.len(), 1);
        assert_eq!(
            merged[0].alt_urls,
            vec!["https://uaserials.com/200-zdijnyavsya-viter.html"]
        );
    }

    #[test]
    fn test_interleave_and_dedup_search_items_merges_variants() {
        let a = vec![
            SearchItem {
                title: "Вітер дужчає / Здійнявся вітер".to_string(),
                orig_title: Some("Kaze tachinu".to_string()),
                year: Some("2013".to_string()),
                entity_type: Some("Аніме".to_string()),
                rating: None,
                url: "https://eneyida.tv/100.html".to_string(),
            },
            SearchItem {
                title: "Дюна".to_string(),
                orig_title: Some("Dune".to_string()),
                year: Some("2021".to_string()),
                entity_type: Some("Фільм".to_string()),
                rating: None,
                url: "https://eneyida.tv/101.html".to_string(),
            },
        ];
        let b = vec![
            SearchItem {
                title: "Здійнявся вітер".to_string(),
                orig_title: Some("Kaze tachinu".to_string()),
                year: Some("2013".to_string()),
                entity_type: Some("Аніме".to_string()),
                rating: None,
                url: "https://uaserials.com/200.html".to_string(),
            },
            SearchItem {
                title: "Дюна".to_string(),
                orig_title: Some("Dune".to_string()),
                year: Some("1984".to_string()),
                entity_type: Some("Фільм".to_string()),
                rating: None,
                url: "https://uaserials.com/201.html".to_string(),
            },
        ];
        let merged = interleave_and_dedup_search_items(a, b, 10);
        assert_eq!(merged.len(), 3);
        assert_eq!(merged[0].url, "https://eneyida.tv/100.html");
        assert_eq!(merged[1].url, "https://eneyida.tv/101.html");
        assert_eq!(merged[2].url, "https://uaserials.com/201.html");
    }

    #[test]
    fn test_disambiguate_translator_names_only_labels_collisions() {
        let mut translators = vec![
            Translator {
                id: "eneyida:0".to_string(),
                name: "Дубляж".to_string(),
                language: Some("uk".to_string()),
                is_active: true,
                is_premium: false,
            },
            Translator {
                id: "uas:0".to_string(),
                name: "Дубляж".to_string(),
                language: Some("Українська".to_string()),
                is_active: false,
                is_premium: false,
            },
            Translator {
                id: "uas:1".to_string(),
                name: "Цікава Ідея".to_string(),
                language: Some("Українська".to_string()),
                is_active: false,
                is_premium: false,
            },
        ];

        disambiguate_translator_names(&mut translators);
        assert_eq!(translators[0].name, "Дубляж • Eneyida");
        assert_eq!(translators[1].name, "Дубляж • UASerials");
        assert_eq!(translators[2].name, "Цікава Ідея");
    }

    #[test]
    fn test_disambiguate_labels_generic_uafix_translator_even_without_collision() {
        let mut translators = vec![
            Translator {
                id: "uafix:0".to_string(),
                name: "Українська".to_string(),
                language: Some("uk".to_string()),
                is_active: true,
                is_premium: false,
            },
            Translator {
                id: "uas:0".to_string(),
                name: "Sunnysiders".to_string(),
                language: Some("Українська".to_string()),
                is_active: false,
                is_premium: false,
            },
        ];

        disambiguate_translator_names(&mut translators);
        assert_eq!(translators[0].name, "Українська • UAFLIX");
        assert_eq!(translators[1].name, "Sunnysiders");
    }

    #[test]
    fn test_interleave_multi_dedups_four_providers_cleanly() {
        let mut c_en = make_card(
            "en-1",
            "https://eneyida.tv/1.html",
            "Монолог травниці",
            "2024 • Kusuriya",
            Some("1 сезон"),
        );
        c_en.entity_type = "Аніме".to_string();
        let mut c_uas = make_card(
            "ua-1",
            "https://uaserials.com/1.html",
            "Монолог фармацевта",
            "2024 • Kusuriya",
            Some("1 сезон"),
        );
        c_uas.entity_type = "Аніме".to_string();
        let c_uf1 = make_card(
            "uf-1",
            "https://uafix.net/films/whalefall/",
            "Падіння кита",
            "Whalefall",
            None,
        );
        let mut c_uf2 = make_card(
            "uf-2",
            "https://uafix.net/anime/kusuriya/",
            "Монолог травниці",
            "Kusuriya",
            None,
        );
        c_uf2.entity_type = "Аніме".to_string();
        let mut c_at = make_card(
            "at-1",
            "https://anitube.in.ua/6085-kusuriya.html",
            "Монолог травниці",
            "2024",
            None,
        );
        c_at.entity_type = "Аніме".to_string();

        let merged = interleave_multi(vec![
            vec![c_en],
            vec![c_uas],
            vec![c_uf1, c_uf2],
            vec![c_at],
        ]);
        // Only 2 unique titles: Kusuriya (all 4 merged!) + Whalefall
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].alt_urls.len(), 3);
        assert_eq!(merged[1].id, "uf-1");
    }

    #[test]
    fn test_dedup_merges_cross_provider_anime_and_series_variants() {
        let mut uf_anime = make_card(
            "uf-rayearth",
            "https://uafix.net/serials/magic-knight-rayearth/",
            "Чарівний лицар Рейарт",
            "Magic Knight Rayearth",
            None,
        );
        uf_anime.entity_type = "Серіал".to_string();
        let mut at_anime = make_card(
            "at-rayearth",
            "https://anitube.in.ua/100-rayearth.html",
            "Чарівний лицар Рейарт",
            "2026",
            None,
        );
        at_anime.entity_type = "Аніме".to_string();

        let en_dune = make_card(
            "en-dune",
            "https://eneyida.tv/101-dune-prophecy.html",
            "Дюна: Пророцтво",
            "2024 • Dune: Prophecy",
            None,
        );
        let mut uf_dune = make_card(
            "uf-dune",
            "https://uafix.net/serials/dune-prophecy/",
            "Дюна. Пророцтво",
            "Dune: Prophecy",
            None,
        );
        uf_dune.entity_type = "Серіал".to_string();

        let mut uas_inv = make_card(
            "uas-inv",
            "https://uaserials.com/invincible.html",
            "Невколупний",
            "Invincible",
            None,
        );
        uas_inv.entity_type = "Мультфільм".to_string();
        let mut uf_inv = make_card(
            "uf-inv",
            "https://uafix.net/serials/invincible/",
            "Невколупний / Невразливий",
            "Невразливий / Invincible",
            None,
        );
        uf_inv.entity_type = "Серіал".to_string();

        let deduped =
            deduplicate_cards(vec![uf_anime, at_anime, en_dune, uf_dune, uas_inv, uf_inv]);
        assert_eq!(deduped.len(), 3);
        assert_eq!(deduped[0].alt_urls.len(), 1);
        assert_eq!(deduped[1].alt_urls.len(), 1);
        assert_eq!(deduped[2].alt_urls.len(), 1);
    }

    #[test]
    fn test_dedup_keeps_single_cyrillic_cross_kind_and_same_provider_separate() {
        let uf_gangs = make_card(
            "uf-hoods",
            "https://uafix.net/films/hoods/",
            "Гангстери",
            "Громили / Hoods",
            None,
        );
        let mut at_gangsta = make_card(
            "at-gangsta",
            "https://anitube.in.ua/200-gangsta.html",
            "Ґанґста / Гангстери",
            "2015",
            None,
        );
        at_gangsta.entity_type = "Аніме".to_string();

        let en_batman_movie = make_card(
            "en-batman-film",
            "https://eneyida.tv/1-the-batman.html",
            "Бетмен",
            "2022 • The Batman",
            None,
        );
        let mut en_batman_series = make_card(
            "en-batman-series",
            "https://eneyida.tv/2-the-batman.html",
            "Бетмен",
            "The Batman",
            Some("1 сезон"),
        );
        en_batman_series.entity_type = "Серіал".to_string();

        let deduped = deduplicate_cards(vec![
            uf_gangs,
            at_gangsta,
            en_batman_movie,
            en_batman_series,
        ]);
        assert_eq!(deduped.len(), 4);
    }

    #[test]
    fn test_filter_irrelevant_search_results_drops_noise_for_strong_query() {
        let cards = vec![
            make_card(
                "uf-garfild",
                "https://uaserials.com/4418-garfild.html",
                "Гарфілд",
                "2004 • Garfield",
                None,
            ),
            make_card(
                "uf-garfild-kino",
                "https://uaserials.com/8872-garfild-u-kino.html",
                "Ґарфілд у кіно",
                "2024 • The Garfield Movie",
                None,
            ),
            make_card(
                "uf-garfild-2",
                "https://uaserials.com/4419-garfild-2.html",
                "Гарфілд 2",
                "2006 • Garfield: A Tale of Two Kitties",
                None,
            ),
            make_card(
                "uas-hp",
                "https://uaserials.com/1695-hp.html",
                "Гаррі Поттер і філософський камінь",
                "2001 • Harry Potter and the Sorcerer's Stone",
                None,
            ),
            make_card(
                "en-spider",
                "https://eneyida.tv/6941-spider.html",
                "Людина-павук: Додому шляху нема",
                "2021 • Spider-Man: No Way Home",
                None,
            ),
        ];

        let (filtered, strong) = filter_irrelevant_search_results(cards, "Гарфілд");
        assert_eq!(strong, 3);
        assert_eq!(
            filtered.iter().map(|c| c.id.as_str()).collect::<Vec<_>>(),
            vec!["uf-garfild", "uf-garfild-kino", "uf-garfild-2"]
        );
    }

    #[test]
    fn test_filter_irrelevant_search_results_keeps_weak_hits_for_typo_queries() {
        let cards = vec![make_card(
            "uas-gangster",
            "https://uaserials.com/5882-gangster.html",
            "Гангстер, коп і диявол",
            "2019 • Akinjeon",
            None,
        )];

        let (filtered, strong) = filter_irrelevant_search_results(cards, "Ганстер");
        assert_eq!(strong, 0);
        assert_eq!(
            filtered.len(),
            1,
            "weak hits must survive for the fuzzy pass"
        );
    }

    #[test]
    fn test_rank_search_results_folds_ukrainian_ghe_variants() {
        let cards = vec![make_card(
            "uf-garfild-kino",
            "https://uaserials.com/8872-garfild-u-kino.html",
            "Ґарфілд у кіно",
            "2024 • The Garfield Movie",
            None,
        )];

        let (filtered, strong) = filter_irrelevant_search_results(cards, "Гарфілд");
        assert_eq!(strong, 1);
        assert_eq!(filtered.len(), 1);
    }

    #[test]
    fn test_rank_search_results_prioritizes_exact_and_prefix_matches() {
        let noisy_anime = make_card(
            "at-noise",
            "https://anitube.in.ua/999-mag.html",
            "Магічна академія",
            "2024",
            None,
        );
        let prefix_hp = make_card(
            "en-hp1",
            "https://eneyida.tv/1-hp.html",
            "Гаррі Поттер і філософський камінь",
            "2001 • Harry Potter",
            None,
        );
        let sub_hp = make_card(
            "uf-hp2",
            "https://uafix.net/films/world-harry/",
            "Світ Гаррі Поттера",
            "2026 • World of Harry Potter",
            None,
        );
        let exact_hp = make_card(
            "uas-hp",
            "https://uaserials.com/hp.html",
            "Гаррі Поттер",
            "2001",
            None,
        );
        let prefix_hp2 = make_card(
            "uf-hp3",
            "https://uafix.net/films/hp-2/",
            "Гаррі Поттер і таємна кімната",
            "2002",
            None,
        );

        let ranked = rank_search_results(
            vec![noisy_anime, prefix_hp, sub_hp, exact_hp, prefix_hp2],
            "Гаррі Поттер",
        );
        assert_eq!(ranked[0].id, "uas-hp");
        assert_eq!(ranked[1].id, "en-hp1");
        assert_eq!(ranked[2].id, "uf-hp3");
        assert_eq!(ranked[3].id, "uf-hp2");
        assert_eq!(ranked[4].id, "at-noise");
    }

    #[test]
    fn test_dedup_prefers_vertical_poster_over_uafix_thumbnail() {
        let mut uf_card = make_card(
            "uf-sword",
            "https://uafix.net/anime/reincarnated-as-a-sword/",
            "Моє переродження в меч",
            "Reincarnated as a Sword",
            None,
        );
        uf_card.poster = "https://uafix.net/uploads/posts/2026-01/banner.jpg".to_string();
        uf_card.entity_type = "Аніме".to_string();

        let mut at_card = make_card(
            "at-sword",
            "https://anitube.in.ua/5000-sword.html",
            "Моє переродження в меч",
            "2026",
            None,
        );
        at_card.poster =
            "https://anitube.in.ua/uploads/mini/full-news-poster/sword.jpg".to_string();
        at_card.entity_type = "Аніме".to_string();

        let deduped = deduplicate_cards(vec![uf_card, at_card]);
        assert_eq!(deduped.len(), 1);
        assert_eq!(
            deduped[0].poster,
            "https://anitube.in.ua/uploads/mini/full-news-poster/sword.jpg"
        );
    }
}
