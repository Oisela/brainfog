// The drawing kit `Bild` in a real browser: a canvas, steps, parts and handles need a 2D context and
// real layout, which happy-dom does not have. Runs where Playwright with Chromium can be required and
// is skipped otherwise, as erklaer.browser.test.ts (see there).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const erklaerJs = lies("../../public/applet/erklaer.js");
const bildJs = lies("../../public/applet/erklaer-bild.js");
// The app's own tokens: the kit reads its colour roles from them.
const stile = [lies("../design/tokens.css"), "body { margin: 0; padding: 16px; font: 16px/1.4 sans-serif; }", lies("../../public/applet/erklaer.css"), lies("../../public/applet/erklaer-bild.css")];

// Playwright brings its own types only where it is installed; tsc of the app must not need them.
type Browser = any;
type Page = any;
let chromium: any;
try {
  chromium = createRequire(import.meta.url)("playwright").chromium;
} catch {
  chromium = undefined;
}

// A small tile of the library's kind: two views that come in steps, a handle in the third, one
// ready-made setting. `gemalt` is what the page drew last.
const HTML = `<h2 class="bild-titel">Zwei Ansichten
    <span class="bild-faelle" data-schritt="2" data-teil="faelle"><button type="button" data-fall='{"phi": 180}'>gegenphasig</button></span>
  </h2>
  <div class="bild-flaeche" data-schritt="1"><canvas id="bild"></canvas></div>`;
const SEITE = `
  var phi = 0, px = 120, py = 90;
  window.gemalt = { n: 0 };
  var bild = Bild.start("#bild", { schritte: 3, zeichne: function (g, t, dt) {
    gemalt = { n: gemalt.n + 1, schritt: g.schritt, t: t, dt: dt, still: g.still, B: g.B, H: g.H, phi: phi, blau: g.F.blau };
    g.rechteck(20, 20, 80, 60, { fuellung: g.F.blau });
    g.teil("welle", { x: 20, y: 20, b: 80, h: 60 });
    if (g.ab(2)) {
      g.kreis(200, 50, 20, g.F.rot);
      g.teil("zeiger", { x: 180, y: 30, b: 40, h: 40 });
    }
    if (g.ab(3)) {
      g.griff("punkt", px, py, { titel: "Punkt P", zieh: function (x, y) { px = x; py = y; } });
      g.teil("punkt", { x: px - 10, y: py - 10, b: 20, h: 20 });
    }
  } });
  Erklaer.regler("phi", { titel: "Phase", von: 0, bis: 360, wert: 0, schritt: 1, einheit: "°" }, function (w) { phi = w; bild.neu(); });`;

async function kachel(page: Page, groesse = { b: 800, h: 600 }) {
  const doc = `<!doctype html><html><head>${stile.map((s) => `<style>${s}</style>`).join("")}</head><body>${HTML}<script>${erklaerJs}</script><script>${bildJs}</script><script>${SEITE}</script></body></html>`;
  await page.setContent("<!doctype html><body style='margin:0'></body>");
  await page.evaluate(
    ([doc, b, h]: readonly [string, number, number]) =>
      new Promise<void>((fertig) => {
        const w = window as unknown as { antworten: Record<string, unknown>[] };
        w.antworten = [];
        window.addEventListener("message", (e) => {
          w.antworten.push(e.data);
          if (e.data?.typ === "puls") fertig();
        });
        const f = document.createElement("iframe");
        f.id = "k";
        f.style.cssText = `border:0;display:block;width:${b}px;height:${h}px`;
        f.srcdoc = doc as string;
        document.body.appendChild(f);
      }),
    [doc, groesse.b, groesse.h] as const,
  );
  const frame = page.frames()[1];
  let nr = 0;
  const sende = (d: object) => frame.evaluate((d: object) => window.dispatchEvent(new MessageEvent("message", { source: window.parent, data: { protokoll: 1, ...d } })), d);
  const befehl = (b: object) => sende({ typ: "befehl", nr: ++nr, befehl: b });
  const antworten = (): Promise<Record<string, any>[]> => page.evaluate(() => (window as unknown as { antworten: Record<string, unknown>[] }).antworten);
  const gemalt = (): Promise<Record<string, any>> => frame.evaluate(() => (window as unknown as { gemalt: object }).gemalt);
  // Where a handle is: the kit moves it with a transform, relative to the canvas.
  const griff = (): Promise<{ da: boolean; x: number; y: number; name: string | null; mitteX: number; mitteY: number }> =>
    frame.evaluate(() => {
      const el = document.querySelector<HTMLElement>(".bild-griff");
      if (!el) return { da: false, x: NaN, y: NaN, name: null, mitteX: NaN, mitteY: NaN };
      const m = /translate\(([-\d.]+)px, ?([-\d.]+)px\)/.exec(el.style.transform);
      const r = el.getBoundingClientRect();
      return { da: getComputedStyle(el).display !== "none", x: Number(m?.[1]), y: Number(m?.[2]), name: el.getAttribute("aria-label"), mitteX: r.left + r.width / 2, mitteY: r.top + r.height / 2 };
    });
  // A step fades in, and what is not yet visible takes neither the focus nor the mouse.
  const zuSehen = (sel: string) => frame.waitForFunction((sel: string) => getComputedStyle(document.querySelector(sel)!).visibility === "visible", sel);
  return { frame, sende, befehl, antworten, gemalt, griff, zuSehen };
}

describe.skipIf(!chromium)("Zeichen-Baukasten im Browser", () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium!.launch();
    page = await browser.newPage();
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });

  async function probe(k: Awaited<ReturnType<typeof kachel>>, nr: number) {
    await k.sende({ typ: "probe", nr });
    await page.waitForFunction((nr: number) => (window as unknown as { antworten: { typ: string; nr?: number }[] }).antworten.some((a) => a.typ === "probe_ende" && a.nr === nr), nr);
    const alle = (await k.antworten()).filter((a) => a.nr === nr);
    return { schritte: alle.filter((a) => a.typ === "probe"), ende: alle.find((a) => a.typ === "probe_ende")! };
  }

  it("draws at once, on a canvas that fills what the title and the sliders leave, in the tokens' colours", async () => {
    const { frame, gemalt } = await kachel(page);
    const g = await gemalt();
    expect(g.n).toBeGreaterThan(0);
    const flaeche = await frame.evaluate(() => {
      const canvas = document.querySelector("canvas")!;
      const c = canvas.getBoundingClientRect();
      const leiste = document.querySelector(".erklaer-leiste")!.getBoundingClientRect();
      return { b: canvas.clientWidth, h: canvas.clientHeight, unten: c.bottom, leiste: leiste.top, hoch: document.documentElement.scrollHeight - innerHeight };
    });
    expect([g.B, g.H]).toEqual([flaeche.b, flaeche.h]);
    expect(flaeche.h).toBeGreaterThan(300);
    expect(flaeche.unten).toBeLessThanOrEqual(flaeche.leiste);
    // The tile does not scroll.
    expect(flaeche.hoch).toBe(0);
    expect(g.blau).toBe("#3d5a80");
  });

  it("counts its steps and lists a part reported with g.teil in the probe only from its step on", async () => {
    const k = await kachel(page);
    const frisch = await probe(k, 1);
    expect(frisch.ende).toMatchObject({ schritte: 3, teile: ["faelle", "punkt", "regler-phi", "welle", "zeiger"], regler: ["phi"] });
    const jeSchritt = [
      ["regler-phi", "welle"],
      ["faelle", "regler-phi", "welle", "zeiger"],
      ["faelle", "punkt", "regler-phi", "welle", "zeiger"],
    ];
    expect(frisch.schritte.map((s) => s.teile)).toEqual(jeSchritt);
    expect(frisch.schritte.flatMap((s) => s.befunde)).toEqual([]);
    // The same again once every part has been drawn: a part of a later step has no place in an earlier one.
    await k.befehl({ schritt: 3 });
    await k.befehl({ schritt: 1 });
    expect((await probe(k, 2)).schritte.map((s) => s.teile)).toEqual(jeSchritt);
    // The page learns the step it stands on, back where it was before the probe.
    await k.frame.waitForFunction(() => (window as unknown as { gemalt: { schritt: number } }).gemalt.schritt === 1);
  });

  it("answers the tutor for a part of the canvas: not before its step, and then where it was drawn", async () => {
    const k = await kachel(page);
    const kreis = { zeige: { art: "kreis", teil: "zeiger" } };
    for (const b of [{ schritt: 1 }, kreis, { schritt: 2 }, kreis, { schritt: 1 }, kreis, { schritt: 2 }, kreis]) await k.befehl(b);
    const a = (await k.antworten()).filter((a) => typeof a.nr === "number");
    expect(a.map((x) => x.typ)).toEqual(["getan", "befehl_fehler", "getan", "getan", "getan", "befehl_fehler", "getan", "getan"]);
    // Never drawn yet, the frame does not know the part; drawn once, it has no place in the earlier step.
    expect(a[1].grund).toBe("Teil „zeiger“ gibt es nicht; es gibt: faelle, regler-phi, welle.");
    expect(a[5].grund).toBe("Teil „zeiger“ hat gerade keine Stelle.");
    const lage = await k.frame.evaluate(() => {
      const c = document.querySelector("canvas")!.getBoundingClientRect();
      const r = document.querySelector(".erklaer-zeige g[data-art=kreis] path")!.getBoundingClientRect();
      return { x: r.left + r.width / 2 - c.left, y: r.top + r.height / 2 - c.top };
    });
    expect(Math.abs(lage.x - 200)).toBeLessThan(2);
    expect(Math.abs(lage.y - 50)).toBeLessThan(2);
  });

  it("gives a handle that is a named button, moves with the arrow keys and goes with its step", async () => {
    const k = await kachel(page);
    await k.befehl({ schritt: 2 });
    expect((await k.griff()).da).toBe(false);
    await k.befehl({ schritt: 3 });
    expect(await k.griff()).toMatchObject({ da: true, x: 120, y: 90, name: "Punkt P" });
    await k.zuSehen(".bild-griff");
    await k.frame.focus(".bild-griff");
    await page.keyboard.press("ArrowRight");
    expect(await k.griff()).toMatchObject({ x: 128, y: 90 });
    await page.keyboard.press("ArrowUp");
    expect(await k.griff()).toMatchObject({ x: 128, y: 82 });
    // Shift is the fine step.
    await page.keyboard.press("Shift+ArrowLeft");
    await page.keyboard.press("Shift+ArrowDown");
    expect(await k.griff()).toMatchObject({ x: 126, y: 84 });
    // The part that follows the handle is where the handle is now.
    await k.befehl({ zeige: { art: "kreis", teil: "punkt" } });
    const kreis = await k.frame.evaluate(() => {
      const r = document.querySelector(".erklaer-zeige g[data-art=kreis] path")!.getBoundingClientRect();
      return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
    });
    const jetzt = await k.griff();
    expect(Math.abs(kreis.x - jetzt.mitteX)).toBeLessThan(2);
    expect(Math.abs(kreis.y - jetzt.mitteY)).toBeLessThan(2);
    await k.befehl({ schritt: 2 });
    expect((await k.griff()).da).toBe(false);
  });

  it("lets the learner drag a handle with the mouse, kept inside the canvas", async () => {
    const k = await kachel(page);
    await k.befehl({ schritt: 3 });
    await k.zuSehen(".bild-griff");
    const vorher = await k.griff();
    // The centre of the handle lies on its point.
    const canvas = await k.frame.evaluate(() => {
      const c = document.querySelector("canvas")!.getBoundingClientRect();
      return { x: c.left, y: c.top, b: c.width, h: c.height };
    });
    expect(Math.abs(vorher.mitteX - canvas.x - 120)).toBeLessThan(1);
    expect(Math.abs(vorher.mitteY - canvas.y - 90)).toBeLessThan(1);
    await page.mouse.move(vorher.mitteX, vorher.mitteY);
    await page.mouse.down();
    await page.mouse.move(vorher.mitteX + 50, vorher.mitteY + 30, { steps: 4 });
    expect(await k.griff()).toMatchObject({ x: 170, y: 120 });
    await page.mouse.move(canvas.x + canvas.b + 200, vorher.mitteY + 30, { steps: 4 });
    expect(await k.griff()).toMatchObject({ x: canvas.b, y: 120 });
    await page.mouse.up();
    // Let go: the mouse alone moves nothing.
    await page.mouse.move(vorher.mitteX, vorher.mitteY, { steps: 2 });
    expect(await k.griff()).toMatchObject({ x: canvas.b, y: 120 });
  });

  it("sets a slider with a data-fall button, and the frame reports the value as if dragged", async () => {
    const k = await kachel(page);
    await k.befehl({ schritt: 2 });
    await k.zuSehen("[data-fall]");
    await k.frame.click("[data-fall]");
    expect((await k.gemalt()).phi).toBe(180);
    expect(await k.frame.evaluate(() => [document.querySelector<HTMLInputElement>(".erklaer-regler input")!.value, document.querySelector(".erklaer-regler output")!.textContent])).toEqual(["180", "180 °"]);
    // The message crosses the frame's border in a task of its own.
    await page.waitForFunction(() => (window as unknown as { antworten: { typ: string; werte?: { phi: number } }[] }).antworten.some((a) => a.typ === "stand" && a.werte?.phi === 180));
    expect((await k.antworten()).filter((a) => a.typ === "stand").at(-1)).toEqual({ protokoll: 1, typ: "stand", werte: { phi: 180 } });
    // Set through the slider itself, the value snaps to its raster as under the learner's hand.
    await k.frame.evaluate("Bild.stelle({ phi: 90.4 })");
    expect((await k.gemalt()).phi).toBe(90);
  });

  it("runs its time with the frame's pictures, stands still at tempo 0 and with the app's motion off, and still draws", async () => {
    const k = await kachel(page);
    const w = (f: string) => k.frame.waitForFunction(f);
    await w("gemalt.t > 0.05 && gemalt.dt > 0");
    expect((await k.gemalt()).still).toBe(false);
    await k.frame.evaluate("bild.tempo = 0");
    await w("gemalt.dt === 0");
    const halt = await k.gemalt();
    await k.frame.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))));
    expect(await k.gemalt()).toMatchObject({ n: halt.n, t: halt.t });
    await k.frame.evaluate("bild.neu()");
    expect(await k.gemalt()).toMatchObject({ n: halt.n + 1, t: halt.t });
    await k.frame.evaluate("bild.tempo = 2; bild.zeit = 0");
    await w("gemalt.t > 0.05");
    await k.sende({ typ: "init", bewegung: "aus" });
    await w("gemalt.still === true && gemalt.dt === 0");
    const aus = await k.gemalt();
    await k.frame.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))))));
    expect(await k.gemalt()).toMatchObject({ n: aus.n, t: aus.t });
    await k.frame.evaluate("bild.neu()");
    expect(await k.gemalt()).toMatchObject({ n: aus.n + 1, t: aus.t });
  });
});
