import type {
  Bookmark,
  EpisodeProgress,
  EpisodesData,
  MediaCard,
  MediaDetails,
  StreamData,
  WatchProgress,
} from "@kfdx/tv-core";

export interface TvApi {
  getBookmarks(category?: string): Promise<Bookmark[]>;
  getBackdrop(
    title: string,
    origTitle?: string,
    year?: string,
    mediaType?: "movie" | "tv"
  ): Promise<string | null>;
  getMediaDetails(url: string): Promise<MediaDetails>;
  getWatchProgress(mediaId: string): Promise<WatchProgress | null>;
  getEpisodeProgress(mediaId: string): Promise<EpisodeProgress[]>;
  getEpisodes(mediaId: string, translatorId: string, url: string): Promise<EpisodesData>;
  getTmdbRecommendations(
    title: string,
    origTitle?: string,
    year?: string,
    mediaType?: "movie" | "tv",
    excludeId?: string
  ): Promise<MediaCard[]>;
  searchMedia(query: string): Promise<MediaCard[]>;
  getSystemTime(): Promise<string>;
  getStream(
    mediaId: string,
    url: string,
    isSeries: boolean,
    translatorId?: string,
    season?: number,
    episode?: number
  ): Promise<StreamData>;
  saveWatchProgress(progress: WatchProgress): Promise<void>;
}

let configuredApi: TvApi | null = null;

export function configureTvApi(api: TvApi): void {
  configuredApi = api;
}

export function getTvApi(): TvApi {
  if (!configuredApi) {
    throw new Error("tv-shell API is not configured. Call configureTvApi() at startup.");
  }
  return configuredApi;
}
