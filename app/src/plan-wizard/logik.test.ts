import { describe, expect, it } from "vitest";
import type { FachZeile } from "../api";
import { bekannteIds, cortexVon, dokumenteFuerFach, istPdfDokument, kurzQuelle, lernmodusVon, lerntageVon, neuSeit, planAuftrag, wiesoText, zeitVorschau, zuWizardSchritt } from "./logik";

const T3: FachZeile = { id: "F-T3", titel: "Theoretische Physik 3", kurz: "T3", datum: null, tage_bis: 12, themen: [], prio: "hoch" };
const OPTIK: FachZeile = { id: "F-OP", titel: "Optik", kurz: null, datum: null, tage_bis: null, themen: [] };

describe("cortexVon", () => {
  it("takes the known Cortex name that matches title, short name or id", () => {
    expect(cortexVon(T3, ["t3", "Optik"])).toBe("t3");
    expect(cortexVon(OPTIK, ["T3", "optik"])).toBe("optik");
  });
  it("falls back to the short name, then the title", () => {
    expect(cortexVon(T3, [])).toBe("T3");
    expect(cortexVon(OPTIK, [])).toBe("Optik");
  });
  it("matches numbered Cortex names by stripping leading sorting digits", () => {
    expect(cortexVon(OPTIK, ["09-Optik", "T3"])).toBe("09-Optik");
    expect(cortexVon({ ...OPTIK, kurz: "OP" }, ["09_Optik"])).toBe("09_Optik");
  });
});

describe("lernmodusVon", () => {
  it("reads the newest mode rule", () => {
    const regeln = [
      { id: "1", cortex: "T3", text: "Lernmodus: Übungen", seit: "2026-12-01" },
      { id: "2", cortex: "T3", text: "Lernmodus: Altklausuren", seit: "2026-12-02" },
      { id: "3", cortex: "T3", text: "Erst Skizze, dann Formel", seit: "2026-12-03" },
    ];
    expect(lernmodusVon(regeln)?.text).toBe("Lernmodus: Altklausuren");
    expect(lernmodusVon([])).toBeNull();
  });
  it("takes the later ULID of two mode rules from the same day", () => {
    const regeln = [
      { id: "01KABC", cortex: "T3", text: "Lernmodus: Mix", seit: "2026-12-20" },
      { id: "01KABD", cortex: "T3", text: "Lernmodus: Altklausuren", seit: "2026-12-20" },
    ];
    expect(lernmodusVon(regeln)?.text).toBe("Lernmodus: Altklausuren");
  });
});

describe("neuSeit", () => {
  it("counts entries unknown at the last check, none without one", () => {
    const e = [{ id: "R1", seit: "2026-12-20" }, { id: "R2", seit: "2026-12-20" }];
    expect(neuSeit(e, ["R1"]).map((x) => x.id)).toEqual(["R2"]);
    expect(neuSeit(e, null)).toHaveLength(0);
  });
  it("reads stored IDs and treats anything else as no check", () => {
    expect(bekannteIds('["R1","E1"]')).toEqual(["R1", "E1"]);
    expect(bekannteIds(null)).toBeNull();
    expect(bekannteIds("2026-12-05T00:00:00+01:00")).toBeNull();
    expect(bekannteIds("[1]")).toBeNull();
  });
});

describe("wiesoText", () => {
  it("names exam distance, priority and mode", () => {
    expect(wiesoText(T3, "Altklausuren")).toBe("Prüfung in 12 Tagen · Priorität hoch · Lernmodus Altklausuren");
    expect(wiesoText(OPTIK, null)).toBe("");
    expect(wiesoText({ ...T3, tage_bis: 0, prio: undefined }, null)).toBe("Prüfung heute");
  });
});

describe("planAuftrag", () => {
  it("asks for a new plan with budgets, pauses and a reason per block", () => {
    const text = planAuftrag("neu", [T3, { ...OPTIK, pausiert: true }], { "F-T3": "2" });
    expect(text).toContain("ganz neuen Plan");
    expect(text).toContain("T3: 2 Lerntage");
    expect(text).toContain("Pausiert: Optik");
    expect(text).toContain("bedacht");
    expect(text).not.toContain("Optik:");
  });
  it("sends rules, sources, exam date and profile along, the tutor cannot read them in the plan view", () => {
    const text = planAuftrag(
      "neu",
      [{ ...T3, datum: "2027-01-27" }],
      {},
      {
        "F-T3": {
          regeln: [{ text: "Lernmodus: Altklausuren" }, { text: "Prüfer-Schwerpunkt: Fourier-Optik" }],
          quellen: [
            { datei: "s.pdf", titel: "Skript", art: "datei", entscheidung: "durcharbeiten", text: null },
            { datei: "b1.pdf", titel: "Blatt 1", art: "blatt", entscheidung: "nicht", text: null },
            { datei: "b2.pdf", titel: "Blatt 2", art: "blatt", entscheidung: null, text: null },
          ],
        },
      },
      "Lernt mit Skizzen.",
    );
    expect(text).toContain("Lernprofil: Lernt mit Skizzen.");
    expect(text).toContain("T3: Prüfung am 2027-01-27 · Priorität hoch · Regeln: Lernmodus: Altklausuren; Prüfer-Schwerpunkt: Fourier-Optik · Prio 1: Skript · Ignorieren: Blatt 1.");
    expect(text).not.toContain("Blatt 2");
  });
  it("asks for an update without budgets", () => {
    const text = planAuftrag("update", [T3], {});
    expect(text).toContain("bestehenden Plan");
    expect(text).not.toContain("Wochen-Budget");
  });
  it("includes structured planning chat context when provided", () => {
    const text = planAuftrag("neu", [T3], {}, {}, "Lernt mit Skizzen.", [
      "Prüfungstermin bereitet mir Druck",
      "Lieber erst Grundlagen festigen",
    ]);
    expect(text).toContain("Planungs-Chat-Kontext:");
    expect(text).toContain("- Prüfungstermin bereitet mir Druck");
    expect(text).toContain("- Lieber erst Grundlagen festigen");
  });
  it("includes hauptskriptum (Prio 1) in the prompt when set in FachKontext (3469)", () => {
    const text = planAuftrag("neu", [T3], {}, {
      "F-T3": {
        regeln: [],
        quellen: [],
        hauptskriptum: "10-Theoretische Physik IV/Skriptum Theorie IV (Version 2026-03-16).pdf",
      },
    });
    expect(text).toContain("Hauptskriptum (Prio 1): Skriptum Theorie IV (Version 2026-03-16).pdf");
  });
});

describe("istPdfDokument & kurzQuelle", () => {
  it("accepts present PDFs and rejects non-PDFs, missing files, backups and app types (3469)", () => {
    expect(istPdfDokument({ da: true, pfad: "10-Theoretische Physik IV/Skriptum (Version 2026-03-16).pdf", dateiArt: "skript" })).toBe(true);
    expect(istPdfDokument({ da: true, pfad: "T3/OhneArt.PDF", dateiArt: null })).toBe(true);
    expect(istPdfDokument({ da: false, pfad: "T3/Fehlt.pdf", dateiArt: "skript" })).toBe(false);
    expect(istPdfDokument({ da: true, pfad: "T3/Skript.original.pdf", dateiArt: "skript" })).toBe(false);
    expect(istPdfDokument({ da: true, pfad: "T3/Notizen.md", dateiArt: "notiz" })).toBe(false);
    expect(istPdfDokument({ da: true, pfad: null, dateiArt: "skript" })).toBe(false);
    expect(istPdfDokument({ da: true, pfad: "T3/Brett.pdf", dateiArt: "whiteboard" })).toBe(false);
    expect(kurzQuelle("10-Theoretische Physik IV/Skriptum (Version 2026-03-16).pdf#page=3")).toBe(
      "skriptum (version 2026-03-16).pdf",
    );
  });
});

describe("zuWizardSchritt", () => {
  it("maps legacy 5-step backend indices into the 4-step wizard", () => {
    expect(zuWizardSchritt(0)).toBe(1);
    expect(zuWizardSchritt(1)).toBe(2);
    expect(zuWizardSchritt(2)).toBe(0);
    expect(zuWizardSchritt(3)).toBe(2);
    expect(zuWizardSchritt(4)).toBe(3);
  });
});

describe("dokumenteFuerFach", () => {
  it("shows all Cortex files of the subject alongside lernmittel, including decided and pending ones", () => {
    const docs = dokumenteFuerFach(
      T3,
      ["T3"],
      [
        {
          vaultId: "v1",
          kennung: "d-skript",
          pfad: "T3/Vorlesungsskript.pdf",
          art: "skript",
          cortex: "T3",
          herkunft: null,
          da: true,
        },
        {
          vaultId: "v1",
          kennung: "d-notiz",
          pfad: "T3/Zusammenfassung.md",
          art: "notiz",
          cortex: "T3",
          herkunft: null,
          da: false,
        },
        {
          vaultId: "v1",
          kennung: "d-fremd",
          pfad: "Optik/Fremd.pdf",
          art: "skript",
          cortex: "Optik",
          herkunft: null,
          da: true,
        },
        {
          vaultId: "v1",
          kennung: "d-ordner",
          pfad: "T3/Blatt 2.pdf",
          art: "uebungsblatt",
          cortex: null,
          herkunft: null,
          da: true,
        },
      ],
      [
        { datei: "d-skript", titel: "Vorlesungsskript", art: "datei", entscheidung: "durcharbeiten", text: null },
        { datei: "b-nur-kern", titel: "Blatt 1", art: "blatt", entscheidung: "nicht", text: null },
      ],
    );

    expect(docs.map((d) => d.datei)).toEqual(["d-skript", "d-notiz", "d-ordner", "b-nur-kern"]);
    expect(docs[0]).toMatchObject({
      datei: "d-skript",
      titel: "Vorlesungsskript",
      vaultId: "v1",
      dateiArt: "skript",
      entscheidung: "durcharbeiten",
      da: true,
      quelle: "beides",
    });
    expect(docs[1]).toMatchObject({
      datei: "d-notiz",
      titel: "Zusammenfassung.md",
      vaultId: "v1",
      dateiArt: "notiz",
      entscheidung: null,
      da: false,
    });
    expect(docs[2]).toMatchObject({
      datei: "d-ordner",
      dateiArt: "uebungsblatt",
      cortex: null,
    });
    expect(docs[3]).toMatchObject({
      datei: "b-nur-kern",
      titel: "Blatt 1",
      lernmittelArt: "blatt",
      entscheidung: "nicht",
      vaultId: null,
    });
  });

  it("matches numbered Cortex folders and uses folder only as fallback when d.cortex is unset", () => {
    const dateien = [
      {
        vaultId: "v1",
        kennung: "op-skript",
        pfad: "09-Optik/Skript.pdf",
        art: "skript",
        cortex: "09-Optik",
        herkunft: null,
        da: true,
      },
      {
        vaultId: "v1",
        kennung: "op-ordner",
        pfad: "09 - Optik/Blatt.pdf",
        art: "uebungsblatt",
        cortex: null,
        herkunft: null,
        da: true,
      },
      {
        vaultId: "v1",
        kennung: "op-umgeordnet",
        pfad: "Optik/Fremd.pdf",
        art: "skript",
        cortex: "T3",
        herkunft: null,
        da: true,
      },
      {
        vaultId: "v1",
        kennung: "op-nur-nummer",
        pfad: "09-/Leer.pdf",
        art: "notiz",
        cortex: "09-",
        herkunft: null,
        da: true,
      },
    ];
    const optikFach: FachZeile = { ...OPTIK, kurz: "OP" };
    const optikDocs = dokumenteFuerFach(
      optikFach,
      [],
      dateien,
      [{ datei: "op-skript", titel: "Optik-Skript", art: "datei", entscheidung: "durcharbeiten", text: null }],
    );
    expect(optikDocs.map((d) => d.datei)).toEqual(["op-skript", "op-ordner"]);
    expect(optikDocs[0]).toMatchObject({
      vaultId: "v1",
      dateiArt: "skript",
      entscheidung: "durcharbeiten",
      quelle: "beides",
    });

    const t3Docs = dokumenteFuerFach(T3, [], dateien, []);
    expect(t3Docs.map((d) => d.datei)).toEqual(["op-umgeordnet"]);
  });
});

describe("zeitVorschau (PA2-02)", () => {
  it("adds up budgets, falls back to the daily limit and leaves out paused subjects and nonsense", () => {
    const faecher: FachZeile[] = [
      { ...T3, id: "A", tage_bis: 14 },
      { ...T3, id: "B", tage_bis: -1 },
      { ...T3, id: "C", pausiert: true },
      { ...T3, id: "D" },
    ];
    const v = zeitVorschau({ jeTag: [120, null, 0], grenze: 60 }, faecher, { A: "1,5", B: "1", C: "2", D: "x" });
    expect(v).toEqual({
      wochenMinuten: 420,
      tageFrei: 6,
      ohneVorgabe: 0,
      jeLerntag: 70,
      verplant: 2.5,
      faecher: [
        { id: "A", lerntage: 1.5, bisPruefung: 3 },
        { id: "B", lerntage: 1, bisPruefung: null },
      ],
    });
  });

  it("knows no hours without any learning time", () => {
    expect(zeitVorschau({ jeTag: [], grenze: null }, [], {})).toMatchObject({ jeLerntag: null, ohneVorgabe: 7, tageFrei: 7 });
    expect(zeitVorschau({ jeTag: [0, 0, 0, 0, 0, 0, 0], grenze: 60 }, [], {})).toMatchObject({ jeLerntag: null, tageFrei: 0 });
  });

  it("reads learning days with comma or point, 0 to 7", () => {
    expect([lerntageVon(undefined), lerntageVon(" "), lerntageVon("0"), lerntageVon("2,5"), lerntageVon("7")]).toEqual([null, null, 0, 2.5, 7]);
    for (const falsch of ["8", "-1", "x", "1e1", "0x2"]) expect(lerntageVon(falsch)).toBeNaN();
  });

  it("puts only usable budgets and set times into the request", () => {
    const text = planAuftrag("update", [T3], { [T3.id]: "viel" }, {}, null, [], { jeTag: [90, 0], grenze: null });
    expect(text).toContain("Mo 90 min, Di frei, Mi ohne Vorgabe");
    expect(text).not.toContain("Wochen-Budget");
    expect(planAuftrag("update", [T3], {}, {}, null, [], { jeTag: [], grenze: null })).not.toContain("Lernzeit je Wochentag");
  });
});
