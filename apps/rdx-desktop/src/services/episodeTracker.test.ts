import { beforeEach, describe, expect, it } from "vitest";
import {
  __resetEpisodeTrackerForTests,
  acknowledgeNewEpisode,
  evaluateSeriesSnapshot,
  getNewEpisodesMap,
  isTrackableSeriesType,
  summarizeEpisodes,
} from "./episodeTracker";

describe("isTrackableSeriesType", () => {
  it("recognizes series, anime, and items with season/episode numbers", () => {
    expect(isTrackableSeriesType("series")).toBe(true);
    expect(isTrackableSeriesType("Серіал")).toBe(true);
    expect(isTrackableSeriesType("animation")).toBe(true);
    expect(isTrackableSeriesType("Аніме")).toBe(true);
    expect(isTrackableSeriesType("film", 1, 2)).toBe(true);
    expect(isTrackableSeriesType("film")).toBe(false);
    expect(isTrackableSeriesType("Фільм")).toBe(false);
  });
});

describe("summarizeEpisodes", () => {
  it("returns null for empty list", () => {
    expect(summarizeEpisodes([])).toBeNull();
  });

  it("picks highest season and episode and formats label", () => {
    const summary = summarizeEpisodes([
      { season_id: "1", episode_id: "1" },
      { season_id: "1", episode_id: "10" },
      { season_id: "2", episode_id: "3" },
      { season_id: "2", episode_id: "2" },
    ]);
    expect(summary).toEqual({
      totalEpisodes: 4,
      latestSeason: 2,
      latestEpisode: 3,
      latestLabel: "S02E03",
    });
  });
});

describe("evaluateSeriesSnapshot", () => {
  const candidate = {
    mediaId: "m1",
    mediaUrl: "https://example.com/m1",
    title: "Test Show",
    posterUrl: "https://example.com/p.jpg",
    mediaType: "series",
  };

  it("stores baseline without flagging new episode on first check", () => {
    const { snapshot, isNewDiscovery } = evaluateSeriesSnapshot(
      undefined,
      candidate,
      { totalEpisodes: 8, latestSeason: 1, latestEpisode: 8, latestLabel: "S01E08" },
      1000
    );
    expect(isNewDiscovery).toBe(false);
    expect(snapshot.hasNew).toBe(false);
    expect(snapshot.latestLabel).toBe("S01E08");
  });

  it("detects new episode in same season", () => {
    const base = evaluateSeriesSnapshot(
      undefined,
      candidate,
      { totalEpisodes: 8, latestSeason: 1, latestEpisode: 8, latestLabel: "S01E08" },
      1000
    ).snapshot;

    const { snapshot, isNewDiscovery } = evaluateSeriesSnapshot(
      base,
      candidate,
      { totalEpisodes: 9, latestSeason: 1, latestEpisode: 9, latestLabel: "S01E09" },
      2000
    );
    expect(isNewDiscovery).toBe(true);
    expect(snapshot.hasNew).toBe(true);
    expect(snapshot.newCount).toBe(1);
    expect(snapshot.newLabel).toBe("S01E09");
  });

  it("detects new season even with same total episodes", () => {
    const base = evaluateSeriesSnapshot(
      undefined,
      candidate,
      { totalEpisodes: 10, latestSeason: 1, latestEpisode: 10, latestLabel: "S01E10" },
      1000
    ).snapshot;

    const { snapshot, isNewDiscovery } = evaluateSeriesSnapshot(
      base,
      candidate,
      { totalEpisodes: 10, latestSeason: 2, latestEpisode: 1, latestLabel: "S02E01" },
      2000
    );
    expect(isNewDiscovery).toBe(true);
    expect(snapshot.hasNew).toBe(true);
    expect(snapshot.newLabel).toBe("S02E01");
  });

  it("preserves prior hasNew when checked again with no new episodes", () => {
    const base = evaluateSeriesSnapshot(
      undefined,
      candidate,
      { totalEpisodes: 8, latestSeason: 1, latestEpisode: 8, latestLabel: "S01E08" },
      1000
    ).snapshot;

    const discovered = evaluateSeriesSnapshot(
      base,
      candidate,
      { totalEpisodes: 9, latestSeason: 1, latestEpisode: 9, latestLabel: "S01E09" },
      2000
    ).snapshot;

    const rechecked = evaluateSeriesSnapshot(
      discovered,
      candidate,
      { totalEpisodes: 9, latestSeason: 1, latestEpisode: 9, latestLabel: "S01E09" },
      3000
    );
    expect(rechecked.isNewDiscovery).toBe(false);
    expect(rechecked.snapshot.hasNew).toBe(true);
    expect(rechecked.snapshot.checkedAt).toBe(3000);
  });
});

describe("acknowledgeNewEpisode", () => {
  beforeEach(() => {
    __resetEpisodeTrackerForTests();
  });

  it("is safe when called on unknown media id", () => {
    acknowledgeNewEpisode("nonexistent");
    expect(getNewEpisodesMap()).toEqual({});
  });
});
