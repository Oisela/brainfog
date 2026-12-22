// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeEntwicklerModus } from "../einstellungen/entwickler";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck, setzeFeedbackOffen } from "./anfrage";
import { FeedbackOverlay } from "./FeedbackOverlay";
import { FeedbackSymbol } from "./FeedbackSymbol";
import { FeedbackThreadAnsicht } from "./FeedbackThreadAnsicht";
import {
  setzeDevBadgeFuerTest,
  setzeDevBadgeZurueck,
  type FeedbackNutzerAntwortEingabe,
  type FeedbackThread,
  type FeedbackThreadApi,
} from "./threadBefehle";

let host: HTMLDivElement;
let root: Root;

const musterThreads: FeedbackThread[] = [
  {
    feedback_id: "fb-1",
    titel: "Toolbar-Abstand prüfen",
    status: "in-arbeit",
    eintraege: [
      {
        id: "e-rf-1",
        art: "rueckfrage",
        erstellt: "2026-12-22T10:00:00Z",
        text: "Soll die Leiste oben oder unten kleben?",
        optionen: ["Oben", "Unten"],
      },
      {
        id: "e-vs-1",
        art: "vorschau",
        erstellt: "2026-12-22T10:05:00Z",
        text: "Hier sind drei Varianten zum Vergleich.",
        varianten: [
          {
            id: "A",
            titel: "Schmal",
            beschreibung: "Kompakte einzeilige Leiste.",
            html: "<div>Variante A</div>",
            sanitization: {
              bereinigt: false,
              bytes_vorher: 20,
              bytes_nachher: 20,
              limit_bytes: 32768,
            },
          },
          {
            id: "B",
            titel: "Großzügig",
            beschreibung: "Mehr Luft zwischen Knöpfen.",
            html: "<div>Variante B</div>",
            sanitization: {
              bereinigt: false,
              bytes_vorher: 20,
              bytes_nachher: 20,
              limit_bytes: 32768,
            },
          },
          {
            id: "C",
            titel: "Minimal",
            beschreibung: "Nur Symbole.",
            svg: '<svg width="40" height="20"><rect width="40" height="20" rx="4"/></svg>',
            sanitization: {
              bereinigt: false,
              bytes_vorher: 70,
              bytes_nachher: 70,
              limit_bytes: 32768,
            },
          },
        ],
      },
      {
        id: "e-ab-1",
        art: "abnahme",
        erstellt: "2026-12-22T10:10:00Z",
        release_version: "0.8.62",
        text: "Bitte im neuen Release kurz gegenprüfen.",
      },
    ],
    offene_rueckfragen: 1,
    offene_vorschauen: 1,
    benoetigt_aufmerksamkeit: true,
  },
];

function baueMockApi(overrides: Partial<FeedbackThreadApi> = {}): FeedbackThreadApi {
  return {
    threadsLaden: vi.fn(async () => musterThreads),
    threadLaden: vi.fn(async () => musterThreads[0]),
    badgeStand: vi.fn(async () => ({
      gesamt: 2,
      offene_rueckfragen: 1,
      offene_vorschauen: 1,
      hat_hinweis: true,
      ausstehende_antworten: 0,
    })),
    antworten: vi.fn(async (eingabe: FeedbackNutzerAntwortEingabe) => ({
      antwort_id: "antw-1",
      sofort_gespeichert: true,
      in_warteschlange: false,
      eintrag: {
        id: "antw-1",
        art: "nutzer-antwort" as const,
        erstellt: "2026-12-22T10:15:00Z",
        text: eingabe.freitext ?? "",
        aktion: eingabe.aktion,
        ausgewaehlte_option: eingabe.ausgewaehlte_option,
        antwort_auf: eingabe.antwort_auf,
      },
    })),
    queueFlushen: vi.fn(async () => ({
      synchronisiert: 1,
      uebersprungen_duplikat: 0,
      fehlgeschlagen: 0,
      verbleibend: 0,
    })),
    queueStand: vi.fn(async () => []),
    autoKontextBauen: vi.fn(async (e) => ({
      app_version: "0.8.62",
      ansicht: e.ansicht,
      fenster: e.fenster,
      inspektor_traces: [],
      redaktiert: true,
    })),
    ...overrides,
  };
}

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let abmelden: (() => void) | null = null;

beforeEach(() => {
  localStorage.clear();
  setzeEntwicklerModus(false);
  setzeDevBadgeZurueck();
  setzeAnfragenZurueck();
  abmelden = hoereFeedbackAnfragen(() => {});
  setzeFeedbackOffen(false);
  host = document.createElement("div");
  document.body.appendChild(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  abmelden?.();
  abmelden = null;
  setzeAnfragenZurueck();
  localStorage.clear();
  setzeEntwicklerModus(false);
  setzeDevBadgeZurueck();
});

describe("2-Wege-Feedback-Entwicklermodus (#2746)", () => {
  it("Schalter Default AUS: zeigt 0% vom Entwicklermodus (kein Badge, keine Thread-Tabs)", () => {
    setzeDevBadgeFuerTest({
      gesamt: 3,
      offene_rueckfragen: 2,
      offene_vorschauen: 1,
      hat_hinweis: true,
      ausstehende_antworten: 0,
    });

    act(() =>
      root.render(
        <>
          <FeedbackSymbol />
          <FeedbackOverlay offen onSchliesse={() => {}} threadApi={baueMockApi()} />
        </>,
      ),
    );

    expect(document.querySelector('[data-testid="feedback-dev-badge"]')).toBeNull();
    expect(document.querySelector('[data-testid="feedback-tab-threads"]')).toBeNull();
    expect(document.querySelector('[data-testid="feedback-dev-threads"]')).toBeNull();
  });

  it("Anti-Nerv-Badge: zeigt Badge bei Entwickler AN nur bei echten Rückfragen/Vorschauen", () => {
    setzeEntwicklerModus(true);
    // Only queued offline items, zero open questions/previews -> NO badge!
    setzeDevBadgeFuerTest({
      gesamt: 0,
      offene_rueckfragen: 0,
      offene_vorschauen: 0,
      hat_hinweis: false,
      ausstehende_antworten: 4,
    });

    act(() => root.render(<FeedbackSymbol />));
    expect(host.querySelector('[data-testid="feedback-dev-badge"]')).toBeNull();

    // Real open question + preview -> badge shows exact count
    act(() => {
      setzeDevBadgeFuerTest({
        gesamt: 2,
        offene_rueckfragen: 1,
        offene_vorschauen: 1,
        hat_hinweis: true,
        ausstehende_antworten: 0,
      });
    });
    const badge = host.querySelector('[data-testid="feedback-dev-badge"]');
    expect(badge?.textContent).toBe("2");
    const knopf = host.querySelector('[data-testid="feedback-symbol"]');
    expect(knopf?.getAttribute("aria-label")).toContain("1 Rückfrage");
    expect(knopf?.getAttribute("aria-label")).toContain("1 Vorschau");
  });

  it("führt alle 1-Klick-Aktionen (Rückfrage, A/B/C-Vorschau, Abnahme) und Queue-Flush aus", async () => {
    const api = baueMockApi({
      queueStand: vi.fn(async () => [
        {
          antwort_id: "q-1",
          feedback_id: "fb-1",
          eintrag: {
            id: "q-1",
            art: "nutzer-antwort" as const,
            erstellt: "2026-12-22T10:01:00Z",
            text: "Offline",
            aktion: "aendern" as const,
            ausstehend: true,
          },
          erstellt_am: "2026-12-22T10:01:00Z",
          versuche: 1,
        },
      ]),
    });

    await act(async () => {
      root.render(<FeedbackThreadAnsicht api={api} />);
    });

    // Every button in the view must expose both title and aria-label.
    for (const btn of Array.from(host.querySelectorAll("button"))) {
      expect(btn.getAttribute("title"), `missing title on ${btn.textContent}`).toBeTruthy();
      expect(btn.getAttribute("aria-label"), `missing aria-label on ${btn.textContent}`).toBeTruthy();
    }

    // 1) Rückfrage 1-click option button
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="option-Unten"]')?.click();
    });
    expect(api.antworten).toHaveBeenCalledWith(
      expect.objectContaining({
        feedback_id: "fb-1",
        antwort_auf: "e-rf-1",
        aktion: "so-bauen",
        ausgewaehlte_option: "Unten",
      }),
      false,
    );

    // 2) Switch to variant B in A/B/C preview, enter short note, click "Ändern"
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="variante-tab-B"]')?.click();
    });
    const iframe = host.querySelector<HTMLIFrameElement>(
      'iframe[data-testid="vorschau-sandbox-iframe"]',
    );
    expect(iframe?.getAttribute("sandbox")).toBe("");
    expect(iframe?.getAttribute("srcdoc")).toContain("Variante B");

    const notizFeld = host.querySelector<HTMLInputElement>('[data-testid="notiz-e-vs-1"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(notizFeld, "Bitte 4px enger");
      notizFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="aktion-aendern-e-vs-1"]')?.click();
    });
    expect(api.antworten).toHaveBeenCalledWith(
      expect.objectContaining({
        feedback_id: "fb-1",
        antwort_auf: "e-vs-1",
        aktion: "aendern",
        ausgewaehlte_option: "B",
        freitext: "Bitte 4px enger",
      }),
      false,
    );

    // 3) "Erledigt / Verwerfen" on preview
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="aktion-verwerfen-e-vs-1"]')?.click();
    });
    expect(api.antworten).toHaveBeenCalledWith(
      expect.objectContaining({
        feedback_id: "fb-1",
        antwort_auf: "e-vs-1",
        aktion: "erledigt-verwerfen",
      }),
      false,
    );

    // 4) Abnahme: "Passt" and "Noch kaputt"
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="aktion-passt-e-ab-1"]')?.click();
    });
    expect(api.antworten).toHaveBeenCalledWith(
      expect.objectContaining({
        feedback_id: "fb-1",
        antwort_auf: "e-ab-1",
        aktion: "abnahme-passt",
      }),
      false,
    );

    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="aktion-kaputt-e-ab-1"]')?.click();
    });
    expect(api.antworten).toHaveBeenCalledWith(
      expect.objectContaining({
        feedback_id: "fb-1",
        antwort_auf: "e-ab-1",
        aktion: "abnahme-kaputt",
      }),
      false,
    );

    // 5) Manual offline queue flush
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="feedback-queue-flush"]')?.click();
    });
    expect(api.queueFlushen).toHaveBeenCalledTimes(1);
  });
});
