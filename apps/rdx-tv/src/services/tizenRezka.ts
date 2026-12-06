/**
 * Unified TypeScript HDRezka Scraper & #h Stream Decryptor for RDX-TV v2.
 * Routes all HTTP requests through `platform.http`:
 * - Android TV: native Kotlin OkHttp (DoH, CookieJar, custom Referer/UA)
 * - LG webOS: local Node.js webos-service (DoH, CookieJar, custom Referer/UA)
 * - Samsung Tizen / Web: direct fetch (<access origin="*">), zero Cloudflare relay.
 */
import {
  fetchTmdbRecommendationCandidates,
  getTmdbBackdrop,
  isAnubisHtml,
  isCloudflareChallenge,
  solveAnubisChallenge,
  type EpisodeTab,
  type EpisodesData,
  type MediaCard,
  type MediaDetails,
  type MirrorStatus,
  type SearchItem,
  type SeasonTab,
  type StreamData,
  type StreamQuality,
  type SubtitleTrack,
  type Translator,
} from "@kfdx/tv-core";
import { platform } from "@kfdx/tv-shell";

const GENRE_PATH_MAP: Record<string, string> = {
  "Бойовики": "action",
  "Фантастика": "fiction",
  "Фентезі": "fantasy",
  "Трилери": "thriller",
  "Драми": "drama",
  "Комедії": "comedy",
  "Мелодрами": "melodrama",
  "Детективи": "detective",
  "Пригоди": "adventures",
  "Жахи": "horror",
  "Кримінал": "crime",
  "Сімейні": "family",
  "Військові": "military",
  "Історичні": "historical",
  "Біографічні": "biographical",
  "Документальні": "documentary",
  "Вестерни": "western",
  "Спорт": "sport",
  "Музичні": "musical",
};

function resolveUrl(href: string, baseUrl: string): string {
  if (!href) return "";
  if (href.startsWith("http://") || href.startsWith("https://")) return href;
  if (href.startsWith("//")) return `https:${href}`;
  const cleanBase = baseUrl.replace(/\/+$/, "");
  return `${cleanBase}${href.startsWith("/") ? "" : "/"}${href}`;
}

function cleanTag(raw: string): string {
  return raw.replace(/<[^>]*>/g, "").trim();
}

export function deobfuscateStream(rawStream: string): string {
  const trimmed = (rawStream || "").trim();
  if (!trimmed) return "";
  if (trimmed.startsWith("[") && trimmed.includes("http")) return trimmed;

  let cleaned = trimmed;
  if (cleaned.startsWith("#h")) cleaned = cleaned.slice(2);
  else if (cleaned.startsWith("#")) cleaned = cleaned.slice(1);

  const stripped = cleaned.replace(/\/\/_\/\/|bk[0-9]/g, "").trim();
  const padLen = (4 - (stripped.length % 4)) % 4;
  const padded = stripped + "=".repeat(padLen);

  try {
    const bin = atob(padded);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const decoded = new TextDecoder("utf-8").decode(bytes);
    if (decoded.includes("http")) return decoded;
  } catch {
    // fallback below
  }
  return trimmed;
}

export function parseStreamData(
  rawUrl: string,
  rawSubtitles?: string | null,
  defaultQuality = "720p"
): StreamData {
  const deobfuscated = deobfuscateStream(rawUrl);
  const qualities: StreamQuality[] = [];
  const streamRe = /\[(.*?)\]([^\[]+)/g;
  let match: RegExpExecArray | null;

  while ((match = streamRe.exec(deobfuscated)) !== null) {
    const label = cleanTag(match[1]);
    const urlsStr = match[2].trim().replace(/,+$/, "");
    const variants = urlsStr.split(" or ").map((s) => s.trim());

    let hls_url: string | null = null;
    let mp4_url: string | null = null;

    for (const v of variants) {
      if (v.includes(".m3u8") || v.includes(":hls:manifest.m3u8")) {
        hls_url = v;
      } else if (v.includes(".mp4")) {
        mp4_url = v;
      } else if (!hls_url && v.startsWith("http")) {
        hls_url = v;
      }
    }

    if (label && (hls_url || mp4_url)) {
      qualities.push({ label, hls_url, mp4_url });
    }
  }

  const subtitles: SubtitleTrack[] = [];
  if (rawSubtitles) {
    const subRe = /\[(.*?)\](https?:\/\/[^\s,]+)/g;
    let sMatch: RegExpExecArray | null;
    while ((sMatch = subRe.exec(rawSubtitles)) !== null) {
      subtitles.push({
        label: cleanTag(sMatch[1]),
        url: sMatch[2].trim(),
      });
    }
  }

  return {
    qualities,
    default_quality: defaultQuality || qualities[qualities.length - 1]?.label || "720p",
    subtitles,
    thumbnails: null,
  };
}

function parseCatalogHtml(html: string, baseUrl: string): MediaCard[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const nodes = Array.from(doc.querySelectorAll(".b-content__inline_item"));
  const items: MediaCard[] = [];

  for (const el of nodes) {
    const linkEl = el.querySelector(".b-content__inline_item-link a") as HTMLAnchorElement | null;
    const coverLink = el.querySelector(".b-content__inline_item-cover a") as HTMLAnchorElement | null;
    const href = linkEl?.getAttribute("href") || coverLink?.getAttribute("href") || el.getAttribute("data-url") || "";
    const url = resolveUrl(href, baseUrl);
    if (!url) continue;

    const id =
      el.getAttribute("data-id") ||
      url.match(/\/(\d+)-/)?.[1] ||
      url;

    const imgEl = el.querySelector(".b-content__inline_item-cover img");
    const rawPoster = imgEl?.getAttribute("data-src") || imgEl?.getAttribute("src") || "";
    const poster = resolveUrl(rawPoster, baseUrl);

    const title = linkEl?.textContent?.trim() || "";
    if (!title) continue;

    const misc_info = el.querySelector(".b-content__inline_item-link div")?.textContent?.trim() || "";
    const catText = el.querySelector(".cat")?.textContent?.trim() || "";
    const infoBadge = el.querySelector(".info")?.textContent?.trim() || null;
    const rating = el.querySelector(".b-category-bestrating")?.textContent?.trim() || null;

    let entity_type = "movie";
    if (catText.includes("Сериал") || catText.includes("Серіал") || url.includes("/series/")) {
      entity_type = "series";
    } else if (catText.includes("Мульт") || url.includes("/cartoons/")) {
      entity_type = "cartoon";
    } else if (catText.includes("Аниме") || catText.includes("Аніме") || url.includes("/animation/")) {
      entity_type = "anime";
    }

    items.push({
      id,
      url,
      title,
      poster,
      misc_info,
      entity_type,
      rating,
      series_info: infoBadge,
    });
  }

  return items;
}

const FETCH_TIMEOUT_MS = 12_000;

function originReferer(targetUrl: string): string {
  try {
    return `${new URL(targetUrl).origin}/`;
  } catch {
    return "";
  }
}

async function fetchHtml(url: string): Promise<{ text: string; dohBypass?: boolean }> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers: Record<string, string> = {
      Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    };
    if (platform.http.supportsCustomHeaders) {
      const ref = originReferer(url);
      if (ref) headers.Referer = ref;
    }
    const res = await platform.http.request({
      url,
      method: "GET",
      headers,
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    const text = res.text;
    if (isCloudflareChallenge(text, res.status)) {
      throw new Error(`Cloudflare challenge on ${url}`);
    }
    if (isAnubisHtml(text)) {
      const solved = await solveAnubisChallenge(text, url);
      if (solved) continue;
      throw new Error(`Anubis challenge unsolved on ${url}`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
    return { text, dohBypass: res.dohBypass };
  }
  throw new Error(`Anubis challenge persisted on ${url}`);
}

async function postForm(url: string, body: string): Promise<string> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const headers: Record<string, string> = {
      "Content-Type": "application/x-www-form-urlencoded; charset=UTF-8",
      "X-Requested-With": "XMLHttpRequest",
    };
    if (platform.http.supportsCustomHeaders) {
      const ref = originReferer(url);
      if (ref) headers.Referer = ref;
    }
    const res = await platform.http.request({
      url,
      method: "POST",
      headers,
      body,
      timeoutMs: FETCH_TIMEOUT_MS,
    });
    const text = res.text;
    if (isAnubisHtml(text)) {
      const solved = await solveAnubisChallenge(text, url);
      if (solved) continue;
      throw new Error(`Anubis challenge unsolved on ${url}`);
    }
    if (!res.ok) throw new Error(`HTTP ${res.status} on ${url}`);
    return text;
  }
  throw new Error(`Anubis challenge persisted on ${url}`);
}

function formatMirrorError(err: unknown): string {
  const msg = err instanceof Error ? err.message : String(err || "");
  if (msg.includes("Anubis") || msg.includes("Cloudflare")) return "Anti-Bot";
  if (msg.includes("Timeout") || msg.includes("AbortError")) return "Таймаут";
  const httpMatch = msg.match(/HTTP\s+(\d{3})/);
  if (httpMatch) return `HTTP ${httpMatch[1]}`;
  if (/failed to fetch|network|cors|load failed/i.test(msg)) return "Мережа/CORS";
  return "Недоступно";
}

export const tizenRezka = {
  checkMirrorStatus: async (mirrorUrl: string): Promise<MirrorStatus> => {
    const clean = mirrorUrl.replace(/\/+$/, "");
    const start = performance.now();
    try {
      const { text: html, dohBypass } = await fetchHtml(clean);
      const latency_ms = Math.round(performance.now() - start);
      const hasCatalog = html.includes("b-content__inline_item");
      const usedDoh = Boolean(dohBypass || platform.http.supportsDoh);
      return {
        mirror_url: clean,
        online: true,
        latency_ms,
        status_message: hasCatalog
          ? usedDoh
            ? "OK • DoH"
            : "OK • Пряме"
          : "Обмежено",
        doh_bypass: usedDoh,
        catalog_available: hasCatalog,
        stream_available: hasCatalog,
      };
    } catch (err) {
      const latency_ms = Math.round(performance.now() - start);
      return {
        mirror_url: clean,
        online: false,
        latency_ms,
        status_message: formatMirrorError(err),
        doh_bypass: platform.http.supportsDoh,
        catalog_available: false,
        stream_available: false,
      };
    }
  },

  getHomeCatalog: async (
    baseUrl: string,
    filter?: string,
    genre?: string,
    page?: number
  ): Promise<MediaCard[]> => {
    const clean = baseUrl.replace(/\/+$/, "");
    const params = new URLSearchParams();
    if (filter) params.set("filter", filter);
    if (genre && GENRE_PATH_MAP[genre]) {
      const p = page && page > 1 ? `page/${page}/` : "";
      const qs = params.toString() ? `?${params.toString()}` : "";
      const { text: html } = await fetchHtml(`${clean}/films/${GENRE_PATH_MAP[genre]}/${p}${qs}`);
      return parseCatalogHtml(html, clean);
    }
    const p = page && page > 1 ? `/page/${page}/` : "/";
    const qs = params.toString() ? `?${params.toString()}` : "";
    const { text: html } = await fetchHtml(`${clean}${p}${qs}`);
    return parseCatalogHtml(html, clean);
  },

  getCategoryCatalog: async (
    baseUrl: string,
    category: string,
    genre?: string,
    filter?: string,
    page?: number
  ): Promise<MediaCard[]> => {
    const clean = baseUrl.replace(/\/+$/, "");
    const pageSlug = page && page > 1 ? `page/${page}/` : "";
    if (category === "new") {
      const targetCat = genre && ["films", "series", "cartoons", "animation"].includes(genre) ? genre : "";
      const effFilter = filter || "last";
      const path = targetCat ? `${targetCat}/${pageSlug}` : `new/${pageSlug}`;
      const { text: html } = await fetchHtml(`${clean}/${path}?filter=${encodeURIComponent(effFilter)}`);
      return parseCatalogHtml(html, clean);
    }
    const mappedGenre = genre ? GENRE_PATH_MAP[genre] || genre : "";
    const genreSlug = mappedGenre ? `${mappedGenre}/` : "";
    const qs = filter ? `?filter=${encodeURIComponent(filter)}` : "";
    const { text: html } = await fetchHtml(`${clean}/${category}/${genreSlug}${pageSlug}${qs}`);
    return parseCatalogHtml(html, clean);
  },

  searchMedia: async (baseUrl: string, query: string): Promise<MediaCard[]> => {
    const clean = baseUrl.replace(/\/+$/, "");
    const { text: html } = await fetchHtml(
      `${clean}/search/?do=search&subaction=search&q=${encodeURIComponent(query)}`
    );
    return parseCatalogHtml(html, clean);
  },

  searchAutocomplete: async (baseUrl: string, query: string): Promise<SearchItem[]> => {
    const clean = baseUrl.replace(/\/+$/, "");
    const body = new URLSearchParams({ q: query });
    let html: string;
    try {
      html = await postForm(`${clean}/engine/ajax/search.php`, body.toString());
    } catch {
      return [];
    }
    const doc = new DOMParser().parseFromString(html, "text/html");
    return Array.from(doc.querySelectorAll(".b-search__section_list li")).map((li) => {
      const a = li.querySelector("a") as HTMLAnchorElement | null;
      const title = li.querySelector(".enty")?.textContent?.trim() || a?.textContent?.trim() || "";
      const rating = li.querySelector(".rating i")?.textContent?.trim() || null;
      return {
        title,
        orig_title: null,
        year: "",
        entity_type: "Реліз",
        rating,
        url: resolveUrl(a?.getAttribute("href") || "", clean),
      };
    });
  },

  getMediaDetails: async (baseUrl: string, itemUrl: string): Promise<MediaDetails> => {
    const clean = baseUrl.replace(/\/+$/, "");
    const fullUrl = resolveUrl(itemUrl, clean);
    const { text: html } = await fetchHtml(fullUrl);
    const doc = new DOMParser().parseFromString(html, "text/html");

    const id =
      doc.querySelector("#post_id")?.getAttribute("value") ||
      html.match(/initCDN(?:Movies|Series)Events\(\s*(\d+)/)?.[1] ||
      fullUrl.match(/\/(\d+)-/)?.[1] ||
      "0";

    const parsedTitle =
      doc.querySelector('h1[itemprop="name"]')?.textContent?.trim() ||
      doc.querySelector("div.b-post__title > h1")?.textContent?.trim() ||
      doc.querySelector(".b-post__title")?.textContent?.trim();
    if (!parsedTitle) {
      throw new Error("Не вдалося завантажити деталі релізу з дзеркала");
    }
    const title = parsedTitle;
    const orig_title = doc.querySelector(".b-post__origtitle")?.textContent?.trim() || null;
    const imgEl = doc.querySelector(".b-sidecover img");
    const poster = resolveUrl(imgEl?.getAttribute("src") || "", clean);
    const highHref = doc.querySelector(".b-sidecover a")?.getAttribute("href") || "";
    const high_res_poster = highHref ? resolveUrl(highHref, clean) : poster;

    const imdb_rating = doc.querySelector(".b-post__info_rates.imdb span")?.textContent?.trim() || null;
    const kp_rating = doc.querySelector(".b-post__info_rates.kp span")?.textContent?.trim() || null;
    const description = doc.querySelector(".b-post__description_text")?.textContent?.trim() || "";

    const info_table: [string, string][] = Array.from(
      doc.querySelectorAll(".b-post__info tr")
    )
      .map((tr) => {
        const k = tr.querySelector("td.l")?.textContent?.replace(/:$/, "").trim() || "";
        const v = tr.querySelector("td:not(.l)")?.textContent?.trim() || "";
        return [k, v] as [string, string];
      })
      .filter(([k, v]) => k && v);

    const translators: Translator[] = Array.from(
      doc.querySelectorAll("#translators-list .b-translator__item")
    )
      .filter((el) => !el.classList.contains("b-prem_translator"))
      .map((el) => {
        const name = el.getAttribute("title") || el.textContent?.trim() || "Озвучка";
        const flag = el.querySelector("img")?.getAttribute("alt") || "";
        return {
          id: el.getAttribute("data-translator_id") || "0",
          name,
          language: flag || (/укр/i.test(name) ? "Українська" : ""),
          is_active: el.classList.contains("active"),
        };
      });

    // Single-dub movie/series fallback: extract translator_id from sof.tv.initCDN*Events(id, translator_id, ...)
    if (translators.length === 0) {
      const initMatch = html.match(/initCDN(?:Movies|Series)Events\(\s*\d+\s*,\s*(\d+)/);
      if (initMatch?.[1]) {
        translators.push({
          id: initMatch[1],
          name: "Дубляж / Оригінал",
          language: "",
          is_active: true,
        });
      }
    } else if (!translators.some((t) => t.is_active)) {
      const ukr = translators.find((t) => /укр/i.test(`${t.language} ${t.name}`));
      if (ukr) ukr.is_active = true;
      else translators[0].is_active = true;
    }

    const seasons: SeasonTab[] = Array.from(
      doc.querySelectorAll("#simple-seasons-tabs .b-simple_season__item")
    ).map((el) => ({
      id: el.getAttribute("data-tab_id") || "1",
      title: el.textContent?.trim() || "1 сезон",
    }));

    const episodes: EpisodeTab[] = Array.from(
      doc.querySelectorAll("#simple-episodes-tabs .b-simple_episode__item")
    ).map((el) => ({
      season_id: el.getAttribute("data-season_id") || "1",
      episode_id: el.getAttribute("data-episode_id") || "1",
      title: el.textContent?.trim() || "1 серія",
    }));

    let initial_streams: StreamData | null = null;
    const streamsMatch = html.match(/"streams"\s*:\s*"([^"]+)"/);
    if (streamsMatch?.[1]) {
      const decodedJsonStr = streamsMatch[1].replace(/\\\//g, "/");
      const subMatch = html.match(/"subtitle"\s*:\s*"([^"]*)"/);
      initial_streams = parseStreamData(decodedJsonStr, subMatch?.[1] || null);
    }

    return {
      id,
      url: fullUrl,
      title,
      orig_title,
      poster,
      high_res_poster,
      imdb_rating,
      kp_rating,
      description,
      info_table,
      translators,
      seasons,
      episodes,
      initial_streams,
    };
  },

  getStream: async (
    baseUrl: string,
    mediaId: string,
    isSeries: boolean,
    translatorId?: string,
    season?: number,
    episode?: number
  ): Promise<StreamData> => {
    const clean = baseUrl.replace(/\/+$/, "");
    const params = new URLSearchParams();
    params.set("id", mediaId);
    if (translatorId) params.set("translator_id", translatorId);
    if (isSeries) {
      params.set("season", String(season ?? 1));
      params.set("episode", String(episode ?? 1));
      params.set("action", "get_stream");
    } else {
      params.set("is_camrip", "0");
      params.set("is_ads", "0");
      params.set("is_director", "0");
      params.set("action", "get_movie");
    }
    params.set("favs", "");

    const rawText = await postForm(
      `${clean}/ajax/get_cdn_series/?t=${Date.now()}`,
      params.toString()
    );
    const data = JSON.parse(rawText) as {
      success?: boolean;
      url?: string;
      subtitle?: string;
      quality?: string;
      message?: string;
    };
    if (!data.url) {
      throw new Error(data.message || "Потік недоступний");
    }
    return parseStreamData(data.url, data.subtitle || null, data.quality || "720p");
  },

  getEpisodes: async (
    baseUrl: string,
    mediaId: string,
    translatorId: string
  ): Promise<EpisodesData> => {
    const clean = baseUrl.replace(/\/+$/, "");
    const params = new URLSearchParams({
      id: mediaId,
      translator_id: translatorId,
      action: "get_episodes",
    });
    const rawText = await postForm(
      `${clean}/ajax/get_cdn_series/?t=${Date.now()}`,
      params.toString()
    );
    const data = JSON.parse(rawText) as {
      seasons?: string;
      episodes?: string;
      url?: string;
      subtitle?: string;
      quality?: string;
    };

    const sDoc = new DOMParser().parseFromString(data.seasons || "", "text/html");
    const eDoc = new DOMParser().parseFromString(data.episodes || "", "text/html");

    const seasons: SeasonTab[] = Array.from(
      sDoc.querySelectorAll(".b-simple_season__item")
    ).map((el) => ({
      id: el.getAttribute("data-tab_id") || "1",
      title: el.textContent?.trim() || "1 сезон",
    }));

    const episodes: EpisodeTab[] = Array.from(
      eDoc.querySelectorAll(".b-simple_episode__item")
    ).map((el) => ({
      season_id: el.getAttribute("data-season_id") || "1",
      episode_id: el.getAttribute("data-episode_id") || "1",
      title: el.textContent?.trim() || "1 серія",
    }));

    const stream_data = data.url
      ? parseStreamData(data.url, data.subtitle || null, data.quality || "720p")
      : null;

    return { seasons, episodes, stream_data };
  },

  getBackdrop: getTmdbBackdrop,

  getTmdbRecommendations: async (
    baseUrl: string,
    title: string,
    origTitle?: string,
    year?: string,
    mediaType?: "movie" | "tv",
    excludeId?: string
  ): Promise<MediaCard[]> => {
    const recs = await fetchTmdbRecommendationCandidates(title, origTitle, year, mediaType, 10);
    if (recs.length === 0) return [];

    // Limit to 6 items and max 2 concurrent HTML searches to avoid RAM/DOMParser spikes on 1-2GB TVs
    const limitedRecs = recs.slice(0, 6);
    const settled: Array<MediaCard | null> = new Array(limitedRecs.length).fill(null);
    let nextIdx = 0;
    const workers = Array.from({ length: Math.min(2, limitedRecs.length) }, async () => {
      while (nextIdx < limitedRecs.length) {
        const idx = nextIdx++;
        const rec = limitedRecs[idx];
        let results = await tizenRezka.searchMedia(baseUrl, rec.title).catch(() => []);
        if (results.length === 0 && rec.origTitle) {
          results = await tizenRezka.searchMedia(baseUrl, rec.origTitle).catch(() => []);
        }
        settled[idx] =
          results.find((card) => {
            if (excludeId && card.id === excludeId) return false;
            if (mediaType) {
              const isSeries =
                card.entity_type.toLowerCase().includes("сериал") ||
                card.entity_type.toLowerCase().includes("серіал") ||
                card.url.includes("/series/");
              if (mediaType === "tv" && !isSeries) return false;
              if (mediaType === "movie" && isSeries) return false;
            }
            if (rec.year && card.misc_info.includes(rec.year)) return true;
            return true;
          }) || null;
      }
    });
    await Promise.all(workers);

    const out: MediaCard[] = [];
    const usedIds = new Set<string>();
    for (const c of settled) {
      if (c && !usedIds.has(c.id)) {
        usedIds.add(c.id);
        out.push(c);
      }
    }
    return out;
  },
};
