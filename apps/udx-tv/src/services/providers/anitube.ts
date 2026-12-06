/**
 * AniTube provider — TypeScript port of `UDX/src-tauri/src/parser/anitube.rs`.
 * Base site: https://anitube.in.ua
 */
import type {
  EpisodeTab,
  MediaCard,
  MediaDetails,
  SearchItem,
  SeasonTab,
  StreamData,
  Translator,
} from "@kfdx/tv-core";
import { fetchHtml, getAjax, parseHtml, postForm, resolveUrl } from "@kfdx/tv-core";
import { parsePlayerJsHtml } from "@kfdx/tv-core";
import type { Provider, ProviderDetailsResult } from "@kfdx/tv-core";

export const ANITUBE_BASE = "https://anitube.in.ua";

const ID_RE = /\/(\d+)-[^/]+\.html/;
const HASH_RE = /dle_login_hash\s*=\s*['"]([^'"]+)['"]/;
const SEASON_NUM_RE = /(\d+)\s*сезон/;
const YEAR_RE = /\b(19\d{2}|20\d{2})\b/;

function collapse(raw: string | null | undefined): string {
  return (raw || "").split(/\s+/).filter(Boolean).join(" ");
}

function normalizeUrl(raw: string, baseUrl: string): string {
  return resolveUrl(raw, baseUrl);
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

export function parseCards(html: string, baseUrl: string): MediaCard[] {
  const doc = parseHtml(html);
  const out: MediaCard[] = [];
  const seen = new Set<string>();

  for (const el of Array.from(doc.querySelectorAll("article.story"))) {
    const linkEl = el.querySelector("h2 a");
    if (!linkEl) continue;
    const title = collapse(linkEl.textContent);
    if (!title) continue;
    const href = linkEl.getAttribute("href");
    if (!href) continue;
    const url = normalizeUrl(href, baseUrl);
    const idMatch = ID_RE.exec(url);
    const id = idMatch ? `at-${idMatch[1]}` : url;

    if (seen.has(id)) continue;
    seen.add(id);

    let poster = "";
    for (const img of Array.from(el.querySelectorAll(".story_post img, img"))) {
      const cand = (img.getAttribute("data-src") || img.getAttribute("src") || "").trim();
      if (cand && !cand.includes("spacer.gif") && !cand.startsWith("data:")) {
        poster = normalizeUrl(cand, baseUrl);
        break;
      }
    }

    const yearText = (el.querySelector('a[href*="/xfsearch/year/"]')?.textContent || "").trim();
    const misc_info = YEAR_RE.test(yearText) ? yearText : "";

    out.push({
      id,
      url,
      title,
      poster,
      entity_type: "Аніме",
      series_info: null,
      misc_info,
      rating: null,
      alt_urls: [],
    });
  }

  return out;
}

export function buildCatalogUrl(baseUrl: string, page?: number): string {
  const base = baseUrl.replace(/\/+$/, "");
  let url = `${base}/anime/`;
  if (page && page > 1) url += `page/${page}/`;
  return url;
}

function playerPriority(url: string): number {
  const low = url.toLowerCase();
  if (low.includes("ashdi.vip")) return 0;
  if (low.includes("hdvbua") || low.includes("tortuga") || low.includes("zetvideo")) return 1;
  return 9;
}

export interface ParsedAnitubeStudio {
  translator_id: string;
  translator_name: string;
  episodes: [number, string][];
}

export function parsePlaylistsHtml(respHtml: string): ParsedAnitubeStudio[] {
  const doc = parseHtml(respHtml);

  const labels = new Map<string, string>();
  for (const li of Array.from(doc.querySelectorAll(".playlists-lists li[data-id]"))) {
    const id = li.getAttribute("data-id");
    if (!id) continue;
    const text = collapse(li.textContent);
    if (text) labels.set(id.trim(), text);
  }

  // key: `${kindOrder}|${studioKey}` -> display name
  const studioMeta = new Map<string, { kindOrder: number; studioKey: string; name: string }>();
  // key: `${studioKey}|${epNum}` -> { prio, url }
  const epBest = new Map<string, { prio: number; url: string }>();

  Array.from(doc.querySelectorAll(".playlists-videos li[data-file]")).forEach((li, seq) => {
    const fileRaw = li.getAttribute("data-file");
    if (!fileRaw) return;
    const fileUrl = normalizeUrl(fileRaw, ANITUBE_BASE);
    const prio = playerPriority(fileUrl);
    if (prio === 9) return;

    const dataId = (li.getAttribute("data-id") || "0_1_0").trim();
    const parts = dataId.split("_");
    const categoryId = parts.length >= 2 ? `${parts[0]}_${parts[1]}` : "0_1";
    const studioKey = parts.length >= 3 ? `${parts[0]}_${parts[1]}_${parts[2]}` : categoryId;

    const catLabel = (labels.get(categoryId) || "").toLowerCase();
    const isSub = catLabel.includes("субтитр");
    const kindOrder = isSub ? 1 : 0;

    const baseStudio = labels.get(studioKey) || "Українська";
    const displayName =
      isSub && !baseStudio.toLowerCase().includes("субтитр")
        ? `${baseStudio} (Субтитри)`
        : baseStudio;

    const metaKey = `${kindOrder}|${studioKey}`;
    if (!studioMeta.has(metaKey)) studioMeta.set(metaKey, { kindOrder, studioKey, name: displayName });

    const epText = li.textContent || "";
    const epNum = parseInt(firstNum(epText) || "", 10) || seq + 1;

    const bestKey = `${studioKey}|${epNum}`;
    const existing = epBest.get(bestKey);
    if (!existing) epBest.set(bestKey, { prio, url: fileUrl });
    else if (prio < existing.prio) epBest.set(bestKey, { prio, url: fileUrl });
  });

  const sortedMeta = Array.from(studioMeta.values()).sort((a, b) =>
    a.kindOrder === b.kindOrder ? (a.studioKey < b.studioKey ? -1 : a.studioKey > b.studioKey ? 1 : 0) : a.kindOrder - b.kindOrder
  );

  const studios: ParsedAnitubeStudio[] = [];
  sortedMeta.forEach((meta, idx) => {
    const eps: [number, string][] = [];
    for (const [key, value] of epBest.entries()) {
      const [sk, epStr] = key.split("|");
      if (sk !== meta.studioKey) continue;
      eps.push([parseInt(epStr, 10), value.url]);
    }
    eps.sort((a, b) => a[0] - b[0]);
    if (eps.length > 0) {
      studios.push({
        translator_id: `anitube:${idx}`,
        translator_name: meta.name,
        episodes: eps,
      });
    }
  });

  return studios;
}

async function resolveEmbedUrl(embedUrl: string, referer: string): Promise<StreamData> {
  const playerHtml = await fetchHtml(embedUrl, referer);
  const parsed = parsePlayerJsHtml(playerHtml, "anitube", "Українська");
  if (!parsed?.default_stream) throw new Error("Не вдалося отримати відеопотік з плеєра AniTube");
  return parsed.default_stream;
}

export const anitube: Provider = {
  name: "AniTube",
  baseUrl: ANITUBE_BASE,

  matches(url: string): boolean {
    return /anitube\./i.test(url);
  },

  async getCatalog(_category, _genre, _filter, page): Promise<MediaCard[]> {
    const url = buildCatalogUrl(ANITUBE_BASE, page);
    const html = await fetchHtml(url, ANITUBE_BASE);
    return parseCards(html, ANITUBE_BASE);
  },

  async searchMedia(query: string): Promise<MediaCard[]> {
    const url = `${ANITUBE_BASE}/index.php?do=search`;
    const body = new URLSearchParams({
      do: "search",
      subaction: "search",
      story: query.trim(),
    }).toString();
    const html = await postForm(url, body, ANITUBE_BASE);
    return parseCards(html, ANITUBE_BASE);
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

  resolveLazy(payload: string, refererUrl: string): Promise<StreamData> {
    if (payload.startsWith("embed|")) {
      return resolveEmbedUrl(payload.slice("embed|".length), refererUrl);
    }
    return Promise.reject(new Error("Невідомий формат потоку"));
  },

  async getDetailsWithStreams(itemUrl: string): Promise<ProviderDetailsResult> {
    const base = ANITUBE_BASE;
    const html = await fetchHtml(itemUrl, base);
    const doc = parseHtml(html);

    const titleEl = doc.querySelector("h2[id-mal], .story_c h2, h1");
    let title = "";
    if (titleEl) {
      const direct = Array.from(titleEl.childNodes)
        .filter((n) => n.nodeType === Node.TEXT_NODE)
        .map((n) => n.textContent || "")
        .join(" ");
      title = collapse(direct) || collapse(titleEl.textContent);
    }
    if (!title) title = "Без назви";

    let poster = "";
    const og = doc.querySelector('meta[property="og:image"]')?.getAttribute("content");
    if (og) poster = normalizeUrl(og, base);
    if (!poster) {
      for (const img of Array.from(doc.querySelectorAll(".story_post img, img"))) {
        const cand = img.getAttribute("data-src") || img.getAttribute("src");
        if (cand && !cand.includes("spacer.gif") && !cand.startsWith("data:")) {
          poster = normalizeUrl(cand, base);
          break;
        }
      }
    }

    let description = "";
    const descEl = doc.querySelector(".my-text");
    if (descEl) description = cleanElementText(descEl);
    if (!description) {
      description = (doc.querySelector('meta[name="description"]')?.getAttribute("content") || "").trim();
    }

    const newsId =
      doc.querySelector("#playlists-ajax")?.getAttribute("data-news_id") ||
      ID_RE.exec(itemUrl)?.[1] ||
      "";
    const loginHash = HASH_RE.exec(html)?.[1] || "";

    const info_table: [string, string][] = [];
    const yearText = (doc.querySelector('a[href*="/xfsearch/year/"]')?.textContent || "").trim();
    if (yearText) info_table.push(["Рік", yearText]);

    const related = parseCards(html, base)
      .filter((c) => c.url !== itemUrl)
      .slice(0, 12);

    const seasonNum = parseInt(SEASON_NUM_RE.exec(title)?.[1] || "", 10) || 1;
    const mediaId = ID_RE.exec(itemUrl)?.[1] ? `at-${ID_RE.exec(itemUrl)?.[1]}` : itemUrl;

    const translators: Translator[] = [];
    const seasons: SeasonTab[] = [];
    const episodes: EpisodeTab[] = [];
    const streams: ProviderDetailsResult["streams"] = {};
    const lazy: ProviderDetailsResult["lazy"] = {};
    let initialStreams: StreamData | null = null;

    if (newsId) {
      const ajaxUrl = loginHash
        ? `${base}/engine/ajax/playlists.php?news_id=${newsId}&xfield=playlist&user_hash=${encodeURIComponent(loginHash)}`
        : `${base}/engine/ajax/playlists.php?news_id=${newsId}&xfield=playlist`;

      try {
        const text = await getAjax(ajaxUrl, itemUrl);
        const json = JSON.parse(text) as { response?: string };
        const respHtml = json.response || "";
        const studios = parsePlaylistsHtml(respHtml);
        const isMultiEpisode = studios.some((s) => s.episodes.length > 1);
        if (isMultiEpisode) {
          seasons.push({ id: String(seasonNum), title: `${seasonNum} сезон` });
        }

        for (let idx = 0; idx < studios.length; idx++) {
          const studio = studios[idx];
          translators.push({
            id: studio.translator_id,
            name: studio.translator_name,
            language: "uk",
            is_active: idx === 0,
            is_premium: false,
          });

          for (let epIdx = 0; epIdx < studio.episodes.length; epIdx++) {
            const [epNum, embedUrl] = studio.episodes[epIdx];
            if (idx === 0 && isMultiEpisode) {
              episodes.push({
                season_id: String(seasonNum),
                episode_id: String(epNum),
                title: `Серія ${epNum}`,
              });
            }

            const payload = `embed|${embedUrl}`;
            lazy[`${mediaId}|${studio.translator_id}|${seasonNum}|${epNum}`] = payload;
            lazy[`${studio.translator_id}|${seasonNum}|${epNum}`] = payload;

            if (idx === 0 && epIdx === 0) {
              try {
                const stream = await resolveEmbedUrl(embedUrl, itemUrl);
                initialStreams = stream;
                streams[`${studio.translator_id}|${seasonNum}|${epNum}`] = stream;
              } catch {
                // lazy resolution will retry per episode
              }
            }
          }
        }
      } catch {
        // playlist endpoint unavailable — return metadata with no streams
      }
    }

    const details: MediaDetails = {
      id: mediaId,
      url: itemUrl,
      title,
      orig_title: null,
      poster,
      high_res_poster: null,
      imdb_rating: null,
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

    return { details, streams, lazy };
  },
};
