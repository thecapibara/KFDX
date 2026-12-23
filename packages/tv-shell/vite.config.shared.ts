import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/postcss";
import cascadeLayers from "@csstools/postcss-cascade-layers";
import postcssPresetEnv from "postcss-preset-env";
import http from "node:http";
import https from "node:https";
import zlib from "node:zlib";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);

/**
 * Dev-only local HTTP proxy with DoH (1.1.1.1) & CookieJar so developers can test
 * RDX-TV v2 directly in a desktop browser at http://localhost:1420 without CORS blocks.
 * Never included in production builds (APK / WGT / IPK).
 */
function rdxDevProxyPlugin(): Plugin {
  const dohCache = new Map<string, { ip: string; exp: number }>();
  const cookieJar = new Map<string, Map<string, string>>();
  const UA =
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

  const resolveDoh = (hostname: string): Promise<string | null> => {
    const c = dohCache.get(hostname);
    if (c && c.exp > Date.now()) return Promise.resolve(c.ip);
    return new Promise((resolve) => {
      const req = https.get(
        `https://1.1.1.1/dns-query?name=${encodeURIComponent(hostname)}&type=A`,
        { headers: { Accept: "application/dns-json" }, timeout: 3000 },
        (res) => {
          let raw = "";
          res.on("data", (chunk) => (raw += chunk));
          res.on("end", () => {
            try {
              const data = JSON.parse(raw) as { Answer?: Array<{ type: number; data?: string }> };
              const ans = data.Answer?.find((a) => a.type === 1 && a.data);
              if (ans?.data) {
                dohCache.set(hostname, { ip: ans.data, exp: Date.now() + 10 * 60_000 });
                return resolve(ans.data);
              }
            } catch {}
            resolve(null);
          });
        }
      );
      req.on("error", () => resolve(null));
      req.on("timeout", () => {
        req.destroy();
        resolve(null);
      });
    });
  };

  const fetchTarget = async (
    targetUrl: string,
    method: string,
    headers: Record<string, string>,
    body: Buffer | undefined,
    redirectsLeft = 4
  ): Promise<{ status: number; contentType: string; data: Buffer; dohBypass: boolean }> => {
    const u = new URL(targetUrl);
    const isHttps = u.protocol === "https:";
    const dohIp = await resolveDoh(u.hostname);

    const jar = cookieJar.get(u.hostname);
    const cookieHeader = jar
      ? Array.from(jar.entries())
          .map(([k, v]) => `${k}=${v}`)
          .join("; ")
      : "";

    const reqHeaders: Record<string, string> = {
      "User-Agent": UA,
      "Accept-Encoding": "gzip, deflate",
      Referer: `${u.origin}/`,
      ...headers,
    };
    if (cookieHeader && !reqHeaders.Cookie) reqHeaders.Cookie = cookieHeader;
    if (body && body.length > 0) reqHeaders["Content-Length"] = String(body.length);

    return new Promise((resolve, reject) => {
      const mod = isHttps ? https : http;
      const req = mod.request(
        {
          hostname: u.hostname,
          port: u.port || (isHttps ? 443 : 80),
          path: `${u.pathname}${u.search}`,
          method,
          headers: reqHeaders,
          timeout: 12_000,
          ...(dohIp
            ? {
                lookup: (_h, opts, cb) => {
                  if (opts && typeof opts === "object" && opts.all) {
                    (cb as unknown as (e: null, a: Array<{ address: string; family: number }>) => void)(
                      null,
                      [{ address: dohIp, family: 4 }]
                    );
                  } else {
                    cb(null, dohIp, 4);
                  }
                },
                servername: u.hostname,
              }
            : {}),
        },
        (res) => {
          const setCookies = res.headers["set-cookie"];
          if (Array.isArray(setCookies)) {
            let map = cookieJar.get(u.hostname);
            if (!map) {
              map = new Map();
              cookieJar.set(u.hostname, map);
            }
            for (const line of setCookies) {
              const pair = line.split(";")[0];
              const eq = pair.indexOf("=");
              if (eq > 0) map.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
            }
          }

          if (
            res.statusCode &&
            res.statusCode >= 300 &&
            res.statusCode < 400 &&
            res.headers.location &&
            redirectsLeft > 0
          ) {
            const nextUrl = new URL(res.headers.location, targetUrl).toString();
            res.resume();
            fetchTarget(nextUrl, "GET", {}, undefined, redirectsLeft - 1)
              .then(resolve)
              .catch(reject);
            return;
          }

          const chunks: Buffer[] = [];
          const enc = String(res.headers["content-encoding"] || "").toLowerCase();
          let stream: NodeJS.ReadableStream = res;
          if (enc === "gzip") stream = res.pipe(zlib.createGunzip());
          else if (enc === "deflate") stream = res.pipe(zlib.createInflate());

          stream.on("data", (d: Buffer) => chunks.push(Buffer.isBuffer(d) ? d : Buffer.from(d)));
          stream.on("end", () => {
            resolve({
              status: res.statusCode || 200,
              contentType: String(res.headers["content-type"] || "text/html; charset=utf-8"),
              data: Buffer.concat(chunks),
              dohBypass: Boolean(dohIp),
            });
          });
          stream.on("error", reject);
        }
      );
      req.on("timeout", () => req.destroy(new Error("Timeout")));
      req.on("error", reject);
      if (body && body.length > 0) req.write(body);
      req.end();
    });
  };

  return {
    name: "rdx-dev-proxy",
    apply: "serve",
    configureServer(server) {
      server.middlewares.use("/__rdx_dev_proxy", (req, res) => {
        const parsed = new URL(req.url || "/", "http://localhost");
        const targetUrl = parsed.searchParams.get("url");
        if (!targetUrl) {
          res.statusCode = 400;
          res.end("Missing url");
          return;
        }
        const bodyChunks: Buffer[] = [];
        req.on("data", (c: Buffer) => bodyChunks.push(c));
        req.on("end", async () => {
          try {
            const body = bodyChunks.length > 0 ? Buffer.concat(bodyChunks) : undefined;
            const fwdHeaders: Record<string, string> = {};
            if (req.headers["content-type"]) {
              fwdHeaders["Content-Type"] = String(req.headers["content-type"]);
            }
            if (req.headers["x-requested-with"]) {
              fwdHeaders["X-Requested-With"] = String(req.headers["x-requested-with"]);
            }
            const out = await fetchTarget(targetUrl, req.method || "GET", fwdHeaders, body);
            res.statusCode = out.status;
            res.setHeader("Content-Type", out.contentType);
            res.setHeader("X-RDX-DoH", out.dohBypass ? "1" : "0");
            res.end(out.data);
          } catch (err) {
            res.statusCode = 502;
            res.end(err instanceof Error ? err.message : String(err));
          }
        });
      });
    },
  };
}

const isClassicFileTarget = process.env.RDX_CLASSIC_IIFE === "1";

/**
 * Samsung Tizen (.wgt) and LG webOS (.ipk) load index.html over `file://`,
 * where Chromium blocks `<script type="module" crossorigin>` due to CORS (`Origin: null`).
 * For classic TV targets, emit a single IIFE script with `<script defer>` and no `crossorigin`.
 */
function classicTvHtmlPlugin(): Plugin {
  return {
    name: "rdx-classic-tv-html",
    apply: "build",
    enforce: "post",
    transformIndexHtml(html) {
      if (!isClassicFileTarget) return html;
      return html
        .replace(/<script\s+type="module"\s+crossorigin\s+/g, "<script defer ")
        .replace(/<script\s+type="module"\s+/g, "<script defer ")
        .replace(/\s+crossorigin(?=[>\s])/g, "");
    },
  };
}

/**
 * In classic IIFE builds (Samsung Tizen .wgt / LG webOS .ipk), Rollup's `inlineDynamicImports`
 * would otherwise inline ~600 KB of hls.js into the main startup bundle even though Tizen uses
 * AVPlay and webOS uses native <video> HLS. Emit hls.min.js as a standalone lazy asset instead.
 */
function lazyClassicHlsPlugin(): Plugin {
  const virtualId = "hls.js";
  const resolvedVirtualId = "\0virtual:lazy-classic-hls";
  return {
    name: "rdx-lazy-classic-hls",
    apply: "build",
    enforce: "pre",
    resolveId(id) {
      if (!isClassicFileTarget) return null;
      if (id === virtualId) return resolvedVirtualId;
      return null;
    },
    load(id) {
      if (id !== resolvedVirtualId) return null;
      return `
let hlsPromise = null;
function loadHlsScript() {
  if (typeof window !== "undefined" && window.Hls) return Promise.resolve(window.Hls);
  if (hlsPromise) return hlsPromise;
  hlsPromise = new Promise(function (resolve, reject) {
    var script = document.createElement("script");
    script.src = "./assets/hls.min.js";
    script.async = true;
    script.onload = function () {
      if (window.Hls) resolve(window.Hls);
      else reject(new Error("hls.js loaded without window.Hls"));
    };
    script.onerror = function () {
      hlsPromise = null;
      reject(new Error("Failed to load ./assets/hls.min.js"));
    };
    document.head.appendChild(script);
  });
  return hlsPromise;
}
export default loadHlsScript;
`;
    },
    generateBundle() {
      if (!isClassicFileTarget) return;
      const hlsPath = require.resolve("hls.js/dist/hls.min.js");
      this.emitFile({
        type: "asset",
        fileName: "assets/hls.min.js",
        source: fs.readFileSync(path.resolve(hlsPath)),
      });
    },
  };
}

/**
 * PostCSS compatibility pass for older Smart TV WebViews (Chrome 70-110 on Tizen/webOS/Android TV):
 * - Strips `@property` rules (unsupported on Chrome < 85; Tailwind already emits @supports fallbacks).
 * - Unwraps/converts `:where(...)` selectors so Chrome 70-87 never drops focus rings or space-y rules.
 * - Converts `color-mix(in oklab, var(--color-rose-*) P%, transparent)` into `rgba(var(--accent-*-rgb), alpha)`
 *   fallbacks so translucent badges/overlays never turn 100% opaque on Chrome < 111.
 */
function legacyTvCssPlugin() {
  const COLOR_VAR_RGB_MAP: Record<string, string> = {
    "--color-rose-400": "var(--accent-400-rgb, 251, 113, 133)",
    "--color-rose-500": "var(--accent-500-rgb, 244, 63, 94)",
    "--color-rose-600": "var(--accent-600-rgb, 225, 29, 72)",
    "--color-rose-950": "var(--accent-950-rgb, 76, 5, 25)",
    "--accent-400": "var(--accent-400-rgb, 251, 113, 133)",
    "--accent-500": "var(--accent-500-rgb, 244, 63, 94)",
    "--accent-600": "var(--accent-600-rgb, 225, 29, 72)",
    "--accent-950": "var(--accent-950-rgb, 76, 5, 25)",
    "--bg-base": "var(--bg-base-rgb, 0, 0, 0)",
    "--bg-surface": "var(--bg-surface-rgb, 5, 5, 7)",
    "--bg-elevated": "var(--bg-elevated-rgb, 15, 15, 19)",
  };

  function rewriteWhereSelectors(selector: string): string {
    let out = selector;
    let safety = 0;
    while (out.includes(":where(") && safety < 16) {
      safety++;
      const idx = out.indexOf(":where(");
      let depth = 0;
      let end = -1;
      for (let i = idx + 7; i < out.length; i++) {
        if (out[i] === "(") depth++;
        else if (out[i] === ")") {
          if (depth === 0) {
            end = i;
            break;
          }
          depth--;
        }
      }
      if (end === -1) break;
      const inner = out.slice(idx + 7, end).trim();
      const replacement =
        inner.includes(",") && !inner.startsWith(":not(") ? `:is(${inner})` : inner;
      out = out.slice(0, idx) + replacement + out.slice(end + 1);
    }
    return out;
  }

  function resolveColorMixToRgba(value: string): string | null {
    const m = value.match(
      /color-mix\(\s*in\s+oklab\s*,\s*var\((--[a-z0-9-]+)(?:\s*,[^)]*)?\)\s+([\d.]+)%\s*,\s*transparent\s*\)/i
    );
    if (!m) return null;
    const varName = m[1];
    const pct = Number(m[2]);
    if (!Number.isFinite(pct)) return null;
    const rgb = COLOR_VAR_RGB_MAP[varName];
    if (!rgb) return null;
    const alpha = Math.round(pct) / 100;
    return `rgba(${rgb}, ${alpha})`;
  }

  return {
    postcssPlugin: "rdx-legacy-tv-css",
    Once(root: {
      walkAtRules: (name: string | RegExp, cb: (rule: any) => void) => void;
      walkRules: (cb: (rule: any) => void) => void;
    }) {
      root.walkAtRules("property", (atRule) => {
        atRule.remove();
      });

      root.walkRules((rule) => {
        if (typeof rule.selector === "string" && rule.selector.includes(":where(")) {
          rule.selector = rewriteWhereSelectors(rule.selector);
        }
      });

      root.walkAtRules("supports", (atRule) => {
        const params = String(atRule.params || "");
        if (!params.includes("color-mix(")) return;
        atRule.walkDecls((decl: any) => {
          const val = String(decl.value || "");
          const rgba = resolveColorMixToRgba(val);
          if (!rgba) return;
          const parentRule = decl.parent;
          if (!parentRule || parentRule.type !== "rule") return;
          // Insert rgba fallback right before the @supports block when parent is a rule inside it
          const container = atRule.parent;
          if (container && typeof container.walkRules === "function") {
            let matched = false;
            container.walkRules((fallbackRule: any) => {
              if (fallbackRule === parentRule || matched) return;
              if (fallbackRule.selector === parentRule.selector) {
                fallbackRule.walkDecls(decl.prop, (fDecl: any) => {
                  const fVal = String(fDecl.value || "");
                  if (!fVal.includes("color-mix(") && !fVal.includes("rgba(")) {
                    fDecl.value = rgba;
                    matched = true;
                  }
                });
              }
            });
          }
        });
      });
    },
  };
}
(legacyTvCssPlugin as any).postcss = true;

export function createTvViteConfig() {
  return defineConfig({
  base: "./",
  plugins: [react(), lazyClassicHlsPlugin(), rdxDevProxyPlugin(), classicTvHtmlPlugin()],
  resolve: {
    alias: {
      react: "preact/compat",
      "react-dom/test-utils": "preact/test-utils",
      "react-dom/client": "preact/compat/client",
      "react-dom": "preact/compat",
      "react/jsx-runtime": "preact/jsx-runtime",
      "react/jsx-dev-runtime": "preact/jsx-dev-runtime",
    },
  },
  css: {
    postcss: {
      plugins: [
        tailwindcss(),
        cascadeLayers(),
        legacyTvCssPlugin(),
        postcssPresetEnv({
          browsers: "chrome >= 70",
          stage: 2,
          features: {
            "cascade-layers": false,
          },
        }),
      ],
    },
  },
  build: {
    target: "chrome70",
    cssTarget: "chrome70",
    minify: "esbuild",
    ...(isClassicFileTarget
      ? {
          cssCodeSplit: false,
          rollupOptions: {
            output: {
              format: "iife",
              inlineDynamicImports: true,
              entryFileNames: "assets/rdx-tv.js",
              assetFileNames: "assets/[name].[ext]",
            },
          },
        }
      : {}),
  },
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
  },
  });
}
