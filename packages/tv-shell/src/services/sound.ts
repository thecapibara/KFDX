/**
 * KFDX TV UI Audio Engine
 * Delegates to platform.audio:
 * - Android TV: native Kotlin SoundPool (zero latency)
 * - Samsung Tizen / LG webOS / Web: preloaded Web Audio MP3 buffers + Oscillator fallback
 */
import { storageKey } from "../config";
import { platform } from "../platform";

let uiSoundsOverride: boolean | null = null;
let lastHoverSoundTime = 0;

if (typeof window !== "undefined") {
  platform.audio.preload();
}

export const getUiSoundsEnabled = (): boolean => {
  if (uiSoundsOverride !== null) return uiSoundsOverride;
  try {
    return localStorage.getItem(storageKey("tv_ui_sounds")) !== "false";
  } catch {
    return true;
  }
};

export const setUiSoundsEnabled = (enabled: boolean) => {
  uiSoundsOverride = enabled;
  try {
    localStorage.setItem(storageKey("tv_ui_sounds"), enabled ? "true" : "false");
  } catch {}
};

export const suppressHoverSound = (cooldownMs: number = 400) => {
  lastHoverSoundTime = performance.now() + cooldownMs;
};

export const playHoverSound = () => {
  if (!getUiSoundsEnabled()) return;
  const now = performance.now();
  if (now < lastHoverSoundTime || now - lastHoverSoundTime < 55) return;
  lastHoverSoundTime = now;
  platform.audio.play("hover", 0.4);
};

export const playModalOpenSound = () => {
  if (!getUiSoundsEnabled()) return;
  platform.audio.play("modal_open", 0.5);
};

export const playButtonClickSound = () => {
  if (!getUiSoundsEnabled()) return;
  platform.audio.play("button_click", 0.5);
};

export const playBackSound = () => {
  if (!getUiSoundsEnabled()) return;
  platform.audio.play("back", 0.4);
};

export const playAntennaBubblesSound = () => {
  try {
    if (localStorage.getItem(storageKey("startup_sound")) === "false") return;
  } catch {}
  platform.audio.play("startup", 0.5);
};
