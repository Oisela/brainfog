// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FEEDBACK_LAGE_KEY,
  FEEDBACK_MIN_BREITE,
  FEEDBACK_MIN_HOEHE,
  FEEDBACK_THREADS_STANDARD_BREITE,
  FEEDBACK_THREADS_STANDARD_HOEHE,
  FEEDBACK_VIEWPORT_RAND,
  klemmeFeedbackLage,
  liesFeedbackLage,
  schreibFeedbackLage,
  viewportGrenzen,
} from "./fensterLage";

describe("fensterLage", () => {
  beforeEach(() => {
    localStorage.removeItem(FEEDBACK_LAGE_KEY);
  });

  afterEach(() => {
    localStorage.removeItem(FEEDBACK_LAGE_KEY);
  });

  it("returns default right-docked placement when storage is empty", () => {
    expect(liesFeedbackLage()).toEqual({ seite: "rechts" });
  });

  it("persists and restores side, position (x, y) and size (width, height)", () => {
    schreibFeedbackLage({ seite: "links", x: 140.4, y: 88.6, width: 512.2, height: 390.8 });
    expect(liesFeedbackLage()).toEqual({
      seite: "links",
      x: 140,
      y: 89,
      width: 512,
      height: 391,
    });
  });

  it("falls back safely on corrupt JSON, wrong types, arrays or non-finite values", () => {
    for (const kaputt of [
      "{kein json",
      "null",
      "[]",
      '"rechts"',
      "42",
      JSON.stringify({ seite: "oben", x: "abc", y: null, width: -10, height: 0 }),
      JSON.stringify({ seite: "rechts", x: Number.NaN, y: 50, width: Number.POSITIVE_INFINITY }),
    ]) {
      localStorage.setItem(FEEDBACK_LAGE_KEY, kaputt);
      expect(liesFeedbackLage()).toEqual({ seite: "rechts" });
    }
  });

  it("drops incomplete coordinates (x without y or y without x) while keeping valid size and side", () => {
    localStorage.setItem(
      FEEDBACK_LAGE_KEY,
      JSON.stringify({ seite: "links", x: 200, width: 460, height: 360 }),
    );
    expect(liesFeedbackLage()).toEqual({ seite: "links", width: 460, height: 360 });
  });

  it("keeps valid coordinates and dimensions unchanged inside a large viewport", () => {
    const geklemmt = klemmeFeedbackLage(
      { seite: "rechts", x: 300, y: 120, width: 480, height: 400 },
      { breite: 1920, hoehe: 1080 },
    );
    expect(geklemmt).toEqual({ seite: "rechts", x: 300, y: 120, width: 480, height: 400 });
  });

  it("clamps off-screen coordinates (negative or beyond right/bottom) back into the viewport", () => {
    const obenLinks = klemmeFeedbackLage(
      { seite: "rechts", x: -400, y: -150, width: 420, height: 360 },
      { breite: 1280, hoehe: 720 },
    );
    expect(obenLinks.x).toBe(FEEDBACK_VIEWPORT_RAND);
    expect(obenLinks.y).toBe(FEEDBACK_VIEWPORT_RAND);

    const untenRechts = klemmeFeedbackLage(
      { seite: "rechts", x: 2400, y: 1400, width: 420, height: 360 },
      { breite: 1280, hoehe: 720 },
    );
    expect(untenRechts.x).toBe(1280 - 420 - FEEDBACK_VIEWPORT_RAND);
    expect(untenRechts.y).toBe(720 - 360 - FEEDBACK_VIEWPORT_RAND);
    expect(untenRechts.x! + untenRechts.width!).toBeLessThanOrEqual(1280 - FEEDBACK_VIEWPORT_RAND);
    expect(untenRechts.y! + untenRechts.height!).toBeLessThanOrEqual(720 - FEEDBACK_VIEWPORT_RAND);
  });

  it("enforces minimum size on normal viewports and shrinks cleanly on very small viewports", () => {
    const zuKlein = klemmeFeedbackLage(
      { seite: "rechts", x: 50, y: 50, width: 120, height: 90 },
      { breite: 1280, hoehe: 720 },
    );
    expect(zuKlein.width).toBe(FEEDBACK_MIN_BREITE);
    expect(zuKlein.height).toBe(FEEDBACK_MIN_HOEHE);

    const winzig = klemmeFeedbackLage(
      { seite: "links", x: 600, y: 500, width: 640, height: 520 },
      { breite: 320, hoehe: 260 },
    );
    expect(winzig.width).toBe(320 - FEEDBACK_VIEWPORT_RAND * 2);
    expect(winzig.height).toBe(260 - FEEDBACK_VIEWPORT_RAND * 2);
    expect(winzig.x).toBe(FEEDBACK_VIEWPORT_RAND);
    expect(winzig.y).toBe(FEEDBACK_VIEWPORT_RAND);
    expect(winzig.x! + winzig.width!).toBeLessThanOrEqual(320 - FEEDBACK_VIEWPORT_RAND);
    expect(winzig.y! + winzig.height!).toBeLessThanOrEqual(260 - FEEDBACK_VIEWPORT_RAND);
  });

  it("uses measured dialog dimensions to clamp x/y when no custom size is stored", () => {
    const geklemmt = klemmeFeedbackLage(
      { seite: "rechts", x: 700, y: 500 },
      { breite: 800, hoehe: 600 },
      { breite: 420, hoehe: 480 },
    );
    expect(geklemmt.width).toBeUndefined();
    expect(geklemmt.height).toBeUndefined();
    expect(geklemmt.x).toBe(800 - 420 - FEEDBACK_VIEWPORT_RAND);
    expect(geklemmt.y).toBe(600 - 480 - FEEDBACK_VIEWPORT_RAND);
  });

  it("persists and restores Neu and Threads sizes independently and clamps x against the active view width", () => {
    schreibFeedbackLage({
      seite: "rechts",
      x: 900,
      y: 120,
      width: 340,
      height: 260,
      threadsWidth: 700,
      threadsHeight: 520,
    });
    expect(liesFeedbackLage()).toEqual({
      seite: "rechts",
      x: 900,
      y: 120,
      width: 340,
      height: 260,
      threadsWidth: 700,
      threadsHeight: 520,
    });

    // Without custom threadsWidth, switching to Threads clamps x for the wide 760px layout without touching Neu size.
    const fuerThreads = klemmeFeedbackLage(
      { seite: "rechts", x: 900, y: 120, width: 340, height: 260 },
      { breite: 1280, hoehe: 720 },
      undefined,
      "threads",
    );
    expect(fuerThreads.width).toBe(340);
    expect(fuerThreads.height).toBe(260);
    expect(fuerThreads.threadsWidth).toBeUndefined();
    expect(fuerThreads.threadsHeight).toBeUndefined();
    expect(fuerThreads.x).toBe(1280 - FEEDBACK_THREADS_STANDARD_BREITE - FEEDBACK_VIEWPORT_RAND);
    expect(FEEDBACK_THREADS_STANDARD_BREITE).toBeGreaterThanOrEqual(960);
    expect(FEEDBACK_THREADS_STANDARD_HOEHE).toBeGreaterThanOrEqual(640);

    // Without custom threadsHeight, switching to Threads clamps y for the taller popup height.
    const fuerThreadsTief = klemmeFeedbackLage(
      { seite: "rechts", x: 100, y: 600, width: 340, height: 260 },
      { breite: 1280, hoehe: 800 },
      undefined,
      "threads",
    );
    expect(fuerThreadsTief.y).toBe(800 - FEEDBACK_THREADS_STANDARD_HOEHE - FEEDBACK_VIEWPORT_RAND);

    // Clamping Threads on a narrow viewport does not overwrite Neu's stored dimensions.
    const engThreads = klemmeFeedbackLage(
      { seite: "rechts", x: 500, y: 50, width: 420, height: 500, threadsWidth: 800, threadsHeight: 600 },
      { breite: 360, hoehe: 300 },
      undefined,
      "threads",
    );
    expect(engThreads.threadsWidth).toBe(360 - FEEDBACK_VIEWPORT_RAND * 2);
    expect(engThreads.threadsHeight).toBe(300 - FEEDBACK_VIEWPORT_RAND * 2);
    expect(engThreads.width).toBe(420);
    expect(engThreads.height).toBe(500);
  });

  it("computes consistent viewport margins and min/max bounds for normal and tiny viewports", () => {
    expect(viewportGrenzen({ breite: 1280, hoehe: 720 })).toEqual({
      randX: FEEDBACK_VIEWPORT_RAND,
      randY: FEEDBACK_VIEWPORT_RAND,
      maxBreite: 1280 - FEEDBACK_VIEWPORT_RAND * 2,
      maxHoehe: 720 - FEEDBACK_VIEWPORT_RAND * 2,
      minBreite: FEEDBACK_MIN_BREITE,
      minHoehe: FEEDBACK_MIN_HOEHE,
    });
    expect(viewportGrenzen({ breite: 20, hoehe: 20 })).toEqual({
      randX: 0,
      randY: 0,
      maxBreite: 20,
      maxHoehe: 20,
      minBreite: 20,
      minHoehe: 20,
    });
  });
});
