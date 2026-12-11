// The drawing kit of an explanation tile (public/applet/erklaer-bild.js, docs/format/erklaerkachel.md,
// "Zeichen-Baukasten `Bild`"), run in a fresh window per test after the Grundgerüst, as the frame
// page loads them. What needs a canvas and real layout (steps, parts, handles) is in
// erklaer-bild.browser.test.ts.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { parseAppletNachricht, type AppletNachricht } from "./protokoll";

const lies = (datei: string) => readFileSync(new URL(`../../public/applet/${datei}`, import.meta.url), "utf8");
const erklaerJs = lies("erklaer.js");
const bildJs = lies("erklaer-bild.js");

interface Zufall {
  gleich(): number;
  normal(): number;
}
interface Bild {
  zahl(wert: number, stellen?: number): string;
  zahlTex(wert: number, stellen?: number): string;
  zufall(start: number): Zufall;
  wahl(name: string, o: { titel?: string; stufen: string[]; wert?: number }, fn: (i: number) => void): void;
  stelle(werte: Record<string, number>): void;
  start(wo: string, o: object): unknown;
}

function kachel(html = "<p>x</p>", seite = "") {
  const win = new Window() as unknown as Window & { Bild: Bild; eval(code: string): unknown };
  const gesendet: AppletNachricht[] = [];
  win.postMessage = ((n: unknown) => {
    const p = parseAppletNachricht(n);
    if (p) gesendet.push(p);
  }) as never;
  win.document.body.innerHTML = html;
  win.eval(erklaerJs);
  win.eval(bildJs);
  if (seite) win.eval(seite);
  const innen = win.eval("window");
  let nr = 0;
  const befehl = (b: object) => {
    win.dispatchEvent(new win.MessageEvent("message", { source: innen, data: { protokoll: 1, typ: "befehl", nr: ++nr, befehl: b } }) as never);
    return gesendet.filter((n) => "nr" in n && n.nr === nr).at(-1);
  };
  return { win, doc: win.document as unknown as Document, Bild: win.Bild, gesendet, befehl };
}
// The microtask in which `Bild.wahl` writes the name over the frame's number.
const gleichDanach = () => new Promise((r) => setTimeout(r, 0));

describe("Bild", () => {
  it("is there only after the Grundgerüst, and the page cannot replace it", () => {
    const ohne = new Window() as unknown as Window & { Bild?: unknown; eval(code: string): unknown };
    ohne.eval(bildJs);
    expect(ohne.Bild).toBeUndefined();
    const { win, Bild } = kachel();
    try {
      win.eval("window.Bild = {}; Bild.zahl = function () { return 'x'; };");
    } catch {
      // strict code throws; either way the kit stays
    }
    expect(win.Bild).toBe(Bild);
    expect(Bild.zahl(1)).toBe("1,00");
  });
});

describe("Zahlen", () => {
  const { Bild } = kachel();

  it("writes German numbers: decimal comma, two places unless told, a real minus sign", () => {
    expect(Bild.zahl(1.5)).toBe("1,50");
    expect(Bild.zahl(3, 0)).toBe("3");
    expect(Bild.zahl(1234.567, 1)).toBe("1234,6");
    // Beyond 10^21 `toFixed` would answer "2.5e+30": mantissa and power of ten instead.
    expect(Bild.zahl(2.515e30)).toBe("2,5 · 10³⁰");
    expect(Bild.zahl(-9.99e21, 0)).toBe("−1,0 · 10²²");
    expect(Bild.zahlTex(2.515e30)).toBe("2{,}5\\cdot 10^{30}");
    expect(Bild.zahl(9.9e20, 0)).toBe("990000000000000000000");
    expect(Bild.zahl(-1.5, 1)).toBe("−1,5");
    expect(Bild.zahl(-1.5, 1)).not.toContain("-");
  });

  it("never writes minus zero, neither for −0 nor for a small negative number that rounds to 0", () => {
    expect(Bild.zahl(-0)).toBe("0,00");
    expect(Bild.zahl(-0.004)).toBe("0,00");
    expect(Bild.zahl(-0.4, 0)).toBe("0");
    expect(Bild.zahl(-0.006)).toBe("−0,01");
    expect(Bild.zahlTex(-0.004)).toBe("0{,}00");
  });

  it("writes a dash for a number that is none", () => {
    expect(Bild.zahl(NaN)).toBe("–");
    expect(Bild.zahl(Infinity, 1)).toBe("–");
  });

  // KaTeX sets "1,5" with a gap after the comma and knows the hyphen as its minus.
  it("braces the comma and takes the plain minus inside a formula", () => {
    expect(Bild.zahlTex(1.5)).toBe("1{,}50");
    expect(Bild.zahlTex(-1.5, 1)).toBe("-1{,}5");
    expect(Bild.zahlTex(-12, 0)).toBe("-12");
  });
});

describe("Zufall", () => {
  const { Bild } = kachel();
  const folge = (start: number, n = 20) => {
    const z = Bild.zufall(start);
    return Array.from({ length: n }, () => z.gleich());
  };

  it("gives the same run for the same start and another for another, so the probe sees what the learner sees", () => {
    expect(folge(7)).toEqual(folge(7));
    expect(folge(7)).not.toEqual(folge(8));
    const a = Bild.zufall(7);
    const b = Bild.zufall(7);
    expect([a.normal(), a.gleich(), a.normal()]).toEqual([b.normal(), b.gleich(), b.normal()]);
  });

  it("draws evenly from [0, 1) and normally around 0 with width 1", () => {
    const z = Bild.zufall(3);
    const gleich = Array.from({ length: 4000 }, () => z.gleich());
    expect(Math.min(...gleich)).toBeGreaterThanOrEqual(0);
    expect(Math.max(...gleich)).toBeLessThan(1);
    const mittel = (w: number[]) => w.reduce((a, b) => a + b, 0) / w.length;
    expect(mittel(gleich)).toBeCloseTo(0.5, 1);
    const normal = Array.from({ length: 4000 }, () => z.normal());
    expect(normal.every(Number.isFinite)).toBe(true);
    expect(mittel(normal)).toBeCloseTo(0, 1);
    expect(Math.sqrt(mittel(normal.map((x) => x * x)))).toBeCloseTo(1, 1);
  });

  it("takes start 0 as a start too", () => {
    expect(folge(0, 5).every((x) => x >= 0 && x < 1)).toBe(true);
    expect(new Set(folge(0, 5)).size).toBe(5);
  });
});

describe("Auswahl", () => {
  const SEITE = "window.gewaehlt = []; Bild.wahl('ansicht', { titel: 'Ansicht', stufen: ['Summe', 'Produkt', 'Wurzel'], wert: 1 }, function (i) { gewaehlt.push(i); });";
  const gewaehlt = (win: unknown) => (win as { gewaehlt: number[] }).gewaehlt;

  it("is a slider of the frame with one place per name, which shows the name instead of the number", async () => {
    const { win, doc } = kachel("<p>x</p>", SEITE);
    const zeile = doc.querySelector('[data-teil="regler-ansicht"]')!;
    const input = zeile.querySelector("input") as HTMLInputElement;
    expect([input.min, input.max, input.step, input.value]).toEqual(["0", "2", "1", "1"]);
    expect(zeile.querySelector(".erklaer-regler-titel")?.textContent).toBe("Ansicht");
    // Called at once with the start, as every slider of the frame.
    expect(gewaehlt(win)).toEqual([1]);
    await gleichDanach();
    expect(zeile.querySelector("output")?.textContent).toBe("Produkt");
  });

  it("is set by the tutor by number like every slider, and by the learner's hand", async () => {
    const { win, doc, befehl, gesendet } = kachel("<p>x</p>", SEITE);
    expect(befehl({ regler: { name: "ansicht", wert: 2 } })?.typ).toBe("getan");
    expect(gewaehlt(win)).toEqual([1, 2]);
    await gleichDanach();
    const zeile = doc.querySelector('[data-teil="regler-ansicht"]')!;
    expect(zeile.querySelector("output")?.textContent).toBe("Wurzel");
    // The tutor reads the place as a number (`stand`), whatever the learner reads.
    expect(gesendet.filter((n) => n.typ === "stand").at(-1)).toEqual({ typ: "stand", werte: { ansicht: 2 } });
    const input = zeile.querySelector("input") as HTMLInputElement;
    input.value = "0";
    input.dispatchEvent(new (win as unknown as { Event: typeof Event }).Event("input", { bubbles: true }));
    expect(gewaehlt(win)).toEqual([1, 2, 0]);
    await gleichDanach();
    expect(zeile.querySelector("output")?.textContent).toBe("Summe");
  });

  it("starts at the first name without a start, and needs two names", async () => {
    const { win, doc } = kachel("<p>x</p>", "window.gewaehlt = []; Bild.wahl('fall', { stufen: ['frei', 'fest'] }, function (i) { gewaehlt.push(i); });");
    expect(gewaehlt(win)).toEqual([0]);
    await gleichDanach();
    expect(doc.querySelector('[data-teil="regler-fall"] output')?.textContent).toBe("frei");
    expect(() => win.eval("Bild.wahl('eins', { stufen: ['nur'] }, function () {});")).toThrow(/mindestens zwei Stufen/);
    expect(() => win.eval("Bild.wahl('keins', undefined, function () {});")).toThrow(/mindestens zwei Stufen/);
  });
});

describe("fertige Einstellungen", () => {
  const SEITE = "window.w = {}; ['phi', 'a2'].forEach(function (n) { Erklaer.regler(n, { von: 0, bis: 360, wert: 0, schritt: 1 }, function (v) { w[n] = v; }); });";

  it("stelle sets sliders by name as if dragged: their functions run and the frame reports the values", () => {
    const { win, Bild, gesendet } = kachel("<p>x</p>", SEITE);
    Bild.stelle({ phi: 180, a2: 2, gibtsnicht: 1 });
    expect((win as unknown as { w: object }).w).toEqual({ phi: 180, a2: 2 });
    expect(gesendet.filter((n) => n.typ === "stand").at(-1)).toEqual({ typ: "stand", werte: { phi: 180, a2: 2 } });
  });

  it("a button with data-fall is such a setting, and a malformed one does nothing", () => {
    const html = `<button id="gut" data-fall='{"phi": 90}'><b id="innen">Viertel</b></button><button id="kaputt" data-fall="{phi: 90">kaputt</button>`;
    const { win, doc } = kachel(html, SEITE);
    const w = () => (win as unknown as { w: object }).w;
    doc.getElementById("kaputt")!.click();
    expect(w()).toEqual({ phi: 0, a2: 0 });
    // A click on something inside the button counts as one on the button.
    doc.getElementById("innen")!.click();
    expect(w()).toEqual({ phi: 90, a2: 0 });
  });
});

describe("Bild.start", () => {
  it("says what is missing instead of drawing nothing", () => {
    const { win } = kachel('<div><canvas id="bild"></canvas></div><p id="p"></p>');
    expect(() => win.eval("Bild.start('#fehlt', { zeichne: function () {} })")).toThrow(/braucht ein <canvas>/);
    expect(() => win.eval("Bild.start('#p', { zeichne: function () {} })")).toThrow(/braucht ein <canvas>/);
    expect(() => win.eval("Bild.start('#bild', {})")).toThrow(/braucht zeichne\(g, t, dt\)/);
  });
});
