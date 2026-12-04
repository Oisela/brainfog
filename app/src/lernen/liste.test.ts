import { describe, expect, it } from "vitest";
import type { ThemaKern } from "../ansichten/faecher-darstellung";
import { filtere, gliedere, passt, sagtNichtsNeues, type FachKern } from "./liste";
import type { LektionKurz } from "./typen";

function thema(id: string, titel: string, kapitel: number | null, nr: string | null, kapitel_titel: string | null = null): ThemaKern {
  return { id, titel, kapitel, nr, kapitel_titel, stufe: null };
}

function lektion(id: string, titel: string, thema: string | null, rolle: string | null = null, fach: string | null = "F-E4"): LektionKurz {
  return { id, titel, fach, thema, rolle, dauer_min: null, stufe: "C", begonnen: false, abgeschlossen: false, zuletzt: null };
}

const e4: FachKern = {
  id: "F-E4",
  titel: "E4 Festkörperphysik",
  themen: [
    thema("T-GITTER", "Gitter und Basis", 1, "1", "Kristallstruktur"),
    thema("T-MILLER", "Miller-Indizes", 1, "2"),
    thema("T-KETTE", "Einatomige Kette", 2, "1", "Gitterschwingungen und Wärme"),
    thema("T-LEER", "Ohne Lektion", 3, "1", "Leer"),
    thema("T-FREI", "Ausblick", null, null),
  ],
};

const liste = [
  lektion("L-ALT", "Altaufgabe zur Kette", "T-KETTE", "altaufgabe"),
  lektion("L-FREI", "Ausblick", "T-FREI"),
  lektion("L-KETTE", "Einatomige lineare Kette", "T-KETTE"),
  lektion("L-GITTER", "Gitter, Basis, Bravais-Gitter", "T-GITTER"),
  lektion("L-MILLER", "Miller-Indizes", "T-MILLER"),
  lektion("L-LOS", "Lose Lektion", null),
  lektion("L-FREMD", "Fremde Lektion", "T-UNBEKANNT", null, null),
];

describe("gliedere", () => {
  it("groups lessons by subject and chapter in the order of the topics", () => {
    const [fach, rest] = gliedere(liste, [e4]);
    expect(fach.titel).toBe("E4 Festkörperphysik");
    expect(fach.kapitel.map((k) => [k.nr, k.titel])).toEqual([
      [1, "Kristallstruktur"],
      [2, "Gitterschwingungen und Wärme"],
      [null, "Weitere Themen"],
      [null, "Ohne Thema"],
    ]);
    expect(fach.kapitel[0].eintraege.map((e) => [e.nummer, e.lektion.id])).toEqual([
      ["1.1", "L-GITTER"],
      ["1.2", "L-MILLER"],
    ]);
    // A chapter without lessons is left out; tasks come after the learning path of a topic.
    expect(fach.kapitel[1].eintraege.map((e) => e.lektion.id)).toEqual(["L-KETTE", "L-ALT"]);
    expect(fach.kapitel[3].eintraege.map((e) => e.lektion.id)).toEqual(["L-LOS"]);
    expect(rest.titel).toBe("Weitere Lektionen");
    expect(rest.kapitel[0].eintraege.map((e) => [e.nummer, e.lektion.id])).toEqual([["", "L-FREMD"]]);
  });

  it("without subjects every lesson stays in one plain group", () => {
    const gruppen = gliedere(liste, []);
    expect(gruppen).toHaveLength(1);
    expect(gruppen[0].titel).toBe("Lektionen");
    expect(gruppen[0].kapitel[0].eintraege).toHaveLength(liste.length);
  });
});

describe("passt", () => {
  const [fach] = gliedere(liste, [e4]);
  const kette = fach.kapitel[1].eintraege[0];
  const kapitel = fach.kapitel[1];

  it("finds a lesson by its title, its topic number or its chapter, ignoring case and umlauts", () => {
    expect(passt(kette, kapitel, "lineare")).toBe(true);
    expect(passt(kette, kapitel, "2.1")).toBe(true);
    expect(passt(kette, kapitel, "SCHWINGUNG")).toBe(true);
    expect(passt(fach.kapitel[0].eintraege[1], fach.kapitel[0], "miller indizes")).toBe(true);
    expect(passt(kette, kapitel, "Gitterschwingungen kette")).toBe(true);
    expect(passt(kette, kapitel, "warme")).toBe(true);
    expect(passt(kette, kapitel, "brillouin")).toBe(false);
  });

  it("an empty search matches everything", () => {
    expect(passt(kette, kapitel, "   ")).toBe(true);
  });
});

describe("filtere", () => {
  const gruppen = gliedere(liste, [e4]);

  it("keeps only learning paths or only tasks and drops empty chapters and subjects", () => {
    const aufgaben = filtere(gruppen, { suche: "", art: "aufgaben" });
    expect(aufgaben).toHaveLength(1);
    expect(aufgaben[0].kapitel.map((k) => k.titel)).toEqual(["Gitterschwingungen und Wärme"]);
    expect(aufgaben[0].kapitel[0].eintraege.map((e) => e.lektion.id)).toEqual(["L-ALT"]);

    const pfade = filtere(gruppen, { suche: "", art: "pfade" });
    expect(pfade.flatMap((f) => f.kapitel.flatMap((k) => k.eintraege.map((e) => e.lektion.id)))).not.toContain("L-ALT");
  });

  it("combines the search with the kind", () => {
    expect(filtere(gruppen, { suche: "kette", art: "pfade" })[0].kapitel[0].eintraege.map((e) => e.lektion.id)).toEqual([
      "L-KETTE",
    ]);
    expect(filtere(gruppen, { suche: "gibt es nicht", art: "alle" })).toEqual([]);
  });
});

describe("sagtNichtsNeues", () => {
  it("hides a topic title that only repeats the lesson title", () => {
    expect(sagtNichtsNeues("Tight Binding 1D-Kette", "Tight Binding: 1D-Kette")).toBe(true);
    expect(sagtNichtsNeues("Strukturfaktor", "Strukturfaktor und Auslöschungsregeln")).toBe(true);
    expect(sagtNichtsNeues("Pulverdiffraktometrie auswerten", "Pulverdiagramm eines kubischen Gitters auswerten")).toBe(false);
  });
});
