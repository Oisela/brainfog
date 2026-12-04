// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GespeichertKopf, GespeichertRahmen } from "../einstellungen/gespeichert";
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

async function zeige(api: ReturnType<typeof fake>["api"], onVerbindungen?: () => void) {
  const div = document.createElement("div");
  document.body.append(div);
  await act(async () =>
    createRoot(div).render(
      <GespeichertRahmen>
        <GespeichertKopf />
        <TutorModelle api={api} onVerbindungen={onVerbindungen} />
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
  });

  it("lets the user pick default model and effort for conversation and lessons, excluding voice-only connections", async () => {
    const { api, gespeichert } = fake();
    const div = await zeige(api);

    const gespraechModell = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Gespräch"]')!;
    const gespraechAufwand = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Aufwand für Gespräch"]')!;
    const lektionModell = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Modell für Lektion"]')!;
    const lektionAufwand = div.querySelector<HTMLSelectElement>('[aria-label="Standard-Aufwand für Lektion"]')!;

    expect(gespraechModell.value).toBe("api\nclaude-sonnet-5-5");
    expect(gespraechAufwand.value).toBe("medium");
    expect(lektionModell.value).toBe("api\nclaude-opus-5-5");
    expect(lektionAufwand.value).toBe("medium");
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
});
