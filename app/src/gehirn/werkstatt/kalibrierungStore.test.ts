// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const invokeMock = vi.fn();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (...args: unknown[]) => invokeMock(...args),
}));

import {
  eindeutigerVorlagenKey,
  ladeG2Kalibrierung,
  ladeG2VorlageHtml,
  speichereG2Kalibrierung,
  speichereG2VorlageHtml,
  speichereNeueVorlage,
  speicherePersoenlichAb,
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

    invokeMock
      .mockResolvedValueOnce({ version: 1, eintraege: {}, neueVorlagen: [] })
      .mockResolvedValueOnce("cortex/g2-kalibrierung.json");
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

  it("generates collision-free keys against built-in and existing custom templates", () => {
    const belegt = new Set(["geometrie-schnitt", "geometrie-schnitt-2"]);
    expect(eindeutigerVorlagenKey("Geometrie Schnitt", new Set(["geometrie-schnitt"]))).toBe("geometrie-schnitt-2");
    expect(eindeutigerVorlagenKey("Geometrie Schnitt", belegt)).toBe("geometrie-schnitt-3");
    expect(eindeutigerVorlagenKey("Feynman-Diagramm", belegt)).toBe("feynman-diagramm");
  });

  it("merges delayed IPC load with locally created templates instead of dropping them", async () => {
    tauriWindow.__TAURI_INTERNALS__ = {};
    let resolveLaden!: (wert: unknown) => void;
    invokeMock.mockImplementationOnce(
      () =>
        new Promise((res) => {
          resolveLaden = res;
        }),
    );
    const ladePromise = ladeG2Kalibrierung();

    invokeMock
      .mockResolvedValueOnce({ version: 1, eintraege: {}, neueVorlagen: [] })
      .mockResolvedValueOnce("cortex/g2-kalibrierung.json");
    await speichereNeueVorlage({
      key: "lokal-neu",
      titel: "Lokal Neu",
      gruppe: "3D & Simulation",
      untertypen: [],
      beschreibung: "Während IPC angelegt",
      erstelltAm: "2026-12-10T12:05:00.000Z",
    });

    resolveLaden({
      version: 1,
      eintraege: {},
      neueVorlagen: [
        {
          key: "vault-alt",
          titel: "Vault Alt",
          gruppe: "Geometrie & Strahlen",
          untertypen: [],
          beschreibung: "Aus Vault",
          erstelltAm: "2026-12-10T11:00:00.000Z",
        },
      ],
    });

    const erg = await ladePromise;
    expect(erg.neueVorlagen?.map((v) => v.key)).toEqual(["vault-alt", "lokal-neu"]);
  });

  it("preserves existing backend calibrations when saving with empty localStorage", async () => {
    tauriWindow.__TAURI_INTERNALS__ = {};
    localStorage.clear();

    invokeMock
      .mockResolvedValueOnce({
        version: 1,
        eintraege: {
          "welle-phase": {
            vorlageKey: "welle-phase",
            titel: "Welle",
            gewinnerVariante: "B",
            gewinnerTitel: "Variante B",
            confidence: 90,
            runde: 1,
            codeFixNoetig: false,
            feedback: "Alt",
            stammbaum: [],
            gespeichertAm: "2026-12-01T10:00:00.000Z",
          },
        },
        neueVorlagen: [],
      })
      .mockResolvedValueOnce("cortex/g2-kalibrierung.json");

    const res = await speichereG2Kalibrierung({
      vorlageKey: "geometrie-schnitt",
      titel: "Brewster",
      gewinnerVariante: "B",
      gewinnerTitel: "Variante B",
      confidence: 80,
      runde: 1,
      codeFixNoetig: false,
      feedback: "Neu",
      stammbaum: [],
      gespeichertAm: "2026-12-13T18:45:00.000Z",
    });

    expect(res.repoGespeichert).toBe(true);
    expect(Object.keys(res.daten.eintraege).sort()).toEqual(["geometrie-schnitt", "welle-phase"]);
  });

  it("preserves existing backend personal A/B entries when saving with empty localStorage", async () => {
    tauriWindow.__TAURI_INTERNALS__ = {};
    localStorage.clear();

    const alt = {
      titel: "Alt",
      text: "Vorher",
      variante: "A" as const,
      modell: "m1",
      confidence: 80,
      feedback: "Gut",
      gespeichertAm: "2026-12-01T10:00:00.000Z",
    };
    const neu = {
      titel: "Neu",
      text: "Jetzt",
      variante: "B" as const,
      modell: "m2",
      confidence: 90,
      feedback: "Besser",
      gespeichertAm: "2026-12-13T18:45:00.000Z",
    };
    invokeMock
      .mockResolvedValueOnce({ version: 1, eintraege: [alt] })
      .mockResolvedValueOnce("cortex/g3-ab-praeferenzen.json");

    const res = await speicherePersoenlichAb(neu);
    expect(res).toEqual({ vaultGespeichert: true, pfad: "cortex/g3-ab-praeferenzen.json" });
    expect(invokeMock).toHaveBeenNthCalledWith(1, "ab_persoenlich_laden");
    expect(invokeMock).toHaveBeenNthCalledWith(2, "ab_persoenlich_speichern", {
      daten: { version: 1, eintraege: [neu, alt] },
    });
  });

  it("persists optional understanding-check fields in G2 and G3 entries", async () => {
    const g2 = await speichereG2Kalibrierung({
      vorlageKey: "herleitung-fluss",
      titel: "Residuum",
      gewinnerVariante: "B",
      gewinnerTitel: "Ziel oben + 3 Schritte",
      confidence: 60,
      runde: 1,
      codeFixNoetig: false,
      feedback: "Schritt 2 verdeutlichen",
      stammbaum: [],
      gespeichertAm: "2026-12-30T10:00:00.000Z",
      prueffrage: "Bestimme das Residuum am Pol 2. Ordnung",
      verstaendnis: "teilweise",
      wussteSchon: false,
      luecken: ["rechenbruecke_fehlt", "grafik_unklar"],
    });
    expect(g2.daten.eintraege["herleitung-fluss"]?.verstaendnis).toBe("teilweise");
    expect(g2.daten.eintraege["herleitung-fluss"]?.luecken).toEqual(["rechenbruecke_fehlt", "grafik_unklar"]);

    tauriWindow.__TAURI_INTERNALS__ = {};
    invokeMock.mockClear();
    invokeMock
      .mockResolvedValueOnce({ version: 1, eintraege: [] })
      .mockResolvedValueOnce("cortex/g3-ab-praeferenzen.json");
    const g3Eintrag = {
      titel: "Herleitungen: Konkret zuerst",
      text: "Erst m=2 zeigen",
      variante: "A" as const,
      modell: "claude",
      confidence: 80,
      feedback: "",
      gespeichertAm: "2026-12-30T10:05:00.000Z",
      prueffrage: "Berechne Res(e^z/(z-1)^2, 1)",
      verstaendnis: "geloest" as const,
      wussteSchon: true,
    };
    const res = await speicherePersoenlichAb(g3Eintrag);
    expect(res.vaultGespeichert).toBe(true);
    expect(invokeMock).toHaveBeenNthCalledWith(2, "ab_persoenlich_speichern", {
      daten: { version: 1, eintraege: [g3Eintrag] },
    });
  });

  it("persists hinweis and tempo mini-test signals with model ID", async () => {
    tauriWindow.__TAURI_INTERNALS__ = {};
    invokeMock.mockClear();
    invokeMock
      .mockResolvedValueOnce({ version: 1, eintraege: [] })
      .mockResolvedValueOnce("cortex/g3-ab-praeferenzen.json");

    const hinweis = {
      titel: "Übungs-Hinweise (Anti-Spoiler)",
      text: "Strikter Anti-Spoiler bei Übungen.",
      variante: "B" as const,
      modell: "claude-sonnet-4",
      confidence: 80,
      feedback: "Nur Ansatz zeigen",
      gespeichertAm: "2027-01-02T10:00:00.000Z",
      test_art: "hinweis" as const,
      urteil: "spoiler" as const,
    };
    const res = await speicherePersoenlichAb(hinweis);
    expect(res.vaultGespeichert).toBe(true);
    expect(invokeMock).toHaveBeenNthCalledWith(2, "ab_persoenlich_speichern", {
      daten: { version: 1, eintraege: [hinweis] },
    });
  });
});

