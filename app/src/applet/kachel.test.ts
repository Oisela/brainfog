// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Window as HappyWindow } from "happy-dom";
import { describe, expect, it } from "vitest";

const KACHEL_JS = readFileSync(resolve(__dirname, "../../public/applet/kachel.js"), "utf8");

function erstelleKachelFenster(opts: {
  haertung?: unknown;
  userAgent?: string;
} = {}) {
  const win = new HappyWindow({
    settings: { enableJavaScriptEvaluation: true, suppressInsecureJavaScriptEnvironmentWarning: true },
  });
  const gepostet: unknown[] = [];
  Object.defineProperty(win, "parent", {
    value: { postMessage: (msg: unknown) => gepostet.push(msg) },
    configurable: true,
  });
  if (opts.userAgent !== undefined) {
    Object.defineProperty(win.navigator, "userAgent", { value: opts.userAgent, configurable: true });
  }
  if ("haertung" in opts) {
    (win as unknown as Record<string, unknown>).__LERN_HAERTUNG__ = opts.haertung;
  }
  win.document.body.innerHTML = '<div id="kachel-wurzel"></div>';
  return { win, gepostet };
}

function sende(win: HappyWindow, data: unknown, source: unknown = win.parent) {
  win.dispatchEvent(new win.MessageEvent("message", { source: source as HappyWindow, data }));
}

describe("public/applet/kachel.js security & lifecycle", () => {
  it("fails closed when __LERN_HAERTUNG__ is missing or malformed", () => {
    for (const haertung of [undefined, null, {}]) {
      const { win, gepostet } = erstelleKachelFenster({ haertung });
      win.eval(KACHEL_JS);
      expect(gepostet).toEqual([]);
      sende(win, { typ: "kachel-html", html: '<div id="x">da</div>' });
      expect(win.document.getElementById("x")).toBeNull();
    }
  });

  it("fails closed on non-removable globals on non-Windows and on unknown globals on Windows", () => {
    const linux = erstelleKachelFenster({
      haertung: { nicht_entfernbar: ["__TAURI__"] },
      userAgent: "Mozilla/5.0 (X11; Linux x86_64)",
    });
    linux.win.eval(KACHEL_JS);
    expect(linux.gepostet).toEqual([]);

    const winUnknown = erstelleKachelFenster({
      haertung: { nicht_entfernbar: ["__TAURI__", "unbekanntesGlobal"] },
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    });
    winUnknown.win.eval(KACHEL_JS);
    expect(winUnknown.gepostet).toEqual([]);

    const winBekannt = erstelleKachelFenster({
      haertung: { nicht_entfernbar: ["__TAURI__", "chrome.webview", "isTauri"] },
      userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64)",
    });
    winBekannt.win.eval(KACHEL_JS);
    expect(winBekannt.gepostet).toEqual([{ typ: "kachel-bereit" }]);
  });

  it("ignores messages from non-parent sources and blocks external script src & non-JS script types", () => {
    const { win } = erstelleKachelFenster({ haertung: { nicht_entfernbar: [] } });
    win.eval(KACHEL_JS);

    // Foreign source must be ignored.
    sende(win, { typ: "kachel-html", html: '<div id="fremd">x</div>' }, {} as unknown);
    expect(win.document.getElementById("fremd")).toBeNull();

    sende(win, {
      typ: "kachel-html",
      html: [
        '<div id="ok">alt</div>',
        '<script src="https://evil.example/a.js"></script>',
        '<script src="/local-external.js"></script>',
        '<script type="application/json" id="daten">{"a":1}</script>',
        '<script type="text/javascript">document.getElementById("ok").textContent = "neu";</script>',
      ].join(""),
    });

    expect(win.document.getElementById("ok")?.textContent).toBe("neu");
    expect(win.document.querySelectorAll("script[src]")).toHaveLength(0);
    expect(win.document.getElementById("daten")?.textContent).toBe('{"a":1}');
  });

  it("handles assetsLaden race by rendering only the newest queued tile once scripts settle", () => {
    const { win } = erstelleKachelFenster({ haertung: { nicht_entfernbar: [] } });
    win.eval(KACHEL_JS);

    // First payload starts loading two library scripts; nothing is rendered yet.
    sende(win, {
      typ: "kachel-html",
      html: '<div id="stand">veraltet</div>',
      skripte: ["/lib-a.js", "/lib-b.js"],
    });
    expect(win.document.getElementById("stand")).toBeNull();

    // While assetsLaden is true, a newer payload arrives and supersedes the first.
    sende(win, {
      typ: "kachel-html",
      html: '<div id="stand">aktuell</div>',
    });
    expect(win.document.getElementById("stand")).toBeNull();

    // Finish first script with onload, second with onerror (both must advance the chain).
    const first = win.document.head.querySelector('script[src="/lib-a.js"]') as unknown as { onload?: (e: unknown) => void } | null;
    expect(first).not.toBeNull();
    first?.onload?.(new win.Event("load"));
    expect(win.document.getElementById("stand")).toBeNull();

    const second = win.document.head.querySelector('script[src="/lib-b.js"]') as unknown as { onerror?: (e: unknown) => void } | null;
    expect(second).not.toBeNull();
    second?.onerror?.(new win.Event("error"));

    expect(win.document.getElementById("stand")?.textContent).toBe("aktuell");
  });
});
