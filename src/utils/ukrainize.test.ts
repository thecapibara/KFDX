import { describe, expect, it } from "vitest";
import {
  ukrainizeInfoKey,
  ukrainizeInfoValue,
  ukrainizeMiscInfo,
  ukrainizeToken,
} from "./ukrainize";

describe("ukrainizeToken", () => {
  it("translates known genres and keeps unknown tokens", () => {
    expect(ukrainizeToken("ужасы")).toBe("Жахи");
    expect(ukrainizeToken("  драма ")).toBe("Драма");
    expect(ukrainizeToken("Unknown")).toBe("Unknown");
    expect(ukrainizeToken("")).toBe("");
  });
});

describe("ukrainizeInfoKey", () => {
  it("translates known keys and strips trailing colons", () => {
    expect(ukrainizeInfoKey("Жанр:")).toBe("Жанр");
    expect(ukrainizeInfoKey("Дата выхода")).toBe("Дата виходу");
    expect(ukrainizeInfoKey("Студия")).toBe("Студия");
  });
});

describe("ukrainizeInfoValue", () => {
  it("translates comma-separated genre lists", () => {
    expect(ukrainizeInfoValue("Жанр", "ужасы, триллер")).toBe("Жахи, Трилер");
  });

  it("translates month names in release dates", () => {
    expect(ukrainizeInfoValue("Дата выхода", "12 октября 2024")).toContain("жовтня");
  });
});

describe("ukrainizeMiscInfo", () => {
  it("handles empty input and translates tokens", () => {
    expect(ukrainizeMiscInfo(null)).toBe("");
    expect(ukrainizeMiscInfo("комедия, драма")).toBe("Комедія, Драма");
  });
});
