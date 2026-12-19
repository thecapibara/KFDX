export interface ThumbnailCue {
  start: number;
  end: number;
  url: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
}

/** Ultra/4K/2K/2160p/1440p tiers are premium and hidden when `hidePremium` is on. */
export function isPremiumQuality(label?: string | null): boolean {
  if (!label) return false;
  const lower = label.toLowerCase();
  return (
    lower.includes("ultra") ||
    lower.includes("2k") ||
    lower.includes("4k") ||
    lower.includes("prem") ||
    lower.includes("2160") ||
    lower.includes("1440")
  );
}

export function formatTime(seconds: number): string {
  if (!seconds || !Number.isFinite(seconds) || seconds <= 0) return "0:00";
  const s = Math.floor(seconds);
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${mins.toString().padStart(2, "0")}:${secs.toString().padStart(2, "0")}`;
  }
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

export function parseVttTime(ts: string): number {
  if (!ts) return 0;
  const parts = ts.trim().split(":");
  if (parts.length === 3) {
    const [h, m, s] = parts;
    return (parseFloat(h) || 0) * 3600 + (parseFloat(m) || 0) * 60 + (parseFloat(s) || 0);
  }
  if (parts.length === 2) {
    const [m, s] = parts;
    return (parseFloat(m) || 0) * 60 + (parseFloat(s) || 0);
  }
  return 0;
}

export function parseVttCues(vttContent: string, baseUrl: string): ThumbnailCue[] {
  const cues: ThumbnailCue[] = [];
  const lines = vttContent.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n");

  let currentStart = -1;
  let currentEnd = -1;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || line.startsWith("WEBVTT") || line.startsWith("NOTE")) continue;

    if (line.includes("-->")) {
      const parts = line.split("-->").map((s) => s.trim().split(" ")[0]);
      if (parts.length >= 2) {
        currentStart = parseVttTime(parts[0]);
        currentEnd = parseVttTime(parts[1]);
      }
      continue;
    }

    if (currentStart >= 0 && currentEnd > currentStart) {
      let cueUrl = line;
      let x = 0;
      let y = 0;
      let w = 160;
      let h = 90;

      const hashIndex = cueUrl.indexOf("#xywh=");
      if (hashIndex !== -1) {
        const xywhStr = cueUrl.slice(hashIndex + 6);
        cueUrl = cueUrl.slice(0, hashIndex);
        const [px, py, pw, ph] = xywhStr.split(",").map((v) => parseInt(v, 10));
        if (!isNaN(px)) x = px;
        if (!isNaN(py)) y = py;
        if (!isNaN(pw)) w = pw;
        if (!isNaN(ph)) h = ph;
      }

      let fullUrl = cueUrl;
      try {
        if (!cueUrl.startsWith("http://") && !cueUrl.startsWith("https://") && !cueUrl.startsWith("data:")) {
          fullUrl = new URL(cueUrl, baseUrl).href;
        }
      } catch {
        // Keep the raw cue URL when it cannot be resolved against the base.
      }

      cues.push({
        start: currentStart,
        end: currentEnd,
        url: fullUrl,
        x,
        y,
        w,
        h,
      });

      currentStart = -1;
      currentEnd = -1;
    }
  }

  return cues;
}

export function formatSleepTime(secs: number | null): string {
  if (secs === null) return "";
  const m = Math.floor(secs / 60);
  const s = secs % 60;
  return `${m}:${s.toString().padStart(2, "0")}`;
}
