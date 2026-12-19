export interface RandomCandidateCard {
  id: string;
  misc_info?: string | null;
  rating?: string | null;
}

export type YearRangeFilter =
  | "any"
  | "2024+"
  | "2020-2023"
  | "2010-2019"
  | "2000-2009"
  | "classic";

export const YEAR_RANGE_OPTIONS: { id: YearRangeFilter; label: string }[] = [
  { id: "any", label: "Будь-який рік" },
  { id: "2024+", label: "2024–2026" },
  { id: "2020-2023", label: "2020–2023" },
  { id: "2010-2019", label: "2010–2019" },
  { id: "2000-2009", label: "2000–2009" },
  { id: "classic", label: "До 2000" },
];

export const MIN_RATING_OPTIONS: { value: number; label: string }[] = [
  { value: 0, label: "Будь-який" },
  { value: 6.5, label: "6.5+" },
  { value: 7.0, label: "7.0+" },
  { value: 7.5, label: "7.5+" },
  { value: 8.0, label: "8.0+" },
];

export function extractYear(text?: string | null): number | null {
  if (!text) return null;
  const match = text.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number.parseInt(match[1], 10) : null;
}

export function parseRating(rating?: string | null): number | null {
  if (!rating) return null;
  const match = String(rating).replace(",", ".").match(/(\d+(?:\.\d+)?)/);
  if (!match) return null;
  const value = Number.parseFloat(match[1]);
  if (!Number.isFinite(value) || value < 0 || value > 10) return null;
  return value;
}

export function getYearRangeBounds(
  range: YearRangeFilter
): [number, number] | null {
  switch (range) {
    case "2024+":
      return [2024, 2026];
    case "2020-2023":
      return [2020, 2023];
    case "2010-2019":
      return [2010, 2019];
    case "2000-2009":
      return [2000, 2009];
    case "classic":
      return [1950, 1999];
    case "any":
    default:
      return null;
  }
}

export function pickRandomYearInRange(range: YearRangeFilter): number | null {
  const bounds = getYearRangeBounds(range);
  if (!bounds) return null;
  const [min, max] = bounds;
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

export function matchesYearRange(
  year: number | null,
  range: YearRangeFilter
): boolean {
  if (range === "any") return true;
  if (year === null) return false;
  switch (range) {
    case "2024+":
      return year >= 2024;
    case "2020-2023":
      return year >= 2020 && year <= 2023;
    case "2010-2019":
      return year >= 2010 && year <= 2019;
    case "2000-2009":
      return year >= 2000 && year <= 2009;
    case "classic":
      return year < 2000;
    default:
      return true;
  }
}

export function filterRandomCandidates<T extends RandomCandidateCard>(
  cards: T[],
  opts: {
    yearRange: YearRangeFilter;
    minRating: number;
    allowMissingRating?: boolean;
  }
): T[] {
  return cards.filter((card) => {
    const year = extractYear(card.misc_info);
    if (!matchesYearRange(year, opts.yearRange)) {
      return false;
    }

    if (opts.minRating > 0) {
      const rating = parseRating(card.rating);
      if (rating === null) {
        return Boolean(opts.allowMissingRating);
      }
      if (rating < opts.minRating) {
        return false;
      }
    }

    return true;
  });
}

export function pickRandomCandidate<T extends { id: string }>(
  items: T[],
  seenIds?: Set<string>
): T | null {
  if (!items || items.length === 0) return null;
  const pool =
    seenIds && seenIds.size > 0
      ? items.filter((item) => !seenIds.has(item.id))
      : items;
  const target = pool.length > 0 ? pool : items;
  const idx = Math.floor(Math.random() * target.length);
  return target[idx] ?? null;
}
