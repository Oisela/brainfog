// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GespeichertKopf, GespeichertRahmen } from "../einstellungen/gespeichert";
import { GESPRAECHSWEG_KEY } from "../sprache/live";
import { TutorModelle } from "./TutorModelle";
import type { ArtWahl, Verbindungen, VerbindungenStand } from "./verbindungen";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), Channel: class {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MODELLE = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", hinweis: "Stark" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", hinweis: "Mittel" },
];
const API_ART: ArtWahl = { art: "anthropic-api", name: "API-Schlüssel", modelle: MODELLE };
const ABO_ART: ArtWahl = { art: "claude-abo", name: "Claude-Abo", modelle: MODELLE };
const ELEVEN_ART: ArtWahl = { art: "elevenlabs", name: "ElevenLabs", modelle: [] };

const DATEN: Verbindungen = {
  schema: "verbindungen/1",
  tutoren: { frei: "api" },
  verbindungen: [
    {
      id: "api",
      name: "API-Schlüssel",
      art: "anthropic-api",
      modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5" },
      schluessel: "anthropic-api-key",
    },
    {
      id: "abo",
      name: "Claude-Abo",
      art: "claude-abo",
      modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5" },
    },
    {
      id: "stimme",
      name: "ElevenLabs",
      art: "elevenlabs",
      modelle: { normal: "", schnell: "" },
      schluessel: "elevenlabs-api-key-stimme",
    },
  ],
};

function fake(stand: Partial<VerbindungenStand> = {}) {
  const gespeichert: Verbindungen[] = [];
  const api = {
    lesen: async (): Promise<VerbindungenStand> => ({
      daten: DATEN,
      arten: [API_ART, ABO_ART, ELEVEN_ART],
      schluessel_da: { api: true },
      kaputt: null,
      ...stand,
    }),
    speichern: vi.fn(async (d: Verbindungen) => {
      gespeichert.push(d);
    }),
  };
  return { api, gespeichert };
}

async function zeige(api: ReturnType<typeof fake>["api"], onVerbindungen?: () => void, onLiveModus?: () => void) {
  const div = document.createElement("div");
  document.body.append(div);
  await act(async () =>
    createRoot(div).render(
      <GespeichertRahmen>
        <GespeichertKopf />
        <TutorModelle api={api} onVerbindungen={onVerbindungen} onLiveModus={onLiveModus} />
      </GespeichertRahmen>,
    ),
  );
  return div;
}

async function waehle(sel: HTMLSelectElement, wert: string) {
  await act(async () => {
    sel.value = wert;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

describe("TutorModelle (0.8.22, VB1)", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 11, 21, 40) }));
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
    localStorage.removeItem(GESPRAECHSWEG_KEY);
  });

  it("says that Gemini Live replaces only the spoken conversation and links to the live mode (#1329)", async () => {
    const hinweis = (div: HTMLElement) => div.querySelector('[data-testid="tutor-gemini-live-hinweis"]');
    expect(hinweis(await zeige(fake().api))).toBeNull();

    localStorage.setItem(GESPRAECHSWEG_KEY, "gemini_live");
    const onLiveModus = vi.fn();
    const div = await zeige(fake().api, undefined, onLiveModus);
    expect(hinweis(div)!.textContent).toContain("Live (gesprochen) läuft über Gemini Live; getippt nimmt der Tutor dieses Modell.");
    await act(async () => hinweis(div)!.querySelector<HTMLButtonElement>("button")!.click());
    expect(onLiveModus).toHaveBeenCalledTimes(1);
  });

  it("lets the user pick default model and effort for conversation and lessons, excluding voice-only connections", async () => {
    const { api, gespeichert } = fake();
    const div = await zeige(api);

    const gespraechModell = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Gespräch"]')!;
    const gespraechAufwand = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Aufwand für Gespräch"]')!;
    const lektionModell = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Lektion"]')!;
    const lektionAufwand = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Aufwand für Lektion"]')!;

    expect(gespraechModell.value).toBe("api\nclaude-sonnet-5-5");
    expect(gespraechAufwand.value).toBe("auto");
    expect([...gespraechAufwand.options].map((o) => o.value)).toEqual(["auto", "low", "medium", "high"]);
    expect(lektionModell.value).toBe("api\nclaude-opus-5-5");
    expect(lektionAufwand.value).toBe("medium");
    expect([...lektionAufwand.options].map((o) => o.value)).toEqual(["low", "medium", "high"]);
    expect([...gespraechModell.options].some((o) => o.value.startsWith("stimme\n"))).toBe(false);
    expect([...lektionModell.options].some((o) => o.value.startsWith("stimme\n"))).toBe(false);

    await waehle(gespraechModell, "abo\nclaude-sonnet-5-5");
    expect(gespeichert[0].tutoren.frei).toBe("abo");
    expect(gespeichert[0].tutoren.vorbereiten).toBe("api");
    expect(gespeichert[0].tutoren.gefuehrt).toBe("api");
    expect(gespeichert[0].verbindungen[1].modelle.schnell).toBe("claude-sonnet-5-5");

    await waehle(gespraechAufwand, "low");
    expect(gespeichert[1].tutoren.frei_aufwand).toBe("low");

    await waehle(lektionModell, "abo\nclaude-opus-5-5");
    expect(gespeichert[2].tutoren.vorbereiten).toBe("abo");
    expect(gespeichert[2].verbindungen[1].modelle.normal).toBe("claude-opus-5-5");
    expect(gespeichert[2].tutoren.frei).toBe("abo");

    await waehle(lektionAufwand, "high");
    expect(gespeichert[3].tutoren.vorbereiten_aufwand).toBe("high");
    expect(gespeichert[3].tutoren.frei_aufwand).toBe("low");
    expect(div.querySelector('[data-testid="tutor-modelle"]')!.textContent).toContain("Gespeichert 21:40");
  });

  it("offers the provider's fetched models in both pickers and stores one (FB3010)", async () => {
    const live = [{ id: "claude-neu-9", name: "Claude Neu 9" }];
    const { api, gespeichert } = fake({ arten: [{ ...API_ART, live }, ABO_ART, ELEVEN_ART] });
    const div = await zeige(api);
    const gespraechModell = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Gespräch"]')!;
    const lektionModell = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Lektion"]')!;
    for (const sel of [gespraechModell, lektionModell]) {
      expect([...sel.options].map((o) => o.value)).toContain("api\nclaude-neu-9");
    }
    await waehle(gespraechModell, "api\nclaude-neu-9");
    expect(gespeichert[0].verbindungen[0].modelle.schnell).toBe("claude-neu-9");

    // Offline or without a key: the built-in list alone, never an empty picker.
    document.body.innerHTML = "";
    const ohne = await zeige(fake().api);
    const opts = [...ohne.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Gespräch"]')!.options];
    expect(opts.map((o) => o.value)).toContain("api\nclaude-opus-5-5");
    expect(opts.map((o) => o.value)).not.toContain("api\nclaude-neu-9");
  });

  it("links to Verbindungen when no model connection exists or the file is broken", async () => {
    const onVerbindungen = vi.fn();
    const leer = await zeige(fake({ daten: { schema: "verbindungen/1", tutoren: {}, verbindungen: [] } }).api, onVerbindungen);
    expect(leer.textContent).toContain("Noch keine Verbindung mit Modell");
    await act(async () => leer.querySelector<HTMLButtonElement>("button")!.click());
    expect(onVerbindungen).toHaveBeenCalledTimes(1);

    const kaputt = await zeige(fake({ kaputt: "JSON kaputt" }).api, onVerbindungen);
    expect(kaputt.textContent).toContain("lässt sich nicht lesen");
    await act(async () => kaputt.querySelector<HTMLButtonElement>("button")!.click());
    expect(onVerbindungen).toHaveBeenCalledTimes(2);
  });

  it("includes only the configured OpenRouter models in conversation and lesson pickers (0.9, OR2016, FB3032)", async () => {
    const OR_ART: ArtWahl = {
      art: "openrouter",
      name: "OpenRouter (API-Schlüssel)",
      modelle: [
        { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", hinweis: "Vorschlag" },
        { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", hinweis: "Nicht gewählt" },
      ],
    };
    const daten: Verbindungen = {
      schema: "verbindungen/1",
      tutoren: { frei: "or1", vorbereiten: "or1" },
      verbindungen: [
        {
          id: "or1",
          name: "OpenRouter",
          art: "openrouter",
          modelle: {
            normal: "deepseek/deepseek-r1:free",
            schnell: "openai/gpt-4o",
            auswahl: ["deepseek/deepseek-r1:free", "openai/gpt-4o", "meta-llama/llama-3.3-70b-instruct"],
          },
          schluessel: "openrouter-api-key-or1",
        },
      ],
    };
    const div = await zeige(fake({ daten, arten: [OR_ART], schluessel_da: { or1: true } }).api);
    const gespraech = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Gespräch"]')!;
    const lektion = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Lektion"]')!;
    expect(gespraech.value).toBe("or1\nopenai/gpt-4o");
    expect(lektion.value).toBe("or1\ndeepseek/deepseek-r1:free");
    const werte = [...gespraech.options].map((o) => o.value);
    expect(werte).toEqual([
      "or1\ndeepseek/deepseek-r1:free",
      "or1\nopenai/gpt-4o",
      "or1\nmeta-llama/llama-3.3-70b-instruct",
    ]);
  });

  it("preserves both models when switching a legacy OpenRouter connection without auswahl (FB3032)", async () => {
    const OR_ART: ArtWahl = {
      art: "openrouter",
      name: "OpenRouter (API-Schlüssel)",
      modelle: [{ id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", hinweis: "Vorschlag" }],
    };
    const daten: Verbindungen = {
      schema: "verbindungen/1",
      tutoren: { frei: "or1", vorbereiten: "or1" },
      verbindungen: [
        {
          id: "or1",
          name: "OpenRouter",
          art: "openrouter",
          modelle: {
            normal: "anthropic/claude-sonnet-4",
            schnell: "deepseek/deepseek-r1:free",
          },
          schluessel: "openrouter-api-key-or1",
        },
      ],
    };
    const { api, gespeichert } = fake({ daten, arten: [OR_ART], schluessel_da: { or1: true } });
    const div = await zeige(api);

    const gespraech = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Gespräch"]')!;
    const lektion = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Lektion"]')!;
    await waehle(gespraech, "or1\nanthropic/claude-sonnet-4");
    expect(gespeichert[0].verbindungen[0].modelle).toMatchObject({
      normal: "anthropic/claude-sonnet-4",
      schnell: "anthropic/claude-sonnet-4",
      auswahl: ["anthropic/claude-sonnet-4", "deepseek/deepseek-r1:free"],
    });
    expect([...gespraech.options].map((o) => o.value)).toEqual([
      "or1\nanthropic/claude-sonnet-4",
      "or1\ndeepseek/deepseek-r1:free",
    ]);

    await waehle(lektion, "or1\ndeepseek/deepseek-r1:free");
    expect(gespeichert[1].verbindungen[0].modelle).toMatchObject({
      normal: "deepseek/deepseek-r1:free",
      schnell: "anthropic/claude-sonnet-4",
      auswahl: ["anthropic/claude-sonnet-4", "deepseek/deepseek-r1:free"],
    });
  });

  it("renders English heading, labels, and effort options when app language is EN (EN-06)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      const { api } = fake();
      const div = await zeige(api);
      expect(div.textContent).toContain("Default model & effort");
      expect(div.textContent).toContain("Conversation");
      expect(div.textContent).toContain("Lesson");
      const convEffort = div.querySelector<HTMLSelectElement>('[aria-label="Default effort for conversation"]')!;
      expect([...convEffort.options].map((o) => o.text)).toEqual(["Automatic", "Low", "Medium", "High"]);
      const lessonEffort = div.querySelector<HTMLSelectElement>('[aria-label="Default effort for lessons"]')!;
      expect([...lessonEffort.options].map((o) => o.text)).toEqual(["Low", "Medium", "High"]);
    } finally {
      setzeAppSprache("de");
    }
  });
});
