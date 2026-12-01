use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaCard {
    pub id: String,
    pub url: String,
    pub title: String,
    pub poster: String,
    pub entity_type: String,
    pub series_info: Option<String>,
    pub misc_info: String,
    pub rating: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SearchItem {
    pub title: String,
    pub orig_title: Option<String>,
    pub year: Option<String>,
    pub entity_type: Option<String>,
    pub rating: Option<String>,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Translator {
    pub id: String,
    pub name: String,
    pub language: Option<String>,
    pub is_active: bool,
    #[serde(default)]
    pub is_premium: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SeasonTab {
    pub id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EpisodeTab {
    pub season_id: String,
    pub episode_id: String,
    pub title: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StreamQuality {
    pub label: String,
    pub hls_url: Option<String>,
    pub mp4_url: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SubtitleTrack {
    pub label: String,
    pub url: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
pub struct StreamData {
    pub qualities: Vec<StreamQuality>,
    pub default_quality: String,
    pub subtitles: Vec<SubtitleTrack>,
    pub thumbnails: Option<String>,
    #[serde(default)]
    pub is_premium: bool,
    #[serde(default)]
    pub cdn_host: Option<String>,
    #[serde(default)]
    pub cdn_ping_ms: Option<u64>,
    /// `true` when the CDN host needed a DoH override (ISP DNS block/spoofing),
    /// so media is routed through the local stream proxy with DoH/SOCKS5 support.
    #[serde(default)]
    pub cdn_doh_bypass: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct FranchisePart {
    pub id: String,
    pub url: String,
    pub title: String,
    pub year: Option<String>,
    pub rating: Option<String>,
    pub is_current: bool,
    pub order: usize,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct MediaDetails {
    pub id: String,
    pub url: String,
    pub title: String,
    pub orig_title: Option<String>,
    pub poster: String,
    pub high_res_poster: Option<String>,
    pub imdb_rating: Option<String>,
    pub kp_rating: Option<String>,
    pub description: String,
    pub info_table: Vec<(String, String)>,
    pub translators: Vec<Translator>,
    pub seasons: Vec<SeasonTab>,
    pub episodes: Vec<EpisodeTab>,
    pub initial_streams: Option<StreamData>,
    #[serde(default)]
    pub related: Vec<MediaCard>,
    #[serde(default)]
    pub franchise: Vec<FranchisePart>,
    /// Anti-bot `favs` hash required by `/ajax/get_cdn_series/`. Empty when the
    /// title page did not expose one (the AJAX layer then falls back to `""`).
    #[serde(default)]
    pub favs: String,
}
