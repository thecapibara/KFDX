/**
 * Eneyida provider — TypeScript port of `UDX/src-tauri/src/parser/eneyida.rs`.
 * Base site: https://eneyida.tv
 */
import type { MediaCard, MediaDetails, SearchItem } from "@kfdx/tv-core";
import { fetchHtml, postForm, parseHtml, resolveUrl, normalizeText } from "@kfdx/tv-core";
import { parsePlayerJsHtml } from "@kfdx/tv-core";
import type { Provider, ProviderDetailsResult } from "@kfdx/tv-core";

export const ENEYIDA_BASE = "https://eneyida.tv";

const ID_RE = /\/(\d+)-[^/]+\.html/;
const YEAR_RE = /\b(19\d{2}|20\d{2})\b/;
const BG_URL_RE = /url\(['"]?([^'")]+)['"]?\)/;

function collapse(raw: string | null | undefined): string {
  return (raw || "").split(/\s+/).filter(Boolean).join(" ");
}

function normalizeUrl(raw: string, baseUrl: string): string {
  return resolveUrl(raw, baseUrl);
}

export function parseCards(html: string, baseUrl: string, defaultType: string): MediaCard[] {
  const doc = parseHtml(html);
  const out: MediaCard[] = [];
  const seen = new Set<string>();

  for (const el of Array.from(doc.querySelectorAll("article.short, div.short"))) {
    const titleEl = el.querySelector("a.short_title, .short_title a, .short_title") as HTMLElement | null;
    if (!titleEl) continue;
    const title = (titleEl.textContent || "").trim();
    if (!title) continue;
    const href = titleEl.getAttribute("href");
    if (!href) continue;
    const url = normalizeUrl(href, baseUrl);
    const idMatch = ID_RE.exec(url);
    const id = idMatch ? `en-${idMatch[1]}` : url;

    if (seen.has(id)) continue;
    seen.add(id);

    const img = el.querySelector(".short_img img, img");
    const rawPoster = img?.getAttribute("data-src") || img?.getAttribute("src") || "";
    const poster = rawPoster ? normalizeUrl(rawPoster, baseUrl) : "";

    const subtitleEl = el.querySelector(".short_subtitle");
    const misc_info = subtitleEl ? normalizeText(subtitleEl.textContent) : "";

    const metaEl = el.querySelector(".metaBottom");
    const metaText = metaEl ? collapse(metaEl.textContent) : "";
    const series_info =
      metaText && (metaText.toLowerCase().includes("сезон") || metaText.toLowerCase().includes("сері"))
        ? metaText
        : null;

    const entity_type =
      defaultType === "Аніме" || defaultType === "Мультфільм"
        ? defaultType
        : series_info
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

export function buildCatalogUrl(
  baseUrl: string,
  category: string,
  genre?: string,
  filter?: string,
  page?: number
): string {
  const base = baseUrl.replace(/\/+$/, "");

  if (category === "new") {
    const sub =
      genre === "films"
        ? "films/"
        : genre === "series"
          ? "series/"
          : genre === "cartoons"
            ? "cartoon/"
            : genre === "animation" || genre === "anime"
              ? "anime/"
              : "";
    let url = `${base}/${sub}`;
    if (filter === "popular" && sub) {
      const pCat =
        genre === "series" ? "2" : genre === "cartoons" ? "3" : genre === "animation" || genre === "anime" ? "5" : "1";
      url = `${base}/f/p.cat=${pCat}/sort=rating/order=desc/`;
    }
    if (page && page > 1) url += `page/${page}/`;
    return url;
  }

  const catEntry =
    category === "films"
      ? { path: "films", pCat: "1" }
      : category === "series"
        ? { path: "series", pCat: "2" }
        : category === "cartoons"
          ? { path: "cartoon", pCat: "3" }
          : category === "animation" || category === "anime"
            ? { path: "anime", pCat: "5" }
            : { path: "films", pCat: "1" };

  const oCatMap: Record<string, string> = {
    action: "6",
    western: "7",
    military: "8",
    detective: "9",
    documentary: "10",
    drama: "11",
    horror: "12",
    historical: "13",
    comedy: "14",
    crime: "15",
    musical: "16",
    adventures: "17",
    melodrama: "18",
    romance: "18",
    family: "19",
    thriller: "20",
    fiction: "21",
    fantasy: "22",
    biographical: "29",
  };
  const oCat = genre ? oCatMap[genre] : undefined;
  const isPopular = filter === "popular";

  let url: string;
  if (oCat || isPopular) {
    const parts = [`${base}/f`];
    if (oCat) parts.push(`o.cat=${oCat}`);
    parts.push(`p.cat=${catEntry.pCat}`);
    if (isPopular) parts.push("sort=rating/order=desc");
    url = `${parts.join("/")}/`;
  } else {
    url = `${base}/${catEntry.path}/`;
  }

  if (page && page > 1) url += `page/${page}/`;
  return url;
}

function extractPosterFromDoc(doc: Document, base: string): string {
  const imgs = Array.from(doc.querySelectorAll(".full_content-poster img, .full_img img, .fposter img, .poster img"));
  for (const img of imgs) {
    const src = (img.getAttribute("src") || "").trim();
    if (src && !src.startsWith("data:")) return normalizeUrl(src, base);
    const dataSrc = (img.getAttribute("data-src") || "").trim();
    if (dataSrc && !dataSrc.startsWith("data:")) return normalizeUrl(dataSrc, base);
  }
  const og = doc.querySelector('meta[property="og:image"]')?.getAttribute("content")?.trim();
  if (og) return normalizeUrl(og, base);
  return "";
}

interface DetailParse {
  title: string;
  description: string;
  poster: string;
  high_res_poster: string | null;
  imdb_rating: string | null;
  info_table: [string, string][];
  orig_title: string | null;
  related: MediaCard[];
  player_url: string | null;
}

export function parseDetailHtml(html: string, itemUrl: string, base: string): DetailParse {
  const doc = parseHtml(html);

  const title = (doc.querySelector("h1")?.textContent || "").trim() || "Без назви";

  const descParts: string[] = [];
  for (const p of Array.from(doc.querySelectorAll("#full_content-desc p, .full_content-desc p"))) {
    const text = collapse(p.textContent);
    if (text) descParts.push(text);
  }
  const fullDesc = descParts.join("\n\n");
  const description =
    fullDesc ||
    (doc.querySelector('meta[name="description"]')?.getAttribute("content") || "").trim();

  const poster = extractPosterFromDoc(doc, base);

  const bgStyle = doc.querySelector(".full_header__bg-img")?.getAttribute("style") || "";
  const bgMatch = BG_URL_RE.exec(bgStyle);
  const high_res_poster = bgMatch ? normalizeUrl(bgMatch[1], base) : null;

  const imdbText = (doc.querySelector(".r_imdb span, .r_imdb")?.textContent || "").trim();
  const imdb_rating =
    imdbText && (parseFloat(imdbText) > 0 || /\d/.test(imdbText)) ? imdbText : null;

  const info_table: [string, string][] = [];
  const subtitleText = collapse(doc.querySelector(".full_header-subtitle")?.textContent);
  let orig_title: string | null = subtitleText || null;

  for (const li of Array.from(doc.querySelectorAll("#full_info li"))) {
    const label = (li.querySelector("span")?.textContent || "").trim().replace(/:$/, "").trim();
    const fullLi = (li.textContent || "").trim();
    const prefix = `${label}:`;
    const val = (fullLi.startsWith(prefix) ? fullLi.slice(prefix.length) : fullLi).trim();
    if (label && val) {
      if (!orig_title && label.toLowerCase().includes("оригінал")) orig_title = val;
      info_table.push([label, val]);
    }
  }

  const related = parseCards(html, base, "Фільм")
    .filter((c) => c.url !== itemUrl)
    .slice(0, 12);

  let player_url: string | null = null;
  for (const iframe of Array.from(doc.querySelectorAll("iframe[src]"))) {
    const src = iframe.getAttribute("src");
    if (!src) continue;
    const low = src.toLowerCase();
    if (low.includes("youtube") || low.includes("youtu.be")) continue;
    if (low.includes("hdvbua") || low.includes("ashdi") || low.includes("tortuga") || low.includes("/embed/")) {
      player_url = normalizeUrl(src, base);
      break;
    }
  }

  return {
    title,
    description,
    poster,
    high_res_poster,
    imdb_rating,
    info_table,
    orig_title,
    related,
    player_url,
  };
}

export const eneyida: Provider = {
  name: "Eneyida",
  baseUrl: ENEYIDA_BASE,

  matches(url: string): boolean {
    return /eneyida\./i.test(url);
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
    const url = buildCatalogUrl(ENEYIDA_BASE, category, genre, filter, page);
    const html = await fetchHtml(url);
    return parseCards(html, ENEYIDA_BASE, defaultType);
  },

  async searchMedia(query: string): Promise<MediaCard[]> {
    const url = `${ENEYIDA_BASE}/index.php?do=search`;
    const body = new URLSearchParams({
      do: "search",
      subaction: "search",
      story: query.trim(),
    }).toString();
    const html = await postForm(url, body, ENEYIDA_BASE);
    return parseCards(html, ENEYIDA_BASE, "Фільм");
  },

  async searchAutocomplete(query: string): Promise<SearchItem[]> {
    const cards = await this.searchMedia(query);
    return cards.slice(0, 8).map((c) => ({
      title: c.title,
      orig_title: null,
      year: YEAR_RE.exec(c.misc_info)?.[0] ?? null,
      entity_type: c.entity_type,
      rating: c.rating,
      url: c.url,
    }));
  },

  async getDetailsWithStreams(itemUrl: string): Promise<ProviderDetailsResult> {
    const base = ENEYIDA_BASE;
    const html = await fetchHtml(itemUrl, base);
    const parsed = parseDetailHtml(html, itemUrl, base);

    let translators: MediaDetails["translators"] = [];
    let seasons: MediaDetails["seasons"] = [];
    let episodes: MediaDetails["episodes"] = [];
    let initial_streams: MediaDetails["initial_streams"] = null;
    let streams: ProviderDetailsResult["streams"] = {};

    if (parsed.player_url) {
      try {
        const playerHtml = await fetchHtml(parsed.player_url, itemUrl);
        const player = parsePlayerJsHtml(playerHtml, "eneyida", "Українська");
        if (player) {
          translators = player.translators;
          seasons = player.seasons;
          episodes = player.episodes;
          initial_streams = player.default_stream;
          streams = player.streams_map;
        }
      } catch {
        // Player embed unavailable — keep detail metadata with empty streams.
      }
    }

    const idMatch = ID_RE.exec(itemUrl);
    const mediaId = idMatch ? `en-${idMatch[1]}` : itemUrl;

    const details: MediaDetails = {
      id: mediaId,
      url: itemUrl,
      title: parsed.title,
      orig_title: parsed.orig_title,
      poster: parsed.poster,
      high_res_poster: parsed.high_res_poster,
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

    return { details, streams, lazy: {} };
  },
};
