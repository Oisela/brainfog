// The Grundgerüst of an explanation tile (public/applet/erklaer.js, docs/versionen/v0.8.9.md,
// "Vertrag des Grundgerüsts"), run in a fresh window per test as the frame page runs it. What
// needs real layout (where a circle lies, what overlaps) is in erklaer.browser.test.ts.
import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
import { parseAppletNachricht, type AppletNachricht } from "./protokoll";

const erklaerJs = readFileSync(new URL("../../public/applet/erklaer.js", import.meta.url), "utf8");

type Fenster = Window & { Erklaer: Record<string, (...a: never[]) => unknown>; __erklaerTakt: () => void };

function kachel(html: string, seite = "", vorher = "") {
  const win = new Window() as unknown as Fenster;
  const gesendet: AppletNachricht[] = [];
  win.postMessage = ((n: unknown) => {
    const p = parseAppletNachricht(n);
    if (p) gesendet.push(p);
  }) as never;
  win.document.body.innerHTML = html;
  if (vorher) win.eval(vorher);
  win.eval(erklaerJs);
  if (seite) win.eval(seite);
  // The page's own `window` inside happy-dom's context is not the Window object outside it.
  const innen = win.eval("window");
  const sende = (d: object) =>
    win.dispatchEvent(new win.MessageEvent("message", { source: innen, data: { protokoll: 1, ...d } }) as never);
  let nr = 0;
  const befehl = (b: object) => {
    sende({ typ: "befehl", nr: ++nr, befehl: b });
    return gesendet.filter((n) => "nr" in n && n.nr === nr).at(-1);
  };
  const doc = win.document as unknown as Document;
  return { win, doc, gesendet, sende, befehl };
}

const SKIZZE = `
  <svg><g data-schritt="1" data-teil="linie"><line x1="0" y1="0" x2="1" y2="1"/></g>
  <g data-schritt="2" data-teil="zylinder"><ellipse data-teil="deckel" cx="1" cy="1" rx="1" ry="1"/></g></svg>
  <p data-schritt="3" id="satz">Ergebnis</p>`;

describe("Schritte", () => {
  it("shows an element from its step on and calls bei on entering, a jump as if 1..n had run", () => {
    const { win, doc, befehl } = kachel(SKIZZE, "window.lauf = []; [1, 2, 3].forEach(function (n) { Erklaer.bei(n, function () { lauf.push(n); }); });");
    const an = () => [...doc.querySelectorAll("[data-schritt]")].map((e) => e.classList.contains("erklaer-an"));
    expect(an()).toEqual([false, false, false]);
    expect(befehl({ schritt: 2 })).toEqual({ typ: "getan", nr: 1 });
    expect(an()).toEqual([true, true, false]);
    expect(befehl({ schritt: 3 })?.typ).toBe("getan");
    expect(an()).toEqual([true, true, true]);
    // Back to 1: the state as if only step 1 had run.
    befehl({ schritt: 1 });
    expect(an()).toEqual([true, false, false]);
    expect((win as unknown as { lauf: number[] }).lauf).toEqual([1, 2, 3, 1]);
  });

  it("shows its whole picture on `ende`, still and without the mouse, from step 0 (LK1)", () => {
    const { win, doc, befehl } = kachel(SKIZZE, "window.lauf = []; [1, 2, 3].forEach(function (n) { Erklaer.bei(n, function () { lauf.push(n); }); });");
    expect(befehl({ ende: true })).toEqual({ typ: "getan", nr: 1 });
    expect([...doc.querySelectorAll("[data-schritt]")].every((e) => e.classList.contains("erklaer-an"))).toBe(true);
    expect((win as unknown as { lauf: number[] }).lauf).toEqual([1, 2, 3]);
    expect(doc.querySelectorAll(".erklaer-maus").length).toBe(0);
  });

  it("names the steps the tile has when asked for one it has not", () => {
    const { befehl } = kachel(SKIZZE);
    expect(befehl({ schritt: 9 })).toEqual({ typ: "befehl_fehler", nr: 1, grund: "Schritt 9 gibt es nicht; die Kachel hat die Schritte 1 bis 3." });
  });

  it("reports an error in a step function as the command's answer", () => {
    const { befehl } = kachel(SKIZZE, "Erklaer.bei(2, function () { throw new Error('kaputt'); });");
    const antwort = befehl({ schritt: 2 });
    expect(antwort?.typ).toBe("befehl_fehler");
    expect(antwort && "grund" in antwort && antwort.grund).toContain("kaputt");
  });
});

describe("Teile und Zeige-Schicht", () => {
  it("draws on a layer without the mouse, and lists the parts there are when one is missing", () => {
    const { doc, befehl } = kachel(SKIZZE);
    befehl({ schritt: 2 });
    expect(befehl({ zeige: { art: "kreis", teil: "zylinder" } })?.typ).toBe("getan");
    const schicht = doc.querySelector("svg.erklaer-zeige")!;
    expect(schicht.querySelector("g[data-art=kreis] path")).not.toBeNull();
    expect(befehl({ zeige: { art: "kreis", teil: "gibtsnicht" } })).toEqual({
      typ: "befehl_fehler",
      nr: 3,
      grund: "Teil „gibtsnicht“ gibt es nicht; es gibt: deckel, linie, zylinder.",
    });
    expect(befehl({ zeige: { art: "kreis", teil: "linie" } })?.typ).toBe("getan");
    // Not yet on: the tutor learns from which step it is.
    const spaeter = befehl({ zeige: { art: "kreis", teil: "linie", nach: "x" } });
    expect(spaeter?.typ).toBe("befehl_fehler");
    expect(befehl({ zeige: { art: "pfeil", teil: "linie" } })).toMatchObject({ typ: "befehl_fehler", grund: expect.stringContaining("nach") });
    expect(befehl({ zeige: { art: "blinken", teil: "linie" } })).toMatchObject({ typ: "befehl_fehler", grund: expect.stringContaining("zeiger, kreis, pfeil, farbe, streichen") });
  });

  it("says when a part is there but not yet shown", () => {
    const { befehl } = kachel(SKIZZE);
    befehl({ schritt: 1 });
    expect(befehl({ zeige: { art: "zeiger", teil: "deckel" } })).toEqual({
      typ: "befehl_fehler",
      nr: 2,
      grund: "Teil „deckel“ ist erst ab Schritt 2 zu sehen (jetzt Schritt 1).",
    });
  });

  it("keeps strike-throughs over a step, other marks go with it, weg takes all", () => {
    const { doc, befehl } = kachel(SKIZZE);
    befehl({ schritt: 2 });
    befehl({ zeige: { art: "streichen", teil: "deckel" } });
    befehl({ zeige: { art: "farbe", teil: "linie" } });
    const marken = () => [...doc.querySelectorAll("svg.erklaer-zeige > g[data-art]:not(.erklaer-geht)")].map((g) => g.getAttribute("data-art"));
    expect(marken()).toEqual(["streichen", "farbe"]);
    befehl({ schritt: 3 });
    expect(marken()).toEqual(["streichen"]);
    befehl({ weg: true });
    expect(marken()).toEqual([]);
  });

  it("wipes only the fleeting marks for a sentence without a new step (H5, Für H5 Punkt 2)", () => {
    const { doc, befehl } = kachel(SKIZZE);
    befehl({ schritt: 2 });
    befehl({ zeige: { art: "streichen", teil: "deckel" } });
    befehl({ zeige: { art: "kreis", teil: "linie" } });
    const marken = () => [...doc.querySelectorAll("svg.erklaer-zeige > g[data-art]:not(.erklaer-geht)")].map((g) => g.getAttribute("data-art"));
    expect(befehl({ weg: "fluechtig" })?.typ).toBe("getan");
    expect(marken()).toEqual(["streichen"]);
  });

  // Rule 1: one mouse in the tile, there while Hans is. Where it travels and rests needs layout
  // (erklaer.browser.test.ts).
  it("has one mouse, on top of the marks, which hides on weg and when Hans leaves the tile", () => {
    const { doc, befehl } = kachel(SKIZZE);
    const maeuse = () => doc.querySelectorAll("svg.erklaer-zeige > .erklaer-maus").length;
    befehl({ schritt: 2 });
    expect(maeuse()).toBe(0);
    befehl({ zeige: { art: "zeiger", teil: "linie" } });
    befehl({ zeige: { art: "kreis", teil: "zylinder" } });
    expect(maeuse()).toBe(1);
    expect(doc.querySelector("svg.erklaer-zeige")!.lastElementChild!.getAttribute("class")).toBe("erklaer-maus");
    befehl({ weg: true });
    expect(maeuse()).toBe(0);
    befehl({ zeige: { art: "kreis", teil: "zylinder" } });
    expect(maeuse()).toBe(1);
    expect(befehl({ maus: false })?.typ).toBe("getan");
    expect(maeuse()).toBe(0);
    befehl({ zeige: { art: "zeiger", teil: "linie" } });
    befehl({ schritt: 0 });
    expect(maeuse()).toBe(0);
    // E5: the board's pointer hands over at a point of the tile; the tile's mouse stands there.
    expect(befehl({ maus: [0.5, 0.25] })?.typ).toBe("getan");
    expect(maeuse()).toBe(1);
    expect(befehl({ maus: ["x", 1] } as never)?.typ).toBe("befehl_fehler");
  });

  it("takes parts from canvas or 3D as a function, and only valid names", () => {
    const { win, befehl } = kachel("<canvas></canvas>", "Erklaer.teil('ring-nah', function () { return { x: 10, y: 10, b: 20, h: 20 }; });");
    expect(befehl({ zeige: { art: "kreis", teil: "ring-nah" } })?.typ).toBe("getan");
    expect(() => win.eval("Erklaer.teil('Ring Nah', function () {})")).toThrow(/a-z/);
  });
});

describe("Regler", () => {
  it("says its start values again on `init`, as the app only listens after the page loaded (AP1)", () => {
    const { gesendet, sende } = kachel("<p>x</p>", "Erklaer.regler('lambda', { von: -3, bis: 3, wert: 1 }, function () {}); Erklaer.regler('q', { von: 0, bis: 3 }, function () {});");
    gesendet.length = 0;
    sende({ typ: "init" });
    expect(gesendet.filter((n) => n.typ === "stand")).toEqual([{ typ: "stand", werte: { lambda: 1, q: 0 } }]);
  });

  it("lays a slider into the bar at the bottom, calls fn at once and on a command, sofort", () => {
    const { win, doc, befehl } = kachel(
      "<p>x</p>",
      "window.werte = []; Erklaer.regler('lambda', { titel: 'λ', von: -3, bis: 3, wert: 1, schritt: 0.5, einheit: 'nC/m' }, function (w) { werte.push(w); });",
    );
    const leiste = doc.querySelector(".erklaer-leiste")!;
    const input = leiste.querySelector("input[type=range]") as HTMLInputElement;
    expect(input.min).toBe("-3");
    expect(befehl({ regler: { name: "lambda", wert: 2 } })?.typ).toBe("getan");
    // Answered and drawn in the same task as the command: well within 100 ms.
    expect((win as unknown as { werte: number[] }).werte).toEqual([1, 2]);
    expect(input.value).toBe("2");
    expect(leiste.querySelector("output")?.textContent).toBe("2 nC/m");
    // Out of range: kept inside, as the slider would.
    befehl({ regler: { name: "lambda", wert: 9 } });
    expect((win as unknown as { werte: number[] }).werte.at(-1)).toBe(3);
    // Not snapped to a raster that does not hold the value (default step: a hundredth of the range).
    win.eval("Erklaer.regler('q', { von: 0, bis: 3, wert: 1 }, function (w) { werte.push(w); });");
    befehl({ regler: { name: "q", wert: 2 } });
    expect((win as unknown as { werte: number[] }).werte.at(-1)).toBe(2);
    expect(befehl({ regler: { name: "mu", wert: 1 } })).toMatchObject({ typ: "befehl_fehler", grund: "Regler „mu“ gibt es nicht; es gibt: lambda, q." });
    expect(doc.querySelector("[data-teil='regler-lambda']")).not.toBeNull();
  });

  // A jump restores the state as if only 1..n had run: a slider laid in step 3 is no part of step 1.
  it("takes the sliders of later steps away on a jump back and lays them once again", async () => {
    const inDrei = "Erklaer.bei(3, function () { Erklaer.regler('lambda', { von: 0, bis: 2, wert: 1 }, function () {}); });";
    const { doc, befehl, sende, gesendet } = kachel(SKIZZE, inDrei);
    befehl({ schritt: 3 });
    expect(doc.querySelectorAll(".erklaer-regler")).toHaveLength(1);
    befehl({ schritt: 1 });
    expect(doc.querySelector(".erklaer-leiste")).toBeNull();
    expect(befehl({ regler: { name: "lambda", wert: 2 } })).toMatchObject({ typ: "befehl_fehler", grund: "Regler „lambda“ gibt es nicht; es gibt: keine." });
    befehl({ schritt: 3 });
    expect(doc.querySelectorAll(".erklaer-regler")).toHaveLength(1);
    expect(befehl({ regler: { name: "lambda", wert: 2 } })?.typ).toBe("getan");
    // The probe still lists it for the Drehbuch, though the tile is back at the step it was in.
    befehl({ schritt: 1 });
    sende({ typ: "probe", nr: 9 });
    await new Promise((r) => setTimeout(r, 50));
    expect(gesendet.at(-1)).toMatchObject({ typ: "probe_ende", teile: ["deckel", "linie", "regler-lambda", "zylinder"], regler: ["lambda"] });
    expect(doc.querySelector(".erklaer-leiste")).toBeNull();
    // A slider the page itself laid belongs to no step and stays.
    const mitEigenem = kachel(SKIZZE, "Erklaer.regler('q', { von: 0, bis: 3 }, function () {});" + inDrei);
    mitEigenem.befehl({ schritt: 3 });
    mitEigenem.befehl({ schritt: 2 });
    expect([...mitEigenem.doc.querySelectorAll(".erklaer-regler")].map((e) => e.getAttribute("data-teil"))).toEqual(["regler-q"]);
  });
});

describe("Rechenzeit", () => {
  it("stops an endless loop after 200 ms with the notice and Neu starten, and stays stopped", () => {
    const { win, doc } = kachel("<p>x</p>", "window.bilder = 0; Erklaer.jedesBild(function () { bilder++; });");
    const t0 = Date.now();
    expect(() => win.eval("for (;;) { __erklaerTakt(); }")).toThrow(/rechnet zu lange/);
    expect(Date.now() - t0).toBeLessThan(1500);
    const hinweis = doc.querySelector(".erklaer-angehalten")!;
    expect(hinweis.textContent).toContain("Diese Kachel rechnet zu lange und ist angehalten");
    expect(hinweis.querySelector("button")?.textContent).toBe("Neu starten");
    expect(() => win.eval("__erklaerTakt()")).toThrow();
  });

  it("counts only work in one go: two short tasks one after another are fine", async () => {
    const { win } = kachel("<p>x</p>");
    const kurz = "var t = Date.now(); while (Date.now() - t < 120) { __erklaerTakt(); }";
    win.eval(kurz);
    await new Promise((r) => setTimeout(r, 0));
    expect(() => win.eval(kurz)).not.toThrow();
  });

  // A jump runs bei 1..n in one task: each step's work counts on its own, as in single steps.
  it("counts each step function on its own, in a jump and in the probe", async () => {
    const lang = "[1, 2, 3, 4].forEach(function (n) { Erklaer.bei(n, function () { var t = Date.now(); while (Date.now() - t < 70) { __erklaerTakt(); } }); });";
    const { gesendet, sende, befehl } = kachel('<svg><g data-schritt="1"/><g data-schritt="2"/><g data-schritt="3"/><g data-schritt="4"/></svg>', lang);
    expect(befehl({ schritt: 4 })).toEqual({ typ: "getan", nr: 1 });
    sende({ typ: "probe", nr: 2 });
    await new Promise((r) => setTimeout(r, 50));
    const probe = gesendet.filter((n) => n.typ === "probe");
    expect(probe.map((n) => n.typ === "probe" && n.befunde)).toEqual([[], [], [], []]);
    expect(gesendet.find((n) => n.typ === "probe_ende")).toMatchObject({ nr: 2, schritte: 4 });
  });

  it("keeps its takt from being replaced by the page", () => {
    const { win } = kachel("<p>x</p>");
    const takt = win.__erklaerTakt;
    try {
      win.eval("window.__erklaerTakt = function () {};");
    } catch {
      // strict code throws; either way the takt stays
    }
    expect(win.__erklaerTakt).toBe(takt);
  });

  // Layer 2: pictures driven by hand, each taking as long as the page's function says.
  const vonHand = "window.warten = []; window.requestAnimationFrame = function (f) { warten.push(f); return warten.length; };";
  const rechne = "window.rechne = function (ms) { var t = performance.now(); while (performance.now() - t < ms) {} };";
  const bilder = (win: Fenster, n: number) => {
    for (let i = 0; i < n; i++) win.eval("(function () { var f = warten.splice(0); f.forEach(function (g) { g(performance.now()); }); })()");
  };
  const zahl = (win: Fenster, name: string) => (win as unknown as Record<string, number>)[name];

  it("thins out pictures over 50 ms: after one of 60 ms the next ones are skipped", () => {
    const { win, doc } = kachel("<p>x</p>", rechne + "window.n = 0; Erklaer.jedesBild(function () { n++; rechne(60); });", vonHand);
    bilder(win, 1);
    expect(zahl(win, "n")).toBe(1);
    // ceil(60 / 16) = 4 pictures left out, then it draws again. On a busy machine the 60 ms take
    // longer by the clock, so more are left out, at most 10.
    bilder(win, 4);
    expect(zahl(win, "n")).toBe(1);
    let aus = 4;
    for (; zahl(win, "n") < 2 && aus < 20; aus++) bilder(win, 1);
    expect(aus).toBeLessThanOrEqual(11);
    expect(doc.querySelector(".erklaer-angehalten")).toBeNull();
  });

  // zuLang counts over the whole run: three slow pictures stop the tile even with fast ones between.
  it("stops after the third picture over 200 ms, counted over the whole run", () => {
    const seite = rechne + "window.n = 0; Erklaer.jedesBild(function () { n++; if (n % 2) rechne(210); });";
    const { win, doc, befehl } = kachel("<p>x</p>", seite, vonHand);
    const bisBild = (k: number) => {
      while (zahl(win, "n") < k) bilder(win, 1);
    };
    bisBild(4);
    expect(doc.querySelector(".erklaer-angehalten")).toBeNull();
    bisBild(5);
    expect(doc.querySelector(".erklaer-angehalten")?.textContent).toContain("Diese Kachel rechnet zu lange und ist angehalten");
    bilder(win, 20);
    expect(zahl(win, "n")).toBe(5);
    // Stopped stays stopped: a new motion is not taken.
    win.eval("Erklaer.jedesBild(function () { n++; });");
    bilder(win, 3);
    expect(zahl(win, "n")).toBe(5);
    expect(befehl({ weg: true })?.typ).toBe("getan");
  });

  it("drops a picture function that throws and keeps the others", () => {
    const seite = "window.a = 0; window.b = 0; Erklaer.jedesBild(function () { a++; throw new Error('kaputt'); }); Erklaer.jedesBild(function () { b++; });";
    const { win } = kachel("<p>x</p>", seite, vonHand);
    bilder(win, 3);
    expect([zahl(win, "a"), zahl(win, "b")]).toEqual([1, 3]);
  });

  // A jump runs bei 1..n anew; a motion laid in step k must not run twice after it.
  it("lays a step's motion anew on a jump instead of a second time", () => {
    const seite = "window.n = 0; Erklaer.bei(3, function () { Erklaer.jedesBild(function () { n++; }); });";
    const { win, befehl } = kachel(SKIZZE, seite, vonHand);
    befehl({ schritt: 3 });
    befehl({ schritt: 2 });
    bilder(win, 1);
    // Back in step 2, the motion of step 3 is gone.
    expect(zahl(win, "n")).toBe(0);
    befehl({ schritt: 3 });
    befehl({ schritt: 1 });
    befehl({ schritt: 3 });
    bilder(win, 1);
    expect(zahl(win, "n")).toBe(1);
  });

  it("sends puls at once and every 500 ms", async () => {
    const { gesendet } = kachel("<p>x</p>");
    expect(gesendet.filter((n) => n.typ === "puls")).toHaveLength(1);
    await new Promise((r) => setTimeout(r, 1100));
    expect(gesendet.filter((n) => n.typ === "puls").length).toBeGreaterThanOrEqual(3);
  });
});

describe("Probe", () => {
  it("walks every step, reports each and lists steps, parts and sliders, then returns to where it was", async () => {
    const { doc, gesendet, sende, befehl } = kachel(
      SKIZZE + '<span class="katex-error" data-schritt="3" title="ParseError: Undefined control sequence: \\fraq">\\fraq</span>',
      "Erklaer.regler('lambda', { titel: 'λ', von: 0, bis: 2, wert: 1 }, function () {});",
    );
    befehl({ schritt: 1 });
    sende({ typ: "probe", nr: 7 });
    await new Promise((r) => setTimeout(r, 50));
    const probe = gesendet.filter((n) => n.typ === "probe");
    expect(probe.map((n) => n.typ === "probe" && n.schritt)).toEqual([1, 2, 3]);
    const drei = probe[2];
    expect(drei.typ === "probe" && drei.befunde.join(" ")).toMatch(/Schritt 3: KaTeX-Fehler .*\\fraq/);
    expect(gesendet.at(-1)).toEqual({
      typ: "probe_ende",
      nr: 7,
      schritte: 3,
      teile: ["deckel", "linie", "regler-lambda", "zylinder"],
      regler: ["lambda"],
      bereiche: [{ name: "lambda", von: 0, bis: 2 }],
    });
    // Each step names what can be pointed at there (H5: `ab` of each part in `wb_probe`).
    expect(probe.map((n) => n.typ === "probe" && n.teile)).toEqual([
      ["linie", "regler-lambda"],
      ["deckel", "linie", "regler-lambda", "zylinder"],
      ["deckel", "linie", "regler-lambda", "zylinder"],
    ]);
    expect([...doc.querySelectorAll("[data-schritt]")].map((e) => e.classList.contains("erklaer-an"))).toEqual([true, false, false, false]);
  });

  it("draws the marks of the Drehbuch at their step, reports one that cannot be drawn and leaves none behind", async () => {
    const { doc, gesendet, sende } = kachel(SKIZZE);
    const zeichen = [
      { schritt: 2, zeige: { art: "kreis", teil: "zylinder" } },
      { schritt: 2, zeige: { art: "kreis", teil: "gibtsnicht" } },
      { schritt: 1, zeige: { art: "streichen", teil: "deckel" } },
    ];
    sende({ typ: "probe", nr: 4, zeichen });
    await new Promise((r) => setTimeout(r, 50));
    const probe = gesendet.filter((n) => n.typ === "probe");
    expect(probe.map((n) => n.typ === "probe" && n.befunde)).toEqual([
      ["Schritt 1: Zeichen geht nicht: Teil „deckel“ ist erst ab Schritt 2 zu sehen (jetzt Schritt 1)."],
      ["Schritt 2: Zeichen geht nicht: Teil „gibtsnicht“ gibt es nicht; es gibt: deckel, linie, zylinder."],
      [],
    ]);
    expect(doc.querySelectorAll("svg.erklaer-zeige > g:not(.erklaer-geht)")).toHaveLength(0);
  });

  it("still ends with probe_ende when the tile has more parts than the protocol carries", async () => {
    const viele = Array.from({ length: 250 }, (_, i) => `<span data-teil="t${i}"></span>`).join("");
    const { gesendet, sende } = kachel(viele);
    sende({ typ: "probe", nr: 3 });
    await new Promise((r) => setTimeout(r, 50));
    const ende = gesendet.find((n) => n.typ === "probe_ende");
    expect(ende?.typ === "probe_ende" && ende.teile.length).toBe(200);
  });

  it("reports script errors the page threw", async () => {
    const { win, gesendet, sende } = kachel(SKIZZE);
    win.dispatchEvent(new win.ErrorEvent("error", { message: "ReferenceError: ctx is not defined" }) as never);
    sende({ typ: "probe", nr: 1 });
    await new Promise((r) => setTimeout(r, 50));
    const erste = gesendet.find((n) => n.typ === "probe");
    expect(erste?.typ === "probe" && erste.befunde).toEqual(["Schritt 1: Skriptfehler: ReferenceError: ctx is not defined"]);
  });
});

// Rules 5 and 12: a line of a derivation is typed with its step, a gap filled by the carried copy.
describe("getippte Zeilen", () => {
  const HERLEITUNG = `
    <div class="rechnung">
      <div class="zeile" data-schritt="1"><span class="tx" data-teil="q">Q</span><span class="tx">=</span><span class="tx">λL</span></div>
      <div class="zeile" data-schritt="2"><span class="tx">E</span><span class="tx">=</span><span class="tx">x <span data-von="q" id="luecke">Q</span></span></div>
    </div>`;

  it("covers a line when its step comes next and writes it out, the gap shows only at the end", async () => {
    const { doc, befehl } = kachel(HERLEITUNG);
    befehl({ schritt: 1 });
    await new Promise((r) => setTimeout(r, 20));
    const zwei = [...doc.querySelectorAll<HTMLElement>('.zeile[data-schritt="2"] .tx')];
    const luecke = doc.getElementById("luecke")!;
    befehl({ schritt: 2 });
    // Right after the command: covered from the left, the gap hidden, the cursor on.
    expect(zwei.map((e) => e.style.clipPath)).toEqual(Array(3).fill("inset(-12px 100% -12px 0)"));
    expect(luecke.style.visibility).toBe("hidden");
    expect(doc.querySelector(".erklaer-cursor.an")).not.toBeNull();
    await new Promise((r) => setTimeout(r, 50));
    expect(zwei.map((e) => e.style.clipPath)).toEqual(["", "", ""]);
    expect(luecke.style.visibility).toBe("");
    expect(doc.querySelector(".erklaer-cursor.an")).toBeNull();
    // The carried copy is gone and was never a part.
    expect(doc.querySelector(".erklaer-geist")).toBeNull();
    expect(doc.querySelectorAll('[data-teil="q"]').length).toBe(1);
  });

  it("types nothing on a jump, in the probe, or with the app's motion off", async () => {
    const { doc, befehl, sende } = kachel(HERLEITUNG);
    const gedeckt = () => [...doc.querySelectorAll<HTMLElement>(".tx")].some((e) => e.style.clipPath);
    befehl({ schritt: 2 });
    expect(gedeckt()).toBe(false);
    befehl({ schritt: 0 });
    sende({ typ: "probe", nr: 3 });
    await new Promise((r) => setTimeout(r, 20));
    expect(gedeckt()).toBe(false);
    sende({ typ: "init", bewegung: "aus" });
    befehl({ schritt: 1 });
    expect(gedeckt()).toBe(false);
  });

  it("keeps the red pointer frame (kreis) inside the tile viewport inset so edges never clip it (#1928)", () => {
    const { win, doc, befehl } = kachel(
      '<div data-schritt="1"><span data-teil="rand" id="rand">E = mc²</span></div>',
    );
    Object.defineProperty(doc.documentElement, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(doc.documentElement, "clientHeight", { value: 300, configurable: true });
    Object.defineProperty(doc.documentElement, "scrollWidth", { value: 400, configurable: true });
    Object.defineProperty(doc.documentElement, "scrollHeight", { value: 300, configurable: true });
    // Element right at the top-left corner (x=0, y=0) spanning to the right edge (x=398)
    doc.getElementById("rand")!.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 398, bottom: 298, width: 398, height: 298, x: 0, y: 0, toJSON() {} }) as DOMRect;
    befehl({ schritt: 1 });
    befehl({ zeige: { art: "kreis", teil: "rand" } });
    const pfad = doc.querySelector<SVGPathElement>(".erklaer-zeige g[data-art=kreis] path");
    expect(pfad).not.toBeNull();
    const d = pfad!.getAttribute("d") ?? "";
    // Verify M/H/V/A endpoint coordinates stay inside the viewport inset (x in [3, 397], y in [3, 297]); exclude arc flags.
    const ohneBogenFlags = d.replace(/A\d+(?:\.\d+)?,\d+(?:\.\d+)?\s+0\s+0\s+1\s+/g, " ");
    const coords = [...ohneBogenFlags.matchAll(/[-+]?\d+(?:\.\d+)?/g)].map(Number);
    expect(coords.length).toBeGreaterThan(4);
    expect(Math.min(...coords)).toBeGreaterThanOrEqual(3);
    expect(Math.max(...coords)).toBeLessThanOrEqual(397);
    expect(win).toBeTruthy();
  });

  it("reports tight body content height on init/step and skips .bild-seite (#2025)", async () => {
    const { doc, gesendet, sende, befehl } = kachel('<div data-schritt="1">Inhalt</div>');
    let h = 340;
    doc.body.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 600, bottom: h, width: 600, height: h, x: 0, y: 0, toJSON() {} }) as DOMRect;
    sende({ typ: "init" });
    await new Promise((r) => setTimeout(r, 25));
    expect(gesendet.some((n) => n.typ === "hoehe" && n.hoehe === 340)).toBe(true);
    h = 420;
    befehl({ schritt: 1 });
    await new Promise((r) => setTimeout(r, 25));
    expect(gesendet.some((n) => n.typ === "hoehe" && n.hoehe === 420)).toBe(true);

    // `.bild-seite` fills 100% of the frame by design and must not echo iframe height.
    const bild = kachel('<div class="bild-flaeche"></div>');
    bild.doc.documentElement.classList.add("bild-seite");
    bild.doc.body.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 600, bottom: 540, width: 600, height: 540, x: 0, y: 0, toJSON() {} }) as DOMRect;
    bild.sende({ typ: "init" });
    await new Promise((r) => setTimeout(r, 25));
    expect(bild.gesendet.some((n) => n.typ === "hoehe")).toBe(false);
  });

  it("enforces readable >= 1rem formulas and display-math blocks in erklaer.css (#2025)", () => {
    const css = readFileSync(new URL("../../public/applet/erklaer.css", import.meta.url), "utf8");
    expect(css).toContain(".katex");
    expect(css).toContain("max(1rem");
    expect(css).toContain(".katex-display");
    expect(css).toContain(".formel-zeile");
    expect(parseAppletNachricht({ protokoll: 1, typ: "hoehe", hoehe: 380 })).toEqual({ typ: "hoehe", hoehe: 380 });
    expect(parseAppletNachricht({ protokoll: 1, typ: "hoehe", hoehe: 0 })).toBeNull();
    expect(parseAppletNachricht({ protokoll: 1, typ: "hoehe", hoehe: -10 })).toBeNull();
    expect(parseAppletNachricht({ protokoll: 1, typ: "hoehe", hoehe: 99_999 })).toBeNull();
  });

  it("clips drawing SVGs in erklaer.css and flags unclipped SVG overflow & clipped SVG text in probe (#2021)", async () => {
    const css = readFileSync(new URL("../../public/applet/erklaer.css", import.meta.url), "utf8");
    expect(css).toContain(".bild > svg");
    expect(css).toContain("overflow: hidden");
    expect(css).toContain(".katex svg");

    const { doc, gesendet, sende } = kachel(
      '<div class="bild" data-schritt="1"><svg id="s" viewBox="0 0 200 100"><circle id="c" data-teil="welle" cx="100" cy="50" r="90"/><text id="t" x="190" y="50">P</text></svg></div>',
    );
    Object.defineProperty(doc.documentElement, "clientWidth", { value: 600, configurable: true });
    Object.defineProperty(doc.documentElement, "clientHeight", { value: 400, configurable: true });
    const rect = (l: number, t: number, w: number, h: number) =>
      ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON() {} }) as DOMRect;
    doc.body.getBoundingClientRect = () => rect(0, 0, 600, 400);
    const svg = doc.getElementById("s") as unknown as SVGSVGElement;
    svg.style.overflow = "visible";
    svg.getBoundingClientRect = () => rect(50, 50, 200, 100);
    doc.getElementById("c")!.getBoundingClientRect = () => rect(60, 10, 180, 180);
    doc.getElementById("t")!.getBoundingClientRect = () => rect(235, 90, 30, 14);

    sende({ typ: "probe", nr: 9 });
    await new Promise((r) => setTimeout(r, 20));
    const schritt1 = gesendet.find((n) => n.typ === "probe" && n.nr === 9 && n.schritt === 1);
    expect(schritt1 && schritt1.typ === "probe" ? schritt1.befunde : []).toEqual(
      expect.arrayContaining([
        expect.stringContaining("SVG-Element „welle“ ragt über seine Zeichenfläche hinaus."),
        expect.stringContaining("Text „P“ ragt über die SVG-Zeichenfläche hinaus."),
      ]),
    );
  });

  it("aligns zeiger below data-teil and hides mouse on weg, ende, and steps without zeige (#2021)", async () => {
    const { doc, befehl } = kachel(
      '<div data-schritt="1"><span data-teil="punkt" id="p">P</span></div><div data-schritt="2">Ohne Zeiger</div>',
    );
    Object.defineProperty(doc.documentElement, "clientWidth", { value: 400, configurable: true });
    Object.defineProperty(doc.documentElement, "clientHeight", { value: 300, configurable: true });
    const rect = (l: number, t: number, w: number, h: number) =>
      ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON() {} }) as DOMRect;
    doc.body.getBoundingClientRect = () => rect(0, 0, 400, 300);
    doc.getElementById("p")!.getBoundingClientRect = () => rect(100, 80, 20, 16);

    const tick = () => new Promise((r) => setTimeout(r, 10));
    befehl({ schritt: 1 });
    expect(befehl({ zeige: { art: "zeiger", teil: "punkt" } })?.typ).toBe("getan");
    await tick();
    const maus = () => doc.querySelector<SVGGElement>(".erklaer-maus");
    expect(maus()).not.toBeNull();
    // Tip sits 6px below target box (y = 80 + 16 + 6 = 102), never over the letters.
    expect(maus()!.style.transform).toContain("102px");

    // weg: true hides the mouse immediately, and also cancels a queued zeiger before it runs.
    befehl({ weg: true });
    expect(maus()).toBeNull();
    befehl({ zeige: { art: "zeiger", teil: "punkt" } });
    befehl({ weg: true });
    await tick();
    expect(maus()).toBeNull();

    // ende: true hides the mouse immediately.
    befehl({ zeige: { art: "zeiger", teil: "punkt" } });
    await tick();
    expect(maus()).not.toBeNull();
    befehl({ ende: true });
    expect(maus()).toBeNull();

    // A step without any zeige command hides any leftover mouse after settling.
    befehl({ schritt: 1 });
    befehl({ zeige: { art: "zeiger", teil: "punkt" } });
    await tick();
    expect(maus()).not.toBeNull();
    befehl({ schritt: 2 });
    await new Promise((r) => setTimeout(r, 70));
    expect(maus()).toBeNull();
  });

  it("checks boxes with data-schritt>=1 (erklaer-an) and exempts .gitter and .marke.hinterlegt (#2206)", async () => {
    const rect = (l: number, t: number, w: number, h: number) =>
      ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON() {} }) as DOMRect;
    const { doc, gesendet, sende } = kachel(`
      <svg id="s" width="400" height="200">
        <line id="g" class="gitter" x1="50" y1="0" x2="50" y2="200"/>
        <path id="p" data-teil="parabel" d="M100,150 L300,150"/>
      </svg>
      <div id="direkt" data-schritt="1" style="background-color:#fff;border:1px solid #888">Direkt</div>
      <div data-schritt="1"><div id="kind" style="background-color:#fff;border:1px solid #888">Im Eltern</div></div>
      <span id="auf-gitter" data-schritt="1">-2</span>
      <span id="hinterlegt" class="marke hinterlegt" data-schritt="1" style="background-color:#f2f3f3">q1</span>
    `);
    Object.defineProperty(doc.documentElement, "clientWidth", { value: 420, configurable: true });
    Object.defineProperty(doc.documentElement, "clientHeight", { value: 300, configurable: true });
    doc.body.getBoundingClientRect = () => rect(0, 0, 420, 300);
    doc.getElementById("s")!.getBoundingClientRect = () => rect(0, 0, 400, 200);
    const mockLine = (id: string, x1: number, y1: number, x2: number, y2: number) => {
      const el = doc.getElementById(id) as unknown as SVGGeometryElement & { getScreenCTM: () => unknown };
      const len = Math.hypot(x2 - x1, y2 - y1);
      el.getBoundingClientRect = () => rect(Math.min(x1, x2), Math.min(y1, y2), Math.abs(x2 - x1) || 1, Math.abs(y2 - y1) || 1);
      el.getTotalLength = () => len;
      el.getPointAtLength = (t: number) => ({ x: x1 + ((x2 - x1) * t) / len, y: y1 + ((y2 - y1) * t) / len }) as DOMPoint;
      el.getScreenCTM = () => ({ a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 }) as DOMMatrix;
    };
    mockLine("g", 50, 0, 50, 200);
    mockLine("p", 100, 150, 300, 150);
    // Directly on step 1 and inside a step-1 parent: both overlap parabel at y=150.
    doc.getElementById("direkt")!.getBoundingClientRect = () => rect(110, 130, 60, 30);
    doc.getElementById("kind")!.getBoundingClientRect = () => rect(200, 130, 60, 30);
    // Label on decorative .gitter line at x=50 and .marke.hinterlegt on parabel at x=280: no finding.
    doc.getElementById("auf-gitter")!.getBoundingClientRect = () => rect(42, 40, 16, 16);
    doc.getElementById("hinterlegt")!.getBoundingClientRect = () => rect(270, 140, 20, 20);

    sende({ typ: "probe", nr: 11 });
    await new Promise((r) => setTimeout(r, 30));
    const schritt1 = gesendet.find((n) => n.typ === "probe" && n.nr === 11 && n.schritt === 1);
    const befunde = schritt1 && schritt1.typ === "probe" ? schritt1.befunde : [];
    expect(befunde).toContain("Schritt 1: „Direkt“ liegt auf der Zeichnung „parabel“.");
    expect(befunde).toContain("Schritt 1: „Im Eltern“ liegt auf der Zeichnung „parabel“.");
    expect(befunde.join("\n")).not.toContain("-2");
    expect(befunde.join("\n")).not.toContain("q1");
  });

  it("stops the PULS_MS heartbeat interval when anhalten() triggers (#2623)", () => {
    const { win } = kachel(
      "<p>x</p>",
      "",
      `
      window.__intervalId = null;
      window.__cleared = [];
      var origSet = window.setInterval;
      window.setInterval = function (fn, ms) { window.__intervalId = origSet.call(window, fn, ms); return window.__intervalId; };
      var origClear = window.clearInterval;
      window.clearInterval = function (id) { window.__cleared.push(id); return origClear.call(window, id); };
      var t = 0;
      window.performance.now = function () { return t; };
      window.__setNow = function (v) { t = v; };
      `,
    );
    const w = win as unknown as { __intervalId: unknown; __cleared: unknown[]; __setNow: (v: number) => void; __erklaerTakt: () => void };
    expect(w.__intervalId).not.toBeNull();
    w.__setNow(0);
    w.__erklaerTakt();
    w.__setNow(250);
    expect(() => w.__erklaerTakt()).toThrow(/rechnet zu lange/);
    expect(w.__cleared).toContain(w.__intervalId);
  });

  it("centers display formulas cleanly inside erklaer.css without double margins or horizontal overflow (#3055)", () => {
    const css = readFileSync(new URL("../../public/applet/erklaer.css", import.meta.url), "utf8");
    const displayBlock = /\.katex-display\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(displayBlock).toContain("box-sizing: border-box");
    expect(displayBlock).toContain("max-width: 100%");
    expect(displayBlock).toContain("min-width: 0");
    expect(displayBlock).toContain("text-align: center");
    expect(displayBlock).toContain("overflow-x: auto");
    expect(displayBlock).toContain("overflow-y: hidden");
    expect(css).toMatch(/\.katex-display\s*>\s*\.katex\s*\{[^}]*width:\s*max-content/);
    expect(css).toMatch(/\.katex-display\s*>\s*\.katex\s*\{[^}]*min-width:\s*100%/);
    const zeileBlock = /\.formel-zeile\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(zeileBlock).toContain("box-sizing: border-box");
    expect(zeileBlock).toContain("max-width: 100%");
    expect(zeileBlock).toContain("text-align: center");
    expect(zeileBlock).toContain("overflow-x: auto");
    expect(zeileBlock).toContain("overflow-y: hidden");
    expect(css).toMatch(/\.formel-zeile\s*>\s*\.katex-display\s*\{[^}]*margin:\s*0/);
  });

  it("scales wide .katex-display > .katex formulas down to the 1rem floor and clips scrolled fallback in probe (#3055)", async () => {
    const { doc, gesendet, sende } = kachel(
      '<div class="formel-zeile" id="fz" data-schritt="1" data-teil="sehrlang" style="overflow-x:auto"><span class="katex-display" id="kd" style="overflow-x:auto"><span class="katex" id="k" style="font-size:18px">E = mc^2 + ...</span></span></div>',
    );
    Object.defineProperty(doc.documentElement, "clientWidth", { value: 560, configurable: true });
    Object.defineProperty(doc.documentElement, "clientHeight", { value: 400, configurable: true });
    const rect = (l: number, t: number, w: number, h: number) =>
      ({ left: l, top: t, right: l + w, bottom: t + h, width: w, height: h, x: l, y: t, toJSON() {} }) as DOMRect;
    const fz = doc.getElementById("fz")!;
    const kd = doc.getElementById("kd")!;
    const k = doc.getElementById("k")!;
    doc.body.getBoundingClientRect = () => rect(0, 0, 560, 200);
    fz.getBoundingClientRect = () => rect(24, 20, 512, 60);
    kd.getBoundingClientRect = () => rect(36, 28, 488, 44);
    Object.defineProperty(kd, "clientWidth", { value: 488, configurable: true });
    // Formula is far wider than 488px: auto-scaling stops at the 1rem (16px) floor (#2025).
    let formelBreite = 800;
    Object.defineProperty(k, "scrollWidth", { get: () => formelBreite, configurable: true });
    k.getBoundingClientRect = () => rect(36, 28, formelBreite, 44);
    k.getClientRects = () => [rect(36, 28, formelBreite, 44)] as unknown as DOMRectList;

    sende({ typ: "probe", nr: 3055 });
    await new Promise((r) => setTimeout(r, 30));
    expect(k.style.fontSize).toBe("16px");
    expect(kd.style.fontSize).toBe("");
    const schritt1 = gesendet.find((n) => n.typ === "probe" && n.nr === 3055 && n.schritt === 1);
    const befunde = schritt1 && schritt1.typ === "probe" ? schritt1.befunde : [];
    expect(befunde).toEqual([]);

    // Moderately wide formula (520px in 488px box) scales proportionally to fit (486/520 * 18 = 16.82px).
    formelBreite = 520;
    sende({ typ: "init" });
    await new Promise((r) => setTimeout(r, 20));
    expect(k.style.fontSize).toBe("16.82px");

    // Once the container grows wide enough, original inline font-size is restored cleanly.
    formelBreite = 400;
    sende({ typ: "probe", nr: 3056 });
    await new Promise((r) => setTimeout(r, 30));
    expect(k.style.fontSize).toBe("18px");

    // A formula box whose own card sticks out over the tile edge is still flagged by probe.
    fz.getBoundingClientRect = () => rect(24, 20, 620, 60);
    kd.getBoundingClientRect = () => rect(36, 28, 596, 44);
    sende({ typ: "probe", nr: 3057 });
    await new Promise((r) => setTimeout(r, 30));
    const sOut = gesendet.find((n) => n.typ === "probe" && n.nr === 3057 && n.schritt === 1);
    expect(sOut && sOut.typ === "probe" ? sOut.befunde : []).toEqual(
      expect.arrayContaining([expect.stringContaining("ragt über den Rand der Kachel.")]),
    );
  });
});
