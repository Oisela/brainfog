// @vitest-environment happy-dom
import { werkzeug } from "./werkzeug";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL, grossesBrett } from "./beispiel";
import { BrettFlaeche, kameraFuerBlatt } from "./BrettFlaeche";
import { ABSTAND_MIN, andockpunkt, naechsteSeite, BLATT_ZEIGEN, EINHEIT, beschriftung, entzerre, flagge, fahre, fahreUnten, folge, istMatrixZelle, KACHEL_FAHREN, KACHEL_RAND, KACHEL_ZEIGEN, KACHEL_ZOOM_MAX, huelle, MEHRKACHEL_ZOOM_MIN, passeKachel, passeKachelUnten, rad, rahme, rahmeGruppe, randpunkt, SKIZZE_RAND, ueberFenster, umweg, zoomUm, ZOOM_MAX, ZOOM_MIN } from "./geometrie";
import { FERN_AB, UEBERBLICK_AB } from "./fern";
import { KARTEN } from "./karten";
import { abspiel } from "./lektion";
import { sichtbar } from "./stand";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("Kamera", () => {
  it("0.8.21, A2b: back to a sheet taller than the view shows its bottom at 100 %, a short one as `fahre`", () => {
    expect(fahreUnten({ x: 0, y: 0, b: 300, h: 2000 }, 800, 600)).toEqual({ x: 32, y: 600 - 32 - 2000, k: 1 });
    expect(fahreUnten({ x: 0, y: 0, b: 300, h: 200 }, 800, 600)).toEqual(fahre({ x: 0, y: 0, b: 300, h: 200 }, 800, 600));
  });

  it("WB2: fits active column and explanation tile to the viewport without wide empty margins, bounded for small and large views", () => {
    // Tall A4 solution sheet (600 × 850 and 600 × 2000): fits width and never shrinks to an unreadable sliver.
    const blatt = { x: 0, y: 0, b: 600, h: 850 };
    const lang = { x: 0, y: 0, b: 600, h: 2000 };
    for (const [b, h] of [[480, 600], [800, 600], [1200, 750], [1440, 800], [1920, 1000]] as const) {
      const oben = passeKachel(blatt, b, h);
      const unten = passeKachelUnten(lang, b, h);
      expect(oben.k).toBe(unten.k);
      expect(oben.k).toBeGreaterThanOrEqual(ZOOM_MIN);
      expect(oben.k).toBeLessThanOrEqual(KACHEL_ZOOM_MAX);
      // Centered horizontally and never clipped on narrow viewports.
      const breite = blatt.b * oben.k;
      expect(oben.x).toBeCloseTo((b - breite) / 2);
      expect(oben.x).toBeGreaterThanOrEqual(0);
      expect(oben.x + breite).toBeLessThanOrEqual(b + 0.01);
      // Uses available width meaningfully when not yet capped at KACHEL_ZOOM_MAX.
      if (oben.k < KACHEL_ZOOM_MAX) expect(breite / b).toBeGreaterThan(0.85);
      // Top-aligned for passeKachel, bottom-aligned for passeKachelUnten.
      expect(oben.y).toBeCloseTo(KACHEL_RAND);
      expect(unten.y + lang.h * unten.k).toBeCloseTo(h - KACHEL_RAND);
    }

    // 16:9 explanation tile (960 × 540): fits wholly in view without clipping, capped cleanly on large monitors.
    const tafel = { x: 100, y: 50, b: 960, h: 540 };
    for (const [b, h] of [[800, 600], [1280, 720], [1440, 800], [1920, 1000]] as const) {
      const k = passeKachel(tafel, b, h);
      expect(k.k).toBeLessThanOrEqual(KACHEL_ZOOM_MAX);
      expect(k.x + tafel.x * k.k).toBeGreaterThanOrEqual(0);
      expect(k.x + (tafel.x + tafel.b) * k.k).toBeLessThanOrEqual(b + 0.01);
      expect(k.y + tafel.y * k.k).toBeGreaterThanOrEqual(0);
      expect(k.y + (tafel.y + tafel.h) * k.k).toBeLessThanOrEqual(h + 0.01);
      expect(Math.max((tafel.b * k.k) / b, (tafel.h * k.k) / h)).toBeGreaterThan(0.75);
    }

    // Tiny viewport stays finite and within zoom bounds.
    const winzig = passeKachel(tafel, 200, 200);
    expect(Number.isFinite(winzig.k)).toBe(true);
    expect(winzig.k).toBeGreaterThanOrEqual(ZOOM_MIN);
    expect(winzig.k).toBeLessThanOrEqual(KACHEL_ZOOM_MAX);
  });

  it("WB2: pushing/inserting tiles beside or below a solution sheet leaves zero overlaps", () => {
    const teile = [
      { id: "lb1", art: "loesungsblatt", wer: "tutor", kiste: { x: 0, y: 0, b: 600, h: 850 } },
      { id: "th1", art: "tafel", wer: "tutor", kiste: { x: 520, y: 0, b: 960, h: 540 } },
      { id: "txt1", art: "text", wer: "tutor", kiste: { x: 0, y: 800, b: 420, h: 120 } },
      { id: "lb2", art: "loesungsblatt", wer: "tutor", kiste: { x: 580, y: 0, b: 600, h: 850 } },
    ];
    const schub = entzerre(teile);
    const dort = teile.map((t) => ({
      ...t.kiste,
      x: t.kiste.x + (schub.get(t.id)?.[0] ?? 0),
      y: t.kiste.y + (schub.get(t.id)?.[1] ?? 0),
    }));
    for (const [i, u] of dort.entries())
      for (const v of dort.slice(i + 1)) {
        const dx = Math.max(v.x - (u.x + u.b), u.x - (v.x + v.b));
        const dy = Math.max(v.y - (u.y + u.h), u.y - (v.y + v.h));
        expect(Math.max(dx, dy)).toBeGreaterThanOrEqual(ABSTAND_MIN);
      }
  });

  it("zooms around the pointer: the world point under it stays put", () => {
    const vorher = { x: 30, y: -20, k: 0.8 };
    const nachher = zoomUm(vorher, 1.5, 200, 100);
    const welt = (k: typeof vorher) => [(200 - k.x) / k.k, (100 - k.y) / k.k];
    expect(nachher.k).toBeCloseTo(1.2);
    expect(welt(nachher)[0]).toBeCloseTo(welt(vorher)[0]);
    expect(welt(nachher)[1]).toBeCloseTo(welt(vorher)[1]);
  });

  it("keeps the zoom within its limits", () => {
    expect(zoomUm({ x: 0, y: 0, k: 1 }, 100, 0, 0).k).toBe(ZOOM_MAX);
    expect(zoomUm({ x: 0, y: 0, k: 1 }, 0.001, 0, 0).k).toBe(ZOOM_MIN);
  });

  it("pushes tiles down until none lies on one before it, drawings and his own stay (test finding 3)", () => {
    const k = (y: number, h = 100, x = 0) => ({ x, y, b: 200, h });
    const schub = entzerre([
      { id: "rechnung", art: "rechnung", wer: "tutor", kiste: k(0, 460) },
      { id: "text", art: "text", wer: "tutor", kiste: k(340) },
      // Would land on the pushed text: it goes below that one too.
      { id: "graph", art: "graph", wer: "tutor", kiste: k(480) },
      { id: "daneben", art: "graph", wer: "tutor", kiste: k(0, 100, 240) },
      { id: "pfeil", art: "pfeil", wer: "tutor", kiste: k(50) },
      { id: "meins", art: "text", wer: "ich", kiste: k(50) },
    ]);
    // 460 high, 32 px of air (BL1), whole units.
    expect([...schub]).toEqual([["text", [0, 160]], ["graph", [0, 160]]]);
    // Tiles with at least the room between them stay; closer ones move apart (BL1).
    expect(entzerre([{ id: "a", art: "text", kiste: k(0) }, { id: "b", art: "text", kiste: k(132) }]).size).toBe(0);
    expect(entzerre([{ id: "a", art: "text", kiste: k(0) }, { id: "b", art: "text", kiste: k(100) }]).get("b")).toEqual([0, 40]);
    // Lines of one calculation stand close by design.
    expect(entzerre([{ id: "a", art: "zeile", kiste: k(0) }, { id: "b", art: "zeile", kiste: k(100) }]).size).toBe(0);
  });

  it("pushes a tile laid beside one that came out wider to its right, so a row stays a row (test Z1)", () => {
    // Four formulas in a square, each wider and taller than the core guessed: no staircase.
    const f = (id: string, x: number, y: number) => ({ id, art: "formel", wer: "tutor", kiste: { x, y, b: 260, h: 90 } });
    const schub = entzerre([f("a", 0, 0), f("b", 200, 0), f("c", 0, 60), f("d", 200, 60)]);
    expect(schub.get("b")).toEqual([100, 0]);
    expect(schub.get("c")).toEqual([0, 70]);
    // d: right of c's column and below b, in one row with c.
    expect(schub.get("d")).toEqual([100, 70]);
  });

  it("pushes a sketch with all at it off the tile it was laid beside, frame and all (test Z1b, api-25)", () => {
    // The calculation came out 480 px wide where the core guessed 400; the sketch beside it at
    // 440 lay 90 px under it, also after opening the board again: drawings were never pushed.
    const schub = entzerre([
      { id: "rechnung", art: "rechnung", wer: "tutor", kiste: { x: 20, y: 20, b: 480, h: 190 } },
      { id: "skizze", art: "pfad", wer: "tutor", kiste: { x: 440, y: 50, b: 260, h: 260 } },
      { id: "r", art: "pfeil", wer: "tutor", an: "skizze", kiste: { x: 560, y: 170, b: 80, h: 80 } },
      { id: "betrag", art: "text", wer: "tutor", an: "skizze", kiste: { x: 600, y: 200, b: 60, h: 24 } },
      // Laid below the sketch: it gives way to the pushed frame too.
      { id: "merksatz", art: "text", wer: "tutor", kiste: { x: 20, y: 360, b: 600, h: 80 } },
    ]);
    const [dx, dy] = schub.get("skizze")!;
    expect(dy).toBe(0);
    // Its frame (14 px left of the drawing) right of the calculation, with two units of air.
    expect(440 + dx - SKIZZE_RAND.links).toBeGreaterThanOrEqual(20 + 480 + 32);
    // What lies at it goes with it.
    expect(schub.get("r")).toEqual([dx, dy]);
    expect(schub.get("betrag")).toEqual([dx, dy]);
    // The note stays: the sketch went right, off it.
    expect(schub.has("merksatz")).toBe(false);
    // A note laid on the bottom of a sketch's frame (abo-26) is pushed below it.
    const unten = entzerre([
      { id: "skizze", art: "pfad", wer: "tutor", kiste: { x: 20, y: 50, b: 400, h: 200 } },
      { id: "merksatz", art: "text", wer: "tutor", kiste: { x: 20, y: 255, b: 400, h: 60 } },
    ]);
    expect(unten.get("merksatz")![1]).toBeGreaterThanOrEqual(250 + SKIZZE_RAND.unten - 255);
    // His own drawing stays where he put it.
    expect(entzerre([{ id: "a", art: "text", kiste: { x: 0, y: 0, b: 100, h: 100 } }, { id: "s", art: "pfad", wer: "ich", kiste: { x: 0, y: 0, b: 50, h: 50 } }]).size).toBe(0);
  });

  it("bypasses fixed Matrix-Raster cells in entzerre while keeping loose tiles off them (0.9, WBA1)", () => {
    const k = (x: number, y: number, b = 200, h = 100) => ({ x, y, b, h });
    // Matrix cells (fest: true) never move even when closer than ABSTAND_MIN or nested inside a calculation frame.
    expect(
      entzerre([
        { id: "m1", art: "tafel", wer: "tutor", fest: true, kiste: k(0, 0) },
        { id: "m2", art: "rechnung", wer: "tutor", fest: true, kiste: k(0, 110) },
        { id: "m3", art: "formel", wer: "tutor", fest: true, kiste: k(20, 20, 80, 40) },
      ]).size,
    ).toBe(0);
    // A loose tile laid on top of a matrix cell gives way; the matrix cell itself stays put.
    const schub = entzerre([
      { id: "m1", art: "tafel", wer: "tutor", fest: true, kiste: k(0, 0) },
      { id: "frei", art: "text", wer: "tutor", kiste: k(0, 50) },
    ]);
    expect(schub.has("m1")).toBe(false);
    expect(schub.get("frei")).toEqual([0, 90]);
    // A matrix cell placed after an overlapping loose tile still keeps its fixed grid place.
    expect(
      entzerre([
        { id: "frei", art: "text", wer: "tutor", kiste: k(0, 0) },
        { id: "m1", art: "tafel", wer: "tutor", fest: true, kiste: k(0, 50) },
      ]).size,
    ).toBe(0);
    // Helper detects fixed Matrix-Raster flags without touching ordinary tiles.
    expect(istMatrixZelle({ art: "tafel", col: 0, row: 1 })).toBe(true);
    expect(istMatrixZelle({ art: "tafel", raster: "R1" })).toBe(true);
    expect(istMatrixZelle({ art: "tafel", matrix: true })).toBe(true);
    expect(istMatrixZelle({ art: "text", id: "t1", x: 0, y: 0 })).toBe(false);
  });

  it("keeps a detour of an arrow off every tile and a label off tiles, flags and labels before it (BL1, board Hilbertraum)", () => {
    const kachel = (x: number, y: number, b = 160, h = 60) => ({ x, y, b, h });
    // Norm top right, vollständig far right, Skalarprodukt below the line between them, a tile on the way round.
    const norm = kachel(300, 0), voll = kachel(600, 0), skalar = kachel(300, 100), unten = kachel(300, 200), links = kachel(0, 90);
    const alle = [norm, voll, skalar, unten, links];
    const schneidet = (p: [number, number], q: [number, number], k: typeof norm) => {
      for (let t = 0; t <= 1; t += 0.01) {
        const [x, y] = [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t];
        if (x > k.x && x < k.x + k.b && y > k.y && y < k.y + k.h) return true;
      }
      return false;
    };
    // A tile directly between: the way goes around it and crosses no other tile.
    const dazwischen = kachel(480, -10, 40, 80);
    const weg = umweg(norm, voll, [dazwischen, skalar, unten, links]);
    expect(weg.length).toBeGreaterThan(2);
    for (let i = 0; i < weg.length - 1; i++) for (const k of [dazwischen, skalar, unten, links]) expect(schneidet(weg[i], weg[i + 1], k)).toBe(false);
    // The way around the first blocker would run through `hinten`; it takes that one in or goes the other side.
    const hinten = kachel(480, -90, 40, 60);
    const weg2 = umweg(norm, voll, [dazwischen, hinten]);
    for (let i = 0; i < weg2.length - 1; i++) for (const k of [dazwischen, hinten]) expect(schneidet(weg2[i], weg2[i + 1], k)).toBe(false);
    // Label: not on a tile, not on a flag, not on a label set before.
    const hindernisse = [...alle, ...alle.map(flagge)];
    const groesse: [number, number] = [90, 26];
    const [p, q]: [number, number][] = [[460, 30], [600, 30]];
    const e1 = beschriftung(p, q, groesse, hindernisse);
    const box = (e: [number, number]) => ({ x: e[0], y: e[1], b: groesse[0], h: groesse[1] });
    const auf = (a: ReturnType<typeof box>, b: ReturnType<typeof box>) => a.x < b.x + b.b && b.x < a.x + a.b && a.y < b.y + b.h && b.y < a.y + a.h;
    for (const h of hindernisse) expect(auf(box(e1), h)).toBe(false);
    const e2 = beschriftung(p, q, groesse, [...hindernisse, box(e1)]);
    expect(auf(box(e2), box(e1))).toBe(false);
    for (const h of hindernisse) expect(auf(box(e2), h)).toBe(false);
  });

  it("lays the tiles of a board with 32 px between them, none on another (BL1)", () => {
    const f = (id: string, x: number, y: number) => ({ id, art: "formel", wer: "tutor", kiste: { x, y, b: 200, h: 60 } });
    // Laid by the core with 20 px between them.
    const teile = [f("a", 0, 0), f("b", 220, 0), f("c", 0, 80), f("d", 220, 80)];
    const schub = entzerre(teile);
    const dort = teile.map((t) => ({ ...t.kiste, x: t.kiste.x + (schub.get(t.id)?.[0] ?? 0), y: t.kiste.y + (schub.get(t.id)?.[1] ?? 0) }));
    for (const [i, u] of dort.entries())
      for (const v of dort.slice(i + 1)) {
        const dx = Math.max(v.x - (u.x + u.b), u.x - (v.x + v.b)), dy = Math.max(v.y - (u.y + u.h), u.y - (v.y + v.h));
        expect(Math.max(dx, dy)).toBeGreaterThanOrEqual(ABSTAND_MIN);
      }
  });

  it("frames a box centered, at most 130 %", () => {
    const k = rahme({ x: 100, y: 50, b: 400, h: 200 }, 1000, 600, 0);
    expect(k.k).toBeCloseTo(1.3);
    expect(k.x + (100 + 200) * k.k).toBeCloseTo(500);
    expect(k.y + (50 + 100) * k.k).toBeCloseTo(300);
    expect(rahme({ x: 0, y: 0, b: 4000, h: 100 }, 1000, 600, 0).k).toBeCloseTo(0.25);
  });

  it("goes to a new step at reading size, not to a board that shrinks with each step (BRETT-ZOOM)", () => {
    // Four steps of 300 × 200 world pixels side by side in a view of 800 × 600.
    const schritt = (i: number) => ({ x: i * 320, y: 0, b: 300, h: 200 });
    const bisher = (n: number) => huelle(Array.from({ length: n }, (_, i) => schritt(i)))!;
    // The old way: framing all up to the step falls under 100 % from step 3 on.
    expect(rahme(bisher(3), 800, 600).k).toBeLessThan(1);
    expect(rahme(bisher(4), 800, 600).k).toBeLessThan(0.6);
    for (let i = 0; i < 4; i++) {
      const k = fahre(schritt(i), 800, 600);
      expect(k.k).toBeGreaterThanOrEqual(1);
      // The step lies whole in the view.
      expect(k.x + schritt(i).x * k.k).toBeGreaterThanOrEqual(0);
      expect(k.x + (schritt(i).x + 300) * k.k).toBeLessThanOrEqual(800);
    }
    // A step wider than the view keeps 100 % and starts at its top left, with the margin.
    expect(fahre({ x: 500, y: 40, b: 2000, h: 100 }, 800, 600)).toEqual({ x: 32 - 500, y: 32 - 40, k: 1 });
  });

  it("follows the block as a group, once, and stays while it lies in the free part (overall view 0.6, finding 2)", () => {
    // View 1000 × 600, the head takes 60 px on top, the tool bar 50 px on the left.
    const frei = { x: 50, y: 60, b: 950, h: 540 };
    const sitz = (k: { x: number; y: number; k: number }, z: { x: number; y: number; b: number; h: number }) =>
      z.x * k.k + k.x >= frei.x && z.y * k.k + k.y >= frei.y && (z.x + z.b) * k.k + k.x <= frei.x + frei.b && (z.y + z.h) * k.k + k.y <= frei.y + frei.h;
    const skizze = { x: 0, y: 0, b: 300, h: 250 }, rechnung = { x: 320, y: 0, b: 400, h: 330 };
    const gruppe = huelle([skizze, rechnung])!;
    // The first step goes to the group, below the head and right of the bar.
    const k1 = folge({ x: 2000, y: 2000, k: 1 }, skizze, gruppe, frei);
    expect(sitz(k1, gruppe)).toBe(true);
    // Every further line and part of the sketch: the group lies in view, nothing moves.
    expect(folge(k1, rechnung, gruppe, frei)).toBe(k1);
    expect(folge(k1, skizze, gruppe, frei)).toBe(k1);
    // From the whole board at 20 % it still goes to reading size.
    expect(folge({ x: 0, y: 0, k: 0.2 }, skizze, gruppe, frei).k).toBeGreaterThanOrEqual(1);
    // A group too large for 100 % gives way to the step's own tile.
    const weit = { x: 2000, y: 0, b: 300, h: 100 };
    const k2 = folge(k1, weit, huelle([skizze, weit])!, frei);
    expect(sitz(k2, weit)).toBe(true);
    expect(k2.k).toBeGreaterThanOrEqual(1);
  });

  it("pans with the wheel, sideways with Shift, and zooms only with Ctrl or a pinch (F13)", () => {
    const k = { x: 0, y: 0, k: 1 };
    const e = { deltaX: 0, deltaY: 100, deltaMode: 0, ctrlKey: false, shiftKey: false };
    expect(rad(k, e, 400, 300)).toEqual({ x: 0, y: -100, k: 1 });
    expect(rad(k, { ...e, shiftKey: true }, 400, 300)).toEqual({ x: -100, y: 0, k: 1 });
    // A system that turned Shift+wheel sideways itself is not turned twice.
    expect(rad(k, { ...e, deltaX: 100, deltaY: 0, shiftKey: true }, 400, 300)).toEqual({ x: -100, y: 0, k: 1 });
    expect(rad(k, { ...e, deltaMode: 1, deltaY: 3 }, 400, 300)).toEqual({ x: 0, y: -99, k: 1 });
    expect(rad(k, { ...e, ctrlKey: true, deltaY: -10 }, 400, 300).k).toBeGreaterThan(1);
    // One mouse notch zooms one step of 1.2, not almost 3x (2. 12.).
    expect(rad(k, { ...e, ctrlKey: true, deltaY: 120 }, 400, 300).k).toBeCloseTo(k.k / 1.2);
    expect(rad(k, { ...e, ctrlKey: true, deltaY: -120 }, 400, 300).k).toBeCloseTo(k.k * 1.2);
  });

  it("puts the block in the middle of the free part, even when it already lies in view (F10)", () => {
    const frei = { x: 50, y: 60, b: 950, h: 540 };
    const gruppe = { x: 0, y: 0, b: 400, h: 300 };
    // In view, but in the top right corner: it goes to the middle, the zoom stays.
    const k = folge({ x: 580, y: 70, k: 1.2 }, gruppe, gruppe, frei);
    expect(k.k).toBe(1.2);
    expect(k.x + (gruppe.b / 2) * k.k).toBeCloseTo(frei.x + frei.b / 2);
    expect(k.y + (gruppe.h / 2) * k.k).toBeCloseTo(frei.y + frei.h / 2);
    // Taller than the view (picture 8): 100 %, as near its middle as the step's tile at the bottom allows.
    const hoch = { x: 0, y: 0, b: 400, h: 900 }, unten = { x: 0, y: 850, b: 400, h: 50 };
    const k2 = folge({ x: 580, y: 70, k: 1.3 }, unten, hoch, frei);
    expect(k2.k).toBe(1);
    expect(k2.x + 200).toBeCloseTo(frei.x + frei.b / 2);
    expect(k2.y + 900).toBe(frei.y + frei.h - 32);
  });

  it("lets an arrow leave its start tile at the chosen point and dock at the target's (VA2)", () => {
    const a = { x: 0, y: 0, b: 20, h: 20 }, b = { x: 200, y: 0, b: 20, h: 20 };
    const weg = umweg(a, b, [], 10, "oben", "unten");
    expect(weg[0]).toEqual([10, 20]);
    expect(weg[1]).toEqual([10, 30]);
    expect(weg.at(-1)).toEqual([210, 0]);
    // Without a side it stays as before: edge to edge.
    expect(umweg(a, b, [])).toEqual([[20, 10], [200, 10]]);
  });

  it("leads an arrow that stays around the tiles in its way (rule 2 of drawing, 0.7)", () => {
    const a = { x: 0, y: 0, b: 20, h: 20 }, b = { x: 200, y: 0, b: 20, h: 20 };
    expect(umweg(a, b, [{ x: 90, y: 100, b: 20, h: 40 }])).toEqual([[20, 10], [200, 10]]);
    // Over the tile: its top is nearer to the way than its bottom.
    const weg = umweg(a, b, [{ x: 90, y: 0, b: 20, h: 40 }]);
    expect(weg.slice(1, 3)).toEqual([[80, -10], [120, -10]]);
    expect(weg).toHaveLength(4);
    expect(weg[0][0]).toBeCloseTo(20);
    expect(weg[3][0]).toBeCloseTo(200);
    // Downwards it passes at the side, and back the other way round.
    const unten = { x: 0, y: 200, b: 20, h: 20 };
    expect(umweg(unten, a, [{ x: -30, y: 90, b: 60, h: 20 }]).slice(1, 3)).toEqual([[40, 120], [40, 80]]);
  });

  it("docks an arrow at the chosen side of the target tile and comes straight in (0.8.20)", () => {
    const a = { x: 0, y: 0, b: 20, h: 20 }, b = { x: 200, y: 0, b: 20, h: 20 };
    expect(andockpunkt(b, "oben")).toEqual([[210, 0], [210, -10]]);
    expect(andockpunkt(b, "rechts")).toEqual([[220, 10], [230, 10]]);
    expect(umweg(a, b, [], EINHEIT, "links")).toEqual([[20, 10], [190, 10], [200, 10]]);
    const weg = umweg(a, b, [], EINHEIT, "oben");
    expect(weg[weg.length - 1]).toEqual([210, 0]);
    expect(weg[weg.length - 2]).toEqual([210, -10]);
    // Without a side nothing changes; a tile in the way is still passed before the docking point.
    expect(umweg(a, b, [], EINHEIT)).toEqual([[20, 10], [200, 10]]);
    const um = umweg(a, b, [{ x: 90, y: 0, b: 20, h: 40 }], EINHEIT, "links");
    expect(um.length).toBeGreaterThan(3);
    expect(um[um.length - 1]).toEqual([200, 10]);
  });

  it("docks a let-go arrow only near a point, at the nearest one (0.8.20)", () => {
    const b = { x: 200, y: 0, b: 20, h: 20 };
    expect(naechsteSeite(b, [211, 2], 8)).toBe("oben");
    expect(naechsteSeite(b, [218, 11], 8)).toBe("rechts");
    expect(naechsteSeite(b, [209, 19], 8)).toBe("unten");
    expect(naechsteSeite(b, [201, 9], 8)).toBe("links");
    // Between the points, in the middle of the tile: automatic.
    expect(naechsteSeite(b, [210, 10], 8)).toBeUndefined();
  });

  it("keeps what the tutor shows above his open window, unless it is grown large (rule 7 of drawing, 0.7)", () => {
    const frei = { x: 40, y: 50, b: 900, h: 600 };
    expect(ueberFenster(frei)).toBe(frei);
    expect(ueberFenster(frei, 350)).toEqual({ ...frei, h: 300 });
    expect(ueberFenster(frei, 120)).toBe(frei);
    // The view centres the block in what is left: it moves up from under the window.
    const block = { x: 0, y: 0, b: 300, h: 200 };
    const ohne = folge({ x: 0, y: 0, k: 1 }, block, block, frei), mit = folge({ x: 0, y: 0, k: 1 }, block, block, ueberFenster(frei, 350));
    expect(mit.y).toBe(ohne.y - 150);
    expect(mit.y + block.h).toBeLessThanOrEqual(350);
  });

  it("keeps the whole block above a question in the tutor window, smaller if it must (test Z1d, E1)", () => {
    const frei = { x: 40, y: 50, b: 900, h: 600 };
    // The question and the bar leave less than a third: before, the block stayed under them.
    expect(ueberFenster(frei, 200, true)).toEqual({ ...frei, h: 150 });
    const oben = ueberFenster(frei, 300, true);
    // A block higher than what is left: at 100 % its top lay under the head (y = −5) or under the question.
    const gruppe = { x: 0, y: 0, b: 400, h: 500 }, kern = { x: 0, y: 450, b: 400, h: 50 };
    const ohne = folge({ x: 0, y: 0, k: 1 }, kern, gruppe, oben);
    expect(ohne.y + gruppe.y * ohne.k).toBeLessThan(oben.y);
    const mit = folge({ x: 0, y: 0, k: 1 }, kern, gruppe, oben, 32, true);
    expect(mit.k).toBeLessThan(1);
    expect(mit.y + gruppe.y * mit.k).toBeGreaterThanOrEqual(oben.y);
    expect(mit.y + (gruppe.y + gruppe.h) * mit.k).toBeLessThanOrEqual(oben.y + oben.h);
    // One that fits stays at reading size.
    expect(folge({ x: 0, y: 0, k: 1 }, kern, { ...gruppe, h: 150 }, oben, 32, true).k).toBe(1);
  });

  it("frames multi-tile bounding boxes below 100 % down to MEHRKACHEL_ZOOM_MIN (#2475)", () => {
    // 1280x860 with left nav (172 px) and right tutor sidebar (410 px) leaves ~698 px for the board.
    const k1 = { x: 0, y: 0, b: 360, h: 220 };
    const k2 = { x: 390, y: 0, b: 360, h: 220 };
    const k3 = { x: 780, y: 0, b: 360, h: 220 };
    const alle = huelle([k1, k2, k3])!;
    const kam = rahmeGruppe(alle, 698, 720, 32, 1);
    expect(kam.k).toBeLessThan(1);
    expect(kam.k).toBeGreaterThanOrEqual(MEHRKACHEL_ZOOM_MIN);
    expect(alle.x * kam.k + kam.x).toBeGreaterThanOrEqual(0);
    expect((alle.x + alle.b) * kam.k + kam.x).toBeLessThanOrEqual(698);
    expect(alle.y * kam.k + kam.y).toBeGreaterThanOrEqual(0);
    expect((alle.y + alle.h) * kam.k + kam.y).toBeLessThanOrEqual(720);
    // Clamps at MEHRKACHEL_ZOOM_MIN for extremely wide layouts so tiles remain readable.
    expect(rahmeGruppe({ x: 0, y: 0, b: 3000, h: 200 }, 698, 720, 32, 1).k).toBe(MEHRKACHEL_ZOOM_MIN);
    // Does not exceed maxK when the group already fits.
    expect(rahmeGruppe(k1, 698, 720, 32, 1).k).toBe(1);
  });

  it("joins boxes and finds the edge towards a point", () => {
    expect(huelle([])).toBeNull();
    expect(huelle([{ x: 0, y: 0, b: 10, h: 10 }, { x: -5, y: 20, b: 5, h: 5 }])).toEqual({ x: -5, y: 0, b: 15, h: 25 });
    expect(randpunkt({ x: 0, y: 0, b: 20, h: 10 }, [110, 5])).toEqual([20, 5]);
    expect(randpunkt({ x: 0, y: 0, b: 20, h: 10 }, [10, 5])).toEqual([10, 5]);
  });
});

describe("Karten-Tabelle", () => {
  it("has exactly one row per art of the contract", () => {
    expect(Object.keys(KARTEN).sort()).toEqual(["abfrage", "anwendung", "applet", "ausschnitt", "bild", "brett", "dreid", "formel", "frage", "graph", "gruppe", "kasten", "kopie", "lektion", "loesungsblatt", "notiz", "pdf", "pfad", "pfeil", "pruefbilanz", "pruefblatt", "rechnung", "strich", "tabelle", "tafel", "text", "web", "zeile"]);
  });
});

describe("Sichtbarkeit nach Schritt", () => {
  it("shows elements up to the step, without a step always", () => {
    const ohne: BrettLiegend = { art: "text", id: "frei", text: "immer", wer: "ich", x: 0, y: 0 };
    const stand = { ...BEISPIEL, elemente: [...BEISPIEL.elemente, ohne] };
    expect(sichtbar(stand, 0).elemente.map((e) => e.id)).toEqual(["frei"]);
    expect(sichtbar(stand, 2).elemente).toHaveLength(4);
    expect(sichtbar(stand).elemente).toHaveLength(9);
  });

  it("shows a connection only with both ends", () => {
    expect(sichtbar(BEISPIEL, 3).verbindungen).toHaveLength(0);
    expect(sichtbar(BEISPIEL, 4).verbindungen).toHaveLength(1);
  });


  it("builds the load board with 300 elements, 100 of them formulas", () => {
    const g = grossesBrett();
    expect(g.elemente).toHaveLength(300);
    expect(g.elemente.filter((e) => e.art === "formel")).toHaveLength(100);
  });
});

describe("BrettFlaeche", () => {
  let box: HTMLDivElement;
  let root: Root;
  beforeEach(() => {
    box = document.createElement("div");
    document.body.appendChild(box);
    root = createRoot(box);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    box.remove();
  });
  const zeige = (stand: BrettStand, schritt?: number) => act(async () => root.render(<BrettFlaeche stand={stand} schritt={schritt} />));
  const ids = () => [...box.querySelectorAll<HTMLElement>(".brett-welt > [data-id]")].map((n) => n.dataset.id);

  it("0.8.21, A2b, test point 11: back to the sheet stays there until the tutor's next block, unlike a tile he chose", async () => {
    const leer: BrettStand = { id: "LEER", titel: "Übung", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    const blatt = { art: "loesungsblatt", id: "LB", ziel: "01M61H2D000000000000000X01", x: 0, y: 0, b: 40, h: 60, wer: "tutor" } as unknown as BrettLiegend;
    const k1: BrettLiegend = { art: "text", id: "K1", text: "Theorie", wer: "tutor", x: 60, y: 0 };
    const k2: BrettLiegend = { art: "text", id: "K2", text: "Mehr Theorie", wer: "tutor", x: 60, y: 20 };
    const male = (el: BrettLiegend[], blick: string, schritt: string) =>
      act(async () => root.render(<BrettFlaeche stand={{ ...leer, elemente: el }} blick={{ id: blick, schritt, gruppe: [blick] }} />));
    const zumTutor = () => !!box.querySelector(".brett-zum-tutor");
    await male([blatt, k1], "K1", "B1:1");
    expect(zumTutor()).toBe(false);
    await act(async () => void document.dispatchEvent(new CustomEvent(BLATT_ZEIGEN)));
    expect(zumTutor()).toBe(true);
    await male([blatt, k1, k2], "K2", "B2:1");
    expect(zumTutor()).toBe(false);
    // A tile he chose himself keeps the view against the next block, as before.
    await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: "LB" })));
    await male([blatt, k1, k2, { ...k2, id: "K3", y: 40 }], "K3", "B3:1");
    expect(zumTutor()).toBe(true);
  });

  it("UI4: a board with a solution sheet opens at the sheet in reading size, not framed whole", async () => {
    const leer: BrettStand = { id: "UI4", titel: "Übung", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    const blatt = { art: "loesungsblatt", id: "LB", ziel: "01M61H2D000000000000000X01", x: 0, y: 0, b: 40, h: 60, wer: "tutor" } as unknown as BrettLiegend;
    const text: BrettLiegend = { art: "text", id: "K1", text: "Angabe", wer: "tutor", x: 60, y: 0 };
    const zoom = () => box.querySelector(".brett-welt")!.getAttribute("style") ?? "";
    const skala = () => Number(/scale\(([^)]+)\)/.exec(zoom())?.[1] ?? NaN);
    // happy-dom lays nothing out: an A4 page far taller than the view of 800 × 600, as in the app.
    const breit = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(700);
    const hoch = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(2000);
    try {
      await zeige({ ...leer, id: "OHNE", elemente: [text] });
      expect(skala()).toBeLessThan(1);
      await zeige({ ...leer, elemente: [text, blatt] });
      expect(skala()).toBeGreaterThanOrEqual(1);
      expect(skala()).toBeLessThanOrEqual(KACHEL_ZOOM_MAX);
    } finally {
      breit.mockRestore();
      hoch.mockRestore();
    }
  });

  it("WB2: KACHEL_ZEIGEN fits a tall column to viewport width and never jumps far out on unknown IDs or empty steps", async () => {
    const leer: BrettStand = { id: "WB2", titel: "Übung", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    const blatt = { art: "loesungsblatt", id: "LB", ziel: "01M61H2D000000000000000X01", x: 0, y: 0, b: 60, h: 160, wer: "tutor", schritt: 1 } as unknown as BrettLiegend;
    const neben: BrettLiegend = { art: "text", id: "T2", text: "Theorie", wer: "tutor", x: 240, y: 0, schritt: 1 };
    const skala = () => Number(/scale\(([^)]+)\)/.exec(box.querySelector(".brett-welt")!.getAttribute("style") ?? "")?.[1] ?? NaN);
    const breit = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(600);
    const hoch = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1600);
    try {
      await zeige({ ...leer, elemente: [blatt, neben] }, 1);
      const startSkala = skala();
      // 600 px column in 800 px viewport -> ~1.25x (uses >90 % of width, not shrunk to ~0.35x by height).
      expect(startSkala).toBeGreaterThan(1.1);
      expect(startSkala).toBeLessThanOrEqual(KACHEL_ZOOM_MAX);

      // KACHEL_ZEIGEN on the tall sheet keeps full readable width instead of shrinking to fit 1600 px height.
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: "LB" })));
      expect(skala()).toBeCloseTo(startSkala, 2);

      // Unknown / not-yet-measured tile ID must not fall back to framing the whole board.
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: "NOCH_NICHT_DA" })));
      expect(skala()).toBeCloseTo(startSkala, 2);

      // Step change to a step with no own elements yet must not zoom far out to the entire board.
      await zeige({ ...leer, elemente: [blatt, neben] }, 2);
      expect(skala()).toBeCloseTo(startSkala, 2);
    } finally {
      breit.mockRestore();
      hoch.mockRestore();
    }
  });

  it("AT1673: prepared exercise opens top-aligned below the toolbar while unprepared growing sheets keep bottom alignment", async () => {
    const leer: BrettStand = { id: "AT1673-VORB", titel: "Übung", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
    const vorbereitet = {
      art: "loesungsblatt",
      id: "LB-V",
      ziel: "01M61H2D000000000000000X01",
      aufgabe: "1",
      titel: "Aufgabe 1",
      angabe: "a) Druck berechnen",
      x: 0,
      y: 0,
      b: 60,
      h: 160,
      wer: "tutor",
    } as unknown as BrettLiegend;
    const unvorbereitet = {
      art: "loesungsblatt",
      id: "LB-U",
      ziel: "01M61H2D000000000000000X02",
      x: 0,
      y: 0,
      b: 60,
      h: 160,
      wer: "tutor",
    } as unknown as BrettLiegend;
    const kam = () => {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(box.querySelector(".brett-welt")!.getAttribute("style") ?? "");
      return m ? { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) } : null;
    };
    const breit = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(600);
    const hoch = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(1600);
    try {
      // Prepared sheet: top edge sits at KACHEL_RAND so title, PDF button, statement and part a) stay fully in view.
      await zeige({ ...leer, elemente: [vorbereitet] });
      const oben = kam()!;
      expect(oben.y).toBeCloseTo(KACHEL_RAND, 1);

      // Unprepared growing sheet: still opens bottom-aligned at its last written line.
      await zeige({ ...leer, id: "AT1673-UNVORB", elemente: [unvorbereitet] });
      const unten = kam()!;
      expect(unten.y).toBeLessThan(0);
      expect(unten.y + 1600 * unten.k).toBeCloseTo(600 - KACHEL_RAND, 1);

      // Returning via BLATT_ZEIGEN still glides to the bottom for appending new steps.
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_ZEIGEN, { detail: "LB-U" })));
      expect(kam()!.y).toBeCloseTo(KACHEL_RAND, 1);
      await act(async () => void document.dispatchEvent(new CustomEvent(BLATT_ZEIGEN)));
      const zurueck = kam()!;
      expect(zurueck.y + 1600 * zurueck.k).toBeCloseTo(600 - KACHEL_RAND, 1);

      // With a floating top toolbar (.wb-kopf), the prepared sheet opens below the toolbar.
      const wb = document.createElement("div");
      wb.className = "tutor-whiteboard";
      const kopf = document.createElement("div");
      kopf.className = "wb-kopf";
      kopf.getBoundingClientRect = () => ({ top: 0, bottom: 48, left: 0, right: 800, width: 800, height: 48, x: 0, y: 0, toJSON: () => ({}) });
      const host = document.createElement("div");
      wb.append(kopf, host);
      document.body.append(wb);
      const wbRoot = createRoot(host);
      try {
        await act(async () => wbRoot.render(<BrettFlaeche stand={{ ...leer, id: "AT1673-KOPF", elemente: [vorbereitet] }} />));
        const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(wb.querySelector(".brett-welt")!.getAttribute("style") ?? "");
        expect(Number(m![2])).toBeCloseTo(48 + KACHEL_RAND, 1);
      } finally {
        await act(async () => wbRoot.unmount());
        wb.remove();
      }

      // With an active A4 writing sheet (`data-stift-aktiv="true"`), cap zoom at 100 % so the sheet is not over-zoomed
      // to 130 % and cut off below the toolbar, while preserving top alignment (AT1673, #2760).
      await zeige({ ...leer, id: "AT2760-STIFT", elemente: [vorbereitet] });
      const stiftKnoten = box.querySelector<HTMLElement>('[data-id="LB-V"]')!;
      stiftKnoten.setAttribute("data-stift-aktiv", "true");
      await act(async () => void document.dispatchEvent(new CustomEvent(BLATT_ZEIGEN, { detail: "LB-V" })));
      const stiftKam = kam()!;
      expect(stiftKam.k).toBeLessThanOrEqual(1);
      expect(stiftKam.y).toBeCloseTo(KACHEL_RAND, 1);
    } finally {
      breit.mockRestore();
      hoch.mockRestore();
    }
  });

  it("AT0865-LB (#2780): kameraFuerBlatt frames HTML solution sheets and active A4 writing sheets within visible width across 1920/1280/1024/800", () => {
    const blattMitKopf = { x: 0, y: -36, b: 600, h: 885 };
    const stiftEl = document.createElement("div");
    stiftEl.setAttribute("data-stift-aktiv", "true");

    // Typical visible whiteboard widths left of the open tutor column at 1920×1080, 1280×720, 1024×720, 800×720.
    for (const [label, freiB, freiH] of [
      ["1920x1080", 1308, 960],
      ["1280x720", 698, 600],
      ["1024x720", 452, 560],
      ["800x720", 368, 520],
    ] as const) {
      const htmlKam = kameraFuerBlatt({ aufgabe: "1" })(blattMitKopf, freiB, freiH);
      const links = htmlKam.x + blattMitKopf.x * htmlKam.k;
      const rechts = htmlKam.x + (blattMitKopf.x + blattMitKopf.b) * htmlKam.k;
      const kopfOben = htmlKam.y + blattMitKopf.y * htmlKam.k;
      expect(links, `${label} left`).toBeGreaterThanOrEqual(8);
      expect(rechts, `${label} right`).toBeLessThanOrEqual(freiB - 8 + 0.01);
      expect(kopfOben, `${label} header top`).toBeGreaterThanOrEqual(8);
      expect(kopfOben, `${label} header top <= KACHEL_RAND`).toBeLessThanOrEqual(KACHEL_RAND + 0.01);
      if (freiB < blattMitKopf.b) {
        expect(htmlKam.k, `${label} zooms below 100%`).toBeLessThan(1);
      }

      // Active A4 writing sheet (#847) keeps max 100 % zoom and still fits narrow viewports.
      const stiftKam = kameraFuerBlatt({ aufgabe: "1" }, stiftEl)(blattMitKopf, freiB, freiH);
      expect(stiftKam.k, `${label} A4 writing sheet <= 100%`).toBeLessThanOrEqual(1);
      expect(stiftKam.x + (blattMitKopf.x + blattMitKopf.b) * stiftKam.k, `${label} A4 right`).toBeLessThanOrEqual(freiB - 8 + 0.01);
    }
  });

  it("AT0865-LB (#2780): HTML solution sheet with blick, tutor column overlap, or viewport resize stays fully left of the tutor column at 1024×720 and 800×720", async () => {
    const leer: BrettStand = { id: "AT2780", titel: "Übung", elemente: [], verbindungen: [], fremde: [], schritte: [], gemeldet: [] };
    const blatt = {
      art: "loesungsblatt",
      id: "LB-OPTIK",
      ziel: "01M61H2D000000000000000X09",
      aufgabe: "9",
      titel: "Optik Blatt 9 – Quantisiertes Feld",
      angabe: "Berechne die Energieeigenwerte.",
      x: 0,
      y: 0,
      b: 60,
      h: 85,
      wer: "tutor",
    } as unknown as BrettLiegend;
    const tileW = 600;
    const tileH = 850;

    let raumW = 698;
    let raumH = 600;
    let kopfH = 56;
    let hansLinks = 698;
    let hansBreite = 410;
    const roCallbacks: ResizeObserverCallback[] = [];
    const origRO = globalThis.ResizeObserver;
    class MockResizeObserver {
      private cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
        roCallbacks.push(cb);
      }
      observe() {}
      unobserve() {}
      disconnect() {}
      trigger() {
        this.cb([], this as unknown as ResizeObserver);
      }
    }
    globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

    const wb = document.createElement("div");
    wb.className = "tutor-whiteboard";
    const wbKopf = document.createElement("div");
    wbKopf.className = "wb-kopf";
    wbKopf.getBoundingClientRect = () =>
      ({ top: 0, bottom: kopfH, left: 0, right: raumW, width: raumW, height: kopfH, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
    const host = document.createElement("div");
    wb.append(wbKopf, host);

    const hans = document.createElement("div");
    hans.className = "hans-unten hans-seite";
    hans.getBoundingClientRect = () =>
      ({ top: 0, bottom: 720, left: hansLinks, right: hansLinks + hansBreite, width: hansBreite, height: 720, x: hansLinks, y: 0, toJSON: () => ({}) }) as DOMRect;

    document.body.append(wb, hans);
    const wbRoot = createRoot(host);

    const origRect = HTMLElement.prototype.getBoundingClientRect;
    const origW = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth");
    const origH = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientHeight");
    const offW = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList?.contains("brett-loesungsblatt") ? tileW : 0;
    });
    const offH = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.classList?.contains("brett-loesungsblatt") ? tileH : 0;
    });
    Object.defineProperty(HTMLElement.prototype, "clientWidth", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains("brett-raum") ? raumW : 0;
      },
    });
    Object.defineProperty(HTMLElement.prototype, "clientHeight", {
      configurable: true,
      get(this: HTMLElement) {
        return this.classList?.contains("brett-raum") ? raumH : 0;
      },
    });
    HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
      if (this.classList?.contains("brett-raum")) {
        return { top: 0, bottom: raumH, left: 0, right: raumW, width: raumW, height: raumH, x: 0, y: 0, toJSON: () => ({}) } as DOMRect;
      }
      return origRect.call(this);
    };

    const leseKam = () => {
      const m = /translate\(([-\d.]+)px,\s*([-\d.]+)px\)\s*scale\(([-\d.]+)\)/.exec(
        wb.querySelector<HTMLElement>(".brett-welt")!.style.transform,
      )!;
      return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
    };

    try {
      // 1. Opening directly at 1024×720 WITH `blick` pointing to the solution sheet must NOT clamp to 100 % left-aligned.
      raumW = 452;
      raumH = 720;
      kopfH = 92;
      hansLinks = 452;
      hansBreite = 400;
      await act(async () =>
        wbRoot.render(
          <BrettFlaeche
            stand={{ ...leer, id: "AT2780-BLICK-1024", elemente: [blatt] }}
            blick={{ id: "LB-OPTIK", schritt: "B1:1", gruppe: ["LB-OPTIK"] }}
          />,
        ),
      );
      const kamBlick1024 = leseKam();
      expect(kamBlick1024.k).toBeLessThan(1);
      expect(kamBlick1024.x).toBeGreaterThanOrEqual(8);
      expect(kamBlick1024.x + tileW * kamBlick1024.k).toBeLessThanOrEqual(raumW - 8 + 0.5);
      expect(kamBlick1024.y).toBeGreaterThanOrEqual(kopfH + 8);

      // 2. Opening at 1280×720 without `blick`, then resizing down to 1024×720 and 800×720 re-frames the sheet cleanly.
      raumW = 698;
      raumH = 720;
      kopfH = 56;
      hansLinks = 698;
      hansBreite = 410;
      await act(async () => wbRoot.render(<BrettFlaeche stand={{ ...leer, id: "AT2780-RESIZE", elemente: [blatt] }} />));
      const kam1280 = leseKam();
      expect(kam1280.x + tileW * kam1280.k).toBeLessThanOrEqual(raumW - 8 + 0.5);

      // Resize to 1024×720 (whiteboard width 452 px, wrapped header 92 px).
      raumW = 452;
      kopfH = 92;
      hansLinks = 452;
      hansBreite = 400;
      await act(async () => {
        for (const cb of roCallbacks) cb([], {} as ResizeObserver);
      });
      const kam1024 = leseKam();
      expect(kam1024.k).toBeLessThan(1);
      expect(kam1024.x).toBeGreaterThanOrEqual(8);
      expect(kam1024.x + tileW * kam1024.k).toBeLessThanOrEqual(raumW - 8 + 0.5);
      expect(kam1024.y).toBeGreaterThanOrEqual(kopfH + 8);

      // Resize to 800×720 (whiteboard width 368 px, wrapped header 128 px).
      raumW = 368;
      kopfH = 128;
      hansLinks = 368;
      hansBreite = 280;
      await act(async () => {
        for (const cb of roCallbacks) cb([], {} as ResizeObserver);
      });
      const kam800 = leseKam();
      expect(kam800.k).toBeLessThan(kam1024.k);
      expect(kam800.x).toBeGreaterThanOrEqual(8);
      expect(kam800.x + tileW * kam800.k).toBeLessThanOrEqual(raumW - 8 + 0.5);
      expect(kam800.y).toBeGreaterThanOrEqual(kopfH + 8);

      // 3. Even if `.hans-unten.hans-seite` overlaps `.brett-raum` horizontally, the sheet stays strictly left of `hansLinks`.
      raumW = 720;
      hansLinks = 440;
      hansBreite = 280;
      await act(async () => {
        for (const cb of roCallbacks) cb([], {} as ResizeObserver);
      });
      const kamUeberlapp = leseKam();
      expect(kamUeberlapp.x + tileW * kamUeberlapp.k).toBeLessThanOrEqual(hansLinks - 8 + 0.5);

      // 4. Manual user pan disables auto-reframing on subsequent resizes.
      const raumEl = wb.querySelector<HTMLElement>(".brett-raum")!;
      await act(async () => {
        raumEl.dispatchEvent(new WheelEvent("wheel", { deltaY: 60, bubbles: true, cancelable: true }));
      });
      const nachPan = leseKam();
      raumW = 368;
      hansLinks = 368;
      await act(async () => {
        for (const cb of roCallbacks) cb([], {} as ResizeObserver);
      });
      expect(leseKam()).toEqual(nachPan);
    } finally {
      await act(async () => wbRoot.unmount());
      wb.remove();
      hans.remove();
      globalThis.ResizeObserver = origRO;
      HTMLElement.prototype.getBoundingClientRect = origRect;
      offW.mockRestore();
      offH.mockRestore();
      if (origW) Object.defineProperty(HTMLElement.prototype, "clientWidth", origW);
      if (origH) Object.defineProperty(HTMLElement.prototype, "clientHeight", origH);
    }
  });

  it("draws formulas explained together as rows of one tile, each a place a pointer can find (FG1)", async () => {
    const f = { art: "formel", id: "F", x: 0, y: 0, wer: "tutor", zeilen: [
      { formel: "$[a,b]=1$", text: "Kommutator", herkunft: "hergeleitet" },
      { formel: "$n = a^\\dagger a$", herkunft: "hergeleitet" },
    ] } as BrettLiegend;
    await zeige({ ...BEISPIEL, elemente: [f] });
    const zeilen = box.querySelectorAll(".brett-formel [data-zeile]");
    expect([...zeilen].map((z) => z.getAttribute("data-zeile"))).toEqual(["0", "1"]);
    expect(zeilen[0].querySelector(".katex")).not.toBeNull();
    expect(zeilen[0].textContent).toContain("Kommutator");
  });

  it("draws the example board with formulas, term marks and the connection", async () => {
    await zeige(BEISPIEL);
    expect(ids()).toEqual(BEISPIEL.elemente.map((e) => e.id));
    expect(box.querySelector(".brett-formel .katex")).not.toBeNull();
    expect(box.querySelector(".brett-zeile .t-n")).not.toBeNull();
    expect(box.querySelector(".brett-pfeil polygon")).not.toBeNull();
    expect(box.querySelectorAll(".brett-verbindungen line")).toHaveLength(1);
    // A detour is a path with corners: filled, it showed as a black area (0.7, G2).
    expect(box.querySelector(".brett-verbindung-griff")?.getAttribute("fill")).toBe("none");
    expect(box.textContent).toContain("gilt für diesen Fall");
  });

  it("hides later steps", async () => {
    await zeige(BEISPIEL, 1);
    expect(ids()).toHaveLength(2);
  });

  it("counts elements of an unknown art up to the step, without drawing them", async () => {
    const fremde = [
      { art: "kreis", id: "x", wer: "tutor" as const },
      { art: "kreis", id: "y", wer: "tutor" as const, schritt: 4 },
    ];
    await zeige({ ...BEISPIEL, fremde }, 3);
    expect(box.textContent).toContain("1 Element kennt diese Version nicht");
    await zeige({ ...BEISPIEL, fremde });
    expect(box.textContent).toContain("2 Elemente kennt diese Version nicht");
    expect(ids()).not.toContain("x");
  });

  it("does not crash on an art missing from the table, also a name of Object.prototype", async () => {
    const kaputt = [{ art: "toString", id: "y", wer: "tutor" }] as unknown as BrettLiegend[];
    await zeige({ ...BEISPIEL, elemente: kaputt, verbindungen: [] });
    expect(ids()).toEqual([]);
  });

  it("draws an unknown color like none", async () => {
    await zeige({ ...BEISPIEL, elemente: [{ art: "text", id: "t", text: "a", farbe: "neongelb", wer: "ich", x: 0, y: 0 } as unknown as BrettLiegend] });
    expect(box.querySelector<HTMLElement>('[data-id="t"]')!.style.color).toBe("");
  });

  it("renders a formula only when it is exactly one $…$, and trusts nothing outside board lines", async () => {
    await zeige({
      ...BEISPIEL,
      elemente: [
        { art: "formel", id: "a", formel: "$a$ und $b$", wer: "tutor", x: 0, y: 0 },
        { art: "formel", id: "d", formel: "$\\$5 + x$", wer: "tutor", x: 0, y: 0 },
        { art: "formel", id: "b", formel: "$\\htmlClass{t-n}{x}$", wer: "tutor", x: 0, y: 0 },
        { art: "text", id: "c", text: "Text $\\htmlClass{neu}{y}$", wer: "tutor", x: 0, y: 0 },
      ],
      verbindungen: [],
    });
    expect(box.querySelector('[data-id="a"]')!.textContent).toBe("$a$ und $b$");
    expect(box.querySelector('[data-id="d"] .katex')).not.toBeNull();
    expect(box.querySelector('[data-id="b"] .t-n')).toBeNull();
    expect(box.querySelector('[data-id="c"] .katex')).not.toBeNull();
    expect(box.querySelector('[data-id="c"] .neu')).toBeNull();
  });

  it("shows model text as text and refuses path data that is not path data", async () => {
    await zeige({
      ...BEISPIEL,
      elemente: [
        { art: "text", id: "t", text: '<img src=x onerror="alert(1)">', wer: "tutor", x: 0, y: 0 },
        { art: "pfad", id: "p", d: 'M0 0" onload="x', wer: "tutor", x: 0, y: 0, b: 5, h: 5 },
        { art: "pfad", id: "n", d: "M 0 0\nL 1e2 0", wer: "tutor", x: 0, y: 0, b: 5, h: 5 },
        { art: "pfad", id: "q", d: "M 0 0 L 100 100 Z", wer: "tutor", x: 0, y: 0, b: 5, h: 5 },
      ],
      verbindungen: [],
    });
    expect(box.querySelector("img")).toBeNull();
    expect(box.textContent).toContain("<img");
    expect(box.querySelector('[data-id="p"] path')).toBeNull();
    expect(box.querySelector('[data-id="n"] path')).toBeNull();
    expect(box.querySelector('[data-id="q"] path')?.getAttribute("d")).toBe("M 0 0 L 100 100 Z");
  });

  it("zooms with + and - from the keyboard", async () => {
    await zeige(BEISPIEL);
    const zoom = () => Number(box.querySelector(".brett-zoom")!.textContent!.replace(/\D/g, ""));
    const vorher = zoom();
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    await act(async () => raum.dispatchEvent(new KeyboardEvent("keydown", { key: "+", bubbles: true })));
    expect(zoom()).toBe(Math.round(vorher * 1.25));
    await act(async () => raum.dispatchEvent(new KeyboardEvent("keydown", { key: "-", bubbles: true })));
    expect(zoom()).toBe(vorher);
  });

  it("renders on a new state only the tile that changed (audit 0.6, finding 2)", async () => {
    const gerendert = new Map<string, number>();
    const tabelle = KARTEN as unknown as Record<string, (p: { el: BrettLiegend }) => unknown>;
    const echt = { ...tabelle };
    for (const art of Object.keys(echt))
      tabelle[art] = (p) => {
        gerendert.set(p.el.id, (gerendert.get(p.el.id) ?? 0) + 1);
        return echt[art]!(p);
      };
    try {
      const stand = grossesBrett(10);
      await zeige(stand);
      gerendert.clear();
      // The core sends every state as fresh JSON: all objects new, one tile moved.
      const neu: BrettStand = JSON.parse(JSON.stringify(stand));
      const text = neu.elemente.find((e) => e.art === "text")! as { id: string; x: number };
      text.x += 2;
      await zeige(neu);
      expect([...gerendert.keys()]).toEqual([text.id]);
    } finally {
      Object.assign(tabelle, echt);
    }
  });

  it("moves the dot grid as its own layer, by less than one spacing (audit 0.6, finding 1)", async () => {
    await zeige(BEISPIEL);
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    const raster = box.querySelector<HTMLElement>(".brett-raster")!;
    const versatz = () => /translate\((-?[\d.]+)px, (-?[\d.]+)px\)/.exec(raster.style.transform)!.slice(1).map(Number);
    const abstand = parseFloat(raster.style.backgroundSize);
    await act(async () => raum.dispatchEvent(new WheelEvent("wheel", { deltaX: 1234, deltaY: -567, bubbles: true, cancelable: true })));
    for (const v of versatz()) {
      expect(v).toBeLessThanOrEqual(0);
      expect(v).toBeGreaterThan(-abstand);
    }
    // The board itself paints no background that changes with the camera.
    expect(raum.style.backgroundPosition).toBe("");
    expect(box.querySelector(".brett-welt")!.className).toBe("brett-welt");
  });

  it("turns every tile into a light box below FERN_AB and back when zooming in (#580)", async () => {
    await zeige(BEISPIEL);
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const k = () => Number(/scale\(([\d.]+)\)/.exec(welt.style.transform)![1]);
    const knopf = (name: string) => box.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    while (k() >= FERN_AB) await act(async () => knopf("Verkleinern").click());
    expect(welt.classList.contains("fern")).toBe(true);
    while (k() < FERN_AB) await act(async () => knopf("Vergrößern").click());
    expect(welt.classList.contains("fern")).toBe(false);
  });

  it("is an overview below UEBERBLICK_AB and tells the stylesheet the zoom (UI1)", async () => {
    await zeige(BEISPIEL);
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const k = () => Number(/scale\(([\d.]+)\)/.exec(welt.style.transform)![1]);
    const knopf = (name: string) => box.querySelector<HTMLButtonElement>(`button[aria-label="${name}"]`)!;
    while (k() >= UEBERBLICK_AB) await act(async () => knopf("Verkleinern").click());
    expect(welt.classList.contains("ueberblick")).toBe(true);
    expect(Number(welt.style.getPropertyValue("--kam-k"))).toBeCloseTo(k());
    while (k() < UEBERBLICK_AB) await act(async () => knopf("Vergrößern").click());
    expect(welt.classList.contains("ueberblick")).toBe(false);
  });

  it("pans and zooms via DOM ref without re-rendering or updating --kam-k/.fern until idle (0.9, WBA1)", async () => {
    let renders = 0;
    const dazu = () => {
      renders += 1;
      return null;
    };
    await act(async () => root.render(<BrettFlaeche stand={BEISPIEL} dazu={dazu} />));
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const raster = box.querySelector<HTMLElement>(".brett-raster")!;
    // Disengage auto-follow once so we measure pure steady-state pan/zoom frames.
    await act(async () => raum.dispatchEvent(new WheelEvent("wheel", { deltaX: 1, deltaY: 0, bubbles: true, cancelable: true })));
    await act(async () => new Promise((r) => setTimeout(r, 160)));

    // 1. Pointer pan: multiple pointermove events mutate transform directly, 0 React re-renders until pointerup.
    renders = 0;
    const vorPan = welt.style.transform;
    const vorRaster = raster.style.transform;
    await act(async () => {
      raum.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 1, button: 0, clientX: 100, clientY: 100, bubbles: true }));
      raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 160, clientY: 140, bubbles: true }));
      raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 1, clientX: 220, clientY: 180, bubbles: true }));
    });
    expect(renders).toBe(0);
    expect(welt.style.transform).not.toBe(vorPan);
    expect(raster.style.transform).not.toBe(vorRaster);
    await act(async () => {
      raum.dispatchEvent(new PointerEvent("pointerup", { pointerId: 1, clientX: 220, clientY: 180, bubbles: true }));
    });
    expect(renders).toBe(1);

    // 2. Wheel zoom below FERN_AB: transform and zoom label update immediately, --kam-k and .fern defer until idle.
    renders = 0;
    const kamKVorher = welt.style.getPropertyValue("--kam-k");
    await act(async () => {
      for (let i = 0; i < 15; i++) {
        const ev = new WheelEvent("wheel", { deltaY: 400, ctrlKey: true, clientX: 200, clientY: 200, bubbles: true, cancelable: true });
        if (!ev.ctrlKey) Object.defineProperty(ev, "ctrlKey", { value: true });
        raum.dispatchEvent(ev);
      }
    });
    const kNachRad = Number(/scale\(([\d.]+)\)/.exec(welt.style.transform)![1]);
    expect(kNachRad).toBeLessThan(FERN_AB);
    expect(renders).toBe(0);
    expect(welt.style.getPropertyValue("--kam-k")).toBe(kamKVorher);
    expect(welt.classList.contains("fern")).toBe(false);
    expect(box.querySelector(".brett-zoom")!.textContent).toBe(`${Math.round(kNachRad * 100)} %`);

    // After wheel inactivity, React syncs once and updates --kam-k, .fern and .ueberblick.
    await act(async () => new Promise((r) => setTimeout(r, 160)));
    expect(renders).toBe(1);
    expect(Number(welt.style.getPropertyValue("--kam-k"))).toBeCloseTo(kNachRad);
    expect(welt.classList.contains("fern")).toBe(true);
    expect(welt.classList.contains("ueberblick")).toBe(true);
  });

  it("avoids forced reflows and redundant zoom text writes during pan/zoom with a selected tile (BF-P15)", async () => {
    const aendern = vi.fn(async (_ev: unknown) => BEISPIEL);
    await act(async () => root.render(<BrettFlaeche stand={BEISPIEL} aendern={aendern} />));
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    const welt = box.querySelector<HTMLElement>(".brett-welt")!;
    const kachel = box.querySelector<HTMLElement>(".brett-welt > [data-id]")!;
    // Select a tile so `.kachel-leiste` is mounted and tracked during pan/zoom.
    await act(async () => {
      kachel.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 10, button: 0, clientX: 50, clientY: 50, bubbles: true }));
      kachel.dispatchEvent(new PointerEvent("pointerup", { pointerId: 10, button: 0, clientX: 50, clientY: 50, bubbles: true }));
    });
    const bar = box.querySelector<HTMLElement>(".kachel-leiste");
    expect(bar).not.toBeNull();
    // Disengage auto-follow once and settle idle sync.
    await act(async () => raum.dispatchEvent(new WheelEvent("wheel", { deltaX: 1, deltaY: 0, bubbles: true, cancelable: true })));
    await act(async () => new Promise((r) => setTimeout(r, 160)));

    const zoomEl = box.querySelector<HTMLElement>(".brett-zoom")!;
    const tcDesc = Object.getOwnPropertyDescriptor(Node.prototype, "textContent")!;
    let zoomTextWrites = 0;
    Object.defineProperty(zoomEl, "textContent", {
      configurable: true,
      get() {
        return tcDesc.get!.call(this);
      },
      set(v: string | null) {
        zoomTextWrites += 1;
        tcDesc.set!.call(this, v);
      },
    });
    const rectSpy = vi.spyOn(Element.prototype, "getBoundingClientRect");
    const styleSpy = vi.spyOn(window, "getComputedStyle");
    const nextFrame = () => act(async () => new Promise<void>((r) => requestAnimationFrame(() => r())));

    try {
      const barVorPan = bar!.style.left;
      // 1. Rapid wheel pan + pointer pan: 0 layout reads and 0 zoom textContent writes.
      await act(async () => {
        for (let i = 0; i < 50; i++) {
          raum.dispatchEvent(new WheelEvent("wheel", { deltaX: 10, deltaY: 5, bubbles: true, cancelable: true }));
        }
        raum.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 11, button: 1, clientX: 100, clientY: 100, bubbles: true }));
        for (let i = 1; i <= 50; i++) {
          raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 11, clientX: 100 + i * 2, clientY: 100 + i, bubbles: true }));
        }
      });
      await nextFrame();
      expect(rectSpy).not.toHaveBeenCalled();
      expect(styleSpy).not.toHaveBeenCalled();
      expect(zoomTextWrites).toBe(0);
      expect(bar!.style.left).not.toBe(barVorPan);

      // 2. Rapid ctrl+wheel zoom and pinch zoom in one frame: 0 layout reads, rAF coalesces zoom writes to 1.
      const kVorZoom = Number(/scale\(([\d.]+)\)/.exec(welt.style.transform)![1]);
      await act(async () => {
        for (let i = 0; i < 20; i++) {
          const ev = new WheelEvent("wheel", { deltaY: -120, ctrlKey: true, clientX: 200, clientY: 200, bubbles: true, cancelable: true });
          if (!ev.ctrlKey) Object.defineProperty(ev, "ctrlKey", { value: true });
          raum.dispatchEvent(ev);
        }
        // Two-finger pinch zoom.
        raum.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 12, button: 1, clientX: 300, clientY: 300, bubbles: true }));
        raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 12, clientX: 340, clientY: 340, bubbles: true }));
        raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 12, clientX: 380, clientY: 380, bubbles: true }));
      });
      await nextFrame();
      expect(rectSpy).not.toHaveBeenCalled();
      expect(styleSpy).not.toHaveBeenCalled();
      expect(zoomTextWrites).toBe(1);
      expect(Number(/scale\(([\d.]+)\)/.exec(welt.style.transform)![1])).toBeGreaterThan(kVorZoom);
    } finally {
      delete (zoomEl as unknown as Record<string, unknown>).textContent;
      rectSpy.mockRestore();
      styleSpy.mockRestore();
    }
  });

  it("draws live pen strokes without re-rendering BrettFlaeche on pointermove (VF-21)", async () => {
    let renders = 0;
    const dazu = () => {
      renders += 1;
      return null;
    };
    const aendern = vi.fn(async (_ev: unknown) => BEISPIEL);
    await act(async () => root.render(<BrettFlaeche stand={BEISPIEL} aendern={aendern} dazu={dazu} />));
    await act(async () => werkzeug.setze("stift"));
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;

    renders = 0;
    await act(async () => {
      raum.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 7, button: 0, buttons: 1, clientX: 100, clientY: 100, bubbles: true }));
      raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 7, button: 0, buttons: 1, clientX: 140, clientY: 120, bubbles: true }));
      raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 7, button: 0, buttons: 1, clientX: 180, clientY: 160, bubbles: true }));
    });
    expect(renders).toBe(0);
    const livePath = box.querySelector<SVGPathElement>(".brett-spur.stift path");
    expect(livePath).not.toBeNull();
    expect(livePath!.getAttribute("d")).toContain("M");

    // Cancel clears the live overlay without persisting or re-rendering the root.
    await act(async () => {
      raum.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 7, button: 0, buttons: 0, clientX: 180, clientY: 160, bubbles: true }));
    });
    expect(renders).toBe(0);
    expect(box.querySelector(".brett-spur.stift")).toBeNull();
    expect(aendern).not.toHaveBeenCalled();

    // Full stroke commits once on pointerup.
    await act(async () => {
      raum.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 8, button: 0, buttons: 1, clientX: 100, clientY: 100, bubbles: true }));
      raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 8, button: 0, buttons: 1, clientX: 150, clientY: 100, bubbles: true }));
    });
    expect(renders).toBe(0);
    await act(async () => {
      raum.dispatchEvent(new PointerEvent("pointerup", { pointerId: 8, button: 0, buttons: 0, clientX: 160, clientY: 100, bubbles: true }));
    });
    expect(aendern).toHaveBeenCalledTimes(1);
    expect((aendern.mock.calls[0][0] as { art: string }).art).toBe("brett_lege");
    await act(async () => werkzeug.setze("schieben"));
  });

  it("drags tiles via DOM transform without root re-renders or IntersectionObserver churn until pointerup (VF-21)", async () => {
    let ioConstructions = 0;
    const OrigIO = globalThis.IntersectionObserver;
    class CountingIO {
      constructor() {
        ioConstructions += 1;
      }
      observe() {}
      unobserve() {}
      disconnect() {}
    }
    globalThis.IntersectionObserver = CountingIO as unknown as typeof IntersectionObserver;
    try {
      let renders = 0;
      const dazu = () => {
        renders += 1;
        return null;
      };
      const stand: BrettStand = {
        ...BEISPIEL,
        elemente: [{ art: "text", id: "DRAG1", text: "Bewegbar", x: 10, y: 10, wer: "ich" }],
        verbindungen: [],
      };
      const aendern = vi.fn(async (_ev: unknown) => stand);
      await act(async () => root.render(<BrettFlaeche stand={stand} aendern={aendern} dazu={dazu} />));
      await act(async () => werkzeug.setze("schieben"));
      const kachel = box.querySelector<HTMLElement>('[data-id="DRAG1"]')!;
      const raum = box.querySelector<HTMLElement>(".brett-raum")!;
      const welt = box.querySelector<HTMLElement>(".brett-welt")!;
      const k = Number(/scale\(([\d.]+)\)/.exec(welt.style.transform)![1]);

      renders = 0;
      ioConstructions = 0;
      await act(async () => {
        kachel.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 3, button: 0, buttons: 1, clientX: 100, clientY: 100, bubbles: true }));
        raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 3, button: 0, buttons: 1, clientX: 100 + 30 * k, clientY: 100 + 20 * k, bubbles: true }));
        raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 3, button: 0, buttons: 1, clientX: 100 + 60 * k, clientY: 100 + 40 * k, bubbles: true }));
      });
      expect(renders).toBe(0);
      expect(ioConstructions).toBe(0);
      expect(kachel.style.transform).toContain("translate(");
      expect(aendern).not.toHaveBeenCalled();

      // Cancel resets transform cleanly without writing or re-rendering.
      await act(async () => {
        raum.dispatchEvent(new PointerEvent("pointercancel", { pointerId: 3, button: 0, buttons: 0, clientX: 100 + 60 * k, clientY: 100 + 40 * k, bubbles: true }));
      });
      expect(kachel.style.transform).toBe("");
      expect(renders).toBe(0);
      expect(aendern).not.toHaveBeenCalled();

      // Commit on pointerup clears transform and persists once.
      await act(async () => {
        kachel.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 4, button: 0, buttons: 1, clientX: 100, clientY: 100, bubbles: true }));
        raum.dispatchEvent(new PointerEvent("pointermove", { pointerId: 4, button: 0, buttons: 1, clientX: 100 + 50 * k, clientY: 100 + 30 * k, bubbles: true }));
      });
      expect(renders).toBe(0);
      expect(ioConstructions).toBe(0);
      await act(async () => {
        raum.dispatchEvent(new PointerEvent("pointerup", { pointerId: 4, button: 0, buttons: 0, clientX: 100 + 50 * k, clientY: 100 + 30 * k, bubbles: true }));
      });
      expect(kachel.style.transform).toBe("");
      expect(aendern).toHaveBeenCalledTimes(1);
      expect(aendern.mock.calls[0][0]).toEqual({ art: "brett_aendere", wer: "ich", id: "DRAG1", felder: { x: 15, y: 13 } });
    } finally {
      globalThis.IntersectionObserver = OrigIO;
    }
  });

  it("calls elementFromPoint with distinct coalesced sample coordinates while erasing (VF-21)", async () => {
    const aendern = vi.fn(async () => BEISPIEL);
    await act(async () => root.render(<BrettFlaeche stand={BEISPIEL} aendern={aendern} />));
    await act(async () => werkzeug.setze("radierer"));
    const raum = box.querySelector<HTMLElement>(".brett-raum")!;
    const calls: [number, number][] = [];
    const orig = document.elementFromPoint;
    document.elementFromPoint = ((x: number, y: number) => {
      calls.push([x, y]);
      return raum;
    }) as typeof document.elementFromPoint;
    try {
      await act(async () => {
        raum.dispatchEvent(new PointerEvent("pointerdown", { pointerId: 5, button: 0, buttons: 1, clientX: 5, clientY: 5, bubbles: true }));
      });
      calls.length = 0;
      const move = new PointerEvent("pointermove", { pointerId: 5, button: 0, buttons: 1, clientX: 40, clientY: 40, bubbles: true });
      Object.defineProperty(move, "getCoalescedEvents", {
        value: () => [
          { clientX: 10, clientY: 12 },
          { clientX: 10, clientY: 12 },
          { clientX: 25, clientY: 30 },
        ],
      });
      await act(async () => void raum.dispatchEvent(move));
      expect(calls).toEqual([
        [10, 12],
        [25, 30],
      ]);
      await act(async () => {
        raum.dispatchEvent(new PointerEvent("pointerup", { pointerId: 5, button: 0, buttons: 0, clientX: 40, clientY: 40, bubbles: true }));
      });
    } finally {
      document.elementFromPoint = orig;
      await act(async () => werkzeug.setze("schieben"));
    }
  });

  it("measures once per state and again with the current elements when fonts arrive (audit 0.6, finding 15)", async () => {
    const schriften = Object.assign(new EventTarget(), { ready: Promise.resolve() });
    Object.defineProperty(document, "fonts", { value: schriften, configurable: true });
    let breite = 100;
    const offW = vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset?.id ? breite : 0;
    });
    const messungen = new Set<Map<string, unknown>>();
    let letzte = new Map<string, unknown>();
    const dazu = (k: Map<string, unknown>) => {
      messungen.add(k);
      letzte = k;
      return null;
    };
    try {
      const stand = grossesBrett(2);
      await act(async () => root.render(<BrettFlaeche stand={stand} dazu={dazu} />));
      const neu = grossesBrett(3);
      // The first render of the new state still draws with the old boxes; count only new measurements.
      messungen.clear();
      messungen.add(letzte);
      await act(async () => root.render(<BrettFlaeche stand={neu} dazu={dazu} />));
      expect(messungen.size - 1).toBe(1);
      // Fonts arriving change rendered tile widths; re-measuring publishes the new boxes with current elements.
      breite = 120;
      await act(async () => void schriften.dispatchEvent(new Event("loadingdone")));
      expect(messungen.size - 1).toBe(2);
      expect([...letzte.keys()]).toEqual(neu.elemente.map((e) => e.id));
    } finally {
      offW.mockRestore();
      delete (document as { fonts?: unknown }).fonts;
    }
  });

  it("keeps an own text the core refuses, with the message", async () => {
    const aendern = () => Promise.reject("`text` ist zu lang.");
    await act(async () => root.render(<BrettFlaeche stand={BEISPIEL} aendern={aendern} />));
    await act(async () => werkzeug.setze("text"));
    await act(async () => box.querySelector(".brett-raum")!.dispatchEvent(new MouseEvent("click", { bubbles: true })));
    const feld = () => box.querySelector<HTMLTextAreaElement>(".brett-eigen");
    feld()!.value = "mein Text";
    await act(async () => feld()!.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(feld()?.value).toBe("mein Text");
    expect(box.querySelector('[role="alert"]')?.textContent).toContain("zu lang");
  });

  it("frames an empty board once its first tiles arrive and zooms cleanly into a new block (0.7, Z3-A, point 4)", async () => {
    const gr = (n: HTMLElement) => ({ l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0 });
    const eig = {
      offsetLeft: (n: HTMLElement) => gr(n).l,
      offsetTop: (n: HTMLElement) => gr(n).t,
      offsetWidth: (n: HTMLElement) => (n.dataset.id === "K1" ? 760 : 200),
      offsetHeight: (n: HTMLElement) => (n.dataset.id === "K1" ? 500 : 120),
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    try {
      const leer: BrettStand = { id: "LEER", titel: "Lektion", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      const k1: BrettLiegend = { art: "text", id: "K1", text: "Großer Block", wer: "tutor", x: 0, y: 0 };
      const k2: BrettLiegend = { art: "text", id: "K2", text: "Kleiner Block", wer: "tutor", x: 100, y: 0 };
      await act(async () => root.render(<BrettFlaeche stand={leer} />));
      await act(async () => root.render(<BrettFlaeche stand={{ ...leer, elemente: [k1] }} blick={{ id: "K1", schritt: "B1:1", gruppe: ["K1"] }} />));
      const kam = () => {
        const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
        return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
      };
      // First large block sits at 100 %.
      expect(kam().k).toBe(1);
      // Switching to a smaller new block zooms up (up to 130 %) and centres it, pushing old tiles out of the edge.
      await act(async () => root.render(<BrettFlaeche stand={{ ...leer, elemente: [k1, k2] }} blick={{ id: "K2", schritt: "B2:1", gruppe: ["K2"] }} />));
      const c = kam();
      expect(c.k).toBeGreaterThan(1);
      expect(c.x + (1000 + 100) * c.k).toBeCloseTo(400, 0);
      expect(c.y + 60 * c.k).toBeCloseTo(300, 0);
    } finally {
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("„Zum Schritt“ centres the tile the tutor is at, not the middle of his block (ZS1)", async () => {
    const gr = (n: HTMLElement) => ({ l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0 });
    const eig = {
      offsetLeft: (n: HTMLElement) => gr(n).l,
      offsetTop: (n: HTMLElement) => gr(n).t,
      offsetWidth: () => 200,
      offsetHeight: () => 120,
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    try {
      // Two tiles of one block side by side; the tutor is at the right one.
      const k1: BrettLiegend = { art: "text", id: "K1", text: "Erste Tafel", wer: "tutor", x: 0, y: 0 };
      const k2: BrettLiegend = { art: "text", id: "K2", text: "Zweite Tafel", wer: "tutor", x: 30, y: 0 };
      const stand: BrettStand = { id: "ZS1", titel: "Lektion", elemente: [k1, k2], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      await act(async () => root.render(<BrettFlaeche stand={stand} blick={{ id: "K2", schritt: "B1:2", gruppe: ["K1", "K2"] }} />));
      const knopf = [...box.querySelectorAll("button")].find((b) => b.title === "Zum Schritt (Z)")!;
      await act(async () => knopf.click());
      const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
      const kam = { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
      // K2 spans 300..500 px: its middle (400) lies in the middle of the 800 px view.
      expect(kam.x + 400 * kam.k).toBeCloseTo(400, 0);
      expect(kam.y + 60 * kam.k).toBeCloseTo(300, 0);
    } finally {
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("\"Zum Schritt\" in a played lesson frames the tafel Hans speaks about, not the middle of two (TA1)", async () => {
    const gr = (n: HTMLElement) => ({ l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0 });
    const eig = {
      offsetLeft: (n: HTMLElement) => gr(n).l,
      offsetTop: (n: HTMLElement) => gr(n).t,
      offsetWidth: () => 960,
      offsetHeight: () => 540,
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    const gespielt = vi.spyOn(abspiel, "tafel").mockReturnValue("TAFEL2");
    try {
      const t1: BrettLiegend = { art: "tafel", id: "T1", ziel: "TAFEL1", x: 0, y: 0, b: 96, h: 54, wer: "tutor" };
      const t2: BrettLiegend = { art: "tafel", id: "T2", ziel: "TAFEL2", x: 100, y: 0, b: 96, h: 54, wer: "tutor" };
      const stand: BrettStand = { id: "LK", titel: "Lektion", elemente: [t1, t2], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      await act(async () => root.render(<BrettFlaeche stand={stand} />));
      await act(async () => box.querySelector<HTMLElement>(".brett-raum")!.dispatchEvent(new KeyboardEvent("keydown", { key: "z", bubbles: true })));
      const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
      const kam = { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
      // The middle of the second tile (x 1000 + 480) lies in the middle of the view (800 wide).
      expect((1000 + 480) * kam.k + kam.x).toBeCloseTo(400, 0);
    } finally {
      gespielt.mockRestore();
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("includes a sketch's frame and right-edge labels when framing a block (0.7, Z4-A)", async () => {
    const gr = (n: HTMLElement) => ({ l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0 });
    const eig = {
      offsetLeft: (n: HTMLElement) => gr(n).l,
      offsetTop: (n: HTMLElement) => gr(n).t,
      offsetWidth: (n: HTMLElement) => (n.dataset.id === "P1" ? 700 : 40),
      offsetHeight: (n: HTMLElement) => (n.dataset.id === "P1" ? 480 : 24),
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    try {
      // Path P1 (700 × 480) with label "B" at its right edge (x = 710, width = 40 -> right edge 750 + 14 frame = 764),
      // while blick.gruppe only names P1.
      const p1: BrettLiegend = { art: "pfad", id: "P1", d: "M0 0 L100 100", x: 0, y: 0, b: 70, h: 48, wer: "tutor" };
      const labelB: BrettLiegend = { art: "text", id: "LB", text: "B", x: 71, y: 20, wer: "tutor" };
      const stand: BrettStand = { id: "SK1", titel: "Skizze", elemente: [p1, labelB], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      await act(async () => root.render(<BrettFlaeche stand={stand} blick={{ id: "P1", schritt: "S1:1", gruppe: ["P1"] }} />));
      const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
      const kam = { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
      // Top of the sketch frame (y = -SKIZZE_RAND.oben = -30) must stay >= 0 (never under the head).
      expect(-SKIZZE_RAND.oben * kam.k + kam.y).toBeGreaterThanOrEqual(0);
      // Right edge of label "B" (750 + SKIZZE_RAND.rechts = 764) must stay <= 800 (never clipped on the right).
      expect((750 + SKIZZE_RAND.rechts) * kam.k + kam.x).toBeLessThanOrEqual(800);
    } finally {
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("KACHEL_FAHREN with null detail resumes following and centers the active tutor tile (AB1)", async () => {
    const gr = (n: HTMLElement) => ({ l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0 });
    const eig = {
      offsetLeft: (n: HTMLElement) => gr(n).l,
      offsetTop: (n: HTMLElement) => gr(n).t,
      offsetWidth: () => 200,
      offsetHeight: () => 100,
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    try {
      const k1: BrettLiegend = { art: "text", id: "K1", text: "Aktiv", x: 100, y: 50, wer: "tutor" };
      const stand: BrettStand = { id: "ZENT1", titel: "Zentrieren", elemente: [k1], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      await act(async () => root.render(<BrettFlaeche stand={stand} blick={{ id: "K1", schritt: "BL1:1", gruppe: ["K1"] }} />));
      const raum = box.querySelector<HTMLElement>(".brett-raum")!;
      // User scrolls away manually -> "Zum Tutor" appears and tile moves off center.
      await act(async () => {
        raum.dispatchEvent(new WheelEvent("wheel", { deltaX: 600, deltaY: 0, bubbles: true, cancelable: true }));
      });
      expect(box.querySelector(".brett-zum-tutor")).not.toBeNull();
      // Weiter dispatches KACHEL_FAHREN(null) -> resumes following and re-centers active tile.
      await act(async () => {
        document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: null }));
      });
      expect(box.querySelector(".brett-zum-tutor")).toBeNull();
      const welt = box.querySelector<HTMLElement>(".brett-welt")!;
      expect(welt.classList.contains("gleitet")).toBe(true);
      const m = /translate\((-?[\d.]+)px, (-?[\d.]+)px\) scale\(([\d.]+)\)/.exec(welt.style.transform)!;
      const kam = { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
      expect((1000 + 100) * kam.k + kam.x).toBeCloseTo(400, 0);
    } finally {
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("ignores side-docked tutor overlays (.hans-seite) so follow-up questions never crush zoom to 10 % (#1722)", async () => {
    expect(ueberFenster({ x: 0, y: 50, b: 900, h: 600 }, 20, true)).toEqual({ x: 0, y: 50, b: 900, h: 600 });

    const wb = document.createElement("div");
    wb.className = "tutor-whiteboard";
    const host = document.createElement("div");
    wb.append(host);
    const seite = document.createElement("div");
    seite.className = "hans-unten hans-seite";
    const karte = document.createElement("section");
    karte.className = "hans-karte";
    const leiste = document.createElement("section");
    leiste.className = "hans-leiste";
    const rechts = document.createElement("div");
    rechts.className = "hans-rechts";
    const frage = document.createElement("div");
    frage.className = "chat-frage";
    rechts.append(frage);
    leiste.append(rechts);
    seite.append(karte, leiste);
    // Side-docked column sits beside the board (x: 820..1240 while board is 0..800), yet starts at top = 0.
    karte.getBoundingClientRect = () => ({ top: 0, bottom: 500, left: 820, right: 1240, width: 420, height: 500, x: 820, y: 0, toJSON: () => ({}) });
    frage.getBoundingClientRect = () => ({ top: 500, bottom: 600, left: 820, right: 1240, width: 420, height: 100, x: 820, y: 500, toJSON: () => ({}) });
    document.body.append(wb, seite);

    const gr = (n: HTMLElement) => ({ l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0 });
    const eig = {
      offsetLeft: (n: HTMLElement) => gr(n).l,
      offsetTop: (n: HTMLElement) => gr(n).t,
      offsetWidth: () => 450,
      offsetHeight: () => 280,
      clientWidth: () => 800,
      clientHeight: () => 700,
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    const wbRoot = createRoot(host);
    try {
      const k1: BrettLiegend = { art: "text", id: "K1", text: "Gauß", x: 0, y: 0, wer: "tutor" };
      const k2: BrettLiegend = { art: "text", id: "K2", text: "Q_in", x: 100, y: 56, wer: "tutor" };
      const stand: BrettStand = { id: "GC1722", titel: "Gauß und Coulomb", elemente: [k1, k2], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      await act(async () => wbRoot.render(<BrettFlaeche stand={stand} blick={{ id: "K2", schritt: "BL1:1", gruppe: ["K1", "K2"] }} />));
      const m = /scale\(([\d.]+)\)/.exec(wb.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
      expect(Number(m[1])).toBeGreaterThan(0.4);
    } finally {
      await act(async () => wbRoot.unmount());
      wb.remove();
      seite.remove();
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("zooms out below 100 % for multi-tile tutor layouts on a 1280 px viewport with sidebar, preserving single-tile Z and 100 % reset (#2475)", async () => {
    const gr = (n: HTMLElement) => ({ l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0 });
    const eig = {
      offsetLeft: (n: HTMLElement) => gr(n).l,
      offsetTop: (n: HTMLElement) => gr(n).t,
      offsetWidth: () => 360,
      offsetHeight: () => 220,
      clientWidth: () => 698,
      clientHeight: () => 720,
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    const leseKam = () => {
      const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*scale\(([\d.]+)\)/.exec(box.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
      return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
    };
    try {
      const t1: BrettLiegend = { art: "text", id: "T1", text: "Formel [a, a†] = 1", x: 0, y: 0, wer: "tutor" };
      const t2: BrettLiegend = { art: "text", id: "T2", text: "Herleitung", x: 39, y: 0, wer: "tutor" };
      const t3: BrettLiegend = { art: "text", id: "T3", text: "Beispiel", x: 78, y: 0, wer: "tutor" };
      const stand: BrettStand = { id: "AT2475-BLOCK", titel: "Kommutator", elemente: [t1, t2, t3], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      await act(async () => root.render(<BrettFlaeche stand={stand} blick={{ id: "T2", schritt: "BL1:1", gruppe: ["T1", "T2", "T3"] }} />));
      const c = leseKam();
      expect(c.k).toBeLessThan(1);
      expect(c.k).toBeGreaterThanOrEqual(MEHRKACHEL_ZOOM_MIN);
      expect(0 * c.k + c.x).toBeGreaterThanOrEqual(0);
      expect((780 + 360) * c.k + c.x).toBeLessThanOrEqual(698);
      expect(0 * c.k + c.y).toBeGreaterThanOrEqual(0);
      expect(220 * c.k + c.y).toBeLessThanOrEqual(720);

      // Single-tile focus ("Zum Schritt (Z)") still centers the active tile at >= 100 %.
      const zumSchrittKnopf = [...box.querySelectorAll("button")].find((b) => b.title === "Zum Schritt (Z)")!;
      await act(async () => zumSchrittKnopf.click());
      const einzel = leseKam();
      expect(einzel.k).toBeGreaterThanOrEqual(1);
      expect((390 + 180) * einzel.k + einzel.x).toBeCloseTo(698 / 2, 0);

      // Clicking the zoom label resets directly to 100 % (#583).
      await act(async () => box.querySelector<HTMLElement>(".brett-zoom")!.click());
      expect(leseKam().k).toBeCloseTo(1, 3);

      // Live tutor step without `blick` (multi-tile `brett_lege` in step 2) also fits all tiles below 100 %.
      const s1: BrettLiegend = { art: "text", id: "S1", text: "Einstieg", x: 0, y: 0, wer: "tutor", schritt: 1 };
      const s2a: BrettLiegend = { art: "text", id: "S2A", text: "Formel [a, a†] = 1", x: 0, y: 30, wer: "tutor", schritt: 2 };
      const s2b: BrettLiegend = { art: "text", id: "S2B", text: "Mitte", x: 39, y: 30, wer: "tutor", schritt: 2 };
      const s2c: BrettLiegend = { art: "text", id: "S2C", text: "Rechts", x: 78, y: 30, wer: "tutor", schritt: 2 };
      // Step 3: single tile + arrow spanning > 698 px must stay >= 100 % (arrows are not extra tiles).
      const s3: BrettLiegend = { art: "text", id: "S3", text: "Einzelschritt", x: 0, y: 60, wer: "tutor", schritt: 3 };
      const p3: BrettLiegend = { art: "pfeil", id: "P3", von: [38, 71], nach: [74, 71], text: "auflösen", wer: "tutor", schritt: 3 };
      // Step 4: sketch + attached label spanning > 698 px must stay >= 100 % (sketch + label count as one tile).
      const sk4: BrettLiegend = { art: "pfad", id: "SK4", d: "M 0 50 L 100 50", x: 0, y: 90, b: 40, h: 20, wer: "tutor", schritt: 4 };
      const lb4: BrettLiegend = { art: "text", id: "LB4", text: "Beschriftung", x: 40, y: 95, wer: "tutor", schritt: 4 };
      const schrittStand: BrettStand = { id: "AT2475-SCHRITT", titel: "Live", elemente: [s1, s2a, s2b, s2c, s3, p3, sk4, lb4], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      await act(async () => root.render(<BrettFlaeche stand={schrittStand} schritt={1} />));
      await act(async () => root.render(<BrettFlaeche stand={schrittStand} schritt={2} />));
      const sc = leseKam();
      expect(sc.k).toBeLessThan(1);
      expect(sc.k).toBeGreaterThanOrEqual(MEHRKACHEL_ZOOM_MIN);
      expect(0 * sc.k + sc.x).toBeGreaterThanOrEqual(0);
      expect((780 + 360) * sc.k + sc.x).toBeLessThanOrEqual(698);
      expect(300 * sc.k + sc.y).toBeGreaterThanOrEqual(0);
      expect((300 + 220) * sc.k + sc.y).toBeLessThanOrEqual(720);

      await act(async () => root.render(<BrettFlaeche stand={schrittStand} schritt={3} />));
      expect(leseKam().k).toBeGreaterThanOrEqual(1);

      await act(async () => root.render(<BrettFlaeche stand={schrittStand} schritt={4} />));
      expect(leseKam().k).toBeGreaterThanOrEqual(1);
    } finally {
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });

  it("handles Ctrl+Z undo globally when focus sits outside .brett, supports Shift+Enter newlines in text tool, and frames custom boards on Z (#1761)", async () => {
    werkzeug.leere();
    const ausserhalb = document.createElement("button");
    ausserhalb.textContent = "Whiteboard leeren";
    document.body.append(ausserhalb);
    const aendern = vi.fn(async (e: Record<string, unknown>) => ({ ...BEISPIEL, elemente: BEISPIEL.elemente, id: BEISPIEL.id, felder: e }));
    try {
      const eigen: BrettStand = {
        id: "EIGEN",
        titel: "Eigenes Whiteboard",
        elemente: [
          { art: "text", id: "E1", text: "Eins", x: 0, y: 0, wer: "ich" },
          { art: "text", id: "E2", text: "Zwei", x: 80, y: 0, wer: "ich" },
        ],
        fremde: [],
        verbindungen: [],
        schritte: [],
        gemeldet: [],
      };
      const eig = {
        offsetLeft: (n: HTMLElement) => parseFloat(n.style.left) || 0,
        offsetTop: (n: HTMLElement) => parseFloat(n.style.top) || 0,
        offsetWidth: () => 200,
        offsetHeight: () => 100,
      };
      const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
      for (const [k, f] of Object.entries(eig)) {
        Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
      }
      try {
        await act(async () => root.render(<BrettFlaeche stand={eigen} aendern={aendern} />));
        // #1761(d): Z frames all visible elements on a custom board without step numbers.
        const welt = box.querySelector<HTMLElement>(".brett-welt")!;
        const startM = /scale\(([\d.]+)\)/.exec(welt.style.transform)!;
        await act(async () => box.querySelector<HTMLButtonElement>('button[aria-label="Vergrößern"]')!.click());
        expect(Number(/scale\(([\d.]+)\)/.exec(welt.style.transform)![1])).toBeGreaterThan(Number(startM[1]));
        await act(async () => void box.querySelector<HTMLElement>(".brett-raum")!.dispatchEvent(new KeyboardEvent("keydown", { key: "z", bubbles: true })));
        expect(Number(/scale\(([\d.]+)\)/.exec(welt.style.transform)![1])).toBeCloseTo(Number(startM[1]), 2);

        // #1761(c): Text tool renders textarea; Shift+Enter stays in draft, plain Enter submits multiline text.
        await act(async () => werkzeug.setze("text"));
        await act(async () => void box.querySelector(".brett-raum")!.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: 40, clientY: 20 })));
        const feld = box.querySelector<HTMLTextAreaElement>("textarea.brett-eigen")!;
        expect(feld).not.toBeNull();
        feld.value = "Zeile 1";
        await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true })));
        expect(box.querySelector("textarea.brett-eigen")).not.toBeNull();
        expect(aendern).not.toHaveBeenCalled();
        feld.value = "Zeile 1\nZeile 2";
        await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true })));
        await act(async () => void feld.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
        expect(aendern).toHaveBeenCalledWith(expect.objectContaining({ art: "brett_lege", element: expect.objectContaining({ art: "text", text: "Zeile 1\nZeile 2" }) }));

        // #3024: Ctrl+Z / Backspace / IME inside a CodeMirror widget (.cm-editor) must never trigger board undo while undo stack is non-empty.
        const cmEditor = document.createElement("div");
        cmEditor.className = "cm-editor";
        const cmWidget = document.createElement("span");
        cmEditor.appendChild(cmWidget);
        document.body.appendChild(cmEditor);
        try {
          aendern.mockClear();
          await act(async () => void cmWidget.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })));
          await act(async () => void cmWidget.dispatchEvent(new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true })));
          await act(async () => void ausserhalb.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, isComposing: true, bubbles: true, cancelable: true })));
          expect(aendern).not.toHaveBeenCalled();
        } finally {
          cmEditor.remove();
        }

        // #1761(b): Ctrl+Z triggers undo even when focus is on a toolbar button outside `.brett`.
        aendern.mockClear();
        ausserhalb.focus();
        await act(async () => void ausserhalb.dispatchEvent(new KeyboardEvent("keydown", { key: "z", ctrlKey: true, bubbles: true, cancelable: true })));
        expect(aendern).toHaveBeenCalledWith(expect.objectContaining({ art: "brett_weg", wer: "ich" }));
      } finally {
        for (const [k, d] of alt) {
          if (d) Object.defineProperty(HTMLElement.prototype, k, d);
          else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
        }
      }
    } finally {
      ausserhalb.remove();
      werkzeug.leere();
    }
  });

  it("omits the raster title for the lesson grid so badge 1 never overlaps it", async () => {
    const stand: BrettStand = {
      id: "MATRIX",
      titel: "Gaußsches Gesetz",
      elemente: [
        { art: "text", id: "L1", text: "Eins", x: 0, y: 0, wer: "tutor", raster: "Lektion" },
        { art: "text", id: "R1", text: "Zwei", x: 100, y: 0, wer: "tutor", raster: "Skizzenblock" },
      ] as BrettLiegend[],
      fremde: [],
      verbindungen: [],
      schritte: [],
      gemeldet: [],
    };
    await act(async () => root.render(<BrettFlaeche stand={stand} />));
    const rahmen = [...box.querySelectorAll<HTMLElement>(".brett-raster-rahmen")];
    expect(rahmen).toHaveLength(2);
    expect(rahmen[0].getAttribute("data-raster-titel")).toBeNull();
    expect(rahmen[1].getAttribute("data-raster-titel")).toBe("Skizzenblock");
  });

  it("auto-pans smoothly to newly laid or content-updated tutor tiles while clearing floating .hans-karte and .hans-leiste (Karte 3457)", async () => {
    const wb = document.createElement("div");
    wb.className = "tutor-whiteboard";
    const host = document.createElement("div");
    wb.append(host);
    const unten = document.createElement("div");
    unten.className = "hans-unten";
    const leiste = document.createElement("section");
    leiste.className = "hans-leiste";
    unten.append(leiste);
    document.body.append(wb, unten);

    const gr = (n: HTMLElement) => ({ l: parseFloat(n.style.left) || 0, t: parseFloat(n.style.top) || 0 });
    const eig = {
      offsetLeft: (n: HTMLElement) => gr(n).l,
      offsetTop: (n: HTMLElement) => gr(n).t,
      offsetWidth: () => 240,
      offsetHeight: () => 120,
      clientWidth: () => 1000,
      clientHeight: () => 700,
    };
    const alt = Object.keys(eig).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)] as const);
    for (const [k, f] of Object.entries(eig)) {
      Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get(this: HTMLElement) { return f(this); } });
    }
    const rect = (left: number, top: number, width: number, height: number): DOMRect =>
      ({ left, top, right: left + width, bottom: top + height, width, height, x: left, y: top, toJSON: () => ({}) }) as DOMRect;
    leiste.getBoundingClientRect = () => rect(100, 520, 800, 180);

    const wbRoot = createRoot(host);
    const leseKam = () => {
      const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)\s*scale\(([\d.]+)\)/.exec(wb.querySelector<HTMLElement>(".brett-welt")!.style.transform)!;
      return { x: Number(m[1]), y: Number(m[2]), k: Number(m[3]) };
    };
    try {
      const k1: BrettLiegend = { art: "text", id: "T1", text: "Start", x: 0, y: 0, wer: "tutor" };
      const stand1: BrettStand = { id: "PAN3457", titel: "Auto-Schwenk", elemente: [k1], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      await act(async () => wbRoot.render(<BrettFlaeche stand={stand1} />));
      const raumEl = wb.querySelector<HTMLElement>(".brett-raum")!;
      raumEl.getBoundingClientRect = () => rect(0, 0, 1000, 700);
      const kam1 = leseKam();

      // Tutor lays a new tile far to the right without a block -> camera pans to it and keeps it above .hans-leiste (y < 520).
      const k2: BrettLiegend = { art: "text", id: "T2", text: "Neu gelegt", x: 200, y: 80, wer: "tutor" };
      const stand2: BrettStand = { ...stand1, elemente: [k1, k2] };
      await act(async () => wbRoot.render(<BrettFlaeche stand={stand2} />));
      const kam2 = leseKam();
      expect(kam2.x).not.toBeCloseTo(kam1.x, 0);
      const t2MitteY = (80 * 10 + 60) * kam2.k + kam2.y;
      const t2UntenY = (80 * 10 + 120) * kam2.k + kam2.y;
      expect(t2MitteY).toBeCloseTo(520 / 2, 0);
      expect(t2UntenY).toBeLessThanOrEqual(520);

      // Open .hans-karte above .hans-leiste (top = 360) and update T1 content (brett_aendere) -> camera clears .hans-karte too.
      const karte = document.createElement("section");
      karte.className = "hans-karte";
      karte.getBoundingClientRect = () => rect(100, 360, 800, 160);
      unten.prepend(karte);
      const stand3: BrettStand = { ...stand2, elemente: [{ ...k1, text: "Aktualisiert" }, k2] };
      await act(async () => wbRoot.render(<BrettFlaeche stand={stand3} />));
      const kam3 = leseKam();
      const t1UntenY = (0 + 120) * kam3.k + kam3.y;
      expect(t1UntenY).toBeLessThanOrEqual(360);

      // Pure geometry/colour edits (user drag / recolour) must not trigger an unwanted camera jump.
      const stand4: BrettStand = { ...stand3, elemente: [{ ...k1, text: "Aktualisiert" }, { ...k2, x: 220, farbe: "gruen" }] };
      await act(async () => wbRoot.render(<BrettFlaeche stand={stand4} />));
      expect(leseKam()).toEqual(kam3);

      // Deferred KACHEL_FAHREN dispatched before the tile arrives in DOM still pans once the tile mounts.
      await act(async () => void document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: "T3" })));
      const k3: BrettLiegend = { art: "text", id: "T3", text: "Später da", x: 400, y: 200, wer: "tutor" };
      await act(async () => wbRoot.render(<BrettFlaeche stand={{ ...stand4, elemente: [...stand4.elemente, k3] }} />));
      const kam5 = leseKam();
      const t3UntenY = (200 * 10 + 120) * kam5.k + kam5.y;
      expect(kam5.x).not.toBeCloseTo(kam3.x, 0);
      expect(t3UntenY).toBeLessThanOrEqual(360);
    } finally {
      await act(async () => wbRoot.unmount());
      wb.remove();
      unten.remove();
      for (const [k, d] of alt) {
        if (d) Object.defineProperty(HTMLElement.prototype, k, d);
        else delete (HTMLElement.prototype as unknown as Record<string, unknown>)[k];
      }
    }
  });
});
