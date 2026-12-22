// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ThemenAuswertung } from "./api";
import {
  MAX_NACHBOHR_RUNDEN,
  MuendlichPruefung,
  type MuendlichPruefungProps,
  type ThemenErgebnis,
} from "./MuendlichPruefung";

const tauri = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn() }));
vi.mock("@tauri-apps/api/core", () => tauri);

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let wurzel: HTMLDivElement;
let root: Root;

const PROMPT = "Modus: Mündliche Prüfung (keine_hilfe=true).";
type Antwort = (arg: string) => unknown;
/** Answers both commands; each test overrides only what it is about. */
function befehle(stand: Antwort, prompt: Antwort = (thema) => `${PROMPT} ${thema}`) {
  tauri.invoke.mockImplementation(async (befehl: string, args: { fach: string; thema: string }) => {
    if (befehl === "muendlich_stand_laden") return stand(args.fach);
    if (befehl === "muendlich_modus_prompt") return prompt(args.thema);
    throw new Error(`unexpected command ${befehl}`);
  });
}

async function zeige(props: Partial<MuendlichPruefungProps> = {}) {
  await act(async () => root.render(<MuendlichPruefung fach="quanten" {...props} />));
}

function finde<T extends HTMLElement = HTMLElement>(id: string): T | null {
  return wurzel.querySelector<T>(`[data-testid="${id}"]`);
}

async function klicke(id: string, nr = 0) {
  await act(async () =>
    wurzel.querySelectorAll<HTMLButtonElement>(`[data-testid="${id}"]`)[nr].click(),
  );
}

function themenNamen() {
  return Array.from(wurzel.querySelectorAll('[data-testid="mp-thema-zeile"] strong')).map(
    (el) => el.textContent,
  );
}

beforeEach(() => {
  vi.resetAllMocks();
  tauri.isTauri.mockReturnValue(true);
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
    thema: "Tunneleffekt",
    stand: "unsicher",
    trefferquote: 0,
    versuche: 1,
    letzte_abfrage: "2026-12-19T10:00:00Z",
  },
  { thema: "Wellenpaket", stand: "offen", versuche: 0 },
  {
    thema: "Entropie",
    stand: "sitzt",
    trefferquote: 1,
    versuche: 2,
    letzte_abfrage: "2026-12-01T10:00:00Z",
  },
];

describe("MuendlichPruefung", () => {
  it("loads the topics of the subject and keeps the order of the command", async () => {
    // Not the priority order on purpose: sorting belongs to lern-core, not to the view.
    befehle(() => [...BEISPIEL_THEMEN].reverse());
    await zeige();

    expect(tauri.invoke).toHaveBeenCalledTimes(1);
    expect(tauri.invoke).toHaveBeenCalledWith("muendlich_stand_laden", { fach: "quanten" });
    expect(themenNamen()).toEqual(["Entropie", "Wellenpaket", "Tunneleffekt"]);
  });

  it("shows status, hit rate and tooltips for each topic", async () => {
    befehle(() => BEISPIEL_THEMEN);
    await zeige();

    const zeilen = Array.from(wurzel.querySelectorAll('[data-testid="mp-thema-zeile"]'));
    expect(zeilen[0].textContent).toContain("Unsicher");
    expect(zeilen[0].textContent).toContain("0 %");
    expect(zeilen[0].textContent).toContain("1 Versuch");
    expect(zeilen[1].textContent).toContain("Offen");
    expect(zeilen[1].textContent).toContain("Noch nicht geprüft");
    expect(zeilen[2].textContent).toContain("Sitzt");
    expect(zeilen[2].textContent).toContain("100 %");
    pruefeAlleButtonsHabenTooltips(wurzel);
  });

  it("shows a calm empty state", async () => {
    befehle(() => []);
    await zeige();
    expect(wurzel.textContent).toContain("Keine Themen");
    expect(finde("mp-runde-starten")).toBeNull();
  });

  it("shows the loading hint only after 200 ms", async () => {
    vi.useFakeTimers();
    try {
      befehle(() => new Promise(() => {}));
      await zeige();
      expect(wurzel.textContent).not.toContain("wird geladen");
      await act(async () => vi.advanceTimersByTime(200));
      expect(wurzel.textContent).toContain("Themen-Stand wird geladen");
      expect(wurzel.textContent).not.toContain("Keine Themen");
    } finally {
      vi.useRealTimers();
    }
  });

  it("shows a load error and recovers on retry", async () => {
    befehle(() => Promise.reject("Vault nicht offen."));
    await zeige();
    expect(finde("mp-lade-fehler")?.textContent).toContain("Vault nicht offen.");
    expect(wurzel.textContent).not.toContain("Keine Themen");
    pruefeAlleButtonsHabenTooltips(wurzel);

    befehle(() => BEISPIEL_THEMEN);
    await klicke("mp-neu-laden");
    expect(finde("mp-lade-fehler")).toBeNull();
    expect(themenNamen()).toHaveLength(3);
  });

  it("explains itself outside of Tauri without calling a command", async () => {
    tauri.isTauri.mockReturnValue(false);
    await zeige();
    expect(finde("mp-lade-fehler")?.textContent).toContain("nur in der App verfügbar");
    expect(tauri.invoke).not.toHaveBeenCalled();
  });

  it("fetches the examiner prompt for each topic when its questioning starts", async () => {
    const onPrueferPrompt = vi.fn();
    befehle(() => BEISPIEL_THEMEN);
    await zeige({ onPrueferPrompt });
    await klicke("mp-runde-starten");
    expect(tauri.invoke).toHaveBeenLastCalledWith("muendlich_modus_prompt", {
      thema: "Tunneleffekt",
    });
    await klicke("mp-bewerten-sitzt");
    await klicke("mp-naechstes-thema");
    expect(onPrueferPrompt.mock.calls.map(([daten]) => daten)).toEqual([
      { thema: "Tunneleffekt", prompt: `${PROMPT} Tunneleffekt` },
      { thema: "Wellenpaket", prompt: `${PROMPT} Wellenpaket` },
    ]);
  });

  it("stays in the overview when the prompt fails and can start again", async () => {
    befehle(
      () => BEISPIEL_THEMEN,
      () => Promise.reject("Kein Prompt."),
    );
    await zeige();
    await klicke("mp-runde-starten");
    expect(finde("mp-start-fehler")?.textContent).toContain("Kein Prompt.");
    expect(finde("mp-keine-hilfe-banner")).toBeNull();
    expect(themenNamen()).toHaveLength(3);

    befehle(() => BEISPIEL_THEMEN);
    await klicke("mp-runde-starten");
    expect(finde("mp-start-fehler")).toBeNull();
    expect(finde("mp-phase-anzeige")?.textContent).toContain("Frage");
  });

  it("keeps the result when the prompt of the next topic fails", async () => {
    befehle(
      () => BEISPIEL_THEMEN,
      (thema) => (thema === "Wellenpaket" ? Promise.reject("Kein Prompt.") : PROMPT),
    );
    await zeige();
    await klicke("mp-runde-starten");
    await klicke("mp-bewerten-sitzt");
    await klicke("mp-naechstes-thema");
    expect(finde("mp-start-fehler")).not.toBeNull();
    expect(finde("mp-ergebnis-box")?.textContent).toContain("Tunneleffekt");
  });

  it("ignores a prompt that arrives after the exam was aborted", async () => {
    const onPrueferPrompt = vi.fn();
    let liefere!: (prompt: string) => void;
    befehle(
      () => BEISPIEL_THEMEN,
      (thema) => (thema === "Wellenpaket" ? new Promise((r) => (liefere = r)) : PROMPT),
    );
    await zeige({ onPrueferPrompt });
    await klicke("mp-runde-starten");
    await klicke("mp-bewerten-sitzt");
    await klicke("mp-naechstes-thema");
    await klicke("mp-abbrechen");
    await act(async () => liefere(PROMPT));
    expect(onPrueferPrompt).toHaveBeenCalledTimes(1);
    expect(finde("mp-keine-hilfe-banner")).toBeNull();
    expect(finde<HTMLButtonElement>("mp-runde-starten")!.disabled).toBe(false);
  });

  it("drops the late answer of the previous subject", async () => {
    let liefere!: (themen: ThemenAuswertung[]) => void;
    befehle((fach) =>
      fach === "quanten" ? new Promise((r) => (liefere = r)) : [BEISPIEL_THEMEN[2]],
    );
    await zeige();
    await zeige({ fach: "thermo" });
    await act(async () => liefere(BEISPIEL_THEMEN));
    expect(themenNamen()).toEqual(["Entropie"]);
  });

  it("runs a full phase cycle Bereit -> Frage -> Nachbohren 1/2 -> Nachbohren 2/2 -> Bewertet", async () => {
    const onAntwortGesendet = vi.fn();
    const onBewertet = vi.fn();
    const onRundeBeendet = vi.fn();

    const themen: ThemenAuswertung[] = [
      { thema: "Tunneleffekt", stand: "unsicher", trefferquote: 0.25, versuche: 2 },
      { thema: "Wellenpaket", stand: "offen", versuche: 0 },
    ];

    befehle(() => themen);
    await zeige({ sprachStatus: "bereit", onAntwortGesendet, onBewertet, onRundeBeendet });

    // Start full round -> Frage on highest-priority topic (Tunneleffekt)
    await act(async () => {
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
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-antwort-absenden"]')!.click();
    });
    expect(onAntwortGesendet).toHaveBeenCalledWith({
      thema: "Tunneleffekt",
      phase: { phase: "frage" },
      antwort: "Exponentieller Abfall der Wellenfunktion in der Barriere.",
    });

    // Nachbohren 1/2
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-nachbohren"]')!.click();
    });
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain(
      `Nachbohren 1/${MAX_NACHBOHR_RUNDEN}`,
    );

    // Nachbohren 2/2
    await act(async () => {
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
    await act(async () => {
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
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-naechstes-thema"]')!.click();
    });
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain("Frage");
    expect(wurzel.textContent).toContain("Wellenpaket");

    // Rate directly from Frage as unsicher
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-bewerten-unsicher"]')!.click();
    });
    expect(onBewertet).toHaveBeenCalledTimes(2);
    expect(onBewertet.mock.calls[1][0]).toMatchObject({
      thema: "Wellenpaket",
      urteil: "unsicher",
      nachbohr_runden: 0,
    });

    // Finish round after last topic -> callback + return to overview
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-runde-abschliessen"]')!.click();
    });
    expect(onRundeBeendet).toHaveBeenCalledTimes(1);
    expect(onRundeBeendet.mock.calls[0][0]).toHaveLength(2);
    expect(wurzel.querySelector('[data-testid="mp-runde-starten"]')).not.toBeNull();
  });

  it("supports direct single-topic start and clean abort/reset back to the topic list", async () => {
    const themen: ThemenAuswertung[] = [
      { thema: "Drehimpuls", stand: "unsicher", trefferquote: 0.5, versuche: 2 },
      { thema: "Entropie", stand: "sitzt", trefferquote: 1.0, versuche: 1 },
    ];

    befehle(() => themen);
    await zeige();

    // Direct start on second topic (Entropie)
    const startButtons = wurzel.querySelectorAll<HTMLButtonElement>('[data-testid="mp-thema-starten"]');
    expect(startButtons).toHaveLength(2);
    await act(async () => {
      startButtons[1].click();
    });

    expect(wurzel.textContent).toContain("Entropie");
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain("Frage");

    // Enter text and advance one follow-up round, then abort
    const textarea = wurzel.querySelector<HTMLTextAreaElement>('[data-testid="mp-antwort-eingabe"]')!;
    act(() => setTextArea(textarea, "Vorläufige Antwort"));
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-nachbohren"]')!.click();
    });
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain(
      "Nachbohren 1/2",
    );

    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[data-testid="mp-abbrechen"]')!.click();
    });

    // Back in topic overview
    expect(wurzel.querySelector('[data-testid="mp-runde-starten"]')).not.toBeNull();
    expect(wurzel.querySelector('[data-testid="mp-keine-hilfe-banner"]')).toBeNull();

    // Starting again begins cleanly in Frage with empty input
    await act(async () => {
      wurzel.querySelectorAll<HTMLButtonElement>('[data-testid="mp-thema-starten"]')[0].click();
    });
    expect(wurzel.textContent).toContain("Drehimpuls");
    expect(wurzel.querySelector('[data-testid="mp-phase-anzeige"]')?.textContent).toContain("Frage");
    expect(
      wurzel.querySelector<HTMLTextAreaElement>('[data-testid="mp-antwort-eingabe"]')!.value,
    ).toBe("");
  });
});
