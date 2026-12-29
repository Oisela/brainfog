import { existsSync, readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { SANDBOX, appletUrl, type AppletQuelle } from "./rahmen";
import { testFeder } from "./test-applet";

const lies = (datei: string) =>
  JSON.parse(readFileSync(new URL(`../../src-tauri/${datei}`, import.meta.url), "utf8"));
const konfig = lies("tauri.conf.json");
// Tauri merges this file over tauri.conf.json on Linux (JSON merge patch: the CSP string is
// replaced as a whole).
const linux = lies("tauri.linux.conf.json");

const direktiven = (csp: string) =>
  new Map(csp.split(";").map((d) => d.trim().split(/\s+/)).map(([n, ...q]) => [n, q] as const));

describe("sandbox", () => {
  it("allows scripts only, never the app origin", () => {
    expect(SANDBOX).toBe("allow-scripts");
    expect(SANDBOX).not.toContain("same-origin");
  });
});

describe("app CSP", () => {
  const csp: string = konfig.app.security.csp;
  const direktive = (n: string) => direktiven(csp).get(n) ?? [];

  it("keeps scripts of the main window strict: allows WASM for pdf.js, no inline, no eval, no blob or data", () => {
    // Without its own script-src the scripts fall back to default-src.
    const quellen = direktive("script-src").length ? direktive("script-src") : direktive("default-src");
    // 'wasm-unsafe-eval' lets pdf.js compile its bundled image decoders (/pdfjs-wasm/);
    // asset: serves applet.js from the vault (L3), whose scope (next test) reaches nothing else.
    expect(quellen).toEqual(["'self'", "'wasm-unsafe-eval'", "asset:", "http://asset.localhost"]);
    expect(quellen).not.toContain("'unsafe-eval'");
    expect(quellen).not.toContain("'unsafe-inline'");
  });

  it("limits the asset protocol to the code of applets and tafels in the vault", () => {
    expect(konfig.app.security.assetProtocol).toEqual({
      enable: true,
      // The flac files are read by the lecture view ("Stelle anhören").
      scope: ["**/applets/*/applet.js", "**/tafeln/*/tafel.js", "**/vorlesungen/*.flac", "**/Podcasts/*.wav", "**/Podcasts/*.mp3", "**/podcasts/*.wav", "**/podcasts/*.mp3"],
    });
  });

  it("lets the frame page of the applet load (frame-src 'self')", () => {
    expect(direktive("frame-src")).toContain("'self'");
  });

  // Main window fetches bundled pdf.js WASM decoders ('self'), IPC and the release API (S1);
  // applets never inherit connect-src, their frame page sets its own stricter CSP.
  it("opens the network only for bundled assets, IPC and the release check", () => {
    expect(direktive("connect-src")).toEqual(["'self'", "ipc:", "http://ipc.localhost", "https://api.github.com"]);
  });
});

describe("app CSP on Linux (tauri.linux.conf.json)", () => {
  const basis = direktiven(konfig.app.security.csp);
  const l = direktiven(linux.app.security.csp);

  // Fonts for KaTeX in the frame of a tafel.
  const ergaenzt = ["script-src", "style-src", "font-src"];

  it("only adds tauri://localhost for scripts, styles and fonts: WebKitGTK does not match 'self' in the sandboxed frame", () => {
    for (const n of ergaenzt) expect(l.get(n), n).toEqual([...basis.get(n)!, "tauri://localhost"]);
  });

  it("allows bundled pdf.js WASM decoders without opening JS eval or inline scripts", () => {
    expect(l.get("script-src")).toContain("'wasm-unsafe-eval'");
    expect(l.get("script-src")).not.toContain("'unsafe-eval'");
    expect(l.get("script-src")).not.toContain("'unsafe-inline'");
    expect(l.get("connect-src")).toContain("'self'");
  });

  it("is otherwise the same policy, and nothing else is overridden", () => {
    for (const [n, q] of basis) if (!ergaenzt.includes(n)) expect(l.get(n), n).toEqual(q);
    expect([...l.keys()].sort()).toEqual([...basis.keys()].sort());
    expect(linux).toEqual({ app: { security: { csp: linux.app.security.csp } } });
  });
});

describe("appletUrl", () => {
  const basis = "http://localhost:4173/app/";
  const url = new URL(appletUrl(testFeder, basis));

  it("points at the static frame page of the app, not at inline content", () => {
    expect(url.origin).toBe("http://localhost:4173");
    expect(url.pathname.endsWith("/applet/frame.html")).toBe(true);
  });

  it("passes meta, kit, applet and styles in the fragment, as absolute URLs", () => {
    const daten = JSON.parse(decodeURIComponent(url.hash.slice(1)));
    expect(daten.meta).toEqual(testFeder.meta);
    expect(daten.skripte).toHaveLength(2);
    expect(daten.skripte[0]).toMatch(/applet-kit/);
    expect(daten.skripte[1]).toMatch(/applet/);
    for (const u of [...daten.skripte, ...daten.stile]) expect(u).toMatch(/^http:\/\/localhost:4173\//);
  });

  it("brings the bundled fonts first and the app's color world, so the stage looks as one", () => {
    const daten = JSON.parse(decodeURIComponent(new URL(appletUrl(testFeder, basis, "lichtbank")).hash.slice(1)));
    expect(daten.stile).toHaveLength(3);
    expect(daten.farbwelt).toBe("lichtbank");
  });
});

describe("frame page", () => {
  const html = readFileSync(new URL("../../public/applet/frame.html", import.meta.url), "utf8");

  it("has no inline script and a CSP of its own that only tightens", () => {
    const skripte = [...html.matchAll(/<script([^>]*)>/g)].map((m) => m[1]);
    expect(skripte.length).toBeGreaterThan(0);
    for (const attr of skripte) expect(attr).toMatch(/\ssrc="/);
    const meta = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? "";
    expect(meta).toContain("default-src 'none'");
    expect(meta).toContain("script-src 'self'");
    // A tile calling fetch() or opening a socket gets nothing: no connect-src, so default-src 'none' applies.
    expect(meta).not.toContain("connect-src");
    for (const o of ["tauri://localhost", "http://tauri.localhost"]) {
      expect(meta.match(/script-src [^;]*/)?.[0]).toContain(o);
      expect(meta.match(/style-src [^;]*/)?.[0]).toContain(o);
    }
    // Tauri serves no https://tauri.localhost without useHttpsScheme; never allow it.
    expect(meta).not.toContain("https://tauri.localhost");
    // The bundled fonts come from the app itself, nothing else.
    expect(meta).toContain("font-src 'self' tauri://localhost http://tauri.localhost;");
    expect(meta).not.toContain("unsafe-inline");
    expect(meta).not.toContain("unsafe-eval");
  });
});

describe("tafel", () => {
  const basis = "http://localhost:4173/app/";
  const tafel: AppletQuelle = {
    meta: { ...testFeder.meta, parameter: {}, presets: {}, messgroessen: {} },
    codeUrl: "/vault/tafeln/x/tafel.js",
    html: "<p>$x$</p>",
    daten: { wert: 1 },
  };
  const daten = (q: AppletQuelle) => JSON.parse(decodeURIComponent(new URL(appletUrl(q, basis)).hash.slice(1)));

  it("adds the fit script to an applet only in a tile (AR1)", () => {
    const skripte = (einpassen?: boolean) => JSON.parse(decodeURIComponent(new URL(appletUrl(testFeder, basis, undefined, false, einpassen)).hash.slice(1))).skripte;
    expect(skripte()).toHaveLength(2);
    expect(skripte(true)).toHaveLength(3);
    expect(skripte(true)[2]).toMatch(/einpassen/);
  });

  it("marks a tile that must fit the page, and only then (AR1)", () => {
    const hash = (einpassen?: boolean) => JSON.parse(decodeURIComponent(new URL(appletUrl(tafel, basis, undefined, false, einpassen)).hash.slice(1)));
    expect(hash().einpassen).toBeUndefined();
    expect(hash(true).einpassen).toBe(true);
  });

  it("uses the tafel page and passes markup, data, KaTeX, kit and the page's script in order", () => {
    expect(new URL(appletUrl(tafel, basis)).pathname.endsWith("/applet/tafel.html")).toBe(true);
    const d = daten(tafel);
    expect(d.html).toBe("<p>$x$</p>");
    expect(d.daten).toEqual({ wert: 1 });
    expect(d.skripte).toHaveLength(5);
    expect(d.skripte[0]).toMatch(/katex/);
    expect(d.skripte[1]).toMatch(/auto-render/);
    expect(d.skripte[2]).toMatch(/applet-kit/);
    expect(d.skripte[3]).toMatch(/tafel-rahmen/);
    expect(d.skripte[4]).toBe("http://localhost:4173/vault/tafeln/x/tafel.js");
    // Fonts, tokens, KaTeX and the base of the page (vitest resolves CSS URLs to "", the build checks them).
    expect(d.stile).toHaveLength(4);
    for (const u of [...d.skripte, ...d.stile]) expect(u).toMatch(/^http:\/\/localhost:4173\//);
  });

  it("loads no script of its own without tafel.js, and its data are null without a template", () => {
    const d = daten({ ...tafel, codeUrl: "", daten: undefined });
    expect(d.skripte).toHaveLength(4);
    expect(d.daten).toBeNull();
  });

  it("loads the Grundgerüst of an explanation tile and then its drawing kit before the page's script, and only for one", () => {
    const d = daten({ ...tafel, geruest: true });
    expect(d.skripte).toHaveLength(7);
    // The kit `Bild` gives up without `Erklaer`, so the order is fixed.
    expect(d.skripte.slice(4)).toEqual([
      "http://localhost:4173/applet/erklaer.js",
      "http://localhost:4173/applet/erklaer-bild.js",
      "http://localhost:4173/vault/tafeln/x/tafel.js",
    ]);
    expect(d.stile.slice(-2)).toEqual(["http://localhost:4173/applet/erklaer.css", "http://localhost:4173/applet/erklaer-bild.css"]);
    const ohne = daten(tafel);
    expect([...ohne.skripte, ...ohne.stile].some((u: string) => u.includes("erklaer"))).toBe(false);
  });

  it("names only files of the Grundgerüst that the app ships", () => {
    const d = daten({ ...tafel, geruest: true });
    for (const u of [...d.skripte, ...d.stile].filter((u: string) => u.includes("/applet/erklaer"))) {
      expect(existsSync(new URL(`../../public${new URL(u).pathname}`, import.meta.url)), u).toBe(true);
    }
  });

  const html = readFileSync(new URL("../../public/applet/tafel.html", import.meta.url), "utf8");
  const meta = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? "";
  const d = direktiven(meta);

  // The acceptance of BUEHNE-6: a tafel with fetch() or an external <script src> loads nothing.
  it("keeps the applet CSP: no network, scripts only from the app and the asset protocol", () => {
    expect(d.get("default-src")).toEqual(["'none'"]);
    expect(d.has("connect-src")).toBe(false);
    expect(d.get("script-src")).toEqual(["'self'", "tauri://localhost", "http://tauri.localhost", "asset:", "http://asset.localhost"]);
    expect(d.get("img-src")).toEqual(["data:"]);
    for (const n of ["frame-src", "child-src", "worker-src"]) expect(d.get(n), n).toEqual(["'none'"]);
    expect(meta).not.toContain("unsafe-eval");
    expect(meta).not.toContain("https://tauri.localhost");
  });

  it("allows inline styles and fonts only from the app", () => {
    expect(d.get("style-src")).toEqual(["'self'", "'unsafe-inline'", "tauri://localhost", "http://tauri.localhost"]);
    expect(d.get("font-src")).toEqual(["'self'", "tauri://localhost", "http://tauri.localhost"]);
  });

  it("has no inline style or script, which would switch 'unsafe-inline' off", () => {
    const ohneKommentare = html.replace(/<!--[\s\S]*?-->/g, "");
    expect(ohneKommentare).not.toMatch(/<style/);
    for (const m of ohneKommentare.matchAll(/<script([^>]*)>/g)) expect(m[1]).toMatch(/\ssrc="/);
    expect(html).toContain('<script src="haertung.js"></script>');
  });

  it("tafel-rahmen shows runtime errors visibly and runs DOMContentLoaded listeners when already loaded (0.7, Z4-A, point 23)", async () => {
    const win = new Window();
    const skript = readFileSync(new URL("./tafel-rahmen.js", import.meta.url), "utf8");
    win.eval(skript);
    // A script that registers DOMContentLoaded after parsing still runs.
    let gestartet = false;
    win.document.addEventListener("DOMContentLoaded", () => {
      gestartet = true;
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(gestartet).toBe(true);
    // Harmless browser ResizeObserver notices and non-script resource errors stay quiet.
    win.dispatchEvent(new win.ErrorEvent("error", { message: "ResizeObserver loop completed with undelivered notifications." }));
    const img = win.document.createElement("img");
    win.document.body.appendChild(img);
    img.dispatchEvent(new win.Event("error"));
    expect(win.document.querySelector('[role="alert"]')).toBeNull();
    // An uncaught runtime error renders a visible alert instead of leaving a blank tile.
    win.dispatchEvent(new win.ErrorEvent("error", { message: "ReferenceError: ctx is not defined" }));
    const fehler = win.document.querySelector('[role="alert"]');
    expect(fehler).not.toBeNull();
    expect(fehler!.textContent).toContain("ctx is not defined");
  });
});
