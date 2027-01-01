// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GespeichertKopf, GespeichertRahmen } from "../einstellungen/gespeichert";
import {
  neueVerbindung,
  nutzer,
  ohne,
  standardVerbindung,
  VERBINDUNGEN_GEAENDERT,
  type Verbindungen,
  type VerbindungenApi,
  type VerbindungenStand,
} from "./verbindungen";
import { SCHLUESSEL_SEITEN, VerbindungenEinstellung } from "./VerbindungenEinstellung";
import { linkOeffnen } from "../link/oeffnen";
import type { Budgetstand } from "./typen";

vi.mock("../link/oeffnen", () => ({ linkOeffnen: vi.fn(async () => undefined) }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => undefined), Channel: class {} }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const MODELLE = [
  { id: "claude-opus-5-5", name: "Claude Opus 5.5", hinweis: "Stark" },
  { id: "claude-sonnet-5-5", name: "Claude Sonnet 5.5", hinweis: "Mittel" },
];
const API_ART = { art: "anthropic-api", name: "API-Schlüssel", modelle: MODELLE };
const ABO_ART = { art: "claude-abo", name: "Claude-Abo", modelle: MODELLE };
const SCHEIN_KEY = "sk-ant-test-nicht-echt";
const BUDGET: Budgetstand = {
  budget_usd: 10,
  ausgegeben_usd: 3,
  rest_usd: 7,
  zeitraum: "monat", zeitraum_start: 1, erneuert_am: null,
  budget_je_verbindung: {},
  ausgegeben_je_verbindung: { api: 1.25, weg: 1 },
};

const DATEN: Verbindungen = {
  schema: "verbindungen/1",
  spaeter: { bleibt: true },
  tutoren: { frei: "api", dritter: "api" },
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
      modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5", sprache: "x" },
    },
  ],
};

function fake(arten = [API_ART, ABO_ART], kaputt: string | null = null) {
  const gespeichert: Verbindungen[] = [];
  let lesen = 0;
  const api: VerbindungenApi = {
    lesen: async (): Promise<VerbindungenStand> => {
      lesen++;
      return { daten: DATEN, arten, schluessel_da: { api: true }, kaputt: lesen === 1 ? kaputt : null, abo_angemeldet: false };
    },
    speichern: vi.fn(async (d: Verbindungen) => {
      gespeichert.push(d);
    }),
    keySetzen: vi.fn(async () => {}),
    keyEntfernen: vi.fn(async () => {}),
    neuAnlegen: vi.fn(async () => "verbindungen.kaputt-2026-11-11.json"),
    testen: vi.fn(async (id: string) => {
      if (id === "abo") throw "Claude Code ist nicht angemeldet.";
      return "Der Schlüssel funktioniert.";
    }),
    keyTesten: vi.fn(async (_art: string, key: string) => {
      if (key.includes("bad")) throw "Der Schlüssel ist ungültig oder abgelaufen.";
      return "Der Schlüssel funktioniert.";
    }),
    serverPruefen: vi.fn(async () => Promise.reject(new Error("kein Server"))),
    budget: async () => BUDGET,
    grenzeSetzen: vi.fn(async (id: string, usd: number | null) => ({
      ...BUDGET,
      budget_je_verbindung: usd === null ? {} : { [id]: usd },
    })),
  };
  return { api, gespeichert };
}

async function zeige(api: VerbindungenApi) {
  const div = document.createElement("div");
  document.body.append(div);
  await act(async () =>
    createRoot(div).render(
      <GespeichertRahmen>
        <GespeichertKopf />
        <VerbindungenEinstellung api={api} />
      </GespeichertRahmen>,
    ),
  );
  return div;
}

function knopf(div: HTMLElement, text: string): HTMLButtonElement {
  return [...div.querySelectorAll("button")].find((b) => b.textContent === text)!;
}

async function waehle(sel: HTMLSelectElement, wert: string) {
  await act(async () => {
    sel.value = wert;
    sel.dispatchEvent(new Event("change", { bubbles: true }));
  });
}

async function tippe(feld: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function oeffne(div: HTMLElement, id: string) {
  await act(async () => div.querySelector<HTMLButtonElement>(`[data-testid="verbindung-${id}"] .vzeile`)!.click());
}

const kopf = (div: HTMLElement) => div.querySelector('[data-testid="gespeichert-kopf"]')!.textContent;

describe("Verbindungen", () => {
  beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 10, 11, 21, 40) }));
  afterEach(() => {
    vi.useRealTimers();
    document.body.innerHTML = "";
  });

  it("shows each connection as one row with its kind, both models, who uses it and its state", async () => {
    const div = await zeige(fake().api);
    const zeile = div.querySelector('[data-testid="verbindung-api"] .vzeile')!;
    expect(zeile.textContent).toBe("API-SchlüsselAnthropic-APIOpus 5.5 · schnell Sonnet 5.5Freier und geführter Tutor1.25 $ diesen MonatStandardbereit");
    expect(div.querySelector('[data-testid="verbindung-abo"] .vzeile')!.textContent).toContain("Kein Tutorkein Budget nötig");
    expect(zeile.getAttribute("aria-expanded")).toBe("false");
    expect(kopf(div)).toBe("Änderungen werden sofort gespeichert");
  });

  it("stores a model at once and says so at the row and in the head", async () => {
    const { api, gespeichert } = fake();
    const div = await zeige(api);
    await oeffne(div, "api");
    await waehle(div.querySelector<HTMLSelectElement>("#v-api-schnell")!, "claude-opus-5-5");
    expect(gespeichert[0].verbindungen[0].modelle.schnell).toBe("claude-opus-5-5");
    expect(div.querySelector('[data-testid="verbindung-api"]')!.textContent).toContain("Gespeichert 21:40");
    expect(kopf(div)).toBe("Gespeichert 21:40");
  });

  it("fetches old model lists quietly on open and offers the fetched models after the built-in ones (FB3010)", async () => {
    const { api } = fake();
    const live = [{ id: "claude-neu-9", name: "Claude Neu 9" }];
    let neu = false;
    const lesen = api.lesen;
    api.lesen = async () => {
      const s = await lesen();
      return neu ? { ...s, arten: [{ ...API_ART, live }, ABO_ART], modelle_abgerufen: 1 } : s;
    };
    api.modelleAktualisieren = vi.fn(async () => {
      neu = true;
      return { abgerufen: 1, geaendert: true, fehler: [] };
    });
    const div = await zeige(api);
    expect(api.modelleAktualisieren).toHaveBeenCalledWith(false);
    await oeffne(div, "api");
    const optionen = [...div.querySelector<HTMLSelectElement>("#v-api-normal")!.options].map((o) => o.textContent);
    expect(optionen).toEqual(["Claude Opus 5.5 (Stark)", "Claude Sonnet 5.5 (Mittel)", "Claude Neu 9 (vom Anbieter)"]);
  });

  it("reloads when a refresh running since start wrote the cache meanwhile (geaendert false, #1141)", async () => {
    const { api } = fake();
    const live = [{ id: "claude-neu-9", name: "Claude Neu 9" }];
    let neu = false;
    const lesen = api.lesen;
    api.lesen = async () => {
      const s = await lesen();
      return neu ? { ...s, arten: [{ ...API_ART, live }, ABO_ART], modelle_abgerufen: 5 } : { ...s, modelle_abgerufen: null };
    };
    api.modelleAktualisieren = vi.fn(async () => {
      neu = true;
      return { abgerufen: 5, geaendert: false, fehler: [] };
    });
    const div = await zeige(api);
    await oeffne(div, "api");
    const optionen = [...div.querySelector<HTMLSelectElement>("#v-api-normal")!.options].map((o) => o.textContent);
    expect(optionen).toContain("Claude Neu 9 (vom Anbieter)");
  });

  it("'Modelle aktualisieren' forces a refresh, shows when and a calm error that keeps the last list (FB3010)", async () => {
    const { api } = fake();
    const zeit = new Date(2026, 10, 11, 21, 40).getTime() / 1000;
    const lesen = api.lesen;
    let gelesen = 0;
    api.lesen = async () => ({ ...(await lesen()), modelle_abgerufen: gelesen++ === 0 ? null : zeit });
    api.modelleAktualisieren = vi.fn(async (erzwingen: boolean) =>
      erzwingen
        ? { abgerufen: zeit, geaendert: true, fehler: ["OpenAI: Der API-Schlüssel wurde abgelehnt."] }
        : { abgerufen: null, geaendert: false, fehler: [] },
    );
    const div = await zeige(api);
    const bereich = () => div.querySelector('[data-testid="modelle-aktualisieren"]')!;
    expect(bereich().textContent).toContain("Modelllisten: eingebaute Liste");

    await act(async () => knopf(div, "Modelle aktualisieren").click());
    expect(api.modelleAktualisieren).toHaveBeenLastCalledWith(true);
    expect(bereich().textContent).toContain("Modelllisten: Stand 11.11., 21:40");
    expect(bereich().querySelector('[role="status"]')!.textContent).toBe(
      "OpenAI: Der API-Schlüssel wurde abgelehnt. Die letzte Liste bleibt.",
    );

    api.modelleAktualisieren = vi.fn(async () => {
      throw "Keine Verbindung zum KI-Dienst.";
    });
    await act(async () => knopf(div, "Modelle aktualisieren").click());
    expect(bereich().querySelector('[role="status"]')!.textContent).toBe("Keine Verbindung zum KI-Dienst.");
    // The page and its lists stay usable.
    expect(div.querySelector('[data-testid="verbindung-api"]')).not.toBeNull();
  });

  it("shows an honest hint for subscription-only setups and clean punctuation before 'Die letzte Liste bleibt.' (3130)", async () => {
    const { api } = fake([ABO_ART]);
    const nurAbo: Verbindungen = {
      ...DATEN,
      verbindungen: [DATEN.verbindungen[1]],
      tutoren: { frei: "abo" },
    };
    api.lesen = async () => ({
      daten: nurAbo,
      arten: [ABO_ART],
      schluessel_da: {},
      abo_angemeldet: true,
      modelle_abgerufen: null,
    });
    api.modelleAktualisieren = vi.fn(async () => ({ abgerufen: null, geaendert: false, fehler: [] }));

    let events = 0;
    const zaehle = () => {
      events++;
    };
    window.addEventListener(VERBINDUNGEN_GEAENDERT, zaehle);
    try {
      const div = await zeige(api);
      const bereich = () => div.querySelector('[data-testid="modelle-aktualisieren"]')!;

      await act(async () => knopf(div, "Modelle aktualisieren").click());
      const status = bereich().querySelector('[role="status"]')!;
      expect(status.textContent).toBe("Für Abo-Verbindungen gilt die eingebaute Modellliste.");
      expect(status.className).not.toContain("fehler");
      expect(events).toBe(0);

      // Missing trailing punctuation in provider error gets a clean period before "Die letzte Liste bleibt."
      api.modelleAktualisieren = vi.fn(async () => ({
        abgerufen: null,
        geaendert: false,
        fehler: ["OpenAI: Die Anfrage wurde abgelehnt (400): ungültige Anfrage"],
      }));
      await act(async () => knopf(div, "Modelle aktualisieren").click());
      expect(bereich().querySelector('[role="status"]')!.textContent).toBe(
        "OpenAI: Die Anfrage wurde abgelehnt (400): ungültige Anfrage. Die letzte Liste bleibt.",
      );
      expect(events).toBe(0);

      // Multiple errors where the last lacks a period also get clean punctuation without double dots.
      api.modelleAktualisieren = vi.fn(async () => ({
        abgerufen: null,
        geaendert: false,
        fehler: ["OpenAI: Anbieter nicht erreichbar.", "Gemini: Die Anfrage wurde abgelehnt (400): ungültige Anfrage"],
      }));
      await act(async () => knopf(div, "Modelle aktualisieren").click());
      expect(bereich().querySelector('[role="status"]')!.textContent).toBe(
        "OpenAI: Anbieter nicht erreichbar. · Gemini: Die Anfrage wurde abgelehnt (400): ungültige Anfrage. Die letzte Liste bleibt.",
      );
      expect(events).toBe(0);
    } finally {
      window.removeEventListener(VERBINDUNGEN_GEAENDERT, zaehle);
    }
  });

  it("shows 'Keine API-Verbindung zum Aktualisieren.' for subscription-only with stale cache and for empty or ElevenLabs-only setups (3130)", async () => {
    const { api: aboAltApi } = fake([ABO_ART]);
    const nurAbo: Verbindungen = {
      ...DATEN,
      verbindungen: [DATEN.verbindungen[1]],
      tutoren: { frei: "abo" },
    };
    aboAltApi.lesen = async () => ({
      daten: nurAbo,
      arten: [ABO_ART],
      schluessel_da: {},
      abo_angemeldet: true,
      modelle_abgerufen: 1700000000,
    });
    aboAltApi.modelleAktualisieren = vi.fn(async () => ({ abgerufen: 1700000000, geaendert: false, fehler: [] }));

    let events = 0;
    const zaehle = () => {
      events++;
    };
    window.addEventListener(VERBINDUNGEN_GEAENDERT, zaehle);
    try {
      const divAboAlt = await zeige(aboAltApi);
      await act(async () => knopf(divAboAlt, "Modelle aktualisieren").click());
      const statusAboAlt = divAboAlt.querySelector('[data-testid="modelle-aktualisieren"] [role="status"]')!;
      expect(statusAboAlt.textContent).toBe("Keine API-Verbindung zum Aktualisieren.");
      expect(statusAboAlt.className).not.toContain("fehler");
      expect(events).toBe(0);

      document.body.innerHTML = "";
      const EL_ART = { art: "elevenlabs", name: "ElevenLabs", modelle: [] };
      const nurElevenLabs: Verbindungen = {
        ...DATEN,
        verbindungen: [
          { id: "el", name: "ElevenLabs", art: "elevenlabs", modelle: { normal: "", schnell: "" }, schluessel: "elevenlabs-api-key" },
        ],
        tutoren: {},
      };
      const { api: elApi } = fake([EL_ART]);
      elApi.lesen = async () => ({
        daten: nurElevenLabs,
        arten: [EL_ART],
        schluessel_da: { el: true },
        modelle_abgerufen: null,
      });
      elApi.modelleAktualisieren = vi.fn(async () => ({ abgerufen: null, geaendert: false, fehler: [] }));
      const divEl = await zeige(elApi);
      await act(async () => knopf(divEl, "Modelle aktualisieren").click());
      const statusEl = divEl.querySelector('[data-testid="modelle-aktualisieren"] [role="status"]')!;
      expect(statusEl.textContent).toBe("Keine API-Verbindung zum Aktualisieren.");
      expect(statusEl.className).not.toContain("fehler");
      expect(events).toBe(0);

      document.body.innerHTML = "";
      const leer: Verbindungen = { ...DATEN, verbindungen: [], tutoren: {} };
      const { api: leerApi } = fake([API_ART]);
      leerApi.lesen = async () => ({
        daten: leer,
        arten: [API_ART],
        schluessel_da: {},
        modelle_abgerufen: null,
      });
      leerApi.modelleAktualisieren = vi.fn(async () => ({ abgerufen: null, geaendert: false, fehler: [] }));
      const divLeer = await zeige(leerApi);
      await act(async () => knopf(divLeer, "Modelle aktualisieren").click());
      const statusLeer = divLeer.querySelector('[data-testid="modelle-aktualisieren"] [role="status"]')!;
      expect(statusLeer.textContent).toBe("Keine API-Verbindung zum Aktualisieren.");
      expect(statusLeer.className).not.toContain("fehler");
      expect(events).toBe(0);
    } finally {
      window.removeEventListener(VERBINDUNGEN_GEAENDERT, zaehle);
    }
  });

  it("without a refresh command (older shell) shows no button and keeps the built-in list", async () => {
    const div = await zeige(fake().api);
    expect(div.querySelector('[data-testid="modelle-aktualisieren"]')).toBeNull();
    await oeffne(div, "api");
    expect(div.querySelector<HTMLSelectElement>("#v-api-normal")!.options).toHaveLength(2);
  });

  it("offers OpenRouter's fetched catalog only as suggestions for its own list (FB3010)", async () => {
    const OR_ART = {
      art: "openrouter",
      name: "OpenRouter (API-Schlüssel)",
      modelle: [{ id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", hinweis: "Stark" }],
      live: [{ id: "x-ai/grok-9", name: "xAI: Grok 9" }],
    };
    const div = await zeige(fake([API_ART, OR_ART]).api);
    await act(async () => knopf(div, "Verbindung anlegen").click());
    await act(async () => knopf(div, "OpenRouter").click());
    const feld = div.querySelector<HTMLInputElement>('[aria-label="OpenRouter-Modell-ID hinzufügen"]')!;
    const katalog = div.querySelector<HTMLDataListElement>(`#${feld.getAttribute("list")}`)!;
    expect([...katalog.querySelectorAll("option")].map((o) => [o.value, o.textContent])).toEqual([
      ["x-ai/grok-9", "xAI: Grok 9"],
    ]);
    // Presets and the pickers stay the user's own list.
    expect([...div.querySelectorAll(".or-preset")].map((b) => b.textContent)).toEqual(["Claude Sonnet 4"]);
    expect([...div.querySelector<HTMLSelectElement>("#vneu-normal")!.options].map((o) => o.value)).not.toContain(
      "x-ai/grok-9",
    );
  });

  it("renames on Enter and keeps what a later version wrote, everywhere", async () => {
    const { api, gespeichert } = fake();
    const div = await zeige(api);
    await oeffne(div, "abo");
    const feld = div.querySelector<HTMLInputElement>("#v-abo-name")!;
    await tippe(feld, "Abo zuhause");
    await act(async () => feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    const d = gespeichert[0];
    expect(d.verbindungen[1].name).toBe("Abo zuhause");
    expect(d.verbindungen[1].modelle.sprache).toBe("x");
    expect(d.tutoren.dritter).toBe("api");
    expect(d.spaeter).toEqual({ bleibt: true });
  });

  it("assigns a connection to a tutor at once", async () => {
    const { api, gespeichert } = fake();
    const div = await zeige(api);
    await waehle(div.querySelector<HTMLSelectElement>('[aria-label="Verbindung des geführten Tutors"]')!, "abo");
    expect(gespeichert[0].tutoren).toEqual({ frei: "api", gefuehrt: "abo", dritter: "api" });
    expect(div.querySelector('[data-testid="zuordnung"]')!.textContent).toContain("Gespeichert 21:40");
    expect(div.querySelector('[data-testid="standard-verbindung"]')!.textContent).toBe("API-Schlüssel");
  });

  it("creates a connection through a small form; the subscription only where the app can run it", async () => {
    const nurApi = await zeige(fake([API_ART]).api);
    await act(async () => knopf(nurApi, "Verbindung anlegen").click());
    expect(knopf(nurApi, "Claude-Abo")).toBeUndefined();

    const { api, gespeichert } = fake();
    const div = await zeige(api);
    await act(async () => knopf(div, "Verbindung anlegen").click());
    await waehle(div.querySelector<HTMLSelectElement>("#vneu-normal")!, "claude-sonnet-5-5");
    await act(async () => knopf(div, "Anlegen").click());
    const neu = gespeichert[0].verbindungen[2];
    expect(neu).toMatchObject({ id: "v3", art: "anthropic-api", schluessel: "anthropic-api-key-v3", modelle: { normal: "claude-sonnet-5-5" } });
    // The new row is open, so the key can follow right away.
    expect(div.querySelector("#v-v3-key")).not.toBeNull();
    expect(knopf(div, "Anlegen")).toBeUndefined();
  });

  it("deletes only after asking, and never the standard API connection", async () => {
    const { api, gespeichert } = fake();
    const div = await zeige(api);
    await oeffne(div, "api");
    expect(knopf(div, "Löschen …")).toBeUndefined();
    expect(div.textContent).toContain("Standard-API-Verbindung");
    await oeffne(div, "abo");
    await act(async () => knopf(div, "Löschen …").click());
    expect(gespeichert).toHaveLength(0);
    await act(async () => knopf(div, "Behalten").click());
    await act(async () => knopf(div, "Löschen …").click());
    await act(async () => knopf(div, "Löschen").click());
    expect(gespeichert[0].verbindungen.map((v) => v.id)).toEqual(["api"]);
  });

  it("sets and clears the limit of one connection; the subscription has none", async () => {
    const { api } = fake();
    const div = await zeige(api);
    await oeffne(div, "api");
    const feld = div.querySelector<HTMLInputElement>("#v-api-grenze")!;
    expect(feld.value).toBe("");
    await tippe(feld, "viel");
    await act(async () => feld.dispatchEvent(new FocusEvent("focusout", { bubbles: true })));
    expect(api.grenzeSetzen).not.toHaveBeenCalled();
    expect(div.textContent).toContain("Bitte einen Betrag in Dollar eintragen");
    await tippe(feld, "2,50");
    await act(async () => feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(api.grenzeSetzen).toHaveBeenCalledWith("api", 2.5);
    expect(div.querySelector('[data-testid="verbindung-api"] .vzeile')!.textContent).toContain("1.25 $ von 2.50 $ diesen Monat");
    expect(kopf(div)).toBe("Gespeichert 21:40");
    await tippe(feld, "");
    await act(async () => feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(api.grenzeSetzen).toHaveBeenLastCalledWith("api", null);
    await oeffne(div, "abo");
    expect(div.querySelector("#v-abo-grenze")).toBeNull();
  });

  it("hands a key to the keychain and never shows it", async () => {
    const { api } = fake();
    const div = await zeige(api);
    await oeffne(div, "api");
    const feld = div.querySelector<HTMLInputElement>("#v-api-key")!;
    expect(feld.type).toBe("password");
    await tippe(feld, SCHEIN_KEY);
    await act(async () => knopf(div, "Ersetzen").click());
    expect(api.keySetzen).toHaveBeenCalledWith("api", SCHEIN_KEY);
    expect(feld.value).toBe("");
    expect(div.innerHTML).not.toContain(SCHEIN_KEY);
    expect(kopf(div)).toBe("Gespeichert 21:40");
  });

  // 0.8 (B1, #488): removing a key must leave the field focused and ready for a new key right away.
  it("after removing a key, focuses the key field and accepts a new key (test 19, #488)", async () => {
    const { api } = fake();
    const div = await zeige(api);
    await oeffne(div, "api");
    const feld = div.querySelector<HTMLInputElement>("#v-api-key")!;
    const entfernen = knopf(div, "Entfernen");
    entfernen.focus();
    await act(async () => entfernen.click());
    expect(api.keyEntfernen).toHaveBeenCalledWith("api");
    expect(div.querySelector('[data-testid="verbindung-api"] .status')!.textContent).toBe("Schlüssel fehlt");
    expect(document.activeElement).toBe(feld);
    expect(feld.disabled).toBe(false);
    expect(feld.readOnly).toBe(false);

    const neu = "sk-ant-test-neu-nach-entfernen";
    await tippe(feld, neu);
    await act(async () => knopf(div, "Hinterlegen").click());
    expect(api.keySetzen).toHaveBeenCalledWith("api", neu);
    expect(feld.value).toBe("");
    expect(div.querySelector('[data-testid="verbindung-api"] .status')!.textContent).toBe("bereit");
  });

  it("ignores a second click while a keychain call is still waiting", async () => {
    const { api } = fake();
    let fertig!: () => void;
    api.keySetzen = vi.fn(() => new Promise<void>((r) => (fertig = r)));
    const div = await zeige(api);
    await oeffne(div, "api");
    await tippe(div.querySelector<HTMLInputElement>("#v-api-key")!, SCHEIN_KEY);
    await act(async () => knopf(div, "Ersetzen").click());
    expect(knopf(div, "Ersetzen").disabled).toBe(true);
    expect(knopf(div, "Entfernen").disabled).toBe(true);
    await act(async () => knopf(div, "Ersetzen").click());
    expect(api.keySetzen).toHaveBeenCalledTimes(1);
    await act(async () => fertig());
    expect(knopf(div, "Entfernen").disabled).toBe(false);
  });

  // 0.6.1 (#488): a failed keychain call cleared the field and put its message under the list, out of sight.
  it("a keychain error stays at the key field and keeps what was typed", async () => {
    const { api } = fake();
    const nein = "Der Schlüsselbund des Systems antwortet nicht.";
    api.keySetzen = vi.fn(async () => Promise.reject(nein));
    api.keyEntfernen = vi.fn(async () => Promise.reject(nein));
    const div = await zeige(api);
    await oeffne(div, "api");
    const feld = div.querySelector<HTMLInputElement>("#v-api-key")!;
    await tippe(feld, SCHEIN_KEY);
    await act(async () => knopf(div, "Ersetzen").click());
    expect(feld.value).toBe(SCHEIN_KEY);
    const zeile = () => div.querySelector('[data-testid="verbindung-api"]')!;
    expect(zeile().querySelector('[role="alert"]')?.textContent).toBe(nein);
    expect(div.querySelector('[data-testid="verbindungen"] > [role="status"]')).toBeNull();
    await act(async () => knopf(div, "Entfernen").click());
    expect(zeile().querySelector('[role="alert"]')?.textContent).toBe(nein);
  });

  it("a broken file: one calm sentence and one way back, which loses nothing", async () => {
    const { api } = fake([API_ART], "JSON error: expected value at line 1 column 3");
    const div = await zeige(api);
    expect(div.querySelector('[data-testid="verbindungen"]')).toBeNull();
    expect(div.textContent).toContain("Die Datei mit deinen Verbindungen lässt sich nicht lesen.");
    expect(knopf(div, "Verbindung anlegen")).toBeUndefined();
    await act(async () => knopf(div, "Verbindungen neu anlegen").click());
    expect(api.neuAnlegen).toHaveBeenCalledOnce();
    expect(div.querySelector('[data-testid="verbindungen"]')).not.toBeNull();
    expect(div.textContent).toContain("Neu angelegt. Die alte Datei liegt daneben als verbindungen.kaputt-2026-11-11.json.");
  });

  it("a kind this build cannot run says so in its row and in its details", async () => {
    const div = await zeige(fake([API_ART]).api);
    expect(div.querySelector('[data-testid="verbindung-abo"] .vzeile')!.textContent).toContain("nicht in diesem Build");
    await oeffne(div, "abo");
    expect(div.querySelector('[data-testid="verbindung-abo"]')!.textContent).toContain("Diese Fassung der App kann diese Art nicht nutzen");
  });

  it("names the tutors of a connection; the guided one follows the free one unless set", () => {
    expect(nutzer(DATEN, "api")).toBe("Freier und geführter Tutor");
    expect(nutzer({ ...DATEN, tutoren: { frei: "api", gefuehrt: "abo" } }, "abo")).toBe("Geführter Tutor");
    expect(nutzer({ ...DATEN, tutoren: { frei: "api", gefuehrt: "abo" } }, "api")).toBe("Freier Tutor");
    expect(nutzer(DATEN, "abo")).toBe("Kein Tutor");
  });

  it("a new API connection gets its own keychain entry, or the shared one when none is left", () => {
    const v = neueVerbindung(API_ART, DATEN.verbindungen);
    expect(v.id).toBe("v3");
    expect(v.schluessel).toBe("anthropic-api-key-v3");
    expect(neueVerbindung(API_ART, [DATEN.verbindungen[1]]).schluessel).toBe("anthropic-api-key");
    const zwei = { ...DATEN, verbindungen: [...DATEN.verbindungen, v], tutoren: { frei: "api", gefuehrt: "v3", vorbereiten: "v3" } };
    expect(ohne(zwei, "v3").tutoren).toEqual({ frei: "api", gefuehrt: undefined, vorbereiten: undefined });
    expect(ohne(zwei, "api").tutoren.frei).toBe("abo");
    const mitStimme = {
      ...DATEN,
      verbindungen: [
        { id: "el1", name: "ElevenLabs 1", art: "elevenlabs", modelle: { normal: "", schnell: "" }, schluessel: "elevenlabs-api-key-el1" },
        DATEN.verbindungen[0],
      ],
      tutoren: { frei: "api" },
    };
    expect(ohne(mitStimme, "api").tutoren.frei).toBeUndefined();
    const gpt = neueVerbindung(
      { art: "openai-api", name: "ChatGPT (API-Schlüssel)", modelle: [{ id: "gpt-6.1-sol", name: "GPT-6.1 Sol", hinweis: "" }] },
      DATEN.verbindungen,
    );
    expect(gpt.name).toBe("ChatGPT 3");
    expect(gpt.schluessel).toBe("openai-api-key-v3");
    const gemini = neueVerbindung(
      { art: "google-api", name: "Gemini (API-Schlüssel)", modelle: [{ id: "gemini-4-argon", name: "Gemini 4 Argon (normal)", hinweis: "" }] },
      DATEN.verbindungen,
    );
    expect(gemini.name).toBe("Gemini 3");
    expect(gemini.schluessel).toBe("google-api-key-v3");
    const abo = neueVerbindung({ art: "openai-abo", name: "ChatGPT-Abo", modelle: [{ id: "gpt-6.1-sol", name: "GPT-6.1 Sol", hinweis: "" }] }, DATEN.verbindungen);
    expect(abo.name).toBe("ChatGPT-Abo 3");
    expect(abo.schluessel).toBeUndefined();
    const eleven = neueVerbindung({ art: "elevenlabs", name: "ElevenLabs (Stimme)", modelle: [] }, DATEN.verbindungen);
    expect(eleven.name).toBe("ElevenLabs 3");
    expect(eleven.schluessel).toBe("elevenlabs-api-key-v3");
    expect(eleven.modelle).toEqual({ normal: "", schnell: "" });
  });

  it("omits model fields, row model display, tutor options, and Anthropic placeholder for a kind without models like ElevenLabs (0.7, Z5-A)", async () => {
    const ELEVEN_ART = { art: "elevenlabs", name: "ElevenLabs", modelle: [] };
    const { api } = fake([API_ART, ELEVEN_ART]);
    const div = await zeige(api);
    await act(async () => knopf(div, "Verbindung anlegen").click());
    await act(async () => knopf(div, "ElevenLabs").click());
    expect(div.querySelector("#vneu-normal")).toBeNull();
    expect(div.querySelector("#vneu-schnell")).toBeNull();
    await act(async () => knopf(div, "Anlegen").click());

    const zeile = div.querySelector('[data-testid="verbindung-v3"]')!;
    expect(zeile).not.toBeNull();
    expect(zeile.querySelector(".vzeile")!.textContent).not.toContain("schnell");
    expect(zeile.querySelector("#v-v3-normal")).toBeNull();
    expect(zeile.querySelector("#v-v3-schnell")).toBeNull();
    const keyFeld = zeile.querySelector<HTMLInputElement>("#v-v3-key")!;
    expect(keyFeld.placeholder).not.toContain("sk-ant-");
    // Voice-only connection is not offered as a tutor brain.
    const freiSelect = div.querySelector<HTMLSelectElement>('select[aria-label="Verbindung des freien Tutors"]')!;
    expect([...freiSelect.options].some((o) => o.value === "v3")).toBe(false);
  });

  it("links every kind that needs a key to the page that hands one out (#1327)", async () => {
    expect(Object.keys(SCHLUESSEL_SEITEN).sort()).toEqual(["anthropic-api", "elevenlabs", "google-api", "openai-api", "openrouter"]);
    const { api } = fake();
    const div = await zeige(api);
    await oeffne(div, "api");
    await act(async () => knopf(div, "Schlüssel holen bei Anthropic ↗").click());
    expect(linkOeffnen).toHaveBeenCalledWith("https://console.anthropic.com/settings/keys");
    await oeffne(div, "abo");
    expect(div.querySelector('[data-testid="verbindung-abo"]')!.textContent).not.toContain("Schlüssel holen");
  });

  it("names every kind readably, never by its key (test report 0.6, Kleinigkeiten)", async () => {
    const art = (a: string) => ({ art: a, name: a, modelle: MODELLE });
    const div = await zeige(fake([API_ART, art("openai-api"), art("openai-abo"), art("google-api"), art("openrouter"), ABO_ART]).api);
    await act(async () => knopf(div, "Verbindung anlegen").click());
    const arten = [...div.querySelectorAll('[aria-label="Art"] button')].map((b) => b.textContent);
    expect(arten).toEqual(["Anthropic-API", "ChatGPT-API", "ChatGPT-Abo", "Gemini-API", "OpenRouter", "Claude-Abo"]);
  });

  it("offers OpenRouter with custom model list, API key input, and no arbitrary numbering (0.9, OR2016, FB3032)", async () => {
    const OPENROUTER_ART = {
      art: "openrouter",
      name: "OpenRouter (API-Schlüssel)",
      modelle: [
        { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", hinweis: "Stark, Empfehlung" },
        { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", hinweis: "Stark bei Herleitungen" },
        { id: "openai/gpt-4o", name: "GPT-4o", hinweis: "Vielseitig, schnell" },
      ],
    };

    const vorlage = neueVerbindung(OPENROUTER_ART, DATEN.verbindungen);
    expect(vorlage).toEqual({
      id: "v3",
      name: "OpenRouter",
      art: "openrouter",
      schluessel: "openrouter-api-key-v3",
      modelle: {
        normal: "anthropic/claude-sonnet-4",
        schnell: "google/gemini-2.5-pro",
      },
    });
    // A second OpenRouter connection avoids global connection counts like "OpenRouter 5".
    const zweite = neueVerbindung(OPENROUTER_ART, [...DATEN.verbindungen, vorlage]);
    expect(zweite.name).toBe("OpenRouter 2");

    const { api, gespeichert } = fake([API_ART, OPENROUTER_ART]);
    const div = await zeige(api);
    await act(async () => knopf(div, "Verbindung anlegen").click());
    await act(async () => knopf(div, "OpenRouter").click());

    // No ordered lists / weird numbering inside OpenRouter configuration.
    expect(div.querySelector("form.vneu ol")).toBeNull();
    expect(div.querySelector<HTMLInputElement>("#vneu-name")!.value).toBe("OpenRouter");

    // Normal/schnell dropdowns only contain models in the user's own allow-list.
    const normalSel = div.querySelector<HTMLSelectElement>("#vneu-normal")!;
    const schnellSel = div.querySelector<HTMLSelectElement>("#vneu-schnell")!;
    expect(normalSel.tagName).toBe("SELECT");
    expect([...normalSel.options].map((o) => o.value)).toEqual([
      "anthropic/claude-sonnet-4",
      "google/gemini-2.5-pro",
    ]);
    expect([...schnellSel.options].map((o) => o.value)).toEqual([
      "anthropic/claude-sonnet-4",
      "google/gemini-2.5-pro",
    ]);

    // Add a custom model ID (validates invalid & duplicate entries first).
    const addFeld = div.querySelector<HTMLInputElement>('[aria-label="OpenRouter-Modell-ID hinzufügen"]')!;
    await tippe(addFeld, "ohne-slash");
    await act(async () => knopf(div, "Hinzufügen").click());
    expect(div.querySelector('form.vneu [role="alert"]')?.textContent).toContain("provider/model");

    await tippe(addFeld, "deepseek/deepseek-r1:free");
    await act(async () => addFeld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    expect(addFeld.value).toBe("");
    expect(div.querySelector("form.vneu")).not.toBeNull();

    // Duplicate entry is rejected with a clear inline message.
    await tippe(addFeld, "deepseek/deepseek-r1:free");
    await act(async () => knopf(div, "Hinzufügen").click());
    expect(div.querySelector('form.vneu [role="alert"]')?.textContent).toContain("schon in der Liste");

    // Toggle recommended preset GPT-4o into the list with one click.
    const presetGruppe = div.querySelector('[aria-label="Empfohlene OpenRouter-Modelle"]')!;
    const gptChip = [...presetGruppe.querySelectorAll("button")].find((b) => b.textContent === "GPT-4o")!;
    expect(gptChip.getAttribute("aria-pressed")).toBe("false");
    await act(async () => gptChip.click());
    expect(gptChip.getAttribute("aria-pressed")).toBe("true");

    // Select custom model for normal and preset for schnell.
    await waehle(normalSel, "deepseek/deepseek-r1:free");
    await waehle(schnellSel, "openai/gpt-4o");

    // Remove Gemini 2.5 Pro -> excluded from dropdowns immediately.
    await act(async () =>
      div.querySelector<HTMLButtonElement>('[aria-label="google/gemini-2.5-pro entfernen"]')!.click(),
    );
    expect([...normalSel.options].map((o) => o.value)).toEqual([
      "anthropic/claude-sonnet-4",
      "deepseek/deepseek-r1:free",
      "openai/gpt-4o",
    ]);

    const keyFeld = div.querySelector<HTMLInputElement>("#vneu-key")!;
    expect(keyFeld.type).toBe("password");
    expect(keyFeld.placeholder).toBe("sk-or-v1-…");
    await tippe(keyFeld, "sk-or-v1-test-nicht-echt");

    await act(async () => knopf(div, "Anlegen").click());
    expect(gespeichert[0].verbindungen[2]).toMatchObject({
      id: "v3",
      name: "OpenRouter",
      art: "openrouter",
      schluessel: "openrouter-api-key-v3",
      modelle: {
        normal: "deepseek/deepseek-r1:free",
        schnell: "openai/gpt-4o",
        auswahl: ["anthropic/claude-sonnet-4", "deepseek/deepseek-r1:free", "openai/gpt-4o"],
      },
    });
    expect(api.keySetzen).toHaveBeenCalledWith("v3", "sk-or-v1-test-nicht-echt");

    // Opened detail row keeps the key link, custom model list editing, and safe removal fallback.
    const detail = div.querySelector('[data-testid="verbindung-v3"]')!;
    expect(detail.querySelector(".status")!.textContent).toBe("bereit");
    const detailAdd = detail.querySelector<HTMLInputElement>('[aria-label="OpenRouter-Modell-ID hinzufügen"]')!;
    await tippe(detailAdd, "meta-llama/llama-3.3-70b-instruct");
    await act(async () => knopf(detail as HTMLElement, "Hinzufügen").click());
    expect(gespeichert[1].verbindungen[2].modelle.auswahl).toContain("meta-llama/llama-3.3-70b-instruct");

    // Removing the active `schnell` model reassigns it to the first remaining model.
    await act(async () =>
      detail.querySelector<HTMLButtonElement>('[aria-label="openai/gpt-4o entfernen"]')!.click(),
    );
    expect(gespeichert[2].verbindungen[2].modelle.schnell).toBe("anthropic/claude-sonnet-4");

    await act(async () => knopf(detail as HTMLElement, "Schlüssel holen bei OpenRouter ↗").click());
    expect(linkOeffnen).toHaveBeenCalledWith("https://openrouter.ai/keys");
  });

  it("loads legacy OpenRouter connections without auswahl and guards removing the last model (FB3032)", async () => {
    const OPENROUTER_ART = {
      art: "openrouter",
      name: "OpenRouter (API-Schlüssel)",
      modelle: [
        { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", hinweis: "Stark" },
        { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", hinweis: "Herleitungen" },
      ],
    };
    const { api, gespeichert } = fake([API_ART, OPENROUTER_ART]);
    api.lesen = vi.fn(async () => ({
      daten: {
        schema: "verbindungen/1",
        verbindungen: [
          {
            id: "or-alt",
            name: "OpenRouter",
            art: "openrouter",
            modelle: { normal: "deepseek/deepseek-r1:free", schnell: "openai/gpt-4o" },
            schluessel: "openrouter-api-key-or-alt",
          },
        ],
        tutoren: { frei: "or-alt" },
      },
      arten: [API_ART, OPENROUTER_ART],
      schluessel_da: { "or-alt": true },
    }));
    const div = await zeige(api);
    await oeffne(div, "or-alt");
    const detail = div.querySelector('[data-testid="verbindung-or-alt"]')!;
    const chips = [...detail.querySelectorAll('[aria-label="Eingetragene OpenRouter-Modelle"] > li')];
    expect(chips.map((c) => c.querySelector(".or-chip-id")?.textContent)).toEqual([
      "deepseek/deepseek-r1:free",
      "openai/gpt-4o",
    ]);
    // Recommended presets are NOT auto-enabled when the legacy connection only uses custom IDs.
    expect(
      [...detail.querySelectorAll('[aria-label="Empfohlene OpenRouter-Modelle"] button')].every(
        (b) => b.getAttribute("aria-pressed") === "false",
      ),
    ).toBe(true);

    await act(async () =>
      detail.querySelector<HTMLButtonElement>('[aria-label="openai/gpt-4o entfernen"]')!.click(),
    );
    expect(gespeichert[0].verbindungen[0].modelle).toMatchObject({
      normal: "deepseek/deepseek-r1:free",
      schnell: "deepseek/deepseek-r1:free",
      auswahl: ["deepseek/deepseek-r1:free"],
    });
    // Last remaining model cannot be removed.
    expect(detail.querySelector<HTMLButtonElement>('[aria-label="deepseek/deepseek-r1:free entfernen"]')!.disabled).toBe(
      true,
    );
  });

  it("keeps NeueVerbindung open with all inputs and shows the error inside the form when saving fails (0.8.51, AT2509)", async () => {
    const OPENROUTER_ART = {
      art: "openrouter",
      name: "OpenRouter (API-Schlüssel)",
      modelle: [
        { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", hinweis: "Stark, Empfehlung" },
        { id: "google/gemini-2.5-pro", name: "Gemini 2.5 Pro", hinweis: "Stark bei Herleitungen" },
      ],
    };
    const fehlerText =
      "„Mein OR“: Ungültige OpenRouter-Modell-ID. Bitte im Format provider/model angeben (z. B. anthropic/claude-sonnet-4).";
    const { api } = fake([API_ART, OPENROUTER_ART]);
    let sollFehler = true;
    api.speichern = vi.fn(async () => {
      if (sollFehler) throw fehlerText;
    });

    const div = await zeige(api);
    await act(async () => knopf(div, "Verbindung anlegen").click());
    await act(async () => knopf(div, "OpenRouter").click());

    await tippe(div.querySelector<HTMLInputElement>("#vneu-name")!, "Mein OR");
    await tippe(div.querySelector<HTMLInputElement>("#vneu-key")!, "sk-or-v1-test-bleibt");

    await act(async () => knopf(div, "Anlegen").click());

    const form = div.querySelector<HTMLFormElement>("form.vneu")!;
    expect(form).not.toBeNull();
    expect(form.querySelector<HTMLInputElement>("#vneu-name")!.value).toBe("Mein OR");
    expect(form.querySelector<HTMLInputElement>("#vneu-key")!.value).toBe("sk-or-v1-test-bleibt");
    const meldung = form.querySelector('[role="alert"]');
    expect(meldung?.textContent).toBe(fehlerText);
    expect(meldung?.textContent).toContain("provider/model");
    expect(div.querySelector('[data-testid="verbindungen"] > [role="status"]')).toBeNull();

    // Switching away and canceling clears the stale error; reopening starts clean.
    await act(async () => knopf(form, "Abbrechen").click());
    expect(div.querySelector("form.vneu")).toBeNull();
    await act(async () => knopf(div, "Verbindung anlegen").click());
    expect(div.querySelector('form.vneu [role="alert"]')).toBeNull();

    // After a failure, retrying when saving succeeds closes the form.
    await act(async () => knopf(div, "OpenRouter").click());
    await tippe(div.querySelector<HTMLInputElement>("#vneu-name")!, "Mein OR");
    await act(async () => knopf(div, "Anlegen").click());
    expect(div.querySelector('form.vneu [role="alert"]')?.textContent).toContain("provider/model");

    sollFehler = false;
    await act(async () => knopf(div, "Anlegen").click());
    expect(div.querySelector("form.vneu")).toBeNull();
  });

  it("supports 1-click OpenRouter presets and shows sole OpenRouter as standard connection (0.9, OR-1KEY, FB3032)", async () => {
    const OPENROUTER_ART = {
      art: "openrouter",
      name: "OpenRouter (API-Schlüssel)",
      modelle: [
        { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", hinweis: "Stark, Standard" },
        { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash", hinweis: "Schnell und günstig" },
        { id: "openai/gpt-4o", name: "GPT-4o", hinweis: "Vielseitig, schnell" },
      ],
    };
    const { api, gespeichert } = fake([API_ART, OPENROUTER_ART]);
    api.lesen = vi.fn(async () => ({
      daten: {
        schema: "verbindungen/1",
        verbindungen: [
          {
            id: "api",
            name: "API-Schlüssel",
            art: "anthropic-api",
            modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5" },
            schluessel: "anthropic-api-key",
          },
        ],
        tutoren: { frei: "api" },
      },
      arten: [API_ART, OPENROUTER_ART],
      schluessel_da: { api: false },
    }));

    const div = await zeige(api);
    await act(async () => knopf(div, "Verbindung anlegen").click());
    await act(async () => knopf(div, "OpenRouter").click());

    const normalSel = div.querySelector<HTMLSelectElement>("#vneu-normal")!;
    const schnellSel = div.querySelector<HTMLSelectElement>("#vneu-schnell")!;
    expect(normalSel.value).toBe("anthropic/claude-sonnet-4");
    expect(schnellSel.value).toBe("google/gemini-2.5-flash");

    // One compact row of recommended presets adds GPT-4o with one click.
    const presetGruppen = div.querySelectorAll('[aria-label="Empfohlene OpenRouter-Modelle"]');
    expect(presetGruppen).toHaveLength(1);
    await act(async () =>
      [...presetGruppen[0].querySelectorAll("button")].find((b) => b.textContent === "GPT-4o")!.click(),
    );
    await waehle(schnellSel, "openai/gpt-4o");

    await tippe(div.querySelector<HTMLInputElement>("#vneu-key")!, "sk-or-v1-sole");
    await act(async () => knopf(div, "Anlegen").click());

    expect(gespeichert[0].tutoren.frei).toBe("v2");
    expect(gespeichert[0].verbindungen[1]).toMatchObject({
      name: "OpenRouter",
      art: "openrouter",
      schluessel: "openrouter-api-key-v2",
      modelle: {
        normal: "anthropic/claude-sonnet-4",
        schnell: "openai/gpt-4o",
        auswahl: ["anthropic/claude-sonnet-4", "google/gemini-2.5-flash", "openai/gpt-4o"],
      },
    });
    expect(div.querySelector('[data-testid="standard-verbindung"]')!.textContent).toBe("OpenRouter");
  });

  it("matches backend standard_verbindung_aus priority (vorbereiten ?? frei first, legacy fallback only when unset or key missing)", () => {
    const apiV = {
      id: "api",
      name: "API-Schlüssel",
      art: "anthropic-api",
      modelle: { normal: "claude-opus-5-5", schnell: "claude-sonnet-5-5" },
      schluessel: "anthropic-api-key",
    };
    const orV = {
      id: "or1",
      name: "OpenRouter",
      art: "openrouter",
      modelle: { normal: "anthropic/claude-sonnet-4", schnell: "google/gemini-2.5-flash" },
      schluessel: "openrouter-api-key-or1",
    };
    // Both keys present, tutoren.frei points to OpenRouter -> prefers OpenRouter (same as backend).
    const beide: Verbindungen = {
      schema: "verbindungen/1",
      verbindungen: [apiV, orV],
      tutoren: { frei: "or1" },
    };
    expect(standardVerbindung(beide, { api: true, or1: true })?.id).toBe("or1");
    // OpenRouter key explicitly missing while legacy key exists -> falls back to legacy STANDARD_KONTO.
    expect(standardVerbindung(beide, { api: true, or1: false })?.id).toBe("api");
    // Tutor slot unset -> falls back to legacy STANDARD_KONTO.
    expect(standardVerbindung({ ...beide, tutoren: {} }, { api: true, or1: true })?.id).toBe("api");
    // Explicit vorbereiten overrides frei.
    expect(
      standardVerbindung({ ...beide, tutoren: { frei: "api", vorbereiten: "or1" } }, { api: true, or1: true })?.id,
    ).toBe("or1");
  });

  it("keeps .vzeile-marken in the rightmost track of one row with or without verbrauch (#3098)", async () => {
    const ELEVEN_ART = { art: "elevenlabs", name: "ElevenLabs", modelle: [] };
    const mitUndOhne: Verbindungen = {
      ...DATEN,
      verbindungen: [
        DATEN.verbindungen[0],
        DATEN.verbindungen[1],
        { id: "el1", name: "ElevenLabs", art: "elevenlabs", modelle: { normal: "", schnell: "" }, schluessel: "elevenlabs-api-key-el1" },
      ],
    };

    // With budget: API and Claude-Abo render 6 children (including verbrauch), ElevenLabs renders 4.
    const { api: mitBudget } = fake([API_ART, ABO_ART, ELEVEN_ART]);
    mitBudget.lesen = async () => ({ daten: mitUndOhne, arten: [API_ART, ABO_ART, ELEVEN_ART], schluessel_da: { api: true, el1: true }, abo_angemeldet: true });
    const div1 = await zeige(mitBudget);
    const apiZeile = div1.querySelector('[data-testid="verbindung-api"] .vzeile')!;
    const aboZeile = div1.querySelector('[data-testid="verbindung-abo"] .vzeile')!;
    const elZeile = div1.querySelector('[data-testid="verbindung-el1"] .vzeile')!;
    expect(apiZeile.children).toHaveLength(6);
    expect(aboZeile.children).toHaveLength(6);
    expect(elZeile.children).toHaveLength(4);
    expect(apiZeile.lastElementChild?.className).toBe("vzeile-marken");
    expect(aboZeile.lastElementChild?.className).toBe("vzeile-marken");
    expect(elZeile.lastElementChild?.className).toBe("vzeile-marken");

    // Without budget (e.g. no vault): API renders 5 children (verbrauch omitted), while .vzeile-marken stays last.
    document.body.innerHTML = "";
    const { api: ohneBudget } = fake([API_ART, ABO_ART]);
    ohneBudget.budget = () => Promise.reject(new Error("kein Vault"));
    const div2 = await zeige(ohneBudget);
    const apiOhneVerbrauch = div2.querySelector('[data-testid="verbindung-api"] .vzeile')!;
    expect(apiOhneVerbrauch.children).toHaveLength(5);
    expect(apiOhneVerbrauch.lastElementChild?.className).toBe("vzeile-marken");

    // CSS grid must provide 6 tracks on desktop so 6 children never wrap .vzeile-marken to row 2,
    // and pin .vzeile-marken to the rightmost track so 4/5-child rows stay right-aligned.
    const css = readFileSync("src/ansichten/einstellungen.css", "utf8");
    const desktopRegel = /\.einstellungen-inhalt button\.vzeile\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    const spalten = /grid-template-columns:\s*([^;]+);/.exec(desktopRegel)?.[1] ?? "";
    const spuren = spalten.match(/minmax\([^)]+\)|\S+/g) ?? [];
    expect(spuren).toHaveLength(6);
    expect(spuren[5]).toBe("auto");

    const markenRegel = /\.vzeile\s*>\s*\.vzeile-marken\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(markenRegel).toMatch(/grid-column:\s*(-2\s*\/\s*-1|6)\s*;/);

    const zellenRegel = /\.vzeile\s*>\s*span:not\(\.vzeile-marken\)\s*\{([^}]*)\}/.exec(css)?.[1] ?? "";
    expect(zellenRegel).toMatch(/\bmin-width:\s*0;/);
    expect(zellenRegel).toMatch(/\boverflow-wrap:\s*anywhere;/);

    // Narrow layout (<= 860px) keeps the 2-column grid with badges on row 1, col 2.
    const schmal = /@media\s*\(max-width:\s*860px\)\s*\{\s*\.einstellungen-inhalt button\.vzeile\s*\{([^}]*)\}[\s\S]*?\.vzeile-marken\s*\{([^}]*)\}/.exec(css);
    expect(schmal?.[1]).toMatch(/grid-template-columns:\s*minmax\(0,\s*1fr\)\s+auto;/);
    expect(schmal?.[2]).toMatch(/grid-column:\s*2;/);
    expect(schmal?.[2]).toMatch(/grid-row:\s*1;/);
  });
});

describe("Verbindung testen", () => {
  it("says per connection whether it works, and the subscription shows its sign-in", async () => {
    const { api } = fake();
    const div = await zeige(api);
    const marke = (id: string) => div.querySelector(`[data-testid="verbindung-${id}"] .status`)!.textContent;
    expect(marke("api")).toBe("bereit");
    expect(marke("abo")).toBe("nicht angemeldet");
    await oeffne(div, "api");
    await act(async () => knopf(div, "Verbindung testen").click());
    expect(api.testen).toHaveBeenCalledWith("api");
    expect(div.querySelector('[data-testid="verbindung-api"] [role="status"]')!.textContent).toBe("Geht: Der Schlüssel funktioniert.");
    await oeffne(div, "abo");
    await act(async () => knopf(div, "Verbindung testen").click());
    const abo = div.querySelector('[data-testid="verbindung-abo"] [role="status"]')!;
    expect(abo.textContent).toBe("Geht nicht: Claude Code ist nicht angemeldet.");
    expect(abo.className).toContain("fehler");
  });

  it("updates ElevenLabs status from 'Schlüssel ungeprüft' right after testing (0.8.90, FB3386-ELEVENLABS-STATUS)", async () => {
    const EL_ART = { art: "elevenlabs", name: "ElevenLabs (Stimme)", modelle: [] };
    const mitElevenLabs: Verbindungen = {
      ...DATEN,
      verbindungen: [
        ...DATEN.verbindungen,
        {
          id: "v4",
          name: "ElevenLabs",
          art: "elevenlabs",
          modelle: { normal: "", schnell: "" },
          schluessel: "elevenlabs-api-key-v4",
        },
      ],
    };

    // 1) Key present in keychain and valid: status flips immediately from "Schlüssel ungeprüft" to "bereit".
    let schluesselDa: Partial<Record<string, boolean>> = { api: true };
    const { api } = fake([API_ART, ABO_ART, EL_ART]);
    api.lesen = vi.fn(async () => ({
      daten: mitElevenLabs,
      arten: [API_ART, ABO_ART, EL_ART],
      schluessel_da: { ...schluesselDa },
      abo_angemeldet: false,
    }));
    api.testen = vi.fn(async (id: string) => {
      if (id === "v4") {
        schluesselDa = { ...schluesselDa, v4: true };
        return "Der Schlüssel funktioniert.";
      }
      return "Der Schlüssel funktioniert.";
    });

    let events = 0;
    const zaehle = () => {
      events++;
    };
    window.addEventListener(VERBINDUNGEN_GEAENDERT, zaehle);
    try {
      const div = await zeige(api);
      const zeile = () => div.querySelector('[data-testid="verbindung-v4"]')!;
      expect(zeile().querySelector(".vzeile .status")!.textContent).toBe("Schlüssel ungeprüft");

      await oeffne(div, "v4");
      expect(zeile().querySelector<HTMLInputElement>("#v-v4-key")!.placeholder).toBe("API-Schlüssel");
      expect(knopf(zeile() as HTMLElement, "Hinterlegen")).toBeDefined();

      await act(async () => knopf(zeile() as HTMLElement, "Verbindung testen").click());
      expect(api.testen).toHaveBeenCalledWith("v4");
      expect(zeile().querySelector('[role="status"]')!.textContent).toBe("Geht: Der Schlüssel funktioniert.");
      expect(zeile().querySelector(".vzeile .status")!.textContent).toBe("bereit");
      expect(zeile().querySelector<HTMLInputElement>("#v-v4-key")!.placeholder).toBe(
        "liegt im Schlüsselbund, wird nie angezeigt",
      );
      expect(knopf(zeile() as HTMLElement, "Ersetzen")).toBeDefined();
      expect(events).toBeGreaterThanOrEqual(1);

      // 2) Key missing in keychain: status flips from "Schlüssel ungeprüft" to "Schlüssel fehlt" with real error.
      document.body.innerHTML = "";
      schluesselDa = { api: true };
      api.testen = vi.fn(async (id: string) => {
        if (id === "v4") {
          schluesselDa = { ...schluesselDa, v4: false };
        }
        throw "Für diese Verbindung liegt kein Schlüssel im Schlüsselbund.";
      });
      const divFehlt = await zeige(api);
      const zeileFehlt = () => divFehlt.querySelector('[data-testid="verbindung-v4"]')!;
      expect(zeileFehlt().querySelector(".vzeile .status")!.textContent).toBe("Schlüssel ungeprüft");
      await oeffne(divFehlt, "v4");
      await act(async () => knopf(zeileFehlt() as HTMLElement, "Verbindung testen").click());
      expect(zeileFehlt().querySelector('[role="status"]')!.textContent).toBe(
        "Geht nicht: Für diese Verbindung liegt kein Schlüssel im Schlüsselbund.",
      );
      expect(zeileFehlt().querySelector(".vzeile .status")!.textContent).toBe("Schlüssel fehlt");

      // 3) Key present in keychain, API rejects key: real error shown and key presence updated.
      document.body.innerHTML = "";
      schluesselDa = { api: true };
      api.testen = vi.fn(async (id: string) => {
        if (id === "v4") {
          schluesselDa = { ...schluesselDa, v4: true };
        }
        throw "Der API-Schlüssel wurde abgelehnt.";
      });
      const divFehler = await zeige(api);
      const zeileFehler = () => divFehler.querySelector('[data-testid="verbindung-v4"]')!;
      await oeffne(divFehler, "v4");
      await act(async () => knopf(zeileFehler() as HTMLElement, "Verbindung testen").click());
      expect(zeileFehler().querySelector('[role="status"]')!.textContent).toBe(
        "Geht nicht: Der API-Schlüssel wurde abgelehnt.",
      );
      expect(zeileFehler().querySelector(".vzeile .status")!.textContent).toBe("bereit");
      expect(knopf(zeileFehler() as HTMLElement, "Ersetzen")).toBeDefined();
    } finally {
      window.removeEventListener(VERBINDUNGEN_GEAENDERT, zaehle);
    }
  });

  it("tests an unsaved OpenRouter key in NeueVerbindung without saving or keeping stale results (0.8.87, FB3036-KEY-TEST)", async () => {
    const OPENROUTER_ART = {
      art: "openrouter",
      name: "OpenRouter (API-Schlüssel)",
      modelle: [
        { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4", hinweis: "Stark" },
        { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash", hinweis: "Schnell" },
      ],
    };
    const { api, gespeichert } = fake([API_ART, OPENROUTER_ART]);
    const div = await zeige(api);

    await act(async () => knopf(div, "Verbindung anlegen").click());
    const form = div.querySelector<HTMLFormElement>("form.vneu")!;
    // Providers without a key field in NeueVerbindung do not get an extra test button here.
    expect([...form.querySelectorAll("button")].find((b) => b.textContent === "Verbindung testen")).toBeUndefined();

    await act(async () => knopf(form, "OpenRouter").click());
    const testKnopf = knopf(form, "Verbindung testen");
    expect(testKnopf.disabled).toBe(true);

    const keyFeld = form.querySelector<HTMLInputElement>("#vneu-key")!;
    await tippe(keyFeld, "   ");
    expect(testKnopf.disabled).toBe(true);

    await tippe(keyFeld, "  sk-or-v1-gut  ");
    expect(testKnopf.disabled).toBe(false);
    await act(async () => testKnopf.click());
    expect(api.keyTesten).toHaveBeenCalledWith("openrouter", "sk-or-v1-gut", {
      normal: "anthropic/claude-sonnet-4",
      schnell: "google/gemini-2.5-flash",
    });
    expect(api.speichern).not.toHaveBeenCalled();
    expect(api.keySetzen).not.toHaveBeenCalled();
    expect(gespeichert).toHaveLength(0);
    expect(form.querySelector('[role="status"]')!.textContent).toBe("Geht: Der Schlüssel funktioniert.");
    expect(form.querySelector('[role="status"]')!.className).toContain("status-geloest");

    // Editing the key clears the stale success result immediately.
    await tippe(keyFeld, "sk-or-v1-bad");
    expect(form.querySelector('[role="status"]')).toBeNull();
    await act(async () => knopf(form, "Verbindung testen").click());
    expect(form.querySelector('[role="status"]')!.textContent).toBe(
      "Geht nicht: Der Schlüssel ist ungültig oder abgelaufen.",
    );
    expect(form.querySelector('[role="status"]')!.className).toContain("fehler");

    // Editing a model clears the stale error; switching active models updates the key test payload.
    const normalSel = form.querySelector<HTMLSelectElement>("#vneu-normal")!;
    await waehle(normalSel, "google/gemini-2.5-flash");
    expect(form.querySelector('[role="status"]')).toBeNull();
    expect(knopf(form, "Verbindung testen").disabled).toBe(false);

    // Changing the key while a request is in flight ignores the stale response.
    await waehle(normalSel, "anthropic/claude-sonnet-4");
    let loeseErsten!: (s: string) => void;
    api.keyTesten = vi.fn(
      () =>
        new Promise<string>((resolve) => {
          loeseErsten = resolve;
        }),
    );
    await act(async () => knopf(form, "Verbindung testen").click());
    expect(form.textContent).toContain("Wird getestet …");
    await tippe(keyFeld, "sk-or-v1-neu");
    await act(async () => loeseErsten("Der Schlüssel funktioniert."));
    expect(form.querySelector('[role="status"]')).toBeNull();
    expect(form.textContent).not.toContain("Wird getestet …");
  });
});

describe("Modell und Denkstufe (0.8.22, MR1)", () => {
  it("shows the model and effort choice under 'Wer nutzt welche Verbindung' and reads again after a change", async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    vi.mocked(invoke).mockImplementation(async (befehl: string) =>
      befehl === "tutor_frei_wahl"
        ? {
            modelle: [{ verbindung: "api", modell: "claude-opus-5-5", name: "Claude Opus 5.5 · API-Schlüssel" }],
            gewaehlt: { verbindung: "api", modell: "claude-opus-5-5", name: "Claude Opus 5.5 · API-Schlüssel" },
            vorbereiten: null,
            aufwand: "medium",
            vorbereiten_aufwand: "medium",
            aufwaende: ["low", "medium", "high"],
          }
        : undefined,
    );
    const { api } = fake();
    const lesen = vi.spyOn(api, "lesen");
    const div = await zeige(api);
    const zuordnung = div.querySelector("[data-testid=zuordnung]")!;
    const modell = zuordnung.querySelector<HTMLSelectElement>("select[aria-label='Modell fürs Gespräch']")!;
    expect(modell).not.toBeNull();
    expect(zuordnung.querySelector("select[aria-label='Denkstufe für die Vorbereitung']")).not.toBeNull();

    const vorher = lesen.mock.calls.length;
    await waehle(zuordnung.querySelector<HTMLSelectElement>("select[aria-label='Denkstufe fürs Gespräch']")!, "high");
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("tutor_frei_waehlen", { verbindung: "api", modell: "claude-opus-5-5", aufwand: "high" });
    expect(lesen.mock.calls.length).toBeGreaterThan(vorher);
  });

  it("shows newly fetched live models in Zuordnung immediately after 'Modelle aktualisieren' and dispatches VERBINDUNGEN_GEAENDERT (3131)", async () => {
    const { invoke } = await import("@tauri-apps/api/core");
    let liveDa = false;
    let zweitesLiveDa = false;
    const basisModelle = [
      {
        verbindung: "api",
        modell: "claude-opus-5-5",
        name: "Claude Opus 5.5 · API-Schlüssel",
        art: "anthropic-api",
        verbindung_name: "API-Schlüssel",
        modell_name: "Claude Opus 5.5",
        kostenpflichtig: true,
      },
    ];
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl !== "tutor_frei_wahl") return undefined;
      const modelle = [
        ...basisModelle,
        ...(liveDa
          ? [
              {
                verbindung: "api",
                modell: "claude-neu-9",
                name: "Claude Neu 9 · API-Schlüssel",
                art: "anthropic-api",
                verbindung_name: "API-Schlüssel",
                modell_name: "Claude Neu 9",
                kostenpflichtig: true,
              },
            ]
          : []),
        ...(zweitesLiveDa
          ? [
              {
                verbindung: "api",
                modell: "claude-neu-10",
                name: "Claude Neu 10 · API-Schlüssel",
                art: "anthropic-api",
                verbindung_name: "API-Schlüssel",
                modell_name: "Claude Neu 10",
                kostenpflichtig: true,
              },
            ]
          : []),
      ];
      return {
        modelle,
        gewaehlt: modelle[0],
        vorbereiten: modelle[0],
        aufwand: "medium",
        vorbereiten_aufwand: "medium",
        aufwaende: ["low", "medium", "high"],
      };
    });

    const { api } = fake();
    const lesen = api.lesen;
    api.lesen = async () => {
      const s = await lesen();
      const live = [
        ...(liveDa ? [{ id: "claude-neu-9", name: "Claude Neu 9" }] : []),
        ...(zweitesLiveDa ? [{ id: "claude-neu-10", name: "Claude Neu 10" }] : []),
      ];
      return {
        ...s,
        arten: [{ ...API_ART, ...(live.length > 0 ? { live } : {}) }, ABO_ART],
        modelle_abgerufen: liveDa ? 1700000000 : null,
      };
    };
    api.modelleAktualisieren = vi.fn(async (erzwingen: boolean) => {
      if (!erzwingen) return { abgerufen: null, geaendert: false, fehler: [] };
      if (!liveDa) liveDa = true;
      else zweitesLiveDa = true;
      return { abgerufen: 1700000000, geaendert: true, fehler: [] };
    });

    let events = 0;
    const zaehle = () => {
      events++;
    };
    window.addEventListener(VERBINDUNGEN_GEAENDERT, zaehle);
    try {
      const div = await zeige(api);
      const gespraechOptionen = () =>
        [...div.querySelectorAll<HTMLOptionElement>("[data-testid=zuordnung] select[aria-label='Modell fürs Gespräch'] option")].map(
          (o) => o.textContent,
        );
      expect(gespraechOptionen()).not.toContain("Claude Neu 9 · API-Schlüssel");

      await act(async () => knopf(div, "Modelle aktualisieren").click());
      expect(events).toBe(1);
      expect(gespraechOptionen()).toContain("Claude Neu 9 · API-Schlüssel");

      // Even if modelle_abgerufen stays identical (same second), a changed live list still remounts Modellwahl.
      await act(async () => knopf(div, "Modelle aktualisieren").click());
      expect(events).toBe(2);
      expect(gespraechOptionen()).toContain("Claude Neu 10 · API-Schlüssel");
    } finally {
      window.removeEventListener(VERBINDUNGEN_GEAENDERT, zaehle);
    }
  });
});

describe("Empfohlene Profile (0.9, TE2487)", () => {
  it("shows the Empfohlen badge and guardrails for Google and Anthropic pairs and applies a profile", async () => {
    const GOOGLE_ART = {
      art: "google-api",
      name: "Gemini (API-Schlüssel)",
      modelle: [
        { id: "gemini-4-argon", name: "Gemini 4 Argon (normal)", hinweis: "Stark" },
        { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash (schnell)", hinweis: "Schnell" },
        { id: "gemini-4-neon", name: "Gemini 4 Neon", hinweis: "Stark" },
        { id: "gemini-helium", name: "Gemini Helium", hinweis: "Schnell" },
      ],
    };
    const { api, gespeichert } = fake([GOOGLE_ART, API_ART]);
    const div = await zeige(api);
    const bereich = div.querySelector('[data-testid="empfohlene-profile"]')!;
    expect(bereich).not.toBeNull();
    expect(bereich.textContent).toContain("Empfohlen · für Brainfog optimiert");
    expect(bereich.textContent).toContain("Gemini Helium + Neon Denker");
    expect(bereich.textContent).toContain("Claude Sonnet + Opus Denker");
    expect(bereich.textContent).toMatch(/keine doppelte/i);

    // Anthropic pair already matches `DATEN.verbindungen[0]` -> marked active.
    expect(bereich.querySelector('[data-testid="profil-anthropic-sonnet-opus"] .status')?.textContent).toContain("aktiv");
    await oeffne(div, "api");
    expect(div.querySelector('[data-testid="empfohlen-api"]')?.textContent).toBe("Empfohlen · für Brainfog optimiert");

    // Google has no connection yet -> "Mit Profil anlegen" creates it with Helium + Neon.
    await act(async () =>
      bereich.querySelector<HTMLButtonElement>('[data-testid="profil-google-helium-neon"] button')!.click(),
    );
    const neu = gespeichert[0].verbindungen[2];
    expect(neu).toMatchObject({
      art: "google-api",
      modelle: { schnell: "gemini-helium", normal: "gemini-4-neon" },
    });
  });

  it("applies a recommended profile onto an existing connection with one click", async () => {
    const abweichend: Verbindungen = {
      ...DATEN,
      verbindungen: [
        {
          id: "g1",
          name: "Gemini",
          art: "google-api",
          modelle: { normal: "gemini-4-argon", schnell: "gemini-3.8-flash" },
          schluessel: "google-api-key-g1",
        },
      ],
      tutoren: { frei: "g1" },
    };
    const GOOGLE_ART = {
      art: "google-api",
      name: "Gemini (API-Schlüssel)",
      modelle: [
        { id: "gemini-4-argon", name: "Gemini 4 Argon (normal)", hinweis: "Stark" },
        { id: "gemini-3.8-flash", name: "Gemini 3.8 Flash (schnell)", hinweis: "Schnell" },
        { id: "gemini-4-neon", name: "Gemini 4 Neon", hinweis: "Stark" },
        { id: "gemini-helium", name: "Gemini Helium", hinweis: "Schnell" },
      ],
    };
    const { api, gespeichert } = fake([GOOGLE_ART]);
    api.lesen = async () => ({ daten: abweichend, arten: [GOOGLE_ART], schluessel_da: { g1: true } });
    const div = await zeige(api);
    const zeile = div.querySelector('[data-testid="profil-google-helium-neon"]')!;
    expect(zeile.textContent).toContain("Empfohlen · für Brainfog optimiert");
    await act(async () => knopf(zeile as HTMLElement, "Profil übernehmen").click());
    expect(gespeichert[0].verbindungen[0].modelle).toEqual({
      schnell: "gemini-helium",
      normal: "gemini-4-neon",
    });
  });

  it("does not promise denker_fragen or on-demand thinker for aktiv · Claude-Abo, while keeping it for anthropic-api (0.8.51, AT2509)", async () => {
    const nurAboDaten: Verbindungen = {
      ...DATEN,
      verbindungen: [DATEN.verbindungen[1]],
      tutoren: { frei: "abo" },
    };
    const { api } = fake([ABO_ART]);
    api.lesen = async () => ({ daten: nurAboDaten, arten: [ABO_ART], schluessel_da: {}, abo_angemeldet: true });
    const div = await zeige(api);
    const bereich = div.querySelector('[data-testid="empfohlene-profile"]')!;
    const karte = bereich.querySelector('[data-testid="profil-anthropic-sonnet-opus"]')!;
    expect(karte.querySelector(".status")?.textContent).toBe("aktiv · Claude-Abo");
    expect(karte.textContent).toContain("Claude Sonnet + Opus");
    expect(karte.textContent).not.toMatch(/Denker|auf Abruf|denker_fragen/i);
    expect(bereich.textContent).not.toMatch(/auf Abruf|denker_fragen/i);
    expect(karte.textContent).toMatch(/keine doppelte/i);

    // A non-matching Claude-Abo detail row also omits the "Denker" suffix.
    document.body.innerHTML = "";
    const aboAbweichend: Verbindungen = {
      ...DATEN,
      verbindungen: [{ ...DATEN.verbindungen[1], modelle: { normal: "claude-opus-5-5", schnell: "claude-opus-5-5" } }],
      tutoren: { frei: "abo" },
    };
    const { api: api2 } = fake([ABO_ART]);
    api2.lesen = async () => ({ daten: aboAbweichend, arten: [ABO_ART], schluessel_da: {}, abo_angemeldet: true });
    const div2 = await zeige(api2);
    await oeffne(div2, "abo");
    const detailAbo = div2.querySelector('[data-testid="verbindung-abo"]')!;
    expect(detailAbo.textContent).toContain("Claude Sonnet + Opus");
    expect(detailAbo.textContent).not.toMatch(/Denker|auf Abruf|denker_fragen/i);

    // Mixed view: Google (API) keeps denker_fragen while active Claude-Abo does not.
    document.body.innerHTML = "";
    const GOOGLE_ART = {
      art: "google-api",
      name: "Gemini (API-Schlüssel)",
      modelle: [
        { id: "gemini-4-neon", name: "Gemini 4 Neon", hinweis: "Stark" },
        { id: "gemini-helium", name: "Gemini Helium", hinweis: "Schnell" },
      ],
    };
    const { api: api3 } = fake([GOOGLE_ART, ABO_ART]);
    api3.lesen = async () => ({ daten: nurAboDaten, arten: [GOOGLE_ART, ABO_ART], schluessel_da: {}, abo_angemeldet: true });
    const div3 = await zeige(api3);
    const bereich3 = div3.querySelector('[data-testid="empfohlene-profile"]')!;
    expect(bereich3.querySelector('[data-testid="profil-anthropic-sonnet-opus"]')!.textContent).not.toMatch(/Denker|auf Abruf|denker_fragen/i);
    expect(bereich3.querySelector('[data-testid="profil-google-helium-neon"]')!.textContent).toContain("denker_fragen");

    // Anthropic API keeps its thinker wording.
    document.body.innerHTML = "";
    const { api: api4 } = fake([API_ART]);
    const div4 = await zeige(api4);
    const apiKarte = div4.querySelector('[data-testid="profil-anthropic-sonnet-opus"]')!;
    expect(apiKarte.textContent).toContain("Claude Sonnet + Opus Denker");
    expect(apiKarte.textContent).toContain("auf Abruf");
    expect(apiKarte.textContent).toContain("denker_fragen höchstens einmal pro Zug");
  });

  it("renders English headings, status labels, budget wording, and refresh controls when EN is active (EN-06)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    setzeAppSprache("en");
    try {
      const { api } = fake([API_ART, ABO_ART]);
      const baseLesen = api.lesen;
      api.lesen = async () => ({
        ...(await baseLesen()),
        modelle_abgerufen: 1700000000,
      });
      api.modelleAktualisieren = vi.fn(async () => ({ abgerufen: 1700000000, geaendert: false, fehler: [] }));
      const div = await zeige(api);
      expect(div.textContent).toContain("Your connections");
      expect(div.textContent).toContain("Who uses which connection");
      expect(div.textContent).toContain("Free tutor");
      expect(div.textContent).toContain("Guided tutor");
      expect(div.textContent).toContain("Add connection");
      expect(div.textContent).toContain("Refresh models");
      expect(div.textContent).toContain("Model lists: updated ");
      expect(div.querySelector('[data-testid="verbindung-api"] .status')?.textContent).toBe("ready");
      expect(div.querySelector('[data-testid="verbindung-abo"] .status')?.textContent).toBe("not signed in");
      expect(div.querySelector('[data-testid="verbindung-api"]')?.textContent).toContain("$1.25 this month");
      expect(div.querySelector('[data-testid="verbindung-abo"]')?.textContent).toContain("no budget needed");
    } finally {
      setzeAppSprache("de");
    }
  });
});
