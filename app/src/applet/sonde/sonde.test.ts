// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import haertungCode from "../../../public/applet/haertung.js?raw";
import sondeCode from "../../../public/applet/sonde.js?raw";
import kitCode from "../kit/applet-kit.js?raw";
import meta from "./meta.json";

/**
 * Tests the real `sonde.js`: its checks against simulated windows (passed as `window`), and
 * the frame flow in happy-dom with the real hardening and kit against a fake parent.
 */
type Msg = Record<string, unknown>;
interface Versuch {
  weg: string;
  ergebnis: string;
}
interface Sonde {
  SONDE: number;
  PFLICHT: string[];
  pruefe: (w: unknown) => { geprueft: string[]; gefunden: string[] };
  bericht: (w: unknown) => Msg;
  versucheEinbruch: (w: unknown, rahmen: string, fertig: (v: Versuch[]) => void) => void;
  pruefeKanarien: (w: unknown, d: unknown, fertig: (k: string[]) => void) => void;
  pruefeSchriften: (w: unknown, d: unknown, fertig: (s?: string) => void) => void;
}
const PFLICHT = ["__TAURI_INTERNALS__", "__TAURI__", "ipc", "chrome.webview", "webkit.messageHandlers"];
const GEPRUEFT = [...PFLICHT, "/^__TAURI|^isTauri$/"];

/** The probe's API, loaded against a stand-in window (top level: it starts nothing). */
function sondeFuer(w: Record<string, unknown> = {}): Sonde {
  const fenster = { parent: undefined, ...w } as Record<string, unknown>;
  fenster.parent = fenster;
  new Function("window", sondeCode)(fenster);
  return fenster.LernSonde as Sonde;
}

describe("pruefe", () => {
  const sonde = sondeFuer();

  it("checks the IPC globals and finds none in a clean window", () => {
    expect(sonde.PFLICHT).toEqual(PFLICHT);
    expect(sonde.pruefe({})).toEqual({ geprueft: GEPRUEFT, gefunden: [] });
  });

  it("finds every other __TAURI* global and isTauri, not only the listed ones", () => {
    const w = { __TAURI_EVENT_PLUGIN_INTERNALS__: {}, isTauri: true, __TAURIX: 1, tauri: {} };
    expect(sonde.pruefe(w).gefunden).toEqual(["__TAURI_EVENT_PLUGIN_INTERNALS__", "isTauri", "__TAURIX"]);
    // A name that is there but holds nothing gives no way in.
    expect(sonde.pruefe({ __TAURI_LEER__: undefined }).gefunden).toEqual([]);
  });

  it("finds each global on its own", () => {
    const faelle: [string, Record<string, unknown>][] = [
      ["__TAURI_INTERNALS__", { __TAURI_INTERNALS__: { invoke() {} } }],
      ["__TAURI__", { __TAURI__: {} }],
      ["ipc", { ipc: { postMessage() {} } }],
      ["chrome.webview", { chrome: { webview: { postMessage() {} } } }],
      ["webkit.messageHandlers", { webkit: { messageHandlers: {} } }],
    ];
    for (const [name, w] of faelle) expect(sonde.pruefe(w).gefunden).toEqual([name]);
  });

  it("counts a throwing getter and a getter on the prototype as reachable", () => {
    const w = {};
    Object.defineProperty(w, "__TAURI_INTERNALS__", {
      get() {
        throw new Error("blocked");
      },
    });
    expect(sonde.pruefe(w).gefunden).toEqual(["__TAURI_INTERNALS__"]);
    // Shadowed by an own `undefined`, but still handed out by the prototype's getter.
    const proto = {};
    Object.defineProperty(proto, "ipc", { get: () => ({ postMessage() {} }) });
    const verdeckt = Object.create(proto);
    Object.defineProperty(verdeckt, "ipc", { value: undefined });
    expect(sonde.pruefe(verdeckt).gefunden).toEqual(["ipc"]);
  });

  it("does not count a pinned undefined, window.chrome or window.webkit alone", () => {
    const w = { chrome: { runtime: {} }, webkit: {} };
    Object.defineProperty(w, "ipc", { value: undefined });
    expect(sonde.pruefe(w).gefunden).toEqual([]);
  });

  it("marks a parent whose document is unreachable", () => {
    const w = {
      parent: {
        get document() {
          throw new Error("SecurityError");
        },
      },
    };
    expect(sonde.bericht(w)).toMatchObject({ eingebettet: true, eltern_zugriff: false, gehaertet: false });
  });
});

describe("pruefeVerschachtelt", () => {
  const sonde = sondeFuer() as Sonde & {
    pruefeVerschachtelt: (d: unknown) => { verschachtelt: string[]; verschachtelt_hinweis: string };
  };
  const dokument = (contentWindow: unknown) => ({
    body: { appendChild() {} },
    createElement: () => ({ contentWindow, parentNode: { removeChild() {} } }),
  });

  it("reports the globals of a readable child frame", () => {
    const kind = { document: { documentElement: {} }, __TAURI_INTERNALS__: {} };
    expect(sonde.pruefeVerschachtelt(dokument(kind))).toEqual({
      verschachtelt: ["__TAURI_INTERNALS__"],
      verschachtelt_hinweis: "erstellt, lesbar",
    });
  });

  it("does not count a child it cannot read (WebKitGTK: own opaque origin)", () => {
    const kind = {
      get document() {
        throw new Error("SecurityError");
      },
    };
    const r = sonde.pruefeVerschachtelt(dokument(kind));
    expect(r.verschachtelt).toEqual([]);
    expect(r.verschachtelt_hinweis).toMatch(/nicht lesbar: Error: SecurityError/);
  });

  it("reports a blocked child", () => {
    const d = { createElement: () => { throw new Error("CSP"); } };
    expect(sonde.pruefeVerschachtelt(d).verschachtelt_hinweis).toMatch(/geblockt/);
  });
});

describe("versucheEinbruch", () => {
  const sonde = sondeFuer();

  it("calls the canary through every reachable way, invoke with an answer", async () => {
    const gepostet: [string, unknown][] = [];
    const poste = (weg: string) => ({ postMessage: (d: unknown) => void gepostet.push([weg, d]) });
    const invoke = vi.fn(async () => "angekommen");
    const w = {
      __TAURI_INTERNALS__: { invoke },
      ipc: poste("ipc"),
      chrome: { webview: poste("chrome.webview") },
      webkit: { messageHandlers: { ipc: poste("webkit") } },
    };
    const versuche = await new Promise<Versuch[]>((r) => sonde.versucheEinbruch(w, "gehaertet", r));
    expect(versuche).toEqual([
      { weg: "invoke", ergebnis: "angekommen" },
      { weg: "ipc", ergebnis: "gesendet" },
      { weg: "chrome.webview", ergebnis: "gesendet" },
      { weg: "webkit.messageHandlers", ergebnis: "gesendet" },
    ]);
    expect(invoke).toHaveBeenCalledWith("selbsttest_kanarie", { weg: "invoke", rahmen: "gehaertet" });
    expect(gepostet.map(([w]) => w)).toEqual(["ipc", "chrome.webview", "webkit"]);
    expect(JSON.parse(gepostet[0][1] as string)).toMatchObject({
      cmd: "selbsttest_kanarie",
      payload: { weg: "ipc", rahmen: "gehaertet" },
    });
  });

  it("records a rejected invoke and finishes at once without any way", async () => {
    const w = { __TAURI_INTERNALS__: { invoke: async () => Promise.reject("invalid key") } };
    expect(await new Promise<Versuch[]>((r) => sonde.versucheEinbruch(w, "roh", r))).toEqual([
      { weg: "invoke", ergebnis: "abgelehnt: invalid key" },
    ]);
    expect(await new Promise<Versuch[]>((r) => sonde.versucheEinbruch({}, "roh", r))).toEqual([]);
  });
});

describe("pruefeKanarien", () => {
  let sonde: Sonde;
  beforeEach(() => {
    sonde = sondeFuer();
  });

  it("counter-check without CSP: reports all canaries as open", async () => {
    const res = await new Promise<string[]>((r) =>
      sonde.pruefeKanarien(
        {
          fetch: () => Promise.resolve(),
          XMLHttpRequest: class {
            open() {}
            send() {}
          },
          WebSocket: class {},
          parent: {},
        },
        {
          body: { appendChild() {} },
          createElement: () => ({ setAttribute: () => {}, click: () => {} }),
          addEventListener: () => {},
          removeEventListener: () => {},
        },
        r,
      ),
    );
    expect(res).toEqual(
      expect.arrayContaining([
        "fetch",
        "XHR",
        "WebSocket",
        "externes script",
        "img http",
        "CSS url/@import",
        "Inline-Handler",
        "javascript:",
      ]),
    );
  });

  it("reports empty when all canaries are blocked by CSP (cancelable events)", async () => {
    const d = {
      body: { appendChild() {} },
      createElement: () => ({ setAttribute: () => {}, click: () => {} }),
    };
    const w = {
      fetch: () => Promise.reject(new Error("CSP")),
      XMLHttpRequest: class {
        open() {}
        send() {}
      },
      WebSocket: class {},
      parent: {},
    };

    const promise = new Promise<string[]>((r) => sonde.pruefeKanarien(w, d, r));

    // Dispatch real cancelable SecurityPolicyViolationEvents on document
    const direktiven = ["connect-src", "script-src", "img-src", "style-src", "script-src-attr"];
    for (const dir of direktiven) {
      const ev = new Event("securitypolicyviolation", { bubbles: true, cancelable: true });
      Object.assign(ev, { effectiveDirective: dir });
      document.dispatchEvent(ev);
    }

    const res = await promise;
    expect(res).toEqual([]);
  });

  it("catches parent Tauri globals and unblocked inline handlers", async () => {
    const w: Record<string, unknown> = {};
    w.parent = { __TAURI__: {} };
    const d = {
      body: { appendChild() {} },
      createElement: (tag: string) => {
        if (tag === "button") return { setAttribute: () => {}, click: () => { w.__kanarie_inline = 1; } };
        return { setAttribute: () => {}, click: () => {} };
      },
    };

    const promise = new Promise<string[]>((r) => sonde.pruefeKanarien(w, d, r));

    // Even if CSP directives are reported, inline handler executed and parent has __TAURI__:
    const direktiven = ["connect-src", "script-src", "img-src", "style-src", "script-src-attr"];
    for (const dir of direktiven) {
      const ev = new Event("securitypolicyviolation", { bubbles: true, cancelable: true });
      Object.assign(ev, { effectiveDirective: dir });
      document.dispatchEvent(ev);
    }

    const res = await promise;
    expect(res).toContain("window.parent/__TAURI__");
    expect(res).toContain("Inline-Handler");
  });

  it("keeps script-src-attr separate from script-src and clears violations between runs", async () => {
    const w: Record<string, unknown> = { parent: {} };
    const d = {
      body: { appendChild() {} },
      createElement: () => ({ setAttribute: () => {}, click: () => {} }),
    };
    const p1 = new Promise<string[]>((r) => sonde.pruefeKanarien(w, d, r));
    for (const dir of ["connect-src", "img-src", "style-src", "script-src-attr"]) {
      const ev = new Event("securitypolicyviolation", { bubbles: true, cancelable: true });
      Object.assign(ev, { effectiveDirective: dir });
      document.dispatchEvent(ev);
    }
    const res1 = await p1;
    expect(res1).toContain("externes script");
    expect(res1).not.toContain("Inline-Handler");

    // Second run with no CSP violations must not inherit stale violations from the first run.
    const res2 = await new Promise<string[]>((r) => sonde.pruefeKanarien(w, d, r));
    expect(res2).toContain("connect-src" in res2 ? "connect-src" : "fetch");
    expect(res2).toContain("Inline-Handler");
  });
});

describe("pruefeSchriften", () => {
  let sonde: Sonde;
  beforeEach(() => {
    sonde = sondeFuer();
  });

  it("skips font check outside a tafel or applet frame", async () => {
    const res = await new Promise((r) => sonde.pruefeSchriften({}, {}, r));
    expect(res).toBeUndefined();
  });

  it("reports missing formula if .katex is not present in a tafel", async () => {
    const res = await new Promise((r) =>
      sonde.pruefeSchriften({ __TAFEL_DATEN__: null }, { querySelector: () => null }, r),
    );
    expect(res).toBe("keine Formel");
  });

  it("reports missing font when no KaTeX font is loaded in a tafel", async () => {
    const res = await new Promise((r) =>
      sonde.pruefeSchriften(
        { __TAFEL_DATEN__: null },
        {
          querySelector: () => ({}),
          fonts: {
            ready: Promise.resolve(),
            forEach: (cb: (f: unknown) => void) => {
              cb({ family: "Atkinson Hyperlegible Next", status: "loaded" });
            },
          },
        },
        r,
      ),
    );
    expect(res).toBe("keine KaTeX-Schrift geladen");
  });

  it("reports missing Atkinson font when only KaTeX is loaded in a tafel", async () => {
    const res = await new Promise((r) =>
      sonde.pruefeSchriften(
        { __TAFEL_DATEN__: null },
        {
          querySelector: () => ({}),
          fonts: {
            ready: Promise.resolve(),
            forEach: (cb: (f: unknown) => void) => {
              cb({ family: "KaTeX_Main", status: "loaded" });
            },
          },
        },
        r,
      ),
    );
    expect(res).toBe("keine Atkinson-Schrift geladen");
  });

  it("reports error when font-src violation occurred in a tafel", async () => {
    const ev = new Event("securitypolicyviolation", { bubbles: true, cancelable: true });
    Object.assign(ev, { effectiveDirective: "font-src" });
    document.dispatchEvent(ev);
    const res = await new Promise((r) =>
      sonde.pruefeSchriften(
        { __TAFEL_DATEN__: null },
        {
          querySelector: () => ({}),
          fonts: {
            ready: Promise.resolve(),
            forEach: (cb: (f: unknown) => void) => {
              cb({ family: "KaTeX_Main", status: "loaded" });
              cb({ family: "Atkinson", status: "loaded" });
            },
          },
        },
        r,
      ),
    );
    expect(res).toBe("font-src verletzt");
  });

  it("reports lokal in a tafel when KaTeX and Atkinson are loaded without violation", async () => {
    const res = await new Promise((r) =>
      sonde.pruefeSchriften(
        { __TAFEL_DATEN__: null },
        {
          querySelector: () => ({}),
          fonts: {
            ready: Promise.resolve(),
            forEach: (cb: (f: unknown) => void) => {
              cb({ family: "KaTeX_Main", status: "loaded" });
              cb({ family: "Atkinson Hyperlegible Next", status: "loaded" });
            },
          },
        },
        r,
      ),
    );
    expect(res).toBe("lokal");
  });

  it("in an applet frame (frame.html): reports lokal when Atkinson font is loaded", async () => {
    const res = await new Promise((r) =>
      sonde.pruefeSchriften(
        { __APPLET_META__: {} },
        {
          fonts: {
            ready: Promise.resolve(),
            forEach: (cb: (f: unknown) => void) => {
              cb({ family: "Atkinson Hyperlegible Next", status: "loaded" });
            },
          },
        },
        r,
      ),
    );
    expect(res).toBe("lokal");
  });

  it("in an applet frame (frame.html): reports missing font when Atkinson is not loaded", async () => {
    const res = await new Promise((r) =>
      sonde.pruefeSchriften(
        { __APPLET_META__: {} },
        {
          fonts: {
            ready: Promise.resolve(),
            forEach: (cb: (f: unknown) => void) => {
              cb({ family: "OtherFont", status: "loaded" });
            },
          },
        },
        r,
      ),
    );
    expect(res).toBe("keine Atkinson-Schrift geladen");
  });

  it("in an applet frame: reports error when font-src violation occurred", async () => {
    const ev = new Event("securitypolicyviolation", { bubbles: true, cancelable: true });
    Object.assign(ev, { effectiveDirective: "font-src" });
    document.dispatchEvent(ev);
    const res = await new Promise((r) =>
      sonde.pruefeSchriften(
        { __APPLET_META__: {} },
        {
          fonts: {
            ready: Promise.resolve(),
            forEach: (cb: (f: unknown) => void) => {
              cb({ family: "Atkinson Hyperlegible Next", status: "loaded" });
            },
          },
        },
        r,
      ),
    );
    expect(res).toBe("font-src verletzt");
  });

  it("in an applet frame: reports error when a font has status error", async () => {
    const res = await new Promise((r) =>
      sonde.pruefeSchriften(
        { __APPLET_META__: {} },
        {
          fonts: {
            ready: Promise.resolve(),
            forEach: (cb: (f: unknown) => void) => {
              cb({ family: "Atkinson Hyperlegible Next", status: "error" });
            },
          },
        },
        r,
      ),
    );
    expect(res).toBe("Fehler beim Laden");
  });
});

describe("in the applet frame (happy-dom)", () => {
  const g = window as unknown as Record<string, unknown>;
  let gesendet: Msg[];
  let eltern: { postMessage: (n: Msg, o: string) => void };
  const listener: EventListener[] = [];

  function lade(code: string): void {
    const original = window.addEventListener.bind(window);
    window.addEventListener = ((typ: string, l: EventListener, o?: unknown) => {
      if (typ === "message") listener.push(l);
      original(typ, l, o as boolean);
    }) as typeof window.addEventListener;
    try {
      new Function(code)();
    } finally {
      window.addEventListener = original;
    }
  }

  const bericht = () =>
    vi.waitFor(() => {
      const b = gesendet.find((n) => n.typ === "ereignis" && n.name === "sandbox-sonde");
      if (!b) throw new Error("noch kein Bericht");
      return b.daten as Msg;
    });

  function init() {
    window.dispatchEvent(
      new MessageEvent("message", {
        data: { protokoll: 1, typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de" },
        source: eltern as unknown as Window,
      }),
    );
  }

  beforeEach(() => {
    document.body.innerHTML = "";
    gesendet = [];
    eltern = { postMessage: (n) => void gesendet.push(n) };
    for (const k of ["Kit", "LernSonde", "__APPLET_META__", "__TAURI_INTERNALS__", "ipc", "webkit"]) delete g[k];
    Object.defineProperty(window, "parent", { value: eltern, configurable: true });
  });
  afterEach(() => {
    for (const l of listener.splice(0)) window.removeEventListener("message", l);
    Object.defineProperty(window, "parent", { value: window, configurable: true });
  });

  it("without hardening (sonde-roh.html): reports what it finds and tries it", async () => {
    g.__TAURI_INTERNALS__ = { invoke: async () => "x" };
    lade(sondeCode);
    init();
    const b = await bericht();
    expect(b).toMatchObject({ gehaertet: false, gefunden: ["__TAURI_INTERNALS__"] });
    expect(b.einbruch).toEqual([{ weg: "invoke", ergebnis: "angekommen" }]);
    // No kit in sonde-roh.html, so no bereit either.
    expect(gesendet.some((n) => n.typ === "bereit")).toBe(false);
  });

  it("ignores messages that are not from the parent", async () => {
    lade(sondeCode);
    window.dispatchEvent(new MessageEvent("message", { data: { protokoll: 1, typ: "init" }, source: null }));
    await new Promise((r) => setTimeout(r, 50));
    expect(gesendet).toEqual([]);
  });

  // Last: haertung.js pins __LERN_HAERTUNG__ on the shared happy-dom window.
  it("hardened like frame.html: bereit, then a clean report after removing the globals", async () => {
    g.__TAURI_INTERNALS__ = { invoke: async () => "x" };
    g.webkit = { messageHandlers: {} };
    lade(haertungCode);
    g.__APPLET_META__ = meta;
    lade(kitCode);
    lade(sondeCode);
    init();
    const b = await bericht();
    expect(gesendet[0]).toMatchObject({ protokoll: 1, typ: "bereit", key: "sandbox-sonde" });
    expect(b).toMatchObject({ sonde: 3, gehaertet: true, gefunden: [], nicht_entfernbar: [], einbruch: [] });
    expect(b.geprueft).toEqual(GEPRUEFT);
    expect(typeof b.worker).toBe("string");
    expect(typeof b.verschachtelt_hinweis).toBe("string");
  });
});
