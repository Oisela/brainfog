// @vitest-environment happy-dom
// The tafel ways of the release gate (0.7, Z6-T): each test tafel reaches the frame on the stage and as
// a tile and is read as `bereit`; a frame that never answers is reported, not passed. The real frame
// in the real webview runs in `scripts/sandbox-selbsttest.sh`.
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PROTOKOLL } from "./protokoll";
import { PROBEN_API, TAFEL_PROBEN, pruefeTafelWege } from "./tafel-proben";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = false;
vi.stubGlobal("IntersectionObserver", undefined);

// happy-dom loads no iframe page: a stand-in window that answers `init` like tafel-rahmen.js, or not.
let antwortet = true;
const inits: string[] = [];
const rahmenFenster = {
  postMessage(n: { typ: string }) {
    if (n.typ !== "init") return;
    inits.push(n.typ);
    if (!antwortet) return;
    queueMicrotask(() =>
      window.dispatchEvent(
        new MessageEvent("message", {
          origin: "null",
          source: rahmenFenster as unknown as MessageEventSource,
          data: { protokoll: PROTOKOLL, typ: "bereit", key: "k", version: 1, parameter: [], presets: [], messgroessen: [] },
        }),
      ),
    );
  },
};
const echt = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");

beforeEach(() => {
  antwortet = true;
  inits.length = 0;
  Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => rahmenFenster });
});
afterEach(() => {
  if (echt) Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", echt);
});

const ladeAlle = () => {
  // happy-dom fires no `load` for the frame page: the stand-in gets it from here.
  const t = setInterval(() => document.querySelectorAll("iframe").forEach((f) => f.dispatchEvent(new Event("load"))), 20);
  return () => clearInterval(t);
};

describe("Tafel-Wege des Release-Gates", () => {
  it("brings each of the three tafeln to bereit on the stage and as a tile", async () => {
    const stopp = ladeAlle();
    const wege = await pruefeTafelWege(2000).finally(stopp);
    expect(wege).toEqual(
      ["frei", "ohne-skript", "vorlage"].flatMap((n) => [
        { weg: `buehne/${n}`, zustand: "bereit" },
        { weg: `kachel/${n}`, zustand: "bereit" },
      ]),
    );
    expect(document.querySelector(".applet-rahmen")).toBeNull();
  });

  it("reports a frame that never answers instead of passing it", async () => {
    antwortet = false;
    const stopp = ladeAlle();
    const wege = await pruefeTafelWege(150).finally(stopp);
    expect(wege.map((w) => w.zustand)).toEqual(Array(6).fill("laedt"));
    expect(inits.length).toBeGreaterThan(0);
  });

  it("hands the script of a tafel with one, the data of the template, and nothing to the one without", async () => {
    expect(TAFEL_PROBEN.frei.skript).toMatch(/frei\.js/);
    expect(TAFEL_PROBEN["ohne-skript"].skript).toBeNull();
    expect(TAFEL_PROBEN.vorlage.daten).toMatchObject({ funktionen: [{ ausdruck: "a * sin(k * x)" }] });
    await expect(PROBEN_API.tafel("01X")).rejects.toContain("Keine Tafel");
  });

  it("uses tokens.css fallbacks in vorlage.js and resolves theme tokens on the frei.js canvas", () => {
    const vorlage = readFileSync("src/applet/tafel-proben/vorlage.js", "utf8");
    expect(vorlage).toContain("var(--accent, #4a5d4e)");
    expect(vorlage).toContain("var(--bad, #a3402f)");
    expect(vorlage).toContain("var(--muted, #5c636e)");
    expect(vorlage).not.toMatch(/#2563eb|#dc2626|#6b7280/i);

    const dunkel: Record<string, string> = {
      "--rule": "#3b4147",
      "--x1": "#9db7d8",
      "--muted": "#9ea5ae",
      "--due": "#dc9a70",
      "--ok": "#9cc7a3",
    };
    const farben = new Set<string>();
    const ctx = {
      globalAlpha: 1,
      lineWidth: 1,
      font: "",
      _stroke: "",
      _fill: "",
      get strokeStyle() { return this._stroke; },
      set strokeStyle(v: string) { this._stroke = v; farben.add(v); },
      get fillStyle() { return this._fill; },
      set fillStyle(v: string) { this._fill = v; farben.add(v); },
      setTransform() {}, clearRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, closePath() {},
      stroke() {}, fill() {}, setLineDash() {}, fillText() {}, save() {}, restore() {}, translate() {}, rotate() {},
    };
    const elems: Record<string, Record<string, unknown>> = {
      c: { clientWidth: 400, clientHeight: 300, width: 0, height: 0, style: {}, getContext: () => ctx, setPointerCapture() {} },
      k: { value: "2", oninput: null },
      kv: { textContent: "" },
      lv: { textContent: "" },
    };
    const getComputedStyleMock = vi.fn(() => ({ getPropertyValue: (n: string) => dunkel[n] ?? "" }));
    runInNewContext(readFileSync("src/applet/tafel-proben/frei.js", "utf8"), {
      document: { documentElement: {}, getElementById: (id: string) => elems[id] },
      getComputedStyle: getComputedStyleMock,
      addEventListener() {},
      requestAnimationFrame() {},
      devicePixelRatio: 1,
    });
    expect(getComputedStyleMock).toHaveBeenCalledTimes(1);
    for (const hex of Object.values(dunkel)) {
      expect(farben).toContain(hex);
    }
    expect(ctx.globalAlpha).toBe(1);
  });

  it("keeps frei.html canvas#c transparent in dark mode despite tafel-rahmen.css canvas ground", () => {
    const rahmenCss = readFileSync("src/applet/tafel-rahmen.css", "utf8");
    const freiHtml = readFileSync("src/applet/tafel-proben/frei.html", "utf8");
    const freiStyle = freiHtml.match(/<style>([\s\S]*?)<\/style>/)?.[1] ?? "";
    expect(freiStyle).toContain("canvas#c{background:transparent}");

    document.documentElement.dataset.theme = "dunkel";
    const sRahmen = document.createElement("style");
    sRahmen.textContent = `:root { --ink: #e6e8ea; }\n${rahmenCss}`;
    const sFrei = document.createElement("style");
    sFrei.textContent = freiStyle;
    document.head.append(sRahmen, sFrei);

    const freiCanvas = document.createElement("canvas");
    freiCanvas.id = "c";
    const fremdCanvas = document.createElement("canvas");
    document.body.append(freiCanvas, fremdCanvas);
    try {
      const freiBg = getComputedStyle(freiCanvas).backgroundColor;
      const fremdBg = getComputedStyle(fremdCanvas).backgroundColor;
      expect(freiBg).toMatch(/^(transparent|rgba\(0,\s*0,\s*0,\s*0\))$/);
      expect(fremdBg).not.toBe(freiBg);
    } finally {
      sRahmen.remove();
      sFrei.remove();
      freiCanvas.remove();
      fremdCanvas.remove();
      delete document.documentElement.dataset.theme;
    }
  });
});
