import { describe, expect, it } from "vitest";
import type { ThemaKern } from "../ansichten/faecher-darstellung";
import { enthaelt, filtere, gliedere, normalisiere, passt, sagtNichtsNeues, sortiere, type FachKern } from "./liste";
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

describe("sortiere", () => {
  const titel = (gruppen: ReturnType<typeof gliedere>) =>
    gruppen.flatMap((f) => f.kapitel.map((k) => [k.titel, k.eintraege.map((e) => e.lektion.id)]));

  it("keeps the chapters as they are for \"kapitel\"", () => {
    const gruppen = gliedere(liste, [e4]);
    expect(sortiere(gruppen, "kapitel")).toBe(gruppen);
  });

  it("sorts titles the German way, numbers by value, equal titles in chapter order", () => {
    const l = [
      lektion("Z", "Zustand", "T-GITTER"),
      lektion("B10", "Blatt 10", "T-GITTER"),
      lektion("KETTE", "Übung", "T-KETTE"),
      lektion("B2", "Blatt 2", "T-KETTE"),
      lektion("GITTER", "Übung", "T-GITTER"),
      lektion("AE", "Ähnlichkeit", "T-MILLER"),
      lektion("AT", "Atom", "T-MILLER"),
      lektion("KLEIN", "atomar", null),
    ];
    expect(titel(sortiere(gliedere(l, [e4]), "titel"))).toEqual([
      ["Titel A–Z", ["AE", "AT", "KLEIN", "B2", "B10", "GITTER", "KETTE", "Z"]],
    ]);
  });

  it("puts open lessons of all chapters before the done ones, each in chapter order", () => {
    const l = liste.map((x) => ({ ...x, abgeschlossen: x.id === "L-GITTER" || x.id === "L-KETTE" }));
    const gruppen = gliedere(l, [e4]);
    expect(titel(sortiere(gruppen, "offen"))).toEqual([
      ["Offen", ["L-MILLER", "L-ALT", "L-FREI", "L-LOS", "L-FREMD"]],
      ["Erledigt", ["L-GITTER", "L-KETTE"]],
    ]);
    // No empty "Erledigt" next to "Nur offen", and nothing at all without a match.
    const nurOffen = filtere(gruppen, { suche: "", art: "alle", nurOffen: true });
    expect(titel(sortiere(nurOffen, "offen")).map(([t]) => t)).toEqual(["Offen"]);
    expect(sortiere([], "offen")).toEqual([]);
    expect(sortiere([], "titel")).toEqual([]);
  });

  it("names the place, with the subject only where there are several, and leaves the input alone", () => {
    const gruppen = gliedere(liste, [e4]);
    const vorher = JSON.stringify(gruppen);
    const ort = (g: typeof gruppen, id: string) =>
      sortiere(g, "titel")[0].kapitel[0].eintraege.find((e) => e.lektion.id === id)?.ort;
    expect(ort(gruppen, "L-KETTE")).toBe("E4 Festkörperphysik, 2.1 Einatomige Kette");
    expect(ort(gruppen, "L-FREMD")).toBe("Weitere Lektionen");
    expect(ort(gruppen.slice(0, 1), "L-KETTE")).toBe("2.1 Einatomige Kette");
    expect(ort(gruppen.slice(0, 1), "L-LOS")).toBe("");
    expect(JSON.stringify(gruppen)).toBe(vorher);
  });
});

describe("enthaelt", () => {
  const findet = (text: string, suche: string) => enthaelt(normalisiere(text), normalisiere(suche));

  it.each([
    ["Übung", "uebung"],
    ["Lösung", "loesung"],
    ["Wärme", "waerme"],
    ["Wärme", "warme"],
    ["Größe", "groesse"],
    ["Häuser", "haeuser"],
    ["Säue", "saeue"],
    // Written out in the text, typed as an umlaut or without the dots.
    ["blatt-uebung.pdf", "Übung"],
    ["blatt-uebung.pdf", "ubung"],
    ["Aktuelle Übung", "aktuelle uebung"],
  ])("finds %s with %s", (text, suche) => {
    expect(findet(text, suche)).toBe(true);
  });

  it.each([
    ["Geübt", "geuebt"],
    ["Theorieübung", "theorieuebung"],
    ["Wärmeübertragung", "waermeuebertragung"],
    ["Extraübung", "extrauebung"],
    ["Geändert", "geaendert"],
    ["Geöffnet", "geoeffnet"],
    ["Frequenzübergang", "frequenzuebergang"],
  ])("finds an umlaut after another vowel: %s with %s", (text, suche) => {
    expect(findet(text, suche)).toBe(true);
  });

  it.each([
    ["Aktuell", "ell"],
    ["Koeffizient", "effizient"],
    ["Frequenz", "enz"],
    ["Quelle", "elle"],
    ["Neue Bauelemente", "elemente"],
    ["Poet", "et"],
    ["Vakuumenergie", "energie"],
  ])("still finds %s with %s", (text, suche) => {
    expect(findet(text, suche)).toBe(true);
  });

  it("keeps finding while the word is being typed", () => {
    for (const [text, ganz] of [["Übung", "uebung"], ["Größe", "groesse"], ["Aktuelle Quelle", "aktuelle quelle"]]) {
      for (let n = 1; n <= ganz.length; n++) expect(findet(text, ganz.slice(0, n)), ganz.slice(0, n)).toBe(true);
    }
  });

  it("does not take every ue for an umlaut", () => {
    expect(findet("Neutron", "neue")).toBe(false);
    expect(findet("Baustein", "baue")).toBe(false);
    expect(findet("Übung", "loesung")).toBe(false);
  });
});

describe("sagtNichtsNeues", () => {
  it("hides a topic title that only repeats the lesson title", () => {
    expect(sagtNichtsNeues("Tight Binding 1D-Kette", "Tight Binding: 1D-Kette")).toBe(true);
    expect(sagtNichtsNeues("Strukturfaktor", "Strukturfaktor und Auslöschungsregeln")).toBe(true);
    expect(sagtNichtsNeues("Pulverdiffraktometrie auswerten", "Pulverdiagramm eines kubischen Gitters auswerten")).toBe(false);
  });
});
