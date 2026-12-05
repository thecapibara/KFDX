import type {
  EpisodesData,
  MediaCard,
  MediaDetails,
  SearchItem,
  StreamData,
} from "../../types";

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
  /** Human readable provider name (for logs / settings). */
  readonly name: string;
  /** Fixed base URL (providers are not mirror-based). */
  readonly baseUrl: string;
  /** Whether this provider should handle a given item URL. */
  matches(url: string): boolean;

  getCatalog(
    category: string,
    genre?: string,
    filter?: string,
    page?: number
  ): Promise<MediaCard[]>;

  searchMedia(query: string): Promise<MediaCard[]>;

  searchAutocomplete(query: string): Promise<SearchItem[]>;

  getDetailsWithStreams(url: string): Promise<ProviderDetailsResult>;

  /**
   * Resolve a deferred stream payload (e.g. `page|{tabIndex}|{episodeUrl}`)
   * captured in `ProviderDetailsResult.lazy`.
   */
  resolveLazy?(payload: string, refererUrl: string): Promise<StreamData>;
}

export interface ProviderEpisodes {
  seasons: EpisodesData["seasons"];
  episodes: EpisodesData["episodes"];
  streamData: StreamData | null;
}
