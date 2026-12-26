/**
 * UAFLIX provider — TypeScript port of `UDX/src-tauri/src/parser/uafix.rs`.
 * Base site: https://uafix.net
 */
import type { MediaCard, MediaDetails, SearchItem, StreamData } from "@kfdx/tv-core";
import { fetchHtml, parseHtml, resolveUrl } from "@kfdx/tv-core";
import { parsePlayerJsHtml } from "@kfdx/tv-core";
import type { Provider, ProviderDetailsResult } from "@kfdx/tv-core";

export const UAFIX_BASE = "https://uafix.net";

let searchCooldownUntil = 0;

const EPISODE_LINK_RE = /\/season-(\d+)-episode-(\d+)\/?$/;
const YEAR_RE = /\b(19\d{2}|20\d{2})\b/;
const WATCH_ONLINE_RE = /\s+дивитись\s+онлайн.*$/i;

function collapse(raw: string | null | undefined): string {
  return (raw || "").split(/\s+/).filter(Boolean).join(" ");
}

function normalizeUrl(raw: string, baseUrl: string): string {
  return resolveUrl(raw, baseUrl);
}

function extractSlugId(url: string): string {
  const trimmed = url.trim().replace(/\/+$/, "");
  const slug = trimmed.split("/").pop() || trimmed;
  return `uf-${slug}`;
}

function extractImgSrc(img: Element, baseUrl: string): string | null {
  const dataSrc = (img.getAttribute("data-src") || "").trim();
  if (dataSrc && !dataSrc.includes("lazy-poster") && !dataSrc.startsWith("data:")) {
    return normalizeUrl(dataSrc, baseUrl);
  }
  const src = (img.getAttribute("src") || "").trim();
  if (src && !src.includes("lazy-poster") && !src.startsWith("data:")) {
    return normalizeUrl(src, baseUrl);
  }
  return null;
}

function inferEntityType(url: string, defaultType: string): string {
  if (defaultType === "Аніме" || defaultType === "Мультфільм") return defaultType;
  const low = url.toLowerCase();
  if (low.includes("/serials/")) return "Серіал";
  if (low.includes("/cartoons/")) return "Мультфільм";
  if (low.includes("/anime/")) return "Аніме";
  if (low.includes("/films/") && defaultType !== "Серіал") return "Фільм";
  return defaultType;
}

function splitTitleAndOrig(rawAlt: string, fallbackTitle: string): [string, string] {
  const parts = (rawAlt || "")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean);
  if (parts.length === 0) return [fallbackTitle.trim(), ""];
  const uk = fallbackTitle.trim() || parts[0];
  const orig = parts
    .slice(1)
    .filter((p) => p.toLowerCase() !== uk.toLowerCase())
    .join(" / ");
  return [uk, orig];
}

export function parseCatalogCards(html: string, baseUrl: string, defaultType: string): MediaCard[] {
  const doc = parseHtml(html);
  const out: MediaCard[] = [];
  const seen = new Set<string>();

  for (const item of Array.from(doc.querySelectorAll(".video-item"))) {
    const link = item.querySelector("a.vi-img") as HTMLElement | null;
    if (!link) continue;
    const href = link.getAttribute("href");
    if (!href) continue;
    const url = normalizeUrl(href, baseUrl);
    if (EPISODE_LINK_RE.test(url)) continue;
    const id = extractSlugId(url);
    if (seen.has(id)) continue;
    seen.add(id);

    const rawTitle = collapse(item.querySelector(".vi-title")?.textContent);

    const imgEl = item.querySelector("img");
    const poster = imgEl ? extractImgSrc(imgEl, baseUrl) || "" : "";

    const rawAlt = link.getAttribute("alt") || imgEl?.getAttribute("alt") || "";
    const [title, miscInfo] = splitTitleAndOrig(rawAlt, rawTitle);
    if (!title) continue;

    out.push({
      id,
      url,
      title,
      poster,
      entity_type: inferEntityType(url, defaultType),
      series_info: null,
      misc_info: miscInfo,
      rating: null,
      alt_urls: [],
    });
  }

  return out;
}

export function parseSearchCards(html: string, baseUrl: string): MediaCard[] {
  const doc = parseHtml(html);
  const out: MediaCard[] = [];
  const seen = new Set<string>();

  for (const el of Array.from(doc.querySelectorAll("a.sres-wrap"))) {
    const href = el.getAttribute("href");
    if (!href) continue;
    const url = normalizeUrl(href, baseUrl);
    if (EPISODE_LINK_RE.test(url)) continue;
    const id = extractSlugId(url);
    if (seen.has(id)) continue;
    seen.add(id);

    const fullTitle = collapse(el.querySelector(".sres-text h2")?.textContent);
    if (!fullTitle) continue;

    const [title, orig] = splitTitleAndOrig(fullTitle, "");
    let miscInfo = orig;
    const descText = el.querySelector(".sres-desc")?.textContent || "";
    const year = YEAR_RE.exec(descText)?.[0];
    if (year) {
      if (!miscInfo) miscInfo = year;
      else if (!miscInfo.includes(year)) miscInfo = `${year} • ${miscInfo}`;
    }

    const img = el.querySelector(".sres-img img");
    const poster = img ? extractImgSrc(img, baseUrl) || "" : "";

    out.push({
      id,
      url,
      title,
      poster,
      entity_type: inferEntityType(url, "Фільм"),
      series_info: null,
      misc_info: miscInfo,
      rating: null,
      alt_urls: [],
    });
  }

  if (out.length === 0) return parseCatalogCards(html, baseUrl, "Фільм");
  return out;
}

export function buildCatalogUrl(
  baseUrl: string,
  category: string,
  genre?: string,
  _filter?: string,
  page?: number
): string {
  const base = baseUrl.replace(/\/+$/, "");
  let path: string;
  if (category === "new") {
    path =
      genre === "films"
        ? "/films/new_netflix_ua/"
        : genre === "series"
          ? "/serials/"
          : genre === "cartoons"
            ? "/cartoons/"
            : genre === "animation" || genre === "anime"
              ? "/anime/"
              : "/films/new_netflix_ua/";
  } else if (category === "series") {
    path = "/serials/";
  } else if (category === "cartoons") {
    path = "/cartoons/";
  } else if (category === "animation" || category === "anime") {
    path = "/anime/";
  } else {
    path =
      genre === "action"
        ? "/films/action/"
        : genre === "horror"
          ? "/films/films_horror/"
          : genre === "comedy"
            ? "/films/comedy/"
            : genre === "melodrama" || genre === "romance" || genre === "drama"
              ? "/films/melodrama/"
              : genre === "fiction" || genre === "fantasy"
                ? "/films/fantastics/"
                : genre === "documentary"
                  ? "/films/documental_films/"
                  : "/films/";
  }

  let url = `${base}${path}`;
  if (page && page > 1) url += `page/${page}/`;
  return url;
}

function cleanTabLabel(raw: string, idx: number): string {
  const t = collapse(raw);
  const low = t.toLowerCase();
  if (low.includes("субтитр")) return "Субтитри";
  if (!t || low.includes("дивитись онлайн") || low.startsWith("плеєр 1") || low === "плеєр #1") {
    return idx === 0 ? "Українська" : `Озвучення ${idx + 1}`;
  }
  return t;
}

function extractPlayerIframes(doc: Document, base: string): [string, string][] {
  const tabLabels = Array.from(doc.querySelectorAll(".tabs-sel .tabs-link")).map((el) =>
    (el.textContent || "").trim()
  );

  let candidates = Array.from(doc.querySelectorAll(".tabs-b iframe[src], #fplayer iframe[src]"));
  if (candidates.length === 0) {
    candidates = Array.from(doc.querySelectorAll("iframe[src], iframe[data-src]"));
  }

  const iframes: [string, string][] = [];
  const seenUrls = new Set<string>();

  for (const ifr of candidates) {
    const src = ifr.getAttribute("src") || ifr.getAttribute("data-src");
    if (!src) continue;
    const low = src.toLowerCase();
    if (low.includes("youtube") || low.includes("youtu.be")) continue;
    if (
      low.includes("zetvideo") ||
      low.includes("ashdi") ||
      low.includes("tortuga") ||
      low.includes("hdvbua") ||
      low.includes("/vod/") ||
      low.includes("/embed/")
    ) {
      const norm = normalizeUrl(src, base);
      if (seenUrls.has(norm)) continue;
      seenUrls.add(norm);
      const idx = iframes.length;
      const label = tabLabels[idx] ? cleanTabLabel(tabLabels[idx], idx) : cleanTabLabel("", idx);
      iframes.push([label, norm]);
    }
  }
  return iframes;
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

interface UafixDetail {
  title: string;
  description: string;
  poster: string;
  imdb_rating: string | null;
  orig_title: string | null;
  info_table: [string, string][];
  movie_iframes: [string, string][];
  episode_links: [number, number, string][];
  related: MediaCard[];
}

export function parseDetailHtml(html: string, itemUrl: string, base: string): UafixDetail {
  const doc = parseHtml(html);

  const rawTitle = collapse(doc.querySelector("h1#ftitle, h1")?.textContent);
  const cleanedTitle = rawTitle.replace(WATCH_ONLINE_RE, "").trim();
  const title = cleanedTitle || "Без назви";

  const origText = (doc.querySelector(".eng-rus")?.textContent || "").trim();
  const orig_title =
    origText ||
    (doc.querySelector('meta[itemprop="alternativeHeadline"]')?.getAttribute("content") || "").trim() ||
    null;

  const imdbText = (doc.querySelector(".rat-imdb")?.textContent || "").trim();
  const imdb_rating = imdbText && /\d/.test(imdbText) ? imdbText : null;

  let poster = "";
  for (const img of Array.from(doc.querySelectorAll(".fposter2 img, .fposter3 img"))) {
    const src = extractImgSrc(img, base);
    if (src) {
      poster = src;
      break;
    }
  }
  if (!poster) {
    const og = doc.querySelector('meta[property="og:image"]')?.getAttribute("content");
    if (og) poster = normalizeUrl(og, base);
  }

  let description = "";
  const descEl = doc.querySelector('[itemprop="description"]');
  if (descEl) description = cleanElementText(descEl);
  if (!description) {
    description = (doc.querySelector('meta[name="description"]')?.getAttribute("content") || "").trim();
  }

  const info_table: [string, string][] = [];
  for (const li of Array.from(doc.querySelectorAll("#finfo li"))) {
    const label = (li.querySelector("span")?.textContent || "").trim().replace(/:$/, "").trim();
    const full = collapse(li.textContent);
    const prefix = `${label}:`;
    const val = (full.startsWith(prefix) ? full.slice(prefix.length) : full).trim();
    if (label && val) info_table.push([label, val]);
  }

  const itemBasePath = itemUrl.replace(/\/+$/, "");
  const epMap = new Map<string, [number, number, string]>();

  for (const a of Array.from(doc.querySelectorAll("a[href]"))) {
    const href = a.getAttribute("href");
    if (!href) continue;
    const fullHref = normalizeUrl(href, base);

    if (!fullHref.startsWith(itemBasePath) && !itemUrl.includes("/season-")) {
      const slug = itemBasePath.split("/").pop() || "";
      if (!slug || !fullHref.includes(slug)) continue;
    }

    const linkText = (a.textContent || "").toLowerCase();
    const isUpcoming =
      linkText.includes("прем'єр") ||
      linkText.includes("прем’єр") ||
      linkText.includes("премʼєр") ||
      linkText.includes("премьер") ||
      linkText.includes("скоро");
    if (isUpcoming) continue;

    const caps = EPISODE_LINK_RE.exec(fullHref);
    if (caps) {
      const s = parseInt(caps[1], 10);
      const e = parseInt(caps[2], 10);
      if (!Number.isNaN(s) && !Number.isNaN(e)) {
        const key = `${s}|${e}`;
        if (!epMap.has(key)) epMap.set(key, [s, e, fullHref]);
      }
    }
  }

  const episode_links = Array.from(epMap.values()).sort((a, b) =>
    a[0] === b[0] ? a[1] - b[1] : a[0] - b[0]
  );

  const movie_iframes = extractPlayerIframes(doc, base);
  const related = parseCatalogCards(html, base, "Фільм")
    .filter((c) => c.url !== itemUrl)
    .slice(0, 12);

  return {
    title,
    description,
    poster,
    imdb_rating,
    orig_title,
    info_table,
    movie_iframes,
    episode_links,
    related,
  };
}

async function resolveEpisodePage(epUrl: string, tabIdx: number): Promise<StreamData> {
  const epHtml = await fetchHtml(epUrl, UAFIX_BASE);
  const iframes = extractPlayerIframes(parseHtml(epHtml), UAFIX_BASE);
  const target = iframes[tabIdx] || iframes[0];
  if (!target) throw new Error("На сторінці серії відсутній відеоплеєр");

  const playerHtml = await fetchHtml(target[1], epUrl);
  const parsed = parsePlayerJsHtml(playerHtml, "uafix", "Українська");
  if (!parsed?.default_stream) throw new Error("Не вдалося розпарсити потік плеєра");
  return parsed.default_stream;
}

export const uafix: Provider = {
  name: "UAFLIX",
  baseUrl: UAFIX_BASE,

  matches(url: string): boolean {
    return /uafix\./i.test(url);
  },

  async getCatalog(category, genre, filter, page): Promise<MediaCard[]> {
    const defaultType =
      category === "series"
        ? "Серіал"
        : category === "cartoons"
          ? "Мультфільм"
          : category === "animation" || category === "anime"
            ? "Аніме"
            : "Фільм";
    const url = buildCatalogUrl(UAFIX_BASE, category, genre, filter, page);
    const html = await fetchHtml(url, UAFIX_BASE);
    return parseCatalogCards(html, UAFIX_BASE, defaultType);
  },

  async searchMedia(query: string): Promise<MediaCard[]> {
    if (Date.now() < searchCooldownUntil) return [];
    const url = `${UAFIX_BASE}/index.php?do=search&subaction=search&story=${encodeURIComponent(query.trim())}`;
    try {
      const html = await fetchHtml(url, UAFIX_BASE);
      return parseSearchCards(html, UAFIX_BASE);
    } catch (err) {
      if (String(err).includes("429")) {
        searchCooldownUntil = Date.now() + 60_000;
        return [];
      }
      throw err;
    }
  },

  async searchAutocomplete(query: string): Promise<SearchItem[]> {
    const cards = await this.searchMedia(query);
    return cards.slice(0, 8).map((c) => ({
      title: c.title,
      orig_title: c.misc_info || null,
      year: null,
      entity_type: c.entity_type,
      rating: c.rating,
      url: c.url,
    }));
  },

  resolveLazy(payload: string, _refererUrl: string): Promise<StreamData> {
    if (payload.startsWith("page|")) {
      const rest = payload.slice("page|".length);
      const sep = rest.indexOf("|");
      if (sep > 0) {
        const tabIdx = parseInt(rest.slice(0, sep), 10) || 0;
        const epUrl = rest.slice(sep + 1);
        return resolveEpisodePage(epUrl, tabIdx);
      }
    }
    return Promise.reject(new Error("Невідомий формат потоку"));
  },

  async getDetailsWithStreams(itemUrl: string): Promise<ProviderDetailsResult> {
    const base = UAFIX_BASE;
    const html = await fetchHtml(itemUrl, base);
    const parsed = parseDetailHtml(html, itemUrl, base);

    const mediaId = extractSlugId(itemUrl);
    let translators: MediaDetails["translators"] = [];
    const seasons: MediaDetails["seasons"] = [];
    const episodes: MediaDetails["episodes"] = [];
    let initial_streams: MediaDetails["initial_streams"] = null;
    const streams: ProviderDetailsResult["streams"] = {};
    const lazy: ProviderDetailsResult["lazy"] = {};

    if (parsed.episode_links.length > 0) {
      // Series: build tabs from sorted episode links.
      const seenSeasons = new Set<number>();
      for (const [s, e] of parsed.episode_links) {
        if (!seenSeasons.has(s)) {
          seenSeasons.add(s);
          seasons.push({ id: String(s), title: `${s} сезон` });
        }
        episodes.push({ season_id: String(s), episode_id: String(e), title: `Серія ${e}` });
      }

      // Probe the first aired episode page (up to 3) to discover player tabs.
      let epIframes: [string, string][] = [];
      let probedEpUrl = "";
      let probedS = 1;
      let probedE = 1;
      for (const [s, e, epUrl] of parsed.episode_links.slice(0, 3)) {
        try {
          const epHtml = await fetchHtml(epUrl, itemUrl);
          const found = extractPlayerIframes(parseHtml(epHtml), base);
          if (found.length > 0) {
            epIframes = found;
            probedEpUrl = epUrl;
            probedS = s;
            probedE = e;
            break;
          }
        } catch {
          // try next candidate
        }
      }

      epIframes.forEach(([label], tabIdx) => {
        const tid = `uafix:${tabIdx}`;
        translators.push({
          id: tid,
          name: label,
          language: "uk",
          is_active: tabIdx === 0,
          is_premium: false,
        });

        for (const [s, e, epUrl] of parsed.episode_links) {
          const payload = `page|${tabIdx}|${epUrl}`;
          lazy[`${mediaId}|${tid}|${s}|${e}`] = payload;
          lazy[`${tid}|${s}|${e}`] = payload;
        }
      });

      // Resolve initial stream for tab 0 from the probed episode.
      const firstTab = epIframes[0];
      if (firstTab?.[1]) {
        try {
          const playerHtml = await fetchHtml(firstTab[1], probedEpUrl);
          const player = parsePlayerJsHtml(playerHtml, "uafix", firstTab[0]);
          if (player?.default_stream) {
            initial_streams = player.default_stream;
            streams[`uafix:0|${probedS}|${probedE}`] = player.default_stream;
          }
        } catch {
          // lazy resolution will retry per episode
        }
      }
    } else {
      // Movie: resolve embedded Playerjs iframes (up to 4).
      for (let tabIdx = 0; tabIdx < Math.min(4, parsed.movie_iframes.length); tabIdx++) {
        const [label, ifrUrl] = parsed.movie_iframes[tabIdx];
        try {
          const playerHtml = await fetchHtml(ifrUrl, itemUrl);
          const player = parsePlayerJsHtml(playerHtml, "uafix", label);
          if (!player) continue;

          if (player.translators.length > 1 && translators.length === 0) {
            translators = player.translators;
            Object.assign(streams, player.streams_map);
            if (!initial_streams) initial_streams = player.default_stream;
          } else if (player.default_stream) {
            const tid = `uafix:${tabIdx}`;
            translators.push({
              id: tid,
              name: label,
              language: "uk",
              is_active: translators.length === 0,
              is_premium: false,
            });
            if (!initial_streams) initial_streams = player.default_stream;
            streams[`${tid}|1|1`] = player.default_stream;
          }
        } catch {
          // ignore this tab
        }
      }
    }

    const details: MediaDetails = {
      id: mediaId,
      url: itemUrl,
      title: parsed.title,
      orig_title: parsed.orig_title,
      poster: parsed.poster,
      high_res_poster: null,
      imdb_rating: parsed.imdb_rating,
      kp_rating: null,
      description: parsed.description,
      info_table: parsed.info_table,
      translators,
      seasons,
      episodes,
      initial_streams,
      related: parsed.related,
      franchise: [],
    };

    return { details, streams, lazy };
  },
};
