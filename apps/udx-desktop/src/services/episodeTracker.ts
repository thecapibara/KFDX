import { useEffect, useState } from "react";
import {
  createEpisodeTracker,
  type TrackedSeriesSnapshot,
} from "@kfdx/desktop-core/episodeTracker";
import { api } from "./api";

export {
  isTrackableSeriesType,
  summarizeEpisodes,
  evaluateSeriesSnapshot,
  sendNewEpisodeOsNotification,
  type TrackedSeriesSnapshot,
  type NewEpisodeAlert,
  type EpisodeSummary,
} from "@kfdx/desktop-core/episodeTracker";

const tracker = createEpisodeTracker({
  storageKey: "udx_episode_tracker_v1",
  concurrency: 1,
  requestDelayMs: 300,
  getMediaDetails: (url) => api.getMediaDetails(url),
  getEpisodes: (mediaId, translatorId, refererUrl) =>
    api.getEpisodes(mediaId, translatorId, refererUrl),
});

export const {
  getTrackedSnapshots,
  getNewEpisodesMap,
  acknowledgeNewEpisode,
  __resetEpisodeTrackerForTests,
  checkTrackedSeriesForNewEpisodes,
} = tracker;

export function useNewEpisodesMap(): Record<string, TrackedSeriesSnapshot> {
  const [map, setMap] = useState<Record<string, TrackedSeriesSnapshot>>(() =>
    tracker.getNewEpisodesMap()
  );

  useEffect(() => {
    const sync = () => setMap(tracker.getNewEpisodesMap());
    const unsub = tracker.subscribe(sync);
    sync();
    return unsub;
  }, []);

  return map;
}
