// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ApiVerbrauch } from "../../../typen/ApiVerbrauch";
import { BUDGET_ZIEL_KEY } from "../tutor/gefuehrt/BudgetLink";
import { VERBINDUNGEN_GEAENDERT, type VerbindungenStand } from "../tutor/verbindungen";
import {
  API_VERBRAUCH_GEAENDERT,
  formatiereKurzUsd,
  formatiereUsd,
  zeigeApiVerbrauch,
} from "./apiVerbrauch";
import { ApiVerbrauchBadge } from "./ApiVerbrauchBadge";

const apiMocks = vi.hoisted(() => ({
  invoke: vi.fn(),
  listen: vi.fn(async () => () => {}),
}));

vi.mock("@tauri-apps/api/core", () => ({
  invoke: apiMocks.invoke,
}));

vi.mock("@tauri-apps/api/event", () => ({
  listen: apiMocks.listen,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function verbrauch(teil: Partial<ApiVerbrauch> = {}): ApiVerbrauch {
  return {
    heute_usd: 0,
    monat_usd: 0,
    gesamt_usd: 0,
    stimme_monat_usd: 0,
    budget: {
      budget_usd: 10,
      ausgegeben_usd: 0,
      rest_usd: 10,
      zeitraum: "monat",
      zeitraum_start: 1,
      erneuert_am: "2027-01-01",
      budget_je_verbindung: {},
      ausgegeben_je_verbindung: {},
    },
    ...teil,
  };
}

function verbindungen(art: string, extra: Partial<VerbindungenStand> = {}): VerbindungenStand {
  return {
    arten: [],
    schluessel_da: { v1: true },
    daten: {
      schema: "verbindungen/1",
      verbindungen: [
        {
          id: "v1",
          name: art === "claude-abo" ? "Claude-Abo" : "OpenRouter",
          art,
          modelle: { normal: "m1", schnell: "m2" },
          ...(art === "claude-abo" || art === "openai-abo" ? {} : { schluessel: "key-v1" }),
        },
      ],
      tutoren: { frei: "v1" },
    },
    ...extra,
  };
}

describe("apiVerbrauch Helfer", () => {
  it("formatiert Beträge konsistent im deutschen Format", () => {
    expect(formatiereUsd(0)).toBe("0,00 $");
    expect(formatiereUsd(1.426)).toBe("1,43 $");
    expect(formatiereKurzUsd(10)).toBe("10 $");
    expect(formatiereKurzUsd(12.5)).toBe("12,50 $");
  });

  it("blendet im reinen Abo-Betrieb ohne Verbrauch aus und zeigt bei API-Nutzung oder Verbrauch > 0", () => {
    expect(zeigeApiVerbrauch(null, null)).toBe(false);
    expect(zeigeApiVerbrauch(verbrauch(), verbindungen("claude-abo"))).toBe(false);
    expect(zeigeApiVerbrauch(verbrauch(), verbindungen("openai-abo"))).toBe(false);
    // API-Verbindung ohne bisherigen Verbrauch -> sichtbar (zeigt 0,00 $).
    expect(zeigeApiVerbrauch(verbrauch(), verbindungen("anthropic-api"))).toBe(true);
    expect(zeigeApiVerbrauch(verbrauch(), verbindungen("openrouter"))).toBe(true);
    // API-Verbindung ohne hinterlegten Schlüssel und ohne Verbrauch -> verborgen.
    expect(zeigeApiVerbrauch(verbrauch(), verbindungen("openai-api", { schluessel_da: { v1: false } }))).toBe(false);
    // Früherer Verbrauch > 0 bleibt auch nach Wechsel aufs Abo sichtbar.
    expect(zeigeApiVerbrauch(verbrauch({ gesamt_usd: 0.25 }), verbindungen("claude-abo"))).toBe(true);
    expect(zeigeApiVerbrauch(verbrauch({ stimme_monat_usd: 0.1 }), verbindungen("claude-abo"))).toBe(true);
  });
});

describe("ApiVerbrauchBadge", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    apiMocks.invoke.mockReset();
    apiMocks.listen.mockClear();
    (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__ = {};
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
    delete (window as unknown as { __TAURI_INTERNALS__?: object }).__TAURI_INTERNALS__;
  });

  async function flush() {
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
  }

  it("bleibt bei reinem Abo-Betrieb ohne API-Verbrauch verborgen", async () => {
    apiMocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "api_verbrauch") return verbrauch();
      if (cmd === "verbindungen_lesen") return verbindungen("claude-abo");
      return null;
    });
    await act(async () => {
      root.render(<ApiVerbrauchBadge />);
    });
    await flush();
    expect(ziel.querySelector('[data-testid="api-verbrauch-badge"]')).toBeNull();
  });

  it("zeigt 0,00 $ bei aktiver API-Verbindung ohne bisherigen Verbrauch", async () => {
    apiMocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "api_verbrauch") return verbrauch();
      if (cmd === "verbindungen_lesen") return verbindungen("anthropic-api");
      return null;
    });
    await act(async () => {
      root.render(<ApiVerbrauchBadge />);
    });
    await flush();
    const knopf = ziel.querySelector<HTMLButtonElement>('[data-testid="api-verbrauch-badge"]');
    expect(knopf).not.toBeNull();
    expect(knopf!.textContent).toContain("0,00 $");
    expect(knopf!.getAttribute("title")).toContain("0,00 $");
  });

  it("zeigt Verbrauch, öffnet Detail-Popover mit Aufschlüsselung und springt zu Einstellungen › Verbindungen", async () => {
    apiMocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "api_verbrauch") {
        return verbrauch({
          heute_usd: 0.42,
          monat_usd: 2.35,
          gesamt_usd: 7.8,
          stimme_monat_usd: 0.3,
          budget: {
            budget_usd: 10,
            ausgegeben_usd: 2.35,
            rest_usd: 7.65,
            zeitraum: "monat",
            zeitraum_start: 1,
            erneuert_am: "2027-01-01",
            budget_je_verbindung: { v1: 5 },
            ausgegeben_je_verbindung: { v1: 2.35 },
          },
        });
      }
      if (cmd === "verbindungen_lesen") return verbindungen("openrouter");
      return null;
    });

    await act(async () => {
      root.render(<ApiVerbrauchBadge />);
    });
    await flush();

    const knopf = ziel.querySelector<HTMLButtonElement>('[data-testid="api-verbrauch-badge"]')!;
    expect(knopf.textContent).toContain("2,35 $");
    expect(knopf.textContent).toContain("10 $");

    await act(async () => knopf.click());
    const popover = document.body.querySelector<HTMLElement>('[data-testid="api-verbrauch-popover"]')!;
    expect(popover).not.toBeNull();
    expect(popover.textContent).toContain("0,42 $");
    expect(popover.textContent).toContain("2,35 $");
    expect(popover.textContent).toContain("7,80 $");
    expect(popover.textContent).toContain("0,30 $");
    expect(popover.textContent).toContain("OpenRouter");
    expect(popover.textContent).toContain("7,65 $ von 10 $ diesen Monat");

    // Link setzt BUDGET_ZIEL_KEY und schließt das Popover.
    const link = popover.querySelector<HTMLAnchorElement>('a[href="#einstellungen/verbindungen"]')!;
    await act(async () => link.click());
    expect(localStorage.getItem(BUDGET_ZIEL_KEY)).toBe("1");
    expect(document.body.querySelector('[data-testid="api-verbrauch-popover"]')).toBeNull();

    // Esc schließt Popover und gibt den Fokus zurück.
    await act(async () => knopf.click());
    expect(document.body.querySelector('[data-testid="api-verbrauch-popover"]')).not.toBeNull();
    await act(async () => window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
    expect(document.body.querySelector('[data-testid="api-verbrauch-popover"]')).toBeNull();
    expect(document.activeElement).toBe(knopf);
  });

  it("aktualisiert sich live bei API_VERBRAUCH_GEAENDERT und VERBINDUNGEN_GEAENDERT", async () => {
    let stand = verbrauch({ gesamt_usd: 1.0, monat_usd: 1.0, heute_usd: 1.0, budget: { ...verbrauch().budget, ausgegeben_usd: 1.0, rest_usd: 9.0 } });
    let verb = verbindungen("claude-abo");
    apiMocks.invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "api_verbrauch") return stand;
      if (cmd === "verbindungen_lesen") return verb;
      return null;
    });

    await act(async () => {
      root.render(<ApiVerbrauchBadge />);
    });
    await flush();
    expect(ziel.querySelector('[data-testid="api-verbrauch-badge"]')?.textContent).toContain("1,00 $");

    stand = verbrauch({ gesamt_usd: 2.5, monat_usd: 2.5, heute_usd: 2.5, budget: { ...verbrauch().budget, ausgegeben_usd: 2.5, rest_usd: 7.5 } });
    await act(async () => {
      window.dispatchEvent(new Event(API_VERBRAUCH_GEAENDERT));
    });
    await flush();
    expect(ziel.querySelector('[data-testid="api-verbrauch-badge"]')?.textContent).toContain("2,50 $");

    verb = verbindungen("anthropic-api");
    stand = verbrauch();
    await act(async () => {
      window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
    });
    await flush();
    expect(ziel.querySelector('[data-testid="api-verbrauch-badge"]')?.textContent).toContain("0,00 $");
  });
});
