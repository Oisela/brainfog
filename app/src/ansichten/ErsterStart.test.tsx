// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { VerbindungenApi } from "../tutor/verbindungen";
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
});
