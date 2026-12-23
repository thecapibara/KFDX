/**
 * Cross-provider deduplication — TypeScript port of
 * `UDX/src-tauri/src/parser/dedup.rs`.
 */
import type { MediaCard, SearchItem, Translator } from "./types";

const YEAR_RE = /\b(19\d{2}|20\d{2})\b/;
const PURE_YEAR_RE = /^(19|20)\d{2}$/;
const SERIES_SLUG_RE = /-s(?:19|20)\d{2}\.html$/;
const SEASON_SUFFIX_RE = /\s*\(?\s*\d+\s*сезон[^)]*\)?/gi;
const ALNUM_RE = /[a-zA-Z0-9\u00C0-\u024F\u0400-\u04FF]/;

const LATIN_FOLD: Record<string, string> = {
  à: "a", á: "a", â: "a", ã: "a", ä: "a", å: "a", ā: "a", ă: "a", ą: "a",
  è: "e", é: "e", ê: "e", ë: "e", ē: "e", ĕ: "e", ė: "e", ę: "e", ě: "e",
  ì: "i", í: "i", î: "i", ï: "i", ĩ: "i", ī: "i", ĭ: "i", į: "i",
  ò: "o", ó: "o", ô: "o", õ: "o", ö: "o", ø: "o", ō: "o", ŏ: "o", ő: "o",
  ù: "u", ú: "u", û: "u", ü: "u", ũ: "u", ū: "u", ŭ: "u", ů: "u", ű: "u", ų: "u",
  ç: "c", ć: "c", ĉ: "c", ċ: "c", č: "c",
  ñ: "n", ń: "n", ņ: "n", ň: "n",
  ý: "y", ÿ: "y", ŷ: "y",
  ł: "l", ĺ: "l", ļ: "l", ľ: "l",
  ś: "s", ŝ: "s", ş: "s", š: "s",
  ź: "z", ż: "z", ž: "z",
  ř: "r", ŕ: "r", ŗ: "r",
  ď: "d", đ: "d",
  ť: "t", ţ: "t",
};

function foldChar(ch: string): string {
  if (ch === "ґ") return "г";
  if (ch === "ё") return "е";
  return LATIN_FOLD[ch] ?? ch;
}

const APOSTROPHES = new Set(["'", "’", "ʼ", "`"]);

export function normalizeKeyPart(raw: string): string {
  const withoutSeason = (raw || "").trim().replace(SEASON_SUFFIX_RE, "");
  let out = "";
  let prevSpace = true;
  for (const ch of withoutSeason) {
    if (ALNUM_RE.test(ch)) {
      for (const lc of ch.toLowerCase()) out += foldChar(lc);
      prevSpace = false;
    } else if (!prevSpace && !APOSTROPHES.has(ch)) {
      out += " ";
      prevSpace = true;
    }
  }
  return out.trim();
}

function pushUniqueKeysFromText(text: string, keys: string[]) {
  for (const part of (text || "").split("/")) {
    const trimmed = part.trim();
    if (!trimmed || PURE_YEAR_RE.test(trimmed)) continue;
    const norm = normalizeKeyPart(trimmed);
    if (norm.length >= 2 && !PURE_YEAR_RE.test(norm) && !keys.includes(norm)) {
      keys.push(norm);
    }
  }
}

export function extractAllDedupKeys(card: MediaCard): string[] {
  const keys: string[] = [];
  pushUniqueKeysFromText(card.title, keys);
  for (const segment of card.misc_info.split("•")) {
    pushUniqueKeysFromText(segment, keys);
  }
  return keys;
}

function cardKind(card: MediaCard): "anime" | "series" | "film" {
  const et = card.entity_type.toLowerCase();
  const url = card.url.toLowerCase();
  if (et.includes("аніме") || url.includes("/anime/") || url.includes("anitube.")) return "anime";
  if (
    card.series_info != null ||
    et.includes("серіал") ||
    et.includes("сезон") ||
    url.includes("/series/") ||
    url.includes("/serials/") ||
    SERIES_SLUG_RE.test(url)
  ) {
    return "series";
  }
  return "film";
}

function extractYear(card: MediaCard): string | null {
  return YEAR_RE.exec(card.misc_info)?.[0] ?? null;
}

function providerTag(url: string): string {
  const low = url.toLowerCase();
  if (low.includes("uaserials.")) return "uaserials";
  if (low.includes("eneyida.")) return "eneyida";
  if (low.includes("uafix.")) return "uafix";
  if (low.includes("anitube.")) return "anitube";
  return "other";
}

function isStrongCrossKindKey(k: string): boolean {
  return /[a-z]/i.test(k) || k.split(/\s+/).filter(Boolean).length >= 2;
}

export function deduplicateCards(cards: MediaCard[]): MediaCard[] {
  const result: MediaCard[] = [];
  const byKey = new Map<string, number[]>();
  const byUrl = new Map<string, number>();

  for (const card of cards) {
    if (!card.url) continue;
    const knownUrl = byUrl.get(card.url);
    if (knownUrl !== undefined) {
      if (!result[knownUrl].rating && card.rating) result[knownUrl].rating = card.rating;
      continue;
    }

    const keys = extractAllDedupKeys(card);
    const kind = cardKind(card);
    const year = extractYear(card);
    const prov = providerTag(card.url);

    let bestMatch: { rank: number; idx: number } | null = null;

    for (const k of keys) {
      const candidates = byKey.get(k);
      if (!candidates) continue;
      for (const idx of candidates) {
        const existing = result[idx];
        const exYear = extractYear(existing);
        const exKind = cardKind(existing);

        if (year && exYear && year !== exYear) continue;

        const sameProv = prov !== "other" && prov === providerTag(existing.url);
        const bothYears = Boolean(year && exYear);

        let rank: number;
        if (kind === exKind) {
          rank = bothYears ? 0 : 1;
        } else if (sameProv) {
          continue;
        } else if (bothYears) {
          rank = 2;
        } else if (isStrongCrossKindKey(k)) {
          rank = 3;
        } else {
          continue;
        }

        if (!bestMatch || rank < bestMatch.rank) {
          bestMatch = { rank, idx };
          if (rank === 0) break;
        }
      }
      if (bestMatch && bestMatch.rank === 0) break;
    }

    if (bestMatch) {
      const existing = result[bestMatch.idx];
      if (existing.url !== card.url && !(existing.alt_urls || []).includes(card.url)) {
        (existing.alt_urls ||= []).push(card.url);
      }
      for (const alt of card.alt_urls || []) {
        if (existing.url !== alt && !(existing.alt_urls || []).includes(alt)) {
          (existing.alt_urls ||= []).push(alt);
        }
      }
      if (!existing.rating && card.rating) existing.rating = card.rating;
      if (!existing.series_info && card.series_info) existing.series_info = card.series_info;

      const existingWeakPoster =
        !existing.poster.trim() || existing.poster.toLowerCase().includes("uafix.");
      const incomingBetterPoster =
        Boolean(card.poster.trim()) && !card.poster.toLowerCase().includes("uafix.");
      if (existingWeakPoster && incomingBetterPoster) existing.poster = card.poster;

      if (card.misc_info.length > existing.misc_info.length) existing.misc_info = card.misc_info;

      for (const k of keys) {
        const entries = byKey.get(k) || [];
        if (!entries.includes(bestMatch.idx)) entries.push(bestMatch.idx);
        byKey.set(k, entries);
      }
      byUrl.set(card.url, bestMatch.idx);
    } else {
      const idx = result.length;
      byUrl.set(card.url, idx);
      for (const k of keys) {
        const entries = byKey.get(k) || [];
        if (!entries.includes(idx)) entries.push(idx);
        byKey.set(k, entries);
      }
      result.push(card);
    }
  }

  return result;
}

function interleave<T>(lists: T[][]): T[] {
  const out: T[] = [];
  const idx = lists.map(() => 0);
  let pushed = true;
  while (pushed) {
    pushed = false;
    for (let i = 0; i < lists.length; i++) {
      if (idx[i] < lists[i].length) {
        out.push(lists[i][idx[i]++]);
        pushed = true;
      }
    }
  }
  return out;
}

export function interleaveMulti(lists: MediaCard[][]): MediaCard[] {
  return deduplicateCards(interleave(lists));
}

export function interleaveTandem(a: MediaCard[], b: MediaCard[]): MediaCard[] {
  return interleaveMulti([a, b]);
}

export function interleaveAndDedupSearchItemsMulti(lists: SearchItem[][], limit: number): SearchItem[] {
  const mixed = interleave(lists);
  const out: SearchItem[] = [];
  const seenByKey = new Map<string, (string | null)[]>();

  for (const item of mixed) {
    if (out.length >= limit) break;
    const keys: string[] = [];
    pushUniqueKeysFromText(item.title, keys);
    if (item.orig_title) pushUniqueKeysFromText(item.orig_title, keys);

    const itemYear = item.year ? YEAR_RE.exec(item.year)?.[0] ?? null : null;

    const isDup = keys.some((k) => {
      const years = seenByKey.get(k);
      if (!years) return false;
      return years.some((existingY) => {
        if (itemYear && existingY) return itemYear === existingY;
        return true;
      });
    });
    if (isDup) continue;

    for (const k of keys) {
      const years = seenByKey.get(k) || [];
      years.push(itemYear);
      seenByKey.set(k, years);
    }
    out.push(item);
  }

  return out;
}

const GENERIC_UAFLIX = (name: string): boolean => {
  const key = normalizeKeyPart(name);
  return (
    key === "українська" ||
    key === "український" ||
    key.startsWith("озвучення") ||
    key.startsWith("плеєр")
  );
};

export function disambiguateTranslatorNames(translators: Translator[]): void {
  const counts = new Map<string, number>();
  for (const tr of translators) {
    const key = normalizeKeyPart(tr.name);
    if (key) counts.set(key, (counts.get(key) || 0) + 1);
  }

  for (const tr of translators) {
    const key = normalizeKeyPart(tr.name);
    const needsTag =
      (counts.get(key) || 0) > 1 ||
      (tr.id.startsWith("uafix:") && GENERIC_UAFLIX(tr.name));
    if (!needsTag) continue;

    let tag: string | null = null;
    if (tr.id.startsWith("uas:")) tag = "UASerials";
    else if (tr.id.startsWith("eneyida:")) tag = "Eneyida";
    else if (tr.id.startsWith("uafix:")) tag = "UAFLIX";
    else if (tr.id.startsWith("anitube:")) tag = "AniTube";

    if (tag && !tr.name.includes(tag)) tr.name = `${tr.name} • ${tag}`;
  }
}

function searchRelevanceTier(card: MediaCard, qNorm: string, qWords: string[]): number {
  const keys = extractAllDedupKeys(card);
  let best = 5;
  for (const k of keys) {
    let tier: number;
    if (k === qNorm) tier = 0;
    else if (k.startsWith(qNorm)) tier = 1;
    else if (k.includes(qNorm)) tier = 2;
    else if (qWords.length >= 2 && qWords.every((w) => k.includes(w))) tier = 3;
    else if (qWords.some((w) => w.length >= 3 && k.includes(w))) tier = 4;
    else tier = 5;
    if (tier < best) {
      best = tier;
      if (best === 0) break;
    }
  }
  return best;
}

export function rankSearchResults(cards: MediaCard[], query: string): MediaCard[] {
  const qNorm = normalizeKeyPart(query);
  if (!qNorm) return cards;
  const qWords = qNorm.split(/\s+/).filter(Boolean);
  return cards
    .map((card) => ({ card, tier: searchRelevanceTier(card, qNorm, qWords) }))
    .sort((a, b) => a.tier - b.tier)
    .map((x) => x.card);
}

export function filterIrrelevantSearchResults(
  cards: MediaCard[],
  query: string
): { results: MediaCard[]; strong: number } {
  const qNorm = normalizeKeyPart(query);
  if (!qNorm) return { results: cards, strong: 0 };
  const qWords = qNorm.split(/\s+/).filter(Boolean);

  const scored = cards
    .map((card) => ({ card, tier: searchRelevanceTier(card, qNorm, qWords) }))
    .sort((a, b) => a.tier - b.tier);

  const strong = scored.filter((x) => x.tier <= 3).length;
  const kept = strong >= 3 ? scored.filter((x) => x.tier <= 3) : scored;

  return { results: kept.map((x) => x.card), strong };
}
