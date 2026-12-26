export interface HttpRequest {
  url: string;
  method?: "GET" | "POST" | "PUT";
  headers?: Record<string, string>;
  body?: string;
  timeoutMs?: number;
}

export interface HttpResponse {
  status: number;
  ok: boolean;
  text: string;
  finalUrl?: string;
  dohBypass?: boolean;
}

export interface HttpAdapter {
  readonly supportsCustomHeaders: boolean;
  readonly supportsDoh: boolean;
  request(req: HttpRequest): Promise<HttpResponse>;
}

export interface BaseAppSettings {
  proxy_url: string;
  preferred_quality: string;
  preferred_translator: string;
  startup_sound?: boolean;
  autoplay_next?: boolean;
  start_fullscreen?: boolean;
  hide_premium?: boolean;
}

export interface AppSettings extends BaseAppSettings {
  active_mirror: string;
  custom_mirrors: string[];
}

export interface EpisodeProgress {
  media_id: string;
  season: number;
  episode: number;
  position_sec: number;
  duration_sec: number;
  updated_at: number;
}

export interface WatchProgress {
  media_id: string;
  media_url: string;
  title: string;
  orig_title: string | null;
  poster_url: string;
  media_type: string;
  translator_id: string | null;
  translator_name: string | null;
  season: number | null;
  episode: number | null;
  position_sec: number;
  duration_sec: number;
  updated_at: number;
}

export interface Bookmark {
  media_id: string;
  media_url: string;
  title: string;
  poster_url: string;
  media_type: string;
  year_info: string | null;
  rating: string | null;
  category: string;
  added_at: number;
  awaiting_release?: boolean;
}

export interface MirrorStatus {
  mirror_url: string;
  online: boolean;
  latency_ms: number;
  status_message?: string;
  doh_bypass?: boolean;
  catalog_available?: boolean;
  stream_available?: boolean;
  stream_latency_ms?: number;
  health_score?: number;
  protection_type?: string;
}

export interface SmartRotationResult {
  selected_mirror: string;
  switched: boolean;
  statuses: MirrorStatus[];
}

export interface SourceStatus {
  id?: string;
  name?: string;
  url: string;
  online: boolean;
  latency_ms: number;
  message?: string;
  status_message?: string;
}

export interface FranchisePart {
  title: string;
  url: string;
  year?: string;
  order?: number;
  is_current?: boolean;
}

export interface MediaCard {
  id: string;
  url: string;
  title: string;
  poster: string;
  entity_type: string;
  series_info: string | null;
  misc_info: string;
  rating: string | null;
  alt_urls?: string[];
  chronology_order?: number;
  chronology_year?: string;
  is_current_part?: boolean;
}

export interface SearchItem {
  title: string;
  orig_title: string | null;
  year: string | null;
  entity_type: string | null;
  rating: string | null;
  url: string;
}

export interface Translator {
  id: string;
  name: string;
  language: string | null;
  is_active: boolean;
  is_premium?: boolean;
}

export interface SeasonTab {
  id: string;
  title: string;
}

export interface EpisodeTab {
  season_id: string;
  episode_id: string;
  title: string;
}

export interface StreamQuality {
  label: string;
  hls_url: string | null;
  mp4_url: string | null;
}

export interface SubtitleTrack {
  label: string;
  url: string;
}

export interface StreamData {
  qualities: StreamQuality[];
  default_quality: string;
  subtitles: SubtitleTrack[];
  thumbnails: string | null;
  is_premium?: boolean;
  cdn_host?: string;
  cdn_ping_ms?: number;
}

export interface TurboStats {
  enabled: boolean;
  port: number;
  buffered_mb: number;
  total_prefetched_mb: number;
  active_workers: number;
  cdn_mode: string;
}

export interface MediaDetails {
  id: string;
  url: string;
  title: string;
  orig_title: string | null;
  year?: string;
  countries?: string[];
  poster: string;
  high_res_poster: string | null;
  imdb_rating: string | null;
  kp_rating: string | null;
  description: string;
  info_table: [string, string][];
  translators: Translator[];
  seasons: SeasonTab[];
  episodes: EpisodeTab[];
  initial_streams: StreamData | null;
  is_offline?: boolean;
  related?: MediaCard[];
  franchise?: FranchisePart[];
}

export interface EpisodesData {
  seasons: SeasonTab[];
  episodes: EpisodeTab[];
  stream_data: StreamData | null;
}

/** Map of `"{translator_id}|{season}|{episode}"` -> playable stream. */
export type StreamsMap = Record<string, StreamData>;

/** Lazy episode payloads (e.g. `page|{tabIndex}|{url}`) resolved on demand. */
export type LazyMap = Record<string, string>;

export interface ProviderDetailsResult {
  details: MediaDetails;
  streams: StreamsMap;
  lazy: LazyMap;
}

export interface Provider {
  readonly name: string;
  readonly baseUrl: string;
  matches(url: string): boolean;
  getCatalog(category: string, genre?: string, filter?: string, page?: number): Promise<MediaCard[]>;
  searchMedia(query: string): Promise<MediaCard[]>;
  searchAutocomplete(query: string): Promise<SearchItem[]>;
  getDetailsWithStreams(url: string): Promise<ProviderDetailsResult>;
  resolveLazy?(payload: string, refererUrl: string): Promise<StreamData>;
}

export interface ProviderEpisodes {
  seasons: EpisodesData["seasons"];
  episodes: EpisodesData["episodes"];
  streamData: StreamData | null;
}
