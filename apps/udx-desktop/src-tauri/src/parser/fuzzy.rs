use std::collections::HashSet;
use std::time::Duration;

use crate::client::HttpClient;
use crate::tmdb::TmdbService;

const NOISE_WORDS: &[&str] = &[
    "фільми",
    "фільм",
    "фильмы",
    "фильм",
    "серіали",
    "серіал",
    "сериалы",
    "сериал",
    "дивитись",
    "дивитися",
    "смотреть",
    "онлайн",
    "актори",
    "хронологія",
    "мультфільм",
    "аніме",
    "кіно",
    "кино",
    "юа",
    "по",
    "черзі",
];

pub fn levenshtein(a: &str, b: &str) -> usize {
    let a_chars: Vec<char> = a.chars().collect();
    let b_chars: Vec<char> = b.chars().collect();
    let m = a_chars.len();
    let n = b_chars.len();
    if m == 0 {
        return n;
    }
    if n == 0 {
        return m;
    }
    let mut prev: Vec<usize> = (0..=n).collect();
    let mut curr = vec![0usize; n + 1];
    for i in 1..=m {
        curr[0] = i;
        for j in 1..=n {
            let cost = usize::from(a_chars[i - 1] != b_chars[j - 1]);
            curr[j] = (prev[j] + 1).min(curr[j - 1] + 1).min(prev[j - 1] + cost);
        }
        std::mem::swap(&mut prev, &mut curr);
    }
    prev[n]
}

/// Collapses runs of identical characters (`"Аватарр"` -> `"Аватар"`, `"Гарррі"` -> `"Гарі"`).
pub fn collapse_consecutive_dups(input: &str) -> Option<String> {
    let mut out = String::with_capacity(input.len());
    let mut prev: Option<char> = None;
    let mut changed = false;
    for ch in input.trim().chars() {
        let low = ch.to_lowercase().next().unwrap_or(ch);
        if prev == Some(low) {
            changed = true;
            continue;
        }
        prev = Some(low);
        out.push(ch);
    }
    if changed && out.chars().count() >= 2 {
        Some(out)
    } else {
        None
    }
}

pub fn clean_suggestion(raw: &str) -> String {
    let tokens: Vec<String> = raw
        .split_whitespace()
        .map(|w| {
            w.trim_matches(|c: char| !c.is_alphanumeric() && c != '\'' && c != '’' && c != '-')
        })
        .filter(|w| !w.is_empty())
        .filter(|w| {
            let low = w.to_lowercase();
            !NOISE_WORDS.contains(&low.as_str())
        })
        .map(str::to_string)
        .collect();
    tokens.join(" ")
}

fn norm_cmp(s: &str) -> String {
    s.trim()
        .to_lowercase()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn is_plausible_correction(orig: &str, cand: &str) -> bool {
    let o = norm_cmp(orig);
    let c = norm_cmp(cand);
    if c.chars().count() < 2 || o.is_empty() || o == c {
        return false;
    }

    let o_len = o.chars().count();
    let c_len = c.chars().count();
    let dist = levenshtein(&o, &c);
    let max_dist = (o_len / 3).max(2);

    if dist <= max_dist {
        return true;
    }

    // Handle multi-word phrases where user lost/mistyped 1 word or prefix matches cleanly
    let o_prefix: String = o.chars().take(4.min(o_len)).collect();
    let c_prefix: String = c.chars().take(4.min(c_len)).collect();
    !o_prefix.is_empty() && o_prefix == c_prefix && dist <= 3
}

async fn google_suggest(client: &HttpClient, query: &str) -> Vec<String> {
    let url = format!(
        "https://suggestqueries.google.com/complete/search?client=firefox&hl=uk&q={}",
        urlencoding::encode(query)
    );
    let Ok(resp) = client
        .get_reqwest_client()
        .get(&url)
        .header("User-Agent", "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36")
        .timeout(Duration::from_millis(2000))
        .send()
        .await
    else {
        return vec![];
    };
    let Ok(val) = resp.json::<serde_json::Value>().await else {
        return vec![];
    };
    val.get(1)
        .and_then(|v| v.as_array())
        .map(|arr| {
            arr.iter()
                .filter_map(|x| x.as_str().map(str::to_string))
                .take(5)
                .collect()
        })
        .unwrap_or_default()
}

async fn wikipedia_suggest(client: &HttpClient, query: &str) -> Option<String> {
    let url = format!(
        "https://uk.wikipedia.org/w/api.php?action=query&list=search&srsearch={}&srinfo=suggestion&format=json&srlimit=1",
        urlencoding::encode(query)
    );
    let resp = client
        .get_reqwest_client()
        .get(&url)
        .header("User-Agent", "UDX/1.1 (https://github.com/thecapibara/UDX)")
        .timeout(Duration::from_millis(2000))
        .send()
        .await
        .ok()?;
    let val = resp.json::<serde_json::Value>().await.ok()?;
    val.get("query")?
        .get("searchinfo")?
        .get("suggestion")?
        .as_str()
        .map(str::to_string)
}

/// Suggests up to 2 plausible corrected Ukrainian search queries when direct site search returns too few hits.
pub async fn suggest_typo_corrections(
    client: &HttpClient,
    tmdb: &TmdbService,
    query: &str,
) -> Vec<String> {
    let trimmed = query.trim();
    if trimmed.chars().count() < 3 {
        return vec![];
    }

    let with_film = format!("{} фільм", trimmed);
    let work = async {
        tokio::join!(
            google_suggest(client, &with_film),
            google_suggest(client, trimmed),
            wikipedia_suggest(client, trimmed),
            tmdb.suggest_titles_for_query(trimmed),
        )
    };

    let (gs_film, gs_raw, wiki_opt, tmdb_titles) =
        tokio::time::timeout(Duration::from_millis(2500), work)
            .await
            .unwrap_or_default();

    let mut raw_candidates: Vec<String> = Vec::new();
    raw_candidates.extend(gs_film);
    raw_candidates.extend(gs_raw);
    if let Some(w) = wiki_opt {
        raw_candidates.push(w);
    }
    raw_candidates.extend(tmdb_titles);
    if let Some(collapsed) = collapse_consecutive_dups(trimmed) {
        raw_candidates.push(collapsed);
    }

    let orig_norm = norm_cmp(trimmed);
    let mut seen = HashSet::new();
    let mut scored: Vec<(usize, String)> = Vec::new();

    for cand_raw in raw_candidates {
        let cleaned = clean_suggestion(&cand_raw);
        let key = norm_cmp(&cleaned);
        if key.is_empty() || !seen.insert(key.clone()) {
            continue;
        }
        if is_plausible_correction(&orig_norm, &key) {
            let dist = levenshtein(&orig_norm, &key);
            scored.push((dist, cleaned));
        }
    }

    scored.sort_by_key(|(dist, _)| *dist);
    scored.into_iter().take(2).map(|(_, s)| s).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_levenshtein_unicode_cyrillic() {
        assert_eq!(levenshtein("ганстер", "гангстер"), 1);
        assert_eq!(levenshtein("гарри потер", "гаррі поттер"), 2);
        assert_eq!(levenshtein("матриця", "матриця"), 0);
    }

    #[test]
    fn test_clean_suggestion_strips_noise() {
        assert_eq!(
            clean_suggestion("гангстер фільм дивитись онлайн"),
            "гангстер"
        );
        assert_eq!(
            clean_suggestion("володар перснів фільми"),
            "володар перснів"
        );
        assert_eq!(
            clean_suggestion("гаррі поттер фільми по черзі"),
            "гаррі поттер"
        );
    }

    #[test]
    fn test_is_plausible_correction_accepts_typos_and_rejects_unrelated() {
        assert!(is_plausible_correction("Ганстер", "гангстер"));
        assert!(is_plausible_correction("Гарри Потер", "Гаррі Поттер"));
        assert!(is_plausible_correction("Бетмин", "Бетмен"));
        assert!(is_plausible_correction(
            "Володар перстнів",
            "Володар перснів"
        ));

        assert!(!is_plausible_correction("Ганстер", "Гангстер ленд"));
        assert!(!is_plausible_correction("Ганстер", "Ганстер"));
        assert!(!is_plausible_correction("Бетмин", "Людина-павук"));
    }

    #[test]
    fn test_collapse_consecutive_dups() {
        assert_eq!(
            collapse_consecutive_dups("Аватарр").as_deref(),
            Some("Аватар")
        );
        assert_eq!(collapse_consecutive_dups("Матриця"), None);
    }

    #[tokio::test]
    #[ignore]
    async fn live_four_providers_and_fuzzy_search() {
        use crate::client::PersistentCookieStore;
        use crate::parser::anitube::{AnitubeParser, ANITUBE_BASE};
        use crate::parser::uafix::{UafixParser, UAFIX_BASE};
        use std::sync::Arc;

        let store = Arc::new(PersistentCookieStore::in_memory());
        let client = HttpClient::new(store, None).unwrap();
        let tmdb = TmdbService::new();

        let uf_cards = UafixParser::get_catalog(&client, UAFIX_BASE, "films", None, None, None)
            .await
            .expect("uafix catalog");
        println!("UAFLIX catalog cards: {}", uf_cards.len());
        assert!(!uf_cards.is_empty());

        let (uf_det, uf_streams, _) =
            UafixParser::get_details_with_streams(&client, &uf_cards[0].url)
                .await
                .expect("uafix details");
        println!(
            "UAFLIX detail '{}' translators={} streams={}",
            uf_det.title,
            uf_det.translators.len(),
            uf_streams.len()
        );
        assert!(uf_det.initial_streams.is_some());

        let at_cards = AnitubeParser::get_catalog(&client, ANITUBE_BASE, None)
            .await
            .expect("anitube catalog");
        println!("AniTube catalog cards: {}", at_cards.len());
        assert!(!at_cards.is_empty());

        let (at_det, at_streams, at_lazy) =
            AnitubeParser::get_details_with_streams(&client, &at_cards[0].url)
                .await
                .expect("anitube details");
        println!(
            "AniTube detail '{}' translators={} streams={} lazy={}",
            at_det.title,
            at_det.translators.len(),
            at_streams.len(),
            at_lazy.len()
        );
        assert!(!at_det.translators.is_empty());

        let corr = suggest_typo_corrections(&client, &tmdb, "Ганстер").await;
        println!("Fuzzy 'Ганстер' -> {:?}", corr);
        assert!(corr.iter().any(|c| c.to_lowercase().contains("гангстер")));

        let (ha_det, ha_streams) =
            crate::parser::uaserials::UaserialsParser::get_details_with_streams(
                &client,
                "https://uaserials.com/1693-sam-udoma-film1990.html",
            )
            .await
            .expect("Home Alone 1990 on UASerials");
        println!(
            "UASerials 'Сам удома' translators={} streams={}",
            ha_det.translators.len(),
            ha_streams.len()
        );
        assert!(ha_det.translators.len() >= 2);
        assert!(ha_det.initial_streams.is_some());
    }
}
