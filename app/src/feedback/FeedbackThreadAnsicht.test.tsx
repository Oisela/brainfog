// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeEntwicklerModus } from "../einstellungen/entwickler";
import { hoereFeedbackAnfragen, setzeAnfragenZurueck, setzeFeedbackOffen } from "./anfrage";
import { FeedbackOverlay } from "./FeedbackOverlay";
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
      root.render(<FeedbackOverlay offen onSchliesse={() => {}} threadApi={baueMockApi()} />),
    );

    expect(document.querySelector('[data-testid="feedback-dev-badge"]')).toBeNull();
    expect(document.querySelector('[data-testid="feedback-tab-threads"]')).toBeNull();
    expect(document.querySelector('[data-testid="feedback-dev-threads"]')).toBeNull();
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

    // Every button owned by this view (outside shared FilterLeiste/FilterLeerZustand) exposes title and aria-label.
    for (const btn of Array.from(host.querySelectorAll("button")).filter(
      (b) => !b.closest(".filter-leiste, .filter-leer"),
    )) {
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

  it("sendet Kurznotiz bei A/B/C-Vorschau auch nach Tab-Wechsel in einem Klick mit und bestätigt beides (#3395)", async () => {
    const api = baueMockApi();
    await act(async () => {
      root.render(<FeedbackThreadAnsicht api={api} />);
    });

    const notizFeld = host.querySelector<HTMLInputElement>('[data-testid="notiz-e-vs-1"]')!;
    const hinweis = host.querySelector<HTMLElement>('[data-testid="notiz-hinweis-e-vs-1"]');
    expect(hinweis?.textContent).toContain("Variante A");
    expect(hinweis?.textContent).toContain("Kurznotiz");

    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(notizFeld, "  Bitte Symbol oben links  ");
      notizFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // Switching from A to C keeps the typed note and updates the visible target variant.
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="variante-tab-C"]')?.click();
    });
    expect(notizFeld.value).toBe("  Bitte Symbol oben links  ");
    const bauenKnopf = host.querySelector<HTMLButtonElement>('[data-testid="aktion-so-bauen-e-vs-1"]')!;
    expect(bauenKnopf.textContent).toBe("So bauen (C)");
    expect(host.querySelector('[data-testid="notiz-hinweis-e-vs-1"]')?.textContent).toContain(
      "Variante C",
    );
    expect(host.querySelector('[data-testid="notiz-hinweis-e-vs-1"]')?.hasAttribute("data-aktiv")).toBe(
      true,
    );

    await act(async () => {
      bauenKnopf.click();
    });
    expect(api.antworten).toHaveBeenCalledTimes(1);
    expect(api.antworten).toHaveBeenCalledWith(
      expect.objectContaining({
        feedback_id: "fb-1",
        antwort_auf: "e-vs-1",
        aktion: "so-bauen",
        ausgewaehlte_option: "C",
        freitext: "Bitte Symbol oben links",
      }),
      false,
    );
    expect(host.querySelector('[data-testid="feedback-dev-meldung"]')?.textContent).toContain(
      "„So bauen“ (C, mit Kurznotiz) gespeichert.",
    );
  });

  it("sendet Kurznotiz beim Direktklick auf A/B/C-Rückfrage-Option sofort und vor dem nächsten Render mit (#3395)", async () => {
    const abcThread: FeedbackThread = {
      feedback_id: "fb-abc",
      titel: "A/B/C-Auswahl mit Zusatztext",
      status: "in-arbeit",
      eintraege: [
        {
          id: "e-abc-1",
          art: "rueckfrage",
          erstellt: "2026-12-30T10:00:00Z",
          text: "Welche Variante soll es sein?",
          optionen: ["A", "B", "C"],
        },
      ],
      offene_rueckfragen: 1,
      offene_vorschauen: 0,
      benoetigt_aufmerksamkeit: true,
    };
    const api = baueMockApi({ threadsLaden: vi.fn(async () => [abcThread]) });
    await act(async () => {
      root.render(<FeedbackThreadAnsicht api={api} />);
    });

    const notizFeld = host.querySelector<HTMLInputElement>('[data-testid="notiz-e-abc-1"]')!;
    const optionB = host.querySelector<HTMLButtonElement>('[data-testid="option-B"]')!;
    // Note input sits visually before the 1-click option buttons so users see both belong together.
    expect(
      Boolean(notizFeld.compareDocumentPosition(optionB) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
    expect(host.querySelector('[data-testid="notiz-hinweis-e-abc-1"]')?.textContent).toContain(
      "Kurznotiz",
    );

    // Input and click in the exact same act() tick before React commits a re-render.
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(notizFeld, "aber mit größerem Abstand");
      notizFeld.dispatchEvent(new Event("input", { bubbles: true }));
      optionB.click();
    });

    expect(api.antworten).toHaveBeenCalledTimes(1);
    expect(api.antworten).toHaveBeenCalledWith(
      expect.objectContaining({
        feedback_id: "fb-abc",
        antwort_auf: "e-abc-1",
        aktion: "so-bauen",
        ausgewaehlte_option: "B",
        freitext: "aber mit größerem Abstand",
      }),
      false,
    );
    expect(host.querySelector('[data-testid="feedback-dev-meldung"]')?.textContent).toContain(
      "„So bauen“ (B, mit Kurznotiz) gespeichert.",
    );
  });

  it("behält Kurznotiz bei Fehler und sendet sie im Offline-Modus gemeinsam mit der Option (#3395)", async () => {
    const antworten = vi
      .fn<FeedbackThreadApi["antworten"]>()
      .mockRejectedValueOnce(new Error("Netzwerkfehler"))
      .mockResolvedValueOnce({
        antwort_id: "antw-offline-1",
        sofort_gespeichert: false,
        in_warteschlange: true,
        eintrag: {
          id: "antw-offline-1",
          art: "nutzer-antwort",
          erstellt: "2026-12-30T10:05:00Z",
          text: "Kurzer Zusatz",
          aktion: "so-bauen",
          ausgewaehlte_option: "Unten",
          antwort_auf: "e-rf-1",
          ausstehend: true,
        },
      });
    const api = baueMockApi({ antworten });
    await act(async () => {
      root.render(<FeedbackThreadAnsicht api={api} />);
    });

    const notizFeld = host.querySelector<HTMLInputElement>('[data-testid="notiz-e-rf-1"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
      setter?.call(notizFeld, "Kurzer Zusatz");
      notizFeld.dispatchEvent(new Event("input", { bubbles: true }));
    });

    // First attempt fails -> note must remain intact.
    await act(async () => {
      host.querySelector<HTMLButtonElement>('[data-testid="option-Unten"]')?.click();
    });
    expect(host.querySelector('[data-testid="feedback-dev-fehler"]')?.textContent).toContain(
      "Netzwerkfehler",
    );
    expect(notizFeld.value).toBe("Kurzer Zusatz");

    // Second attempt offline -> both option and note are queued together.
    const alterOnline = navigator.onLine;
    Object.defineProperty(navigator, "onLine", { value: false, configurable: true });
    try {
      await act(async () => {
        host.querySelector<HTMLButtonElement>('[data-testid="option-Unten"]')?.click();
      });
    } finally {
      Object.defineProperty(navigator, "onLine", { value: alterOnline, configurable: true });
    }

    expect(antworten).toHaveBeenLastCalledWith(
      expect.objectContaining({
        feedback_id: "fb-1",
        antwort_auf: "e-rf-1",
        aktion: "so-bauen",
        ausgewaehlte_option: "Unten",
        freitext: "Kurzer Zusatz",
      }),
      true,
    );
    expect(host.querySelector('[data-testid="feedback-dev-meldung"]')?.textContent).toContain(
      "„So bauen“ (Unten, mit Kurznotiz) in Offline-Warteschlange gespeichert.",
    );
    expect(notizFeld.value).toBe("");
  });
});

describe("Status-Filter und Live-Suche der Threads", () => {
  const eintrag = (
    id: string,
    art: FeedbackThread["eintraege"][number]["art"],
    text: string,
    rest: Partial<FeedbackThread["eintraege"][number]> = {},
  ) => ({ id, art, text, erstellt: "2026-12-22T10:00:00Z", ...rest });
  const thread = (
    feedback_id: string,
    titel: string,
    eintraege: FeedbackThread["eintraege"],
    rest: Partial<FeedbackThread> = {},
  ): FeedbackThread => ({
    feedback_id,
    titel,
    status: "in-arbeit",
    eintraege,
    offene_rueckfragen: 0,
    offene_vorschauen: 0,
    benoetigt_aufmerksamkeit: false,
    ...rest,
  });

  const threads: FeedbackThread[] = [
    thread("fb-frage", "Leiste kleben", [eintrag("r1", "rueckfrage", "Oben oder unten?")], {
      offene_rueckfragen: 1,
      benoetigt_aufmerksamkeit: true,
    }),
    // The core does not count acceptance checks as attention, the filter still has to find them.
    thread("fb-abnahme", "Export repariert", [
      eintrag("a1", "abnahme", "Bitte prüfen.", { release_version: "0.8.62" }),
    ]),
    thread("fb-fertig", "Schrift größer", [
      eintrag("r2", "rueckfrage", "Wie groß?"),
      eintrag("n2", "nutzer-antwort", "Zwei Pixel", { antwort_auf: "r2" }),
    ]),
    thread("fb-zu", "Alte Abnahme", [eintrag("a3", "abnahme", "Prüfen?")], { status: "erledigt" }),
    thread("fb-neu", "Noch ohne Verlauf", [], { status: "neu" }),
  ];

  const q = <T extends HTMLElement>(id: string) => document.querySelector<T>(`[data-testid="${id}"]`);
  const titel = () =>
    Array.from(document.querySelectorAll(".feedback-dev-thread-titel")).map((e) => e.textContent);
  const klick = (id: string) => act(async () => q(id)!.click());
  const tippe = (wert: string) =>
    act(async () => {
      const feld = q<HTMLInputElement>("feedback-suche")!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, wert);
      feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
  const rendere = (liste = threads, key?: string) =>
    act(async () => {
      root.render(
        <FeedbackThreadAnsicht key={key} api={baueMockApi({ threadsLaden: vi.fn(async () => liste) })} />,
      );
    });

  it("filtert nach den 3 Gruppen (Standard Braucht mich), zählt richtig und zeigt nur sichtbare Threads im Detail", async () => {
    await rendere();
    expect(q("feedback-filter")?.classList.contains("filter-leiste")).toBe(true);
    expect(q("feedback-filter")?.querySelector('[role="group"]')?.getAttribute("aria-label")).toBe(
      "Threads nach Status filtern",
    );
    expect(q("feedback-filter-braucht-mich")!.textContent).toBe("Braucht mich2");
    expect(q("feedback-filter-laeuft")!.textContent).toBe("Läuft2");
    expect(q("feedback-filter-erledigt")!.textContent).toBe("Erledigt1");
    expect(q("feedback-filter-braucht-mich")!.getAttribute("aria-pressed")).toBe("true");
    expect(titel()).toEqual(["Leiste kleben", "Export repariert"]);

    await klick("feedback-filter-laeuft");
    expect(titel()).toEqual(["Schrift größer", "Noch ohne Verlauf"]);
    expect(q("feedback-filter-laeuft")!.getAttribute("aria-pressed")).toBe("true");
    expect(q("feedback-dev-detail")!.getAttribute("aria-label")).toBe("Thread: Schrift größer");

    await klick("feedback-filter-erledigt");
    expect(titel()).toEqual(["Alte Abnahme"]);
    expect(q("feedback-dev-detail")!.getAttribute("aria-label")).toBe("Thread: Alte Abnahme");

    // Switching back to "Braucht mich" restores the matching thread in detail.
    await klick("feedback-filter-braucht-mich");
    expect(q("feedback-dev-detail")!.getAttribute("aria-label")).toBe("Thread: Leiste kleben");
  });

  it("zeigt im Detail-Feld immer den vollen Feedback-Text und Screenshot — auch bei neu-Threads", async () => {
    const vollerText =
      "Das ist ein langer eigener Feedback-Text mit über sechzig Zeichen.\nZweite Zeile erklärt den Fehler genau.\n\n## Debug\n- Fenster: 1280x720";
    const pngUrl = "data:image/png;base64,iVBORw0KGgo=";
    const screenshotLaden = vi.fn(async () => pngUrl);
    const neuThread = thread("fb-neu-lang", "Das ist ein langer eigener Feedback-Text mit über sechzig", [], {
      status: "neu",
      text: vollerText,
      screenshot: "bilder/fb-neu-lang.png",
    });

    await act(async () => {
      root.render(
        <FeedbackThreadAnsicht
          api={baueMockApi({
            threadsLaden: vi.fn(async () => [neuThread]),
            screenshotLaden,
          })}
        />,
      );
    });

    await klick("feedback-filter-laeuft");
    expect(q("feedback-dev-ursprung-text")!.textContent).toBe(
      "Das ist ein langer eigener Feedback-Text mit über sechzig Zeichen.\nZweite Zeile erklärt den Fehler genau.",
    );
    expect(q("feedback-dev-diagnose")!.textContent).toContain("Fenster: 1280x720");
    expect(q("feedback-dev-verlauf-leer")!.textContent).toContain("Noch keine Antworten.");
    expect(screenshotLaden).toHaveBeenCalledWith("fb-neu-lang");
    const img = q("feedback-dev-screenshot")?.querySelector("img");
    expect(img?.getAttribute("src")).toBe(pngUrl);
  });

  it("sucht live in Titel, vollem Text, Verlauf und Art; die Zähler folgen der Suche", async () => {
    await rendere();
    await tippe("  GRÖSSER ");
    expect(q("feedback-filter-braucht-mich")!.textContent).toBe("Braucht mich0");
    expect(q("feedback-filter-laeuft")!.textContent).toBe("Läuft1");
    await klick("feedback-filter-laeuft");
    expect(titel()).toEqual(["Schrift größer"]);
    await tippe("  GRÖßER ");
    expect(titel()).toEqual(["Schrift größer"]);
    await tippe("zwei pixel");
    expect(titel()).toEqual(["Schrift größer"]);
    await tippe("abnahme");
    expect(q("feedback-filter-braucht-mich")!.textContent).toBe("Braucht mich1");
    expect(q("feedback-filter-erledigt")!.textContent).toBe("Erledigt1");
    await klick("feedback-filter-braucht-mich");
    expect(titel()).toEqual(["Export repariert"]);
    // Versions are found both as shown ("v0.8.62") and as the bare number.
    for (const version of ["v0.8.62", "0.8.62"]) {
      await tippe(version);
      expect(titel()).toEqual(["Export repariert"]);
    }

    await klick("feedback-suche-leeren");
    expect(titel()).toEqual(["Leiste kleben", "Export repariert"]);
    expect(document.activeElement).toBe(q("feedback-suche"));
    expect(q("feedback-suche-leeren")).toBeNull();
  });

  it.each([
    ["ART_LABEL Rückfrage without umlaut", "ruckfrage", ["Leiste kleben"]],
    ["title Prüfung without umlaut", "prufung", ["Prüfung starten"]],
    ["title Prüfung decomposed NFD", "Prüfung".normalize("NFD"), ["Prüfung starten"]],
    ["title Größe with o and ss", "grosse", ["Größe anpassen"]],
    ["title Größe with ß", "Größe", ["Größe anpassen"]],
    ["entry text ä without umlaut", "anderung", ["Prüfung starten"]],
    ["ansicht ü without umlaut", "ubersicht", ["Größe anpassen"]],
    ["variant title ß and ü without dots", "grosszugig", ["Variante prüfen"]],
  ])("findet Umlaute und ß unabhängig von Schreibweise (%s: %s) (#2855)", async (_wo, wert, erwartet) => {
    const umlautThreads: FeedbackThread[] = [
      thread("fb-rf", "Leiste kleben", [eintrag("e1", "rueckfrage", "Oben oder unten?")]),
      thread("fb-pr", "Prüfung starten", [eintrag("e2", "info", "Änderung nach dem Lauf")]),
      thread("fb-gr", "Größe anpassen", [eintrag("e3", "status", "Offen")], {
        ansicht: "Übersicht".normalize("NFD"),
      }),
      thread("fb-var", "Variante prüfen", [
        eintrag("e4", "vorschau", "Vergleich", {
          varianten: [
            {
              id: "A",
              titel: "Großzügig",
              beschreibung: "Mehr Platz.",
              html: "<div>A</div>",
              sanitization: {
                bereinigt: false,
                bytes_vorher: 12,
                bytes_nachher: 12,
                limit_bytes: 32768,
              },
            },
          ],
        }),
      ]),
    ];
    await rendere(umlautThreads);
    await klick("feedback-filter-laeuft");
    await tippe(wert);
    expect(titel()).toEqual(erwartet);
  });

  it("zeigt den Leer-Zustand und setzt Filter und Suche zurück", async () => {
    await rendere();
    await klick("feedback-filter-laeuft");
    await tippe("xyz");
    const leer = q("feedback-filter-leer")!;
    expect(leer.classList.contains("filter-leer")).toBe(true);
    expect(leer.getAttribute("role")).toBe("status");
    expect(leer.textContent).toContain("Keine Threads für „xyz“ unter „Läuft“.");
    expect(q("feedback-dev-detail")).toBeNull();

    await klick("feedback-filter-reset");
    expect(titel()).toEqual(["Schrift größer", "Noch ohne Verlauf"]);
    expect(q<HTMLInputElement>("feedback-suche")!.value).toBe("");
    expect(q("feedback-filter-laeuft")!.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(q("feedback-suche"));

    // Also covers empty state without search text (status filter alone leaves 0 hits).
    await rendere([threads[0]], "einzeln");
    await klick("feedback-filter-erledigt");
    expect(q("feedback-filter-leer")!.textContent).toContain("Keine Threads unter „Erledigt“.");
    await klick("feedback-filter-reset");
    expect(titel()).toEqual(["Leiste kleben"]);
    expect(q("feedback-filter-braucht-mich")!.getAttribute("aria-pressed")).toBe("true");
    expect(document.activeElement).toBe(q("feedback-suche"));
  });

  it("blendet die Filterleiste ohne Threads aus", async () => {
    await rendere([]);
    expect(q("feedback-filter")).toBeNull();
    expect(q("feedback-dev-leer")).not.toBeNull();
  });

  it("Ctrl+Shift+M öffnet bzw. wechselt FeedbackOverlay immer direkt in den Reiter Neu mit Fokus im Eingabefeld", async () => {
    setzeEntwicklerModus(true);
    const api = baueMockApi({ threadsLaden: vi.fn(async () => threads) });
    await act(async () => {
      root.render(<FeedbackOverlay offen onSchliesse={() => {}} threadApi={api} />);
    });

    // Switch to Threads tab while open, then press Ctrl+Shift+M -> must jump straight back to Neu + focus textarea.
    await klick("feedback-tab-threads");
    expect(q("feedback-tab-threads")!.getAttribute("aria-selected")).toBe("true");

    await act(async () => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "M", ctrlKey: true, shiftKey: true, bubbles: true, cancelable: true }),
      );
      await new Promise((r) => window.setTimeout(r, 10));
    });
    expect(q("feedback-tab-neu")!.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement?.tagName).toBe("TEXTAREA");

    // Leave on Threads, close, and reopen -> must start in Neu with textarea focused.
    await klick("feedback-tab-threads");
    expect(q("feedback-tab-threads")!.getAttribute("aria-selected")).toBe("true");
    await act(async () => {
      root.render(<FeedbackOverlay offen={false} onSchliesse={() => {}} threadApi={api} />);
    });
    await act(async () => {
      root.render(<FeedbackOverlay offen onSchliesse={() => {}} threadApi={api} />);
    });
    expect(q("feedback-tab-neu")!.getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement?.tagName).toBe("TEXTAREA");
  });

  it("Esc leert erst die Suche und schließt das Fenster erst beim zweiten Mal", async () => {
    setzeEntwicklerModus(true);
    const onSchliesse = vi.fn();
    await act(async () => {
      root.render(
        <FeedbackOverlay
          offen
          onSchliesse={onSchliesse}
          threadApi={baueMockApi({ threadsLaden: vi.fn(async () => threads) })}
        />,
      );
    });
    if (!q("feedback-suche")) await klick("feedback-tab-threads");
    const esc = () =>
      act(async () => {
        q("feedback-suche")!.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
    q<HTMLInputElement>("feedback-suche")!.focus();
    await tippe("leiste");
    await esc();
    expect(q<HTMLInputElement>("feedback-suche")!.value).toBe("");
    expect(document.activeElement).toBe(q("feedback-suche"));
    expect(onSchliesse).not.toHaveBeenCalled();
    await esc();
    expect(onSchliesse).toHaveBeenCalledTimes(1);
  });

  it("zeigt Problembeschreibung, 3 Lösungs-Optionen mit Empfohlen-Badge (3391) und Esc schließt nur die Großansicht (3384)", async () => {
    setzeEntwicklerModus(true);
    const onSchliesse = vi.fn();
    const empfehlungsThread: FeedbackThread = {
      feedback_id: "fb-empf",
      titel: "Popup-Aufteilung festlegen",
      status: "in-arbeit",
      eintraege: [
        {
          id: "e-vs-empf",
          art: "vorschau",
          erstellt: "2026-12-30T11:00:00Z",
          text: "Das Popup war zu schmal und Optionen waren schwer zu vergleichen.",
          varianten: [
            {
              id: "A",
              titel: "Schmal",
              beschreibung: "Bleibt kompakt in der Ecke.",
              html: "<div>Option A</div>",
              sanitization: { bereinigt: false, bytes_vorher: 20, bytes_nachher: 20, limit_bytes: 32768 },
            },
            {
              id: "B",
              titel: "Zentriertes Popup (Empfohlen)",
              beschreibung: "Großzügig zentriert mit klarem Vergleich.",
              html: "<div>Option B</div>",
              sanitization: { bereinigt: false, bytes_vorher: 20, bytes_nachher: 20, limit_bytes: 32768 },
            },
            {
              id: "C",
              titel: "Geteilte Ansicht",
              beschreibung: "Listet alle Vorschauen untereinander.",
              html: "<div>Option C</div>",
              sanitization: { bereinigt: false, bytes_vorher: 20, bytes_nachher: 20, limit_bytes: 32768 },
            },
          ],
        },
      ],
      offene_rueckfragen: 0,
      offene_vorschauen: 1,
      benoetigt_aufmerksamkeit: true,
    };

    await act(async () => {
      root.render(
        <FeedbackOverlay
          offen
          startAnsicht="threads"
          onSchliesse={onSchliesse}
          threadApi={baueMockApi({ threadsLaden: vi.fn(async () => [empfehlungsThread]) })}
        />,
      );
    });

    // Centered popup default when no user-saved position exists (3431).
    const fbDialog = document.querySelector<HTMLElement>(".feedback.feedback-dev-weit")!;
    expect(fbDialog).not.toBeNull();
    expect(fbDialog.hasAttribute("data-frei-pos")).toBe(false);

    // Problem description + 3 solution options + recommended badge on B (3391).
    expect(q("vorschau-problembeschreibung")?.textContent).toContain("Das Popup war zu schmal");
    expect(q("variante-tab-A")?.textContent).toContain("Bleibt kompakt in der Ecke.");
    expect(q("variante-tab-B")?.textContent).toContain("Großzügig zentriert");
    expect(q("variante-tab-C")?.textContent).toContain("untereinander");
    expect(q("variante-empfohlen-A")).toBeNull();
    expect(q("variante-empfohlen-B")?.textContent).toBe("Empfohlen");
    expect(q("variante-empfohlen-C")).toBeNull();
    expect(q("variante-tab-B")?.hasAttribute("data-empfohlen")).toBe(true);

    // Fullscreen modal opens, switches variant to B, and Escape closes ONLY the modal (not FeedbackOverlay) (3384).
    await klick("vorschau-grossansicht-knopf");
    const vollbild = q("vorschau-grossansicht-dialog")!;
    expect(vollbild).not.toBeNull();
    await klick("vollbild-variante-tab-B");
    expect(vollbild.querySelector('iframe[data-testid="vorschau-vollbild-iframe"]')?.getAttribute("srcdoc")).toContain(
      "Option B",
    );
    expect(vollbild.querySelector('[data-testid="vorschau-empfohlen-badge"]')?.textContent).toBe("Empfohlen");

    await act(async () => {
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });
    expect(q("vorschau-grossansicht-dialog")).toBeNull();
    expect(onSchliesse).not.toHaveBeenCalled();
    // Selected variant stays synced on the parent thread view.
    expect(q("variante-tab-B")?.getAttribute("aria-selected")).toBe("true");
  });

  it("renders English thread filters, actions, and acceptance labels when app language is EN", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      await act(async () => {
        root.render(<FeedbackThreadAnsicht api={baueMockApi()} />);
      });
      expect(host.textContent).toContain("Needs me");
      expect(host.textContent).toContain("In progress");
      expect(host.textContent).toContain("Done");
      expect(q("feedback-threads-refresh")?.textContent).toBe("Refresh");
      expect(q("aktion-so-bauen-e-rf-1")?.textContent).toBe("Build this");
      expect(q("aktion-aendern-e-rf-1")?.textContent).toBe("Request changes");
      expect(q("aktion-passt-e-ab-1")?.textContent).toBe("Looks good");
      expect(q("aktion-kaputt-e-ab-1")?.textContent).toBe("Still broken");
    } finally {
      act(() => setzeAppSprache("de"));
    }
  });
});
