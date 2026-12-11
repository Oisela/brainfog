import { describe, expect, it } from "vitest";
import {
  antrittText,
  balkenZeilen,
  brauchtErwartung,
  alterText,
  datumText,
  differenzSatz,
  erlaubtText,
  hilfsmittelText,
  profText,
  profZeileText,
  heatmapHinweis,
  fehlertypFuerTaste,
  haeufigsteFehler,
  ignoriertText,
  limitVorgabe,
  noteText,
  unterpunkt,
  parseLimit,
  parsePunkte,
  pruefungName,
  punkteText,
  restAnteil,
  restText,
  teilTitel,
  tempoSatz,
  ueberzogenText,
  tutorVorschlagText,
  vorschlagText,
  zahlText,
} from "./pruefungen-darstellung";

const familie = (name: string, punkte: number, anteil: number) => ({
  familie: name,
  punkte,
  anteil,
  teilaufgaben: 1,
  antritte: 2,
  zuletzt: null,
});

describe("teilTitel", () => {
  it("splits topic and detail at the first colon outside a formula", () => {
    expect(teilTitel("Fermigas: $k_F$, $E_F$, Fermi-Dirac")).toEqual({ kopf: "Fermigas", rest: "$k_F$, $E_F$, Fermi-Dirac" });
    expect(teilTitel("Kette $a: b$: Dispersion")).toEqual({ kopf: "Kette $a: b$", rest: "Dispersion" });
  });

  it("leaves a title without that pattern whole", () => {
    expect(teilTitel("Madelung")).toEqual({ kopf: "Madelung", rest: null });
    expect(teilTitel("$a: b$")).toEqual({ kopf: "$a: b$", rest: null });
    expect(teilTitel(": nur Rest")).toEqual({ kopf: ": nur Rest", rest: null });
  });
});

describe("restAnteil", () => {
  it("stays between 0 and 1, also without a limit", () => {
    expect(restAnteil(2700, 5400)).toBe(0.5);
    expect(restAnteil(0, 5400)).toBe(0);
    expect(restAnteil(6000, 5400)).toBe(1);
    expect(restAnteil(10, 0)).toBe(0);
  });
});

describe("zahlText / punkteText", () => {
  it("uses the decimal comma and singular", () => {
    expect(zahlText(7.5)).toBe("7,5");
    expect(zahlText(3)).toBe("3");
    expect(punkteText(1)).toBe("1 Punkt");
    expect(punkteText(2.5)).toBe("2,5 Punkte");
    expect(punkteText(0)).toBe("0 Punkte");
  });
});

describe("datumText", () => {
  it("formats ISO dates without time zone surprises", () => {
    expect(datumText("2026-11-11")).toBe("11.11.2026");
    expect(datumText("2026-11-11T23:30:00")).toBe("11.11.2026");
    expect(datumText(null)).toBe("ohne Datum");
  });
});

describe("balkenZeilen", () => {
  it("scales bars to the longest one and keeps the real share", () => {
    const z = balkenZeilen({
      familien: [familie("A", 30, 0.75), familie("B", 10, 0.25)],
      kapitel: [],
      ohne_familie_punkte: 0,
      ohne_familie_teilaufgaben: 0,
    });
    expect(z[0].breite).toBe(100);
    expect(z[1].breite).toBeCloseTo(100 / 3);
    expect(z[0].anteilProzent).toBe(75);
    expect(z).toHaveLength(2);
  });

  it("adds the unsorted parts as a gray last row", () => {
    const z = balkenZeilen({
      familien: [familie("A", 10, 1)],
      kapitel: [],
      ohne_familie_punkte: 5,
      ohne_familie_teilaufgaben: 1,
    });
    expect(z[1]).toMatchObject({ name: "Ohne Familie", ohneFamilie: true, breite: 50 });
    expect(z[1].anteilProzent).toBeNull();
  });

  it("is empty and never divides by zero without points", () => {
    expect(
      balkenZeilen({
        familien: [],
        kapitel: [],
        ohne_familie_punkte: 0,
        ohne_familie_teilaufgaben: 0,
      }),
    ).toEqual([]);
    const z = balkenZeilen({
      familien: [familie("A", 0, 0)],
      kapitel: [],
      ohne_familie_punkte: 0,
      ohne_familie_teilaufgaben: 0,
    });
    expect(z[0].breite).toBe(0);
  });

  it("lists chapters after the families when parts have no family", () => {
    const h = {
      familien: [familie("A", 10, 1)],
      kapitel: [familie("Kapitel 2: Bänder", 20, 0.8), familie("Kapitel 1", 5, 0.2)],
      ohne_familie_punkte: 4,
      ohne_familie_teilaufgaben: 1,
    };
    const z = balkenZeilen(h);
    expect(z.map((x) => [x.name, x.kapitel, x.ohneFamilie])).toEqual([
      ["A", false, false],
      ["Kapitel 2: Bänder", true, false],
      ["Kapitel 1", true, false],
      ["Ohne Zuordnung", false, true],
    ]);
    expect(z[1].breite).toBe(100);
    expect(z[1].anteilProzent).toBe(80);
    expect(heatmapHinweis(h)).toBe("Teilaufgaben ohne Familie zählen nach Kapitel ihrer Themen.");
    expect(heatmapHinweis({ ...h, familien: [] })).toBe(
      "Nach Kapitel der Themen, weil die Teilaufgaben keine Familie haben.",
    );
    expect(heatmapHinweis({ ...h, kapitel: [] })).toBeNull();
  });
});

describe("pruefungName", () => {
  it("shows the title when the date is unknown", () => {
    expect(pruefungName({ datum: "2025-03-07", titel: "Altprüfung 2025" })).toBe("07.03.2025");
    expect(pruefungName({ datum: null, titel: "Altprüfung 2023" })).toBe("Altprüfung 2023");
    expect(pruefungName({ datum: null, titel: "  " })).toBe("ohne Datum");
  });
});

describe("texts", () => {
  it("counts sittings and words the suggestion", () => {
    expect(antrittText(1)).toBe("1 Antritt");
    expect(antrittText(4)).toBe("4 Antritte");
    expect(vorschlagText("2024-02-01")).toBe(
      "Die jüngste Prüfung (01.02.2024) für eine Probeprüfung zurückhalten?",
    );
  });
});

describe("restText", () => {
  it("shows minutes, seconds only in the last minute", () => {
    expect(restText(5400)).toBe("noch 90 Min.");
    expect(restText(61)).toBe("noch 2 Min.");
    expect(restText(60)).toBe("noch 1 Min.");
    expect(restText(59)).toBe("noch 59 s");
    expect(restText(0)).toBe("Zeit um");
  });

  it("names the extra time without alarm", () => {
    expect(ueberzogenText(30)).toBe("weniger als 1 Min. weitergerechnet");
    expect(ueberzogenText(190)).toBe("3 Min. weitergerechnet");
  });
});

describe("differenzSatz", () => {
  it("states the difference neutrally", () => {
    expect(differenzSatz(3)).toBe("Du hast 3 Punkte mehr geholt als erwartet.");
    expect(differenzSatz(-2)).toBe("Du hast 2 Punkte weniger geholt als erwartet.");
    expect(differenzSatz(-0.5)).toBe("Du hast 0,5 Punkte weniger geholt als erwartet.");
    expect(differenzSatz(1)).toBe("Du hast 1 Punkt mehr geholt als erwartet.");
    expect(differenzSatz(0)).toBe("Du hast genau so viele Punkte geholt wie erwartet.");
  });
});

describe("tempoSatz", () => {
  it("compares with the real exam when known", () => {
    expect(tempoSatz(4.25, 3)).toBe("4,3 Min. pro Punkt, die echte Prüfung rechnet mit 3.");
    expect(tempoSatz(4, null)).toBe("4 Min. pro Punkt");
    expect(tempoSatz(null, 3)).toBeNull();
  });

  it("says nothing after less than a minute of calculating", () => {
    expect(tempoSatz(0.01, 0.9, 0.2)).toBeNull();
    expect(tempoSatz(0.01, 0.9)).toBeNull();
    expect(tempoSatz(2, 0.9, 30)).toBe("2 Min. pro Punkt, die echte Prüfung rechnet mit 0,9.");
  });
});

describe("unterpunkt", () => {
  it("puts the sub-part number first and drops the exam", () => {
    expect(unterpunkt("Fermigas: $k_F$, $E_F$, $T_F$, $v_F$: Altprüfung 07.03.2025, Aufgabe I.1")).toEqual({
      nr: "I.1",
      text: "Fermigas: $k_F$, $E_F$, $T_F$, $v_F$",
    });
    expect(unterpunkt("Effektive Masse: Altprüfung 07.03.2025, Aufgabe VI.4a, b")).toEqual({
      nr: "VI.4a, b",
      text: "Effektive Masse",
    });
    expect(unterpunkt("NFE: Altprüfung 2023, Aufgabe 6(e i, ii)")).toEqual({ nr: "6(e i, ii)", text: "NFE" });
  });

  it("keeps a title without the pattern whole", () => {
    expect(unterpunkt("Fermigas: Altaufgabe 2")).toEqual({ nr: null, text: "Fermigas: Altaufgabe 2" });
    expect(unterpunkt("Altprüfung 2023, Aufgabe 7")).toEqual({ nr: null, text: "Altprüfung 2023, Aufgabe 7" });
    expect(unterpunkt("Thema: Prüfung, Aufgabe ")).toEqual({ nr: null, text: "Thema: Prüfung, Aufgabe " });
    expect(unterpunkt("")).toEqual({ nr: null, text: "" });
  });
});

describe("noteText / limitVorgabe", () => {
  it("names the grade and the distance to the next one", () => {
    expect(noteText({ note: 4, bis_besser: 2 })).toBe("Note 4 · 2 Punkte bis zur 3");
    expect(noteText({ note: 2, bis_besser: 0.5 })).toBe("Note 2 · 0,5 Punkte bis zur 1");
    expect(noteText({ note: 1, bis_besser: null })).toBe("Note 1");
  });

  it("presets the limit with the exam's duration, else 90", () => {
    expect(limitVorgabe(120)).toBe("120");
    expect(limitVorgabe(null)).toBe("90");
    expect(limitVorgabe(undefined)).toBe("90");
  });
});

describe("parsePunkte", () => {
  it("accepts whole and half points within the maximum", () => {
    expect(parsePunkte("7,5", 10)).toBe(7.5);
    expect(parsePunkte(" 0 ", 10)).toBe(0);
    expect(parsePunkte("10", 10)).toBe(10);
  });

  it("rejects everything else", () => {
    expect(parsePunkte("", 10)).toBeNull();
    expect(parsePunkte("7,3", 10)).toBeNull();
    expect(parsePunkte("11", 10)).toBeNull();
    expect(parsePunkte("-1", 10)).toBeNull();
    expect(parsePunkte("abc", 10)).toBeNull();
  });
});

describe("parseLimit", () => {
  it("needs whole minutes of at least 1", () => {
    expect(parseLimit("90")).toBe(90);
    expect(parseLimit("0")).toBeNull();
    expect(parseLimit("1,5")).toBeNull();
    expect(parseLimit("")).toBeNull();
  });
});

describe("Fehlertypen", () => {
  it("maps keys 1 to 8", () => {
    expect(fehlertypFuerTaste("1")).toBe("modell");
    expect(fehlertypFuerTaste("4")).toBe("faktor_vorzeichen");
    expect(fehlertypFuerTaste("8")).toBe("zeit");
    expect(fehlertypFuerTaste("9")).toBeNull();
  });

  it("lists the most frequent first", () => {
    const l = haeufigsteFehler({ einheit: 1, mathe: 3, lesen: 3 });
    expect(l.map((f) => f.typ)).toEqual(["mathe", "lesen", "einheit"]);
    expect(haeufigsteFehler({})).toEqual([]);
  });
});

describe("brauchtErwartung", () => {
  const teil = (erreicht: number | null) => ({
    nr: "1",
    max: 5,
    erreicht,
    erwartet: null,
    familie: null,
    fehler: null,
    notiz: null,
  });
  it("asks once, before the first correction", () => {
    expect(brauchtErwartung({ erwartet: null, teilaufgaben: [teil(null)] })).toBe(true);
    expect(brauchtErwartung({ erwartet: 12, teilaufgaben: [teil(null)] })).toBe(false);
    expect(brauchtErwartung({ erwartet: null, teilaufgaben: [teil(3)] })).toBe(false);
  });
});

describe("ignoriertText", () => {
  it("names the kind, the part and the reason", () => {
    expect(
      ignoriertText({ art: "probe_korrektur", nr: "2b", grund: "points exceed the maximum" }),
    ).toBe("Korrektur zu Teilaufgabe 2b nicht gewertet: points exceed the maximum");
  });

  it("leaves out the part for an estimate of the whole exam", () => {
    expect(ignoriertText({ art: "probe_erwartung", nr: null, grund: "x" })).toBe(
      "Erwartung nicht gewertet: x",
    );
  });
});

describe("Einschätzung einer Altprüfung", () => {
  const e = (prof: "aktuell" | "anderer" | "ohne_angabe" | "aktuell_fehlt") => ({
    prof,
    aktueller_prof: prof === "anderer" ? "Beispiel" : null,
    alter_jahre: null,
    gewicht: null,
  });

  it("names the examiner against the current one", () => {
    expect(profText({ prof: "Beispiel", einschaetzung: e("aktuell") })).toBe("Vom aktuellen Prof (Beispiel)");
    expect(profText({ prof: "Mayer", einschaetzung: e("anderer") })).toContain("aktuell prüft Beispiel");
    expect(profText({ prof: "Mayer", einschaetzung: e("aktuell_fehlt") })).toContain("unter Bearbeiten");
    expect(profText({ prof: null, einschaetzung: e("ohne_angabe") })).toBe("Prof nicht bekannt");
    expect(profText({ prof: "Mayer" })).toBe("Von Mayer");
  });

  it("says the age, and says so when the date is missing", () => {
    expect(alterText({ alter_jahre: null })).toBe("Datum fehlt, Alter unbekannt");
    expect(alterText(undefined)).toBe("Datum fehlt, Alter unbekannt");
    expect(alterText({ alter_jahre: 0 })).toBe("1 Monat alt");
    expect(alterText({ alter_jahre: 0.5 })).toBe("6 Monate alt");
    expect(alterText({ alter_jahre: 1 })).toBe("1 Jahr alt");
    expect(alterText({ alter_jahre: 1.67 })).toBe("1,7 Jahre alt");
  });
});

describe("Hilfsmittel", () => {
  it("prefers the subject's words, then its mode, unless modus is keine", () => {
    expect(hilfsmittelText({ modus: "eigene", text: "A4" })).toBe("A4");
    expect(hilfsmittelText({ modus: "keine", text: null })).toBe("Keine Hilfsmittel");
    expect(hilfsmittelText({ modus: "keine", text: "1 Blatt A4 beidseitig" })).toBe("Keine Hilfsmittel");
    expect(hilfsmittelText({ modus: null, text: null })).toBeNull();
    expect(hilfsmittelText(null)).toBeNull();
  });

  it("takes the rule of the coming exam before what the old exam allowed", () => {
    const angaben = {
      prof: null,
      termine: [],
      hilfsmittel: { modus: "keine", text: null },
      taschenrechner: null,
      form: null,
    };
    expect(erlaubtText(angaben, { hilfsmittel: "A4" })).toBe("Keine Hilfsmittel");
    expect(
      erlaubtText({ ...angaben, hilfsmittel: { modus: "keine", text: "1 Blatt A4 beidseitig" } }, { hilfsmittel: "A4" }),
    ).toBe("Keine Hilfsmittel");
    expect(erlaubtText(null, { hilfsmittel: "A4" })).toBe("A4");
    expect(erlaubtText(undefined, {})).toBeNull();
  });
});

describe("the tutor's proposal", () => {
  it("says uncertain where it is uncertain", () => {
    expect(tutorVorschlagText({ punkte: 4, max: 6, ungewiss: false })).toBe("4 von 6 Punkten");
    expect(tutorVorschlagText({ punkte: 4.5, max: 6, ungewiss: true })).toContain("Ungewiss");
    expect(tutorVorschlagText({ punkte: null, max: 6, ungewiss: true })).toBe("Ungewiss, keine Punkte vorgeschlagen");
  });
});

describe("profZeileText (PP3)", () => {
  it("names exams, those kept back, points and the families with most points", () => {
    const heatmap = { familien: [{ familie: "Grenzwerte" }, { familie: "Reihen" }], kapitel: [] };
    expect(profZeileText({ pruefungen: 3, zurueckgehalten: 1, punkte: 120, heatmap })).toBe(
      "3 Prüfungen · 1 zurückgehalten · 120 Punkte · meist Grenzwerte, Reihen",
    );
    expect(profZeileText({ pruefungen: 1, zurueckgehalten: 0, punkte: 1, heatmap: { familien: [], kapitel: [] } })).toBe("1 Prüfung · 1 Punkt");
  });
});
