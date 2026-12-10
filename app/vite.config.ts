import { execSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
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
 * In `tauri dev` on Linux (WebKitGTK), sandboxed iframes (`tafel.html`, `frame.html`) have opaque
 * origin `null`, so `'self'` does not match `http://localhost:1420` (same WebKitGTK rule as
 * `tauri://localhost` in production). Allow the dev server origin only while serving in dev mode;
 * the static files and production builds stay untouched.
 */
function devFrameCsp() {
  const DEV_ORIGIN = "http://localhost:1420";
  return {
    name: "dev-frame-csp",
    configureServer(server: { middlewares: { use(fn: (req: { url?: string }, res: { setHeader(k: string, v: string): void; end(body: string): void }, next: () => void) => void): void } }) {
      server.middlewares.use((req, res, next) => {
        const pfad = req.url?.split(/[?#]/)[0];
        if (pfad !== "/applet/tafel.html" && pfad !== "/applet/frame.html") return next();
        const datei = fileURLToPath(new URL(`public${pfad}`, import.meta.url));
        const html = readFileSync(datei, "utf8").replace(
          /(script-src|style-src|font-src)([^;"]*)/g,
          `$1$2 ${DEV_ORIGIN}`,
        );
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.end(html);
      });
    },
  };
}

/**
 * Dev-only endpoint persisting Admin A/B calibration choices & feedback straight into
 * `cortex/g2-kalibrierung.json` inside the repository so overnight backend builders can adopt them 1:1.
 */
function devG2Kalibrierung() {
  const ziel = fileURLToPath(new URL("../cortex/g2-kalibrierung.json", import.meta.url));
  const vorlagenDir = fileURLToPath(new URL("../cortex/g2-vorlagen", import.meta.url));
  const sauberKey = (roh: string) => roh.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return {
    name: "dev-g2-kalibrierung",
    configureServer(server: {
      middlewares: {
        use(
          route: string,
          fn: (
            req: { url?: string; method?: string; on(e: string, cb: (c?: Buffer) => void): void },
            res: { statusCode: number; setHeader(k: string, v: string): void; end(body: string): void },
            next: () => void,
          ) => void,
        ): void;
      };
    }) {
      server.middlewares.use("/__dev/g2-kalibrierung", (req, res, next) => {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        if (req.method === "GET") {
          if (!existsSync(ziel)) {
            res.end(JSON.stringify({ version: 1, eintraege: {} }));
            return;
          }
          res.end(readFileSync(ziel, "utf8"));
          return;
        }
        if (req.method === "POST") {
          const teile: Buffer[] = [];
          req.on("data", (c) => {
            if (c) teile.push(c);
          });
          req.on("end", () => {
            try {
              const roh = Buffer.concat(teile).toString("utf8");
              const geparst = JSON.parse(roh);
              mkdirSync(dirname(ziel), { recursive: true });
              writeFileSync(ziel, `${JSON.stringify(geparst, null, 2)}\n`, "utf8");
              res.end(JSON.stringify({ ok: true, pfad: "cortex/g2-kalibrierung.json" }));
            } catch (err) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, fehler: String(err) }));
            }
          });
          return;
        }
        next();
      });

      server.middlewares.use("/__dev/g2-vorlage", (req, res, next) => {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        if (req.method === "GET") {
          const query = new URL(req.url ?? "/", "http://localhost").searchParams;
          const key = sauberKey(query.get("key") ?? "");
          if (!key) {
            res.statusCode = 400;
            res.end(JSON.stringify({ ok: false, fehler: "key fehlt" }));
            return;
          }
          const datei = `${vorlagenDir}/${key}.html`;
          if (!existsSync(datei)) {
            res.end(JSON.stringify({ ok: true, html: null }));
            return;
          }
          res.end(JSON.stringify({ ok: true, html: readFileSync(datei, "utf8"), pfad: `cortex/g2-vorlagen/${key}.html` }));
          return;
        }
        if (req.method === "POST") {
          const teile: Buffer[] = [];
          req.on("data", (c) => {
            if (c) teile.push(c);
          });
          req.on("end", () => {
            try {
              const geparst = JSON.parse(Buffer.concat(teile).toString("utf8")) as { key?: string; html?: string };
              const key = sauberKey(geparst.key ?? "");
              const html = typeof geparst.html === "string" ? geparst.html : "";
              if (!key || !html.trim()) {
                res.statusCode = 400;
                res.end(JSON.stringify({ ok: false, fehler: "key oder html fehlt" }));
                return;
              }
              mkdirSync(vorlagenDir, { recursive: true });
              const datei = `${vorlagenDir}/${key}.html`;
              writeFileSync(datei, html, "utf8");
              res.end(JSON.stringify({ ok: true, pfad: `cortex/g2-vorlagen/${key}.html` }));
            } catch (err) {
              res.statusCode = 400;
              res.end(JSON.stringify({ ok: false, fehler: String(err) }));
            }
          });
          return;
        }
        next();
      });
    },
  };
}

// Tauri expects a fixed port in dev and serves `dist/` in release builds.
export default defineConfig({
  plugins: [react(), pdfWasm(), devFrameCsp(), devG2Kalibrierung()],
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
