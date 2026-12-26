import { describe, expect, it } from "vitest";
import {
  behalteNurRichtigeLuecken,
  extrahiereLuecken,
  findeLueckeFuerBaustein,
  loeseLuecke,
  mischeBausteine,
  naechsteFreieLuecke,
  setzeEin,
  stabilerAufgabenSchluessel,
  werteLueckentextAus,
  type LueckenBelegung,
  type LueckentextBaustein,
  type LueckentextSegment,
} from "./lueckentext";

const SEGMENTE: LueckentextSegment[] = [
  { typ: "text", text: "Nach Newton gilt " },
  { typ: "luecke", id: "l1", richtigId: "b-f", hinweis: "Kraft" },
  { typ: "text", text: " = " },
  { typ: "luecke", id: "l2", richtigId: "b-m" },
  { typ: "text", text: " · " },
  { typ: "luecke", id: "l3", richtigId: "b-a" },
  { typ: "text", text: "." },
];

const BAUSTEINE: LueckentextBaustein[] = [
  { id: "b-f", inhalt: "F" },
  { id: "b-m", inhalt: "m" },
  { id: "b-a", inhalt: "a" },
  { id: "b-v", inhalt: "v" },
];

describe("extrahiereLuecken und stabilerAufgabenSchluessel", () => {
  it("extracts only gap segments in reading order", () => {
    expect(extrahiereLuecken([])).toEqual([]);
    expect(extrahiereLuecken([{ typ: "text", text: "Nur Text" }])).toEqual([]);
    expect(extrahiereLuecken(SEGMENTE)).toEqual([
      { typ: "luecke", id: "l1", richtigId: "b-f", hinweis: "Kraft" },
      { typ: "luecke", id: "l2", richtigId: "b-m" },
      { typ: "luecke", id: "l3", richtigId: "b-a" },
    ]);
  });

  it("builds a stable structural key that reacts to ID and order changes", () => {
    expect(stabilerAufgabenSchluessel([], [])).toBe("::");
    expect(stabilerAufgabenSchluessel(SEGMENTE, BAUSTEINE)).toBe("l1=b-f,l2=b-m,l3=b-a::b-f,b-m,b-a,b-v");

    const andererTextUndHinweis: LueckentextSegment[] = [
      { typ: "text", text: "Anderer Text " },
      { typ: "luecke", id: "l1", richtigId: "b-f", hinweis: "anderer Hinweis" },
      { typ: "luecke", id: "l2", richtigId: "b-m" },
      { typ: "luecke", id: "l3", richtigId: "b-a" },
    ];
    const andererInhalt = BAUSTEINE.map((b) => ({ ...b, inhalt: b.inhalt.toUpperCase() }));
    expect(stabilerAufgabenSchluessel(andererTextUndHinweis, andererInhalt)).toBe(
      stabilerAufgabenSchluessel(SEGMENTE, BAUSTEINE),
    );

    const andereLueckenId = SEGMENTE.map((s) =>
      s.typ === "luecke" && s.id === "l2" ? { ...s, id: "l2-neu" } : s,
    );
    const andereRichtigId = SEGMENTE.map((s) =>
      s.typ === "luecke" && s.id === "l2" ? { ...s, richtigId: "b-v" } : s,
    );
    const getauschteLuecken = [SEGMENTE[3], SEGMENTE[1], SEGMENTE[5]];
    const getauschteBausteine = [BAUSTEINE[1], BAUSTEINE[0], BAUSTEINE[2], BAUSTEINE[3]];

    const basis = stabilerAufgabenSchluessel(SEGMENTE, BAUSTEINE);
    expect(stabilerAufgabenSchluessel(andereLueckenId, BAUSTEINE)).not.toBe(basis);
    expect(stabilerAufgabenSchluessel(andereRichtigId, BAUSTEINE)).not.toBe(basis);
    expect(stabilerAufgabenSchluessel(getauschteLuecken, BAUSTEINE)).not.toBe(basis);
    expect(stabilerAufgabenSchluessel(SEGMENTE, getauschteBausteine)).not.toBe(basis);
    expect(stabilerAufgabenSchluessel(SEGMENTE, BAUSTEINE.slice(0, 3))).not.toBe(basis);
  });
});

describe("mischeBausteine", () => {
  it("handles 0 and 1 block without returning the input reference", () => {
    const leer: LueckentextBaustein[] = [];
    const leerErgebnis = mischeBausteine(leer, { seed: 7 });
    expect(leerErgebnis).toEqual([]);
    expect(leerErgebnis).not.toBe(leer);

    const eins: LueckentextBaustein[] = [{ id: "b1", inhalt: "x" }];
    const einsErgebnis = mischeBausteine(eins, { seed: 7 });
    expect(einsErgebnis).toEqual(eins);
    expect(einsErgebnis).not.toBe(eins);
  });

  it("shuffles deterministically without mutating input and never returns identity for >= 2 blocks", () => {
    const kopie = [...BAUSTEINE];
    const standardA = mischeBausteine(BAUSTEINE).map((b) => b.id);
    const standardB = mischeBausteine(BAUSTEINE).map((b) => b.id);
    expect(standardA).toEqual(standardB);
    expect(BAUSTEINE).toEqual(kopie);

    // Falsy seeds (0 and "") are valid explicit seeds (nullish coalescing, not ||).
    expect(mischeBausteine(BAUSTEINE, { seed: 0 })).toEqual(mischeBausteine(BAUSTEINE, { seed: 0 }));
    expect(mischeBausteine(BAUSTEINE, { seed: "" })).toEqual(mischeBausteine(BAUSTEINE, { seed: "" }));

    for (const anzahl of [2, 3, 4]) {
      const quelle = BAUSTEINE.slice(0, anzahl);
      const urspruenglich = quelle.map((b) => b.id);
      for (let seed = 0; seed < 50; seed++) {
        const ergebnis = mischeBausteine(quelle, { seed }).map((b) => b.id);
        expect(ergebnis).not.toEqual(urspruenglich);
        expect([...ergebnis].sort()).toEqual([...urspruenglich].sort());
      }
    }
  });

  it("applies explicit bausteinReihenfolge with duplicates, unknown IDs, and missing remainder", () => {
    const geordnet = mischeBausteine(BAUSTEINE, {
      seed: 123,
      bausteinReihenfolge: ["b-v", "unbekannt", "b-v", "b-m", "auch-unbekannt"],
    });
    expect(geordnet.map((b) => b.id)).toEqual(["b-v", "b-m", "b-f", "b-a"]);

    const nurUnbekannt = mischeBausteine(BAUSTEINE, {
      bausteinReihenfolge: ["x", "y"],
    });
    expect(nurUnbekannt.map((b) => b.id)).toEqual(BAUSTEINE.map((b) => b.id));

    // Empty explicit order falls back to seeded shuffling.
    const fallback = mischeBausteine(BAUSTEINE, { seed: 5, bausteinReihenfolge: [] });
    expect(fallback).toEqual(mischeBausteine(BAUSTEINE, { seed: 5 }));
  });
});

describe("naechsteFreieLuecke, setzeEin, loeseLuecke, findeLueckeFuerBaustein", () => {
  const luecken = extrahiereLuecken(SEGMENTE);

  it("finds the next unfilled gap in reading order or null when none remain", () => {
    expect(naechsteFreieLuecke([], {})).toBeNull();
    expect(naechsteFreieLuecke(luecken, {})).toBe("l1");
    expect(naechsteFreieLuecke(luecken, { l1: "b-f" })).toBe("l2");
    expect(naechsteFreieLuecke(luecken, { l1: "b-f", l2: "" })).toBe("l2");
    expect(naechsteFreieLuecke(luecken, { l1: "b-f", l3: "b-a" })).toBe("l2");
    expect(naechsteFreieLuecke(luecken, { l1: "b-f", l2: "b-m", l3: "b-a" })).toBeNull();
  });

  it("enforces strict 1:1 placement when setting, replacing, and moving blocks", () => {
    const start: LueckenBelegung = {};
    const s1 = setzeEin(start, "l1", "b-f");
    expect(start).toEqual({});
    expect(s1).toEqual({ l1: "b-f" });

    // Replacing a gap's block frees the old block.
    const s2 = setzeEin(s1, "l1", "b-m");
    expect(s2).toEqual({ l1: "b-m" });
    expect(findeLueckeFuerBaustein(s2, "b-f")).toBeNull();

    // Moving a block from one gap to another releases both old associations.
    const s3 = setzeEin(setzeEin(s2, "l2", "b-a"), "l1", "b-a");
    expect(s3).toEqual({ l1: "b-a" });
    expect(findeLueckeFuerBaustein(s3, "b-a")).toBe("l1");
    expect(findeLueckeFuerBaustein(s3, "b-m")).toBeNull();
    expect(s2).toEqual({ l1: "b-m" });
  });

  it("releases a gap cleanly and preserves the reference when not filled", () => {
    const stand: LueckenBelegung = { l1: "b-f", l2: "b-m" };
    expect(loeseLuecke(stand, "l3")).toBe(stand);
    expect(loeseLuecke({}, "l1")).toEqual({});

    const geloest = loeseLuecke(stand, "l1");
    expect(geloest).toEqual({ l2: "b-m" });
    expect(geloest).not.toBe(stand);
    expect(stand).toEqual({ l1: "b-f", l2: "b-m" });
  });

  it("finds the gap holding a block or returns null", () => {
    const stand: LueckenBelegung = { l1: "b-f", l3: "b-a" };
    expect(findeLueckeFuerBaustein(stand, "b-f")).toBe("l1");
    expect(findeLueckeFuerBaustein(stand, "b-a")).toBe("l3");
    expect(findeLueckeFuerBaustein(stand, "b-v")).toBeNull();
  });
});

describe("werteLueckentextAus und behalteNurRichtigeLuecken", () => {
  const luecken = extrahiereLuecken(SEGMENTE);

  it("returns alleRichtig: false for an empty gap list", () => {
    expect(werteLueckentextAus([], BAUSTEINE, {}, 2)).toEqual({
      gesamt: 0,
      richtig: 0,
      falsch: 0,
      offen: 0,
      alleRichtig: false,
      versuch: 2,
      richtigProLuecke: {},
      luecken: [],
    });
    expect(behalteNurRichtigeLuecken([], BAUSTEINE, { l1: "b-f" })).toEqual({});
  });

  it("evaluates all-correct, mixed, and open states accurately", () => {
    const alleRichtig = werteLueckentextAus(luecken, BAUSTEINE, { l1: "b-f", l2: "b-m", l3: "b-a" }, 1);
    expect(alleRichtig).toEqual({
      gesamt: 3,
      richtig: 3,
      falsch: 0,
      offen: 0,
      alleRichtig: true,
      versuch: 1,
      richtigProLuecke: { l1: true, l2: true, l3: true },
      luecken: [
        { lueckeId: "l1", gewaehltBausteinId: "b-f", richtig: true },
        { lueckeId: "l2", gewaehltBausteinId: "b-m", richtig: true },
        { lueckeId: "l3", gewaehltBausteinId: "b-a", richtig: true },
      ],
    });

    const gemischtStand: LueckenBelegung = { l1: "b-f", l2: "b-v" };
    const gemischt = werteLueckentextAus(luecken, BAUSTEINE, gemischtStand, 3);
    expect(gemischt).toEqual({
      gesamt: 3,
      richtig: 1,
      falsch: 1,
      offen: 1,
      alleRichtig: false,
      versuch: 3,
      richtigProLuecke: { l1: true, l2: false, l3: false },
      luecken: [
        { lueckeId: "l1", gewaehltBausteinId: "b-f", richtig: true },
        { lueckeId: "l2", gewaehltBausteinId: "b-v", richtig: false },
        { lueckeId: "l3", gewaehltBausteinId: null, richtig: false },
      ],
    });
    expect(behalteNurRichtigeLuecken(luecken, BAUSTEINE, gemischtStand)).toEqual({ l1: "b-f" });

    const offen = werteLueckentextAus(luecken, BAUSTEINE, {}, 1);
    expect(offen.richtig).toBe(0);
    expect(offen.falsch).toBe(0);
    expect(offen.offen).toBe(3);
    expect(offen.alleRichtig).toBe(false);
    expect(behalteNurRichtigeLuecken(luecken, BAUSTEINE, {})).toEqual({});
  });

  it("treats empty-string entries consistently as open", () => {
    const ergebnis = werteLueckentextAus(luecken, BAUSTEINE, { l1: "b-f", l2: "" }, 1);
    expect(ergebnis.richtig).toBe(1);
    expect(ergebnis.falsch).toBe(0);
    expect(ergebnis.offen).toBe(2);
    expect(ergebnis.luecken[1]).toEqual({ lueckeId: "l2", gewaehltBausteinId: null, richtig: false });
  });

  it("treats duplicate blocks with identical content as interchangeable", () => {
    const dupLuecken = extrahiereLuecken([
      { typ: "luecke", id: "op1", richtigId: "plus-1" },
      { typ: "luecke", id: "op2", richtigId: "plus-2" },
    ]);
    const dupBausteine: LueckentextBaustein[] = [
      { id: "plus-1", inhalt: "+" },
      { id: "plus-2", inhalt: "+" },
      { id: "minus", inhalt: "-" },
    ];
    const getauscht: LueckenBelegung = { op1: "plus-2", op2: "plus-1" };

    const ergebnis = werteLueckentextAus(dupLuecken, dupBausteine, getauscht, 1);
    expect(ergebnis.alleRichtig).toBe(true);
    expect(ergebnis.richtig).toBe(2);
    expect(behalteNurRichtigeLuecken(dupLuecken, dupBausteine, getauscht)).toEqual(getauscht);

    const mitFalsch: LueckenBelegung = { op1: "plus-2", op2: "minus" };
    expect(werteLueckentextAus(dupLuecken, dupBausteine, mitFalsch, 2).richtig).toBe(1);
    expect(behalteNurRichtigeLuecken(dupLuecken, dupBausteine, mitFalsch)).toEqual({ op1: "plus-2" });
  });

  it("does not match two different unknown block IDs against each other", () => {
    const ergebnis = werteLueckentextAus(
      [{ typ: "luecke", id: "l1", richtigId: "unbekannt-a" }],
      [],
      { l1: "unbekannt-b" },
      1,
    );
    expect(ergebnis.richtig).toBe(0);
    expect(ergebnis.falsch).toBe(1);
    expect(ergebnis.alleRichtig).toBe(false);

    const exakt = werteLueckentextAus(
      [{ typ: "luecke", id: "l1", richtigId: "unbekannt-a" }],
      [],
      { l1: "unbekannt-a" },
      1,
    );
    expect(exakt.alleRichtig).toBe(true);
  });

  it("drops orphan gap keys in behalteNurRichtigeLuecken without mutating input", () => {
    const stand: LueckenBelegung = { l1: "b-f", l2: "b-v", geist: "b-m" };
    expect(behalteNurRichtigeLuecken(luecken, BAUSTEINE, stand)).toEqual({ l1: "b-f" });
    expect(stand).toEqual({ l1: "b-f", l2: "b-v", geist: "b-m" });
  });
});
