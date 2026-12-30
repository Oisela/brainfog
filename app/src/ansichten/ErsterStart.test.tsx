// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { openrouterAuswahl, type VerbindungenApi } from "../tutor/verbindungen";
import { ErsterStart } from "./ErsterStart";
import type { dateienApi } from "./ersterStartLogik";

const dialog = vi.hoisted(() => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => dialog);

let root: Root;
let wurzel: HTMLElement;

const verbindungen = {
  lesen: async () => ({ daten: { schema: "1", verbindungen: [], tutoren: {} }, arten: [], schluessel_da: {} }),
} as unknown as VerbindungenApi;

function api(
  bekannt: Record<string, boolean>,
  cortex = vi.fn(async () => {}),
  entfernen = vi.fn(async () => {}),
): typeof dateienApi {
  return {
    vaults: async () => [],
    einrichten: async (pfad: string) => ({ id: pfad, schon_bekannt: bekannt[pfad] ?? false }),
    entfernen,
    ordner: async (id: string) => (id === "/a" ? ["00_Inbox", "09-Theorie"] : ["Handschrift"]),
    cortex,
    einlesen: async () => ({ gesamt: 0, neu: [], verschoben: 0 }),
  };
}

async function render(el: React.ReactElement) {
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
  await act(async () => root.render(el));
}

const knopf = (text: string) =>
  [...wurzel.querySelectorAll("button")].find((b) => b.textContent === text) as HTMLButtonElement;
const klick = (text: string) => act(async () => knopf(text).click());
const haken = () => [...wurzel.querySelectorAll<HTMLInputElement>("input[type=checkbox]")].map((c) => c.checked);

async function waehle(pfade: string[]) {
  for (const p of pfade) {
    dialog.open.mockResolvedValueOnce(p);
    await klick("Ordner hinzufügen");
  }
  await klick("Weiter");
}

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => dialog.open.mockReset());

afterEach(async () => {
  await act(async () => root.unmount());
  wurzel.remove();
});

describe("ErsterStart", () => {
  it("lists the folders of both vaults unticked; Alle and Keine tick and untick all (test 4)", async () => {
    const cortex = vi.fn(async () => {});
    const onFertig = vi.fn();
    await render(<ErsterStart api={api({}, cortex)} verbindungen={verbindungen} onFertig={onFertig} />);
    await waehle(["/a", "/b"]);
    expect(wurzel.querySelector("[data-testid=erster-start-2]")).not.toBeNull();
    expect(wurzel.textContent).toContain("Ein Cortex ist ein Lernordner");
    expect(wurzel.textContent).toContain("09-Theorie");
    expect(wurzel.textContent).toContain("Handschrift");
    expect(haken()).toEqual([false, false, false]);
    await klick("Alle");
    expect(haken()).toEqual([true, true, true]);
    await klick("Keine");
    expect(haken()).toEqual([false, false, false]);
    await act(async () => wurzel.querySelectorAll<HTMLInputElement>("input[type=checkbox]")[1].click());
    await klick("Weiter");
    expect(cortex).toHaveBeenCalledExactlyOnceWith("/a", "09-Theorie");
    await klick("Fertig");
    expect(onFertig).toHaveBeenCalledWith(["/a", "/b"], false);
  });

  it("goes straight to Claude for a folder set up on another device (test 15)", async () => {
    await render(<ErsterStart api={api({ "/a": true })} verbindungen={verbindungen} onFertig={vi.fn()} />);
    await waehle(["/a"]);
    expect(wurzel.querySelector("[data-testid=erster-start-3]")).not.toBeNull();
    expect(wurzel.textContent).toContain("Claude verbinden");
  });

  it("removes a folder set up elsewhere only after a second click: it goes on every device", async () => {
    const entfernen = vi.fn(async () => {});
    await render(<ErsterStart api={api({ "/a": true }, undefined, entfernen)} verbindungen={verbindungen} onFertig={vi.fn()} />);
    dialog.open.mockResolvedValueOnce("/a");
    await klick("Ordner hinzufügen");
    await klick("Entfernen");
    expect(entfernen).not.toHaveBeenCalled();
    await klick("Behalten");
    await klick("Entfernen");
    await klick("Auf allen Geräten entfernen");
    expect(entfernen).toHaveBeenCalledExactlyOnceWith("/a");
  });
});

const modelle = { normal: "m", schnell: "m" };
// What the shell writes the first time with the subscription engine: Verbindungen::aus_alt(&Alt::default(), true).
const ausAlt = {
  daten: {
    schema: "1",
    verbindungen: [
      { id: "api", name: "API-Schlüssel", art: "anthropic-api", modelle, schluessel: "anthropic-api-key" },
      { id: "abo", name: "Claude-Abo", art: "claude-abo", modelle },
    ],
    tutoren: { frei: "api" },
  },
  arten: [
    { art: "anthropic-api", name: "API", modelle: [] },
    { art: "claude-abo", name: "Abo", modelle: [] },
  ],
  schluessel_da: { api: false },
};

describe("Claude verbinden", () => {
  it("shows the default subscription as not connected while `claude` is not signed in, and Fertig leaves the hint", async () => {
    const onFertig = vi.fn();
    const v = { lesen: async () => ausAlt } as unknown as VerbindungenApi;
    await render(<ErsterStart seite={3} api={api({})} verbindungen={v} onFertig={onFertig} />);
    const abo = wurzel.querySelector("[aria-labelledby=es-abo]")!;
    expect(abo.textContent).toContain("Nicht verbunden");
    expect(wurzel.textContent).not.toContain("Verbunden");
    await klick("Fertig");
    expect(onFertig).toHaveBeenCalledWith([], false);
  });

  it("tests both ways side by side, and a signed-in subscription counts as connected", async () => {
    const onFertig = vi.fn();
    const testen = vi.fn(async (id: string) => (id === "api" ? "Der Schlüssel funktioniert." : "Angemeldet mit dem Claude-Abo (max)."));
    const v = {
      lesen: async () => ({ ...ausAlt, schluessel_da: { api: true }, abo_angemeldet: true }),
      testen,
    } as unknown as VerbindungenApi;
    await render(<ErsterStart seite={3} api={api({})} verbindungen={v} onFertig={onFertig} />);
    const karten = ["es-abo", "es-api"].map((k) => wurzel.querySelector(`[aria-labelledby=${k}]`)!);
    for (const k of karten) {
      expect(k.textContent).toContain("Verbunden");
      await act(async () => [...k.querySelectorAll("button")].find((b) => b.textContent === "Verbindung testen")!.click());
    }
    expect(karten[0].textContent).toContain("Geht: Angemeldet mit dem Claude-Abo (max).");
    expect(karten[1].textContent).toContain("Geht: Der Schlüssel funktioniert.");
    await klick("Fertig");
    expect(onFertig).toHaveBeenCalledWith([], true);
  });

  it("points to the settings when the file is broken", async () => {
    const onFertig = vi.fn();
    const v = { lesen: async () => ({ ...ausAlt, kaputt: "kein JSON" }) } as unknown as VerbindungenApi;
    await render(<ErsterStart seite={3} api={api({})} verbindungen={v} onFertig={onFertig} />);
    expect(wurzel.textContent).toContain("Einstellungen › Verbindungen");
    expect(wurzel.querySelector("[aria-labelledby=es-abo]")).toBeNull();
    await klick("Fertig");
    expect(onFertig).toHaveBeenCalledWith([], false);
  });

  it("lays out the API key field and Hinterlegen button with flex gap on cold start without einstellungen.css (#1688)", async () => {
    const stil = document.createElement("style");
    stil.textContent = ["src/design/tokens.css", "src/design/base.css", "src/ansichten/erster-start.css"]
      .map((p) => readFileSync(p, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    try {
      const v = { lesen: async () => ausAlt } as unknown as VerbindungenApi;
      await render(<ErsterStart seite={3} api={api({})} verbindungen={v} onFertig={vi.fn()} />);
      const form = wurzel.querySelector<HTMLFormElement>('section[aria-labelledby="es-api"] form.zeile-knoepfe')!;
      expect(form).not.toBeNull();
      expect(getComputedStyle(form).display).toBe("flex");
      expect(getComputedStyle(form).gap).not.toBe("");
      const fuss = wurzel.querySelector<HTMLElement>(".es-fuss.zeile-knoepfe")!;
      expect(getComputedStyle(fuss).display).toBe("flex");
      expect(getComputedStyle(fuss).gap).not.toBe("");
    } finally {
      stil.remove();
    }
  });

  it("offers OpenRouter 1-Key onboarding with 1-click normal/schnell presets, free model entry, and error display (0.9, OR-1KEY)", async () => {
    const OR_ART = {
      art: "openrouter",
      name: "OpenRouter (API-Schlüssel)",
      modelle: [
        { id: "anthropic/claude-sonnet-4", name: "Claude Sonnet 4 (normal)", hinweis: "Stark, Standard" },
        { id: "google/gemini-2.5-flash", name: "Gemini 2.5 Flash (schnell)", hinweis: "Schnell und günstig" },
        { id: "openai/gpt-4o", name: "GPT-4o", hinweis: "Vielseitig, schnell" },
      ],
    };
    let stand = {
      ...ausAlt,
      arten: [...ausAlt.arten, OR_ART],
      schluessel_da: { api: false } as Record<string, boolean>,
    };
    const gespeichert: (typeof stand.daten)[] = [];
    const keySetzen = vi.fn(async (id: string) => {
      stand = { ...stand, schluessel_da: { ...stand.schluessel_da, [id]: true } };
    });
    const testen = vi.fn(async () => {
      throw "Das Guthaben oder Limit bei diesem Anbieter ist aufgebraucht. Bitte prüfe dein Konto.";
    });
    const v = {
      lesen: async () => stand,
      speichern: vi.fn(async (d: typeof stand.daten) => {
        gespeichert.push(d);
        stand = { ...stand, daten: d };
      }),
      keySetzen,
      testen,
    } as unknown as VerbindungenApi;
    const onFertig = vi.fn();

    await render(<ErsterStart seite={3} api={api({})} verbindungen={v} onFertig={onFertig} />);
    const karte = wurzel.querySelector<HTMLElement>("[aria-labelledby=es-openrouter]")!;
    expect(karte).not.toBeNull();
    expect(karte.textContent).toContain("Nicht verbunden");

    // Defaults come from OPENROUTER_MODELLE[0] and [1].
    const normalInput = karte.querySelector<HTMLInputElement>("#es-or-normal")!;
    const schnellInput = karte.querySelector<HTMLInputElement>("#es-or-schnell")!;
    expect(normalInput.value).toBe("anthropic/claude-sonnet-4");
    expect(schnellInput.value).toBe("google/gemini-2.5-flash");

    // 1-click preset switches schnell to GPT-4o.
    const schnellPresets = karte.querySelector('[aria-label="Vorlagen für Modell schnell"]')!;
    await act(async () =>
      [...schnellPresets.querySelectorAll("button")].find((b) => b.textContent === "GPT-4o")!.click(),
    );
    expect(schnellInput.value).toBe("openai/gpt-4o");

    // Free provider/model input still works.
    const setWert = (el: HTMLInputElement, wert: string) =>
      act(async () => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        setter.call(el, wert);
        el.dispatchEvent(new Event("input", { bubbles: true }));
      });
    await setWert(normalInput, "deepseek/deepseek-r1:free");
    await setWert(karte.querySelector<HTMLInputElement>('input[aria-label="OpenRouter API-Schlüssel"]')!, "sk-or-v1-test");

    await klick("OpenRouter verbinden");
    expect(gespeichert).toHaveLength(1);
    const orVerb = gespeichert[0].verbindungen.find((x) => x.art === "openrouter")!;
    expect(orVerb).toMatchObject({
      art: "openrouter",
      schluessel: `openrouter-api-key-${orVerb.id}`,
    });
    expect(orVerb.modelle).toEqual({ normal: "deepseek/deepseek-r1:free", schnell: "openai/gpt-4o" });
    expect(openrouterAuswahl(orVerb)).toEqual(["deepseek/deepseek-r1:free", "openai/gpt-4o"]);
    // Replaces unconfigured default `api` as `tutoren.frei` so 1 key covers all roles.
    expect(gespeichert[0].tutoren.frei).toBe(orVerb.id);
    expect(keySetzen).toHaveBeenCalledWith(orVerb.id, "sk-or-v1-test");

    // Now shows Verbunden and surfaces honest German error on connection test.
    expect(karte.textContent).toContain("Verbunden");
    await act(async () =>
      [...karte.querySelectorAll("button")].find((b) => b.textContent === "Verbindung testen")!.click(),
    );
    expect(karte.textContent).toContain("Guthaben oder Limit");

    await klick("Fertig");
    expect(onFertig).toHaveBeenCalledWith([], true);
  });

  it("renders English copy for ErsterStart and VaultWahl when app language is EN (EN-07)", async () => {
    const { setzeAppSprache } = await import("../einstellungen/appSprache");
    const { VaultWahl } = await import("./VaultWahl");
    setzeAppSprache("en");
    try {
      await render(<ErsterStart api={api({})} verbindungen={verbindungen} onFertig={() => {}} />);
      expect(wurzel.textContent).toContain("Step 1 of 3");
      expect(wurzel.textContent).toContain("Where are your vaults?");
      expect(wurzel.textContent).toContain("Add folder");
      expect(wurzel.textContent).toContain("Next");

      await act(async () => root.render(<VaultWahl fehler={null} onWaehle={() => {}} />));
      expect(wurzel.textContent).toContain("Choose your vault folder.");
      expect(wurzel.textContent).toContain("Open vault");
    } finally {
      await act(async () => setzeAppSprache("de"));
    }
  });
});
