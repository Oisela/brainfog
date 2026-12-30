// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testFeder } from "../test-applet";
import kitCode from "./applet-kit.js?raw";

/**
 * Tests the real `applet-kit.js` against a fake parent window: protocol messages go in as
 * `message` events whose `source` is the fake parent, everything the kit posts is recorded.
 */
const T_PRESETS = Object.keys(testFeder.meta.presets);

type Msg = Record<string, unknown>;
let gesendet: Msg[];
let eltern: { postMessage: (n: Msg, o: string) => void };

// The kit registers window listeners per start; drop them so tests do not hear each other.
const listener: [string, EventListener][] = [];

function startKit(meta: unknown = testFeder.meta, extra: Record<string, unknown> = {}): void {
  // A second start in the same test (Kit 2 tests with their own meta) replaces the first kit.
  for (const [typ, l] of listener.splice(0)) window.removeEventListener(typ, l);
  document.body.innerHTML = "";
  const original = window.addEventListener.bind(window);
  window.addEventListener = ((typ: string, l: EventListener, o?: unknown) => {
    if (typ === "message" || typ === "keydown") listener.push([typ, l]);
    original(typ, l, o as boolean);
  }) as typeof window.addEventListener;
  delete (window as unknown as Record<string, unknown>).Kit;
  (window as unknown as Record<string, unknown>).__APPLET_META__ = meta;
  new Function(kitCode)();
  (window as unknown as { Kit: { start: (o: unknown) => void } }).Kit.start({
    messgroessen: {
      T: (w: Record<string, number>) => 2 * Math.PI * Math.sqrt(w.m / w.D),
      omega: (w: Record<string, number>) => Math.sqrt(w.D / w.m),
    },
    zeichne() {},
    ...extra,
  });
}

function vomHost(daten: Msg, quelle: unknown = eltern): void {
  window.dispatchEvent(new MessageEvent("message", { data: { protokoll: 1, ...daten }, source: quelle as Window }));
}

const regler = () => [...document.querySelectorAll<HTMLInputElement>(".kit-zeile input")];
// Each control row names its parameter (Kit 2 can leave parameters out or show segments).
const eingabe = (n: string) => document.querySelector<HTMLInputElement>(`.kit-zeile[data-param="${n}"] input`)!;
const wertVon = (n: string) => Number(eingabe(n).value);
const knoepfe = () => [...document.querySelectorAll<HTMLButtonElement>(".kit-presets button")];
const knopf = (preset: string) => knoepfe()[T_PRESETS.indexOf(preset)];
const werte = () => [...document.querySelectorAll(".kit-wert dd")].map((d) => d.textContent ?? "");
const wertMeldungen = () => gesendet.filter((m) => m.typ === "wert");

function ziehe(n: string, wert: number): void {
  const e = eingabe(n);
  e.value = String(wert);
  e.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(() => {
  vi.useFakeTimers();
  gesendet = [];
  eltern = { postMessage: (n) => void gesendet.push(n) };
  Object.defineProperty(window, "parent", { value: eltern, configurable: true });
  startKit();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  for (const [typ, l] of listener.splice(0)) window.removeEventListener(typ, l);
});

describe("init", () => {
  it("answers with bereit from meta.json and then one wert per quantity without nr", () => {
    vomHost({ typ: "init", stufe: "C", farbschema: "hell", sprache: "de" });
    expect(gesendet[0]).toEqual({
      protokoll: 1,
      typ: "bereit",
      key: "test-feder",
      version: 1,
      parameter: ["A", "D", "m"],
      presets: T_PRESETS,
      messgroessen: ["T", "omega"],
    });
    const w = wertMeldungen();
    expect(w.map((m) => m.name)).toEqual(["T", "omega"]);
    expect(w.every((m) => !("nr" in m))).toBe(true);
    expect(w[0].wert).toBeCloseTo(Math.PI, 6);
    expect(document.documentElement.dataset.theme).toBe("hell");
  });

  it("ignores messages from any window but the parent, and other protocol versions", () => {
    vomHost({ typ: "init", farbschema: "hell" }, {});
    vomHost({ typ: "init", protokoll: 2 });
    expect(gesendet).toEqual([]);
  });
});

describe("szene", () => {
  beforeEach(() => vomHost({ typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de" }));

  it("replaces fest completely: a szene without fest frees everything", () => {
    vomHost({ typ: "szene", nr: 1, fest: ["m", "D"] });
    expect(eingabe("m").disabled).toBe(true);
    expect(eingabe("D").disabled).toBe(true);
    expect(eingabe("A").disabled).toBe(false);
    vomHost({ typ: "szene", nr: 2, fest: ["A"] });
    expect(eingabe("m").disabled).toBe(false);
    expect(eingabe("A").disabled).toBe(true);
    vomHost({ typ: "szene", nr: 3 });
    expect(regler().every((r) => !r.disabled)).toBe(true);
  });

  it("applies the preset first and lets parameter override it", () => {
    vomHost({ typ: "szene", nr: 1, preset: "masse-x4", parameter: { m: 2.5 } });
    expect(wertVon("m")).toBe(2.5); // preset says 4
    expect(wertVon("D")).toBe(4);
  });

  it("keeps parameters that are not named", () => {
    vomHost({ typ: "szene", nr: 1, parameter: { D: 8 } });
    vomHost({ typ: "szene", nr: 2, parameter: { m: 2 } });
    expect(wertVon("D")).toBe(8);
    expect(wertVon("m")).toBe(2);
    expect(wertVon("A")).toBe(0.1);
  });

  it("clamps to the range and ignores unknown names", () => {
    vomHost({ typ: "szene", nr: 1, parameter: { m: 1000, gibtsnicht: 3 } });
    expect(wertVon("m")).toBe(8);
  });

  it("answers with one wert per quantity carrying its nr", () => {
    gesendet = [];
    vomHost({ typ: "szene", nr: 7, parameter: { m: 4 } });
    const w = wertMeldungen();
    expect(w.map((m) => [m.name, m.nr])).toEqual([["T", 7], ["omega", 7]]);
    expect(w[0].wert).toBeCloseTo(2 * Math.PI, 6);
  });
});

describe("preset", () => {
  beforeEach(() => vomHost({ typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de" }));

  it("answers with wert and nr", () => {
    gesendet = [];
    vomHost({ typ: "preset", name: "masse-x4", nr: 5 });
    expect(wertMeldungen().map((m) => [m.name, m.nr])).toEqual([["T", 5], ["omega", 5]]);
    expect(wertVon("m")).toBe(4);
  });

  it("an unknown preset changes neither state nor nr and gets no answer", () => {
    vomHost({ typ: "preset", name: "masse-x4", nr: 5 });
    gesendet = [];
    vomHost({ typ: "preset", name: "gibtsnicht", nr: 6 });
    vomHost({ typ: "preset", name: "grundzustand" }); // no nr
    expect(gesendet).toEqual([]);
    expect(wertVon("m")).toBe(4);
    // A later measurement still carries the last processed nr, 5.
    vi.useFakeTimers();
    vi.advanceTimersByTime(1000);
    ziehe("m", 2);
    vi.advanceTimersByTime(200);
    expect(wertMeldungen().every((m) => m.nr === 5)).toBe(true);
    expect(wertMeldungen().length).toBeGreaterThan(0);
  });

  it("the protocol preset sets fest parameters too", () => {
    vomHost({ typ: "szene", nr: 1, fest: ["m"] });
    vomHost({ typ: "preset", name: "masse-x4", nr: 2 });
    expect(wertVon("m")).toBe(4);
    expect(eingabe("m").disabled).toBe(true); // and does not touch fest
  });

  it("the learner's preset button leaves fest parameters alone", () => {
    vomHost({ typ: "szene", nr: 1, parameter: { m: 2, D: 8 }, fest: ["m"] });
    knopf("masse-x4").click();
    expect(wertVon("m")).toBe(2); // fest, preset would say 4
    expect(wertVon("D")).toBe(4); // not fest, preset applies
    expect(gesendet.at(-1)).toEqual({
      protokoll: 1,
      typ: "ereignis",
      name: "preset",
      daten: { name: "masse-x4" },
    });
  });

  it("the preset button applies everything when nothing is fest", () => {
    knopf("masse-x4").click();
    expect(wertVon("m")).toBe(4);
  });
});

describe("sperre", () => {
  beforeEach(() => vomHost({ typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de" }));

  it("hides the live values and disables controls and buttons", () => {
    expect(werte()[0]).toMatch(/3,142/);
    vomHost({ typ: "sperre", aktiv: true });
    expect(werte()).toEqual(["?", "?"]);
    expect(regler().every((r) => r.disabled)).toBe(true);
    expect(knoepfe().every((b) => b.disabled)).toBe(true);
    // Locked controls do not react to the learner.
    ziehe("m", 4);
    expect(wertVon("m")).toBe(4); // the DOM value moved, ...
    expect(gesendet.filter((m) => m.typ === "ereignis")).toEqual([]);
  });

  it("the lock does not move the state: unlocking shows values again", () => {
    vomHost({ typ: "szene", nr: 1, parameter: { m: 4 }, fest: ["D"] });
    vomHost({ typ: "sperre", aktiv: true });
    vomHost({ typ: "sperre", aktiv: false });
    expect(werte()[0]).toMatch(/6,283/);
    expect(eingabe("D").disabled).toBe(true); // fest survives the lock
    expect(eingabe("m").disabled).toBe(false);
    expect(knoepfe().every((b) => !b.disabled)).toBe(true);
  });

  it("keeps reporting values while locked (the host measures a wette)", () => {
    vomHost({ typ: "sperre", aktiv: true });
    gesendet = [];
    vomHost({ typ: "preset", name: "masse-x4", nr: 2 });
    expect(wertMeldungen().map((m) => m.nr)).toEqual([2, 2]);
  });
});

describe("ausblenden", () => {
  beforeEach(() => vomHost({ typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de" }));

  it("replaces the previous list and [] shows everything", () => {
    const wurzel = () => document.querySelector<HTMLElement>(".kit")!;
    vomHost({ typ: "ausblenden", teile: ["regler", "werte"] });
    expect(wurzel().dataset.regler).toBe("aus");
    expect(wurzel().dataset.werte).toBe("aus");
    expect(werte()).toEqual(["?", "?"]); // not even rendered invisibly
    vomHost({ typ: "ausblenden", teile: ["werte"] });
    expect(wurzel().dataset.regler).toBe("an");
    vomHost({ typ: "ausblenden", teile: [] });
    expect(wurzel().dataset.werte).toBe("an");
    expect(werte()[0]).toMatch(/3,142/);
  });
});

describe("learner input", () => {
  it("reports changes as wert with the last nr, at most about 10 times per second", () => {
    vi.useFakeTimers();
    vomHost({ typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de" });
    vomHost({ typ: "szene", nr: 3, parameter: { m: 1 } });
    vi.advanceTimersByTime(500);
    gesendet = [];
    for (const m of [2, 3, 4]) ziehe("m", m);
    expect(wertMeldungen().length).toBe(2); // leading edge: T and omega at once
    vi.advanceTimersByTime(100);
    const w = wertMeldungen();
    expect(w.length).toBe(4); // trailing edge: the last value of the burst arrives
    expect(w.every((m) => m.nr === 3)).toBe(true);
    expect(w[2].wert).toBeCloseTo(2 * Math.PI, 6); // m = 4
  });

  it("logs a regler event on release, not on every step", () => {
    vomHost({ typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de" });
    ziehe("m", 2);
    expect(gesendet.filter((m) => m.typ === "ereignis")).toEqual([]);
    eingabe("m").dispatchEvent(new Event("change", { bubbles: true }));
    expect(gesendet.at(-1)).toEqual({
      protokoll: 1,
      typ: "ereignis",
      name: "regler",
      daten: { name: "m", wert: 2 },
    });
  });
});

/* ---- Kit 2: frame with header, tabs, time, groups, segments ---- */

// test-feder plus everything Kit 2 reads from meta.json.
function meta2(): Record<string, unknown> {
  const m = JSON.parse(JSON.stringify(testFeder.meta));
  m.parameter.A.regler = false;
  m.parameter.m.optionen = [
    { wert: 1, titel: "leicht" },
    { wert: 4, titel: "schwer" },
  ];
  m.parameter.D.titel = "Federkonstante $D$";
  m.parameter.D.hinweis = "Steifer heißt $\\omega$ größer.";
  m.gruppen = [{ titel: "Die Feder", parameter: ["D", "m"] }];
  m.theorie = "**Modell.** $\\omega = \\sqrt{D/m}$, also\n\n$$T = \\frac{2\\pi}{\\omega}$$\n\n- Grenzfall $m \\to 0$";
  m.info = "Quelle: Skript.";
  return m;
}
const zeile = (n: string) => document.querySelector<HTMLElement>(`.kit-zeile[data-param="${n}"]`);
const segment = (n: string, wert: number) =>
  zeile(n)!.querySelector<HTMLButtonElement>(`button[data-wert="${wert}"]`)!;
const reiter = (k: string) => document.getElementById(`kit-reiter-${k}`) as HTMLButtonElement | null;
const flaeche = (k: string) => document.getElementById(`kit-flaeche-${k}`) as HTMLElement;
const reset = () => document.querySelector<HTMLButtonElement>('.kit-knopf[aria-label="Zurücksetzen"]')!;

describe("Kit 2: controls from meta.json", () => {
  beforeEach(() => {
    startKit(meta2());
    vomHost({ typ: "init", stufe: "C", farbschema: "hell", sprache: "de" });
  });

  it("leaves out regler: false, but scenes still set it and bereit names it", () => {
    expect(zeile("A")).toBeNull();
    gesendet = [];
    vomHost({ typ: "szene", nr: 1, parameter: { A: 0.3 } });
    expect(wertMeldungen().length).toBe(2);
    vomHost({ typ: "init", farbschema: "hell" });
    expect(gesendet.find((m) => m.typ === "bereit")!.parameter).toEqual(["A", "D", "m"]);
  });

  it("puts groups first, with a heading, in the given order", () => {
    const koepfe = [...document.querySelectorAll(".kit-gruppe")].map((h) => h.textContent);
    expect(koepfe[0]).toBe("Die Feder");
    const reihe = [...document.querySelectorAll<HTMLElement>(".kit-zeile[data-param]")].map((z) => z.dataset.param);
    expect(reihe).toEqual(["D", "m"]);
  });

  it("shows optionen as segment buttons that set the value and log a regler event", () => {
    expect(zeile("m")!.dataset.art).toBe("segmente");
    expect(segment("m", 1).getAttribute("aria-pressed")).toBe("true");
    gesendet = [];
    segment("m", 4).click();
    expect(segment("m", 4).getAttribute("aria-pressed")).toBe("true");
    expect(werte()[0]).toMatch(/6,283/);
    expect(gesendet.at(-1)).toEqual({ protokoll: 1, typ: "ereignis", name: "regler", daten: { name: "m", wert: 4 } });
  });

  it("presses the nearest option for a value between them, and fest disables the buttons", () => {
    vomHost({ typ: "szene", nr: 1, parameter: { m: 3 }, fest: ["m"] });
    expect(segment("m", 4).getAttribute("aria-pressed")).toBe("true");
    expect(segment("m", 1).disabled).toBe(true);
    segment("m", 1).click();
    expect(werte()[0]).toMatch(/5,441/); // still m = 3
  });

  it("sets $…$ in titles and hints as formulas, without raw dollars", () => {
    const d = zeile("D")!;
    expect(d.querySelector(".kx")).not.toBeNull();
    expect(d.textContent).not.toMatch(/[$\\]/);
    expect(d.querySelector(".kit-hinweis")!.textContent).toContain("ω");
  });
});

describe("Kit 2: header, tabs and reset", () => {
  beforeEach(() => {
    startKit(meta2());
    vomHost({ typ: "init", stufe: "C", farbschema: "hell", sprache: "de" });
  });

  it("has tabs only for the texts that exist, and renders theory with formulas", () => {
    expect(reiter("diagramm")!.getAttribute("aria-selected")).toBe("true");
    reiter("theorie")!.click();
    expect(flaeche("theorie").hidden).toBe(false);
    expect(flaeche("diagramm").hidden).toBe(true);
    const text = flaeche("theorie");
    expect(text.querySelector("strong")!.textContent).toBe("Modell.");
    expect(text.querySelector(".kx-block .kx-bruch")).not.toBeNull();
    expect(text.querySelector("ul li .kx")).not.toBeNull();
    expect(text.textContent).not.toMatch(/[$\\]/);
    expect(gesendet.at(-1)).toEqual({ protokoll: 1, typ: "ereignis", name: "reiter", daten: { name: "theorie" } });
  });

  // The hover rule outweighs the selected one: on the selected tab it would set ink on ink.
  it("changes the color on hover only for tabs that are neither selected nor disabled", () => {
    const css = readFileSync("src/applet/kit/applet-kit.css", "utf8");
    const hover = [...css.matchAll(/^(\.kit-reiter button\S*:hover\S*) \{/gm)].map((m) => m[1].replace(":hover", ""));
    expect(hover).toHaveLength(1);
    reiter("info")!.disabled = true;
    expect(["diagramm", "theorie", "info"].filter((k) => reiter(k)!.matches(hover[0]))).toEqual(["theorie"]);
  });

  it("closes theory while a wette is locked or the values are hidden", () => {
    reiter("theorie")!.click();
    vomHost({ typ: "sperre", aktiv: true });
    expect(reiter("theorie")!.disabled).toBe(true);
    expect(flaeche("diagramm").hidden).toBe(false);
    vomHost({ typ: "sperre", aktiv: false });
    vomHost({ typ: "ausblenden", teile: ["werte"] });
    expect(reiter("theorie")!.disabled).toBe(true);
    vomHost({ typ: "ausblenden", teile: [] });
    expect(reiter("theorie")!.disabled).toBe(false);
    expect(reiter("info")!.disabled).toBe(false);
  });

  it("reset returns to the last szene, not to the standard values, and leaves fest alone", () => {
    vomHost({ typ: "szene", nr: 1, parameter: { D: 8, m: 4 }, fest: ["m"] });
    ziehe("D", 12);
    gesendet = [];
    reset().click();
    expect(wertVon("D")).toBe(8);
    expect(werte()[0]).toMatch(/4,443/); // 2π·√(4/8)
    expect(gesendet.some((m) => m.typ === "ereignis" && m.name === "zuruecksetzen")).toBe(true);
  });

  it("locks reset during a wette and while the controls are hidden", () => {
    vomHost({ typ: "sperre", aktiv: true });
    expect(reset().disabled).toBe(true);
    vomHost({ typ: "sperre", aktiv: false });
    vomHost({ typ: "ausblenden", teile: ["regler"] });
    expect(reset().disabled).toBe(true);
  });

  it("without anim there is no play button, no tempo and no anim in bereit", () => {
    expect(document.querySelector(".kit-play")).toBeNull();
    expect(document.querySelector('.kit-zeile[data-art="tempo"]')).toBeNull();
    expect(gesendet[0]).not.toHaveProperty("anim");
  });
});

describe("Kit 2: system asks for less motion", () => {
  beforeEach(() => {
    vi.stubGlobal("requestAnimationFrame", () => 0);
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: /reduced-motion: reduce/.test(q) }));
    startKit(testFeder.meta, { anim: true, zeichnung: "svg" });
  });
  afterEach(() => vi.unstubAllGlobals());
  const kit = () => document.querySelector<HTMLElement>(".kit")!;
  const hinweis = () => document.querySelector<HTMLElement>(".kit-bewegungshinweis")!;

  it("ignores prefers-reduced-motion and pauses only when init.bewegung requests it", () => {
    expect(kit().dataset.laeuft).toBe("1");
    expect(kit().dataset.wenigBewegung).toBe("0");
    vomHost({ typ: "init", farbschema: "hell", bewegung: "dezent" });
    expect(kit().dataset.laeuft).toBe("0");
    expect(kit().dataset.wenigBewegung).toBe("1");
    expect(hinweis().hidden).toBe(false);
  });

  it("bewegung an runs and hides the hint", () => {
    vomHost({ typ: "init", farbschema: "hell", bewegung: "dezent" });
    vomHost({ typ: "init", farbschema: "hell", bewegung: "an" });
    expect(kit().dataset.laeuft).toBe("1");
    expect(kit().dataset.wenigBewegung).toBe("0");
    expect(hinweis().hidden).toBe(true);
  });
});

describe("Kit 2: formulas without KaTeX", () => {
  const setze = (tex: string) => {
    const s = document.createElement("span");
    (window as unknown as { Kit: { formel: (z: Element, t: string, b?: boolean) => void } }).Kit.formel(s, tex);
    return s;
  };
  beforeEach(() => startKit());

  it("sets <= and >= as one sign, like \\le and \\ge (KB3)", () => {
    expect(setze("a <= b >= c").textContent?.replace(/\s/g, "")).toBe("a≤b≥c");
  });

  it("stacks fractions, raises and lowers scripts, sets Greek letters and functions", () => {
    const s = setze("\\omega_{max} = 2\\sqrt{\\frac{D}{m}}\\,|\\sin\\tfrac{qa}{2}|");
    expect(s.querySelector(".kx-bruch .kx-zaehler")!.textContent).toBe("D");
    expect(s.querySelector(".kx-radikand .kx-bruch")).not.toBeNull();
    expect(s.querySelector(".kx-tief")!.textContent).toBe("max");
    expect(s.querySelector(".kx-fn")!.textContent).toBe("sin");
    expect(s.textContent).toContain("ω");
    expect(s.querySelector("[data-unbekannt]")).toBeNull();
  });

  it("sets \\mathrm as upright math and a leading minus in a group as a sign", () => {
    const s = setze("10^{13}\\,\\mathrm{s^{-1}}");
    expect(s.textContent).not.toMatch(/[\\^{}]/);
    const hoch = s.querySelector(".kx-rm .kx-hoch")!;
    expect(hoch.textContent).toBe("−1");
    expect(hoch.querySelector(".kx-op")).toBeNull(); // no operator spacing around the sign
  });

  it("marks unknown commands instead of dropping them", () => {
    const s = setze("\\foo x");
    expect(s.querySelector("[data-unbekannt]")!.textContent).toBe("foo");
  });

  it("terminates cleanly on an unclosed \\sqrt[ bracket instead of looping forever", () => {
    const s = setze("\\sqrt[3{x}");
    expect(s.querySelector(".kx-wurzel")).not.toBeNull();
    expect(s.textContent).toContain("√");
  });
});

describe("Kit 2: time", () => {
  let zeitpunkte: number[];
  let rufe: ((t: number) => void)[];
  beforeEach(() => {
    zeitpunkte = [];
    rufe = [];
    vi.stubGlobal("requestAnimationFrame", (f: (t: number) => void) => void rufe.push(f));
    // happy-dom has no layout and no canvas: give the stage a size and draw into SVG.
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 400, height: 300 } as DOMRect);
    startKit(testFeder.meta, {
      anim: true,
      zeichnung: "svg",
      zeichne: (_: unknown, __: unknown, info: { t: number }) => void zeitpunkte.push(info.t),
    });
    vomHost({ typ: "init", stufe: "C", farbschema: "hell", sprache: "de" });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  // Runs the queued animation frames at the given clock (ms).
  const bild = (ms: number) => rufe.splice(0).forEach((f) => f(ms));

  it("reports anim in bereit and runs t with the tempo", () => {
    expect(gesendet[0].anim).toBe(true);
    bild(0);
    bild(50);
    expect(zeitpunkte.at(-1)).toBeCloseTo(0.05, 6);
    const tempo = document.querySelector<HTMLInputElement>('.kit-zeile[data-art="tempo"] input')!;
    tempo.value = "2";
    tempo.dispatchEvent(new Event("input"));
    bild(100);
    expect(zeitpunkte.at(-1)).toBeCloseTo(0.15, 6);
  });

  it("pause stops the clock; a long frame counts at most 0.1 s", () => {
    bild(0);
    bild(1000);
    expect(zeitpunkte.at(-1)).toBeCloseTo(0.1, 6);
    const play = document.querySelector<HTMLButtonElement>(".kit-play")!;
    play.click();
    expect(play.getAttribute("aria-label")).toBe("Abspielen");
    bild(1100);
    const t = zeitpunkte.at(-1)!;
    ziehe("m", 2); // paused: redraws on change, with the same t
    expect(zeitpunkte.at(-1)).toBe(t);
    play.click();
    bild(1200);
    bild(1250);
    expect(zeitpunkte.at(-1)).toBeCloseTo(t + 0.05, 6);
  });

  it("init.bewegung: aus pauses, an runs; a repeated init keeps the learner's choice", () => {
    const kit = () => document.querySelector<HTMLElement>(".kit")!;
    vomHost({ typ: "init", farbschema: "hell", bewegung: "aus" });
    expect(kit().dataset.laeuft).toBe("0");
    vomHost({ typ: "init", farbschema: "hell", bewegung: "an" });
    expect(kit().dataset.laeuft).toBe("1");
    document.querySelector<HTMLButtonElement>(".kit-play")!.click(); // learner pauses
    vomHost({ typ: "init", farbschema: "dunkel", bewegung: "an" });
    expect(kit().dataset.laeuft).toBe("0");
  });

  it("keeps running while a wette is locked", () => {
    vomHost({ typ: "sperre", aktiv: true });
    bild(0);
    bild(40);
    expect(zeitpunkte.at(-1)).toBeCloseTo(0.04, 6);
  });

  it("shows a draw error visibly and removes it once a later frame draws cleanly", () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let kaputt = true;
    startKit(testFeder.meta, {
      zeichnung: "svg",
      zeichne: () => {
        if (kaputt) throw new Error("Division durch 0");
      },
    });
    vomHost({ typ: "init", stufe: "C", farbschema: "hell", sprache: "de" });
    expect(document.querySelector(".kit-fehler")?.textContent).toContain("Division durch 0");
    kaputt = false;
    ziehe("m", 2);
    expect(document.querySelector(".kit-fehler")).toBeNull();
  });
});

describe("stand (BUEHNE-8)", () => {
  const staende = () => gesendet.filter((m) => m.typ === "stand").map((m) => m.werte);

  it("reports all slider values after init, preset and szene, then only on change", () => {
    vi.useFakeTimers();
    vomHost({ typ: "init", stufe: "C", farbschema: "dunkel", sprache: "de" });
    expect(staende()).toEqual([{ A: 0.1, D: 4, m: 1 }]);
    vomHost({ typ: "preset", name: "masse-x4", nr: 1 });
    vomHost({ typ: "szene", nr: 2, parameter: { A: 0.2 } });
    expect(staende().slice(1)).toEqual([{ A: 0.1, D: 4, m: 4 }, { A: 0.2, D: 4, m: 4 }]);
    vi.advanceTimersByTime(500);
    gesendet = [];
    // A burst goes out like `wert`: at once, then the last value of the burst.
    for (const m of [2, 3, 5]) ziehe("m", m);
    vi.advanceTimersByTime(100);
    expect(staende()).toEqual([{ A: 0.2, D: 4, m: 2 }, { A: 0.2, D: 4, m: 5 }]);
    gesendet = [];
    vi.advanceTimersByTime(500);
    ziehe("m", 5);
    vi.advanceTimersByTime(100);
    expect(staende()).toEqual([]);
  });
});

describe("bild (BUEHNE-8)", () => {
  const proto = HTMLCanvasElement.prototype as unknown as Record<string, unknown>;
  const vorher = { getContext: proto.getContext, toDataURL: proto.toDataURL };
  const rechteck = HTMLElement.prototype.getBoundingClientRect;
  afterEach(() => {
    Object.assign(proto, vorher);
    HTMLElement.prototype.getBoundingClientRect = rechteck;
  });

  it("answers with the drawing as PNG of at most 1568 px on the long edge, with the same nr", () => {
    const leer = () => {};
    proto.getContext = () => new Proxy({}, { get: (z: Record<string, unknown>, n: string) => z[n] ?? leer });
    proto.toDataURL = function (this: HTMLCanvasElement) {
      return `data:image/png;base64,${this.width}x${this.height}`;
    };
    HTMLElement.prototype.getBoundingClientRect = () => ({ width: 3136, height: 1000 }) as DOMRect;
    startKit();
    vomHost({ typ: "init", stufe: "C", farbschema: "hell", sprache: "de" });
    gesendet = [];
    vomHost({ typ: "bild", nr: 7 });
    vomHost({ typ: "bild" }); // no nr: no answer
    expect(gesendet).toEqual([{ protokoll: 1, typ: "bild", nr: 7, png: "data:image/png;base64,1568x500" }]);
  });
});

describe("taste (#1765)", () => {
  it("forwards Escape and Alt+T to the parent frame unless consumed or in fullscreen", () => {
    gesendet = [];
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
    vi.runAllTimers();
    expect(gesendet).toContainEqual({ protokoll: 1, typ: "taste", taste: "Escape" });

    gesendet = [];
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "t", altKey: true, cancelable: true }));
    vi.runAllTimers();
    expect(gesendet).toContainEqual({ protokoll: 1, typ: "taste", taste: "Alt+T" });

    // An Escape already handled inside the applet is not forwarded.
    gesendet = [];
    const e = new KeyboardEvent("keydown", { key: "Escape", cancelable: true });
    e.preventDefault();
    window.dispatchEvent(e);
    vi.runAllTimers();
    expect(gesendet).toEqual([]);

    // In fullscreen, Escape leaves fullscreen instead of closing the host stage.
    const desc = Object.getOwnPropertyDescriptor(document, "fullscreenElement");
    Object.defineProperty(document, "fullscreenElement", { configurable: true, get: () => document.documentElement });
    try {
      gesendet = [];
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", cancelable: true }));
      vi.runAllTimers();
      expect(gesendet).toEqual([]);
    } finally {
      if (desc) Object.defineProperty(document, "fullscreenElement", desc);
      else delete (document as { fullscreenElement?: unknown }).fullscreenElement;
    }
  });
});

describe("locale number formatting", () => {
  it("uses en-US decimal dot when document.documentElement.lang is en or init sends sprache:'en'", () => {
    const vorherLang = document.documentElement.lang;
    try {
      document.documentElement.lang = "en";
      startKit(testFeder.meta, { anim: true });
      vomHost({ typ: "init", stufe: "C", farbschema: "hell", sprache: "en" });
      expect(document.documentElement.lang).toBe("en");
      const mAusgabe = document.querySelector('.kit-zeile[data-param="m"] output')?.textContent ?? "";
      expect(mAusgabe).toContain(".");
      expect(mAusgabe).not.toContain(",");
      const tempoAusgabe = document.querySelector('.kit-zeile[data-art="tempo"] output')?.textContent ?? "";
      expect(tempoAusgabe).toBe("1.0 ×");
    } finally {
      document.documentElement.lang = vorherLang;
    }
  });
});
