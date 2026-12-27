import React, { useEffect, useMemo, useRef, useState } from "react";
import { History, Loader2, Search, Trash2, X } from "lucide-react";
import type { MediaCard, SearchItem } from "@kfdx/tv-core";
import { mobileStorageKey } from "../config";
import { MobilePosterCard } from "./MobilePosterCard";

interface MobileSearchViewProps {
  query?: string;
  onQueryChange?: (q: string) => void;
  onSearch: (query: string) => Promise<MediaCard[]>;
  onAutocomplete?: (query: string) => Promise<SearchItem[]>;
  onSelectCard: (card: MediaCard) => void;
}

type SearchFilter = "all" | "films" | "series" | "anime" | "cartoons";

const FILTERS: { id: SearchFilter; label: string }[] = [
  { id: "all", label: "Усі" },
  { id: "films", label: "Фільми" },
  { id: "series", label: "Серіали" },
  { id: "anime", label: "Аніме" },
  { id: "cartoons", label: "Мультфільми" },
];

const loadHistory = (): string[] => {
  try {
    const raw = localStorage.getItem(mobileStorageKey("search_history"));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === "string" && x.trim().length >= 2)
      : [];
  } catch {
    return [];
  }
};

const saveHistory = (items: string[]): void => {
  try {
    localStorage.setItem(mobileStorageKey("search_history"), JSON.stringify(items.slice(0, 12)));
  } catch {}
};

function matchesFilter(card: MediaCard, filter: SearchFilter): boolean {
  if (filter === "all") return true;
  const et = (card.entity_type || "").toLowerCase();
  const isAnime = et.includes("anime") || et.includes("аніме");
  const isCartoon = et.includes("cartoon") || et.includes("мульт");
  const isSeries = et.includes("series") || et.includes("серіал") || Boolean(card.series_info);
  if (filter === "anime") return isAnime;
  if (filter === "cartoons") return isCartoon;
  if (filter === "series") return isSeries && !isAnime;
  return !isSeries && !isAnime && !isCartoon;
}

export const MobileSearchView: React.FC<MobileSearchViewProps> = ({
  query: controlledQuery,
  onQueryChange,
  onSearch,
  onAutocomplete,
  onSelectCard,
}) => {
  const [internalQuery, setInternalQuery] = useState("");
  const query = controlledQuery !== undefined ? controlledQuery : internalQuery;
  const setQuery = (next: string) => {
    if (onQueryChange) onQueryChange(next);
    else setInternalQuery(next);
  };

  const [results, setResults] = useState<MediaCard[]>([]);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<SearchItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [filter, setFilter] = useState<SearchFilter>("all");
  const [history, setHistory] = useState<string[]>(loadHistory);
  const inputRef = useRef<HTMLInputElement>(null);
  const reqIdRef = useRef(0);
  const skipNextDebounceRef = useRef(false);

  const runSearch = async (term: string) => {
    const q = term.trim();
    if (q.length < 2) {
      setResults([]);
      setSearchError(null);
      setSuggestions([]);
      setLoading(false);
      return;
    }
    const id = ++reqIdRef.current;
    setLoading(true);
    setSearchError(null);
    try {
      const items = await onSearch(q);
      if (id === reqIdRef.current) setResults(items);
    } catch (err) {
      if (id === reqIdRef.current) {
        setResults([]);
        setSearchError(err instanceof Error ? err.message : "Помилка пошуку");
      }
    } finally {
      if (id === reqIdRef.current) setLoading(false);
    }
  };

  useEffect(() => {
    if (skipNextDebounceRef.current) {
      skipNextDebounceRef.current = false;
      return;
    }
    const q = query.trim();
    if (q.length < 2) {
      reqIdRef.current++;
      setResults([]);
      setSearchError(null);
      setSuggestions([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    const t = window.setTimeout(() => {
      runSearch(q);
      if (onAutocomplete) {
        onAutocomplete(q)
          .then((list) => {
            if (!cancelled) setSuggestions(list.slice(0, 5));
          })
          .catch(() => {});
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query]);

  const commitHistory = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setHistory((prev) => {
      const next = [clean, ...prev.filter((h) => h.toLowerCase() !== clean.toLowerCase())].slice(0, 12);
      saveHistory(next);
      return next;
    });
  };

  const filteredResults = useMemo(
    () => results.filter((c) => matchesFilter(c, filter)),
    [results, filter]
  );

  const dismissKeyboard = () => {
    inputRef.current?.blur();
  };

  return (
    <div
      className="px-4 md:px-7 pt-3 pb-24 md:pb-10 space-y-4 safe-top"
    >
      <h1 className="text-2xl font-black tracking-tight text-white">Пошук</h1>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          dismissKeyboard();
          skipNextDebounceRef.current = true;
          commitHistory(query);
          runSearch(query);
        }}
        className="flex items-center gap-2.5 h-12 px-3.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
      >
        <Search className="w-5 h-5 text-rose-500 shrink-0" />
        <input
          ref={inputRef}
          type="search"
          enterKeyHint="search"
          value={query}
          onChange={(e) => setQuery((e.target as HTMLInputElement).value)}
          placeholder="Фільм, серіал або аніме..."
          className="flex-1 bg-transparent text-sm text-white placeholder-zinc-500 focus:outline-none min-w-0"
        />
        {loading && <Loader2 className="w-4 h-4 text-rose-500 animate-spin shrink-0" />}
        {query && (
          <button
            type="button"
            aria-label="Очистити пошук"
            onClick={() => {
              setQuery("");
              setFilter("all");
              inputRef.current?.focus();
            }}
            className="p-1 text-zinc-400 active:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </form>

      {/* Autocomplete quick chips */}
      {suggestions.length > 0 && query.trim().length >= 2 && (
        <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
          {suggestions.map((s) => (
            <button
              key={s.url || s.title}
              type="button"
              onClick={() => {
                dismissKeyboard();
                setQuery(s.title);
                commitHistory(s.title);
                runSearch(s.title);
              }}
              className="px-3 py-1.5 rounded-full bg-white/[0.06] border border-white/10 text-xs text-zinc-200 whitespace-nowrap cursor-pointer"
            >
              {s.title}
            </button>
          ))}
        </div>
      )}

      {results.length > 0 && (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-zinc-400">
              Результати ({filteredResults.length})
            </span>
          </div>
          <div className="flex gap-1.5 overflow-x-auto no-scrollbar">
            {FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                onClick={() => setFilter(f.id)}
                className={`px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap border cursor-pointer ${
                  filter === f.id
                    ? "bg-white text-zinc-950 border-white"
                    : "bg-[var(--bg-card)] border-[var(--border-subtle)] text-zinc-300"
                }`}
              >
                {f.label}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
            {filteredResults.map((card) => (
              <MobilePosterCard
                key={card.id || card.url}
                card={card}
                onSelect={(c) => {
                  commitHistory(query);
                  onSelectCard(c);
                }}
              />
            ))}
          </div>
        </div>
      )}

      {searchError && query.trim().length >= 2 && !loading && (
        <div className="p-5 rounded-2xl bg-rose-950/30 border border-rose-500/30 text-center space-y-2.5">
          <div className="text-sm text-rose-200">{searchError}</div>
          <button
            type="button"
            onClick={() => runSearch(query)}
            className="px-4 py-2 rounded-xl bg-rose-600 text-xs font-bold text-white cursor-pointer"
          >
            Повторити
          </button>
        </div>
      )}

      {!searchError && results.length === 0 && query.trim().length >= 2 && !loading && (
        <div className="py-16 text-center text-sm text-zinc-400">
          За запитом «{query}» нічого не знайдено.
        </div>
      )}

      {query.trim().length < 2 && history.length > 0 && (
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
              <History className="w-3.5 h-3.5 text-rose-500" />
              Історія пошуку
            </span>
            <button
              type="button"
              aria-label="Очистити всю історію"
              onClick={() => {
                setHistory([]);
                saveHistory([]);
              }}
              className="flex items-center gap-1 text-xs text-zinc-400 active:text-rose-400 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Очистити
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {history.map((term) => (
              <div
                key={term}
                className="flex items-center gap-1 pl-3.5 pr-1.5 py-2 rounded-full bg-[var(--bg-card)] border border-[var(--border-subtle)]"
              >
                <button
                  type="button"
                  onClick={() => {
                    dismissKeyboard();
                    setQuery(term);
                    commitHistory(term);
                    runSearch(term);
                  }}
                  className="text-sm font-medium text-zinc-100 cursor-pointer"
                >
                  {term}
                </button>
                <button
                  type="button"
                  aria-label={`Видалити ${term}`}
                  onClick={() => {
                    setHistory((prev) => {
                      const next = prev.filter((h) => h !== term);
                      saveHistory(next);
                      return next;
                    });
                  }}
                  className="p-1 text-zinc-500 active:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {query.trim().length < 2 && history.length === 0 && (
        <div className="py-16 text-center text-sm text-zinc-500">
          Введіть назву фільму або серіалу для пошуку
        </div>
      )}
    </div>
  );
};
