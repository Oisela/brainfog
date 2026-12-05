// @vitest-environment happy-dom
// The frame side of a tafel, run as the frame page runs it: `frame.js` puts markup and data in
// place, `tafel-rahmen.js` answers `init` with `bereit` (without it the host keeps the tafel
// invisible) and sets the formulas.
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { parseAppletNachricht } from "./protokoll";

const quelle = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const frameJs = quelle("../../public/applet/frame.js");
const tafelRahmenJs = quelle("./tafel-rahmen.js");
// Both are classic scripts of the frame page, run in the page's global scope.
const lauf = (code: string) => new Function(code)();

type Fenster = Window & {
  __TAFEL_DATEN__?: unknown;
  __APPLET_META__?: unknown;
  renderMathInElement?: unknown;
  __LERN_HAERTUNG__?: unknown;
};
const w = window as Fenster;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
  delete w.__TAFEL_DATEN__;
  delete w.__APPLET_META__;
  delete w.renderMathInElement;
  delete w.__LERN_HAERTUNG__;
  history.replaceState(null, "", "#");
});

// What haertung.js leaves on the window; a clean run by default.
function seite(daten: object, haertung: unknown = { nicht_entfernbar: [] }) {
  document.body.innerHTML = '<p id="rahmen">Rahmen</p>';
  w.__LERN_HAERTUNG__ = haertung;
  history.replaceState(null, "", `#${encodeURIComponent(JSON.stringify(daten))}`);
  lauf(frameJs);
}

describe("frame.js", () => {
  it("puts the markup of a tafel first in the page and its data on the window", () => {
    seite({ meta: { key: "T" }, html: '<p id="m">$x$</p>', daten: { wert: 1 }, stile: [], skripte: [] });
    expect(document.body.firstElementChild?.id).toBe("m");
    expect(document.getElementById("rahmen")).not.toBeNull();
    expect(w.__TAFEL_DATEN__).toEqual({ wert: 1 });
    expect(w.__APPLET_META__).toEqual({ key: "T" });
  });

  it("marks the page of a tile that must fit, and not another (AR1)", () => {
    seite({ meta: { key: "T" }, html: "<p>x</p>", einpassen: true, stile: [], skripte: [] });
    expect(document.documentElement.dataset.einpassen).toBe("1");
    delete document.documentElement.dataset.einpassen;
    seite({ meta: { key: "T" }, html: "<p>x</p>", stile: [], skripte: [] });
    expect(document.documentElement.dataset.einpassen).toBeUndefined();
  });

  it("gives a tafel without template null as data", () => {
    seite({ meta: { key: "T" }, html: "<p>x</p>", stile: [], skripte: [] });
    expect(w.__TAFEL_DATEN__).toBeNull();
  });

  it("takes the app's color world, and nothing it does not know", () => {
    seite({ meta: { key: "feder" }, farbwelt: "lichtbank", stile: [], skripte: [] });
    expect(document.documentElement.dataset.farbwelt).toBe("lichtbank");
    delete document.documentElement.dataset.farbwelt;
    seite({ meta: { key: "feder" }, farbwelt: '"><script>', stile: [], skripte: [] });
    expect(document.documentElement.dataset.farbwelt).toBeUndefined();
  });

  it("loads nothing when the hardening is missing or left something reachable", () => {
    const daten = { meta: { key: "feder" }, html: "<p>x</p>", stile: ["kit.css"], skripte: ["applet.js"] };
    const vorher = document.querySelectorAll("script, link").length;
    for (const haertung of [null, { nicht_entfernbar: ["__TAURI_INTERNALS__"] }]) {
      seite(daten, haertung);
      expect(document.querySelectorAll("script, link").length).toBe(vorher);
      expect(w.__APPLET_META__).toBeUndefined();
      expect(document.body.firstElementChild?.id).toBe("rahmen");
    }
  });

  it("on Windows loads with the known unremovable names, not with a foreign one (WN1)", () => {
    const daten = { meta: { key: "T" }, html: '<p id="m">x</p>', stile: [], skripte: [] };
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (Windows NT 10.0; Win64; x64) Edg/120");
    seite(daten, { nicht_entfernbar: ["__TAURI_INTERNALS__", "chrome.webview", "ipc"] });
    expect(document.body.firstElementChild?.id).toBe("m");
    document.body.innerHTML = "";
    seite(daten, { nicht_entfernbar: ["__TAURI_INTERNALS__", "fremd"] });
    expect(document.body.firstElementChild?.id).toBe("rahmen");
    ua.mockRestore();
  });

  it("on Linux still locks on __TAURI_INTERNALS__ (WN1)", () => {
    const ua = vi.spyOn(navigator, "userAgent", "get").mockReturnValue("Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/605.1.15");
    seite({ meta: { key: "T" }, html: '<p id="m">x</p>', stile: [], skripte: [] }, { nicht_entfernbar: ["__TAURI_INTERNALS__"] });
    expect(document.body.firstElementChild?.id).toBe("rahmen");
    ua.mockRestore();
  });

  it("leaves an applet page without markup and data", () => {
    seite({ meta: { key: "feder" }, stile: [], skripte: [] });
    expect(document.body.firstElementChild?.id).toBe("rahmen");
    expect(w.__TAFEL_DATEN__).toBeUndefined();
  });
});

describe("tafel-rahmen.js", () => {
  const init = (source: unknown) =>
    window.dispatchEvent(
      new MessageEvent("message", { source: source as Window, data: { protokoll: 1, typ: "init", farbschema: "hell" } }),
    );

  it("answers init from the host with bereit in the app's theme, and sets the formulas", () => {
    w.__APPLET_META__ = { key: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", version: 1 };
    const setzen = vi.fn();
    w.renderMathInElement = setzen;
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
    lauf(tafelRahmenJs);
    expect(setzen).toHaveBeenCalledWith(document.body, expect.objectContaining({ throwOnError: false }));

    init(window.parent);
    expect(document.documentElement.dataset.theme).toBe("hell");
    expect(post).toHaveBeenCalledTimes(1);
    const [nachricht, ziel] = post.mock.calls[0];
    expect(ziel).toBe("*");
    // The host's own parser takes it, so AppletRahmen shows the tafel.
    expect(parseAppletNachricht(nachricht)).toEqual({
      typ: "bereit",
      key: "01JC8Z5Q6V3T9X0M2K4N7R8S1A",
      version: 1,
      parameter: [],
      presets: [],
      messgroessen: [],
    });
  });

  it("ignores init from anyone but the host", () => {
    w.__APPLET_META__ = { key: "T", version: 1 };
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
    lauf(tafelRahmenJs);
    init(null);
    expect(post).not.toHaveBeenCalled();
  });
});

describe("tafel-rahmen.js Tasten", () => {
  it("gibt Esc und Alt+T an die App weiter, Esc nicht, wenn die Seite es selbst nimmt", () => {
    vi.useFakeTimers();
    w.__APPLET_META__ = { key: "T", version: 1 };
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
    lauf(tafelRahmenJs);
    const taste = (init: KeyboardEventInit, seiteNimmt = false) => {
      const e = new KeyboardEvent("keydown", { ...init, bubbles: true, cancelable: true });
      if (seiteNimmt) e.preventDefault();
      document.body.dispatchEvent(e);
      vi.runAllTimers();
      return e;
    };
    const weiter = () => post.mock.calls.map(([n]) => parseAppletNachricht(n)).filter((n) => n?.typ === "taste");
    taste({ key: "Escape" });
    expect(weiter().at(-1)).toEqual({ typ: "taste", taste: "Escape" });
    const vorher = weiter().length;
    taste({ key: "Escape" }, true);
    taste({ key: "Escape", shiftKey: true });
    taste({ key: "ArrowRight" });
    expect(weiter()).toHaveLength(vorher);
    const altT = taste({ key: "t", altKey: true });
    expect(weiter().at(-1)).toEqual({ typ: "taste", taste: "Alt+T" });
    expect(altT.defaultPrevented).toBe(true);
    vi.useRealTimers();
  });
});

describe("tafel-rahmen.js bild (BUEHNE-8)", () => {
  const bild = (source: unknown) =>
    window.dispatchEvent(new MessageEvent("message", { source: source as Window, data: { protokoll: 1, typ: "bild", nr: 4 } }));

  it("answers with the whole visible page at the frame's width, not only its largest drawing (L2, 1. 12.)", () => {
    // Lernstunde 1. 12.: the tutor got only the largest svg and missed text over it and what the
    // half window cut off. Now the page as the learner sees it: everything, at the frame's size.
    document.head.innerHTML = "<style>p { color: red } .feld { stroke: blue }</style>";
    document.body.innerHTML =
      '<p id="text">Ansatz</p><svg id="klein"><circle id="kreis"></circle><circle class="feld" id="strich"></circle></svg><canvas id="gross" width="4" height="2"></canvas><input id="regler" type="range" value="1"><input id="haken" type="checkbox"><textarea id="notiz"></textarea><select id="wahl"><option>a</option><option>b</option></select><script>1</script>';
    (document.getElementById("regler") as HTMLInputElement).value = "7";
    (document.getElementById("haken") as HTMLInputElement).checked = true;
    (document.getElementById("notiz") as HTMLTextAreaElement).value = "F = ma";
    (document.getElementById("wahl") as HTMLSelectElement).selectedIndex = 1;
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,LEINWAND");
    const png = vi.fn((_el: Element, _b: number, _h: number, _g: string, fertig: (p: string) => void) => fertig("data:image/png;base64,iVBOR"));
    (w as unknown as { Kit: unknown }).Kit = { png };
    const post = vi.spyOn(window, "postMessage").mockImplementation(() => {});
    lauf(tafelRahmenJs);
    bild(null);
    expect(post).not.toHaveBeenCalled();
    bild(window.parent);
    const [svg, breite, hoehe] = png.mock.calls[0] as unknown as [SVGSVGElement, number, number];
    expect([breite, hoehe]).toEqual([window.innerWidth, window.innerHeight]);
    // Only the part on screen: the view box is the window at its scroll position.
    expect(svg.getAttribute("viewBox")).toBe(`${window.scrollX} ${window.scrollY} ${window.innerWidth} ${window.innerHeight}`);
    const seite = svg.querySelector("foreignObject")!;
    expect(seite.querySelector("#text")?.textContent).toBe("Ansatz");
    expect(seite.querySelector("#klein")).not.toBeNull();
    // The frame's style sheets do not load in a picture: the copy carries the computed style.
    expect((seite.querySelector("#text") as HTMLElement).style.color).toBe("red");
    // Only what differs, or a drawing of 2000 strokes misses the tutor's 5 s (review #1051, Muss 1).
    expect((seite.querySelector("#strich") as SVGElement).style.stroke).toBe("blue");
    expect(seite.querySelector("#kreis")?.getAttribute("style")).toBe("");
    expect(document.documentElement.lastElementChild).toBe(document.body);
    // A clone has no pixels of a canvas, nor the live value of a slider, nor may it run scripts.
    expect(seite.querySelector("canvas")).toBeNull();
    expect(seite.querySelector("img")?.getAttribute("src")).toBe("data:image/png;base64,LEINWAND");
    expect(seite.querySelector("#regler")?.getAttribute("value")).toBe("7");
    expect(seite.querySelector("#haken")?.hasAttribute("checked")).toBe(true);
    expect(seite.querySelector("#notiz")?.textContent).toBe("F = ma");
    expect([...seite.querySelectorAll("option")].map((o) => o.hasAttribute("selected"))).toEqual([false, true]);
    expect(seite.querySelector("script")).toBeNull();
    // The page itself stays as it was.
    expect(document.getElementById("gross")?.tagName).toBe("CANVAS");
    expect(parseAppletNachricht(post.mock.calls[0][0])).toEqual({ typ: "bild", nr: 4, png: "data:image/png;base64,iVBOR" });
    // A page on the kit answers itself. (Listeners of the tests above answer too: count from here.)
    const bisher = post.mock.calls.length;
    document.body.insertAdjacentHTML("beforeend", '<div class="kit"></div>');
    bild(window.parent);
    expect(post).toHaveBeenCalledTimes(bisher);
    document.head.innerHTML = "";
    delete (w as unknown as { Kit?: unknown }).Kit;
  });
});

describe("tafel-rahmen.js einpassen (0.8.9, R3)", () => {
  const bild = () => new Promise<void>((fertig) => requestAnimationFrame(() => fertig()));
  it("draws a page wider than its frame smaller to the frame's width, cut nowhere, and again when the frame changes", async () => {
    // Test 29. 11.: the slider "Liniendichte" ran out of the tile on both sides.
    document.body.innerHTML = '<div id="regler"></div><p id="weg"></p>';
    const breite = window.innerWidth;
    const lage: Record<string, [number, number]> = { regler: [-100, breite + 100], weg: [-9999, -9000] };
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const [left, right] = lage[this.id] ?? [0, 0];
      return { left, right, width: right - left, height: right > left ? 20 : 0 } as DOMRect;
    });
    lauf(tafelRahmenJs);
    await bild();
    // What lies wholly outside (a hidden helper) is cut by nothing and counts for nothing.
    expect(Number(document.body.style.getPropertyValue("zoom"))).toBeCloseTo(breite / (breite + 200));
    // The tile got wider: the page fits, and is drawn at its size again.
    lage.regler = [10, breite - 10];
    window.dispatchEvent(new Event("resize"));
    await bild();
    expect(document.body.style.getPropertyValue("zoom")).toBe("");
  });

  describe("in a tile on the board (AR1)", () => {
    // A tile cannot scroll, so the page is drawn smaller until it shows whole. `kachel` sets the
    // tile's size; a fixed page keeps its pixels (1000 x 600), a responsive one follows the tile.
    function kachel(breite: number, hoehe: number, seite: [number, number] | "folgt", einpassen = true) {
      document.body.innerHTML = '<div id="seite"><button id="knopf"></button></div>';
      if (einpassen) document.documentElement.dataset.einpassen = "1";
      Object.defineProperty(window, "innerWidth", { value: breite, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: hoehe, configurable: true });
      const [b, h] = seite === "folgt" ? [breite, hoehe] : seite;
      vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
        const [right, bottom] = this.id ? [b, h] : [0, 0];
        return { left: 0, right, top: 0, bottom, width: right, height: bottom } as DOMRect;
      });
      lauf(tafelRahmenJs);
    }
    afterEach(() => delete document.documentElement.dataset.einpassen);
    const zoom = () => document.body.style.getPropertyValue("zoom");

    it("fits a page of fixed size in a small tile, in width and in height", async () => {
      kachel(500, 400, [1000, 600]);
      await bild();
      // Width would allow 0.5, height only 400 / 600: the smaller one wins, so nothing is cut below.
      expect(Number(zoom())).toBeCloseTo(0.5);
      kachel(1500, 300, [1000, 600]);
      await bild();
      expect(Number(zoom())).toBeCloseTo(0.5);
    });

    it("does not shrink a page below half: it scrolls instead", async () => {
      kachel(1500, 100, [1000, 600]);
      await bild();
      expect(Number(zoom())).toBeCloseTo(0.5);
    });

    it("leaves a fixed page at its size in a tile that is large enough", async () => {
      kachel(2000, 1200, [1000, 600]);
      await bild();
      expect(zoom()).toBe("");
    });

    it("leaves a responsive page alone, small or large", async () => {
      kachel(500, 300, "folgt");
      await bild();
      expect(zoom()).toBe("");
      kachel(2000, 1200, "folgt");
      await bild();
      expect(zoom()).toBe("");
    });

    it("does not fit the height outside a tile: the page scrolls there", async () => {
      kachel(1500, 300, [1000, 600], false);
      await bild();
      expect(zoom()).toBe("");
    });
  });

  it("leaves a page that scrolls sideways itself at its size, and does not measure again for text", async () => {
    // The whiteboard template: a board of at least 480 px in a box that scrolls (tafeln.md: under 480 px
    // it scrolls instead of making the writing smaller than 12 px).
    document.body.innerHTML = '<div id="rolle" style="overflow-x: auto"><div id="brett"><p id="wert">E = 1</p></div></div>';
    const breite = window.innerWidth;
    const lage: Record<string, [number, number]> = { rolle: [0, breite], brett: [0, breite + 80], wert: [0, breite + 80] };
    const messe = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      const [left, right] = lage[this.id] ?? [0, 0];
      return { left, right, width: right - left, height: 20 } as DOMRect;
    });
    lauf(tafelRahmenJs);
    await bild();
    expect(document.body.style.getPropertyValue("zoom")).toBe("");
    // A simulation writes its value in every frame: no new measuring of the whole page.
    messe.mockClear();
    document.getElementById("wert")!.textContent = "E = 2";
    await bild();
    await bild();
    expect(messe).not.toHaveBeenCalled();
    // Nor when it builds its drawing anew in every frame: inside an svg nothing is measured (review #941, Kann 1).
    document.body.insertAdjacentHTML("beforeend", '<svg id="sim"><g></g></svg>');
    await bild();
    await bild();
    messe.mockClear();
    const sim = document.getElementById("sim")!;
    sim.replaceChildren(document.createElementNS("http://www.w3.org/2000/svg", "circle"));
    sim.firstElementChild!.append(document.createElementNS("http://www.w3.org/2000/svg", "title"));
    await bild();
    await bild();
    expect(messe).not.toHaveBeenCalled();
    // A new part of the page is measured.
    document.body.append(document.createElement("div"));
    await bild();
    await bild();
    expect(messe).toHaveBeenCalled();
  });
});

describe("tafel-rahmen.css", () => {
  it("keeps the app's ground under a page that brings a white one, and gives sliders a size (test Z1)", () => {
    const stil = document.createElement("style");
    // The base first (frame.js puts it in the head), the page's own style after it.
    stil.textContent = ":root { --paper: rgb(20, 24, 21); }" + quelle("./tafel-rahmen.css") + "body { background: rgb(255, 255, 255); }";
    document.head.appendChild(stil);
    document.body.innerHTML = '<input type="range" id="r"><input type="checkbox" id="c">';
    try {
      expect(getComputedStyle(document.body).backgroundColor).toBe("rgb(20, 24, 21)");
      // Z1b: still small at 160.
      expect(getComputedStyle(document.getElementById("r")!).minWidth).toBe("220px");
      expect(getComputedStyle(document.getElementById("r")!).minHeight).toBe("32px");
      // A checkbox keeps its own size.
      expect(getComputedStyle(document.getElementById("c")!).minHeight).not.toBe("32px");
    } finally {
      stil.remove();
    }
  });

  it("lays a light ground under a canvas in the dark theme and leaves its colours as drawn (test Z1b, #567)", () => {
    const stil = document.createElement("style");
    stil.textContent = ":root { --ink: rgb(229, 230, 227); }" + quelle("./tafel-rahmen.css");
    document.head.appendChild(stil);
    // A new canvas each time: the computed style is not looked up again for the old one.
    const canvas = (theme: string) => {
      document.documentElement.dataset.theme = theme;
      document.body.innerHTML = '<canvas id="c"></canvas>';
      return getComputedStyle(document.getElementById("c")!);
    };
    try {
      // No filter: intensity and sign coded in brightness stay right.
      expect(canvas("dunkel").filter).toBe("");
      expect(canvas("dunkel").backgroundColor).toBe("rgb(229, 230, 227)");
      expect(canvas("hell").backgroundColor).not.toBe("rgb(229, 230, 227)");
      // The kit's canvas lies on the kit's own sheet and draws with the theme's ink (#567, Runde 2).
      document.documentElement.dataset.theme = "dunkel";
      document.body.innerHTML = '<div class="kit-zeichnung"><canvas id="k"></canvas></div>';
      expect(getComputedStyle(document.getElementById("k")!).backgroundColor).not.toBe("rgb(229, 230, 227)");
    } finally {
      stil.remove();
      delete document.documentElement.dataset.theme;
    }
  });
});
