/**
 * KFDX 3D LUT Engine — Built-in Rec.709 Cinema Presets & .cube File Parser
 *
 * Packs 3D LUTs (size N, default 17x17x17) into a 2D RGBA horizontal strip texture
 * (width = N * N, height = N, pixel x = b * N + r, y = g) so it works uniformly
 * in both WebGL1 and WebGL2 with only 2 texture fetches + trilinear interpolation.
 */

export interface LutPresetMeta {
  id: string;
  name: string;
  subtitle: string;
  isCustom?: boolean;
}

export interface Lut3DData {
  id: string;
  name: string;
  size: number;
  data: Uint8Array;
}

interface StoredCustomLut {
  id: string;
  name: string;
  size: number;
  rgbBase64: string;
}

export const LUT_CHANGE_EVENT = "kfdx:luts-changed";
const CUSTOM_LUTS_KEY = "kfdx_custom_luts_v1";
const MAX_CUSTOM_LUTS = 6;
const TARGET_LUT_SIZE = 17;

export const BUILTIN_LUT_PRESETS: LutPresetMeta[] = [
  { id: "kodak_2383", name: "Kodak 2383", subtitle: "Кіноплівка • теплі світла" },
  { id: "teal_orange", name: "Teal & Orange", subtitle: "Блокбастер • контраст" },
  { id: "fuji_eterna", name: "Fuji Eterna", subtitle: "М'яка плівка • делікатний" },
  { id: "warm_vintage", name: "Warm Vintage", subtitle: "Аналог 70-х • теплий" },
  { id: "anime_vivid", name: "Anime Vivid", subtitle: "Соковиті кольори • аніме" },
  { id: "neo_noir", name: "Neo Noir", subtitle: "Кіношне Ч/Б • контраст" },
  { id: "oled_cinema", name: "OLED Cinema", subtitle: "Глибокий чорний • чистий" },
];

const lutCache = new Map<string, Lut3DData>();

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function sCurve(v: number, strength: number): number {
  const s = v * v * (3 - 2 * v);
  return lerp(v, s, strength);
}

function rec709Luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function adjustSaturation(
  r: number,
  g: number,
  b: number,
  sat: number
): [number, number, number] {
  const y = rec709Luma(r, g, b);
  return [lerp(y, r, sat), lerp(y, g, sat), lerp(y, b, sat)];
}

/**
 * Generates a 17x17x17 RGBA strip for a built-in Rec.709 cinematic preset.
 */
function generateBuiltinLut(id: string): Lut3DData | null {
  const meta = BUILTIN_LUT_PRESETS.find((p) => p.id === id);
  if (!meta) return null;

  const size = TARGET_LUT_SIZE;
  const data = new Uint8Array(size * size * size * 4);

  for (let bIdx = 0; bIdx < size; bIdx++) {
    const b0 = bIdx / (size - 1);
    for (let gIdx = 0; gIdx < size; gIdx++) {
      const g0 = gIdx / (size - 1);
      for (let rIdx = 0; rIdx < size; rIdx++) {
        const r0 = rIdx / (size - 1);
        let r = r0;
        let g = g0;
        let b = b0;

        switch (id) {
          case "kodak_2383": {
            // Classic print film curve: cool cyan-blue shadows, warm golden highlights, soft roll-off
            r = sCurve(r, 0.26);
            g = sCurve(g, 0.24);
            b = sCurve(b, 0.22);
            const y = rec709Luma(r, g, b);
            const shadowW = Math.pow(1 - y, 2.1);
            const hiW = smoothstep(0.42, 0.96, y);
            r += -0.022 * shadowW + 0.042 * hiW;
            g += 0.004 * shadowW + 0.016 * hiW;
            b += 0.036 * shadowW - 0.034 * hiW;
            // Gentle highlight roll-off & slightly richer midtone density
            r = lerp(r, Math.pow(clamp01(r), 0.96), 0.22);
            b = lerp(b, Math.pow(clamp01(b), 1.03), 0.18);
            [r, g, b] = adjustSaturation(r, g, b, 1.06);
            break;
          }
          case "teal_orange": {
            // Blockbuster split-tone: teal shadows, warm skin/orange mid-highlights, crisp S-curve
            r = sCurve(r, 0.34);
            g = sCurve(g, 0.32);
            b = sCurve(b, 0.32);
            const y = rec709Luma(r, g, b);
            const shadowW = Math.pow(1 - y, 1.85);
            const midHiW = smoothstep(0.28, 0.85, y) * (1 - 0.22 * smoothstep(0.85, 1.0, y));
            r += -0.068 * shadowW + 0.068 * midHiW;
            g += 0.022 * shadowW + 0.014 * midHiW;
            b += 0.058 * shadowW - 0.072 * midHiW;
            [r, g, b] = adjustSaturation(r, g, b, 1.08);
            break;
          }
          case "fuji_eterna": {
            // Soft cinema film: lifted matte blacks, subtle green-teal shadow cast, velvety highlights
            r = lerp(r, sCurve(r, 0.12), 0.6);
            g = lerp(g, sCurve(g, 0.12), 0.6);
            b = lerp(b, sCurve(b, 0.12), 0.6);
            const y = rec709Luma(r, g, b);
            const shadowW = Math.pow(1 - y, 2.0);
            const hiW = smoothstep(0.55, 1.0, y);
            r = 0.014 + r * 0.955 - 0.014 * shadowW + 0.01 * hiW;
            g = 0.016 + g * 0.958 + 0.014 * shadowW + 0.005 * hiW;
            b = 0.015 + b * 0.952 + 0.012 * shadowW - 0.014 * hiW;
            [r, g, b] = adjustSaturation(r, g, b, 0.9);
            break;
          }
          case "warm_vintage": {
            // 70s analog warmth: faded blacks, golden amber mids/highlights
            const y = rec709Luma(r, g, b);
            const shadowW = Math.pow(1 - y, 1.8);
            r = 0.036 + r * 0.92 + 0.038 * smoothstep(0.2, 0.95, y);
            g = 0.032 + g * 0.91 + 0.014 * smoothstep(0.25, 0.95, y);
            b = 0.028 + b * 0.87 - 0.042 * smoothstep(0.2, 0.95, y) + 0.014 * shadowW;
            [r, g, b] = adjustSaturation(r, g, b, 0.93);
            break;
          }
          case "anime_vivid": {
            // Crisp colors for animation with skin-tone guard
            r = sCurve(r, 0.2);
            g = sCurve(g, 0.2);
            b = sCurve(b, 0.2);
            const maxC = Math.max(r, g, b);
            const minC = Math.min(r, g, b);
            const sat = maxC - minC;
            const skinGuard =
              r > g && g > b && r - b > 0.08 ? smoothstep(0.05, 0.35, r - g) : 0;
            const boost = lerp(1.24, 1.05, clamp01(sat * 1.3 + skinGuard * 0.65));
            [r, g, b] = adjustSaturation(r, g, b, boost);
            break;
          }
          case "neo_noir": {
            // High-contrast cinema monochrome with subtle cool silver-blue darks
            const y0 = rec709Luma(r, g, b);
            const y = sCurve(y0, 0.52);
            const cool = Math.pow(1 - y, 2.2) * 0.024;
            r = y - cool * 0.45;
            g = y;
            b = y + cool;
            break;
          }
          case "oled_cinema": {
            // Deep true blacks + clean midtone micro-contrast without color shift
            r = sCurve(r, 0.18);
            g = sCurve(g, 0.18);
            b = sCurve(b, 0.18);
            const y = rec709Luma(r, g, b);
            const toe = 1 - 0.1 * Math.pow(1 - y, 3.0);
            r *= toe;
            g *= toe;
            b *= toe;
            [r, g, b] = adjustSaturation(r, g, b, 1.03);
            break;
          }
        }

        const outIdx = (gIdx * (size * size) + bIdx * size + rIdx) * 4;
        data[outIdx] = Math.round(clamp01(r) * 255);
        data[outIdx + 1] = Math.round(clamp01(g) * 255);
        data[outIdx + 2] = Math.round(clamp01(b) * 255);
        data[outIdx + 3] = 255;
      }
    }
  }

  return { id: meta.id, name: meta.name, size, data };
}

function resampleGrid3D(
  src: Float32Array,
  srcSize: number,
  dstSize: number
): Uint8Array {
  const out = new Uint8Array(dstSize * dstSize * dstSize * 4);
  const sampleSrc = (ri: number, gi: number, bi: number, ch: number) =>
    src[(bi * srcSize * srcSize + gi * srcSize + ri) * 3 + ch];

  for (let bIdx = 0; bIdx < dstSize; bIdx++) {
    const bf = (bIdx / (dstSize - 1)) * (srcSize - 1);
    const b0 = Math.floor(bf);
    const b1 = Math.min(srcSize - 1, b0 + 1);
    const bt = bf - b0;

    for (let gIdx = 0; gIdx < dstSize; gIdx++) {
      const gf = (gIdx / (dstSize - 1)) * (srcSize - 1);
      const g0 = Math.floor(gf);
      const g1 = Math.min(srcSize - 1, g0 + 1);
      const gt = gf - g0;

      for (let rIdx = 0; rIdx < dstSize; rIdx++) {
        const rf = (rIdx / (dstSize - 1)) * (srcSize - 1);
        const r0 = Math.floor(rf);
        const r1 = Math.min(srcSize - 1, r0 + 1);
        const rt = rf - r0;

        const outIdx = (gIdx * (dstSize * dstSize) + bIdx * dstSize + rIdx) * 4;
        for (let ch = 0; ch < 3; ch++) {
          const c000 = sampleSrc(r0, g0, b0, ch);
          const c100 = sampleSrc(r1, g0, b0, ch);
          const c010 = sampleSrc(r0, g1, b0, ch);
          const c110 = sampleSrc(r1, g1, b0, ch);
          const c001 = sampleSrc(r0, g0, b1, ch);
          const c101 = sampleSrc(r1, g0, b1, ch);
          const c011 = sampleSrc(r0, g1, b1, ch);
          const c111 = sampleSrc(r1, g1, b1, ch);

          const c00 = lerp(c000, c100, rt);
          const c10 = lerp(c010, c110, rt);
          const c01 = lerp(c001, c101, rt);
          const c11 = lerp(c011, c111, rt);

          const c0 = lerp(c00, c10, gt);
          const c1 = lerp(c01, c11, gt);
          const val = lerp(c0, c1, bt);
          out[outIdx + ch] = Math.round(clamp01(val) * 255);
        }
        out[outIdx + 3] = 255;
      }
    }
  }
  return out;
}

/**
 * Parses an Adobe/Iridas .cube 3D LUT file and returns an RGBA 2D strip texture buffer.
 */
export function parseCubeLut(content: string, fallbackName = "Custom LUT"): Lut3DData {
  let title = fallbackName.replace(/\.cube$/i, "").trim() || "Custom LUT";
  let size = 0;
  let saw1D = false;
  let domainMin: [number, number, number] = [0, 0, 0];
  let domainMax: [number, number, number] = [1, 1, 1];
  const values: number[] = [];

  const lines = content.split(/\r?\n/);
  for (const rawLine of lines) {
    const hashIdx = rawLine.indexOf("#");
    const line = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!line) continue;

    if (line.startsWith("TITLE")) {
      const m = line.match(/^TITLE\s+"?([^"]+)"?/i);
      if (m?.[1]?.trim()) title = m[1].trim();
      continue;
    }
    if (line.startsWith("LUT_1D_SIZE")) {
      saw1D = true;
      continue;
    }
    if (line.startsWith("LUT_3D_SIZE")) {
      const n = parseInt(line.split(/\s+/)[1] || "", 10);
      if (!Number.isFinite(n) || n < 2 || n > 65) {
        throw new Error(`Некоректний розмір 3D LUT: ${n}`);
      }
      size = n;
      continue;
    }
    if (line.startsWith("DOMAIN_MIN")) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMin = [parts[0], parts[1], parts[2]];
      }
      continue;
    }
    if (line.startsWith("DOMAIN_MAX")) {
      const parts = line.split(/\s+/).slice(1).map(Number);
      if (parts.length === 3 && parts.every(Number.isFinite)) {
        domainMax = [parts[0], parts[1], parts[2]];
      }
      continue;
    }
    if (/^[A-Z_]+/i.test(line)) {
      continue;
    }

    const parts = line.split(/\s+/);
    if (parts.length >= 3) {
      const r = Number(parts[0]);
      const g = Number(parts[1]);
      const b = Number(parts[2]);
      if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
        const spanR = domainMax[0] - domainMin[0] || 1;
        const spanG = domainMax[1] - domainMin[1] || 1;
        const spanB = domainMax[2] - domainMin[2] || 1;
        values.push(
          clamp01((r - domainMin[0]) / spanR),
          clamp01((g - domainMin[1]) / spanG),
          clamp01((b - domainMin[2]) / spanB)
        );
      }
    }
  }

  if (size === 0) {
    if (saw1D) {
      throw new Error("Підтримуються лише 3D LUT файли (.cube з LUT_3D_SIZE)");
    }
    throw new Error("Файл .cube не містить LUT_3D_SIZE");
  }

  const expectedFloats = size * size * size * 3;
  if (values.length !== expectedFloats) {
    throw new Error(
      `Очікувалось ${size * size * size} RGB-рядків, знайдено ${Math.floor(values.length / 3)}`
    );
  }

  const srcGrid = new Float32Array(values);
  let outSize = size;
  let data: Uint8Array;

  if (size > TARGET_LUT_SIZE) {
    outSize = TARGET_LUT_SIZE;
    data = resampleGrid3D(srcGrid, size, outSize);
  } else {
    data = new Uint8Array(size * size * size * 4);
    for (let bIdx = 0; bIdx < size; bIdx++) {
      for (let gIdx = 0; gIdx < size; gIdx++) {
        for (let rIdx = 0; rIdx < size; rIdx++) {
          const srcIdx = (bIdx * size * size + gIdx * size + rIdx) * 3;
          const outIdx = (gIdx * (size * size) + bIdx * size + rIdx) * 4;
          data[outIdx] = Math.round(clamp01(srcGrid[srcIdx]) * 255);
          data[outIdx + 1] = Math.round(clamp01(srcGrid[srcIdx + 1]) * 255);
          data[outIdx + 2] = Math.round(clamp01(srcGrid[srcIdx + 2]) * 255);
          data[outIdx + 3] = 255;
        }
      }
    }
  }

  return { id: "", name: title, size: outSize, data };
}

function encodeRgbToBase64(rgba: Uint8Array): string {
  const rgbLen = (rgba.length / 4) * 3;
  const rgb = new Uint8Array(rgbLen);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i];
    rgb[j + 1] = rgba[i + 1];
    rgb[j + 2] = rgba[i + 2];
  }
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < rgb.length; i += chunk) {
    bin += String.fromCharCode(...rgb.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function decodeBase64ToRgba(rgbBase64: string): Uint8Array {
  const bin = atob(rgbBase64);
  const pixelCount = Math.floor(bin.length / 3);
  const rgba = new Uint8Array(pixelCount * 4);
  for (let i = 0, j = 0; i < pixelCount * 3; i += 3, j += 4) {
    rgba[j] = bin.charCodeAt(i);
    rgba[j + 1] = bin.charCodeAt(i + 1);
    rgba[j + 2] = bin.charCodeAt(i + 2);
    rgba[j + 3] = 255;
  }
  return rgba;
}

function readStoredCustomLuts(): StoredCustomLut[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CUSTOM_LUTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeStoredCustomLuts(items: StoredCustomLut[]) {
  if (typeof window === "undefined") return;
  localStorage.setItem(CUSTOM_LUTS_KEY, JSON.stringify(items));
  window.dispatchEvent(new Event(LUT_CHANGE_EVENT));
}

export function getCustomLuts(): LutPresetMeta[] {
  return readStoredCustomLuts().map((item) => ({
    id: item.id,
    name: item.name,
    subtitle: "Імпортований .cube",
    isCustom: true,
  }));
}

export function getAllLutPresets(): LutPresetMeta[] {
  return [...BUILTIN_LUT_PRESETS, ...getCustomLuts()];
}

export function importCustomCubeLut(fileName: string, content: string): LutPresetMeta {
  const parsed = parseCubeLut(content, fileName);
  const slug =
    parsed.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 24) || "lut";
  const id = `custom:${slug}-${Date.now().toString(36)}`;
  const entry: StoredCustomLut = {
    id,
    name: parsed.name,
    size: parsed.size,
    rgbBase64: encodeRgbToBase64(parsed.data),
  };

  const existing = readStoredCustomLuts().slice(-(MAX_CUSTOM_LUTS - 1));
  existing.push(entry);
  writeStoredCustomLuts(existing);

  lutCache.set(id, { ...parsed, id });
  return { id, name: parsed.name, subtitle: "Імпортований .cube", isCustom: true };
}

export function deleteCustomLut(id: string): void {
  lutCache.delete(id);
  const remaining = readStoredCustomLuts().filter((item) => item.id !== id);
  writeStoredCustomLuts(remaining);
}

export function getLutLabel(id: string): string | null {
  if (!id || id === "off") return null;
  const builtin = BUILTIN_LUT_PRESETS.find((p) => p.id === id);
  if (builtin) return builtin.name;
  const custom = readStoredCustomLuts().find((c) => c.id === id);
  return custom?.name ?? null;
}

export function resolveLutData(id: string): Lut3DData | null {
  if (!id || id === "off") return null;
  const cached = lutCache.get(id);
  if (cached) return cached;

  const builtin = generateBuiltinLut(id);
  if (builtin) {
    lutCache.set(id, builtin);
    return builtin;
  }

  const stored = readStoredCustomLuts().find((item) => item.id === id);
  if (!stored) return null;
  try {
    const data = decodeBase64ToRgba(stored.rgbBase64);
    if (data.length !== stored.size * stored.size * stored.size * 4) return null;
    const lut: Lut3DData = { id: stored.id, name: stored.name, size: stored.size, data };
    lutCache.set(id, lut);
    return lut;
  } catch {
    return null;
  }
}
