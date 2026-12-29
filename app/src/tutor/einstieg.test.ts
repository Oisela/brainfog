// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { chat } from "../brett/chat";
import { istBrettGestoppt, lektionFenster, plan } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { freiSteuerung } from "./frei/steuerung";
import { hansKachelBus } from "./frei/hansKachelBus";
import { planOrt } from "../brett/planOrt";
import { oeffneGespeichertesBrett, oeffneLektionEinstieg, oeffneUebungEinstieg } from "./einstieg";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(),
  Channel: class {
    onmessage: ((m: unknown) => void) | null = null;
  },
}));

describe("H5 Einstiegswege & Verlauf-Wechsel (AT1877)", () => {
  beforeEach(() => {
    vi.mocked(invoke).mockReset();
    tutorBrett.setze(null);
    plan.leere();
    lektionFenster.leere();
    chat.setze({ satz: null, angehalten: false, halt: false, weiter: null, frage: null });
    hansKachelBus.zuruecksetzen();
  });

  afterEach(() => {
    tutorBrett.setze(null);
    plan.leere();
    lektionFenster.leere();
  });

  it("switches backend chat, clears stale messages, and resumes lesson playback when opening a saved lesson from VERLAUF (#1897)", async () => {
    // Pretend an old Optik chat and spoken sentence were visible.
    const frisch = vi.spyOn(freiSteuerung, "frisch").mockResolvedValue();
    chat.setze({ satz: "Alter Optik-Satz", angehalten: true });
    hansKachelBus.oeffne(undefined, { kontext: "tutor" });

    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "whiteboard_oeffnen") {
        return { id: "B-ANA", titel: "Residuensatz", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      if (cmd === "tutor_lektion_stand") {
        expect((args as { brett: string }).brett).toBe("B-ANA");
        return {
          plan: "P-ANA",
          ablauf: "lektion",
          fertig: false,
          selbst: false,
          abschnitte: "A-ANA",
          schritte: [
            { titel: "Polstellen", stand: "besucht", teile: [] },
            { titel: "Residuensatz", stand: "aktuell", teile: [] },
            { titel: "Anwendung", stand: "kommend", teile: [] },
          ],
        };
      }
      if (cmd === "erklaer_abschnitte") return [];
      if (cmd === "erklaer_stand") return { abschnitte: [] };
      return null;
    });

    const onGeheZu = vi.fn();
    await oeffneGespeichertesBrett({ id: "B-ANA", titel: "Residuensatz", cortex: "Analysis III" }, onGeheZu);

    expect(invoke).toHaveBeenCalledWith("whiteboard_oeffnen", { id: "B-ANA" });
    expect(frisch).toHaveBeenCalled();
    expect(onGeheZu).toHaveBeenCalledTimes(1);
    expect(tutorBrett.zustand()).toEqual({ art: "brett", brett: "B-ANA", titel: "Residuensatz" });
    expect(istBrettGestoppt("B-ANA")).toBe(false);
    expect(chat.zustand().satz).toBeNull();
    expect(chat.zustand().angehalten).toBe(false);
    expect(hansKachelBus.standFuer("tutor").offen).toBe(false);
    expect(planOrt.stand()).toMatchObject({
      modus: "lektion",
      brettId: "B-ANA",
      titel: "Residuensatz",
      cortex: "Analysis III",
      schritt: 1,
    });
    expect(plan.stand("B-ANA")?.schritte[1].stand).toBe("aktuell");
    frisch.mockRestore();
  });

  it("opens an existing Vault exercise whiteboard in StrukturArbeitsflaeche or falls back to UebungFenster (#1877)", async () => {
    const frisch = vi.spyOn(freiSteuerung, "frisch").mockResolvedValue();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [{ id: "B-U1", titel: "Blatt 3", zuletzt: "2026-12-12", cortex: "T3" }];
      if (cmd === "wb_verlauf") return [{ art: "wb_plan", ablauf: "uebung", pruefung: "P-B3" }];
      if (cmd === "whiteboard_oeffnen") {
        return { id: "B-U1", titel: "Blatt 3", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      if (cmd === "tutor_lektion_stand") {
        return {
          plan: "PL-U1",
          ablauf: "uebung",
          fertig: false,
          selbst: true,
          schritte: [{ titel: "Aufgabe 3.1", stand: "aktuell", teile: [] }],
        };
      }
      return null;
    });

    const geheZu = vi.fn();
    await oeffneUebungEinstieg({ titel: "Blatt 3 · 3.1", fachId: "F-T3", cortex: "T3", pruefung: "P-B3", nr: "3.1", geheZu });
    expect(geheZu).toHaveBeenCalledWith("tutor");
    expect(planOrt.stand()).toMatchObject({ modus: "uebung", brettId: "B-U1" });

    // Without an existing board, opens the real Übung starten preparation dialog (never old inline sheet).
    tutorBrett.setze(null);
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter_liste") return [];
      return null;
    });
    await oeffneUebungEinstieg({ titel: "Blatt 9 · 1a", fachId: "F-OP", cortex: "Optik", pruefung: "P-B9", nr: "1a", geheZu });
    expect(lektionFenster.zustand()).toMatchObject({ uebung: true, cortex: "Optik", aufgabe: "1a" });
    frisch.mockRestore();
  });

  it("pre-selects the planned exercise sheet even with duplicate filenames across subjects, subpath links, part links, vault PDFs, past exams, or missing links (FB2522)", async () => {
    // 1) Duplicate filename "Blatt 5.pdf" in two Cortexes: disambiguated by subject Cortex/title.
    vi.mocked(invoke).mockImplementation(async (cmd: string, args?: unknown) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") {
        return [{ id: "P-B5", titel: "Blatt 5", fach: "F-T3", link: "Blatt 5.pdf", teile: [] }];
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-T3-B5", pfad: "09-Theoretische Physik III/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "09-Theoretische Physik III", herkunft: null, da: true },
            { kennung: "D-T4-B5", pfad: "10-Theoretische Physik IV/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "10-Theoretische Physik IV", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["09-Theoretische Physik III", "10-Theoretische Physik IV"],
          verschieben: [],
        };
      }
      void args;
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Blatt 5 · 5.1",
      fachId: "F-T3",
      cortex: "T3",
      fachTitel: "Theoretische Physik III",
      pruefung: "P-B5",
      nr: "5.1",
    });
    expect(lektionFenster.zustand()).toMatchObject({
      uebung: true,
      cortex: "T3",
      datei: "D-T3-B5",
      pruefung: "P-B5",
      aufgabe: "5.1",
    });

    // 2) Subpath link without Cortex prefix + link only on the matching part.
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") {
        return [
          {
            id: "P-B5",
            titel: "Blatt 5",
            fach: "F-T3",
            link: null,
            teile: [{ nr: "5.1", link: "Übungen/Blatt 5.pdf#page=1" }],
          },
        ];
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-T3-B5", pfad: "09-Theoretische Physik III/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "09-Theoretische Physik III", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["09-Theoretische Physik III"],
          verschieben: [],
        };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Blatt 5 · 5.1",
      fachId: "F-T3",
      cortex: "T3",
      fachTitel: "Theoretische Physik III",
      pruefung: "P-B5",
      nr: "5.1",
    });
    expect(lektionFenster.zustand()).toMatchObject({ datei: "D-T3-B5", aufgabe: "5.1", pruefung: "P-B5" });

    // 3) No link on sheet at all: resolves uniquely by sheet number inside the subject's Cortex (ignoring solutions).
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") {
        return [{ id: "P-B5", titel: "Übungsblatt 5", fach: "F-T3", link: null, teile: [{ nr: "5.1", link: null }] }];
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-T3-B4", pfad: "T3/Übungsblatt 4.pdf", art: "uebungsblatt", cortex: "T3", herkunft: null, da: true },
            { kennung: "D-T3-B5", pfad: "T3/Übungsblatt 05.pdf", art: "uebungsblatt", cortex: "T3", herkunft: null, da: true },
            { kennung: "D-T3-B5-LOES", pfad: "T3/Übungsblatt 05 Lösung.pdf", art: "sonstiges", cortex: "T3", herkunft: null, da: true },
            { kennung: "D-T3-B15", pfad: "T3/Übungsblatt 15.pdf", art: "uebungsblatt", cortex: "T3", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["T3"],
          verschieben: [],
        };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Aufgabe 5.1",
      fachId: "F-T3",
      cortex: "T3",
      pruefung: "P-B5",
      nr: "5.1",
    });
    expect(lektionFenster.zustand()).toMatchObject({ datei: "D-T3-B5", aufgabe: "5.1", pruefung: "P-B5" });

    // 4) Past exam (not in blaetter, found via altpruefungen) and vault PDF fallback via pdf_stand.
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") return [];
      if (cmd === "altpruefungen") {
        return { pruefungen: [{ id: "P-ALT", titel: "Klausur 2025", link: "klausur-2025.pdf", teilaufgaben: [{ nr: "2" }] }] };
      }
      if (cmd === "dateien_vaults") return [];
      if (cmd === "pdf_stand") return { datei: "klausur-2025.pdf", seite: 1, vorhanden: true, ordner: null, hinweis: null };
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Klausur 2025 · 2",
      fachId: "F-T3",
      cortex: "T3",
      pruefung: "P-ALT",
      nr: "2",
    });
    expect(lektionFenster.zustand()).toMatchObject({ datei: "klausur-2025.pdf", aufgabe: "2", pruefung: "P-ALT" });

    // 5) Direct file ID from plan posten is passed through without extra lookups.
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Blatt 5 · 5.1",
      fachId: "F-T3",
      cortex: "T3",
      datei: "D-PLAN-B5",
      nr: "5.1",
    });
    expect(lektionFenster.zustand()).toMatchObject({ uebung: true, cortex: "T3", datei: "D-PLAN-B5", aufgabe: "5.1" });

    // 6) Never falsely matches unrelated words like "Abb5.pdf" or steals another subject's file when ambiguous.
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") {
        return [{ id: "P-B5", titel: "Blatt 5", fach: "F-T5", link: "Blatt 5.pdf", teile: [] }];
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-T3-B5", pfad: "T3/Blatt 5.pdf", art: "uebungsblatt", cortex: "T3", herkunft: null, da: true },
            { kennung: "D-T4-B5", pfad: "T4/Blatt 5.pdf", art: null, cortex: "T4", herkunft: null, da: true },
            { kennung: "D-T5-ABB", pfad: "T5/Abb5.pdf", art: null, cortex: "T5", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["T3", "T4", "T5"],
          verschieben: [],
        };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Blatt 5 · 5.1",
      fachId: "F-T5",
      cortex: "T5",
      pruefung: "P-B5",
      nr: "5.1",
    });
    expect(lektionFenster.zustand()?.datei).toBeUndefined();
  });

  it("distinguishes roman-numeral and prefix courses, skips solutions/non-sheet files/held-back exams, and reuses existing boards (FB2522 review)", async () => {
    // 1) Muss 1: "Theoretische Physik I" must match I and never confuse I with II/III.
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") {
        return [{ id: "P-T1-B5", titel: "Blatt 5", fach: "F-T1", link: "Blatt 5.pdf", teile: [] }];
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-T1-B5", pfad: "07-Theoretische Physik I/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "07-Theoretische Physik I", herkunft: null, da: true },
            { kennung: "D-T2-B5", pfad: "08-Theoretische Physik II/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "08-Theoretische Physik II", herkunft: null, da: true },
            { kennung: "D-T3-B5", pfad: "09-Theoretische Physik III/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "09-Theoretische Physik III", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["07-Theoretische Physik I", "08-Theoretische Physik II", "09-Theoretische Physik III"],
          verschieben: [],
        };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Blatt 5 · 5.1",
      fachId: "F-T1",
      cortex: "T1",
      fachTitel: "Theoretische Physik I",
      pruefung: "P-T1-B5",
      nr: "5.1",
    });
    expect(lektionFenster.zustand()).toMatchObject({ datei: "D-T1-B5", pruefung: "P-T1-B5" });

    // 1b) Muss 1: If Blatt 5.pdf is missing in I and only exists in II (or T1 has Skript.pdf and Blatt 5.pdf is only in T2),
    // never steal the other subject's sheet — even when pdf_stand realistically reports global availability.
    for (const link of [null, "Blatt 5.pdf"]) {
      lektionFenster.leere();
      vi.mocked(invoke).mockImplementation(async (cmd: string) => {
        if (cmd === "whiteboards_liste") return [];
        if (cmd === "blaetter") {
          return [{ id: "P-T1-B5", titel: "Blatt 5", fach: "F-T1", link, teile: [] }];
        }
        if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
        if (cmd === "dateien_baum") {
          return {
            dateien: [
              { kennung: "D-T2-B5", pfad: "08-Theoretische Physik II/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "08-Theoretische Physik II", herkunft: null, da: true },
            ],
            ordner: [],
            cortex: ["08-Theoretische Physik II"],
            verschieben: [],
          };
        }
        if (cmd === "pdf_stand") {
          return { datei: "Blatt 5.pdf", seite: null, vorhanden: true, ordner: null, hinweis: null };
        }
        return null;
      });
      await oeffneUebungEinstieg({
        titel: "Blatt 5 · 5.1",
        fachId: "F-T1",
        cortex: "T1",
        fachTitel: "Theoretische Physik I",
        pruefung: "P-T1-B5",
        nr: "5.1",
      });
      expect(lektionFenster.zustand()?.datei).toBeUndefined();
    }

    // 1b-ii) Muss 1: T1 has Skript.pdf in its own Cortex, Blatt 5.pdf only exists in T2/, pdf_stand reports global hit.
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") {
        return [{ id: "P-T1-B5", titel: "Blatt 5", fach: "F-T1", link: "Blatt 5.pdf", teile: [] }];
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-T1-SKRIPT", pfad: "T1/Skript.pdf", art: "skript", cortex: "T1", herkunft: null, da: true },
            { kennung: "D-T2-B5", pfad: "T2/Blatt 5.pdf", art: "uebungsblatt", cortex: "T2", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["T1", "T2"],
          verschieben: [],
        };
      }
      if (cmd === "pdf_stand") {
        return { datei: "Blatt 5.pdf", seite: null, vorhanden: true, ordner: null, hinweis: null };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Blatt 5 · 5.1",
      fachId: "F-T1",
      cortex: "T1",
      pruefung: "P-T1-B5",
      nr: "5.1",
    });
    expect(lektionFenster.zustand()?.datei).toBeUndefined();

    // 1d) Soll 2: Short follow-up course codes (T3/T4, EX1/EX2, Ana1/Ana2) are separated even without an own Cortex folder,
    // while unrelated folder names (ED -> Elektrodynamik) remain allowed.
    for (const [cortex, fremd] of [
      ["T3", "T4"],
      ["EX1", "EX2"],
      ["Ana1", "Ana2"],
    ] as const) {
      lektionFenster.leere();
      vi.mocked(invoke).mockImplementation(async (cmd: string) => {
        if (cmd === "whiteboards_liste") return [];
        if (cmd === "blaetter") {
          return [{ id: `P-${cortex}-B5`, titel: "Blatt 5", fach: `F-${cortex}`, link: "Blatt 5.pdf", teile: [] }];
        }
        if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
        if (cmd === "dateien_baum") {
          return {
            dateien: [
              { kennung: `D-${fremd}-B5`, pfad: `${fremd}/Übungen/Blatt 5.pdf`, art: "uebungsblatt", cortex: fremd, herkunft: null, da: true },
            ],
            ordner: [],
            cortex: [fremd],
            verschieben: [],
          };
        }
        if (cmd === "pdf_stand") {
          return { datei: "Blatt 5.pdf", seite: null, vorhanden: true, ordner: null, hinweis: null };
        }
        return null;
      });
      await oeffneUebungEinstieg({
        titel: "Blatt 5 · 5.1",
        fachId: `F-${cortex}`,
        cortex,
        pruefung: `P-${cortex}-B5`,
        nr: "5.1",
      });
      expect(lektionFenster.zustand()?.datei).toBeUndefined();
    }

    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") {
        return [{ id: "P-ED-B5", titel: "Blatt 5", fach: "F-ED", link: "Blatt 5.pdf", teile: [] }];
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-ED-B5", pfad: "Elektrodynamik/Übungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "Elektrodynamik", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["Elektrodynamik"],
          verschieben: [],
        };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Blatt 5 · 5.1",
      fachId: "F-ED",
      cortex: "ED",
      pruefung: "P-ED-B5",
      nr: "5.1",
    });
    expect(lektionFenster.zustand()).toMatchObject({ datei: "D-ED-B5", pruefung: "P-ED-B5" });

    // 1c) Muss 1: "Physik" must not match "Physik II", and exact match wins over qualified prefix.
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") {
        return [{ id: "P-P-B5", titel: "Blatt 5", fach: "F-P", link: null, teile: [] }];
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-P2-B5", pfad: "Physik II/Blatt 5.pdf", art: "uebungsblatt", cortex: "Physik II", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["Physik II"],
          verschieben: [],
        };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Blatt 5",
      fachId: "F-P",
      cortex: "Physik",
      fachTitel: "Physik",
      pruefung: "P-P-B5",
    });
    expect(lektionFenster.zustand()?.datei).toBeUndefined();

    // 2) Muss 3: Past exam without link and nr "2.1" must never fall back to "Blatt 2.pdf".
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") return [];
      if (cmd === "altpruefungen") {
        return {
          pruefungen: [{ id: "P-KL-25", titel: "Klausur 2025", art: "pruefung", unberuehrt: false, link: null, teilaufgaben: [{ nr: "2.1" }] }],
        };
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-T3-B2", pfad: "T3/Blatt 2.pdf", art: "uebungsblatt", cortex: "T3", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["T3"],
          verschieben: [],
        };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Klausur 2025 · 2.1",
      fachId: "F-T3",
      cortex: "T3",
      pruefung: "P-KL-25",
      nr: "2.1",
    });
    expect(lektionFenster.zustand()?.datei).toBeUndefined();

    // 3) Muss 3: Solution folders (T3/Lösungen/Blatt 5.pdf) and B<nr>/UE<nr> files must never be pre-selected as exercise sheets.
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") {
        return [{ id: "P-B5", titel: "Blatt 5", fach: "F-T3", link: null, teile: [] }];
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-LOES", pfad: "T3/Lösungen/Blatt 5.pdf", art: "uebungsblatt", cortex: "T3", herkunft: null, da: true },
            { kennung: "D-SOL", pfad: "T3/Solutions/Blatt 5.pdf", art: "uebungsblatt", cortex: "T3", herkunft: null, da: true },
            { kennung: "D-B5-TEIL", pfad: "T3/Teil B5.pdf", art: "skript", cortex: "T3", herkunft: null, da: true },
            { kennung: "D-UE5", pfad: "T3/UE 5.pdf", art: "sonstiges", cortex: "T3", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["T3"],
          verschieben: [],
        };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Blatt 5 · 5.1",
      fachId: "F-T3",
      cortex: "T3",
      pruefung: "P-B5",
      nr: "5.1",
    });
    expect(lektionFenster.zustand()?.datei).toBeUndefined();

    // 4) Soll 4: Held-back past exam (unberuehrt: true) must never pre-select its PDF from the Datei-Vault.
    lektionFenster.leere();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      if (cmd === "blaetter") return [];
      if (cmd === "altpruefungen") {
        return {
          pruefungen: [{ id: "P-GEHEIM", titel: "Klausur 2025", art: "pruefung", unberuehrt: true, link: "Klausur 2025.pdf", teilaufgaben: null }],
        };
      }
      if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
      if (cmd === "dateien_baum") {
        return {
          dateien: [
            { kennung: "D-GEHEIM", pfad: "T3/Klausur 2025.pdf", art: "altpruefung", cortex: "T3", herkunft: null, da: true },
          ],
          ordner: [],
          cortex: ["T3"],
          verschieben: [],
        };
      }
      return null;
    });
    await oeffneUebungEinstieg({
      titel: "Klausur 2025",
      fachId: "F-T3",
      cortex: "T3",
      pruefung: "P-GEHEIM",
    });
    expect(lektionFenster.zustand()?.datei).toBeUndefined();

    // 5) Soll 6: Existing board is opened when started with opts.datei (no pruefung) OR for older boards without wb_plan.pruefung.
    const frisch = vi.spyOn(freiSteuerung, "frisch").mockResolvedValue();
    try {
      const geheZu = vi.fn();
      vi.mocked(invoke).mockImplementation(async (cmd: string) => {
        if (cmd === "whiteboards_liste") return [{ id: "B-DATEI", titel: "Blatt 5", zuletzt: "2026-12-12", cortex: "T3" }];
        if (cmd === "wb_verlauf") return [{ art: "wb_plan", ablauf: "uebung", quellen: [{ datei: "D-T3-B5" }] }];
        if (cmd === "whiteboard_oeffnen") {
          return { id: "B-DATEI", titel: "Blatt 5", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
        }
        if (cmd === "tutor_lektion_stand") {
          return { plan: "PL-1", ablauf: "uebung", fertig: false, selbst: true, schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }] };
        }
        return null;
      });
      await oeffneUebungEinstieg({ titel: "Blatt 5 · 5.1", fachId: "F-T3", cortex: "T3", datei: "D-T3-B5", geheZu });
      expect(geheZu).toHaveBeenCalledWith("tutor");
      expect(planOrt.stand()).toMatchObject({ modus: "uebung", brettId: "B-DATEI" });

      // Older board without wb_plan.pruefung is also found after resolving datei from pruefung.
      tutorBrett.setze(null);
      geheZu.mockClear();
      vi.mocked(invoke).mockImplementation(async (cmd: string) => {
        if (cmd === "whiteboards_liste") return [{ id: "B-ALT", titel: "Blatt 5", zuletzt: "2026-12-10", cortex: "T3" }];
        if (cmd === "wb_verlauf") return [{ art: "wb_plan", ablauf: "uebung", quellen: [{ datei: "D-T3-B5" }] }];
        if (cmd === "blaetter") return [{ id: "P-B5", titel: "Blatt 5", fach: "F-T3", link: "Blatt 5.pdf", teile: [] }];
        if (cmd === "dateien_vaults") return [{ id: "V1", name: "Uni", pfad: "/uni" }];
        if (cmd === "dateien_baum") {
          return {
            dateien: [{ kennung: "D-T3-B5", pfad: "T3/Blatt 5.pdf", art: "uebungsblatt", cortex: "T3", herkunft: null, da: true }],
            ordner: [],
            cortex: ["T3"],
            verschieben: [],
          };
        }
        if (cmd === "whiteboard_oeffnen") {
          return { id: "B-ALT", titel: "Blatt 5", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
        }
        if (cmd === "tutor_lektion_stand") {
          return { plan: "PL-2", ablauf: "uebung", fertig: false, selbst: true, schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }] };
        }
        return null;
      });
      await oeffneUebungEinstieg({ titel: "Blatt 5 · 5.1", fachId: "F-T3", cortex: "T3", pruefung: "P-B5", nr: "5.1", geheZu });
      expect(geheZu).toHaveBeenCalledWith("tutor");
      expect(planOrt.stand()).toMatchObject({ modus: "uebung", brettId: "B-ALT" });
    } finally {
      frisch.mockRestore();
    }
  });

  it("opens an existing Vault lesson whiteboard in StrukturArbeitsflaeche or falls back to LektionFenster (#1877)", async () => {
    const frisch = vi.spyOn(freiSteuerung, "frisch").mockResolvedValue();
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboards_liste") return [];
      return null;
    });

    const geheZu = vi.fn();
    await oeffneLektionEinstieg({ titel: "Energiefluktuationen", cortex: "T3", thema: "TH-E", geheZu });
    expect(lektionFenster.zustand()).toMatchObject({ cortex: "T3", was: "Energiefluktuationen" });
    expect(lektionFenster.zustand()?.uebung).toBeFalsy();
    frisch.mockRestore();
  });

  it("keeps an open wb_frage for the reopened board when freiSteuerung.frisch() runs during oeffneGespeichertesBrett (#3079)", async () => {
    const offeneFrage = {
      brett: "B-F",
      frage: "F1",
      form: "kontrollfrage",
      text: "Welche Gleichung gilt?",
      optionen: [{ text: "Gauß" }, { text: "Ohm" }],
    };
    const fremdeFrage = { ...offeneFrage, brett: "B-ALT", frage: "F-ALT" };

    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "whiteboard_oeffnen") {
        // Simulate BrettFenster resolving wb_verlauf before freiSteuerung.frisch() finishes.
        chat.setze({ frage: offeneFrage });
        return { id: "B-F", titel: "Elektrostatik", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
      }
      if (cmd === "tutor_frei_stand") return { bereit: true, grund: null, budget: null, verlauf: [], laeuft: false };
      if (cmd === "tutor_lektion_stand") return null;
      return null;
    });

    // Opening B-F while B-ALT had an open question clears B-ALT and preserves B-F's question after frisch().
    chat.setze({ frage: fremdeFrage });
    await oeffneGespeichertesBrett({ id: "B-F", titel: "Elektrostatik", cortex: "T3" });
    expect(chat.zustand().frage).toEqual(offeneFrage);

    // Reopening the already-open board B-F must not wipe its own open question either.
    await oeffneGespeichertesBrett({ id: "B-F", titel: "Elektrostatik", cortex: "T3" });
    expect(chat.zustand().frage).toEqual(offeneFrage);
  });

  it("starts step 1 via planWeiter when opening a saved exercise board that has not begun yet (VF-09)", async () => {
    const frisch = vi.spyOn(freiSteuerung, "frisch").mockResolvedValue();
    const frage = vi.spyOn(freiSteuerung, "frage").mockResolvedValue(true);
    try {
      vi.mocked(invoke).mockImplementation(async (cmd: string) => {
        if (cmd === "whiteboard_oeffnen") {
          return { id: "B-U-NEU", titel: "Blatt 4", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
        }
        if (cmd === "tutor_lektion_stand") {
          return {
            plan: "P-U-NEU",
            ablauf: "uebung",
            fertig: false,
            selbst: true,
            schritte: [{ titel: "Aufgabe 1", stand: "kommend", teile: [] }],
          };
        }
        return null;
      });

      await oeffneGespeichertesBrett({ id: "B-U-NEU", titel: "Blatt 4", cortex: "T3" });
      await vi.waitFor(() => expect(frage).toHaveBeenCalledTimes(1));

      // Already-started or finished exercise boards must not trigger planWeiter again.
      frage.mockClear();
      vi.mocked(invoke).mockImplementation(async (cmd: string) => {
        if (cmd === "whiteboard_oeffnen") {
          return { id: "B-U-AKT", titel: "Blatt 5", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
        }
        if (cmd === "tutor_lektion_stand") {
          return {
            plan: "P-U-AKT",
            ablauf: "uebung",
            fertig: false,
            selbst: true,
            schritte: [{ titel: "Aufgabe 1", stand: "aktuell", teile: [] }],
          };
        }
        return null;
      });
      await oeffneGespeichertesBrett({ id: "B-U-AKT", titel: "Blatt 5", cortex: "T3" });
      await new Promise((r) => setTimeout(r, 0));
      expect(frage).not.toHaveBeenCalled();
    } finally {
      frage.mockRestore();
      frisch.mockRestore();
    }
  });
});
