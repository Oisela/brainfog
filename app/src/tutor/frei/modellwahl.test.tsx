// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gefuellt } from "../../design/steckplatz";
import { GespeichertKopf, GespeichertRahmen } from "../../einstellungen/gespeichert";
import { TutorModelle } from "../TutorModelle";
import type { ArtWahl, Verbindungen, VerbindungenStand } from "../verbindungen";
import { LektionModellwahl, Modellwahl, modellwahlApi, type FreiWahl, type LektionModell } from "./modellwahl.platz";
import { freiSteuerung } from "./steuerung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const OPUS_ABO = { verbindung: "abo", modell: "claude-opus-5-5", name: "Claude Opus 5.5 · Claude-Abo" };
const SONNET_ABO = { verbindung: "abo", modell: "claude-sonnet-5-5", name: "Claude Sonnet 5.5 · Claude-Abo" };
const GEMINI = { verbindung: "g", modell: "gemini-4-argon", name: "Gemini 4 Argon (normal) · Mein Gemini" };
const WAHL: FreiWahl = {
  modelle: [OPUS_ABO, SONNET_ABO, GEMINI],
  gewaehlt: SONNET_ABO,
  vorbereiten: OPUS_ABO,
  aufwand: "medium",
  vorbereiten_aufwand: "high",
  aufwaende: ["low", "medium", "high"],
};

describe("model choice in the gear", () => {
  let root: Root;
  let box: HTMLDivElement;
  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
    vi.spyOn(freiSteuerung, "lade").mockResolvedValue();
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
  });

  const zeige = async (w: FreiWahl) => {
    vi.spyOn(modellwahlApi, "lies").mockResolvedValue(w);
    await act(async () => root.render(<Modellwahl />));
  };
  // One line per job since 3. 12.: the model, then its thinking level (each its own since 0.8.18).
  const wahlfeld = (name: string) => box.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!;
  const gespraech = () => wahlfeld("Modell fürs Gespräch");
  const vorbereiten = () => wahlfeld("Modell für die Vorbereitung");
  const stufe = () => wahlfeld("Denkstufe fürs Gespräch");
  const stufeVorbereiten = () => wahlfeld("Denkstufe für die Vorbereitung");
  const waehle = async (s: HTMLSelectElement, wert: string) => {
    await act(async () => {
      s.value = wert;
      s.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };

  it("sits in the gear slot", () => {
    expect(gefuellt("zahnrad")).toBe(true);
  });

  it("offers conversation and preparation models and the effort, and stores each pick", async () => {
    const setze = vi.spyOn(modellwahlApi, "setze").mockResolvedValue();
    const setzeVorb = vi.spyOn(modellwahlApi, "setzeVorbereiten").mockResolvedValue();
    await zeige(WAHL);
    expect([...gespraech().options].map((o) => o.text)).toEqual([OPUS_ABO.name, SONNET_ABO.name, GEMINI.name]);
    expect([...vorbereiten().options].map((o) => o.text)).toEqual([OPUS_ABO.name, SONNET_ABO.name, GEMINI.name]);
    expect([...stufe().options].map((o) => o.text)).toEqual(["Automatisch", "Niedrig", "Mittel", "Hoch"]);
    expect([...stufeVorbereiten().options].map((o) => o.text)).toEqual(["Niedrig", "Mittel", "Hoch"]);
    expect(gespraech().value).toBe(`${SONNET_ABO.verbindung}\n${SONNET_ABO.modell}`);
    expect(vorbereiten().value).toBe(`${OPUS_ABO.verbindung}\n${OPUS_ABO.modell}`);
    expect(stufe().value).toBe("medium");
    // Each job keeps its own thinking level (0.8.18, „Denkstufe getrennt“).
    expect(stufeVorbereiten().value).toBe("high");
    expect(stufeVorbereiten().disabled).toBe(false);

    await waehle(stufe(), "low");
    expect(setze).toHaveBeenLastCalledWith(SONNET_ABO, "low");
    await waehle(gespraech(), `${GEMINI.verbindung}\n${GEMINI.modell}`);
    expect(setze).toHaveBeenLastCalledWith(GEMINI, "low");
    expect(freiSteuerung.lade).toHaveBeenCalledTimes(2);

    await waehle(vorbereiten(), `${GEMINI.verbindung}\n${GEMINI.modell}`);
    expect(setzeVorb).toHaveBeenLastCalledWith(GEMINI, "high");
    await waehle(stufeVorbereiten(), "low");
    expect(setzeVorb).toHaveBeenLastCalledWith(GEMINI, "low");
    // The conversation keeps its own level.
    expect(stufe().value).toBe("low");
    expect(setze).toHaveBeenCalledTimes(2);
  });

  it("says why a pick was refused and keeps what held", async () => {
    vi.spyOn(modellwahlApi, "setze").mockRejectedValue("Diese Denkstufe gibt es nicht.");
    await zeige(WAHL);
    await waehle(stufe(), "high");
    expect(box.querySelector('[role="alert"]')?.textContent).toBe("Diese Denkstufe gibt es nicht.");
    expect(stufe().value).toBe("medium");
  });

  it("without a connection the effort waits for a model", async () => {
    await zeige({ ...WAHL, gewaehlt: null, vorbereiten: null });
    expect(gespraech().value).toBe("");
    expect(vorbereiten().value).toBe("");
    expect(stufe().disabled).toBe(true);
    expect(stufeVorbereiten().disabled).toBe(true);
  });
});

describe("LektionModellwahl persisted preparation default (UI2017)", () => {
  let root: Root;
  let box: HTMLDivElement;

  beforeEach(() => {
    box = document.createElement("div");
    document.body.append(box);
    root = createRoot(box);
    vi.spyOn(freiSteuerung, "lade").mockResolvedValue();
  });
  afterEach(() => {
    act(() => root.unmount());
    box.remove();
    vi.restoreAllMocks();
  });

  function Wirt({ onLetzte }: { onLetzte?: (m: LektionModell | null) => void }) {
    const [wert, setWert] = useState<LektionModell | null>(null);
    return (
      <LektionModellwahl
        wert={wert}
        onWahl={(m) => {
          setWert(m);
          onLetzte?.(m);
        }}
      />
    );
  }

  const feld = (name: string) => box.querySelector<HTMLSelectElement>(`select[aria-label="${name}"]`)!;
  const waehle = async (s: HTMLSelectElement, wert: string) => {
    await act(async () => {
      s.value = wert;
      s.dispatchEvent(new Event("change", { bubbles: true }));
    });
  };

  it("persists chosen preparation model and effort via setzeVorbereiten and restores on reopen", async () => {
    let aktuell: FreiWahl = { ...WAHL };
    vi.spyOn(modellwahlApi, "lies").mockImplementation(async () => aktuell);
    const setzeVorb = vi.spyOn(modellwahlApi, "setzeVorbereiten").mockImplementation(async (m, aufwand) => {
      aktuell = { ...aktuell, vorbereiten: m, vorbereiten_aufwand: aufwand };
    });
    let letzte: LektionModell | null = null;
    await act(async () => root.render(<Wirt onLetzte={(m) => (letzte = m)} />));
    expect(feld("Modell für diese Lektion").value).toBe(`${OPUS_ABO.verbindung}\n${OPUS_ABO.modell}`);
    expect(feld("Denkstufe für diese Lektion").value).toBe("high");

    await waehle(feld("Modell für diese Lektion"), `${GEMINI.verbindung}\n${GEMINI.modell}`);
    expect(setzeVorb).toHaveBeenLastCalledWith(GEMINI, "high");
    await waehle(feld("Denkstufe für diese Lektion"), "low");
    expect(setzeVorb).toHaveBeenLastCalledWith(GEMINI, "low");
    expect(letzte).toEqual({ verbindung: GEMINI.verbindung, modell: GEMINI.modell, aufwand: "low" });

    // Reopen dialog (unmount and remount fresh): persisted preparation default is pre-selected.
    act(() => root.unmount());
    root = createRoot(box);
    letzte = null;
    await act(async () => root.render(<Wirt onLetzte={(m) => (letzte = m)} />));
    expect(feld("Modell für diese Lektion").value).toBe(`${GEMINI.verbindung}\n${GEMINI.modell}`);
    expect(feld("Denkstufe für diese Lektion").value).toBe("low");
    expect(letzte).toEqual({ verbindung: GEMINI.verbindung, modell: GEMINI.modell, aufwand: "low" });
  });

  it("reports an error when persisting the preparation default fails", async () => {
    vi.spyOn(modellwahlApi, "lies").mockResolvedValue(WAHL);
    vi.spyOn(modellwahlApi, "setzeVorbereiten").mockRejectedValue("Speichern fehlgeschlagen.");
    await act(async () => root.render(<Wirt />));
    await waehle(feld("Modell für diese Lektion"), `${GEMINI.verbindung}\n${GEMINI.modell}`);
    expect(box.querySelector('[role="alert"]')?.textContent).toBe("Speichern fehlgeschlagen.");
  });

  it("reflects changes made in Settings › Tutor (TutorModelle) when reopening the dialog", async () => {
    const arten: ArtWahl[] = [
      {
        art: "claude-abo",
        name: "Claude-Abo",
        modelle: [
          { id: "claude-opus-5-5", name: "Claude Opus 5.5", hinweis: "Stark" },
          { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", hinweis: "Mittel" },
        ],
      },
      {
        art: "gemini-api",
        name: "Gemini",
        modelle: [{ id: "gemini-4-argon", name: "Gemini 4 Argon (normal)", hinweis: "Normal" }],
      },
    ];
    let daten: Verbindungen = {
      schema: "verbindungen/1",
      tutoren: { frei: "abo", vorbereiten: "abo", frei_aufwand: "medium", vorbereiten_aufwand: "high" },
      verbindungen: [
        { id: "abo", name: "Claude-Abo", art: "claude-abo", modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5" } },
        { id: "g", name: "Mein Gemini", art: "gemini-api", modelle: { normal: "gemini-4-argon", schnell: "gemini-4-argon" } },
      ],
    };
    const leseFreiWahl = (): FreiWahl => {
      const vorbId = daten.tutoren.vorbereiten ?? daten.tutoren.frei;
      const vorbVerb = daten.verbindungen.find((v) => v.id === vorbId);
      const vorb = vorbVerb ? WAHL.modelle.find((m) => m.verbindung === vorbVerb.id && m.modell === vorbVerb.modelle.normal) ?? null : null;
      return {
        ...WAHL,
        vorbereiten: vorb,
        vorbereiten_aufwand: daten.tutoren.vorbereiten_aufwand ?? "high",
      };
    };
    vi.spyOn(modellwahlApi, "lies").mockImplementation(async () => leseFreiWahl());
    vi.spyOn(modellwahlApi, "setzeVorbereiten").mockImplementation(async (m, aufwand) => {
      daten = {
        ...daten,
        verbindungen: daten.verbindungen.map((v) => (v.id === m.verbindung ? { ...v, modelle: { ...v.modelle, normal: m.modell } } : v)),
        tutoren: { ...daten.tutoren, vorbereiten: m.verbindung, vorbereiten_aufwand: aufwand },
      };
    });
    const verbindungenApi = {
      lesen: async (): Promise<VerbindungenStand> => ({ daten, arten, schluessel_da: {}, kaputt: null }),
      speichern: async (neu: Verbindungen) => {
        daten = neu;
      },
    };

    // 1. Choose Gemini / low in the lesson dialog.
    await act(async () => root.render(<Wirt />));
    await waehle(feld("Modell für diese Lektion"), `${GEMINI.verbindung}\n${GEMINI.modell}`);
    await waehle(feld("Denkstufe für diese Lektion"), "low");

    // 2. Change the default in Settings › Tutor (TutorModelle) to Opus / high.
    act(() => root.unmount());
    root = createRoot(box);
    await act(async () =>
      root.render(
        <GespeichertRahmen>
          <GespeichertKopf />
          <TutorModelle api={verbindungenApi} />
        </GespeichertRahmen>,
      ),
    );
    await waehle(feld("Standard-Modell für Lektion"), `${OPUS_ABO.verbindung}\n${OPUS_ABO.modell}`);
    await waehle(feld("Standard-Aufwand für Lektion"), "high");

    // 3. Reopening LektionModellwahl picks up the Settings › Tutor default (Opus / high).
    act(() => root.unmount());
    root = createRoot(box);
    await act(async () => root.render(<Wirt />));
    expect(feld("Modell für diese Lektion").value).toBe(`${OPUS_ABO.verbindung}\n${OPUS_ABO.modell}`);
    expect(feld("Denkstufe für diese Lektion").value).toBe("high");
  });

  it("offers 'auto' only for conversation effort, not for preparation", async () => {
    vi.spyOn(modellwahlApi, "lies").mockResolvedValue({ ...WAHL, aufwand: "auto" });
    await act(async () => root.render(<Modellwahl />));
    const gespraech = feld("Denkstufe fürs Gespräch");
    const vorb = feld("Denkstufe für die Vorbereitung");
    expect(gespraech.value).toBe("auto");
    expect([...gespraech.options].map((o) => o.value)).toEqual(["auto", "low", "medium", "high"]);
    expect([...vorb.options].map((o) => o.value)).toEqual(["low", "medium", "high"]);
  });
});
