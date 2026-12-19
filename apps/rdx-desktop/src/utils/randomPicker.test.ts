import { describe, expect, it } from "vitest";
import type { MediaCard } from "../types";
import {
  extractYear,
  filterRandomCandidates,
  getYearRangeBounds,
  matchesYearRange,
  parseRating,
  pickRandomCandidate,
  pickRandomYearInRange,
} from "./randomPicker";

const sampleCards: MediaCard[] = [
  {
    id: "1",
    url: "https://example.com/1",
    title: "New Sci-Fi",
    poster: "",
    entity_type: "films",
    series_info: null,
    misc_info: "2025, США, Фантастика",
    rating: "8.2",
  },
  {
    id: "2",
    url: "https://example.com/2",
    title: "Classic Drama",
    poster: "",
    entity_type: "films",
    series_info: null,
    misc_info: "1994, США, Драма",
    rating: "9,1",
  },
  {
    id: "3",
    url: "https://example.com/3",
    title: "Unrated Show",
    poster: "",
    entity_type: "series",
    series_info: null,
    misc_info: "2021, Канада",
    rating: null,
  },
];

describe("extractYear", () => {
  it("extracts 4-digit release year from misc text", () => {
    expect(extractYear("2025, США, Фантастика")).toBe(2025);
    expect(extractYear("1999–2003, США")).toBe(1999);
    expect(extractYear("без року")).toBeNull();
    expect(extractYear(null)).toBeNull();
  });
});

describe("parseRating", () => {
  it("parses dot and comma decimals", () => {
    expect(parseRating("8.2")).toBeCloseTo(8.2);
    expect(parseRating("7,5 / 10")).toBeCloseTo(7.5);
    expect(parseRating(null)).toBeNull();
    expect(parseRating("invalid")).toBeNull();
  });
});

describe("matchesYearRange", () => {
  it("matches exact boundaries", () => {
    expect(matchesYearRange(2024, "2024+")).toBe(true);
    expect(matchesYearRange(2023, "2024+")).toBe(false);
    expect(matchesYearRange(2023, "2020-2023")).toBe(true);
    expect(matchesYearRange(1999, "classic")).toBe(true);
    expect(matchesYearRange(null, "classic")).toBe(false);
    expect(matchesYearRange(null, "any")).toBe(true);
  });
});

describe("filterRandomCandidates", () => {
  it("filters by year range and min rating", () => {
    const res = filterRandomCandidates(sampleCards, {
      yearRange: "2024+",
      minRating: 7.5,
    });
    expect(res.map((c) => c.id)).toEqual(["1"]);
  });

  it("keeps missing ratings when allowMissingRating is true", () => {
    const res = filterRandomCandidates(sampleCards, {
      yearRange: "2020-2023",
      minRating: 7.0,
      allowMissingRating: true,
    });
    expect(res.map((c) => c.id)).toEqual(["3"]);
  });
});

describe("pickRandomCandidate", () => {
  it("avoids seen items until exhausted", () => {
    const seen = new Set<string>(["1", "2"]);
    expect(pickRandomCandidate(sampleCards, seen)?.id).toBe("3");
  });

  it("falls back to full list when all items are seen", () => {
    const seen = new Set<string>(["1", "2", "3"]);
    const picked = pickRandomCandidate(sampleCards, seen);
    expect(picked).not.toBeNull();
  });
});

describe("getYearRangeBounds & pickRandomYearInRange", () => {
  it("returns exact server-side year bounds", () => {
    expect(getYearRangeBounds("any")).toBeNull();
    expect(getYearRangeBounds("2000-2009")).toEqual([2000, 2009]);
    expect(getYearRangeBounds("2024+")).toEqual([2024, 2026]);
    expect(getYearRangeBounds("classic")).toEqual([1950, 1999]);
  });

  it("picks random year inside bounds", () => {
    expect(pickRandomYearInRange("any")).toBeNull();
    const y = pickRandomYearInRange("2000-2009");
    expect(y).not.toBeNull();
    expect(y!).toBeGreaterThanOrEqual(2000);
    expect(y!).toBeLessThanOrEqual(2009);
  });
});
