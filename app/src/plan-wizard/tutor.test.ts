import { describe, expect, it } from "vitest";
import type { FachZeile } from "../api";
import { lokaleVorschlaege, parseTutorAntwort, wizardTutorAuftrag, type WizardTutorKontext } from "./tutor";

const T3: FachZeile = { id: "F-T3", titel: "Theoretische Physik 3", kurz: "T3", datum: "2027-01-27", tage_bis: 38, themen: [], prio: "mittel" };
const OP: FachZeile = { id: "F-OP", titel: "Optik", kurz: "OP", datum: "2027-02-10", tage_bis: 52, themen: [] };

const KONTEXT: WizardTutorKontext = {
  faecher: [T3, OP],
  budget: { "F-T3": "2" },
  quellen: {
    "F-T3": [
      { datei: "skript-4", titel: "Skript Kap. 4", art: "datei", entscheidung: "nachschlagen", text: null },
      { datei: "skript-1", titel: "Skript", art: "datei", entscheidung: null, text: null },
    ],
  },
  modi: { "F-T3": "Mix", "F-OP": null },
  bekannteCortices: ["T3", "Optik"],
  heute: "2026-12-20",
};

describe("wizardTutorAuftrag", () => {
  it("includes current subjects, sources, modes and the learner request", () => {
    const prompt = wizardTutorAuftrag("Prüfung T3 verschoben", KONTEXT);
    expect(prompt).toContain("F-T3");
    expect(prompt).toContain("Skript Kap. 4");
    expect(prompt).toContain("Prüfung T3 verschoben");
  });
});

describe("parseTutorAntwort", () => {
  it("extracts validated structured diffs and strips the JSON fence from visible text", () => {
    const raw = [
      "Ich habe dir zwei Anpassungen vorgeschlagen.",
      "```wizard-vorschlag",
      JSON.stringify([
        { art: "datum", fachId: "F-T3", nachher: "2027-02-15" },
        { art: "quelle", fachId: "F-T3", datei: "skript-4", nachher: "durcharbeiten" },
        { art: "lernmodus", fachId: "F-T3", nachher: "Altklausuren" },
        { art: "prio", fachId: "F-T3", nachher: "hoch" },
        { art: "pause", fachId: "F-OP", nachher: true },
        { art: "budget", fachId: "F-T3", nachher: "3" },
        { art: "schwerpunkt", fachId: "F-T3", text: "Fourier-Optik" },
        { art: "regel", cortex: "T3", text: "Immer Skizze zuerst" },
      ]),
      "```",
    ].join("\n");

    const { text, vorschlaege } = parseTutorAntwort(raw, KONTEXT);
    expect(text).toBe("Ich habe dir zwei Anpassungen vorgeschlagen.");
    expect(vorschlaege).toHaveLength(8);
    expect(vorschlaege[0]).toMatchObject({ schritt: 2, label: "T3 · Prüfungstermin", vorherText: "2027-01-27", nachherText: "2027-02-15" });
    expect(vorschlaege[1]).toMatchObject({ schritt: 0, label: "T3 · Skript Kap. 4", vorherText: "Prio 2", nachherText: "Prio 1" });
    expect(vorschlaege[2]).toMatchObject({ schritt: 2, label: "T3 · Lernmodus", vorherText: "Mix", nachherText: "Altklausuren" });
    expect(vorschlaege[3]).toMatchObject({ schritt: 2, label: "T3 · Priorität", vorherText: "mittel", nachherText: "hoch" });
    expect(vorschlaege[4]).toMatchObject({ schritt: 2, label: "OP · Status", vorherText: "aktiv", nachherText: "pausiert" });
    expect(vorschlaege[5]).toMatchObject({ schritt: 2, label: "T3 · Wochen-Budget", vorherText: "2 Lerntage", nachherText: "3 Lerntage" });
    expect(vorschlaege[6]).toMatchObject({ schritt: 2, label: "T3 · Prüfer-Schwerpunkt", nachherText: "Fourier-Optik" });
    expect(vorschlaege[7]).toMatchObject({ schritt: 1, label: "T3 · Lernregel", nachherText: "Immer Skizze zuerst" });
  });

  it("drops invalid IDs, bogus dates, bad enums and no-op entries", () => {
    const raw = [
      "Test",
      "```wizard-vorschlag",
      JSON.stringify([
        { art: "datum", fachId: "UNKNOWN", nachher: "2027-02-15" },
        { art: "datum", fachId: "F-T3", nachher: "2027-02-30" },
        { art: "datum", fachId: "F-T3", nachher: "2027-01-27" },
        { art: "quelle", fachId: "F-T3", datei: "missing", nachher: "durcharbeiten" },
        { art: "prio", fachId: "F-T3", nachher: "ultra" },
        { art: "lernmodus", fachId: "F-T3", nachher: "Mix" },
        { art: "budget", fachId: "F-T3", nachher: "-1" },
      ]),
      "```",
    ].join("\n");
    const { vorschlaege } = parseTutorAntwort(raw, KONTEXT);
    expect(vorschlaege).toEqual([]);
  });

  it("keeps only one proposal per single-value target and per source file", () => {
    const raw = [
      "Test",
      "```wizard-vorschlag",
      JSON.stringify([
        { art: "lernmodus", fachId: "F-T3", nachher: "Altklausuren" },
        { art: "lernmodus", fachId: "F-T3", nachher: "Übungen" },
        { art: "quelle", fachId: "F-T3", datei: "skript-4", nachher: "durcharbeiten" },
        { art: "quelle", fachId: "F-T3", datei: "skript-4", nachher: "nicht" },
        { art: "datum", fachId: "F-T3", nachher: "2027-02-10" },
        { art: "datum", fachId: "F-T3", nachher: "2027-02-15" },
      ]),
      "```",
    ].join("\n");
    const { vorschlaege } = parseTutorAntwort(raw, KONTEXT);
    expect(vorschlaege).toHaveLength(3);
    expect(vorschlaege.map((v) => v.nachherText)).toEqual(["Übungen", "Ignorieren", "2027-02-15"]);
  });
});

describe("lokaleVorschlaege", () => {
  it("recognizes moved exam dates, Prio 1 source requests and Altklausuren mode", () => {
    const datum = lokaleVorschlaege("Prüfung T3 verschoben auf 15.02.2027", KONTEXT);
    expect(datum).toHaveLength(1);
    expect(datum[0]).toMatchObject({ schritt: 2, vorherText: "2027-01-27", nachherText: "2027-02-15" });

    const quelle = lokaleVorschlaege("Skript Kap. 4 ist jetzt Prio 1", KONTEXT);
    expect(quelle).toHaveLength(1);
    expect(quelle[0]).toMatchObject({ schritt: 0, label: "T3 · Skript Kap. 4", vorherText: "Prio 2", nachherText: "Prio 1" });

    const modus = lokaleVorschlaege("In T3 mehr Altklausuren rechnen", KONTEXT);
    expect(modus).toHaveLength(1);
    expect(modus[0]).toMatchObject({ schritt: 2, label: "T3 · Lernmodus", vorherText: "Mix", nachherText: "Altklausuren" });
  });

  it("handles German DD.MM. dates without year by rolling into the next year when past", () => {
    const datum = lokaleVorschlaege("Prüfung T3 auf 15.02.", KONTEXT);
    expect(datum[0]?.aenderung).toMatchObject({ art: "datum", nachher: "2027-02-15" });
  });

  it("does not guess a subject when several active subjects exist and none is named", () => {
    expect(lokaleVorschlaege("Prüfung verschoben auf 15.02.2027", KONTEXT)).toEqual([]);
    const einzel = { ...KONTEXT, faecher: [T3] };
    expect(lokaleVorschlaege("Prüfung verschoben auf 15.02.2027", einzel)).toHaveLength(1);
  });

  it("recognizes priority, pause and budget updates", () => {
    expect(lokaleVorschlaege("T3 Priorität hoch", KONTEXT)[0]).toMatchObject({ schritt: 2, nachherText: "hoch" });
    expect(lokaleVorschlaege("OP pausieren", KONTEXT)[0]).toMatchObject({ schritt: 2, nachherText: "pausiert" });
    expect(lokaleVorschlaege("T3 3,5 Lerntage", KONTEXT)[0]).toMatchObject({ schritt: 2, nachherText: "3.5 Lerntage" });
    expect(lokaleVorschlaege("T3 2,5 Tage/Woche", KONTEXT)[0]).toMatchObject({ schritt: 2, nachherText: "2.5 Lerntage" });
  });

  it("ignores questions, negations and countdown phrasing", () => {
    expect(lokaleVorschlaege("Skript Kap. 4 ist nicht mehr Prio 1", KONTEXT)).toEqual([]);
    expect(lokaleVorschlaege("Nicht OP pausieren!", KONTEXT)).toEqual([]);
    expect(lokaleVorschlaege("Soll ich OP pausieren?", KONTEXT)).toEqual([]);
    expect(lokaleVorschlaege("Für T3 kein Fokus auf Altklausuren", KONTEXT)).toEqual([]);
    expect(lokaleVorschlaege("Für T3 habe ich noch 3 Tage", KONTEXT)).toEqual([]);
    expect(lokaleVorschlaege("Für T3 habe ich noch 3 Lerntage", KONTEXT)).toEqual([]);
  });

  it("formats proposal labels in English when app language is EN (EN-07)", () => {
    const v = lokaleVorschlaege("T3 Priorität hoch", KONTEXT, "en")[0];
    expect(v.label).toBe("T3 · Priority");
    expect(v.vorherText).toBe("medium");
    expect(v.nachherText).toBe("high");
  });
});
