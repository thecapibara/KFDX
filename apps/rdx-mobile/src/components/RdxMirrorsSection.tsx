import React, { useState } from "react";
import { Check, Crown, Globe, Loader2, Plus, Trash2, Zap } from "lucide-react";
import type { MirrorStatus } from "@kfdx/tv-core";
import { mobileApi } from "../services/api";

interface RdxMirrorsSectionProps {
  activeMirror: string;
  onMirrorChanged: (url: string) => void;
  hidePremium: boolean;
  onHidePremiumChange: (hide: boolean) => void;
}

export const RdxMirrorsSection: React.FC<RdxMirrorsSectionProps> = ({
  activeMirror,
  onMirrorChanged,
  hidePremium,
  onHidePremiumChange,
}) => {
  const [customUrl, setCustomUrl] = useState("");
  const [customList, setCustomList] = useState<string[]>(mobileApi.getCustomMirrors);
  const [statuses, setStatuses] = useState<Record<string, MirrorStatus>>({});
  const [rotating, setRotating] = useState(false);

  const allMirrors = mobileApi.getAllMirrors();

  const runSmartRotation = async () => {
    setRotating(true);
    try {
      const res = await mobileApi.smartSelectMirror();
      const map: Record<string, MirrorStatus> = {};
      for (const s of res.statuses) map[s.mirror_url] = s;
      setStatuses(map);
      if (res.selected_mirror) {
        onMirrorChanged(res.selected_mirror);
      }
    } finally {
      setRotating(false);
    }
  };

  const handleAddCustom = () => {
    const clean = customUrl.trim();
    if (!clean) return;
    const url = clean.startsWith("http") ? clean : `https://${clean}`;
    const next = mobileApi.addCustomMirror(url);
    setCustomList(next);
    setCustomUrl("");
  };

  return (
    <div className="space-y-3">
      {/* Hide Premium toggle */}
      <button
        type="button"
        onClick={() => {
          const next = !hidePremium;
          mobileApi.setHidePremium(next);
          onHidePremiumChange(next);
        }}
        className="w-full p-4 rounded-2xl bg-white/[0.04] border border-white/10 flex items-center justify-between gap-3 text-left cursor-pointer"
      >
        <div className="flex items-center gap-2.5">
          <Crown className="w-4 h-4 text-amber-400 shrink-0" />
          <div>
            <div className="text-sm font-bold text-white">Приховувати Premium</div>
            <div className="text-[11px] text-zinc-400">
              Сховати платні озвучки HDRezka у списку
            </div>
          </div>
        </div>
        <span
          className={`w-10 h-6 rounded-full p-0.5 flex items-center shrink-0 ${
            hidePremium ? "bg-rose-500 justify-end" : "bg-zinc-700 justify-start"
          }`}
        >
          <span className="w-5 h-5 rounded-full bg-white" />
        </span>
      </button>

      {/* Mirrors & Smart Rotation */}
      <div className="p-4 rounded-2xl bg-white/[0.04] border border-white/10 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-bold text-white">
            <Globe className="w-4 h-4 text-rose-400" />
            Дзеркала HDRezka
          </div>
          <button
            type="button"
            disabled={rotating}
            onClick={runSmartRotation}
            className="px-3 py-1.5 rounded-xl bg-rose-600 text-[11px] font-bold text-white flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
          >
            {rotating ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Zap className="w-3.5 h-3.5" />
            )}
            Автовибір
          </button>
        </div>

        <div className="flex gap-2">
          <input
            type="text"
            value={customUrl}
            onChange={(e) => setCustomUrl((e.target as HTMLInputElement).value)}
            placeholder="https://my-mirror.org"
            className="flex-1 h-9 px-3 rounded-xl bg-black/40 border border-white/10 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-rose-500"
          />
          <button
            type="button"
            onClick={handleAddCustom}
            aria-label="Додати дзеркало"
            className="w-9 h-9 rounded-xl bg-white/10 flex items-center justify-center text-white cursor-pointer"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-1.5 max-h-56 overflow-y-auto no-scrollbar">
          {allMirrors.map((mirror) => {
            const active = mirror === activeMirror;
            const st = statuses[mirror];
            const isCustom = customList.includes(mirror);
            return (
              <div
                key={mirror}
                className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-xs ${
                  active
                    ? "bg-rose-600/20 border-rose-500 text-white"
                    : "bg-black/35 border-white/10 text-zinc-300"
                }`}
              >
                <button
                  type="button"
                  onClick={() => onMirrorChanged(mobileApi.setActiveMirror(mirror))}
                  className="flex-1 flex items-center gap-2 text-left min-w-0 cursor-pointer"
                >
                  {active && <Check className="w-3.5 h-3.5 text-rose-400 shrink-0" />}
                  <span className="truncate font-semibold">
                    {mirror.replace(/^https?:\/\//, "")}
                  </span>
                </button>
                {st && (
                  <span
                    className={`font-mono text-[10px] font-bold whitespace-nowrap ${
                      st.online ? "text-emerald-400" : "text-rose-400"
                    }`}
                  >
                    {st.online ? `${st.latency_ms}ms` : st.status_message || "OFF"}
                  </span>
                )}
                {isCustom && (
                  <button
                    type="button"
                    onClick={() => setCustomList(mobileApi.removeCustomMirror(mirror))}
                    className="p-1 text-zinc-500 active:text-rose-400 cursor-pointer"
                    aria-label="Видалити дзеркало"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
