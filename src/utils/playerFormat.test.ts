import { describe, expect, it } from "vitest";
import {
  formatSleepTime,
  formatTime,
  isPremiumQuality,
  parseVttCues,
  parseVttTime,
} from "./playerFormat";

describe("formatTime", () => {
  it("returns 0:00 for empty, negative and non-finite input", () => {
    expect(formatTime(0)).toBe("0:00");
    expect(formatTime(-5)).toBe("0:00");
    expect(formatTime(Number.NaN)).toBe("0:00");
    expect(formatTime(Number.POSITIVE_INFINITY)).toBe("0:00");
  });

  it("formats minutes and hours", () => {
    expect(formatTime(65)).toBe("1:05");
    expect(formatTime(3661)).toBe("1:01:01");
  });
});

describe("parseVttTime", () => {
  it("parses hours, minutes and fractional seconds", () => {
    expect(parseVttTime("00:01:02.500")).toBeCloseTo(62.5);
    expect(parseVttTime("01:02.000")).toBeCloseTo(62);
  });

  it("returns 0 for malformed values", () => {
    expect(parseVttTime("")).toBe(0);
    expect(parseVttTime("nope")).toBe(0);
  });
});

describe("parseVttCues", () => {
  it("resolves relative sprite URLs and reads #xywh geometry", () => {
    const vtt = [
      "WEBVTT",
      "",
      "00:00:00.000 --> 00:00:05.000",
      "sprite.jpg#xywh=10,20,160,90",
      "",
      "00:00:05.000 --> 00:00:10.000",
      "https://cdn.example.com/absolute.jpg#xywh=0,0,320,180",
    ].join("\n");

    const cues = parseVttCues(vtt, "https://cdn.example.com/thumbs/");

    expect(cues).toHaveLength(2);
    expect(cues[0]).toMatchObject({
      start: 0,
      end: 5,
      url: "https://cdn.example.com/thumbs/sprite.jpg",
      x: 10,
      y: 20,
      w: 160,
      h: 90,
    });
    expect(cues[1].url).toBe("https://cdn.example.com/absolute.jpg");
  });

  it("ignores notes and malformed cue blocks", () => {
    const vtt = ["WEBVTT", "", "NOTE generated", "not a cue"].join("\n");
    expect(parseVttCues(vtt, "https://cdn.example.com/")).toEqual([]);
  });
});

describe("isPremiumQuality", () => {
  it("detects ultra and 4K tiers", () => {
    expect(isPremiumQuality("1080p Ultra")).toBe(true);
    expect(isPremiumQuality("4K")).toBe(true);
    expect(isPremiumQuality("2160p")).toBe(true);
    expect(isPremiumQuality("1080p")).toBe(false);
    expect(isPremiumQuality(null)).toBe(false);
  });
});

describe("formatSleepTime", () => {
  it("formats remaining timer seconds", () => {
    expect(formatSleepTime(null)).toBe("");
    expect(formatSleepTime(0)).toBe("0:00");
    expect(formatSleepTime(125)).toBe("2:05");
  });
});
