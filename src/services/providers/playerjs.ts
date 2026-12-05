/**
 * PlayerJS parser — TypeScript port of `UDX/src-tauri/src/parser/playerjs.rs`.
 *
 * Parses `hdvbua.pro`, `ashdi.vip` and `tortuga.wtf` embed pages that call
 * `Playerjs({ file: ..., subtitle: ... })` and produce translators, season /
 * episode tabs and a `"{translator_id}|{season}|{episode}"` stream map.
 */
import type {
  EpisodeTab,
  SeasonTab,
  StreamData,
  StreamQuality,
  SubtitleTrack,
  Translator,
} from "../../types";

export interface ParsedPlayerJs {
  translators: Translator[];
  seasons: SeasonTab[];
  episodes: EpisodeTab[];
  /** Key: `"{translator_id}|{season_id}|{episode_id}"` -> StreamData */
  streams_map: Record<string, StreamData>;
  default_stream: StreamData | null;
}

interface PlayerJsNode {
  title?: string;
  file?: string | null;
  subtitle?: string | null;
  folder?: PlayerJsNode[];
}

// `[\s\S]` is used instead of the `s` flag for old TV WebView compatibility.
const PLAYERJS_FILE_SINGLE_RE = /Playerjs\s*\(\s*\{[\s\S]*?file\s*:\s*'([^']+)'/;
const PLAYERJS_FILE_DOUBLE_RE = /Playerjs\s*\(\s*\{[\s\S]*?file\s*:\s*"([^"]+)"/;
const PLAYERJS_SUB_SINGLE_RE = /Playerjs\s*\(\s*\{[\s\S]*?subtitle\s*:\s*'([^']+)'/;
const PLAYERJS_SUB_DOUBLE_RE = /Playerjs\s*\(\s*\{[\s\S]*?subtitle\s*:\s*"([^"]+)"/;
const DIRECT_M3U8_RE = /https?:\/\/[^\s'"\\]+\.m3u8[^\s'"\\]*/;
const QUALITY_PREFIX_RE = /\[(\d+p[^\]]*)\](https?:\/\/[^,\s]+)/g;
const NUM_RE = /\d+/;

function parseStreamValue(rawFile: string, rawSub?: string | null): StreamData | null {
  const trimmed = (rawFile || "").trim();
  if (!trimmed) return null;

  const qualities: StreamQuality[] = [];
  QUALITY_PREFIX_RE.lastIndex = 0;
  let cap: RegExpExecArray | null;
  while ((cap = QUALITY_PREFIX_RE.exec(trimmed)) !== null) {
    const label = cap[1].trim();
    const url = cap[2].trim();
    const isHls = url.includes(".m3u8");
    qualities.push({
      label,
      hls_url: isHls ? url : null,
      mp4_url: isHls ? null : url,
    });
  }

  if (qualities.length === 0) {
    const cleanUrl = trimmed.split(",")[0].trim();
    if (cleanUrl.startsWith("http://") || cleanUrl.startsWith("https://")) {
      const isHls = cleanUrl.includes(".m3u8");
      qualities.push({
        label: "Auto",
        hls_url: isHls ? cleanUrl : null,
        mp4_url: isHls ? null : cleanUrl,
      });
    }
  }

  if (qualities.length === 0) return null;

  const defaultQuality =
    qualities.find((q) => q.label.includes("1080"))?.label ??
    qualities.find((q) => q.label.includes("720"))?.label ??
    qualities[0].label;

  const subtitles: SubtitleTrack[] = [];
  if (rawSub) {
    for (const part of rawSub.split(",")) {
      const p = part.trim();
      if (p.startsWith("[")) {
        const close = p.indexOf("]");
        if (close > 0) {
          const label = p.slice(1, close).trim();
          const url = p.slice(close + 1).trim();
          if (url.startsWith("http://") || url.startsWith("https://")) {
            subtitles.push({ label: label || "Українська", url });
          }
        }
      } else if (p.startsWith("http://") || p.startsWith("https://")) {
        subtitles.push({ label: "Українська", url: p });
      }
    }
  }

  return {
    qualities,
    default_quality: defaultQuality,
    subtitles,
    thumbnails: null,
  };
}

function extractNumOrFallback(s: string, fallback: number): string {
  const m = NUM_RE.exec(s);
  return m ? m[0] : String(fallback);
}

function isSeasonTitle(t: string): boolean {
  const low = t.toLowerCase();
  return low.includes("сезон") || low.includes("season");
}

export function parsePlayerJsHtml(
  html: string,
  providerPrefix: string,
  defaultTranslatorName: string
): ParsedPlayerJs | null {
  const rawFile =
    PLAYERJS_FILE_SINGLE_RE.exec(html)?.[1] ??
    PLAYERJS_FILE_DOUBLE_RE.exec(html)?.[1] ??
    DIRECT_M3U8_RE.exec(html)?.[0];
  if (!rawFile) return null;

  const unescaped = rawFile.trim().replace(/\\\//g, "/");

  if (!unescaped.startsWith("[")) {
    const rawSub = (
      PLAYERJS_SUB_SINGLE_RE.exec(html)?.[1] ?? PLAYERJS_SUB_DOUBLE_RE.exec(html)?.[1]
    )?.replace(/\\\//g, "/");
    const stream = parseStreamValue(unescaped, rawSub);
    if (!stream) return null;
    const tid = `${providerPrefix}:0`;
    return {
      translators: [
        {
          id: tid,
          name: defaultTranslatorName,
          language: "uk",
          is_active: true,
          is_premium: false,
        },
      ],
      seasons: [],
      episodes: [],
      streams_map: { [`${tid}|1|1`]: stream },
      default_stream: stream,
    };
  }

  let nodes: PlayerJsNode[];
  try {
    nodes = JSON.parse(unescaped) as PlayerJsNode[];
  } catch {
    return null;
  }
  if (!Array.isArray(nodes) || nodes.length === 0) return null;

  const translators: Translator[] = [];
  const translatorIds = new Map<string, string>();
  const seasons: SeasonTab[] = [];
  const seenSeasons = new Set<string>();
  const episodes: EpisodeTab[] = [];
  const streamsMap: Record<string, StreamData> = {};
  let defaultStream: StreamData | null = null;

  const ensureTranslator = (name: string): string => {
    const clean = name.trim() === "" ? defaultTranslatorName : name.trim();
    const existing = translatorIds.get(clean);
    if (existing) return existing;
    const idx = translators.length;
    const tid = `${providerPrefix}:${idx}`;
    translators.push({
      id: tid,
      name: clean,
      language: "uk",
      is_active: idx === 0,
      is_premium: false,
    });
    translatorIds.set(clean, tid);
    return tid;
  };

  const folderOf = (n: PlayerJsNode): PlayerJsNode[] => (Array.isArray(n.folder) ? n.folder : []);
  const isFlat = (n: PlayerJsNode) => folderOf(n).every((c) => folderOf(c).length === 0 && c.file);

  // Case 1: film with multiple voiceovers: [{ title, file }, ...]
  const isFlatFilm = nodes.every((n) => folderOf(n).length === 0 && Boolean(n.file));
  if (isFlatFilm) {
    for (const node of nodes) {
      if (node.file) {
        const stream = parseStreamValue(node.file, node.subtitle);
        if (stream) {
          const tid = ensureTranslator(node.title || "");
          if (!defaultStream) defaultStream = stream;
          streamsMap[`${tid}|1|1`] = stream;
        }
      }
    }
    return translators.length === 0
      ? null
      : { translators, seasons, episodes, streams_map: streamsMap, default_stream: defaultStream };
  }

  // Case 2: series tree
  nodes.forEach((top, topIdx) => {
    if (isSeasonTitle(top.title || "")) {
      const sId = extractNumOrFallback(top.title || "", topIdx + 1);
      if (!seenSeasons.has(sId)) {
        seenSeasons.add(sId);
        seasons.push({ id: sId, title: (top.title || "").trim() });
      }

      const childrenAreEpisodes = folderOf(top).every((c) => folderOf(c).length === 0 && c.file);
      if (childrenAreEpisodes) {
        const tid = ensureTranslator(defaultTranslatorName);
        folderOf(top).forEach((ep, epIdx) => {
          if (!ep.file) return;
          const stream = parseStreamValue(ep.file, ep.subtitle);
          if (!stream) return;
          const eId = extractNumOrFallback(ep.title || "", epIdx + 1);
          if (!defaultStream) defaultStream = stream;
          if (tid.endsWith(":0")) {
            episodes.push({ season_id: sId, episode_id: eId, title: (ep.title || "").trim() });
          }
          streamsMap[`${tid}|${sId}|${eId}`] = stream;
        });
      } else {
        for (const trNode of folderOf(top)) {
          const tid = ensureTranslator(trNode.title || "");
          folderOf(trNode).forEach((ep, epIdx) => {
            if (!ep.file) return;
            const stream = parseStreamValue(ep.file, ep.subtitle);
            if (!stream) return;
            const eId = extractNumOrFallback(ep.title || "", epIdx + 1);
            if (!defaultStream) defaultStream = stream;
            if (!episodes.some((e) => e.season_id === sId && e.episode_id === eId)) {
              episodes.push({ season_id: sId, episode_id: eId, title: (ep.title || "").trim() });
            }
            streamsMap[`${tid}|${sId}|${eId}`] = stream;
          });
        }
      }
    } else {
      // Top level is a translator
      const tid = ensureTranslator(top.title || "");
      if (isFlat(top)) {
        const sId = "1";
        if (!seenSeasons.has(sId)) {
          seenSeasons.add(sId);
          seasons.push({ id: sId, title: "1 сезон" });
        }
        folderOf(top).forEach((ep, epIdx) => {
          if (!ep.file) return;
          const stream = parseStreamValue(ep.file, ep.subtitle);
          if (!stream) return;
          const eId = extractNumOrFallback(ep.title || "", epIdx + 1);
          if (!defaultStream) defaultStream = stream;
          if (!episodes.some((e) => e.season_id === sId && e.episode_id === eId)) {
            episodes.push({ season_id: sId, episode_id: eId, title: (ep.title || "").trim() });
          }
          streamsMap[`${tid}|${sId}|${eId}`] = stream;
        });
      } else {
        folderOf(top).forEach((sNode, sIdx) => {
          const sId = extractNumOrFallback(sNode.title || "", sIdx + 1);
          if (!seenSeasons.has(sId)) {
            seenSeasons.add(sId);
            seasons.push({ id: sId, title: (sNode.title || "").trim() });
          }
          folderOf(sNode).forEach((ep, epIdx) => {
            if (!ep.file) return;
            const stream = parseStreamValue(ep.file, ep.subtitle);
            if (!stream) return;
            const eId = extractNumOrFallback(ep.title || "", epIdx + 1);
            if (!defaultStream) defaultStream = stream;
            if (!episodes.some((e) => e.season_id === sId && e.episode_id === eId)) {
              episodes.push({ season_id: sId, episode_id: eId, title: (ep.title || "").trim() });
            }
            streamsMap[`${tid}|${sId}|${eId}`] = stream;
          });
        });
      }
    }
  });

  if (translators.length === 0) return null;

  return { translators, seasons, episodes, streams_map: streamsMap, default_stream: defaultStream };
}
