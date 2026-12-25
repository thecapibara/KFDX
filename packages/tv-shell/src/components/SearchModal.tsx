import React, { useState, useEffect, useRef } from "react";
import { Search, X, Loader2, History, Trash2 } from "lucide-react";
import type { MediaCard } from "@kfdx/tv-core";
import { getTvApi } from "../apiClient";
import { storageKey } from "../config";
import { MediaCard as MediaCardComponent } from "./MediaCard";
import { focusFirstInScope, useTvBack } from "../hooks/useTvNavigation";

const MAX_HISTORY_ITEMS = 12;

function loadSearchHistory(): string[] {
  try {
    const raw = localStorage.getItem(storageKey("tv_search_history"));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((s) => typeof s === "string" && s.trim()) : [];
  } catch {
    return [];
  }
}

function persistSearchHistory(items: string[]) {
  try {
    localStorage.setItem(storageKey("tv_search_history"), JSON.stringify(items));
  } catch {}
}

interface SearchModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSelectMedia: (card: MediaCard) => void;
}

export const SearchModal: React.FC<SearchModalProps> = ({
  isOpen,
  onClose,
  onSelectMedia,
}) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MediaCard[]>([]);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<string[]>(loadSearchHistory);
  const inputRef = useRef<HTMLInputElement>(null);

  const saveToHistory = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    setHistory((prev) => {
      const next = [clean, ...prev.filter((h) => h.toLowerCase() !== clean.toLowerCase())].slice(
        0,
        MAX_HISTORY_ITEMS
      );
      persistSearchHistory(next);
      return next;
    });
  };

  const removeHistoryItem = (term: string) => {
    setHistory((prev) => {
      const next = prev.filter((h) => h !== term);
      persistSearchHistory(next);
      return next;
    });
  };

  const clearHistory = () => {
    setHistory([]);
    persistSearchHistory([]);
  };

  useTvBack(isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setHistory(loadSearchHistory());
      const t = setTimeout(() => {
        focusFirstInScope();
      }, 50);
      return () => clearTimeout(t);
    } else {
      setQuery("");
      setResults([]);
      setLoading(false);
    }
  }, [isOpen]);

  // Live search debounced 350ms
  useEffect(() => {
    if (!query.trim() || query.trim().length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const timer = setTimeout(async () => {
      try {
        const items = await getTvApi().searchMedia(query.trim());
        setResults(items);
      } catch (err) {
        console.error("Search media error:", err);
      } finally {
        setLoading(false);
      }
    }, 350);

    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    if (!isOpen) return;
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [isOpen, onClose]);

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

  const dismissKeyboardAndFocusResults = () => {
    if (query.trim().length >= 2) {
      saveToHistory(query);
    }
    inputRef.current?.blur();
    window.setTimeout(() => {
      const firstResult = document.querySelector<HTMLElement>(
        '[data-tv-scope="modal"] [data-search-result="true"] [data-tv-focusable], [data-tv-scope="modal"] .grid [data-tv-focusable]'
      );
      if (firstResult) {
        firstResult.focus({ preventScroll: true });
        firstResult.scrollIntoView({ behavior: "smooth", block: "nearest" });
      } else {
        focusFirstInScope();
      }
    }, 60);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      onClose();
      return;
    }
    // Android TV soft keyboard GO / Search / Enter (13 / 66) & Samsung Tizen IME Done (65376) / Cancel (65385)
    if (
      e.key === "Enter" ||
      e.key === "Go" ||
      e.key === "Search" ||
      e.keyCode === 13 ||
      e.keyCode === 66 ||
      e.keyCode === 65376 ||
      e.keyCode === 65385
    ) {
      e.preventDefault();
      dismissKeyboardAndFocusResults();
    }
  };

  if (!isOpen) return null;

  return (
    <div
      onClick={onClose}
      data-modal-open="true"
      data-tv-scope="modal"
      className="fixed inset-0 z-50 bg-[var(--bg-base,#000000)]/98 flex flex-col overflow-y-auto select-none backdrop-blur-md transition-colors duration-250"
    >
      {/* Top Search Input Bar */}
      <div
        onClick={(e) => e.stopPropagation()}
        data-tv-row="search-header"
        className="sticky top-0 z-20 w-full bg-[var(--bg-base,#000000)]/90 border-b border-white/10 px-[clamp(1.5rem,5vw,5rem)] py-6 flex items-center justify-between gap-6 backdrop-blur-md transition-colors duration-250"
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            dismissKeyboardAndFocusResults();
          }}
          className="flex items-center gap-4 flex-1 min-w-0"
        >
          <Search className="w-6 h-6 text-rose-500 flex-shrink-0" />
          {/* Focus wrapper instead of <input> on open so Tizen/webOS IME does not pop up and hijack ArrowDown to history */}
          <div
            role="button"
            tabIndex={0}
            data-tv-focusable
            data-tv-autofocus
            onClick={() => inputRef.current?.focus()}
            onKeyDown={(e) => {
              if (e.target === inputRef.current) return;
              if (e.key === "Enter" || e.key === "NumpadEnter" || e.key === " ") {
                e.preventDefault();
                inputRef.current?.focus();
              } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
                e.preventDefault();
                setQuery((prev) => prev + e.key);
                inputRef.current?.focus();
              }
            }}
            className="w-full rounded-xl px-2 py-1 focus:outline-none focus:ring-4 focus:ring-rose-500 cursor-text"
          >
            <input
              ref={inputRef}
              type="search"
              enterKeyHint="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleKeyDown}
              placeholder="Введіть назву фільму або серіалу..."
              className="w-full bg-transparent text-xl sm:text-2xl font-bold text-white placeholder-zinc-500 rounded-xl focus:outline-none"
            />
          </div>
        </form>

        <div className="flex items-center gap-3 flex-shrink-0">
          {loading && <Loader2 className="w-5 h-5 text-rose-500 animate-spin" />}
          {query && !loading && (
            <button
              onClick={() => setQuery("")}
              data-tv-focusable
              className="p-2 rounded-full hover:bg-white/10 text-zinc-400 hover:text-white transition-colors cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500"
            >
              <X className="w-5 h-5" />
            </button>
          )}
          <button
            onClick={onClose}
            data-tv-focusable
            className="p-2 rounded-full bg-white/5 hover:bg-white/15 text-zinc-300 hover:text-white transition-colors cursor-pointer focus:outline-none focus:ring-4 focus:ring-rose-500"
          >
            <X className="w-6 h-6" />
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
                data-tv-focusable
                onClick={clearHistory}
                className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs text-zinc-400 hover:text-rose-400 focus:outline-none focus:ring-2 focus:ring-rose-500 transition-colors cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Очистити все</span>
              </button>
            </div>
            <div className="flex flex-wrap gap-2.5">
              {history.map((term) => (
                <div
                  key={term}
                  className="group flex items-center gap-1.5 pl-4 pr-2 py-2 rounded-full bg-white/5 hover:bg-white/10 border border-white/10 hover:border-rose-500/40 transition-colors"
                >
                  <button
                    data-tv-focusable
                    onClick={() => setQuery(term)}
                    className="text-sm font-medium text-zinc-200 group-hover:text-white focus:outline-none focus:text-rose-400 cursor-pointer"
                  >
                    {term}
                  </button>
                  <button
                    data-tv-focusable
                    onClick={(e) => {
                      e.stopPropagation();
                      removeHistoryItem(term);
                    }}
                    title="Видалити з історії"
                    className="p-0.5 rounded-full text-zinc-500 hover:text-white hover:bg-white/10 focus:outline-none focus:ring-2 focus:ring-rose-500 transition-colors cursor-pointer"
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
