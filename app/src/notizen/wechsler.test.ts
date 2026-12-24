import { describe, expect, it } from "vitest";
import type { NotizZeile } from "../api";
import { abstand, rang, treffer } from "./wechsler";

function notiz(id: string, titel: string, geaendert: string | null = null): NotizZeile {
  return { id, titel, pfad: `notizen/${id}.md`, fach: null, themen: [], knoten: [], text: "", geaendert, gedanke: false, erstellt: null };
}

describe("rang", () => {
  it("puts the start of the title first, then the start of a word, then anywhere", () => {
    expect(rang("Bloch-Theorem", "bloch")).toBe(0);
    expect(rang("Satz von Bloch", "Bloch")).toBe(1);
    expect(rang("Zeitabloch", "bloch")).toBe(2);
    expect(rang("Theorem von Bloch", "bloch theorem")).toBe(3);
  });

  it("finds a title despite a slip, umlauts and case aside", () => {
    expect(rang("Wärmeleitung", "warmeleitung")).toBe(0);
    for (const slip of ["Blcoh", "Bloh", "Bolch", "Phononnen", "Fesktörper"]) {
      expect(rang("Bloch Phononen Festkörper", slip), slip).not.toBeNull();
    }
    expect(rang("Bloch-Theorem", "Tehorem")).toBeGreaterThan(3);
  });

  it("ranks an umlaut written out as two letters like the umlaut", () => {
    expect(rang("Übung 3", "uebung")).toBe(0);
    expect(rang("Blatt Übung", "ueb")).toBe(1);
    expect(rang("Vorübung", "uebung")).toBe(2);
    expect(rang("Übung zur Größe", "groesse uebung")).toBe(3);
    expect(rang("Aktuell", "ell")).toBe(2);
  });

  it("does not match what only shares a few letters", () => {
    expect(rang("Bloch-Theorem", "Kalorimetrie")).toBeNull();
    expect(rang("Bloch", "xy")).toBeNull();
    // Every word of the query must be found.
    expect(rang("Bloch-Theorem", "bloch kalorimetrie")).toBeNull();
  });
});

describe("abstand", () => {
  it("counts a swap of neighbours as one edit", () => {
    expect(abstand("bloch", "bloch")).toBe(0);
    expect(abstand("bolch", "bloch")).toBe(1);
    expect(abstand("blch", "bloch")).toBe(1);
    expect(abstand("kitten", "sitting")).toBe(3);
  });
});

describe("treffer", () => {
  const NOTIZEN = [
    notiz("a", "Bloch-Theorem", "2026-11-01"),
    notiz("b", "Satz von Bloch", "2026-11-03"),
    notiz("c", "Einkauf", "2026-11-02"),
  ];

  it("shows the last ones written without a query", () => {
    expect(treffer(NOTIZEN, "  ").map((n) => n.id)).toEqual(["b", "c", "a"]);
  });

  it("sorts by rank, the newer one first among equals", () => {
    expect(treffer(NOTIZEN, "bloch").map((n) => n.id)).toEqual(["a", "b"]);
    expect(treffer(NOTIZEN, "Blohc").map((n) => n.id)).toEqual(["b", "a"]);
    expect(treffer(NOTIZEN, "Einkauf", 1).map((n) => n.id)).toEqual(["c"]);
  });
});
