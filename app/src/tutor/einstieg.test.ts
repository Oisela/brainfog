// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { chat } from "../brett/chat";
import { istBrettGestoppt, lektionFenster, plan } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { freiSteuerung } from "./frei/steuerung";
import { hansKachelBus } from "./frei/hansKachelBus";
import { strukturBus } from "./strukturBus";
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
    strukturBus.schliesse();
    tutorBrett.setze(null);
    plan.leere();
    lektionFenster.leere();
    chat.setze({ satz: null, angehalten: false, halt: false, weiter: null, frage: null });
    hansKachelBus.zuruecksetzen();
  });

  afterEach(() => {
    strukturBus.schliesse();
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
    expect(strukturBus.stand()).toMatchObject({
      modus: "lektion",
      brettId: "B-ANA",
      titel: "Residuensatz",
      cortex: "Analysis III",
      kapitelIdx: 1,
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
    expect(strukturBus.stand()).toMatchObject({ modus: "uebung", brettId: "B-U1" });

    // Without an existing board, opens the real Übung starten preparation dialog (never old inline sheet).
    strukturBus.schliesse();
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
});
