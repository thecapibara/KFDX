import { describe, expect, it } from "vitest";
import { decodeTortugaString } from "./crypto";
import { deduplicateCards, disambiguateTranslatorNames, normalizeKeyPart } from "./dedup";
import { cleanSuggestion, collapseConsecutiveDups, isPlausibleCorrection } from "./fuzzy";
import { parsePlayerJsHtml } from "./playerjs";
import { formatCompactSeriesBadge, ukrainizeInfoValue, ukrainizeSeriesInfo } from "./ukrainize";
import type { MediaCard, Translator } from "./types";

describe("tv-core dedup", () => {
  it("folds Ukrainian ґ/г and diacritics in normalizeKeyPart", () => {
    expect(normalizeKeyPart("Ґаррі Поттер")).toBe(normalizeKeyPart("Гаррі Поттер"));
    expect(normalizeKeyPart("Amélie")).toBe(normalizeKeyPart("Amelie"));
  });

  it("merges matching cards across providers into alt_urls", () => {
    const a: MediaCard = {
      id: "en-1",
      title: "Дюна",
      url: "https://eneyida.tv/1-dune.html",
      poster: "https://eneyida.tv/p.jpg",
      misc_info: "2021, Фантастика",
      entity_type: "Фільм",
      series_info: null,
      rating: null,
    };
    const b: MediaCard = {
      id: "ua-2",
      title: "Дюна",
      url: "https://uaserials.com/2-dune.html",
      poster: "https://uaserials.com/p.jpg",
      misc_info: "2021, Фантастика",
      entity_type: "Фільм",
      series_info: null,
      rating: null,
    };
    const merged = deduplicateCards([a, b]);
    expect(merged).toHaveLength(1);
    expect(merged[0].alt_urls).toEqual(["https://uaserials.com/2-dune.html"]);
  });

  it("disambiguates duplicate translator names cleanly", () => {
    const list: Translator[] = [
      { id: "eneyida:0", name: "Озвучка", language: "uk", is_active: true },
      { id: "uas:0", name: "Озвучка", language: "uk", is_active: false },
    ];
    disambiguateTranslatorNames(list);
    expect(list[0].name).not.toBe(list[1].name);
  });
});

describe("tv-core fuzzy", () => {
  it("collapses consecutive duplicate letters and validates typos", () => {
    expect(collapseConsecutiveDups("Бетттмен")).toBe("Бетмен");
    expect(isPlausibleCorrection("Бетман", "Бетмен")).toBe(true);
    expect(isPlausibleCorrection("Бетман", "Матриця")).toBe(false);
    expect(cleanSuggestion("Дюна фільм дивитися онлайн")).toBe("Дюна");
  });
});

describe("tv-core ukrainize (legacy regex safe)", () => {
  it("translates dates, durations, ages, and series statuses without Unicode property escapes", () => {
    expect(ukrainizeInfoValue("Дата выхода", "15 марта 2024 года")).toBe("15 березня 2024 року");
    expect(ukrainizeInfoValue("Время", "125 мин.")).toBe("125 хв");
    expect(ukrainizeInfoValue("Возраст", "16 лет")).toBe("16 років");
    expect(ukrainizeSeriesInfo("Завершен (все серии)")).toBe("Завершено (усі серії)");
    expect(ukrainizeSeriesInfo("1 сезон3 серія")).toBe("1 сезон, 3 серія");
  });

  it("formats compact TV card series badges cleanly", () => {
    expect(formatCompactSeriesBadge("1 сезон3 серія")).toBe("S1 · E3");
    expect(formatCompactSeriesBadge("1-7 сезон, 1-180 серія")).toBe("S1-7");
    expect(formatCompactSeriesBadge("Завершен (все серии)")).toBe("Завершено");
    expect(formatCompactSeriesBadge("міні-серіал")).toBe("Міні-серіал");
  });
});

describe("tv-core playerjs", () => {
  it("parses single-film Playerjs embed config", () => {
    const html = `<script>new Playerjs({id:"player",file:"https://cdn.test/movie.m3u8"});</script>`;
    const parsed = parsePlayerJsHtml(html, "uafix", "Український дубляж");
    expect(parsed).not.toBeNull();
    expect(parsed?.seasons).toHaveLength(0);
    expect(parsed?.default_stream?.qualities[0]?.hls_url).toBe("https://cdn.test/movie.m3u8");
  });
});

describe("tv-core crypto", () => {
  it("decodes Tortuga XOR roundtrip", () => {
    const seed = 0x2a;
    const url = "https://cdn.example/video.m3u8";
    const bytes = [seed];
    for (let i = 0; i < url.length; i++) {
      const k = (seed + 7 * (i % 256) + 13) & 0xff;
      bytes.push(url.charCodeAt(i) ^ k);
    }
    const encoded = `${Buffer.from(bytes).toString("base64")}==`;
    expect(decodeTortugaString(encoded)).toBe(url);
  });
});
