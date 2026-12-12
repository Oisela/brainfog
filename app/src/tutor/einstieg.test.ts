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
