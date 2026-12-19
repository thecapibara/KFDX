import React, { useEffect, useRef, useState } from "react";
import { Bookmark as BookmarkIcon, Compass, Dices, ExternalLink, Loader2, Star, X } from "lucide-react";
import type { MediaCard } from "../types";
import { api } from "../services/api";
import { CATEGORY_GENRES } from "../constants/genres";
import { cn } from "../lib/utils";
import { playButtonClickSound } from "../services/sound";
import { ukrainizeMiscInfo } from "../utils/ukrainize";
import {
  MIN_RATING_OPTIONS,
  YEAR_RANGE_OPTIONS,
  extractYear,
  filterRandomCandidates,
  parseRating,
  pickRandomCandidate,
  type YearRangeFilter,
} from "../utils/randomPicker";

interface RandomPickerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMedia: (card: MediaCard) => void;
}

type SourceTab = "bookmarks" | "catalog";
type BookmarkCategory = "all" | "planned" | "favorites" | "watching";
type CatalogCategory = "films" | "series" | "cartoons" | "animation";

const BOOKMARK_CATS: { id: BookmarkCategory; label: string }[] = [
  { id: "all", label: "Усі" },
  { id: "planned", label: "В планах" },
  { id: "favorites", label: "Улюблені" },
  { id: "watching", label: "Дивлюсь" },
];

const CATALOG_CATS: { id: CatalogCategory; label: string }[] = [
  { id: "films", label: "Фільми" },
  { id: "series", label: "Серіали" },
  { id: "cartoons", label: "Мультфільми" },
  { id: "animation", label: "Аніме" },
];

export const RandomPickerModal: React.FC<RandomPickerModalProps> = ({
  isOpen,
  onClose,
  onSelectMedia,
}) => {
  const [source, setSource] = useState<SourceTab>("bookmarks");
  const [bookmarkCategory, setBookmarkCategory] = useState<BookmarkCategory>("all");
  const [catalogCategory, setCatalogCategory] = useState<CatalogCategory>("films");
  const [genre, setGenre] = useState<string>("");
  const [yearRange, setYearRange] = useState<YearRangeFilter>("any");
  const [minRating, setMinRating] = useState<number>(0);

  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<MediaCard | null>(null);
  const [resultDescription, setResultDescription] = useState<string | null>(null);
  const [emptyMessage, setEmptyMessage] = useState<string | null>(null);

  const seenIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [isOpen, onClose]);

  useEffect(() => {
    setGenre("");
  }, [catalogCategory]);

  if (!isOpen) return null;

  const genres = CATEGORY_GENRES[catalogCategory] || [];

  const handleRoll = async () => {
    playButtonClickSound();
    setLoading(true);
    setEmptyMessage(null);
    setResultDescription(null);

    try {
      if (source === "bookmarks") {
        const bookmarks = await api.getBookmarks(
          bookmarkCategory === "all" ? undefined : bookmarkCategory
        );
        const cards: MediaCard[] = bookmarks.map((bm) => ({
          id: bm.media_id,
          url: bm.media_url,
          title: bm.title,
          poster: bm.poster_url,
          entity_type: bm.media_type,
          series_info: null,
          misc_info: bm.year_info || "",
          rating: bm.rating,
        }));

        const filtered = filterRandomCandidates(cards, { yearRange, minRating });
        const picked = pickRandomCandidate(filtered, seenIdsRef.current);

        if (!picked) {
          setResult(null);
          setEmptyMessage(
            bookmarks.length === 0
              ? "У вибраній категорії закладок поки немає жодного тайтлу."
              : "Нічого не знайдено за цими фільтрами — спробуй послабити рік або рейтинг."
          );
          return;
        }

        seenIdsRef.current.add(picked.id);
        setResult(picked);
        return;
      }

      // Catalog roll (UDX catalog cards have rating: null; verify via getMediaDetails when minRating > 0)
      const isOlderEra =
        yearRange === "2010-2019" ||
        yearRange === "2000-2009" ||
        yearRange === "classic";
      const sortFilter = minRating >= 7.0 || isOlderEra ? "popular" : "last";
      const maxPage = genre ? 10 : 12;

      const pageBatches: number[][] = [];
      const usedPages = new Set<number>();
      const addUniqueRandom = (target: number[], count: number, minP: number) => {
        let guard = 0;
        while (target.length < count && guard < 40) {
          guard++;
          const p = Math.floor(Math.random() * (maxPage - minP + 1)) + minP;
          if (!usedPages.has(p)) {
            usedPages.add(p);
            target.push(p);
          }
        }
      };

      if (minRating >= 7.5 || isOlderEra) {
        const b1 = [1, 2, 3];
        b1.forEach((p) => usedPages.add(p));
        const b2: number[] = [];
        addUniqueRandom(b2, 3, 4);
        pageBatches.push(b1, b2);
      } else {
        const b1: number[] = [];
        addUniqueRandom(b1, 2, 1);
        if (!usedPages.has(1)) {
          usedPages.add(1);
          b1.push(1);
        }
        const b2: number[] = [];
        addUniqueRandom(b2, 3, 1);
        pageBatches.push(b1, b2);
      }

      let pool: MediaCard[] = [];
      for (const batch of pageBatches) {
        const results = await Promise.all(
          batch.map((page) =>
            api
              .getCategoryCatalog(catalogCategory, genre || undefined, sortFilter, page)
              .catch(() => [] as MediaCard[])
          )
        );
        for (const pageItems of results) {
          const filtered = filterRandomCandidates(pageItems, {
            yearRange,
            minRating,
            allowMissingRating: true,
          });
          pool.push(...filtered);
        }
        if (pool.length > 0) break;
      }

      if (pool.length === 0) {
        setResult(null);
        setEmptyMessage(
          "Нічого не знайдено за цими фільтрами — спробуй послабити рік або рейтинг."
        );
        return;
      }

      if (minRating > 0) {
        const localSeen = new Set(seenIdsRef.current);
        let matchedCard: MediaCard | null = null;
        let matchedDesc: string | null = null;

        for (let batch = 0; batch < 2 && !matchedCard; batch++) {
          const batchCandidates: MediaCard[] = [];
          for (let i = 0; i < 3; i++) {
            const candidate = pickRandomCandidate(pool, localSeen);
            if (!candidate || batchCandidates.some((c) => c.id === candidate.id)) {
              break;
            }
            localSeen.add(candidate.id);
            batchCandidates.push(candidate);
          }
          if (batchCandidates.length === 0) break;

          const checked = await Promise.all(
            batchCandidates.map(async (candidate) => {
              try {
                const details = await api.getMediaDetails(candidate.url, candidate.alt_urls);
                const imdb = details.imdb_rating || candidate.rating || null;
                const numeric = parseRating(imdb);
                return {
                  card: { ...candidate, rating: imdb } as MediaCard,
                  desc: details.description || null,
                  numeric,
                };
              } catch {
                return null;
              }
            })
          );

          const match = checked.find(
            (item) => item !== null && item.numeric !== null && item.numeric >= minRating
          );
          if (match) {
            matchedCard = match.card;
            matchedDesc = match.desc;
          }
        }

        if (!matchedCard) {
          setResult(null);
          setEmptyMessage(
            `Не знайдено тайтлів із рейтингом ${minRating.toFixed(1)}+ за цими фільтрами — спробуй знизити рейтинг або розширити рік.`
          );
          return;
        }

        seenIdsRef.current.add(matchedCard.id);
        setResult(matchedCard);
        setResultDescription(matchedDesc);
        return;
      }

      const picked = pickRandomCandidate(pool, seenIdsRef.current);
      if (!picked) {
        setResult(null);
        setEmptyMessage(
          "Нічого не знайдено за цими фільтрами — спробуй послабити рік або рейтинг."
        );
        return;
      }

      seenIdsRef.current.add(picked.id);
      setResult(picked);
    } catch (err) {
      console.warn("RandomPicker error:", err);
      setResult(null);
      setEmptyMessage("Не вдалося підібрати фільм. Спробуй ще раз.");
    } finally {
      setLoading(false);
    }
  };

  const handleOpenResult = () => {
    if (!result) return;
    playButtonClickSound();
    onSelectMedia(result);
    onClose();
  };

  const resultYear = result ? extractYear(result.misc_info) : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-md p-4 animate-in fade-in duration-200"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-2xl rounded-3xl bg-zinc-950/95 border border-white/10 shadow-2xl shadow-black/80 overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-white/10">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center text-rose-400">
              <Dices className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Що подивитись?</h2>
              <p className="text-xs text-zinc-400">
                Випадковий вибір із закладок або каталогу
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            title="Закрити"
            className="p-2 rounded-xl text-zinc-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-6 space-y-5 overflow-y-auto">
          {/* Source Switcher */}
          <div className="grid grid-cols-2 gap-1.5 p-1 bg-zinc-900 rounded-2xl border border-white/5">
            <button
              onClick={() => {
                playButtonClickSound();
                setSource("bookmarks");
                setEmptyMessage(null);
              }}
              className={cn(
                "flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer",
                source === "bookmarks"
                  ? "bg-rose-600 text-white shadow-md shadow-rose-950/50"
                  : "text-zinc-400 hover:text-white hover:bg-white/5"
              )}
            >
              <BookmarkIcon className="w-3.5 h-3.5" />
              З закладок
            </button>
            <button
              onClick={() => {
                playButtonClickSound();
                setSource("catalog");
                setEmptyMessage(null);
              }}
              className={cn(
                "flex items-center justify-center gap-2 py-2 rounded-xl text-xs font-semibold transition-all cursor-pointer",
                source === "catalog"
                  ? "bg-rose-600 text-white shadow-md shadow-rose-950/50"
                  : "text-zinc-400 hover:text-white hover:bg-white/5"
              )}
            >
              <Compass className="w-3.5 h-3.5" />
              З каталогу
            </button>
          </div>

          {/* Source-specific Category Pills */}
          {source === "bookmarks" ? (
            <div className="flex flex-wrap gap-2">
              {BOOKMARK_CATS.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => {
                    playButtonClickSound();
                    setBookmarkCategory(cat.id);
                  }}
                  className={cn(
                    "px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer",
                    bookmarkCategory === cat.id
                      ? "bg-rose-500/20 border-rose-500/60 text-rose-300"
                      : "bg-zinc-900 border-white/10 text-zinc-400 hover:text-white"
                  )}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          ) : (
            <div className="flex flex-wrap gap-2">
              {CATALOG_CATS.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => {
                    playButtonClickSound();
                    setCatalogCategory(cat.id);
                  }}
                  className={cn(
                    "px-3 py-1.5 rounded-xl text-xs font-semibold border transition-all cursor-pointer",
                    catalogCategory === cat.id
                      ? "bg-rose-500/20 border-rose-500/60 text-rose-300"
                      : "bg-zinc-900 border-white/10 text-zinc-400 hover:text-white"
                  )}
                >
                  {cat.label}
                </button>
              ))}
            </div>
          )}

          {/* Filters Row */}
          <div className={cn("grid gap-3", source === "catalog" ? "sm:grid-cols-3" : "sm:grid-cols-2")}>
            {source === "catalog" && (
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-zinc-400">Жанр</span>
                <select
                  value={genre}
                  onChange={(e) => setGenre(e.target.value)}
                  className="w-full rounded-xl bg-zinc-900 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500/60"
                >
                  <option value="">Будь-який жанр</option>
                  {genres.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.label}
                    </option>
                  ))}
                </select>
              </label>
            )}

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-zinc-400">Рік виходу</span>
              <select
                value={yearRange}
                onChange={(e) => setYearRange(e.target.value as YearRangeFilter)}
                className="w-full rounded-xl bg-zinc-900 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500/60"
              >
                {YEAR_RANGE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-zinc-400">Мін. рейтинг</span>
              <select
                value={minRating}
                onChange={(e) => setMinRating(Number(e.target.value))}
                className="w-full rounded-xl bg-zinc-900 border border-white/10 px-3 py-2 text-xs text-white focus:outline-none focus:border-rose-500/60"
              >
                {MIN_RATING_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {/* Result Area */}
          <div className="rounded-2xl bg-zinc-900/70 border border-white/10 p-5 min-h-[210px] flex items-center justify-center">
            {loading ? (
              <div className="flex flex-col items-center gap-3 text-zinc-300">
                <Loader2 className="w-8 h-8 animate-spin text-rose-500" />
                <p className="text-sm font-medium">Шукаємо щось цікаве...</p>
              </div>
            ) : result ? (
              <div className="w-full flex flex-col sm:flex-row gap-5 items-center sm:items-start">
                <div className="w-32 aspect-[2/3] rounded-xl overflow-hidden bg-zinc-800 border border-white/10 shrink-0 shadow-lg">
                  {result.poster ? (
                    <img
                      src={result.poster}
                      alt={result.title}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex items-center justify-center text-xs text-zinc-500 p-2 text-center">
                      {result.title}
                    </div>
                  )}
                </div>

                <div className="flex-1 min-w-0 space-y-3 text-center sm:text-left">
                  <div className="space-y-1.5">
                    <h3 className="text-lg font-bold text-white leading-snug">
                      {result.title}
                    </h3>
                    <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
                      {result.rating && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-xs font-bold">
                          <Star className="w-3 h-3 fill-amber-400 text-amber-400" />
                          {result.rating}
                        </span>
                      )}
                      {resultYear && (
                        <span className="px-2 py-0.5 rounded-md bg-zinc-800 border border-white/10 text-zinc-200 text-xs font-medium">
                          {resultYear}
                        </span>
                      )}
                      {result.misc_info && (
                        <span className="text-xs text-zinc-400 line-clamp-1">
                          {ukrainizeMiscInfo(result.misc_info)}
                        </span>
                      )}
                    </div>
                  </div>

                  {resultDescription && (
                    <p className="text-xs text-zinc-300 line-clamp-3 leading-relaxed">
                      {resultDescription}
                    </p>
                  )}

                  <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2.5 pt-1">
                    <button
                      onClick={handleOpenResult}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-all shadow-lg shadow-rose-950/50 cursor-pointer active:scale-95"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      Відкрити
                    </button>
                    <button
                      onClick={handleRoll}
                      className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-white text-xs font-semibold transition-all cursor-pointer active:scale-95"
                    >
                      <Dices className="w-3.5 h-3.5 text-rose-400" />
                      Ще раз
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center gap-3 text-center max-w-sm">
                <Dices className="w-10 h-10 text-rose-400/80" />
                <p className="text-sm text-zinc-300 font-medium">
                  {emptyMessage || "Не знаєш, що увімкнути сьогодні ввечері?"}
                </p>
                <button
                  onClick={handleRoll}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition-all shadow-lg shadow-rose-950/50 cursor-pointer active:scale-95"
                >
                  <Dices className="w-4 h-4" />
                  Підібрати випадковий
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
