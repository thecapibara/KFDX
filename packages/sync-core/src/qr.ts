import qrcode from "qrcode-generator";
import { isValidSyncCode, normalizeSyncCode, SYNC_ALPHABET } from "./crypto";

export type ParsedSyncQr =
  | { kind: "join"; code: string; serverUrl?: string }
  | { kind: "pair"; pairId: string; pairSecret: string; serverUrl?: string }
  | { kind: "pin"; pairId: string };

function isHttpUrl(url: string | undefined): url is string {
  return Boolean(url && /^https?:\/\//i.test(url.trim()));
}

export function buildJoinQrUri(code: string, serverUrl?: string): string {
  const norm = normalizeSyncCode(code);
  const parts = [`c=${encodeURIComponent(norm)}`];
  if (isHttpUrl(serverUrl)) {
    parts.push(`s=${encodeURIComponent(serverUrl.trim().replace(/\/+$/, ""))}`);
  }
  return `kfdx-sync://join?${parts.join("&")}`;
}

export function buildPairQrUri(pairId: string, pairSecret: string, serverUrl?: string): string {
  const parts = [
    `id=${encodeURIComponent(pairId.trim().toUpperCase())}`,
    `k=${encodeURIComponent(pairSecret.trim())}`,
  ];
  if (isHttpUrl(serverUrl)) {
    parts.push(`s=${encodeURIComponent(serverUrl.trim().replace(/\/+$/, ""))}`);
  }
  return `kfdx-sync://pair?${parts.join("&")}`;
}

function parseQuery(qs: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!qs) return out;
  const pairs = qs.split("&");
  for (let i = 0; i < pairs.length; i++) {
    const eq = pairs[i].indexOf("=");
    if (eq <= 0) continue;
    try {
      const k = decodeURIComponent(pairs[i].slice(0, eq));
      const v = decodeURIComponent(pairs[i].slice(eq + 1));
      out[k] = v;
    } catch {
      return {};
    }
  }
  return out;
}

function isValidPairId(raw: string): boolean {
  if (raw.length !== 6) return false;
  for (let i = 0; i < 6; i++) {
    if (SYNC_ALPHABET.indexOf(raw[i]) < 0) return false;
  }
  return true;
}

export function parseSyncQr(raw: string): ParsedSyncQr | null {
  const text = (raw || "").trim();
  if (!text) return null;

  if (text.toLowerCase().startsWith("kfdx-sync://")) {
    const qIdx = text.indexOf("?");
    const path = (qIdx >= 0 ? text.slice(12, qIdx) : text.slice(12)).toLowerCase().replace(/\/+$/, "");
    const params = qIdx >= 0 ? parseQuery(text.slice(qIdx + 1)) : {};
    const serverUrl = isHttpUrl(params.s) ? params.s.trim().replace(/\/+$/, "") : undefined;

    if (path === "join" && params.c && isValidSyncCode(params.c)) {
      return { kind: "join", code: normalizeSyncCode(params.c), serverUrl };
    }
    if (path === "pair" && params.id && params.k) {
      const pairId = params.id.trim().toUpperCase();
      if (isValidPairId(pairId)) {
        return { kind: "pair", pairId, pairSecret: params.k.trim(), serverUrl };
      }
    }
    return null;
  }

  if (isValidSyncCode(text)) {
    return { kind: "join", code: normalizeSyncCode(text) };
  }

  const stripped = text.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  if (isValidPairId(stripped)) {
    return { kind: "pin", pairId: stripped };
  }

  return null;
}

/** Render a crisp, scalable SVG QR code with a white rounded quiet-zone background. */
export function renderQrSvg(text: string, sizePx = 220): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();

  const count = qr.getModuleCount();
  const quiet = 3;
  const total = count + quiet * 2;
  let path = "";
  for (let r = 0; r < count; r++) {
    for (let c = 0; c < count; c++) {
      if (qr.isDark(r, c)) {
        path += `M${c + quiet},${r + quiet}h1v1h-1z`;
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${sizePx}" height="${sizePx}" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges"><rect width="${total}" height="${total}" rx="1.5" fill="#ffffff"/><path d="${path}" fill="#0a0a0a"/></svg>`;
}
