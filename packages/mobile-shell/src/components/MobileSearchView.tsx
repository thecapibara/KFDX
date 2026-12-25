import React, { useEffect, useState } from "react";
import { History, Loader2, Search, Trash2, X } from "lucide-react";
import type { MediaCard } from "@kfdx/tv-core";
import { mobileStorageKey } from "../config";
import { MobilePosterCard } from "./MobilePosterCard";

interface MobileSearchViewProps {
  onSearch: (query: string) => Promise<MediaCard[]>;
  onSelectCard: (card: MediaCard) => void;
}

const loadHistory = (): string[] => {
  try {
    const raw = localStorage.getItem(mobileStorageKey("search_history"));
    return raw ? (JSON.parse(raw) as string[]) : [];
  } catch {
    return [];
  }
};

const saveHistory = (items: string[]): void => {
  try {
    localStorage.setItem(mobileStorageKey("search_history"), JSON.stringify(items.slice(0, 12)));
  } catch {}
};

export const MobileSearchView: React.FC<MobileSearchViewProps> = ({
  onSearch,
  onSelectCard,
}) => {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<MediaCard[]>([]);
  const [loading, setLoading] = useState(false);
  const [history, setHistory] = useState<string[]>(loadHistory);

  useEffect(() => {
    const q = query.trim();
    if (q.length < 2) {
      setResults([]);
      setLoading(false);
      return;
    }
    let cancelled = false;
    setLoading(true);
    const t = window.setTimeout(async () => {
      try {
        const items = await onSearch(q);
        if (!cancelled) setResults(items);
      } catch {
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [query, onSearch]);

  const commitHistory = (term: string) => {
    const clean = term.trim();
    if (clean.length < 2) return;
    const next = [clean, ...history.filter((h) => h.toLowerCase() !== clean.toLowerCase())].slice(0, 12);
    setHistory(next);
    saveHistory(next);
  };

  return (
    <div className="px-4 pt-3 pb-24 space-y-4 safe-top">
      <h1 className="text-2xl font-black tracking-tight text-white">Пошук</h1>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          commitHistory(query);
        }}
        className="flex items-center gap-2.5 h-12 px-3.5 rounded-2xl bg-[var(--bg-elevated)] border border-[var(--border-subtle)]"
      >
        <Search className="w-5 h-5 text-rose-500 shrink-0" />
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery((e.target as HTMLInputElement).value)}
          placeholder="Фільм, серіал або аніме..."
          className="flex-1 bg-transparent text-sm text-white placeholder-zinc-500 focus:outline-none min-w-0"
        />
        {loading && <Loader2 className="w-4 h-4 text-rose-500 animate-spin shrink-0" />}
        {query && !loading && (
          <button
            type="button"
            onClick={() => setQuery("")}
            className="p-1 text-zinc-400 active:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </form>

      {results.length > 0 ? (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 gap-3.5">
          {results.map((card) => (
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
      ) : query.trim().length >= 2 && !loading ? (
        <div className="py-16 text-center text-sm text-zinc-400">
          За запитом «{query}» нічого не знайдено.
        </div>
      ) : history.length > 0 ? (
        <div className="space-y-3 pt-1">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-zinc-400">
              <History className="w-3.5 h-3.5 text-rose-500" />
              Історія пошуку
            </span>
            <button
              type="button"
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
                  onClick={() => setQuery(term)}
                  className="text-sm font-medium text-zinc-100 cursor-pointer"
                >
                  {term}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = history.filter((h) => h !== term);
                    setHistory(next);
                    saveHistory(next);
                  }}
                  className="p-1 text-zinc-500 active:text-white cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      ) : (
        <div className="py-16 text-center text-sm text-zinc-500">
          Введіть назву фільму або серіалу для пошуку
        </div>
      )}
    </div>
  );
};
