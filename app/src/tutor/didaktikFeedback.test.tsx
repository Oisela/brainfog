// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AbschlussCheck, ErwartungsHinweis } from "./AbschlussCheck";
import { DiagnoseFeedback } from "./DiagnoseFeedback";
import {
  DIAGNOSE_CHIPS,
  MAX_STRUKTUR_ZEICHEN,
  ONBOARDING_HINWEIS_TEXT,
  PASSUNG_OPTIONEN,
  erzeugeTransferFrage,
  holeAktivesSteuersignal,
  istOnboardingHinweisGesehen,
  ladeAbschlussSignale,
  ladeDiagnosen,
  ladeLernregelKandidaten,
  markiereSteuersignalVerbraucht,
  merkeMitSteuersignal,
  schliesseOnboardingHinweis,
  speichereAbschlussSignal,
  speichereDiagnose,
  uebernimmAlsCortexRegel,
} from "./didaktikFeedback";
import type { FreiApi } from "./frei/api";
import { FreiPanel } from "./frei/FreiPanel";
import { FreiSteuerung } from "./frei/steuerung";
import { Sitzung } from "./gefuehrt/Sitzung";
import { GefuehrtSteuerung, type GefuehrtZustand } from "./gefuehrt/steuerung";
import type { GefuehrtApi, SitzungsAnsicht } from "./gefuehrt/api";
import { TutorAnsicht } from "./TutorPanel";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null), Channel: class {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

describe("Diagnose-Feedback-Logik & Persistenz", () => {
  it("definiert genau die 4 trennscharfen Diagnose-Chips mit Steuersignal und Lernregel-Kandidat", () => {
    expect(DIAGNOSE_CHIPS.map((c) => c.label)).toEqual([
      "Schritt zu groß",
      "Schon bekannt",
      "Whiteboard unklar",
      "Fachlich zweifelhaft",
    ]);
    for (const c of DIAGNOSE_CHIPS) {
      expect(c.steuersignal.length).toBeGreaterThan(10);
      expect(c.regelKandidat.length).toBeGreaterThan(10);
      expect(c.regelKandidat.includes("\n")).toBe(false);
      expect(c.regelKandidat.length).toBeLessThanOrEqual(300);
    }
  });

  it("speichert ein Signal strukturiert mit Kontext/Phase und liefert Steuersignal + Regel-Kandidat", () => {
    const eintrag = speichereDiagnose({
      art: "schritt_zu_gross",
      nachrichtId: "m-1",
      nachrichtText: "Aus der ersten Gleichung folgt direkt das Endergebnis.\nZweite Zeile.",
      phase: "lektion",
      modus: "frei",
      brettId: "b-42",
      cortex: "Physik",
    });
    expect(ladeDiagnosen()).toHaveLength(1);
    expect(eintrag.label).toBe("Schritt zu groß");
    expect(eintrag.phase).toBe("lektion");
    expect(eintrag.brettId).toBe("b-42");
    expect(eintrag.cortex).toBe("Physik");
    expect(eintrag.nachrichtAuszug.includes("\n")).toBe(false);
    expect(eintrag.alsRegelUebernommen).toBe(false);

    const aktiv = holeAktivesSteuersignal();
    expect(aktiv?.id).toBe(eintrag.id);
    expect(aktiv?.text).toContain("Schritt zu groß");
    expect(aktiv?.text).toContain("Schrittweite");

    const kandidaten = ladeLernregelKandidaten("Physik");
    expect(kandidaten).toHaveLength(1);
    expect(ladeLernregelKandidaten("Mathe")).toHaveLength(0);
  });

  it("übernimmt einen Lernregel-Kandidaten über den übergebenen Speicher-Aufruf", async () => {
    const eintrag = speichereDiagnose({
      art: "whiteboard_unklar",
      nachrichtId: "m-2",
      nachrichtText: "Siehe Skizze links.",
      cortex: "Optik",
    });
    const speichern = vi.fn(async () => ({}));
    const erg = await uebernimmAlsCortexRegel(eintrag, speichern);
    expect(erg.ok).toBe(true);
    expect(speichern).toHaveBeenCalledWith("Optik", eintrag.regelKandidat, "diagnose-feedback");
    expect(ladeLernregelKandidaten("Optik")).toHaveLength(0);
  });

  it("hält kombiniertes Steuersignal + Struktur innerhalb von 300 Zeichen mit Vorrang für das Signal", () => {
    const lang = "Lektion · " + "A".repeat(280);
    const signal = "Lern-Feedback „Schon bekannt“: Tempo straffen.";
    const komb = merkeMitSteuersignal(lang, signal)!;
    expect(komb.length).toBeLessThanOrEqual(MAX_STRUKTUR_ZEICHEN);
    expect(komb.startsWith(signal)).toBe(true);
  });

  it("gibt das Steuersignal genau einmal im nächsten erfolgreichen FreiSteuerung-Zug mit", async () => {
    speichereDiagnose({
      art: "schon_bekannt",
      freitext: "Grundlagen sitzen",
      nachrichtId: "m-3",
      nachrichtText: "Fangen wir bei den Grundlagen an.",
      phase: "chat",
    });
    const fehlerFrage = vi.fn<FreiApi["frage"]>(async () => {
      throw new Error("Netz weg");
    });
    const sFehler = new FreiSteuerung(fakeApi({ frage: fehlerFrage }));
    await sFehler.lade();
    await sFehler.frage("Weiter", { ansicht: "tutor", fach: null, blatt: null, struktur: "Lektion · Optik" });
    expect(fehlerFrage.mock.calls[0][1].struktur).toContain("Schon bekannt");
    expect(fehlerFrage.mock.calls[0][1].struktur).toContain("Grundlagen sitzen");
    // Bei fehlgeschlagenem Zug bleibt das Steuersignal erhalten.
    expect(holeAktivesSteuersignal()).not.toBeNull();

    const okFrage = vi.fn<FreiApi["frage"]>(async () => ({
      text: "Gut, wir gehen direkt weiter.",
      abgelehnt: false,
      kosten_usd: 0,
      warnungen: [],
      karten: [],
      vorhaben: [],
    }));
    const sOk = new FreiSteuerung(fakeApi({ frage: okFrage }));
    await sOk.lade();
    await sOk.frage("Weiter", { ansicht: "tutor", fach: null, blatt: null, struktur: "Lektion · Optik" });
    expect(okFrage.mock.calls[0][1].struktur).toContain("Schon bekannt");
    expect(holeAktivesSteuersignal()).toBeNull();

    await sOk.frage("Nächste Frage", { ansicht: "tutor", fach: null, blatt: null, struktur: "Lektion · Optik" });
    expect(okFrage.mock.calls[1][1].struktur).toBe("Lektion · Optik");
  });

  it("verbraucht das Steuersignal auf Wunsch manuell", () => {
    const e = speichereDiagnose({ art: "fachlich_zweifelhaft", nachrichtId: "m-4", nachrichtText: "Behauptung." });
    expect(holeAktivesSteuersignal()?.id).toBe(e.id);
    markiereSteuersignalVerbraucht(e.id);
    expect(holeAktivesSteuersignal()).toBeNull();
  });
});

describe("DiagnoseFeedback-Komponente (1-Klick)", () => {
  it("öffnet per 1 Klick die 4 Chips, speichert sofort mit 1 Klick und zeigt Freitext-Feld + Steuersignal", () => {
    const { host, unmount } = mount(
      <DiagnoseFeedback
        nachrichtId="msg-1"
        nachrichtText="Der nächste Schritt ergibt sich direkt."
        phase="lektion"
        modus="frei"
        brettId="b-1"
        cortex="Physik"
      />,
    );
    const ausloeser = host.querySelector<HTMLButtonElement>('[data-testid="diagnose-oeffnen"]')!;
    expect(ausloeser).not.toBeNull();
    expect(host.querySelector('[data-testid="diagnose-panel"]')).toBeNull();

    act(() => ausloeser.click());
    const chips = [...host.querySelectorAll<HTMLButtonElement>('[data-testid="diagnose-panel"] button[data-diagnose]')];
    expect(chips.map((b) => b.textContent)).toEqual([
      "Schritt zu groß",
      "Schon bekannt",
      "Whiteboard unklar",
      "Fachlich zweifelhaft",
    ]);

    act(() => chips[2].click());
    expect(ladeDiagnosen()).toHaveLength(1);
    expect(ladeDiagnosen()[0].art).toBe("whiteboard_unklar");
    expect(chips[2].getAttribute("aria-pressed")).toBe("true");
    expect(host.querySelector('[data-testid="diagnose-rueckmeldung"]')?.textContent).toContain("Whiteboard-Skizze");

    // Optionales 1-zeiliges Freitextfeld ergänzt den gespeicherten Eintrag.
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
    expect(ladeDiagnosen()[0].freitext).toBe("Pfeilbeschriftung fehlt");

    // Esc schließt das Panel.
    act(() => {
      host.querySelector('[data-testid="diagnose-panel"]')!.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    expect(host.querySelector('[data-testid="diagnose-panel"]')).toBeNull();
    unmount();
  });
});

describe("60s Mini-Transfer-Check & 2s Passungs-Abfrage", () => {
  it("erzeugt eine tutorfreie Grenzfall-/Vorhersagefrage aus Titel oder Kern", () => {
    const mitKern = erzeugeTransferFrage("Brewster-Winkel", "tan(θ) = n₂/n₁");
    expect(mitKern).toContain("tan(θ) = n₂/n₁");
    expect(mitKern.toLowerCase()).toContain("grenzfall");
    const nurTitel = erzeugeTransferFrage("Impulserhaltung");
    expect(nurTitel).toContain("Impulserhaltung");
    expect(PASSUNG_OPTIONEN.map((o) => o.label)).toEqual(["zu leicht", "genau richtig", "zu schwer"]);
  });

  it("zählt 60 s herunter, leert die Antwort bei 0 s nicht und speichert Transfer + Passung + Erklär-Zutrauen", () => {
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

    const speichern = host.querySelector<HTMLButtonElement>('[data-testid="abschluss-check-speichern"]')!;
    act(() => speichern.click());

    expect(onFertig).toHaveBeenCalledTimes(1);
    const gespeichert = ladeAbschlussSignale();
    expect(gespeichert).toHaveLength(1);
    expect(gespeichert[0]).toMatchObject({
      brettId: "b-9",
      titel: "Impulserhaltung",
      cortex: "Mechanik",
      transferAntwort: "Bei äußerer Reibung gilt es nicht mehr.",
      dauerSek: 60,
      passung: "zu_schwer",
      erklaerZutrauen: 3,
    });
    expect(holeAktivesSteuersignal()?.text).toContain("Fading");
    unmount();
  });

  it("liefert das neueste unconsumed Signal aus Diagnose oder Passung", () => {
    speichereAbschlussSignal({
      brettId: "b-1",
      titel: "Test",
      kern: null,
      cortex: null,
      modus: "uebung",
      transferFrage: "Grenzfall?",
      transferAntwort: "Antwort",
      dauerSek: 15,
      passung: "zu_leicht",
      erklaerZutrauen: 5,
    });
    expect(holeAktivesSteuersignal()?.text).toContain("schneller einsteigen");
  });
});

describe("Einmaliger 1-Satz-Onboarding-Hinweis", () => {
  it("zeigt den exakten Satz einmalig, merkt das Schließen lokal und bleibt danach verborgen", () => {
    expect(istOnboardingHinweisGesehen()).toBe(false);
    const erste = mount(<ErwartungsHinweis />);
    expect(erste.host.textContent).toContain(ONBOARDING_HINWEIS_TEXT);
    expect(erste.host.textContent).toContain(
      "Eigenes Nachdenken fühlt sich anstrengender an als Lesen, bringt aber den echten Prüfungsgewinn.",
    );

    const schliessen = erste.host.querySelector<HTMLButtonElement>('[data-testid="erwartungs-hinweis-zu"]')!;
    act(() => schliessen.click());
    expect(erste.host.querySelector('[data-testid="erwartungs-hinweis"]')).toBeNull();
    expect(istOnboardingHinweisGesehen()).toBe(true);
    erste.unmount();

    const zweite = mount(<ErwartungsHinweis />);
    expect(zweite.host.querySelector('[data-testid="erwartungs-hinweis"]')).toBeNull();
    zweite.unmount();

    localStorage.clear();
    schliesseOnboardingHinweis();
    expect(istOnboardingHinweisGesehen()).toBe(true);
  });
});

describe("Einbindung in Tutor-Ansichten", () => {
  it("zeigt Diagnose-Icon in TutorAnsicht, FreiPanel und Sitzung sowie AbschlussCheck am Sitzungsende", async () => {
    const panel = mount(
      <TutorAnsicht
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
    panel.unmount();

    const freiSteu = new FreiSteuerung(
      fakeApi({
        stand: async () => ({
          bereit: true,
          grund: null,
          budget: null,
          verlauf: [{ frage: "Erklär kurz", antwort: "Kurz erklärt." }],
          laeuft: false,
        }),
      }),
    );
    await freiSteu.lade();
    const frei = mount(<FreiPanel steuerung={freiSteu} />);
    expect(frei.host.querySelector('[data-testid="diagnose-oeffnen"]')).not.toBeNull();
    expect(frei.host.querySelector('[data-testid="erwartungs-hinweis"]')).not.toBeNull();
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
});
