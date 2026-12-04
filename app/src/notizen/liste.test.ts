import { describe, expect, it } from "vitest";
import type { FachZeile, NotizZeile, ThemaZeile } from "../api";
import { auszug, datumKurz, gliedere, passt, uniZuerst } from "./liste";

function notiz(id: string, felder: Partial<NotizZeile> = {}): NotizZeile {
  return {
    id,
    titel: id,
    pfad: `notizen/${id}.md`,
    fach: null,
    themen: [],
    knoten: [],
    text: "",
    geaendert: null,
    gedanke: false,
    erstellt: null,
    ...felder,
  };
}

function thema(id: string, titel: string, kapitel: number | null = null, nr: string | null = null): ThemaZeile {
  return { id, titel, kapitel, nr } as ThemaZeile;
}

function fach(id: string, titel: string, datum: string | null, themen: ThemaZeile[] = []): FachZeile {
  return { id, titel, kurz: null, datum, tage_bis: null, themen, gebiet: datum === null };
}

describe("gliedere", () => {
  const faecher = [
    fach("F-K", "Klavier", null, [thema("T-K", "Tonleitern")]),
    fach("F-E", "E4", "2026-11-13", [thema("T-2", "Bänder", 2, "1"), thema("T-1", "Gitter", 1, "3")]),
  ];

  it("puts university subjects first, then fields without an exam, then the free notes", () => {
    const g = gliedere(
      [notiz("n1", { themen: ["T-K"] }), notiz("n2", { themen: ["T-1"] }), notiz("n3")],
      faecher,
    );
    expect(g.faecher.map((f) => f.titel)).toEqual(["E4", "Klavier"]);
    expect(g.frei.map((n) => n.id)).toEqual(["n3"]);
  });

  it("groups a field without an exam exactly like a subject", () => {
    const g = gliedere([notiz("a", { fach: "F-K" }), notiz("b", { themen: ["T-K"] })], faecher);
    expect(g.faecher).toHaveLength(1);
    const [klavier] = g.faecher;
    expect(klavier.themen.map((t) => t.titel)).toEqual(["Tonleitern", "Ohne Thema"]);
    expect(klavier.themen[1].notizen.map((n) => n.id)).toEqual(["a"]);
  });

  it("works with free notes alone and without any subject", () => {
    const g = gliedere([notiz("a"), notiz("b", { fach: "weg", themen: ["auch-weg"] })], []);
    expect(g.faecher).toEqual([]);
    expect(g.frei.map((n) => n.id).sort()).toEqual(["a", "b"]);
  });

  it("keeps the order of the topics and leaves out those without notes", () => {
    const g = gliedere([notiz("a", { themen: ["T-1"] }), notiz("b", { themen: ["T-2"] })], faecher);
    expect(g.faecher[0].themen.map((t) => t.titel)).toEqual(["2.1 Bänder", "1.3 Gitter"]);
  });

  it("shows a note about two topics at both, the newest note first", () => {
    const g = gliedere(
      [
        notiz("alt", { themen: ["T-1"], geaendert: "2026-10-01T10:00:00+01:00" }),
        notiz("neu", { themen: ["T-1", "T-2"], geaendert: "2026-10-30T10:00:00+01:00" }),
      ],
      faecher,
    );
    const [t2, t1] = g.faecher[0].themen;
    expect(t2.notizen.map((n) => n.id)).toEqual(["neu"]);
    expect(t1.notizen.map((n) => n.id)).toEqual(["neu", "alt"]);
  });

  it("keeps the order of the overview within both parts", () => {
    const l = uniZuerst([fach("a", "A", null), fach("b", "B", "2026-12-01"), fach("c", "C", null), fach("d", "D", "2026-11-01")]);
    expect(l.map((f) => f.id)).toEqual(["b", "d", "a", "c"]);
  });
});

describe("passt", () => {
  const n = notiz("x", { titel: "Größe der Brillouin-Zone", text: "Die Bänder falten sich $k$" });

  it("searches title and text, case and umlauts aside", () => {
    expect(passt(n, "brillouin")).toBe(true);
    expect(passt(n, "bander")).toBe(true);
    expect(passt(n, "groesse")).toBe(false);
    expect(passt(n, "grosse")).toBe(true);
  });

  it("wants every word, in any order", () => {
    expect(passt(n, "falten zone")).toBe(true);
    expect(passt(n, "falten phonon")).toBe(false);
    expect(passt(n, "  ")).toBe(true);
  });
});

describe("auszug", () => {
  it("takes the first line with content, without marks", () => {
    expect(auszug("\n\n## Kern\n\nText")).toBe("Kern");
    expect(auszug("- **fett** und `code`")).toBe("fett und code");
    expect(auszug("---\n$$\nE=mc^2\n$$")).toBe("E=mc^2");
    expect(auszug("Siehe [[01ABC|Bloch]] dort")).toBe("Siehe Bloch dort");
  });

  it("skips a heading that only repeats the title", () => {
    expect(auszug("# Bloch\n\nEin Satz", undefined, "Bloch")).toBe("Ein Satz");
  });

  it("shortens long lines and stays empty for an empty note", () => {
    expect(auszug("a".repeat(200), 10)).toBe(`${"a".repeat(9)}…`);
    expect(auszug("  \n ")).toBe("");
  });
});

describe("datumKurz", () => {
  const jetzt = new Date(2026, 9, 31);
  it("leaves out the year of this year", () => {
    expect(datumKurz("2026-10-30T12:00:00", jetzt)).toBe("30.10.");
    expect(datumKurz("2025-03-02T12:00:00", jetzt)).toBe("2.3.2025");
  });
  it("shows nothing without a readable date", () => {
    expect(datumKurz(null, jetzt)).toBeNull();
    expect(datumKurz("kaputt", jetzt)).toBeNull();
  });
});
