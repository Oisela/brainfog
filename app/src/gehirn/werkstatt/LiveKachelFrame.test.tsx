// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Window as HappyWindow } from "happy-dom";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LiveKachelFrame } from "./EchteKachelVorschau";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("LiveKachelFrame & /applet/kachel.html (#1918, #1920)", () => {
  let box: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
  });

  afterEach(() => {
    act(() => root.unmount());
    box.remove();
  });

  it("ships /applet/kachel.html with isolated inline-script CSP, hardening first, and no network", () => {
    const html = readFileSync(resolve(__dirname, "../../../public/applet/kachel.html"), "utf8");
    const ohneKommentare = html.replace(/<!--[\s\S]*?-->/g, "");
    expect(ohneKommentare).not.toMatch(/<style/);
    const skripte = [...ohneKommentare.matchAll(/<script([^>]*)>/g)].map((m) => m[1]);
    expect(skripte.length).toBeGreaterThanOrEqual(2);
    for (const attr of skripte) expect(attr).toMatch(/\ssrc="/);
    expect(html.indexOf('src="haertung.js"')).toBeGreaterThan(-1);
    expect(html.indexOf('src="kachel.js"')).toBeGreaterThan(html.indexOf('src="haertung.js"'));

    const meta = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/)?.[1] ?? "";
    expect(meta).toContain("default-src 'none'");
    expect(meta).toContain("connect-src 'none'");
    expect(meta).toContain("frame-src 'none'");
    expect(meta).toContain("child-src 'none'");
    expect(meta).toContain("worker-src 'none'");
    expect(meta).toContain("'unsafe-inline'");
    expect(meta).not.toContain("unsafe-eval");
    for (const o of ["tauri://localhost", "http://tauri.localhost"]) {
      expect(meta.match(/script-src [^;]*/)?.[0]).toContain(o);
      expect(meta.match(/style-src [^;]*/)?.[0]).toContain(o);
    }
  });

  it("kachel.js executes inline tile scripts, skips external script src, and posts height to parent", async () => {
    const win = new HappyWindow({ settings: { enableJavaScriptEvaluation: true } });
    const gepostet: unknown[] = [];
    Object.defineProperty(win, "parent", {
      value: { postMessage: (msg: unknown) => gepostet.push(msg) },
      configurable: true,
    });
    win.document.body.innerHTML = '<div id="kachel-wurzel"></div>';

    const haertung = readFileSync(resolve(__dirname, "../../../public/applet/haertung.js"), "utf8");
    const kachelJs = readFileSync(resolve(__dirname, "../../../public/applet/kachel.js"), "utf8");
    win.eval(haertung);
    win.eval(kachelJs);

    // Host receives ready signal once loaded.
    expect(gepostet.some((m) => (m as { typ?: string })?.typ === "kachel-bereit")).toBe(true);

    // Send a tile fragment with an inline script + an external script (which must be stripped).
    const payload = {
      typ: "kachel-html",
      html: [
        '<div id="ausgabe">leer</div>',
        '<script src="https://evil.example/x.js"></script>',
        '<script>document.getElementById("ausgabe").textContent = "skript-lief";</script>',
      ].join(""),
      tokens: "--ink: #111; --sheet: #fff;",
      autoHoehe: true,
    };
    win.dispatchEvent(new win.MessageEvent("message", { source: win.parent as unknown as HappyWindow, data: payload }));
    await new Promise((r) => setTimeout(r, 15));

    expect(win.document.getElementById("ausgabe")?.textContent).toBe("skript-lief");
    expect(win.document.querySelector('script[src*="evil.example"]')).toBeNull();

    // Identical payload must not double-execute scripts.
    let zaehler = 0;
    (win as unknown as { __inc?: () => void }).__inc = () => {
      zaehler += 1;
    };
    const einmal = { typ: "kachel-html", html: "<script>window.__inc()</script>", tokens: "", autoHoehe: true };
    win.dispatchEvent(new win.MessageEvent("message", { source: win.parent as unknown as HappyWindow, data: einmal }));
    win.dispatchEvent(new win.MessageEvent("message", { source: win.parent as unknown as HappyWindow, data: einmal }));
    expect(zaehler).toBe(1);

    // Full HTML document (as used by HansKachelBuehne) also runs inline scripts.
    const voll = {
      typ: "kachel-html",
      html: '<!doctype html><html><head><style>.p{color:red}</style></head><body><p id="v">a</p><script>document.getElementById("v").textContent="ok";</script></body></html>',
      tokens: "",
      autoHoehe: false,
    };
    win.dispatchEvent(new win.MessageEvent("message", { source: win.parent as unknown as HappyWindow, data: voll }));
    expect(win.document.getElementById("v")?.textContent).toBe("ok");
  });

  it("gives each new tile HTML a fresh iframe document so same-named top-level const in the next tile still runs", async () => {
    const haertung = readFileSync(resolve(__dirname, "../../../public/applet/haertung.js"), "utf8");
    const kachelJs = readFileSync(resolve(__dirname, "../../../public/applet/kachel.js"), "utf8");
    const fenster = new Map<HTMLIFrameElement, HappyWindow>();

    // Emulates loading /applet/kachel.html into each mounted iframe element.
    const ladeFrame = () => {
      const iframe = box.querySelector<HTMLIFrameElement>("iframe")!;
      if (fenster.has(iframe)) return fenster.get(iframe)!;
      const win = new HappyWindow({ settings: { enableJavaScriptEvaluation: true } });
      Object.defineProperty(win, "parent", {
        value: {
          postMessage: (data: unknown) =>
            window.dispatchEvent(new MessageEvent("message", { source: win as unknown as Window, origin: "null", data })),
        },
        configurable: true,
      });
      Object.defineProperty(win, "postMessage", {
        value: (data: unknown) => win.dispatchEvent(new win.MessageEvent("message", { source: win.parent as unknown as HappyWindow, data })),
        configurable: true,
      });
      Object.defineProperty(iframe, "contentWindow", { value: win, configurable: true });
      fenster.set(iframe, win);
      win.document.body.innerHTML = '<div id="kachel-wurzel"></div>';
      win.eval(haertung);
      win.eval(kachelJs);
      return win;
    };

    // happy-dom wraps each script in its own function scope, so a duplicate top-level const would not
    // throw here as it does in WebKitGTK. `var alt` stands in for that shared global lexical scope:
    // if tile 2 still sees tile 1's global, it ran in the same document.
    const kachel = (text: string) =>
      `<div id="aus">leer</div><script>const svg = "${text}"; document.getElementById("aus").textContent = svg + (typeof window.alt === "undefined" ? "" : " (alt sichtbar)"); window.alt = svg;</script>`;

    await act(async () => {
      root.render(<LiveKachelFrame html={kachel("eins")} titel="K" />);
    });
    await act(async () => {
      ladeFrame();
    });
    expect(ladeFrame().document.getElementById("aus")?.textContent).toBe("eins");

    await act(async () => {
      root.render(<LiveKachelFrame html={kachel("zwei")} titel="K" />);
    });
    await act(async () => {
      ladeFrame();
    });
    expect(ladeFrame().document.getElementById("aus")?.textContent).toBe("zwei");
  });

  it("renders via /applet/kachel.html (no srcdoc), sends HTML via postMessage, and auto-resizes iframe height (#1918, #1920)", async () => {
    await act(async () => {
      root.render(<LiveKachelFrame html="<div>Test-Kachel</div><script>1+1</script>" titel="Interaktive Kachel" />);
    });

    const iframe = box.querySelector<HTMLIFrameElement>("iframe.cw-ab-iframe")!;
    expect(iframe).not.toBeNull();
    expect(iframe.getAttribute("sandbox")).toBe("allow-scripts");
    expect(iframe.getAttribute("srcdoc")).toBeNull();
    expect(iframe.getAttribute("src")).toMatch(/\/applet\/kachel\.html$/);

    const postMessage = vi.fn();
    const fakeWin = { postMessage } as unknown as Window;
    Object.defineProperty(iframe, "contentWindow", { value: fakeWin, configurable: true });

    // Ready handshake delivers the HTML fragment.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { source: fakeWin, origin: "null", data: { typ: "kachel-bereit" } }),
      );
    });
    expect(postMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        typ: "kachel-html",
        html: "<div>Test-Kachel</div><script>1+1</script>",
        autoHoehe: true,
      }),
      "*",
    );

    // Height message from this sandboxed iframe resizes it dynamically beyond 280px.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { source: fakeWin, origin: "null", data: { typ: "kachel-hoehe", hoehe: 465 } }),
      );
    });
    expect(iframe.style.height).toBe("465px");

    // Messages from other sources or non-opaque origins are ignored.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", {
          source: window,
          origin: "null",
          data: { typ: "kachel-hoehe", hoehe: 999 },
        }),
      );
      window.dispatchEvent(
        new MessageEvent("message", {
          source: fakeWin,
          origin: "https://evil.example",
          data: { typ: "kachel-hoehe", hoehe: 999 },
        }),
      );
    });
    expect(iframe.style.height).toBe("465px");
  });

  it("sizes 0x0 canvases before running tile scripts and leaves scripts without trailing semicolon intact (#1911)", async () => {
    const win = new HappyWindow({ settings: { enableJavaScriptEvaluation: true } });
    const gepostet: unknown[] = [];
    Object.defineProperty(win, "parent", {
      value: { postMessage: (msg: unknown) => gepostet.push(msg) },
      configurable: true,
    });
    win.document.body.innerHTML = '<div id="kachel-wurzel"></div>';

    const haertung = readFileSync(resolve(__dirname, "../../../public/applet/haertung.js"), "utf8");
    const kachelJs = readFileSync(resolve(__dirname, "../../../public/applet/kachel.js"), "utf8");
    win.eval(haertung);
    win.eval(kachelJs);

    // Note: script intentionally ends with `draw()` without a trailing semicolon.
    const payload = {
      typ: "kachel-html",
      html: `<canvas id="bloch"></canvas><script>
        const c = document.getElementById("bloch");
        function draw() {
          window.__gemessen = { w: c.width, h: c.height };
        }
        draw()
      </script>`,
      tokens: "--ink: #111; --sheet: #fff;",
      autoHoehe: true,
    };
    win.dispatchEvent(new win.MessageEvent("message", { source: win.parent as unknown as HappyWindow, data: payload }));
    await new Promise((r) => setTimeout(r, 15));

    const gemessen = (win as unknown as { __gemessen?: { w: number; h: number } }).__gemessen;
    expect(gemessen).toBeDefined();
    expect(gemessen!.w).toBeGreaterThanOrEqual(200);
    expect(gemessen!.h).toBeGreaterThanOrEqual(180);
  });

  it("renders geruest:1 HTML tiles with KaTeX, Erklaer runtime, theme tokens, and visible steps (#2002)", async () => {
    const geruestHtml = [
      '<div data-schritt="1" id="s1">Schritt 1: $E = mc^2$</div>',
      '<div data-schritt="2" id="s2">Schritt 2</div>',
      '<script>Erklaer.bei(1, function () { document.getElementById("s1").dataset.lief = "1"; });</script>',
    ].join("");

    await act(async () => {
      root.render(<LiveKachelFrame html={geruestHtml} titel="Gerüst-Tafel" autoHoehe={false} />);
    });

    const iframe = box.querySelector<HTMLIFrameElement>("iframe")!;
    expect(iframe).not.toBeNull();
    const gesendet: Array<Record<string, unknown>> = [];
    const fakeWin = { postMessage: (msg: Record<string, unknown>) => gesendet.push(msg) } as unknown as Window;
    Object.defineProperty(iframe, "contentWindow", { value: fakeWin, configurable: true });

    await act(async () => {
      window.dispatchEvent(new MessageEvent("message", { source: fakeWin, origin: "null", data: { typ: "kachel-bereit" } }));
    });

    const payload = gesendet.find((m) => m.typ === "kachel-html");
    expect(payload).toBeDefined();
    expect(payload?.geruest).toBe(true);
    expect(Array.isArray(payload?.stile)).toBe(true);
    expect((payload?.stile as string[]).some((u) => u.includes("erklaer.css"))).toBe(true);
    expect((payload?.skripte as string[]).some((u) => u.includes("katex"))).toBe(true);
    expect((payload?.skripte as string[]).some((u) => u.includes("erklaer.js"))).toBe(true);

    // Once kachel.js signals kachel-geladen, LiveKachelFrame sends init + ende:true so steps become visible.
    await act(async () => {
      window.dispatchEvent(
        new MessageEvent("message", { source: fakeWin, origin: "null", data: { typ: "kachel-geladen", geruest: true } }),
      );
    });
    expect(gesendet.some((m) => m.protokoll === 1 && m.typ === "init")).toBe(true);
    expect(
      gesendet.some(
        (m) => m.protokoll === 1 && m.typ === "befehl" && (m.befehl as { ende?: boolean })?.ende === true,
      ),
    ).toBe(true);

    // Verify inside happy-dom that kachel.js + erklaer.js make all data-schritt elements visible and run Erklaer.bei.
    const win = new HappyWindow({ settings: { enableJavaScriptEvaluation: true } });
    const vonKind: Record<string, unknown>[] = [];
    Object.defineProperty(win, "parent", {
      value: { postMessage: (msg: Record<string, unknown>) => vonKind.push(msg) },
      configurable: true,
    });
    Object.defineProperty(win.document, "compatMode", { value: "CSS1Compat" });
    for (const datei of ["katex.min.js", "contrib/auto-render.min.js"]) {
      win.eval(readFileSync(resolve(__dirname, "../../../node_modules/katex/dist", datei), "utf8"));
    }
    win.document.body.innerHTML = '<div id="kachel-wurzel"></div>';
    win.eval(readFileSync(resolve(__dirname, "../../../public/applet/haertung.js"), "utf8"));
    win.eval(readFileSync(resolve(__dirname, "../../../public/applet/erklaer.js"), "utf8"));
    win.eval(readFileSync(resolve(__dirname, "../../../public/applet/kachel.js"), "utf8"));

    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: win.parent as unknown as HappyWindow,
        data: { typ: "kachel-html", html: geruestHtml, tokens: "--ink: #111; --sheet: #fff;", autoHoehe: false, geruest: true },
      }),
    );
    expect(vonKind).toContainEqual({ typ: "kachel-geladen", geruest: true });
    expect(win.document.querySelector("#s1 .katex")).not.toBeNull();
    expect(win.document.getElementById("kachel-basis")?.textContent).toContain("--ink: #111");
    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: win.parent as unknown as HappyWindow,
        data: { protokoll: 1, typ: "init", farbschema: "hell", tempo: 1, bewegung: "aus" },
      }),
    );
    win.dispatchEvent(
      new win.MessageEvent("message", {
        source: win.parent as unknown as HappyWindow,
        data: { protokoll: 1, typ: "befehl", nr: 1, befehl: { ende: true } },
      }),
    );
    expect(win.document.getElementById("s1")?.classList.contains("erklaer-an")).toBe(true);
    expect(win.document.getElementById("s2")?.classList.contains("erklaer-an")).toBe(true);
    expect(win.document.getElementById("s1")?.getAttribute("data-lief")).toBe("1");
    await win.happyDOM.close();
  });
});
