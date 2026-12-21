import { describe, expect, it } from "vitest";
import type { FachZeile } from "../api";
import { countdowns, dazugekommenEintraege, parseTodoEingabe, todoBisText, vorschlaegeText } from "./heute-karten";

function fach(id: string, tage_bis: number | null, datum: string | null = "2026-11-20"): FachZeile {
  return { id, titel: id, kurz: id, datum, ...(datum ? { termin: datum } : {}), tage_bis, themen: [] };
}

describe("countdowns", () => {
  it("keeps exams ahead, the nearest first, and the subject's place for its color", () => {
    const z = countdowns([fach("Optik", 18), fach("Vorbei", -2), fach("E4", 4), fach("Ohne", null, null), fach("Heute", 0)]);
    expect(z.map((c) => [c.fach.id, c.index])).toEqual([
      ["Heute", 4],
      ["E4", 2],
      ["Optik", 0],
    ]);
  });

  it("keeps a subject with only further dates, by its counted termin (0.8.10 B1)", () => {
    const nurTermine: FachZeile = { ...fach("Nur", 9, null), termin: "2026-12-05" };
    expect(countdowns([nurTermine]).map((c) => c.fach.id)).toEqual(["Nur"]);
  });

  it("leaves a paused subject out (0.8.20, S4)", () => {
    expect(countdowns([fach("E4", 30), { ...fach("Pause", 3), pausiert: true }]).map((c) => c.fach.id)).toEqual(["E4"]);
  });
});

describe("parseTodoEingabe", () => {
  // 2026-11-26 is a Thursday.
  const DO = "2026-11-26";

  it("extracts a German weekday after 'bis' (Testpunkt 4)", () => {
    expect(parseTodoEingabe("Blatt 6 abgeben bis Freitag", DO)).toEqual({
      text: "Blatt 6 abgeben",
      bis: "2026-11-27",
    });
    expect(parseTodoEingabe("Skriptum drucken bis Montag.", DO)).toEqual({
      text: "Skriptum drucken",
      bis: "2026-11-30",
    });
  });

  it("extracts relative words and numeric dates, and leaves dateless to-dos without a date", () => {
    expect(parseTodoEingabe("Abgabe bis heute", DO)).toEqual({ text: "Abgabe", bis: "2026-11-26" });
    expect(parseTodoEingabe("Abgabe bis morgen", DO)).toEqual({ text: "Abgabe", bis: "2026-11-27" });
    expect(parseTodoEingabe("Abgabe bis 5. 12.", DO)).toEqual({ text: "Abgabe", bis: "2026-12-05" });
    expect(parseTodoEingabe("Altprüfung 2024 hochladen", DO)).toEqual({
      text: "Altprüfung 2024 hochladen",
      bis: null,
    });
  });

  it("returns empty text with parsed date for date-only 'bis ...' inputs (#2622)", () => {
    expect(parseTodoEingabe("bis 5. 12.", DO)).toEqual({ text: "", bis: "2026-12-05" });
    expect(parseTodoEingabe("bis morgen", DO)).toEqual({ text: "", bis: "2026-11-27" });
    expect(parseTodoEingabe("bis Freitag", DO)).toEqual({ text: "", bis: "2026-11-27" });
  });

  it("formats a to-do date calmly in German", () => {
    expect(todoBisText("2026-11-27")).toBe("Fr, 27. 11.");
  });
});

describe("vorschlaegeText", () => {
  it("hides zero, uses singular and plural", () => {
    expect(vorschlaegeText(0)).toBeNull();
    expect(vorschlaegeText(1)).toBe("1 Vorschlag wartet");
    expect(vorschlaegeText(2)).toBe("2 Vorschläge warten");
  });
});

describe("Abend-Checkout Helfer (0.8.7 A3)", () => {
  it("lists only positive accomplishments with singular/plural labels and no minutes or points", () => {
    expect(
      dazugekommenEintraege({
        anfaenge_allein: 2,
        durchgerechnet_allein: 0,
        karten: 8,
        themen_neu: 1,
        lektionen_fertig: 0,
      }),
    ).toEqual([
      { anzahl: 2, text: "Anfänge allein", farbe: "allein" },
      { anzahl: 8, text: "Karten", farbe: "formel" },
      { anzahl: 1, text: "Thema neu", farbe: "aufgabe" },
    ]);

    expect(
      dazugekommenEintraege({
        anfaenge_allein: 1,
        durchgerechnet_allein: 1,
        karten: 1,
        themen_neu: 2,
        lektionen_fertig: 1,
      }).map((e) => e.text),
    ).toEqual(["Anfang allein", "Aufgabe durchgerechnet", "Karte", "Themen neu", "Lektion fertig"]);

    expect(
      dazugekommenEintraege({
        anfaenge_allein: 0,
        durchgerechnet_allein: 0,
        karten: 0,
        themen_neu: 0,
        lektionen_fertig: 0,
      }),
    ).toEqual([]);
  });
});
