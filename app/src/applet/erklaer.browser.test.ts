// The Grundgerüst in a real browser (test points 4 and 11 of 0.8.9): where a mark lies and what
// overlaps needs real layout, which happy-dom does not have. Runs in `npm test` when Playwright with
// Chromium can be required (the cloud has it installed globally, NODE_PATH points there), and is
// skipped otherwise: Playwright is no dependency of the app (see e2e/applet.cjs).
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const erklaerJs = readFileSync(new URL("../../public/applet/erklaer.js", import.meta.url), "utf8");
const erklaerCss = readFileSync(new URL("../../public/applet/erklaer.css", import.meta.url), "utf8");

// Playwright brings its own types only where it is installed; tsc of the app must not need them.
type Browser = any;
type Page = any;
type Frame = any;
let chromium: any;
try {
  chromium = createRequire(import.meta.url)("playwright").chromium;
} catch {
  chromium = undefined;
}

// The tile as the app frames it: its own window in an iframe of the planned size, the host listening.
const TOKENS = ":root { --paper: #f3f4f2; --sheet: #fbfbfa; --rule: #d3d6d0; --ink: #1d2024; --accent: #2b55a3; --due: #a14a1f; --bad: #b02f25; --s2: 8px; --s3: 12px; --s4: 16px; } body { margin: 0; font: 16px/1.4 sans-serif; }";
async function kachel(page: Page, html: string, seite = "", groesse = { b: 400, h: 300 }) {
  const doc = `<!doctype html><html><head><style>${TOKENS}</style><style>${erklaerCss}</style></head><body>${html}<script>${erklaerJs}</script><script>${seite}</script></body></html>`;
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
        f.style.cssText = `border:0;width:${b}px;height:${h}px`;
        f.srcdoc = doc as string;
        document.body.appendChild(f);
      }),
    [doc, groesse.b, groesse.h] as const,
  );
  const frame = page.frames()[1];
  const sende = (d: object) => frame.evaluate((d: object) => window.dispatchEvent(new MessageEvent("message", { source: window.parent, data: { protokoll: 1, ...d } })), d);
  const antworten = (): Promise<Record<string, unknown>[]> => page.evaluate(() => (window as unknown as { antworten: Record<string, unknown>[] }).antworten);
  return { frame, sende, antworten };
}

// Centre of an element of the tile, in page pixels of the tile.
const mitte = (frame: Frame, sel: string): Promise<{ x: number; y: number; b: number }> =>
  frame.evaluate((sel: string) => {
    const r = document.querySelector(sel)!.getBoundingClientRect();
    return { x: r.left + r.width / 2, y: r.top + r.height / 2, b: r.width };
  }, sel);

describe.skipIf(!chromium)("Grundgerüst im Browser", () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => {
    browser = await chromium!.launch();
    page = await browser.newPage();
  }, 30_000);
  afterAll(async () => {
    await browser?.close();
  });

  const SKIZZE = `<svg viewBox="0 0 400 300" style="display:block;width:100%">
      <g data-schritt="1"><line x1="200" y1="10" x2="200" y2="290" stroke="black"/></g>
      <g data-schritt="2" data-teil="zylinder"><rect x="130" y="80" width="140" height="140" fill="none" stroke="black"/></g>
    </svg>`;

  it("lays the circle around the part, and there again after the tile grew (test point 4)", async () => {
    const { frame, sende, antworten } = await kachel(page, SKIZZE);
    await sende({ typ: "befehl", nr: 1, befehl: { schritt: 2 } });
    await sende({ typ: "befehl", nr: 2, befehl: { zeige: { art: "kreis", teil: "zylinder" } } });
    expect((await antworten()).filter((a) => a.typ === "getan").map((a) => a.nr)).toEqual([1, 2]);
    const teil = await mitte(frame, "[data-teil=zylinder]");
    const kreis = await mitte(frame, ".erklaer-zeige g[data-art=kreis] path");
    expect(Math.abs(kreis.x - teil.x)).toBeLessThan(2);
    expect(Math.abs(kreis.y - teil.y)).toBeLessThan(2);
    expect(kreis.b).toBeGreaterThan(teil.b);

    await page.evaluate(() => {
      const f = document.getElementById("k")!;
      f.style.width = "700px";
      f.style.height = "540px";
    });
    await frame.waitForFunction(() => document.querySelectorAll(".erklaer-zeige g[data-art=kreis] path").length === 1 && innerWidth === 700);
    await new Promise((r) => setTimeout(r, 100));
    const teil2 = await mitte(frame, "[data-teil=zylinder]");
    const kreis2 = await mitte(frame, ".erklaer-zeige g[data-art=kreis] path");
    expect(teil2.x).toBeGreaterThan(teil.x + 100);
    expect(Math.abs(kreis2.x - teil2.x)).toBeLessThan(2);
    expect(Math.abs(kreis2.y - teil2.y)).toBeLessThan(2);
  });

  // Until nothing moves any more: the mouse has drawn and has come to rest.
  async function ruht(frame: Frame) {
    for (let i = 0; i < 2; i++) {
      await new Promise((r) => setTimeout(r, 120));
      await frame.waitForFunction(() => document.getAnimations().length === 0);
    }
  }
  // Where the mouse is, and what of the tile's content lies under it (text by its line boxes, drawings
  // by what a click there would hit).
  const maus = (frame: Frame): Promise<{ zahl: number; x: number; y: number; unter: string[] }> =>
    frame.evaluate(() => {
      const m = document.querySelectorAll(".erklaer-maus");
      if (m.length === 0) return { zahl: 0, x: NaN, y: NaN, unter: [] };
      const r = m[0].getBoundingClientRect();
      const unter = new Set<string>();
      const gang = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      const bereich = document.createRange();
      for (let t = gang.nextNode(); t; t = gang.nextNode()) {
        if (!t.textContent!.trim() || t.parentElement!.closest("script, style")) continue;
        bereich.selectNodeContents(t);
        for (const q of bereich.getClientRects()) if (q.left < r.right && q.right > r.left && q.top < r.bottom && q.bottom > r.top) unter.add(t.textContent!.trim());
      }
      for (let x = r.left; x <= r.right; x += 1) {
        for (let y = r.top; y <= r.bottom; y += 1) {
          for (const e of document.elementsFromPoint(x, y)) if (e instanceof SVGGeometryElement) unter.add(e.tagName);
        }
      }
      return { zahl: m.length, x: r.left, y: r.top, unter: [...unter] };
    });

  const TAFEL = `<div style="padding:16px">
      <p data-schritt="1" style="margin:0 0 8px">Eine <span data-teil="wort">Ladung</span> im Feld erfährt eine Kraft.</p>
      <svg data-schritt="2" width="300" height="60" style="display:block"><line x1="0" y1="30" x2="300" y2="30" stroke="black"/><circle cx="150" cy="30" r="20" fill="none" stroke="black"/></svg>
      <p data-schritt="2" style="margin:0">Sie zeigt entlang der Feldlinie nach rechts außen.</p>
    </div>`;

  it("has one mouse that comes with the step, travels and draws although the system asks for less motion, and rests on nothing (rules 1, 2, 8)", async () => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    try {
      const { frame, sende } = await kachel(page, TAFEL, "", { b: 420, h: 300 });
      await sende({ typ: "init", tempo: 2 });
      await sende({ typ: "befehl", nr: 1, befehl: { schritt: 1 } });
      await ruht(frame);
      // #2021: no active zeige command on step 1 -> mouse stays hidden.
      expect(await maus(frame)).toMatchObject({ zahl: 0 });
      // A strike ends on its word: the mouse travels there, draws, and then leaves the word.
      await sende({ typ: "befehl", nr: 2, befehl: { zeige: { art: "streichen", teil: "wort" } } });
      expect(await frame.evaluate(() => document.getAnimations().length)).toBeGreaterThan(0);
      await ruht(frame);
      expect(await frame.evaluate(() => getComputedStyle(document.querySelector(".erklaer-strich")!).strokeDashoffset)).toBe("0px");
      const nachStrich = await maus(frame);
      expect(nachStrich).toMatchObject({ zahl: 1, unter: [] });
      // Rule 10: right of or below the place, not left of it.
      const wort = await mitte(frame, "[data-teil=wort]");
      expect(nachStrich.x).toBeGreaterThan(wort.x - wort.b / 2 - 4);
      // #2021: a step without an active zeige command hides the mouse instead of parking it in empty space.
      await sende({ typ: "befehl", nr: 3, befehl: { schritt: 2 } });
      await ruht(frame);
      expect(await maus(frame)).toMatchObject({ zahl: 0 });
      await sende({ typ: "befehl", nr: 4, befehl: { zeige: { art: "zeiger", teil: "wort" } } });
      await ruht(frame);
      expect(await maus(frame)).toMatchObject({ zahl: 1 });
      await sende({ typ: "befehl", nr: 5, befehl: { weg: true } });
      await ruht(frame);
      expect(await maus(frame)).toMatchObject({ zahl: 0 });
    } finally {
      await page.emulateMedia({ reducedMotion: null });
    }
  }, 30_000);

  async function probe(html: string, seite = "", groesse?: { b: number; h: number }, zeichen: object[] = []) {
    const { sende, antworten } = await kachel(page, html, seite, groesse);
    await sende({ typ: "probe", nr: 1, zeichen });
    await page.waitForFunction(() => (window as unknown as { antworten: { typ: string }[] }).antworten.some((a) => a.typ === "probe_ende"));
    return (await antworten()).filter((a) => a.typ === "probe") as { schritt: number; befunde: string[] }[];
  }

  it("rejects labels that overlap, naming the step and both texts (test point 11)", async () => {
    const schritte = await probe(`
      <div style="position:relative;height:200px">
        <span data-schritt="1" style="position:absolute;left:20px;top:20px">Ladung</span>
        <span data-schritt="2" style="position:absolute;left:34px;top:24px">Feld E</span>
        <span data-schritt="2" style="position:absolute;left:200px;top:100px">frei</span>
      </div>`);
    expect(schritte.map((s) => s.schritt)).toEqual([1, 2]);
    expect(schritte[0].befunde).toEqual([]);
    expect(schritte[1].befunde).toEqual(["Schritt 2: „Ladung“ überdeckt „Feld E“."]);
  });

  // One <text> is one label, however many <tspan> it has: an index is no second label on top.
  it("takes an SVG text with tspans as one label", async () => {
    const index = '<svg width="300" height="100"><text x="20" y="40" font-size="20">E<tspan baseline-shift="sub">z</tspan> = 0</text></svg>';
    expect((await probe(index)).flatMap((s) => s.befunde)).toEqual([]);
    const darauf = await probe(`<div style="position:relative">${index}<span style="position:absolute;left:24px;top:22px">Feld</span></div>`);
    expect(darauf[0].befunde).toEqual(["Schritt 0: „Ez = 0“ überdeckt „Feld“."]);
  });

  // #2206: a box of symbols over the dashed parabola, or a label on it, is a finding; beside it none.
  it("rejects a box or a label on a curve or an SVG label, and passes them beside it", async () => {
    const bild = (html: string) => `<div style="position:relative;width:400px;height:200px">
        <svg width="400" height="200" style="position:absolute;left:0;top:0">
          <line class="gitter" x1="200" y1="0" x2="200" y2="200" stroke="#ddd"/>
          <path data-teil="parabel" d="M20,20 Q200,360 380,20" fill="none" stroke="black" stroke-dasharray="6 4"/>
          <text x="170" y="100" font-size="16">m ω² x²</text>
        </svg>${html}</div>`;
    const kasten = (oben: number, attr = "") => `<div${attr} style="position:absolute;left:150px;top:${oben}px;padding:6px;border:1px solid #888;background:#fff;white-space:nowrap">Symbole: m Masse</div>`;
    expect((await probe(bild(kasten(160)), "", { b: 420, h: 300 }))[0].befunde).toEqual(["Schritt 0: „Symbole: m Masse“ liegt auf der Zeichnung „parabel“."]);
    expect((await probe(bild(kasten(80)), "", { b: 420, h: 300 }))[0].befunde).toContain("Schritt 0: „Symbole: m Masse“ liegt auf „m ω² x²“.");
    // A box shown via data-schritt="1" (directly or on its parent) carries erklaer-an and must still be checked.
    expect((await probe(bild(kasten(160, ' data-schritt="1"')), "", { b: 420, h: 300 }))[0].befunde).toEqual([
      "Schritt 1: „Symbole: m Masse“ liegt auf der Zeichnung „parabel“.",
    ]);
    expect((await probe(bild(`<div data-schritt="1">${kasten(160)}</div>`), "", { b: 420, h: 300 }))[0].befunde).toEqual([
      "Schritt 1: „Symbole: m Masse“ liegt auf der Zeichnung „parabel“.",
    ]);
    // Pure padding/border overlap: the glyphs sit above the curve, only padding/border covers it.
    const nurRand = '<div data-schritt="1" style="position:absolute;left:150px;top:145px;padding:4px 6px 50px;border:2px solid #888;background:#fff;white-space:nowrap">Nur Rand</div>';
    expect((await probe(bild(nurRand), "", { b: 420, h: 300 }))[0].befunde).toEqual([
      "Schritt 1: „Nur Rand“ liegt auf der Zeichnung „parabel“.",
    ]);
    const marke = '<span style="position:absolute;left:190px;top:180px">x</span>';
    expect((await probe(bild(marke), "", { b: 420, h: 300 }))[0].befunde).toEqual(["Schritt 0: „x“ liegt auf der Zeichnung „parabel“."]);
    // Beside the curve (even over a decorative .gitter line): no finding.
    expect((await probe(bild(kasten(10)), "", { b: 420, h: 300 })).flatMap((s) => s.befunde)).toEqual([]);
  });

  it("reports text and parts that stick out of the tile, and a slider without room", async () => {
    const schritte = await probe(
      `<div style="position:relative;height:120px">
        <span data-schritt="1" style="position:absolute;left:330px;top:10px;white-space:nowrap">zu weit rechts</span>
        <svg data-schritt="1" data-teil="pfeil" style="position:absolute;left:100px;top:60px" width="400" height="20"></svg>
      </div>`,
      "Erklaer.regler('lambda', { titel: 'Ladung pro Länge in nC/m', von: 0, bis: 2, wert: 1 }, function () {});",
      { b: 400, h: 300 },
    );
    expect(schritte[0].befunde).toEqual([
      "Schritt 1: Text „zu weit rechts“ ragt über den Rand der Kachel.",
      "Schritt 1: Teil „pfeil“ ragt über den Rand der Kachel.",
    ]);
    const eng = await probe("<p>x</p>", "Erklaer.regler('lambda', { titel: 'Ladung pro Länge', von: 0, bis: 2, wert: 1, einheit: 'nC/m' }, function () {});", { b: 160, h: 300 });
    expect(eng[0].befunde).toContain("Schritt 0: Regler „lambda“ hat keinen Platz.");
  });

  // Rules 4 and 11, with real KaTeX: a fraction and a root stick out of KaTeX's own line box.
  const katexJs = readFileSync(new URL("../../node_modules/katex/dist/katex.min.js", import.meta.url), "utf8");
  const katexCss = readFileSync(new URL("../../node_modules/katex/dist/katex.min.css", import.meta.url), "utf8");
  const FORMELN = `<style>${katexCss}</style><script>${katexJs}</script><div style="padding:24px">
      <svg data-schritt="1" width="300" height="80" style="display:block"><line x1="150" y1="0" x2="150" y2="80" stroke="black"/><rect data-teil="kasten" x="110" y="20" width="80" height="40" fill="none" stroke="black"/></svg>
      <p data-schritt="2" style="margin:24px 0"><span data-teil="formel" data-tex="E=\\htmlData{teil=bruch}{\\frac{1}{2}mv^2}+\\sqrt{\\frac{k}{m}}"></span></p>
      <p data-schritt="2" style="margin:24px 0"><span data-teil="satz">bleibt gleich</span></p>
    </div>`;
  const SETZE = 'document.querySelectorAll("[data-tex]").forEach(function (e) { katex.render(e.getAttribute("data-tex"), e, { trust: true, strict: false }); });';

  it("frames the real outline of a formula, so the frame cuts neither fraction nor root (rule 4)", async () => {
    const { frame, sende } = await kachel(page, FORMELN, SETZE, { b: 420, h: 400 });
    await sende({ typ: "init", tempo: 2 });
    await sende({ typ: "befehl", nr: 1, befehl: { schritt: 2 } });
    await sende({ typ: "befehl", nr: 2, befehl: { zeige: { art: "kreis", teil: "formel" } } });
    const luft = await frame.evaluate(() => {
      const rahmen = document.querySelector(".erklaer-zeige g[data-art=kreis] path")!.getBoundingClientRect();
      const bereich = document.createRange();
      const gang = document.createTreeWalker(document.querySelector("[data-teil=formel] .katex-html")!, NodeFilter.SHOW_TEXT);
      let knapp = Infinity;
      for (let t = gang.nextNode(); t; t = gang.nextNode()) {
        bereich.selectNodeContents(t);
        const q = bereich.getBoundingClientRect();
        if (q.width > 0) knapp = Math.min(knapp, q.left - rahmen.left, q.top - rahmen.top, rahmen.right - q.right, rahmen.bottom - q.bottom);
      }
      return knapp;
    });
    expect(luft).toBeGreaterThanOrEqual(4);
  });

  it("reports per step a frame through a formula or a line of a drawing and a marker over something foreign, and passes clean marks (rules 4, 11)", async () => {
    const z = (schritt: number, art: string, teil: string, nach?: string) => ({ schritt, zeige: { art, teil, ...(nach ? { nach } : {}) } });
    const sauber = await probe(FORMELN, SETZE, { b: 420, h: 400 }, [z(2, "kreis", "formel"), z(2, "farbe", "bruch"), z(2, "streichen", "satz"), z(2, "zeiger", "kasten")]);
    expect(sauber.flatMap((s) => s.befunde)).toEqual([]);
    const schritte = await probe(FORMELN, SETZE, { b: 420, h: 400 }, [z(1, "kreis", "kasten"), z(1, "farbe", "kasten"), z(2, "kreis", "bruch"), z(2, "pfeil", "formel", "gibtsnicht")]);
    expect(schritte.map((s) => s.befunde)).toEqual([
      ["Schritt 1: Der Kreis um „kasten“ läuft durch die Zeichnung.", "Schritt 1: Der Marker auf „kasten“ liegt über der Zeichnung."],
      [
        "Schritt 2: Zeichen geht nicht: Teil „gibtsnicht“ gibt es nicht; es gibt: bruch, formel, kasten, satz.",
        expect.stringMatching(/^Schritt 2: Der Kreis um „bruch“ läuft durch „E=.*“\. Für einen Teil mitten in einer Formel nimm `farbe` \(Markerstrich\)\.$/),
      ],
    ]);
  });

  it("reports a mouse that finds no free place to rest (rule 2)", async () => {
    const voll = `<p data-schritt="1" style="margin:0;font-size:12px;line-height:1;word-break:break-all">${"Feld".repeat(140)}</p>`;
    const schritte = await probe(voll, "", { b: 160, h: 110 });
    expect(schritte[0].befunde).toContainEqual(expect.stringMatching(/^Schritt 1: Die Maus findet keinen freien Platz und steht auf „Feld.*“; lass rechts neben oder unter der Stelle Platz\.$/));
  });

  it("on `ende` a tile with all its drawing in steps shows it, where step 0 shows none (LK1)", async () => {
    const { frame, sende, antworten } = await kachel(page, SKIZZE);
    const zu_sehen = () => frame.evaluate(() => getComputedStyle(document.querySelector("[data-teil=zylinder]")!).visibility);
    expect(await zu_sehen()).toBe("hidden");
    await sende({ typ: "befehl", nr: 1, befehl: { ende: true } });
    expect((await antworten()).find((a) => a.nr === 1)?.typ).toBe("getan");
    // Fades in at the app's tempo; within its 450 ms it is there.
    await frame.waitForFunction(() => getComputedStyle(document.querySelector("[data-teil=zylinder]")!).visibility === "visible", null, { timeout: 2000 });
  });

  const LEER = "Die Kachel zeigt außer Titel und Reglern nichts";
  it("rejects a tile that draws only after a slider event, and passes one that draws at the start value (LK1)", async () => {
    const titel = '<h2>Freies Teilchen</h2><canvas width="300" height="150"></canvas>';
    const male = "function male(t) { var g = document.querySelector('canvas').getContext('2d'); g.clearRect(0, 0, 300, 150); g.fillRect(10 + t, 10, 40, 40); }";
    const spaet = await probe(titel, `${male} Erklaer.regler('t', { titel: 'Zeit', von: 0, bis: 5, wert: 0, einheit: 's' }, function () {}); document.querySelector('.erklaer-leiste input').addEventListener('input', function (e) { male(+e.target.value); });`, { b: 420, h: 400 });
    expect(spaet.flatMap((s) => s.befunde)).toContainEqual(expect.stringContaining(LEER));
    const sofort = await probe(titel, `${male} Erklaer.regler('t', { titel: 'Zeit', von: 0, bis: 5, wert: 0, einheit: 's' }, male);`, { b: 420, h: 400 });
    expect(sofort.flatMap((s) => s.befunde)).toEqual([]);
    // Text alone is content too; a title alone is not.
    expect((await probe("<h2>Nur ein Titel</h2>")).flatMap((s) => s.befunde)).toContainEqual(expect.stringContaining(LEER));
  });

  it("finds nothing on a clean tile with a slider", async () => {
    const schritte = await probe(
      SKIZZE + '<p data-schritt="2">Der Zylinder hat den Radius r.</p>',
      "Erklaer.regler('lambda', { titel: 'λ', von: -3, bis: 3, wert: 1, schritt: 0.5, einheit: 'nC/m' }, function () {});",
      { b: 420, h: 460 },
    );
    expect(schritte.flatMap((s) => s.befunde)).toEqual([]);
  });

  // H3 / #2206: every shipped template in crates/lern-core/src/erklaer/vorlagen/ must pass the probe cleanly.
  it("passes all 6 shipped erklaer templates without probe findings", async () => {
    const tokensCss = readFileSync(new URL("../design/tokens.css", import.meta.url), "utf8");
    const tafelRahmenCss = readFileSync(new URL("./tafel-rahmen.css", import.meta.url), "utf8");
    const autoRenderJs = readFileSync(new URL("../../node_modules/katex/dist/contrib/auto-render.min.js", import.meta.url), "utf8");
    const renderMath =
      'renderMathInElement(document.body, { delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }], throwOnError: false });';
    for (const name of ["geruest", "funktion", "strahlengang", "feldlinien", "vektoren", "3d"]) {
      const raw = readFileSync(new URL(`../../../crates/lern-core/src/erklaer/vorlagen/${name}.html`, import.meta.url), "utf8");
      const match = raw.match(/<script>([\s\S]*?)<\/script>/);
      const markup = match ? raw.replace(match[0], "") : raw;
      const skript = match ? match[1] : "";
      const html = `<style>${tokensCss}</style><style>${tafelRahmenCss}</style><style>${katexCss}</style><script>${katexJs}</script><script>${autoRenderJs}</script>${markup}`;
      const schritte = await probe(html, `${renderMath}\n${skript}`, { b: 960, h: 540 });
      expect(schritte.flatMap((s) => s.befunde), `Vorlage ${name}`).toEqual([]);
    }
  }, 30_000);

  it("centers display formulas cleanly and scales wide ones without overflow findings on a 560px tile (#3055)", async () => {
    const tokensCss = readFileSync(new URL("../design/tokens.css", import.meta.url), "utf8");
    const tafelRahmenCss = readFileSync(new URL("./tafel-rahmen.css", import.meta.url), "utf8");
    const autoRenderJs = readFileSync(new URL("../../node_modules/katex/dist/contrib/auto-render.min.js", import.meta.url), "utf8");
    const renderMath =
      'renderMathInElement(document.body, { delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }], throwOnError: false });';
    const html = `<style>${tokensCss}</style><style>${tafelRahmenCss}</style><style>${katexCss}</style><style>${erklaerCss}</style><script>${katexJs}</script><script>${autoRenderJs}</script>
      <div class="formel-zeile" data-schritt="1" data-teil="kurz">$$E_n = \\hbar\\omega\\left(n + \\dfrac{1}{2}\\right)$$</div>
      <div class="formel-zeile" data-schritt="2" data-teil="sehrlang">$$\\psi_n(x) = \\dfrac{1}{\\sqrt{2^n n!}}\\left(\\dfrac{m\\omega}{\\pi\\hbar}\\right)^{1/4} e^{-\\frac{m\\omega x^2}{2\\hbar}} H_n\\!\\left(\\sqrt{\\dfrac{m\\omega}{\\hbar}}\\,x\\right) = \\sum_{k=0}^{\\lfloor n/2\\rfloor} c_{n,k}\\,\\xi^{n-2k} e^{-\\xi^2/2} + \\int_{-\\infty}^{\\infty} \\tilde{\\psi}_n(k) e^{ikx}\\,\\mathrm{d}k$$</div>`;
    const schritte = await probe(html, renderMath, { b: 560, h: 540 });
    expect(schritte.flatMap((s) => s.befunde)).toEqual([]);
  }, 30_000);

  it("fits a moderately wide display formula to scrollWidth <= clientWidth without dropping below 1rem (#3055)", async () => {
    const tokensCss = readFileSync(new URL("../design/tokens.css", import.meta.url), "utf8");
    const tafelRahmenCss = readFileSync(new URL("./tafel-rahmen.css", import.meta.url), "utf8");
    const autoRenderJs = readFileSync(new URL("../../node_modules/katex/dist/contrib/auto-render.min.js", import.meta.url), "utf8");
    const renderMath =
      'renderMathInElement(document.body, { delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }], throwOnError: false });';
    const html = `<style>${tokensCss}</style><style>${tafelRahmenCss}</style><style>${katexCss}</style><style>${erklaerCss}</style><script>${katexJs}</script><script>${autoRenderJs}</script>
      <div id="wrap" data-schritt="1">$$a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9 + a_{10} + a_{11} + a_{12}$$</div>`;
    const { frame, sende } = await kachel(page, html, renderMath, { b: 900, h: 300 });
    await sende({ typ: "init" });
    await sende({ typ: "befehl", nr: 1, befehl: { schritt: 1 } });
    await frame.waitForSelector("#wrap .katex-display .katex");
    const natural = await frame.evaluate(() => {
      const k = document.querySelector("#wrap .katex-display .katex")!;
      const r = document.createRange();
      r.selectNodeContents(k.querySelector(".katex-html")!);
      const cs = getComputedStyle(document.body);
      const pad = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
      return { w: r.getBoundingClientRect().width, fs: parseFloat(getComputedStyle(k).fontSize), pad };
    });
    const zielBreite = Math.ceil(natural.w * 0.95 + natural.pad);
    await page.evaluate((b: number) => {
      const f = document.getElementById("k")!;
      f.style.width = `${b}px`;
    }, zielBreite);
    await frame.waitForFunction((b: number) => innerWidth === b, zielBreite);
    await sende({ typ: "init" });
    await new Promise((r) => setTimeout(r, 80));
    const nachher = await frame.evaluate(() => {
      const kd = document.querySelector("#wrap .katex-display")!;
      const k = kd.querySelector(".katex")!;
      const rootFs = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      return {
        scrollW: kd.scrollWidth,
        clientW: kd.clientWidth,
        fs: parseFloat(getComputedStyle(k).fontSize),
        rootFs,
      };
    });
    expect(nachher.fs).toBeGreaterThanOrEqual(nachher.rootFs - 0.01);
    expect(nachher.fs).toBeLessThan(natural.fs);
    expect(nachher.scrollW).toBeLessThanOrEqual(nachher.clientW);
  }, 30_000);

  it("does not report a false overlap between a scrolled long formula and a neighbour in a 2-column grid (#3055)", async () => {
    const tokensCss = readFileSync(new URL("../design/tokens.css", import.meta.url), "utf8");
    const tafelRahmenCss = readFileSync(new URL("./tafel-rahmen.css", import.meta.url), "utf8");
    const autoRenderJs = readFileSync(new URL("../../node_modules/katex/dist/contrib/auto-render.min.js", import.meta.url), "utf8");
    const renderMath =
      'renderMathInElement(document.body, { delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }], throwOnError: false });';
    const html = `<style>${tokensCss}</style><style>${tafelRahmenCss}</style><style>${katexCss}</style><style>${erklaerCss}</style><script>${katexJs}</script><script>${autoRenderJs}</script>
      <div data-schritt="1" style="display:grid;grid-template-columns:1fr 1fr;gap:12px">
        <div class="formel-zeile">$$a_1 + a_2 + a_3 + a_4 + a_5 + a_6 + a_7 + a_8 + a_9 + a_{10} + a_{11} + a_{12}$$</div>
        <div class="formel-zeile">$$F = ma$$</div>
      </div>`;
    for (const breite of [800, 560, 480]) {
      const schritte = await probe(html, renderMath, { b: breite, h: 300 });
      expect(schritte.flatMap((s) => s.befunde), `Breite ${breite}`).toEqual([]);
    }
  }, 30_000);

  it("draws a circle tightly around a short display formula instead of spanning the whole .formel-zeile box (#3055)", async () => {
    const tokensCss = readFileSync(new URL("../design/tokens.css", import.meta.url), "utf8");
    const tafelRahmenCss = readFileSync(new URL("./tafel-rahmen.css", import.meta.url), "utf8");
    const autoRenderJs = readFileSync(new URL("../../node_modules/katex/dist/contrib/auto-render.min.js", import.meta.url), "utf8");
    const renderMath =
      'renderMathInElement(document.body, { delimiters: [{ left: "$$", right: "$$", display: true }, { left: "$", right: "$", display: false }], throwOnError: false });';
    const html = `<style>${tokensCss}</style><style>${tafelRahmenCss}</style><style>${katexCss}</style><style>${erklaerCss}</style><script>${katexJs}</script><script>${autoRenderJs}</script>
      <div class="formel-zeile" data-schritt="1" data-teil="kurz">$$E_n = \\hbar\\omega\\left(n + \\dfrac{1}{2}\\right)$$</div>`;
    const { frame, sende } = await kachel(page, html, renderMath, { b: 800, h: 300 });
    await sende({ typ: "init", tempo: 2 });
    await sende({ typ: "befehl", nr: 1, befehl: { schritt: 1 } });
    await sende({ typ: "befehl", nr: 2, befehl: { zeige: { art: "kreis", teil: "kurz" } } });
    await frame.waitForSelector(".erklaer-zeige g[data-art=kreis] path");
    const werte = await frame.evaluate(() => {
      const box = document.querySelector("[data-teil=kurz]")!.getBoundingClientRect();
      const kreis = document.querySelector(".erklaer-zeige g[data-art=kreis] path")!.getBoundingClientRect();
      return {
        boxW: box.width,
        kreisW: kreis.width,
        boxMitte: box.left + box.width / 2,
        kreisMitte: kreis.left + kreis.width / 2,
      };
    });
    expect(werte.kreisW).toBeLessThan(werte.boxW * 0.5);
    expect(Math.abs(werte.kreisMitte - werte.boxMitte)).toBeLessThan(4);
  }, 30_000);
});
