// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { AbschlussCheck, ErwartungsHinweis } from "./AbschlussCheck";
import { DiagnoseFeedback } from "./DiagnoseFeedback";
import {
  DIAGNOSE_CHIPS,
  ONBOARDING_HINWEIS_TEXT,
  PASSUNG_OPTIONEN,
  erzeugeTransferFrage,
  freieNachrichtId,
  istOnboardingHinweisGesehen,
  schliesseOnboardingHinweis,
  type AbschlussSignal,
  type DiagnoseEintrag,
} from "./didaktikFeedback";
import { NavigationKontext, type Navigation } from "../layout/navigation";
import { plan } from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { HansLeiste } from "./frei/HansLeiste";
import { freiSteuerung, FreiSteuerung, type FreiZustand } from "./frei/steuerung";
import type { FreiApi } from "./frei/api";
import { FreiPanel } from "./frei/FreiPanel";
import { Sitzung } from "./gefuehrt/Sitzung";
import { GefuehrtSteuerung, type GefuehrtZustand } from "./gefuehrt/steuerung";
import type { GefuehrtApi, SitzungsAnsicht } from "./gefuehrt/api";
import { TutorAnsicht } from "./TutorPanel";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const mockInvoke = vi.mocked(invoke);

function fakeApi(teil: Partial<FreiApi> = {}): FreiApi {
  return {
    stand: async () => ({ bereit: true, grund: null, budget: null, verlauf: [], laeuft: false }),
    frage: async () => ({ text: "Antwort.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }),
    hintergrundAnsage: async () => null,
    vorbereiten: async () => ({ text: "Antwort.", abgelehnt: false, kosten_usd: 0, warnungen: [], karten: [], vorhaben: [] }),
    leeren: async () => {},
    oeffnen: async () => {},
    loeschen: async () => {},
    vorhabenAusfuehren: async () => {},
    vorhabenVerwerfen: async () => {},
    blattLesen: async () => {
      throw new Error("unbenutzt");
    },
    blattEintragen: async () => {
      throw new Error("unbenutzt");
    },
    abbrechen: async () => {},
    ...teil,
  };
}

function fakeGefuehrtApi(): GefuehrtApi {
  return {
    stand: async () => ({
      bereit: true,
      grund: null,
      key_da: true,
      budget: null,
      modelle: [{ id: "m1", name: "Modell", hinweis: "" }],
      modell: "m1",
      aufwaende: ["normal"],
      aufwand: "normal",
      sitzungen: [],
      fortschritt: { sitzungen: 0, beendet: 0, schritte_verstanden: 0, aufgaben: 0, aufgaben_richtig: 0 },
      quellen: [],
    }),
    suche: async () => [],
    start: async () => {
      throw new Error("unbenutzt");
    },
    laden: async () => {
      throw new Error("unbenutzt");
    },
    aktion: async () => {
      throw new Error("unbenutzt");
    },
    zug: async () => {
      throw new Error("unbenutzt");
    },
    gehirnbild: async () => ({
      fach: null,
      themen: [],
      knoten: [],
      sitzt: [],
      wackelig: [],
      fehlt: [],
      voraussetzungen: [],
      hakt: [],
      muster: [],
      uebungen: [],
      verwechslungen: [],
      material: [],
    }),
    quelleLesen: async () => {
      throw new Error("unbenutzt");
    },
    abbrechen: async () => {},
  };
}

function sampleDiagnose(teil: Partial<DiagnoseEintrag> = {}): DiagnoseEintrag {
  return {
    id: "01JDF000000000000000000001",
    rev: 1,
    zeit: "2026-12-20T18:00:00+01:00",
    art: "whiteboard_unklar",
    label: "Whiteboard unklar",
    freitext: null,
    nachricht_id: "msg-1",
    nachricht_auszug: "Der nächste Schritt ergibt sich direkt.",
    phase: "frei",
    modus: "frei",
    brett_id: "b-1",
    cortex: "Physik",
    steuersignal: "Lern-Feedback „Whiteboard unklar“: Whiteboard-Skizze klären.",
    regel_kandidat: "Whiteboard-Skizzen klar beschriften und Kernbezüge gezielt hervorheben.",
    als_regel_uebernommen: false,
    steuersignal_verbraucht: false,
    ...teil,
  };
}

function sampleAbschluss(teil: Partial<AbschlussSignal> = {}): AbschlussSignal {
  return {
    id: "01JAC000000000000000000001",
    rev: 1,
    zeit: "2026-12-20T18:00:00+01:00",
    brett_id: "b-9",
    titel: "Impulserhaltung",
    cortex: "Mechanik",
    modus: "lektion",
    transfer_frage: "Grenzfall?",
    transfer_antwort: "Bei äußerer Reibung gilt es nicht mehr.",
    dauer_sek: 60,
    passung: "zu_schwer",
    erklaer_zutrauen: 3,
    steuersignal: null,
    steuersignal_verbraucht: false,
    ...teil,
  };
}

function mount(node: React.ReactElement) {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  act(() => {
    root.render(node);
  });
  return {
    host,
    unmount() {
      act(() => root.unmount());
      host.remove();
    },
  };
}

async function flush() {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

beforeEach(() => {
  localStorage.clear();
  mockInvoke.mockReset();
  mockInvoke.mockResolvedValue(null);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Diagnose-Feedback-UI & Tauri-Anbindung", () => {
  it("definiert genau die 4 Diagnose-Chips und 3 Passungs-Optionen", () => {
    expect(DIAGNOSE_CHIPS.map((c) => c.label)).toEqual([
      "Schritt zu groß",
      "Schon bekannt",
      "Whiteboard unklar",
      "Fachlich zweifelhaft",
    ]);
    expect(PASSUNG_OPTIONEN.map((o) => o.label)).toEqual(["zu leicht", "genau richtig", "zu schwer"]);
  });

  it("speichert per 1 Klick im Vault, ergänzt Freitext, übernimmt Cortex-Regel und schließt per Esc", async () => {
    const saved = sampleDiagnose();
    const withNote = sampleDiagnose({ rev: 2, freitext: "Pfeilbeschriftung fehlt" });
    const adopted = sampleDiagnose({ rev: 2, freitext: "Pfeilbeschriftung fehlt", als_regel_uebernommen: true });
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "didaktik_diagnose_speichern") return saved;
      if (cmd === "didaktik_diagnose_freitext_setzen") return withNote;
      if (cmd === "didaktik_regel_uebernehmen") return adopted;
      return null;
    });

    const { host, unmount } = mount(
      <DiagnoseFeedback
        nachrichtId="msg-1"
        nachrichtText="Der nächste Schritt ergibt sich direkt."
        phase="frei"
        modus="frei"
        brettId="b-1"
        cortex="Physik"
      />,
    );
    const ausloeser = host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!;
    act(() => ausloeser.click());
    const chips = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="diagnose-panel"] button[data-diagnose]')];
    expect(chips).toHaveLength(4);

    act(() => chips[2].click());
    await flush();
    expect(mockInvoke).toHaveBeenCalledWith("didaktik_diagnose_speichern", {
      eingabe: {
        art: "whiteboard_unklar",
        freitext: null,
        nachricht_id: "msg-1",
        nachricht_text: "Der nächste Schritt ergibt sich direkt.",
        phase: "frei",
        modus: "frei",
        brett_id: "b-1",
        cortex: "Physik",
      },
    });
    expect(chips[2].getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector('[data-testid="diagnose-rueckmeldung"]')?.textContent).toContain("Nächster Zug:");

    const feld = host.querySelector<HTMLInputElement>('[data-testid="diagnose-freitext"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    act(() => {
      setter.call(feld, "Pfeilbeschriftung fehlt");
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      host.querySelector<HTMLFormElement>('[data-testid="diagnose-form"]')!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });
    await flush();
    expect(mockInvoke).toHaveBeenCalledWith("didaktik_diagnose_freitext_setzen", {
      id: saved.id,
      freitext: "Pfeilbeschriftung fehlt",
    });

    const regelBtn = host.querySelector<HTMLButtonElement>(".df-regel-knopf")!;
    act(() => regelBtn.click());
    await flush();
    expect(mockInvoke).toHaveBeenCalledWith("didaktik_regel_uebernehmen", { id: saved.id });
    expect(host.querySelector('[data-testid="diagnose-rueckmeldung"]')?.textContent).toContain(
      "Als Cortex-Lernregel gespeichert.",
    );

    act(() => {
      host.querySelector('[data-testid="diagnose-panel"]')!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(host.querySelector('[data-testid="diagnose-panel"]')).toBeNull();
    unmount();
  });

  it("verspricht ohne Steuersignal (nicht-freier Modus) keinen nächsten Zug und meldet Schreibfehler sichtbar", async () => {
    mockInvoke.mockImplementationOnce(async () => sampleDiagnose({ modus: "lektion", steuersignal: null }));
    const { host, unmount } = mount(
      <DiagnoseFeedback nachrichtId="panel-1" nachrichtText="Antwort" phase="panel" modus="lektion" />,
    );
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!.click());
    act(() => host.querySelector<HTMLButtonElement>('button[data-diagnose="schritt_zu_gross"]')!.click());
    await flush();
    const status = host.querySelector('[data-testid="diagnose-rueckmeldung"]')?.textContent ?? "";
    expect(status).toContain("Gespeichert.");
    expect(status).not.toContain("Nächster Zug:");

    mockInvoke.mockRejectedValueOnce("Vault gesperrt");
    act(() => host.querySelector<HTMLButtonElement>('button[data-diagnose="schon_bekannt"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="diagnose-fehler"]')?.textContent).toContain("Vault gesperrt");
    unmount();
  });

  it("meldet Fehler beim Übernehmen als Lernregel sichtbar als role=alert", async () => {
    mockInvoke.mockImplementation(async (cmd) => {
      if (cmd === "didaktik_diagnose_speichern") return sampleDiagnose();
      if (cmd === "didaktik_regel_uebernehmen") throw "Limit erreicht";
      return null;
    });
    const { host, unmount } = mount(
      <DiagnoseFeedback
        nachrichtId="frei-chat-1-0"
        nachrichtText="Erklärung"
        phase="frei"
        modus="frei"
        cortex="Physik"
      />,
    );
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!.click());
    act(() => host.querySelector<HTMLButtonElement>('button[data-diagnose="whiteboard_unklar"]')!.click());
    await flush();
    act(() => host.querySelector<HTMLButtonElement>(".df-regel-knopf")!.click());
    await flush();
    expect(host.querySelector('[data-testid="diagnose-fehler"]')?.getAttribute("role")).toBe("alert");
    expect(host.querySelector('[data-testid="diagnose-fehler"]')?.textContent).toContain("Limit erreicht");
    unmount();
  });

  it("setzt Zustand bei wechselnder nachrichtId auch unter gleichem React-Key={0} zurück", async () => {
    const erster = sampleDiagnose({ id: "01JDF000000000000000000010", nachricht_id: "frei-c1-0", art: "schon_bekannt", label: "Schon bekannt" });
    const zweiter = sampleDiagnose({ id: "01JDF000000000000000000020", nachricht_id: "frei-c1-1", art: "whiteboard_unklar", label: "Whiteboard unklar" });
    mockInvoke.mockImplementation(async (cmd, args) => {
      const eingabe = (args as { eingabe?: { nachricht_id?: string } } | undefined)?.eingabe;
      if (cmd === "didaktik_diagnose_speichern") return eingabe?.nachricht_id === "frei-c1-0" ? erster : zweiter;
      return null;
    });

    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
      root.render(
        <DiagnoseFeedback key={0} nachrichtId="frei-c1-0" nachrichtText="Erste Antwort" phase="frei" modus="frei" />,
      );
    });
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!.click());
    act(() => host.querySelector<HTMLButtonElement>('button[data-diagnose="schon_bekannt"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="diagnose-oeffnen"]')?.getAttribute("data-gesetzt")).toBe("true");

    act(() => {
      root.render(
        <DiagnoseFeedback key={0} nachrichtId="frei-c1-1" nachrichtText="Zweite Antwort" phase="frei" modus="frei" />,
      );
    });
    expect(host.querySelector('[data-testid="diagnose-panel"]')).toBeNull();
    expect(host.querySelector('[data-testid="diagnose-oeffnen"]')?.getAttribute("data-gesetzt")).toBeNull();

    act(() => host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!.click());
    expect(host.querySelector('button[data-diagnose="schon_bekannt"]')?.getAttribute("aria-pressed")).toBe("false");
    act(() => host.querySelector<HTMLButtonElement>('button[data-diagnose="whiteboard_unklar"]')!.click());
    await flush();
    expect(mockInvoke).toHaveBeenLastCalledWith("didaktik_diagnose_speichern", {
      eingabe: expect.objectContaining({ nachricht_id: "frei-c1-1", art: "whiteboard_unklar" }),
    });
    act(() => root.unmount());
    host.remove();
  });
});

describe("60s Mini-Transfer-Check & 2s Passungs-Abfrage", () => {
  it("erzeugt eine tutorfreie Grenzfall-/Vorhersagefrage aus Titel oder Kern", () => {
    const mitKern = erzeugeTransferFrage("Brewster-Winkel", "tan(θ) = n₂/n₁");
    expect(mitKern).toContain("tan(θ) = n₂/n₁");
    expect(mitKern.toLowerCase()).toContain("grenzfall");
    expect(erzeugeTransferFrage("Impulserhaltung")).toContain("Impulserhaltung");
  });

  it("zählt 60 s herunter, behält die Antwort bei 0 s und bei Speicherfehler, und speichert im Vault", async () => {
    vi.useFakeTimers();
    const onFertig = vi.fn();
    const { host, unmount } = mount(
      <AbschlussCheck
        brettId="b-9"
        titel="Impulserhaltung"
        kern="Gesamtimpuls bleibt konstant"
        cortex="Mechanik"
        modus="lektion"
        onFertig={onFertig}
      />,
    );
    expect(host.querySelector('[data-testid="transfer-timer"]')?.textContent).toContain("60 s");

    const area = host.querySelector<HTMLTextAreaElement>('[data-testid="transfer-antwort"]')!;
    const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
    act(() => {
      setter.call(area, "Bei äußerer Reibung gilt es nicht mehr.");
      area.dispatchEvent(new Event("input", { bubbles: true }));
    });
    act(() => {
      vi.advanceTimersByTime(60_000);
    });
    expect(host.querySelector('[data-testid="transfer-timer"]')?.textContent).toContain("0 s");
    expect(area.value).toBe("Bei äußerer Reibung gilt es nicht mehr.");

    const zuSchwer = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="passung-tempo"] button')].find(
      (b) => b.textContent === "zu schwer",
    )!;
    act(() => zuSchwer.click());
    const zutrauen3 = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="passung-zutrauen"] button')].find(
      (b) => b.textContent === "3",
    )!;
    act(() => zutrauen3.click());

    // Bei Schreibfehler bleibt die Antwort erhalten und editierbar.
    mockInvoke.mockRejectedValueOnce("Platte voll");
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="abschluss-check-speichern"]')!.click());
    await flush();
    expect(host.querySelector('[data-testid="abschluss-check-fehler"]')?.textContent).toContain("Platte voll");
    expect(area.disabled).toBe(false);
    expect(area.value).toBe("Bei äußerer Reibung gilt es nicht mehr.");

    mockInvoke.mockResolvedValueOnce(sampleAbschluss());
    act(() => host.querySelector<HTMLButtonElement>('[data-testid="abschluss-check-speichern"]')!.click());
    await flush();

    expect(onFertig).toHaveBeenCalledTimes(1);
    expect(mockInvoke).toHaveBeenCalledWith("didaktik_abschluss_speichern", {
      eingabe: expect.objectContaining({
        brett_id: "b-9",
        titel: "Impulserhaltung",
        cortex: "Mechanik",
        modus: "lektion",
        transfer_antwort: "Bei äußerer Reibung gilt es nicht mehr.",
        dauer_sek: 60,
        passung: "zu_schwer",
        erklaer_zutrauen: 3,
      }),
    });
    expect(host.querySelector('[data-testid="abschluss-check-status"]')?.textContent).toBe("Gespeichert.");
    unmount();
  });
});

describe("Einmaliger 1-Satz-Onboarding-Hinweis", () => {
  it("synchronisiert zwei gleichzeitig gemountete Banner beim Schließen und bleibt danach verborgen", () => {
    expect(istOnboardingHinweisGesehen()).toBe(false);
    const eins = mount(<ErwartungsHinweis />);
    const zwei = mount(<ErwartungsHinweis />);
    expect(eins.host.textContent).toContain(ONBOARDING_HINWEIS_TEXT);
    expect(zwei.host.textContent).toContain(ONBOARDING_HINWEIS_TEXT);

    const schliessen = eins.host.querySelector<HTMLButtonElement>('[data-testid="erwartungs-hinweis-zu"]')!;
    act(() => schliessen.click());
    expect(eins.host.querySelector('[data-testid="erwartungs-hinweis"]')).toBeNull();
    expect(zwei.host.querySelector('[data-testid="erwartungs-hinweis"]')).toBeNull();
    expect(istOnboardingHinweisGesehen()).toBe(true);
    eins.unmount();
    zwei.unmount();

    const drei = mount(<ErwartungsHinweis />);
    expect(drei.host.querySelector('[data-testid="erwartungs-hinweis"]')).toBeNull();
    drei.unmount();

    localStorage.clear();
    schliesseOnboardingHinweis();
    expect(istOnboardingHinweisGesehen()).toBe(true);
  });
});

describe("Einbindung in Tutor-Ansichten", () => {
  it("zeigt Diagnose-Icon in TutorAnsicht, FreiPanel und Sitzung sowie AbschlussCheck am Sitzungsende", async () => {
    expect(freieNachrichtId(null, 0)).toBeNull();
    expect(freieNachrichtId("01JCHAT000000000000000001", 2)).toBe("frei-01JCHAT000000000000000001-2");

    const panel = mount(
      <TutorAnsicht
        sitzung="s-panel-1"
        z={{
          stand: {
            bereit: true,
            grund: null,
            budget: null,
            verlauf: [{ frage: "Warum?", antwort: "Weil F = m·a." }],
            laeuft: false,
          },
          frage: null,
          live: null,
          angebot: null,
          applet: null,
          zeile: null,
        }}
        hinweisMoeglich={false}
        onFrage={async () => true}
        onHinweis={() => {}}
        onApplet={() => {}}
        onAppletZu={() => {}}
      />,
    );
    expect(panel.host.querySelector('[data-testid="diagnose-oeffnen"]')).not.toBeNull();
    expect(panel.host.querySelector('[data-testid="erwartungs-hinweis"]')).not.toBeNull();
    mockInvoke.mockResolvedValueOnce(sampleDiagnose({ nachricht_id: "panel-s-panel-1-0", modus: "lektion", steuersignal: null }));
    act(() => panel.host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!.click());
    act(() => panel.host.querySelector<HTMLButtonElement>('button[data-diagnose="schritt_zu_gross"]')!.click());
    await flush();
    expect(mockInvoke).toHaveBeenCalledWith("didaktik_diagnose_speichern", {
      eingabe: expect.objectContaining({ nachricht_id: "panel-s-panel-1-0", modus: "lektion" }),
    });
    panel.unmount();

    const chatId = "01JCHAT000000000000000001";
    const freiSteu = new FreiSteuerung(
      fakeApi({
        stand: async () => ({
          bereit: true,
          grund: null,
          budget: null,
          chat_id: chatId,
          verlauf: [
            { frage: "Bereite eine Lektion vor: Optik", antwort: "Intern" },
            { frage: "Erklär kurz", antwort: "Kurz erklärt." },
          ],
          laeuft: false,
        }),
      }),
    );
    await freiSteu.lade();
    const frei = mount(<FreiPanel steuerung={freiSteu} />);
    expect(frei.host.querySelector('[data-testid="diagnose-oeffnen"]')).not.toBeNull();
    expect(frei.host.querySelector('[data-testid="erwartungs-hinweis"]')).not.toBeNull();
    mockInvoke.mockResolvedValueOnce(sampleDiagnose({ nachricht_id: `frei-${chatId}-1` }));
    act(() => frei.host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!.click());
    act(() => frei.host.querySelector<HTMLButtonElement>('button[data-diagnose="schon_bekannt"]')!.click());
    await flush();
    expect(mockInvoke).toHaveBeenCalledWith("didaktik_diagnose_speichern", {
      eingabe: expect.objectContaining({ nachricht_id: `frei-${chatId}-1`, modus: "frei" }),
    });
    frei.unmount();

    const sitzungsAnsicht: SitzungsAnsicht = {
      id: "s-1",
      modus: "lehren",
      thema: "Schwingungen",
      phase: "ende",
      teil: null,
      plan: [],
      nachrichten: [
        { rolle: "lernender", text: "Was ist Resonanz?", sicherheit: null, weiss_nicht: false, seiten: [] },
        { rolle: "tutor", text: "Resonanz tritt bei passender Anregung auf.", sicherheit: null, weiss_nicht: false, seiten: [] },
      ],
      angebote: [],
      aufgabe: null,
      zug_offen: false,
      eingabe_moeglich: false,
      vault_aufgaben: 0,
      kernaussage: "Bei Eigenfrequenz wächst die Amplitude.",
      seite: null,
      seite_moeglich: false,
      vorschlaege: [],
      vorschlaege_moeglich: false,
      last_vorschlaege_min: 0,
      last_moeglich_min: 0,
      kosten_usd: 0,
      quellen: [],
      pdf: null,
      verbindung: null,
      modell: "m1",
      aufwand: "normal",
    };
    const z: GefuehrtZustand = {
      stand: null,
      ansicht: sitzungsAnsicht,
      angebot: null,
      live: null,
      zeile: null,
      liest: false,
      stopp: false,
    };
    const sitzung = mount(
      <Sitzung
        steuerung={new GefuehrtSteuerung(fakeGefuehrtApi())}
        z={z}
        ansicht={sitzungsAnsicht}
        onZurueck={() => {}}
      />,
    );
    expect(sitzung.host.querySelectorAll('[data-testid="diagnose-oeffnen"]')).toHaveLength(1);
    expect(sitzung.host.querySelector('[data-testid="abschluss-check"]')).not.toBeNull();
    sitzung.unmount();
  });

  it("trennt zwei Antworten in HansLeiste (!voll) über stabile chat_id-Keys und verdeckte Runden", async () => {
    localStorage.setItem("lern.tutorSeite.notizen", "unten");
    const chatId = "01JCHAT000000000000000002";
    const lauscher = new Set<() => void>();
    let zustand: FreiZustand = {
      stand: {
        bereit: true,
        grund: null,
        budget: null,
        chat_id: chatId,
        verlauf: [
          { frage: "Bereite eine Lektion vor: Optik", antwort: "Intern" },
          { frage: "Frage 1", antwort: "Antwort 1" },
        ],
        laeuft: false,
      },
      frage: null,
      live: null,
      karten: [],
      vorhaben: [],
      blatt: null,
      zeile: null,
    };
    const spyZustand = vi.spyOn(freiSteuerung, "zustand").mockImplementation(() => zustand);
    const spyAbo = vi.spyOn(freiSteuerung, "abonniere").mockImplementation((fn) => {
      lauscher.add(fn);
      return () => lauscher.delete(fn);
    });
    const spyLade = vi.spyOn(freiSteuerung, "lade").mockResolvedValue();
    mockInvoke.mockResolvedValueOnce({
      plan: "P-OPTIK",
      ablauf: "lektion",
      fertig: false,
      schritte: [{ titel: "S1", stand: "aktuell", teile: [] }],
    });
    await plan.lies("B-OPTIK");
    tutorBrett.setze({ art: "brett", brett: "B-OPTIK", titel: "Optik" }, { ablauf: "lektion", cortex: "optik" });
    try {
      const nav = { geheZu: vi.fn() } as unknown as Navigation;
      const { host, unmount } = mount(
        <NavigationKontext.Provider value={nav}>
          <HansLeiste ansicht="notizen" fach="optik" blatt={null} />
        </NavigationKontext.Provider>,
      );
      act(() => host.querySelector<HTMLButtonElement>(".hans-antwort-zeigen")!.click());
      mockInvoke.mockResolvedValueOnce(
        sampleDiagnose({ id: "01JDF000000000000000000030", nachricht_id: `frei-${chatId}-1`, art: "schon_bekannt", label: "Schon bekannt" }),
      );
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!.click());
      act(() => host.querySelector<HTMLButtonElement>('button[data-diagnose="schon_bekannt"]')!.click());
      await flush();
      expect(mockInvoke).toHaveBeenLastCalledWith("didaktik_diagnose_speichern", {
        eingabe: expect.objectContaining({ nachricht_id: `frei-${chatId}-1`, art: "schon_bekannt" }),
      });

      zustand = {
        ...zustand,
        stand: {
          ...zustand.stand!,
          verlauf: [...zustand.stand!.verlauf, { frage: "Frage 2", antwort: "Antwort 2" }],
        },
      };
      act(() => {
        for (const fn of lauscher) fn();
      });
      expect(host.querySelector('[data-testid="diagnose-panel"]')).toBeNull();
      expect(host.querySelector('[data-testid="diagnose-oeffnen"]')?.getAttribute("data-gesetzt")).toBeNull();

      mockInvoke.mockResolvedValueOnce(
        sampleDiagnose({ id: "01JDF000000000000000000040", nachricht_id: `frei-${chatId}-2`, art: "whiteboard_unklar", label: "Whiteboard unklar" }),
      );
      act(() => host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!.click());
      act(() => host.querySelector<HTMLButtonElement>('button[data-diagnose="whiteboard_unklar"]')!.click());
      await flush();
      expect(mockInvoke).toHaveBeenLastCalledWith("didaktik_diagnose_speichern", {
        eingabe: expect.objectContaining({ nachricht_id: `frei-${chatId}-2`, art: "whiteboard_unklar" }),
      });
      unmount();
    } finally {
      plan.leere();
      tutorBrett.setze(null);
      spyZustand.mockRestore();
      spyAbo.mockRestore();
      spyLade.mockRestore();
    }
  });

  it("FB3031: provides hover tooltips on diagnose trigger and expectation banner close button", async () => {
    const { host, unmount } = mount(
      <>
        <ErwartungsHinweis />
        <DiagnoseFeedback nachrichtId="tt-1" nachrichtText="Test" phase="frei" modus="frei" />
      </>,
    );
    await flush();
    expect(host.querySelector<HTMLButtonElement>('[data-testid="erwartungs-hinweis-zu"]')?.title).toBeTruthy();
    expect(host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')?.title).toBeTruthy();
    unmount();
  });
});
