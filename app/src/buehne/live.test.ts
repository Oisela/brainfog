// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { Bruecke } from "../applet/bruecke";
import { testFeder } from "../applet/test-applet";
import { anmelden, appletStand, passendesPreset, sichtbaresApplet } from "./live";

const iframe = { postMessage() {} };
const aufraeumen: (() => void)[] = [];

function rahmen(verdeckt = () => false) {
  const el = document.createElement("div");
  document.body.appendChild(el);
  const bruecke = new Bruecke(iframe);
  aufraeumen.push(anmelden(el, testFeder.meta, bruecke, verdeckt), () => el.remove());
  const sende = (n: Record<string, unknown>, quelle: unknown = iframe) => bruecke.annehmen(quelle, { protokoll: 1, ...n });
  return { el, sende };
}

describe("live values of the applet on screen (BUEHNE-8)", () => {
  afterEach(() => {
    for (const f of aufraeumen.splice(0)) f();
  });

  it("reports slider values, measured values and the preset that is set", () => {
    expect(appletStand()).toBeNull();
    const { sende } = rahmen();
    expect(appletStand()).toEqual({ key: "test-feder", preset: null, werte: {}, messwerte: {}, t: null });
    sende({ typ: "stand", werte: { A: 0.1, D: 4, m: 4 } });
    sende({ typ: "wert", name: "T", wert: 6.28, nr: 1 });
    const s = appletStand()!;
    expect(s).toMatchObject({ preset: "masse-x4", werte: { A: 0.1, D: 4, m: 4 }, messwerte: { T: 6.28 } });
    expect(Date.parse(s.t!)).not.toBeNaN();
    sende({ typ: "stand", werte: { A: 0.1, D: 4, m: 3 } });
    expect(appletStand()!.preset).toBeNull();
  });

  it("takes only names of meta.json and only messages of its own frame", () => {
    const { sende } = rahmen();
    sende({ typ: "stand", werte: { m: 2, fremd: 1, constructor: 5 } });
    sende({ typ: "wert", name: "toString", wert: 1 });
    sende({ typ: "stand", werte: { m: 9 } }, {});
    sende({ typ: "stand", werte: { m: "9" } });
    expect(appletStand()?.werte).toEqual({ m: 2 });
    expect(appletStand()?.messwerte).toEqual({});
  });

  it("leaves out measured values the learner cannot see", () => {
    let zu = true;
    const { sende } = rahmen(() => zu);
    sende({ typ: "wert", name: "T", wert: 6.28 });
    expect(appletStand()!.messwerte).toEqual({});
    zu = false;
    expect(appletStand()!.messwerte).toEqual({ T: 6.28 });
  });

  it("takes the newest frame on screen, not one under a hidden view or gone", () => {
    const unten = rahmen();
    unten.sende({ typ: "stand", werte: { m: 1 } });
    const oben = rahmen();
    oben.sende({ typ: "stand", werte: { m: 2 } });
    expect(appletStand()!.werte).toEqual({ m: 2 });
    const verdeckt = document.createElement("div");
    verdeckt.hidden = true;
    document.body.appendChild(verdeckt);
    verdeckt.appendChild(oben.el);
    expect(appletStand()!.werte).toEqual({ m: 1 });
    unten.el.remove();
    expect(appletStand()).toBeNull();
    aufraeumen.push(() => verdeckt.remove());
  });

  it("a preset matches only when all its values are set", () => {
    expect(passendesPreset(testFeder.meta, { A: 0.1, D: 4, m: 1 })).toBe("grundzustand");
    expect(passendesPreset(testFeder.meta, { A: 0.1, D: 4 })).toBeNull();
  });
});

describe("a tafel in the frame (BUEHNE-6)", () => {
  it("has a picture but no live values of an applet", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const ab = anmelden(el, testFeder.meta, new Bruecke(iframe), () => false, true);
    expect(sichtbaresApplet()?.tafel).toBe(true);
    expect(appletStand()).toBeNull();
    ab();
    el.remove();
  });

  it("reports the slider values of an explanation tile under their own names (AP1)", () => {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const bruecke = new Bruecke(iframe);
    const ab = anmelden(el, testFeder.meta, bruecke, () => false, true);
    bruecke.annehmen(iframe, { protokoll: 1, typ: "stand", werte: { lambda: 2, "radius-1": 0.5 } });
    expect(appletStand()).toMatchObject({ werte: { lambda: 2, "radius-1": 0.5 }, messwerte: {} });
    bruecke.annehmen(iframe, { protokoll: 1, typ: "stand", werte: { lambda: 3, "radius-1": 0.5, constructor: 9, prototype: 8 } });
    expect(appletStand()?.werte).toEqual({ lambda: 3, "radius-1": 0.5 });
    ab();
    el.remove();
  });
});

describe("live experimentation deltas and verdeckt protection", () => {
  afterEach(() => {
    for (const f of aufraeumen.splice(0)) f();
  });

  it("tracks compact recent deltas and coalesces consecutive slider moves", () => {
    const { sende } = rahmen();
    sende({ typ: "stand", werte: { A: 0.1, D: 4, m: 1 } });
    // First stand sets baseline; no delta yet.
    expect(appletStand()?.deltas).toBeUndefined();
    sende({ typ: "stand", werte: { A: 0.1, D: 4, m: 2 } });
    sende({ typ: "stand", werte: { A: 0.1, D: 4, m: 4 } });
    sende({ typ: "stand", werte: { A: 0.1, D: 8, m: 4 } });
    expect(appletStand()?.deltas).toEqual([
      { name: "m", von: 1, nach: 4, messung: false },
      { name: "D", von: 4, nach: 8, messung: false },
    ]);
  });

  it("hides measured-value deltas while verdeckt is true and shows them once uncovered", () => {
    let zu = true;
    const { sende } = rahmen(() => zu);
    sende({ typ: "stand", werte: { m: 1 } });
    sende({ typ: "wert", name: "T", wert: 3.14 });
    sende({ typ: "stand", werte: { m: 4 } });
    sende({ typ: "wert", name: "T", wert: 6.28 });

    // While hidden, only slider deltas are exposed; measured deltas stay out.
    expect(appletStand()?.deltas).toEqual([{ name: "m", von: 1, nach: 4, messung: false }]);

    zu = false;
    expect(appletStand()?.deltas).toEqual([
      { name: "m", von: 1, nach: 4, messung: false },
      { name: "T", von: 3.14, nach: 6.28, messung: true },
    ]);
  });

  it("keeps slider deltas when many measured deltas arrive while verdeckt is true", () => {
    const { sende } = rahmen(() => true);
    sende({ typ: "stand", werte: { m: 1 } });
    sende({ typ: "stand", werte: { m: 4 } });
    sende({ typ: "wert", name: "T", wert: 1 });
    sende({ typ: "wert", name: "f", wert: 1 });
    for (let i = 2; i <= 7; i++) {
      sende({ typ: "wert", name: i % 2 === 0 ? "T" : "f", wert: i });
    }
    expect(appletStand()?.deltas).toEqual([{ name: "m", von: 1, nach: 4, messung: false }]);
  });
});
