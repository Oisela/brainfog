// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const START = new Date(2026, 0, 15, 12).getTime();
const MIN = 60_000;

let lernt: typeof import("./lernt");
let wurzeln: Root[];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(async () => {
  vi.useFakeTimers({ now: START });
  // The tracker keeps its state in the module: a fresh copy, so no test inherits from another.
  vi.resetModules();
  lernt = await import("./lernt");
  wurzeln = [];
});

afterEach(() => {
  act(() => wurzeln.forEach((w) => w.unmount()));
  vi.useRealTimers();
});

function Ansicht({ aktiv, stand }: { aktiv: boolean; stand?: unknown }) {
  lernt.useLernt(aktiv, stand);
  return null;
}

/** A view in a root of its own, so each one comes and goes independently. */
function ansicht(aktiv: boolean, stand?: unknown) {
  const wurzel = createRoot(document.createElement("div"));
  wurzeln.push(wurzel);
  const zeige = (a: boolean, s?: unknown) => act(() => wurzel.render(<Ansicht aktiv={a} stand={s} />));
  zeige(aktiv, stand);
  return { zeige, weg: () => act(() => wurzel.unmount()) };
}

/** Whether a view is signed on, whatever the time of the last sign of life. */
function jemandAngemeldet() {
  lernt.regung();
  return lernt.lerntGerade();
}

describe("lerntGerade", () => {
  it("is false without a view, however fresh the sign of life", () => {
    lernt.regung();
    expect(lernt.lerntGerade()).toBe(false);
  });

  it("holds until just before the quiet limit and ends exactly on it", () => {
    ansicht(true);
    const t = START + 60 * MIN;
    lernt.regung(t);
    expect(lernt.RUHE_NACH_MS).toBe(10 * MIN);
    expect(lernt.lerntGerade(t)).toBe(true);
    expect(lernt.lerntGerade(t + 10 * MIN - 1)).toBe(true);
    expect(lernt.lerntGerade(t + 10 * MIN)).toBe(false);
    lernt.regung(t + 10 * MIN);
    expect(lernt.lerntGerade(t + 10 * MIN)).toBe(true);
  });

  it("still ends after the quiet limit when the system clock is set back", () => {
    ansicht(true);
    const zurueck = START - 60 * MIN;
    // Somebody reading is not cut off by the change, but the hour is not counted on top either.
    expect(lernt.lerntGerade(zurueck)).toBe(true);
    expect(lernt.lerntGerade(zurueck + 10 * MIN - 1)).toBe(true);
    expect(lernt.lerntGerade(zurueck + 10 * MIN)).toBe(false);
  });
});

describe("useLernt", () => {
  it("signs on with a sign of life when it mounts active", () => {
    ansicht(true);
    expect(lernt.lerntGerade()).toBe(true);
  });

  it("does not sign on while inactive", () => {
    ansicht(false);
    expect(jemandAngemeldet()).toBe(false);
  });

  it("signs off when it turns inactive, and on again with a new sign of life", () => {
    const a = ansicht(true);
    a.zeige(false);
    expect(jemandAngemeldet()).toBe(false);
    vi.setSystemTime(START + 20 * MIN);
    a.zeige(true);
    expect(lernt.lerntGerade()).toBe(true);
  });

  it("signs off exactly once, also when it was inactive before it unmounts", () => {
    const a = ansicht(true);
    a.zeige(false);
    a.weg();
    expect(jemandAngemeldet()).toBe(false);
    const b = ansicht(true);
    b.weg();
    expect(jemandAngemeldet()).toBe(false);
    // A count below zero would swallow this one.
    ansicht(true);
    expect(jemandAngemeldet()).toBe(true);
  });

  it("takes a new stand as a sign of life, a mere render not", () => {
    const a = ansicht(true, "schritt 1");
    vi.setSystemTime(START + 10 * MIN);
    a.zeige(true, "schritt 1");
    expect(lernt.lerntGerade()).toBe(false);
    a.zeige(true, "schritt 2");
    expect(lernt.lerntGerade()).toBe(true);
    a.weg();
    expect(jemandAngemeldet()).toBe(false);
  });

  it("ignores a new stand while inactive", () => {
    ansicht(true);
    const still = ansicht(false, "schritt 1");
    vi.setSystemTime(START + 10 * MIN);
    still.zeige(false, "schritt 2");
    expect(lernt.lerntGerade()).toBe(false);
  });

  it("counts parallel views until the last one is gone", () => {
    const a = ansicht(true);
    const b = ansicht(true);
    a.weg();
    expect(jemandAngemeldet()).toBe(true);
    b.weg();
    expect(jemandAngemeldet()).toBe(false);
  });
});
