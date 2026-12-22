// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  MAX_NACHBOHR_RUNDEN,
  MuendlichPruefung,
  sortiereThemenNachPrioritaet,
  type ThemenAuswertung,
  type ThemenErgebnis,
} from "./MuendlichPruefung";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let wurzel: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
});

afterEach(() => {
  act(() => root.unmount());
  wurzel.remove();
});

function setTextArea(el: HTMLTextAreaElement, wert: string) {
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(el, wert);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function setInput(el: HTMLInputElement, wert: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, wert);
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}

function pruefeAlleButtonsHabenTooltips(container: HTMLElement) {
  const buttons = Array.from(container.querySelectorAll("button"));
  expect(buttons.length).toBeGreaterThan(0);
  for (const btn of buttons) {
    expect(btn.getAttribute("title")?.trim(), `button missing title: ${btn.outerHTML}`).toBeTruthy();
    expect(
      btn.getAttribute("aria-label")?.trim(),
      `button missing aria-label: ${btn.outerHTML}`,
    ).toBeTruthy();
  }
}

const BEISPIEL_THEMEN: ThemenAuswertung[] = [
  {
    thema: "Sitzt Neu",
    stand: "sitzt",
    trefferquote: 1.0,
    versuche: 3,
    letzte_abfrage: "2026-12-18T10:00:00Z",
  },
  {
    thema: "Offen B",
    stand: "offen",
    trefferquote: null,
    versuche: 0,
    letzte_abfrage: null,
  },
  {
    thema: "Unsicher Neu",
    stand: "unsicher",
    trefferquote: 0.5,
    versuche: 2,
    letzte_abfrage: "2026-12-15T10:00:00Z",
  },
  {
    thema: "Sitzt Alt",
    stand: "sitzt",
    trefferquote: 1.0,
    versuche: 2,
    letzte_abfrage: "2026-12-01T10:00:00Z",
  },
  {
    thema: "Unsicher Schlecht",
    stand: "unsicher",
    trefferquote: 0.0,
    versuche: 1,
    letzte_abfrage: "2026-12-19T10:00:00Z",
  },
  {
    thema: "Offen A",
    stand: "offen",
    trefferquote: null,
    versuche: 0,
    letzte_abfrage: null,
  },
  {
    thema: "Unsicher Alt",
    stand: "unsicher",
    trefferquote: 0.5,
    versuche: 2,
    letzte_abfrage: "2026-12-05T10:00:00Z",
  },
];

describe("sortiereThemenNachPrioritaet", () => {
  it("orders unsicher (lowest quote, oldest) -> offen -> sits (oldest) with deterministic tie-breaking", () => {
    const sortiert = sortiereThemenNachPrioritaet(BEISPIEL_THEMEN);
    expect(sortiert.map((t) => t.thema)).toEqual([
      "Unsicher Schlecht",
      "Unsicher Alt",
      "Unsicher Neu",
      "Offen A",
      "Offen B",
      "Sitzt Alt",
      "Sitzt Neu",
    ]);
  });

  it("does not mutate the input array and normalizes whitespace/case for tie-breaking", () => {
    const eingabe: ThemenAuswertung[] = [
      { thema: "zeta", stand: "offen" },
      { thema: "  Alpha  ", stand: "offen" },
      { thema: "beta", stand: "offen" },
    ];
    const kopie = [...eingabe];
    const sortiert = sortiereThemenNachPrioritaet(eingabe);
    expect(eingabe).toEqual(kopie);
    expect(sortiert.map((t) => t.thema)).toEqual(["  Alpha  ", "beta", "zeta"]);
  });
});

describe("MuendlichPruefung", () => {
  it("renders a calm empty state when no topics are provided", () => {
    act(() => {
      root.render(<MuendlichPruefung themen={[]} />);
    });

    expect(wurzel.textContent).toContain("Keine Themen");
    expect(wurzel.querySelector('[data-testid="mp-runde-starten"]')).toBeNull();
  });

  it("displays sorted topic overview with status badges, hit rates, last query, and tooltips", () => {
    act(() => {
      root.render(<MuendlichPruefung themen={BEISPIEL_THEMEN} />);
    });

    const zeilen = Array.from(wurzel.querySelectorAll<HTMLElement>('[data-testid="mp-thema-zeile"]'));
    expect(zeilen).toHaveLength(BEISPIEL_THEMEN.length);
    expect(zeilen[0].textContent).toContain("Unsicher Schlecht");
    expect(zeilen[0].textContent).toContain("Unsicher");
    expect(zeilen[0].textContent).toContain("0 %");
    expect(zeilen[3].textContent).toContain("Offen A");
    expect(zeilen[3].textContent).toContain("Offen");
    expect(zeilen[5].textContent).toContain("Sitzt Alt");
    expect(zeilen[5].textContent).toContain("Sitzt");
    expect(zeilen[5].textContent).toContain("100 %");

    pruefeAlleButtonsHabenTooltips(wurzel);
  });

  it("runs a full phase cycle Bereit -> Frage -> Nachbohren 1/2 -> Nachbohren 2/2 -> Bewertet", () => {
    const onAntwortGesendet = vi.fn();
    const onBewertet = vi.fn();
    const onRundeBeendet = vi.fn();

    const themen: ThemenAuswertung[] = [
      { thema: "Tunneleffekt", stand: "unsicher", trefferquote: 0.25, versuche: 2 },
      { thema: "Wellenpaket", stand: "offen" },
    ];

    act(() => {
      root.render(
        <MuendlichPruefung
          themen={themen}
          sprachStatus="bereit"
          onAntwortGesendet={onAntwortGesendet}
          onBewertet={onBewertet}
          onRundeBeendet={onRundeBeendet}
        />,
      );
    });

    // Start full round -> Frage on highest-priority topic (Tunneleffekt)
    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-runde-starten"]')!.click();
    });

    const banner = wurzel.querySelector<HTMLElement>('[data-testid="mp-keine-hilfe-banner"]');
    expect(banner?.textContent).toContain("Prüfungsmodus · keine Hilfe");
    expect(banner?.getAttribute("aria-live")).toBe("polite");

    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain("Frage");
    expect(wurzel.querySelector('[data-testid="mp-sprach-status"]')?.textContent).toContain(
      "Sprache: Bereit",
    );
    expect(wurzel.textContent).toContain("Tunneleffekt");
    pruefeAlleButtonsHabenTooltips(wurzel);

    // Submit answer in Frage phase
    const textarea = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="mp-antwort-eingabe"]')!;
    act(() => setTextArea(textarea, "Exponentieller Abfall der Wellenfunktion in der Barriere."));
    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-antwort-absenden"]')!.click();
    });
    expect(onAntwortGesendet).toHaveBeenCalledWith({
      thema: "Tunneleffekt",
      phase: { phase: "frage" },
      antwort: "Exponentieller Abfall der Wellenfunktion in der Barriere.",
    });

    // Nachbohren 1/2
    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-nachbohren"]')!.click();
    });
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain(
      `Nachbohren 1/${MAX_NACHBOHR_RUNDEN}`,
    );

    // Nachbohren 2/2
    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-nachbohren"]')!.click();
    });
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain(
      `Nachbohren 2/${MAX_NACHBOHR_RUNDEN}`,
    );

    // Max follow-up rounds reached -> Nachbohren button disabled
    const nachbohrBtn = wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-nachbohren"]')!;
    expect(nachbohrBtn.disabled).toBe(true);

    // Rate as sitzt with custom rationale
    const begruendungInput = wurzel.querySelector<HTMLInputElement>('[data-testid="mp-begruendung"]')!;
    act(() => setInput(begruendungInput, "WKB-Näherung und Grenzfall sauber erklärt."));
    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-bewerten-sitzt"]')!.click();
    });

    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain("Bewertet");
    expect(onBewertet).toHaveBeenCalledTimes(1);
    const erstesErgebnis: ThemenErgebnis = onBewertet.mock.calls[0][0];
    expect(erstesErgebnis).toEqual({
      thema: "Tunneleffekt",
      urteil: "sitzt",
      nachbohr_runden: 2,
      begruendung: "WKB-Näherung und Grenzfall sauber erklärt.",
      antworten: ["Exponentieller Abfall der Wellenfunktion in der Barriere."],
    });
    pruefeAlleButtonsHabenTooltips(wurzel);

    // Advance to next topic (Wellenpaket)
    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-naechstes-thema"]')!.click();
    });
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain("Frage");
    expect(wurzel.textContent).toContain("Wellenpaket");

    // Rate directly from Frage as unsicher
    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-bewerten-unsicher"]')!.click();
    });
    expect(onBewertet).toHaveBeenCalledTimes(2);
    expect(onBewertet.mock.calls[1][0]).toMatchObject({
      thema: "Wellenpaket",
      urteil: "unsicher",
      nachbohr_runden: 0,
    });

    // Finish round after last topic -> callback + return to overview
    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-runde-abschliessen"]')!.click();
    });
    expect(onRundeBeendet).toHaveBeenCalledTimes(1);
    expect(onRundeBeendet.mock.calls[0][0]).toHaveLength(2);
    expect(wurzel.querySelector('[data-testid="mp-runde-starten"]')).not.toBeNull();
  });

  it("supports direct single-topic start and clean abort/reset back to the topic list", () => {
    const themen: ThemenAuswertung[] = [
      { thema: "Drehimpuls", stand: "unsicher", trefferquote: 0.5 },
      { thema: "Entropie", stand: "sitzt", trefferquote: 1.0 },
    ];

    act(() => {
      root.render(<MuendlichPruefung themen={themen} />);
    });

    // Direct start on second topic (Entropie)
    const startButtons = wurzel.querySelectorAll<HTMLButtonElement>('[data-testid="mp-thema-starten"]');
    expect(startButtons).toHaveLength(2);
    act(() => {
      startButtons[1].click();
    });

    expect(wurzel.textContent).toContain("Entropie");
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain("Frage");

    // Enter text and advance one follow-up round, then abort
    const textarea = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="mp-antwort-eingabe"]')!;
    act(() => setTextArea(textarea, "Vorläufige Antwort"));
    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-nachbohren"]')!.click();
    });
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain(
      "Nachbohren 1/2",
    );

    act(() => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-abbrechen"]')!.click();
    });

    // Back in topic overview
    expect(wurzel.querySelector('[data-testid="mp-runde-starten"]')).not.toBeNull();
    expect(wurzel.querySelector('[data-testid="mp-keine-hilfe-banner"]')).toBeNull();

    // Starting again begins cleanly in Frage with empty input
    act(() => {
      wurzel.querySelectorAll<HTMLButtonElement>('[data-testid="mp-thema-starten"]')[0].click();
    });
    expect(wurzel.textContent).toContain("Drehimpuls");
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain("Frage");
    expect(
      wurzel.querySelector<HTMLTextAreaElement>('[data-testid="mp-antwort-eingabe"]')!.value,
    ).toBe("");
  });
});
