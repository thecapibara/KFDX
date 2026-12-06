/**
 * UASerials provider — TypeScript port of `UDX/src-tauri/src/parser/uaserials.rs`.
 * Base site: https://uaserials.com
 *
 * Streams are delivered through AES-256-CBC encrypted `player-control` tags and
 * TortugaCore-encoded embed pages (see ./crypto).
 */
import type {
  EpisodeTab,
  MediaCard,
  MediaDetails,
  SearchItem,
  SeasonTab,
  StreamData,
  StreamQuality,
  SubtitleTrack,
  Translator,
} from "@kfdx/tv-core";
import { fetchHtml, parseHtml, resolveUrl } from "@kfdx/tv-core";
import { decryptPlayerTag, decodeTortugaString } from "@kfdx/tv-core";
import type { Provider, ProviderDetailsResult } from "@kfdx/tv-core";

export const UASERIALS_BASE = "https://uaserials.com";

const ID_RE = /\/(\d+)-/;
const SLUG_YEAR_RE = /(?:^|[-s])(19\d{2}|20\d{2})\.html$/;
const SERIES_SLUG_RE = /-s(?:19|20)\d{2}\.html$/;
const TORTUGA_FILE_RE = /\bfile\s*:\s*"([^"]+)"/;
const TORTUGA_SUB_RE = /\bsubtitle\s*:\s*"([^"]+)"/;
const DUB_ENTRY_RE = /\{([^}]+)\}(https?:\/\/[^(\s;]+)(?:\(subtitle:([^)]*)\))?/g;
const SUB_TRACK_RE = /(?:\[([^\]]*)\])?(https?:\/\/[^\s,]+)/g;

function normalizeUrl(raw: string, base: string): string {
  return resolveUrl(raw, base);
}

function firstNum(s: string): string | null {
  const m = /\d+/.exec(s || "");
  return m ? m[0] : null;
}

function cleanElementText(el: Element): string {
  let out = "";
  const walk = (node: Node) => {
    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === Node.TEXT_NODE) {
        out += child.textContent || "";
      } else if (child.nodeType === Node.ELEMENT_NODE) {
        const tag = (child as Element).tagName.toLowerCase();
        if (tag === "script" || tag === "style" || tag === "noscript" || tag === "template" || tag === "iframe") {
          continue;
        }
        const isBlock = tag === "p" || tag === "br" || tag === "div" || tag === "li";
        if (isBlock) out += " ";
        walk(child);
        if (isBlock) out += " ";
      }
    }
  };
  walk(el);
  return out.split(/\s+/).filter(Boolean).join(" ");
}

function parseSubtitles(raw: string): SubtitleTrack[] {
  const tracks: SubtitleTrack[] = [];
  SUB_TRACK_RE.lastIndex = 0;
  let cap: RegExpExecArray | null;
  while ((cap = SUB_TRACK_RE.exec((raw || "").trim())) !== null) {
    const url = (cap[2] || "").trim();
    if (!url) continue;
    const label = (cap[1] || "").trim() || "Українські";
    if (!tracks.some((t) => t.url === url)) tracks.push({ label, url });
  }
  return tracks;
}

function makeStream(hlsUrl: string, subtitles: SubtitleTrack[]): StreamData {
  const quality: StreamQuality = { label: "1080p", hls_url: hlsUrl, mp4_url: null };
  return {
    qualities: [quality],
    default_quality: "1080p",
    subtitles,
    thumbnails: null,
  };
}

function genreCatId(section: string, genre: string): string | null {
  const films: Record<string, string> = {
    drama: "29", comedy: "30", melodrama: "31", romance: "31", fiction: "32", fantasy: "33",
    horror: "34", thriller: "35", detective: "36", crime: "37", action: "38", western: "39",
    family: "40", adventures: "41", historical: "42", military: "43", musical: "44",
    biographical: "46", documentary: "47", sport: "48", short: "53",
  };
  const series: Record<string, string> = {
    miniseries: "2", fiction: "3", drama: "4", detective: "5", thriller: "6", comedy: "7",
    western: "8", crime: "9", biographical: "10", horror: "11", fantasy: "12", action: "13",
    melodrama: "14", romance: "14", adventures: "16", historical: "17", military: "18",
    musical: "19", family: "20", documentary: "25", reality: "51", sport: "54",
  };
  if (section === "/films") return films[genre] ?? null;
  if (section === "/series") return series[genre] ?? null;
  return null;
}

export function buildCatalogUrl(
  baseUrl: string,
  category: string,
  genre?: string,
  filter?: string,
  page?: number
): string {
  const base = baseUrl.replace(/\/+$/, "");

  if (category === "new" || category === "home") {
    const sub =
      genre === "films"
        ? "/films"
        : genre === "series"
          ? "/series"
          : genre === "cartoons"
            ? "/fcartoon"
            : genre === "animation" || genre === "anime"
              ? "/anime"
              : "";
    let url: string;
    if (!sub) url = `${base}/`;
    else if (filter === "popular" && sub !== "/anime") url = `${base}${sub}/f/imdb=7.5;10/`;
    else url = `${base}${sub}/`;
    if (page && page > 1) url += `page/${page}/`;
    return url;
  }

  const section =
    category === "films"
      ? "/films"
      : category === "series"
        ? "/series"
        : category === "cartoons"
          ? genre === "cartoon_series"
            ? "/cartoons"
            : "/fcartoon"
          : category === "animation" || category === "anime"
            ? "/anime"
            : "/films";

  const segments: string[] = [];
  if (genre) {
    const catId = genreCatId(section, genre);
    if (catId) segments.push(`cat=${catId}`);
  }
  if (filter === "popular" && section !== "/anime") segments.push("imdb=7.5;10");

  let url = segments.length === 0 ? `${base}${section}/` : `${base}${section}/f/${segments.join("/")}/`;
  if (page && page > 1) url += `page/${page}/`;
  return url;
}

export function parseCatalogCards(html: string, baseUrl: string, defaultType: string): MediaCard[] {
  const doc = parseHtml(html);
  const base = baseUrl.replace(/\/+$/, "");
  const out: MediaCard[] = [];

  for (const item of Array.from(doc.querySelectorAll(".short-item"))) {
    const linkEl = item.querySelector("a.short-img") as HTMLElement | null;
    if (!linkEl) continue;
    const rawHref = linkEl.getAttribute("href")?.trim();
    if (!rawHref) continue;
    const url = normalizeUrl(rawHref, base);

    const idMatch = ID_RE.exec(url);
    const id = idMatch ? `uas_${idMatch[1]}` : url;

    const imgEl = item.querySelector("img");
    let poster = "";
    if (imgEl) {
      const cand = imgEl.getAttribute("data-src") || imgEl.getAttribute("src");
      if (cand && !cand.includes("default.png")) poster = normalizeUrl(cand, base);
    }

    let title = (item.querySelector(".th-title")?.textContent || "").trim();
    if (!title && imgEl) title = (imgEl.getAttribute("alt") || "").trim();
    if (!title) continue;

    const origRaw = (item.querySelector(".th-title-oname")?.textContent || "").trim();
    const origTitle = origRaw && origRaw.toLowerCase() !== title.toLowerCase() ? origRaw : null;

    const yearHint = SLUG_YEAR_RE.exec(url)?.[1] ?? null;

    const misc_info =
      yearHint && origTitle
        ? `${yearHint} • ${origTitle}`
        : yearHint
          ? yearHint
          : origTitle
            ? origTitle
            : "";

    const l1 = (item.querySelector(".short-label-level-1")?.textContent || "").trim();
    const l2 = (item.querySelector(".short-label-level-2")?.textContent || "").trim();
    const series_info = l1 && l2 ? `${l1}, ${l2}` : l1 || l2 || null;

    const entity_type =
      defaultType === "Аніме" || defaultType === "Мультфільм"
        ? defaultType
        : series_info || SERIES_SLUG_RE.test(url)
          ? "Серіал"
          : defaultType;

    out.push({
      id,
      url,
      title,
      poster,
      entity_type,
      series_info,
      misc_info,
      rating: null,
      alt_urls: [],
    });
  }

  return out;
}

export function parseSearchCards(html: string, baseUrl: string): MediaCard[] {
  const doc = parseHtml(html);
  const base = baseUrl.replace(/\/+$/, "");
  const out: MediaCard[] = [];

  for (const card of Array.from(doc.querySelectorAll("a.uas-card"))) {
    const rawHref = card.getAttribute("href")?.trim();
    if (!rawHref) continue;
    const url = normalizeUrl(rawHref, base);

    const dataId = card.getAttribute("data-uas-id");
    const idMatch = ID_RE.exec(url);
    const id = dataId ? `uas_${dataId.trim()}` : idMatch ? `uas_${idMatch[1]}` : url;

    const img = card.querySelector("img.uas-card__img");
    let poster = "";
    if (img) {
      const cand = img.getAttribute("data-src") || img.getAttribute("src");
      if (cand && !cand.includes("default.png")) poster = normalizeUrl(cand, base);
    }

    const title = (card.querySelector(".uas-card__title")?.textContent || "").trim();
    if (!title) continue;

    const origRaw = (card.querySelector(".uas-card__orig")?.textContent || "").trim();
    const orig = origRaw && origRaw.toLowerCase() !== title.toLowerCase() ? origRaw : null;

    const year = (card.querySelector(".uas-card__year")?.textContent || "").trim() || null;

    const ratingRaw = (card.querySelector(".uas-card__rating")?.textContent || "").trim();
    const rating = ratingRaw && ratingRaw !== "0" && ratingRaw !== "0.0" ? ratingRaw : null;

    const misc_info = year && orig ? `${year} • ${orig}` : year || orig || "";

    out.push({
      id,
      url,
      title,
      poster,
      entity_type: SERIES_SLUG_RE.test(url) ? "Серіал" : "Фільм",
      series_info: null,
      misc_info,
      rating,
      alt_urls: [],
    });
  }

  if (out.length === 0) return parseCatalogCards(html, base, "Фільм");
  return out;
}

interface PlayerTabEpisode {
  title?: string;
  url?: string;
}

interface PlayerTab {
  tabName?: string;
  url?: string;
  episodes?: PlayerTabEpisode[];
}

interface TortugaSeasonNode {
  title?: string;
  number?: string;
  season?: string | null;
  folder?: TortugaEpisodeNode[];
}

interface TortugaEpisodeNode {
  title?: string;
  number?: string;
  file?: string;
  subtitle?: string | null;
}

interface TortugaParsed {
  translators: Translator[];
  seasons: SeasonTab[];
  episodes: EpisodeTab[];
  streams: Record<string, StreamData>;
  defaultStream: StreamData | null;
}

export function parseTortugaEmbed(embedHtml: string, fallbackDub?: string): TortugaParsed | null {
  const fileMatch = TORTUGA_FILE_RE.exec(embedHtml);
  if (!fileMatch) return null;
  const decodedFile = decodeTortugaString(fileMatch[1]);
  if (!decodedFile) return null;

  const subMatch = TORTUGA_SUB_RE.exec(embedHtml);
  const topSubs = subMatch
    ? parseSubtitles(decodeTortugaString(subMatch[1]) || "")
    : [];

  const trimmed = decodedFile.trim();
  const translators: Translator[] = [];
  const seasons: SeasonTab[] = [];
  const episodes: EpisodeTab[] = [];
  const streams: Record<string, StreamData> = {};

  const ensureDub = (rawDub: string, dubToId: Map<string, string>): string => {
    const existing = dubToId.get(rawDub);
    if (existing) return existing;
    const newId = `uas:${translators.length}`;
    const isActive = translators.length === 0;
    translators.push({
      id: newId,
      name: rawDub,
      language: "Українська",
      is_active: isActive,
      is_premium: false,
    });
    dubToId.set(rawDub, newId);
    return newId;
  };

  if (trimmed.startsWith("[")) {
    let seasonNodes: TortugaSeasonNode[];
    try {
      seasonNodes = JSON.parse(trimmed) as TortugaSeasonNode[];
    } catch {
      return null;
    }
    if (!Array.isArray(seasonNodes)) return null;
    const dubToId = new Map<string, string>();

    seasonNodes.forEach((sNode, sIdx) => {
      const rawSeason = (sNode.season || "").trim() || (sNode.number || "").trim();
      const sNum = firstNum(rawSeason) ?? String(sIdx + 1);
      const sTitle = (sNode.title || "").trim() || `Сезон ${sNum}`;

      if (!seasons.some((s) => s.id === sNum)) {
        seasons.push({ id: sNum, title: sTitle });
      }

      (sNode.folder || []).forEach((epNode, eIdx) => {
        const eNum = firstNum(epNode.number || "") ?? firstNum(epNode.title || "") ?? String(eIdx + 1);
        const eTitle = (epNode.title || "").trim() || `Серія ${eNum}`;

        if (!episodes.some((ep) => ep.season_id === sNum && ep.episode_id === eNum)) {
          episodes.push({ season_id: sNum, episode_id: eNum, title: eTitle });
        }

        const epTopSubs = epNode.subtitle ? parseSubtitles(epNode.subtitle) : [];
        const file = epNode.file || "";
        let matchedAny = false;

        DUB_ENTRY_RE.lastIndex = 0;
        let cap: RegExpExecArray | null;
        while ((cap = DUB_ENTRY_RE.exec(file)) !== null) {
          matchedAny = true;
          const rawDub = (cap[1] || "").trim() || "Українська";
          const hlsUrl = (cap[2] || "").trim();
          if (!hlsUrl) continue;
          let subs = cap[3] ? parseSubtitles(cap[3]) : [];
          if (subs.length === 0) subs = epTopSubs;
          const tid = ensureDub(rawDub, dubToId);
          streams[`${tid}|${sNum}|${eNum}`] = makeStream(hlsUrl, subs);
        }

        if (!matchedAny && file.trim().startsWith("http")) {
          const rawDub = (fallbackDub || "").trim() || "Українська";
          const tid = ensureDub(rawDub, dubToId);
          streams[`${tid}|${sNum}|${eNum}`] = makeStream(file.trim(), epTopSubs);
        }
      });
    });

    let defaultStream: StreamData | null = null;
    if (translators[0] && episodes[0]) {
      const key = `${translators[0].id}|${episodes[0].season_id}|${episodes[0].episode_id}`;
      defaultStream = streams[key] || Object.values(streams)[0] || null;
    } else {
      defaultStream = Object.values(streams)[0] || null;
    }

    return { translators, seasons, episodes, streams, defaultStream };
  }

  // Single film (either `{Dub}url` list or a plain m3u8 URL)
  const dubToId = new Map<string, string>();
  let matchedAny = false;

  DUB_ENTRY_RE.lastIndex = 0;
  let cap: RegExpExecArray | null;
  while ((cap = DUB_ENTRY_RE.exec(trimmed)) !== null) {
    matchedAny = true;
    const rawDub = (cap[1] || "").trim() || "Українська";
    const hlsUrl = (cap[2] || "").trim();
    if (!hlsUrl) continue;
    let subs = cap[3] ? parseSubtitles(cap[3]) : [];
    if (subs.length === 0) subs = topSubs;
    const tid = ensureDub(rawDub, dubToId);
    streams[`${tid}|1|1`] = makeStream(hlsUrl, subs);
  }

  if (!matchedAny && trimmed.startsWith("http")) {
    const dubName = (fallbackDub || "").trim() || "Українська";
    const tid = ensureDub(dubName, dubToId);
    streams[`${tid}|1|1`] = makeStream(trimmed, topSubs);
  }

  if (Object.keys(streams).length === 0) return null;

  const defaultStream = translators[0]
    ? streams[`${translators[0].id}|1|1`] || Object.values(streams)[0] || null
    : Object.values(streams)[0] || null;

  return { translators, seasons, episodes, streams, defaultStream };
}

export const uaserials: Provider = {
  name: "UASerials",
  baseUrl: UASERIALS_BASE,

  matches(url: string): boolean {
    return /uaserials\./i.test(url);
  },

  async getCatalog(category, genre, filter, page): Promise<MediaCard[]> {
    const base = UASERIALS_BASE;
    const defaultType =
      category === "series"
        ? "Серіал"
        : category === "cartoons"
          ? genre === "cartoon_series"
            ? "Мультсеріал"
            : "Мультфільм"
          : category === "animation" || category === "anime"
            ? "Аніме"
            : "Фільм";

    if (category === "cartoons" && !genre) {
      const moviesUrl = buildCatalogUrl(base, "cartoons", "cartoon_films", filter, page);
      const seriesUrl = buildCatalogUrl(base, "cartoons", "cartoon_series", filter, page);
      const [moviesHtml, seriesHtml] = await Promise.all([
        fetchHtml(moviesUrl, base).catch(() => ""),
        fetchHtml(seriesUrl, base).catch(() => ""),
      ]);
      const movies = moviesHtml ? parseCatalogCards(moviesHtml, base, "Мультфільм") : [];
      const series = seriesHtml ? parseCatalogCards(seriesHtml, base, "Мультфільм") : [];
      if (movies.length === 0 && series.length === 0) {
        throw new Error("Не вдалося завантажити мультфільми з UASerials");
      }
      const merged: MediaCard[] = [];
      const max = Math.max(movies.length, series.length);
      for (let i = 0; i < max; i++) {
        if (movies[i]) merged.push(movies[i]);
        if (series[i]) merged.push(series[i]);
      }
      return merged;
    }

    const url = buildCatalogUrl(base, category, genre, filter, page);
    const html = await fetchHtml(url, base);
    return parseCatalogCards(html, base, defaultType);
  },

  async searchMedia(query: string): Promise<MediaCard[]> {
    const url = `${UASERIALS_BASE}/index.php?do=search&subaction=search&story=${encodeURIComponent(query.trim())}`;
    const html = await fetchHtml(url, UASERIALS_BASE);
    return parseSearchCards(html, UASERIALS_BASE);
  },

  async searchAutocomplete(query: string): Promise<SearchItem[]> {
    const cards = await this.searchMedia(query);
    return cards.slice(0, 6).map((c) => {
      const parts = c.misc_info.split(" • ");
      const first = (parts[0] || "").trim();
      const year = /^\d{4}$/.test(first) ? first : null;
      const orig = (parts[1] || "").trim() || null;
      return {
        title: c.title,
        orig_title: orig,
        year,
        entity_type: c.entity_type,
        rating: c.rating,
        url: c.url,
      };
    });
  },

  async getDetailsWithStreams(itemUrl: string): Promise<ProviderDetailsResult> {
    const base = UASERIALS_BASE;
    const html = await fetchHtml(itemUrl, base);
    const doc = parseHtml(html);

    const title =
      (doc.querySelector(".oname_ua")?.textContent || "").trim() ||
      (doc.querySelector("h1.short-title, h1")?.textContent || "").trim() ||
      "Без назви";

    const onameEl = doc.querySelector(".oname");
    const origRaw = (onameEl?.textContent || "").trim();
    const orig_title = origRaw && origRaw.toLowerCase() !== title.toLowerCase() ? origRaw : null;

    const dataId = onameEl?.getAttribute("data-id")?.trim();
    const idMatch = ID_RE.exec(itemUrl);
    const mediaId = dataId ? `uas_${dataId}` : idMatch ? `uas_${idMatch[1]}` : itemUrl;

    const posterImg = doc.querySelector("img#fposter, .fimg img");
    const posterRaw = posterImg?.getAttribute("src") || posterImg?.getAttribute("data-src") || "";
    const poster = posterRaw ? normalizeUrl(posterRaw, base) : "";

    const descEl = doc.querySelector(".ftext.full-text, .full-text");
    const description = descEl ? cleanElementText(descEl) : "";

    const imdb = (doc.querySelector(".short-rate-imdb span")?.textContent || "").trim() || null;

    const info_table: [string, string][] = [];
    let defaultDub: string | undefined;

    for (const li of Array.from(doc.querySelectorAll("ul.short-list > li"))) {
      const label = (li.querySelector("span")?.textContent || "").trim().replace(/:$/, "").trim();
      const lowLabel = label.toLowerCase();
      if (!label || lowLabel.includes("списки") || lowLabel.includes("добірки")) continue;

      const full = (li.textContent || "").trim();
      const prefix = `${label}:`;
      const val = (full.startsWith(prefix) ? full.slice(prefix.length) : full).trim();
      if (!val) continue;

      if (lowLabel.includes("переклад") || lowLabel.includes("озвуч")) defaultDub = val;
      info_table.push([label, val]);
    }

    const related = parseCatalogCards(html, base, "Фільм")
      .filter((c) => c.url !== itemUrl)
      .slice(0, 12);

    // Decrypt player-control tags into embed targets.
    const embedTargets: [string | null, string][] = [];
    const seenUrls = new Set<string>();
    const ctrl = doc.querySelector("player-control");
    if (ctrl) {
      for (const attr of ["data-tag1", "data-tag2"]) {
        const rawTag = ctrl.getAttribute(attr);
        if (!rawTag) continue;
        const decrypted = await decryptPlayerTag(rawTag);
        if (!decrypted) continue;

        let tabs: PlayerTab[];
        try {
          tabs = JSON.parse(decrypted) as PlayerTab[];
        } catch {
          continue;
        }
        if (!Array.isArray(tabs)) continue;

        for (const tab of tabs) {
          const lowName = (tab.tabName || "").toLowerCase();
          if (lowName.includes("трейлер") || lowName.includes("trailer")) continue;

          if (tab.url && tab.url.trim()) {
            const norm = normalizeUrl(tab.url, base);
            if (!seenUrls.has(norm)) {
              seenUrls.add(norm);
              embedTargets.push([null, norm]);
            }
          }
          for (const ep of tab.episodes || []) {
            const lowEp = (ep.title || "").toLowerCase();
            if (lowEp.includes("трейлер") || lowEp.includes("trailer")) continue;
            if (ep.url && ep.url.trim()) {
              const norm = normalizeUrl(ep.url, base);
              if (!seenUrls.has(norm)) {
                seenUrls.add(norm);
                const dub = (ep.title || "").trim() || null;
                embedTargets.push([dub, norm]);
              }
            }
          }
        }
      }
    }

    let translators: Translator[] = [];
    let seasons: SeasonTab[] = [];
    let episodes: EpisodeTab[] = [];
    let initialStreams: StreamData | null = null;
    const streams: Record<string, StreamData> = {};

    for (const [dubLabel, embUrl] of embedTargets.slice(0, 8)) {
      let embHtml: string;
      try {
        embHtml = await fetchHtml(embUrl, base);
      } catch {
        continue;
      }
      const parsed = parseTortugaEmbed(embHtml, dubLabel || defaultDub);
      if (!parsed) continue;

      if (parsed.seasons.length > 0) {
        translators = parsed.translators;
        seasons = parsed.seasons;
        episodes = parsed.episodes;
        Object.assign(streams, parsed.streams);
        initialStreams = parsed.defaultStream;
        break;
      }

      for (const tr of parsed.translators) {
        const oldPrefix = `${tr.id}|`;
        const matching = Object.entries(parsed.streams)
          .filter(([k]) => k.startsWith(oldPrefix))
          .map(([k, v]) => [k.slice(oldPrefix.length), v] as [string, StreamData]);

        const sampleHls = matching[0]?.[1].qualities[0]?.hls_url;
        const dupName = translators.some((t) => t.name.toLowerCase() === tr.name.trim().toLowerCase());
        const dupHls =
          !!sampleHls &&
          Object.values(streams).some((st) => st.qualities.some((q) => q.hls_url === sampleHls));
        if (dupName && dupHls) continue;

        const newTid = `uas:${translators.length}`;
        const isActive = translators.length === 0;
        translators.push({
          id: newTid,
          name: tr.name,
          language: tr.language,
          is_active: isActive,
          is_premium: tr.is_premium,
        });
        for (const [rest, st] of matching) streams[`${newTid}|${rest}`] = st;

        if (!initialStreams) {
          initialStreams = streams[`${newTid}|1|1`] || parsed.defaultStream;
        }
      }
    }

    const details: MediaDetails = {
      id: mediaId,
      url: itemUrl,
      title,
      orig_title,
      poster,
      high_res_poster: null,
      imdb_rating: imdb,
      kp_rating: null,
      description,
      info_table,
      translators,
      seasons,
      episodes,
      initial_streams: initialStreams,
      related,
      franchise: [],
    };

    return { details, streams, lazy: {} };
  },
};
