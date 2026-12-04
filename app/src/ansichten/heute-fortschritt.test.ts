import { describe, expect, it } from "vitest";
import type { Stufe } from "../api";
import type { LektionKurz } from "../lernen/typen";
import type { ThemaKern } from "./faecher-darstellung";
import { fortschrittText, kapitelText, pruefungsFortschritt, stattdessenAnders } from "./heute-fortschritt";

function thema(id: string, kapitel: number | null, stufe: Stufe | null = null): ThemaKern {
  return { id, titel: `Thema ${id}`, kapitel, kapitel_titel: kapitel === null ? null : `Kapitel-Titel ${kapitel}`, nr: id, stufe };
}

function lektion(id: string, thema: string | null, teil: Partial<LektionKurz> = {}): LektionKurz {
  return {
    id,
    titel: `Lektion ${id}`,
    fach: "F",
    thema,
    applet: null,
    dauer_min: 10,
    stufe: "C",
    rolle: null,
    begonnen: false,
    abgeschlossen: false,
    zuletzt: null,
    ...teil,
  };
}
const fertig = { begonnen: true, zuletzt: "2026-10-29T10:00:00+01:00" };

describe("pruefungsFortschritt", () => {
  const themen = [thema("1", 1), thema("2", 1), thema("3", 2), thema("4", 3), thema("5", null)];

  it("counts learning paths per chapter, leaves out tasks and chapters without a path", () => {
    const lektionen = [
      lektion("L1", "1"),
      lektion("L2", "2", fertig),
      lektion("U2", "2", { rolle: "uebung", ...fertig }),
      lektion("L3a", "3"),
      lektion("L3b", "3", fertig),
      lektion("L5", "5"),
      lektion("L-FREMD", "T-ANDERES", fertig),
    ];
    const p = pruefungsFortschritt(themen, lektionen);
    expect(p.kapitel.map((k) => [k.schluessel, k.pfade, k.bearbeitet])).toEqual([
      ["1", 2, 1],
      ["2", 2, 1],
      ["ohne", 1, 0],
    ]);
    expect([p.pfade, p.bearbeitet]).toEqual([5, 2]);
  });

  it("counts only what the core reports as worked on, never a whole topic because of its stage", () => {
    // A topic with a stage (e.g. from a flashcard) but none of its two paths opened.
    const p = pruefungsFortschritt([thema("1", 1, "H")], [lektion("L1a", "1"), lektion("L1b", "1")]);
    expect([p.pfade, p.bearbeitet]).toEqual([2, 0]);
    const q = pruefungsFortschritt([thema("1", 1, "H")], [lektion("L1a", "1", fertig), lektion("L1b", "1")]);
    expect([q.pfade, q.bearbeitet]).toEqual([2, 1]);
  });

  it("has no paths without lessons", () => {
    expect(pruefungsFortschritt(themen, [])).toEqual({ kapitel: [], pfade: 0, bearbeitet: 0 });
  });
});

describe("fortschrittText", () => {
  it("names worked paths of all paths, and before the first one only the total", () => {
    expect(fortschrittText({ pfade: 27, bearbeitet: 7 })).toBe("7 von 27 Lernpfaden bearbeitet");
    expect(fortschrittText({ pfade: 1, bearbeitet: 1 })).toBe("1 von 1 Lernpfad bearbeitet");
    expect(fortschrittText({ pfade: 27, bearbeitet: 0 })).toBe("27 Lernpfade");
    expect(fortschrittText({ pfade: 1, bearbeitet: 0 })).toBe("1 Lernpfad");
    expect(fortschrittText({ pfade: 0, bearbeitet: 0 })).toBe("Noch keine Lernpfade.");
  });

  it("never says how many are left", () => {
    for (const b of [0, 3, 27]) expect(fortschrittText({ pfade: 27, bearbeitet: b })).not.toMatch(/offen|fehl|übrig|noch \d/);
  });

  it("describes a chapter segment", () => {
    expect(kapitelText({ schluessel: "2", nr: 2, titel: "Gitter", pfade: 5, bearbeitet: 3 })).toBe(
      "Kapitel 2, Gitter: 3 von 5 Lernpfaden bearbeitet",
    );
    expect(kapitelText({ schluessel: "3", nr: 3, titel: "Kapitel 3", pfade: 2, bearbeitet: 0 })).toBe("Kapitel 3: 2 Lernpfade");
  });
});

describe("stattdessenAnders", () => {
  const ziel = { id: "T-11", titel: "Kristallgitter" };
  const lektionen = [lektion("L-11", "T-11"), lektion("L-12", "T-12")];

  it("hides the alternative when the main button continues a lesson of that very topic", () => {
    expect(stattdessenAnders(ziel, { lektion: "L-11", titel: "Lektion L-11" }, lektionen)).toBe(false);
    expect(stattdessenAnders(ziel, { lektion: "L-12", titel: "Lektion L-12" }, lektionen)).toBe(true);
  });

  it("without the lesson list compares titles", () => {
    expect(stattdessenAnders(ziel, { lektion: "L-X", titel: "Kristallgitter" }, null)).toBe(false);
    expect(stattdessenAnders(ziel, { lektion: "L-X", titel: "Federpendel" }, null)).toBe(true);
  });

  it("offers the alternative when nothing continues", () => {
    expect(stattdessenAnders(ziel, null, lektionen)).toBe(true);
  });
});
