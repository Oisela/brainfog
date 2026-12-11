// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  ladeG2Kalibrierung,
  ladeG2VorlageHtml,
  speichereG2Kalibrierung,
  speichereG2VorlageHtml,
  speichereNeueVorlage,
  vorlageWunschZuGrundtyp,
} from "./kalibrierungStore";

const tauriWindow = window as unknown as Record<string, unknown>;

describe("kalibrierungStore", () => {
  beforeEach(() => {
    invokeMock.mockReset();
    localStorage.clear();
    delete tauriWindow.__TAURI_INTERNALS__;
  });

  afterEach(() => {
    delete tauriWindow.__TAURI_INTERNALS__;
  });

  it("falls back cleanly without Tauri backend", async () => {
    expect(await ladeG2VorlageHtml("geometrie-schnitt")).toBeNull();
    expect(await speichereG2VorlageHtml("geometrie-schnitt", "<div>A</div>")).toEqual({
      gespeichert: false,
    });
    const gespeichert = await speichereG2Kalibrierung({
      vorlageKey: "geometrie-schnitt",
      titel: "Brewster",
      gewinnerVariante: "B",
      gewinnerTitel: "Variante B",
      confidence: 80,
      runde: 1,
      codeFixNoetig: false,
      feedback: "Klar",
      stammbaum: [],
      gespeichertAm: "2026-12-10T10:00:00.000Z",
    });
    expect(gespeichert.repoGespeichert).toBe(false);
    const geladen = await ladeG2Kalibrierung();
    expect(geladen.eintraege["geometrie-schnitt"]?.gewinnerVariante).toBe("B");
    expect(invokeMock).not.toHaveBeenCalled();
  });

  it("uses Tauri commands for G2 calibration and templates when backend is present", async () => {
    tauriWindow.__TAURI_INTERNALS__ = {};

    invokeMock.mockResolvedValueOnce("<div>gespeichert</div>");
    expect(await ladeG2VorlageHtml("geometrie-schnitt")).toBe("<div>gespeichert</div>");
    expect(invokeMock).toHaveBeenLastCalledWith("g2_vorlage_laden", {
      key: "geometrie-schnitt",
    });

    invokeMock.mockResolvedValueOnce("cortex/g2-vorlagen/geometrie-schnitt.html");
    expect(await speichereG2VorlageHtml("geometrie-schnitt", "<div>neu</div>")).toEqual({
      gespeichert: true,
      pfad: "cortex/g2-vorlagen/geometrie-schnitt.html",
    });
    expect(invokeMock).toHaveBeenLastCalledWith("g2_vorlage_speichern", {
      key: "geometrie-schnitt",
      html: "<div>neu</div>",
    });

    invokeMock.mockResolvedValueOnce("cortex/g2-kalibrierung.json");
    const erg = await speichereNeueVorlage({
      key: "eigene-kachel",
      titel: "Eigene Kachel",
      gruppe: "Optik",
      untertypen: ["Strahl"],
      beschreibung: "Test",
      erstelltAm: "2026-12-10T10:00:00.000Z",
    });
    expect(erg.repoGespeichert).toBe(true);
    expect(invokeMock).toHaveBeenLastCalledWith("g2_kalibrierung_speichern", {
      daten: erg.daten,
    });

    invokeMock.mockResolvedValueOnce({
      version: 1,
      eintraege: {
        "welle-phase": {
          vorlageKey: "welle-phase",
          titel: "Welle",
          gewinnerVariante: "A",
          gewinnerTitel: "Variante A",
          confidence: 90,
          runde: 2,
          codeFixNoetig: false,
          feedback: "Passt",
          stammbaum: [],
          gespeichertAm: "2026-12-10T11:00:00.000Z",
        },
      },
      neueVorlagen: [],
    });
    const geladen = await ladeG2Kalibrierung();
    expect(geladen.eintraege["welle-phase"]?.confidence).toBe(90);
    expect(invokeMock).toHaveBeenLastCalledWith("g2_kalibrierung_laden");
  });

  it("converts persisted VorlageWunsch into VorlageGrundtyp with group fallback", () => {
    const bekannt = vorlageWunschZuGrundtyp({
      key: "orbital-3d",
      titel: "Orbital 3D",
      gruppe: "Geometrie & Strahlen",
      untertypen: ["s-Orbital", "p-Orbital"],
      beschreibung: "Zeigt Atomorbitale",
      erstelltAm: "2026-12-10T12:00:00.000Z",
    });
    expect(bekannt.gruppe).toBe("Geometrie & Strahlen");
    expect(bekannt.untertypen).toEqual(["s-Orbital", "p-Orbital"]);
    expect(bekannt.stichwoerter).toContain("s-orbital");

    const fallback = vorlageWunschZuGrundtyp({
      key: "unbekannt",
      titel: "Unbekannt",
      gruppe: "AlteGruppe",
      untertypen: [],
      beschreibung: "",
      erstelltAm: "2026-12-10T12:00:00.000Z",
    });
    expect(fallback.gruppe).toBe("3D & Simulation");
    expect(fallback.untertypen).toBeUndefined();
  });
});
