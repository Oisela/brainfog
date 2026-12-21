import { describe, expect, it } from "vitest";
import { MAX_BILD_ZEICHEN, parseAppletNachricht, parseMeta } from "./protokoll";
import { testFeder } from "./test-applet";

const bereit = {
  protokoll: 1,
  typ: "bereit",
  key: "test-feder",
  version: 1,
  parameter: ["m"],
  presets: ["a"],
  messgroessen: ["T"],
};

describe("parseAppletNachricht", () => {
  it("accepts well-formed messages", () => {
    expect(parseAppletNachricht(bereit)).toEqual({
      typ: "bereit",
      key: "test-feder",
      version: 1,
      parameter: ["m"],
      presets: ["a"],
      messgroessen: ["T"],
    });
    expect(parseAppletNachricht({ protokoll: 1, typ: "wert", name: "T", wert: 2.5 })).toEqual({
      typ: "wert",
      name: "T",
      wert: 2.5,
    });
    expect(parseAppletNachricht({ protokoll: 1, typ: "wert", name: "T", wert: 2.5, nr: 3 })).toEqual({
      typ: "wert",
      name: "T",
      wert: 2.5,
      nr: 3,
    });
    expect(
      parseAppletNachricht({ protokoll: 1, typ: "ereignis", name: "regler", daten: { name: "m", wert: 2 } }),
    ).toEqual({ typ: "ereignis", name: "regler", daten: { name: "m", wert: 2 } });
    expect(parseAppletNachricht({ protokoll: 1, typ: "ereignis", name: "x" })).toEqual({
      typ: "ereignis",
      name: "x",
    });
  });

  it("ignores other protocol versions, unknown types and non-objects", () => {
    expect(parseAppletNachricht({ ...bereit, protokoll: 2 })).toBeNull();
    expect(parseAppletNachricht({ ...bereit, protokoll: undefined })).toBeNull();
    expect(parseAppletNachricht({ protokoll: 1, typ: "init" })).toBeNull();
    expect(parseAppletNachricht({ protokoll: 1, typ: "spaeter" })).toBeNull();
    for (const x of [null, undefined, 1, "bereit", [], [bereit]]) {
      expect(parseAppletNachricht(x)).toBeNull();
    }
  });

  it("rejects wrong field types", () => {
    expect(parseAppletNachricht({ ...bereit, version: "1" })).toBeNull();
    expect(parseAppletNachricht({ ...bereit, version: 1.5 })).toBeNull();
    expect(parseAppletNachricht({ ...bereit, presets: "a" })).toBeNull();
    expect(parseAppletNachricht({ ...bereit, parameter: [1] })).toBeNull();
    expect(parseAppletNachricht({ protokoll: 1, typ: "wert", name: "T", wert: "2" })).toBeNull();
    expect(parseAppletNachricht({ protokoll: 1, typ: "wert", name: 5, wert: 2 })).toBeNull();
    expect(parseAppletNachricht({ protokoll: 1, typ: "wert", name: "T", wert: 2, nr: "1" })).toBeNull();
    expect(parseAppletNachricht({ protokoll: 1, typ: "ereignis" })).toBeNull();
  });

  it("does not accept NaN or Infinity as a measurement", () => {
    expect(parseAppletNachricht({ protokoll: 1, typ: "wert", name: "T", wert: NaN })).toBeNull();
    expect(parseAppletNachricht({ protokoll: 1, typ: "wert", name: "T", wert: Infinity })).toBeNull();
  });

  it("drops unknown extra fields", () => {
    const n = parseAppletNachricht({ protokoll: 1, typ: "wert", name: "T", wert: 1, extra: 1 });
    expect(n).toEqual({ typ: "wert", name: "T", wert: 1 });
  });
});

describe("parseMeta", () => {
  it("accepts the test applet meta and rejects broken ones", () => {
    expect(testFeder.meta.key).toBe("test-feder");
    expect(() => parseMeta({})).toThrow();
    expect(() => parseMeta({ ...testFeder.meta, protokoll: 2 })).toThrow();
  });

  it("test applet presets stay within the parameter ranges", () => {
    const { parameter, presets } = testFeder.meta;
    for (const preset of Object.values(presets)) {
      for (const [n, wert] of Object.entries(preset.parameter)) {
        expect(wert).toBeGreaterThanOrEqual(parameter[n].min);
        expect(wert).toBeLessThanOrEqual(parameter[n].max);
      }
    }
  });
});

describe("stand (BUEHNE-8)", () => {
  const stand = (werte: unknown) => parseAppletNachricht({ protokoll: 1, typ: "stand", werte, extra: "weg" });

  it("takes finite numbers under names of meta.json and drops extra fields", () => {
    expect(stand({ m: 2, D: 4.5 })).toEqual({ typ: "stand", werte: { m: 2, D: 4.5 } });
    expect(stand({})).toEqual({ typ: "stand", werte: {} });
  });

  it("rejects anything an applet should not send", () => {
    expect(stand(null)).toBeNull();
    expect(stand([1, 2])).toBeNull();
    expect(stand({ m: "2" })).toBeNull();
    expect(stand({ m: NaN })).toBeNull();
    expect(stand({ m: Infinity })).toBeNull();
    expect(stand(JSON.parse('{"__proto__": 1}'))).toBeNull();
    expect(stand({ "1m": 1 })).toBeNull();
    expect(stand({ ["x".repeat(65)]: 1 })).toBeNull();
    expect(stand(Object.fromEntries(Array.from({ length: 65 }, (_, i) => [`p${i}`, i])))).toBeNull();
  });
});

describe("bild (BUEHNE-8)", () => {
  const bild = (felder: Record<string, unknown>) => parseAppletNachricht({ protokoll: 1, typ: "bild", ...felder });

  it("takes a PNG data URL with the nr of the request", () => {
    expect(bild({ nr: 3, png: "data:image/png;base64,iVBOR" })).toEqual({ typ: "bild", nr: 3, png: "data:image/png;base64,iVBOR" });
  });

  it("rejects other pictures, a missing nr and what is too big", () => {
    expect(bild({ nr: 3, png: "data:image/svg+xml,<svg/>" })).toBeNull();
    expect(bild({ nr: 3, png: "javascript:alert(1)" })).toBeNull();
    expect(bild({ png: "data:image/png;base64,iVBOR" })).toBeNull();
    expect(bild({ nr: 1.5, png: "data:image/png;base64,iVBOR" })).toBeNull();
    expect(bild({ nr: 3, png: "data:image/png;base64," + "A".repeat(MAX_BILD_ZEICHEN) })).toBeNull();
  });
});

describe("Erklärkachel (0.8.9, H2)", () => {
  const p = (d: object) => parseAppletNachricht({ protokoll: 1, ...d });

  it("takes puls, the answers to a command and the probe", () => {
    expect(p({ typ: "puls" })).toEqual({ typ: "puls" });
    expect(p({ typ: "getan", nr: 3 })).toEqual({ typ: "getan", nr: 3 });
    expect(p({ typ: "befehl_fehler", nr: 4, grund: "Teil „x“ gibt es nicht; es gibt: a" })).toEqual({
      typ: "befehl_fehler",
      nr: 4,
      grund: "Teil „x“ gibt es nicht; es gibt: a",
    });
    expect(p({ typ: "probe", nr: 5, schritt: 2, befunde: ["Schritt 2: „a“ überdeckt „b“"] })).toEqual({
      typ: "probe",
      nr: 5,
      schritt: 2,
      befunde: ["Schritt 2: „a“ überdeckt „b“"],
    });
    expect(p({ typ: "probe_ende", nr: 5, schritte: 3, teile: ["deckel"], regler: ["lambda"] })).toEqual({
      typ: "probe_ende",
      nr: 5,
      schritte: 3,
      teile: ["deckel"],
      regler: ["lambda"],
    });
  });

  it("drops malformed or oversized ones", () => {
    expect(p({ typ: "getan" })).toBeNull();
    expect(p({ typ: "befehl_fehler", nr: 1 })).toBeNull();
    expect(p({ typ: "befehl_fehler", nr: 1, grund: "x".repeat(2001) })).toBeNull();
    expect(p({ typ: "probe", nr: 1, schritt: -1, befunde: [] })).toBeNull();
    expect(p({ typ: "probe", nr: 1, schritt: 1, befunde: [1] })).toBeNull();
    expect(p({ typ: "probe", nr: 1, schritt: 1, befunde: Array(201).fill("x") })).toBeNull();
    expect(p({ typ: "probe_ende", nr: 1, schritte: 1, teile: ["__proto__"], regler: [] })).toBeNull();
    expect(p({ typ: "probe_ende", nr: 1, schritte: 1.5, teile: [], regler: [] })).toBeNull();
    expect(p({ typ: "wert", name: "x".repeat(2001), wert: 1 })).toBeNull();
    expect(p({ typ: "ereignis", name: "x".repeat(2001) })).toBeNull();
    expect(p({ typ: "ereignis", name: "gross", daten: { blob: "a".repeat(70_000) } })).toBeNull();
  });

  it("validates taste, hoehe, probe.teile, probe_ende.bereiche and non-serializable ereignis", () => {
    expect(p({ typ: "taste", taste: "Escape", extra: 1 })).toEqual({ typ: "taste", taste: "Escape" });
    expect(p({ typ: "taste", taste: "Alt+T" })).toEqual({ typ: "taste", taste: "Alt+T" });
    expect(p({ typ: "taste", taste: "Enter" })).toBeNull();
    expect(p({ typ: "taste", taste: 27 })).toBeNull();

    expect(p({ typ: "hoehe", hoehe: 420 })).toEqual({ typ: "hoehe", hoehe: 420 });
    expect(p({ typ: "hoehe", hoehe: 10_000 })).toEqual({ typ: "hoehe", hoehe: 10_000 });
    for (const bad of [0, -1, 10_001, NaN, Infinity, "420"]) {
      expect(p({ typ: "hoehe", hoehe: bad })).toBeNull();
    }

    expect(p({ typ: "probe", nr: 1, schritt: 0, befunde: [], teile: ["teil-1"] })).toEqual({
      typ: "probe",
      nr: 1,
      schritt: 0,
      befunde: [],
      teile: ["teil-1"],
    });
    expect(p({ typ: "probe", nr: 1, schritt: 0, befunde: [], teile: ["BAD_NAME"] })).toBeNull();
    expect(p({ typ: "probe", nr: 1, schritt: 0, befunde: [], teile: Array(201).fill("a") })).toBeNull();

    expect(
      p({
        typ: "probe_ende",
        nr: 2,
        schritte: 1,
        teile: [],
        regler: ["r1"],
        bereiche: [{ name: "r1", von: 0, bis: 10, extra: "drop" }],
      }),
    ).toEqual({
      typ: "probe_ende",
      nr: 2,
      schritte: 1,
      teile: [],
      regler: ["r1"],
      bereiche: [{ name: "r1", von: 0, bis: 10 }],
    });
    expect(p({ typ: "probe_ende", nr: 2, schritte: 1, teile: [], regler: [], bereiche: [{ name: "r1", von: 5, bis: 5 }] })).toBeNull();
    expect(p({ typ: "probe_ende", nr: 2, schritte: 1, teile: [], regler: [], bereiche: [{ name: "r1", von: 0, bis: Infinity }] })).toBeNull();
    expect(p({ typ: "probe_ende", nr: 2, schritte: 1, teile: [], regler: [], bereiche: [{ name: "__proto__", von: 0, bis: 1 }] })).toBeNull();

    const zyklisch: Record<string, unknown> = {};
    zyklisch.self = zyklisch;
    expect(p({ typ: "ereignis", name: "kreis", daten: zyklisch })).toBeNull();
    expect(p({ typ: "ereignis", name: "fn", daten: () => {} })).toBeNull();
    expect(parseAppletNachricht({ ...bereit, key: "k".repeat(2001) })).toBeNull();
    expect(parseAppletNachricht({ ...bereit, parameter: Array(201).fill("p") })).toBeNull();
  });
});

