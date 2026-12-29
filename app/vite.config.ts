import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const PDF_WASM = ["jbig2.wasm", "jbig2_nowasm_fallback.js", "openjpeg.wasm", "openjpeg_nowasm_fallback.js", "qcms_bg.wasm"];

/**
 * pdf.js fetches its image decoders (scans often use JBIG2 or JPX) by name from one folder, so
 * they cannot go through Vite's hashed assets. In dev they are served from `node_modules`.
 */
function pdfWasm() {
  return {
    name: "pdf-wasm",
    generateBundle(this: { emitFile(f: { type: "asset"; fileName: string; source: Uint8Array }): string }) {
      for (const name of PDF_WASM) {
        const quelle = fileURLToPath(new URL(`node_modules/pdfjs-dist/wasm/${name}`, import.meta.url));
        this.emitFile({ type: "asset", fileName: `pdfjs-wasm/${name}`, source: readFileSync(quelle) });
      }
    },
  };
}

// The live mode names the commit it runs (F11): the version number moves only with a release, so a
// test app of 0.6 said "v0.4.12". Vite hands VITE_* from the environment to the page.
// Not in tests: they do not change with every commit.
try {
  if (!process.env.VITEST) process.env.VITE_STAND ??=execSync("git rev-parse --short HEAD", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
} catch {
  // Outside a Git checkout the number alone stays.
}

/**
 * In `tauri dev` on Linux (WebKitGTK), sandboxed iframes (`tafel.html`, `frame.html`, `kachel.html`)
 * have opaque origin `null`, so `'self'` does not match `http://localhost:1420` (same WebKitGTK
 * rule as `tauri://localhost` in production). Allow the dev server origin only while serving in
 * dev mode; the static files and production builds stay untouched.
 */
export function devFrameCsp() {
  const DEV_ORIGIN = "http://localhost:1420";
  return {
    name: "dev-frame-csp",
    configureServer(server: { middlewares: { use(fn: (req: { url?: string }, res: { setHeader(k: string, v: string): void; end(body: string): void }, next: () => void) => void): void } }) {
      server.middlewares.use((req, res, next) => {
        const pfad = req.url?.split(/[?#]/)[0];
        if (pfad !== "/applet/tafel.html" && pfad !== "/applet/frame.html" && pfad !== "/applet/kachel.html") return next();
        const datei = fileURLToPath(new URL(`public${pfad}`, import.meta.url));
        const html = readFileSync(datei, "utf8").replace(
          /(http-equiv="Content-Security-Policy"\s+content=")([^"]+)(")/,
          (_, vor: string, csp: string, nach: string) =>
            `${vor}${csp.replace(/(script-src|style-src|font-src)([^;]*)/g, `$1$2 ${DEV_ORIGIN}`)}${nach}`,
        );
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(html);
      });
    },
  };
}

/**
 * Routes `@tauri-apps/api/core` imports through `src/feedback/tauriCore.ts` so caught IPC
 * rejections are recorded in the error ring buffer without mutating Tauri 2's read-only globals.
 */
function tauriInvokeHook() {
  const huelle = resolve(fileURLToPath(new URL("src/feedback/tauriCore.ts", import.meta.url)));
  return {
    name: "tauri-invoke-hook",
    enforce: "pre" as const,
    resolveId(quelle: string, importeur?: string) {
      if (quelle !== "@tauri-apps/api/core" || !importeur) return null;
      const sauber = resolve(importeur.split("?")[0]);
      if (sauber === huelle) return null;
      return huelle;
    },
  };
}

// Tauri expects a fixed port in dev and serves `dist/` in release builds.
export default defineConfig({
  plugins: [react(), pdfWasm(), devFrameCsp(), tauriInvokeHook()],
  clearScreen: false,
  server: { port: 1420, strictPort: true },
  build: {
    target: "es2022",
    outDir: "dist",
    emptyOutDir: true,
    // No font as a data: URL (Vite inlines small ones, e.g. KaTeX_Size3): applet and tafel frames
    // allow fonts only from the app (font-src), and Chromium (WebView2) loads data: fonts eagerly.
    assetsInlineLimit: (datei) => (/\.(woff2?|ttf)$/.test(datei) ? false : undefined),
  },
  test: { environment: "node" },
});
