import React, { useState, useEffect, useRef } from "react";
import { Search, X, Loader2, Delete, History, Trash2 } from "lucide-react";
import type { MediaCard } from "../types";
import { api } from "../services/api";
import { MediaCard as MediaCardComponent } from "./MediaCard";

const SEARCH_HISTORY_KEY = "udx_search_history";
const MAX_HISTORY_ITEMS = 12;

function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(SEARCH_HISTORY_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === "string" && s.trim()) : [];
  } catch {
    return [];
  }
}

function persistSearchHistory(items: string[]) {
  try {
    localStorage.setItem(SEARCH_HISTORY_KEY, JSON.stringify(items));
  } catch {}
}

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMedia: (card: MediaCard) => void;
  onPlayDirect?: (card: MediaCard) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  onClose,
  onSelectMedia,
  onPlayDirect,
}) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MediaCard[]>([]);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<string[]>(loadSearchHistory);
  const inputRef = useRef<HTMLInputElement>(null);
  const requestIdRef = useRef(0);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const saveToHistory = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    const current = loadSearchHistory();
    const next = [clean, ...current.filter((h) => h.toLowerCase() !== clean.toLowerCase())].slice(
      0,
      MAX_HISTORY_ITEMS
    );
    persistSearchHistory(next);
    setHistory(next);
  };

  const removeHistoryItem = (term: string) => {
    const current = loadSearchHistory();
    const next = current.filter((h) => h !== term);
    persistSearchHistory(next);
    setHistory(next);
  };

  const clearHistory = () => {
    persistSearchHistory([]);
    setHistory([]);
  };

  const runSearch = async (rawQuery: string) => {
    const clean = rawQuery.trim();
    if (clean.length < 2) {
      requestIdRef.current++;
      setResults([]);
      setLoading(false);
      return;
    }

    const reqId = ++requestIdRef.current;
    setLoading(true);
    try {
      const items = await api.searchMedia(clean);
      if (reqId === requestIdRef.current) {
        setResults(items);
      }
    } catch (err) {
      console.error("Search media error:", err);
    } finally {
      if (reqId === requestIdRef.current) {
        setLoading(false);
      }
    }
  };

  const handleClose = () => {
    if (results.length > 0 && query.trim().length >= 2) {
      saveToHistory(query);
    }
    onClose();
  };

  useEffect(() => {
    if (isOpen) {
      setHistory(loadSearchHistory());
      setTimeout(() => inputRef.current?.focus(), 50);
    } else {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      requestIdRef.current++;
      setQuery("");
      setResults([]);
      setLoading(false);
    }
  }, [isOpen]);

  // Live search debounced 350ms
  useEffect(() => {
    if (debounceTimerRef.current) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }

    const clean = query.trim();
    if (!clean || clean.length < 2) {
      requestIdRef.current++;
      setResults([]);
      setLoading(false);
      return;
    }

    debounceTimerRef.current = setTimeout(() => {
      debounceTimerRef.current = null;
      runSearch(clean);
    }, 350);

    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      requestIdRef.current++;
    };
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        handleClose();
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  });

  useEffect(() => {
    if (isOpen) {
      const prevBodyOverflow = document.body.style.overflow;
      const prevHtmlOverflow = document.documentElement.style.overflow;
      document.body.style.overflow = "hidden";
      document.documentElement.style.overflow = "hidden";

      return () => {
        document.body.style.overflow = prevBodyOverflow;
        document.documentElement.style.overflow = prevHtmlOverflow;
      };
    }
  }, [isOpen]);

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      handleClose();
    } else if (e.key === "Enter" && query.trim().length >= 2) {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      saveToHistory(query);
      runSearch(query);
    }
  };

  if (!isOpen) return null;

  return (
    <div
      onClick={handleClose}
      data-modal-open="true"
      className="fixed inset-0 z-50 bg-[var(--bg-base,#000000)]/98 flex flex-col overflow-y-auto select-none backdrop-blur-md transition-colors duration-250"
    >
      {/* Top Search Input Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="sticky top-0 z-20 w-full bg-[var(--bg-base,#000000)]/90 border-b border-white/10 px-[clamp(1.5rem,5vw,5rem)] py-6 flex items-center justify-between gap-6 backdrop-blur-md transition-colors duration-250"
      >
        <div className="flex items-center gap-4 flex-1 min-w-0">
          <Search className="w-6 h-6 text-rose-500 flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Введіть назву фільму або серіалу..."
            className="w-full bg-transparent text-xl sm:text-2xl font-bold text-white placeholder-zinc-500 focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-3 flex-shrink-0">
          {loading && <Loader2 className="w-5 h-5 text-rose-500 animate-spin" />}
          {query && !loading && (
            <button
              onClick={() => {
                if (results.length > 0 && query.trim().length >= 2) {
                  saveToHistory(query);
                }
                setQuery("");
                inputRef.current?.focus();
              }}
              title="Очистити поле пошуку"
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-white/5 hover:bg-white/15 border border-white/10 text-xs font-medium text-zinc-300 hover:text-white transition-colors cursor-pointer"
            >
              <Delete className="w-3.5 h-3.5" />
              <span>Очистити</span>
            </button>
          )}
          <button
            onClick={handleClose}
            title="Закрити пошук (Esc)"
            className="p-2 rounded-full bg-white/5 hover:bg-white/15 text-zinc-300 hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
      </div>

      {/* Results Container with Fluid Responsive Grid */}
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full px-[clamp(1.5rem,5vw,5rem)] py-8 flex-1"
      >
        {results.length > 0 ? (
          <div className="space-y-6">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-zinc-400 uppercase tracking-wider">
                Результати пошуку ({results.length})
              </h2>
            </div>

            {/* Poster Cards Grid with Real Posters */}
            <div className="grid grid-cols-[repeat(auto-fill,minmax(160px,1fr))] sm:grid-cols-[repeat(auto-fill,minmax(185px,1fr))] lg:grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-5">
              {results.map((card) => (
                <MediaCardComponent
                  key={card.id || card.url}
                  card={card}
                  onSelect={(c) => {
                    saveToHistory(query);
                    onSelectMedia(c);
                    onClose();
                  }}
                  onPlayDirect={
                    onPlayDirect
                      ? (c) => {
                          saveToHistory(query);
                          onPlayDirect(c);
                          onClose();
                        }
                      : undefined
                  }
                />
              ))}
            </div>
          </div>
        ) : query.trim().length >= 2 && !loading ? (
          <div className="py-24 text-center space-y-2">
            <h3 className="text-lg font-bold text-zinc-200">
              Нічого не знайдено
            </h3>
            <p className="text-xs text-zinc-400">
              За запитом «{query}» результатів не знайдено. Спробуйте іншу назву.
            </p>
          </div>
        ) : history.length > 0 ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-xs font-bold text-zinc-400 uppercase tracking-wider">
                <History className="w-3.5 h-3.5 text-rose-500" />
                <span>Історія пошуку</span>
              </h2>
              <button
                onClick={clearHistory}
                className="flex items-center gap-1.5 text-xs text-zinc-400 hover:text-rose-400 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Очистити все</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-2.5">
              {history.map((term) => (
                <div
                  key={term}
                  className="group flex items-center gap-1.5 pl-3.5 pr-2 py-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 hover:border-rose-500/40 transition-colors"
                >
                  <button
                    onClick={() => {
                      setQuery(term);
                      inputRef.current?.focus();
                    }}
                    className="text-sm font-medium text-zinc-200 group-hover:text-white cursor-pointer"
                  >
                    {term}
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      removeHistoryItem(term);
                    }}
                    title="Видалити з історії"
                    className="p-0.5 rounded-full text-zinc-500 hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="py-28 text-center text-zinc-500 text-sm">
            Почніть вводити назву для миттєвого пошуку серед тисяч фільмів та серіалів
          </div>
        )}
      </div>
    </div>
  );
};
