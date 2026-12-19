import React, { useState, useEffect } from "react";
import { Bookmark as BookmarkIcon, FolderHeart, RefreshCw } from "lucide-react";
import type { Bookmark, MediaCard as MediaCardType } from "../types";
import { api } from "../services/api";
import { MediaCard } from "./MediaCard";
import { cn } from "../lib/utils";
import { playButtonClickSound } from "../services/sound";
import {
  checkTrackedSeriesForNewEpisodes,
  sendNewEpisodeOsNotification,
  useNewEpisodesMap,
} from "../services/episodeTracker";

interface BookmarksViewProps {
  onSelectMedia: (card: MediaCardType) => void;
  onPlayDirect: (card: MediaCardType) => void;
  refreshKey?: string | number | boolean;
}

export const BookmarksView: React.FC<BookmarksViewProps> = ({
  onSelectMedia,
  onPlayDirect,
  refreshKey,
}) => {
  const [bookmarks, setBookmarks] = useState<Bookmark[]>([]);
  const [activeCategory, setActiveCategory] = useState<string>("all");
  const [checkingEpisodes, setCheckingEpisodes] = useState(false);
  const [checkFeedback, setCheckFeedback] = useState<string | null>(null);
  const newEpisodes = useNewEpisodesMap();

  const handleCheckNewEpisodes = async () => {
    if (checkingEpisodes) return;
    playButtonClickSound();
    setCheckingEpisodes(true);
    setCheckFeedback(null);
    try {
      const [cw, allBookmarks] = await Promise.all([
        api.getContinueWatching(20),
        api.getBookmarks(),
      ]);
      const alerts = await checkTrackedSeriesForNewEpisodes(cw, allBookmarks, {
        force: true,
      });
      if (alerts.length > 0) {
        sendNewEpisodeOsNotification(alerts);
        setCheckFeedback(`Знайдено нових серій: ${alerts.length}`);
      } else {
        setCheckFeedback("Усі серіали актуальні");
      }
    } catch {
      setCheckFeedback("Помилка перевірки");
    } finally {
      setCheckingEpisodes(false);
      setTimeout(() => setCheckFeedback(null), 4500);
    }
  };

  const loadBookmarks = async () => {
    try {
      const items = await api.getBookmarks(
        activeCategory === "all" ? undefined : activeCategory
      );
      setBookmarks(items);
    } catch (err) {
      console.error("Failed to load bookmarks:", err);
    }
  };

  useEffect(() => {
    loadBookmarks();
  }, [activeCategory, refreshKey]);

  const categories = [
    { id: "all", label: "Усі" },
    { id: "favorites", label: "Улюблені" },
    { id: "watching", label: "Дивлюсь" },
    { id: "planned", label: "В планах" },
    { id: "completed", label: "Переглянуто" },
  ];

  return (
    <div className="w-full px-[clamp(1.25rem,4vw,4rem)] py-6 space-y-6">
      {/* Title & Category Filter */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-amber-500 to-rose-600 flex items-center justify-center text-white shadow-lg shadow-amber-950/40">
            <BookmarkIcon className="w-5 h-5 fill-current" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-white tracking-tight">
              Мої закладки
            </h1>
            <p className="text-xs text-zinc-400">
              Збережені фільми та серіали для швидкого доступу
            </p>
          </div>
        </div>

        {/* Categories & Manual Episode Check */}
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleCheckNewEpisodes}
            disabled={checkingEpisodes}
            title="Перевірити всі серіали на нові серії зараз"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold bg-zinc-900 hover:bg-zinc-800 border border-white/10 text-zinc-300 hover:text-white transition-all cursor-pointer disabled:opacity-60 disabled:cursor-wait"
          >
            <RefreshCw className={cn("w-3.5 h-3.5", checkingEpisodes && "animate-spin")} />
            <span>
              {checkingEpisodes ? "Перевірка..." : checkFeedback || "Нові серії"}
            </span>
          </button>

          <div className="flex gap-1.5 p-1 bg-zinc-900 rounded-2xl border border-white/5">
            {categories.map((cat) => (
              <button
                key={cat.id}
                onClick={() => {
                  playButtonClickSound();
                  setActiveCategory(cat.id);
                }}
                className={cn(
                  "px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all cursor-pointer",
                  activeCategory === cat.id
                    ? "bg-rose-600 text-white shadow-md shadow-rose-950/50"
                    : "text-zinc-400 hover:text-white hover:bg-white/5"
                )}
              >
                {cat.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Grid of Bookmarks with Fluid Dynamic Auto-Fill */}
      {bookmarks.length > 0 ? (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(185px,1fr))] lg:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-5">
          {bookmarks.map((bm) => {
            const statusLabel =
              bm.category === "watching"
                ? "Дивлюсь"
                : bm.category === "completed"
                ? "Переглянуто"
                : bm.category === "planned"
                ? "В планах"
                : null;

            const card: MediaCardType = {
              id: bm.media_id,
              url: bm.media_url,
              title: bm.title,
              poster: bm.poster_url,
              entity_type: bm.media_type,
              series_info: statusLabel,
              misc_info: bm.year_info || "",
              rating: bm.rating,
            };

            return (
              <MediaCard
                key={bm.media_id}
                card={card}
                onSelect={onSelectMedia}
                onPlayDirect={onPlayDirect}
                newEpisodeLabel={newEpisodes[bm.media_id]?.newLabel ?? null}
              />
            );
          })}
        </div>
      ) : (
        <div className="py-24 flex flex-col items-center justify-center space-y-4 text-center">
          <div className="w-16 h-16 rounded-3xl bg-zinc-900 border border-white/10 flex items-center justify-center text-zinc-500">
            <FolderHeart className="w-8 h-8" />
          </div>
          <div className="space-y-1">
            <h3 className="text-base font-bold text-zinc-200">
              {activeCategory === "all"
                ? "Список закладок порожній"
                : activeCategory === "watching"
                ? "Немає фільмів у розділі «Дивлюсь»"
                : activeCategory === "completed"
                ? "Немає переглянутих фільмів"
                : activeCategory === "favorites"
                ? "Немає улюблених фільмів"
                : "Немає запланованих фільмів"}
            </h3>
            <p className="text-xs text-zinc-400 max-w-sm">
              {activeCategory === "all"
                ? "Натисніть на значок закладки на сторінці фільму чи серіалу, щоб додати його сюди."
                : activeCategory === "planned"
                ? "Додайте фільм або серіал у закладки до початку перегляду, і він автоматично з'явиться в планах."
                : "Фільми та серіали, які ви переглядаєте, автоматично з'являються тут."}
            </p>
          </div>
        </div>
      )}
    </div>
  );
};
