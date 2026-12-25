import path from "node:path";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const resolveAlias = (p: string) => path.resolve(__dirname, p);

export default defineConfig({
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      react: "preact/compat",
      "react-dom/test-utils": "preact/test-utils",
      "react-dom": "preact/compat",
      "react/jsx-runtime": "preact/jsx-runtime",
      "@udx-providers": resolveAlias("../udx-tv/src/services/providers"),
    },
  },
  server: {
    port: 1425,
    strictPort: true,
    proxy: {
      "/__udx_proxy": {
        target: "https://eneyida.tv",
        changeOrigin: true,
        router: (req) => {
          try {
            const u = new URL(req.url || "", "http://localhost");
            const target = u.searchParams.get("url");
            if (target) return new URL(target).origin;
          } catch {}
          return "https://eneyida.tv";
        },
        rewrite: (reqUrl) => {
          try {
            const u = new URL(reqUrl, "http://localhost");
            const target = u.searchParams.get("url");
            if (target) {
              const t = new URL(target);
              return `${t.pathname}${t.search}`;
            }
          } catch {}
          return reqUrl;
        },
      },
    },
  },
});
