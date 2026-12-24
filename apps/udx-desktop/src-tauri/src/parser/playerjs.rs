use regex::Regex;
use serde::Deserialize;
use std::collections::HashMap;
use std::sync::LazyLock;

use crate::parser::models::{
    EpisodeTab, SeasonTab, StreamData, StreamQuality, SubtitleTrack, Translator,
};

static PLAYERJS_FILE_SINGLE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)Playerjs\s*\(\s*\{.*?file\s*:\s*'([^']+)'").unwrap());
static PLAYERJS_FILE_DOUBLE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?s)Playerjs\s*\(\s*\{.*?file\s*:\s*"([^"]+)""#).unwrap());
static PLAYERJS_SUB_SINGLE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?s)Playerjs\s*\(\s*\{.*?subtitle\s*:\s*'([^']+)'").unwrap());
static PLAYERJS_SUB_DOUBLE_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"(?s)Playerjs\s*\(\s*\{.*?subtitle\s*:\s*"([^"]+)""#).unwrap());
static DIRECT_M3U8_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r#"https?://[^\s'"\\]+\.m3u8[^\s'"\\]*"#).unwrap());
static QUALITY_PREFIX_RE: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\[(\d+p[^\]]*)\](https?://[^,\s]+)").unwrap());
static NUM_RE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\d+").unwrap());

#[derive(Debug, Deserialize)]
struct PlayerJsNode {
    #[serde(default)]
    title: String,
    file: Option<String>,
    subtitle: Option<String>,
    #[serde(default)]
    folder: Vec<PlayerJsNode>,
}

#[derive(Debug, Clone)]
pub struct ParsedPlayerJs {
    pub translators: Vec<Translator>,
    pub seasons: Vec<SeasonTab>,
    pub episodes: Vec<EpisodeTab>,
    /// Key: `"{translator_id}|{season_id}|{episode_id}"` -> `StreamData`
    pub streams_map: HashMap<String, StreamData>,
    pub default_stream: Option<StreamData>,
}

fn parse_stream_value(raw_file: &str, raw_sub: Option<&str>) -> Option<StreamData> {
    let trimmed = raw_file.trim();
    if trimmed.is_empty() {
        return None;
    }

    let mut qualities: Vec<StreamQuality> = Vec::new();
    for cap in QUALITY_PREFIX_RE.captures_iter(trimmed) {
        if let (Some(q), Some(u)) = (cap.get(1), cap.get(2)) {
            let url = u.as_str().trim().to_string();
            let is_hls = url.contains(".m3u8");
            qualities.push(StreamQuality {
                label: q.as_str().trim().to_string(),
                hls_url: if is_hls { Some(url.clone()) } else { None },
                mp4_url: if is_hls { None } else { Some(url) },
            });
        }
    }

    if qualities.is_empty() {
        let clean_url = trimmed.split(',').next().unwrap_or(trimmed).trim();
        if clean_url.starts_with("http://") || clean_url.starts_with("https://") {
            let is_hls = clean_url.contains(".m3u8");
            qualities.push(StreamQuality {
                label: "Auto".to_string(),
                hls_url: if is_hls {
                    Some(clean_url.to_string())
                } else {
                    None
                },
                mp4_url: if is_hls {
                    None
                } else {
                    Some(clean_url.to_string())
                },
            });
        }
    }

    if qualities.is_empty() {
        return None;
    }

    let default_quality = qualities
        .iter()
        .find(|q| q.label.contains("1080"))
        .or_else(|| qualities.iter().find(|q| q.label.contains("720")))
        .map(|q| q.label.clone())
        .unwrap_or_else(|| qualities[0].label.clone());

    let mut subtitles = Vec::new();
    if let Some(sub_str) = raw_sub {
        for part in sub_str.split(',') {
            let p = part.trim();
            if let Some(rest) = p.strip_prefix('[') {
                if let Some((lbl_raw, url_raw)) = rest.split_once(']') {
                    let url = url_raw.trim();
                    if url.starts_with("http://") || url.starts_with("https://") {
                        let label = lbl_raw.trim();
                        subtitles.push(SubtitleTrack {
                            label: if label.is_empty() {
                                "Українська".to_string()
                            } else {
                                label.to_string()
                            },
                            url: url.to_string(),
                        });
                    }
                }
            } else if p.starts_with("http://") || p.starts_with("https://") {
                subtitles.push(SubtitleTrack {
                    label: "Українська".to_string(),
                    url: p.to_string(),
                });
            }
        }
    }

    Some(StreamData {
        qualities,
        default_quality,
        subtitles,
        thumbnails: None,
        is_premium: false,
        cdn_host: None,
        cdn_ping_ms: None,
    })
}

fn extract_num_or_fallback(s: &str, fallback: usize) -> String {
    NUM_RE
        .find(s)
        .map(|m| m.as_str().to_string())
        .unwrap_or_else(|| fallback.to_string())
}

fn is_season_title(t: &str) -> bool {
    let low = t.to_lowercase();
    low.contains("сезон") || low.contains("season")
}

/// Parses HTML from `hdvbua.pro`, `ashdi.vip`, or `tortuga.wtf` embed pages containing `Playerjs({...})`.
pub fn parse_playerjs_html(
    html: &str,
    provider_prefix: &str,
    default_translator_name: &str,
) -> Option<ParsedPlayerJs> {
    let raw_file = PLAYERJS_FILE_SINGLE_RE
        .captures(html)
        .and_then(|c| c.get(1))
        .or_else(|| {
            PLAYERJS_FILE_DOUBLE_RE
                .captures(html)
                .and_then(|c| c.get(1))
        })
        .map(|m| m.as_str().trim().to_string())
        .or_else(|| DIRECT_M3U8_RE.find(html).map(|m| m.as_str().to_string()))?;

    let unescaped = raw_file.replace("\\/", "/");
    if !unescaped.starts_with('[') {
        let raw_sub = PLAYERJS_SUB_SINGLE_RE
            .captures(html)
            .and_then(|c| c.get(1))
            .or_else(|| PLAYERJS_SUB_DOUBLE_RE.captures(html).and_then(|c| c.get(1)))
            .map(|m| m.as_str().replace("\\/", "/"));
        let stream = parse_stream_value(&unescaped, raw_sub.as_deref())?;
        let tid = format!("{}:0", provider_prefix);
        let mut streams_map = HashMap::new();
        streams_map.insert(format!("{}|1|1", tid), stream.clone());
        return Some(ParsedPlayerJs {
            translators: vec![Translator {
                id: tid,
                name: default_translator_name.to_string(),
                language: Some("uk".to_string()),
                is_active: true,
                is_premium: false,
            }],
            seasons: vec![],
            episodes: vec![],
            streams_map,
            default_stream: Some(stream),
        });
    }

    let nodes: Vec<PlayerJsNode> = serde_json::from_str(&unescaped).ok()?;
    if nodes.is_empty() {
        return None;
    }

    let mut translators: Vec<Translator> = Vec::new();
    let mut translator_ids: HashMap<String, String> = HashMap::new();
    let mut seasons: Vec<SeasonTab> = Vec::new();
    let mut seen_seasons: HashMap<String, bool> = HashMap::new();
    let mut episodes: Vec<EpisodeTab> = Vec::new();
    let mut streams_map: HashMap<String, StreamData> = HashMap::new();
    let mut default_stream: Option<StreamData> = None;

    let mut ensure_translator = |name: &str| -> String {
        let clean = if name.trim().is_empty() {
            default_translator_name
        } else {
            name.trim()
        };
        if let Some(id) = translator_ids.get(clean) {
            return id.clone();
        }
        let idx = translators.len();
        let tid = format!("{}:{}", provider_prefix, idx);
        translators.push(Translator {
            id: tid.clone(),
            name: clean.to_string(),
            language: Some("uk".to_string()),
            is_active: idx == 0,
            is_premium: false,
        });
        translator_ids.insert(clean.to_string(), tid.clone());
        tid
    };

    // Case 1: Film with multiple voiceovers: [{ title: "Озвучка", file: "...m3u8" }, ...]
    let is_flat_film = nodes
        .iter()
        .all(|n| n.folder.is_empty() && n.file.is_some());
    if is_flat_film {
        for node in nodes {
            if let Some(ref f) = node.file {
                if let Some(stream) = parse_stream_value(f, node.subtitle.as_deref()) {
                    let tid = ensure_translator(&node.title);
                    if default_stream.is_none() {
                        default_stream = Some(stream.clone());
                    }
                    streams_map.insert(format!("{}|1|1", tid), stream);
                }
            }
        }
        return if translators.is_empty() {
            None
        } else {
            Some(ParsedPlayerJs {
                translators,
                seasons,
                episodes,
                streams_map,
                default_stream,
            })
        };
    }

    // Case 2: Series tree
    // Subcase 2A: Season -> Translator -> Episode (hdvbua.pro standard)
    // Subcase 2B: Translator -> Season -> Episode (or Season -> Episode)
    for (top_idx, top) in nodes.iter().enumerate() {
        if is_season_title(&top.title) {
            let s_id = extract_num_or_fallback(&top.title, top_idx + 1);
            if !seen_seasons.contains_key(&s_id) {
                seen_seasons.insert(s_id.clone(), true);
                seasons.push(SeasonTab {
                    id: s_id.clone(),
                    title: top.title.trim().to_string(),
                });
            }

            // Check if children are episodes directly or voiceover folders
            let children_are_episodes = top
                .folder
                .iter()
                .all(|c| c.folder.is_empty() && c.file.is_some());
            if children_are_episodes {
                let tid = ensure_translator(default_translator_name);
                for (ep_idx, ep) in top.folder.iter().enumerate() {
                    if let Some(ref f) = ep.file {
                        if let Some(stream) = parse_stream_value(f, ep.subtitle.as_deref()) {
                            let e_id = extract_num_or_fallback(&ep.title, ep_idx + 1);
                            if default_stream.is_none() {
                                default_stream = Some(stream.clone());
                            }
                            if tid.ends_with(":0") {
                                episodes.push(EpisodeTab {
                                    season_id: s_id.clone(),
                                    episode_id: e_id.clone(),
                                    title: ep.title.trim().to_string(),
                                });
                            }
                            streams_map.insert(format!("{}|{}|{}", tid, s_id, e_id), stream);
                        }
                    }
                }
            } else {
                for tr_node in &top.folder {
                    let tid = ensure_translator(&tr_node.title);
                    for (ep_idx, ep) in tr_node.folder.iter().enumerate() {
                        if let Some(ref f) = ep.file {
                            if let Some(stream) = parse_stream_value(f, ep.subtitle.as_deref()) {
                                let e_id = extract_num_or_fallback(&ep.title, ep_idx + 1);
                                if default_stream.is_none() {
                                    default_stream = Some(stream.clone());
                                }
                                if !episodes
                                    .iter()
                                    .any(|e| e.season_id == s_id && e.episode_id == e_id)
                                {
                                    episodes.push(EpisodeTab {
                                        season_id: s_id.clone(),
                                        episode_id: e_id.clone(),
                                        title: ep.title.trim().to_string(),
                                    });
                                }
                                streams_map.insert(format!("{}|{}|{}", tid, s_id, e_id), stream);
                            }
                        }
                    }
                }
            }
        } else {
            // Top level is Translator
            let tid = ensure_translator(&top.title);
            let direct_episodes = top
                .folder
                .iter()
                .all(|c| c.folder.is_empty() && c.file.is_some());
            if direct_episodes {
                let s_id = "1".to_string();
                if !seen_seasons.contains_key(&s_id) {
                    seen_seasons.insert(s_id.clone(), true);
                    seasons.push(SeasonTab {
                        id: s_id.clone(),
                        title: "1 сезон".to_string(),
                    });
                }
                for (ep_idx, ep) in top.folder.iter().enumerate() {
                    if let Some(ref f) = ep.file {
                        if let Some(stream) = parse_stream_value(f, ep.subtitle.as_deref()) {
                            let e_id = extract_num_or_fallback(&ep.title, ep_idx + 1);
                            if default_stream.is_none() {
                                default_stream = Some(stream.clone());
                            }
                            if !episodes
                                .iter()
                                .any(|e| e.season_id == s_id && e.episode_id == e_id)
                            {
                                episodes.push(EpisodeTab {
                                    season_id: s_id.clone(),
                                    episode_id: e_id.clone(),
                                    title: ep.title.trim().to_string(),
                                });
                            }
                            streams_map.insert(format!("{}|{}|{}", tid, s_id, e_id), stream);
                        }
                    }
                }
            } else {
                for (s_idx, s_node) in top.folder.iter().enumerate() {
                    let s_id = extract_num_or_fallback(&s_node.title, s_idx + 1);
                    if !seen_seasons.contains_key(&s_id) {
                        seen_seasons.insert(s_id.clone(), true);
                        seasons.push(SeasonTab {
                            id: s_id.clone(),
                            title: s_node.title.trim().to_string(),
                        });
                    }
                    for (ep_idx, ep) in s_node.folder.iter().enumerate() {
                        if let Some(ref f) = ep.file {
                            if let Some(stream) = parse_stream_value(f, ep.subtitle.as_deref()) {
                                let e_id = extract_num_or_fallback(&ep.title, ep_idx + 1);
                                if default_stream.is_none() {
                                    default_stream = Some(stream.clone());
                                }
                                if !episodes
                                    .iter()
                                    .any(|e| e.season_id == s_id && e.episode_id == e_id)
                                {
                                    episodes.push(EpisodeTab {
                                        season_id: s_id.clone(),
                                        episode_id: e_id.clone(),
                                        title: ep.title.trim().to_string(),
                                    });
                                }
                                streams_map.insert(format!("{}|{}|{}", tid, s_id, e_id), stream);
                            }
                        }
                    }
                }
            }
        }
    }

    if translators.is_empty() {
        return None;
    }

    Some(ParsedPlayerJs {
        translators,
        seasons,
        episodes,
        streams_map,
        default_stream,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_parse_playerjs_single_film() {
        let html = r#"
        <script>
        var player = new Playerjs({
            id: "player",
            file: "https://s11.hdvbua.pro/media/content/stream/2025/1011930/index.m3u8"
        });
        </script>
        "#;
        let parsed = parse_playerjs_html(html, "eneyida", "Eneyida").unwrap();
        assert_eq!(parsed.translators.len(), 1);
        assert_eq!(parsed.translators[0].id, "eneyida:0");
        assert_eq!(
            parsed.default_stream.unwrap().qualities[0]
                .hls_url
                .as_deref(),
            Some("https://s11.hdvbua.pro/media/content/stream/2025/1011930/index.m3u8")
        );
    }

    #[test]
    fn test_parse_playerjs_series_tree() {
        let html = r#"
        <script>
        Playerjs({
            id: "playerlist_1011944",
            file: '[{"title":"1 сезон","folder":[{"title":"Двохгол. зак.","folder":[{"title":"1 серія","file":"https://s11.hdvbua.pro/1/1/index.m3u8","subtitle":""},{"title":"2 серія","file":"https://s11.hdvbua.pro/1/2/index.m3u8","subtitle":""}]}]}]'
        });
        </script>
        "#;
        let parsed = parse_playerjs_html(html, "eneyida", "Eneyida").unwrap();
        assert_eq!(parsed.translators.len(), 1);
        assert_eq!(parsed.translators[0].name, "Двохгол. зак.");
        assert_eq!(parsed.seasons.len(), 1);
        assert_eq!(parsed.seasons[0].id, "1");
        assert_eq!(parsed.episodes.len(), 2);
        assert_eq!(
            parsed.streams_map.get("eneyida:0|1|2").unwrap().qualities[0]
                .hls_url
                .as_deref(),
            Some("https://s11.hdvbua.pro/1/2/index.m3u8")
        );
    }
}
