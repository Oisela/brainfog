// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { setzeAppSprache } from "../einstellungen/appSprache";
import { BrowserModusBanner } from "./BrowserModusBanner";
import { BRIDGE_TOKEN_KEY, BRIDGE_URL_KEY } from "./bridge";

let root: Root;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  delete (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__;
  setzeAppSprache("de");
  wurzel = document.createElement("div");
  document.body.append(wurzel);
  root = createRoot(wurzel);
});

afterEach(async () => {
  await act(async () => root.unmount());
  wurzel.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function rendere(element: React.ReactElement) {
  await act(async () => {
    root.render(element);
  });
}

function setzeEingabe(input: HTMLInputElement, wert: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, wert);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("BrowserModusBanner", () => {
  it("rendert null in Tauri-Umgebung, außer erzwingeAnzeige ist gesetzt", async () => {
    (window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__ = {};

    await rendere(<BrowserModusBanner autoPruefen={false} />);
    expect(wurzel.innerHTML).toBe("");

    await rendere(<BrowserModusBanner erzwingeAnzeige autoPruefen={false} />);
    expect(wurzel.querySelector(".browser-banner")).not.toBeNull();
  });

  it("zeigt Verbindungsstatus, Desktop-Hinweis und konfiguriert Bridge über Popover", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ version: "0.8.98" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );

    await rendere(<BrowserModusBanner autoPruefen={false} />);
    expect(wurzel.textContent).toContain("Getrennt");
    expect(wurzel.textContent).toContain("Mikrofon & lokale Dateidialoge bleiben auf dem Desktop.");

    const oeffnenKnopf = wurzel.querySelector<HTMLButtonElement>(".browser-banner-knopf")!;
    await act(async () => oeffnenKnopf.click());

    const urlInput = wurzel.querySelector<HTMLInputElement>('input[type="url"]')!;
    const tokenInput = wurzel.querySelector<HTMLInputElement>('input[type="password"]')!;
    const testenKnopf = wurzel.querySelector<HTMLButtonElement>(".browser-popover button.primaer")!;

    // Disallowed public HTTP URL must be rejected inline.
    await act(async () => {
      setzeEingabe(urlInput, "http://example.com");
    });
    await act(async () => testenKnopf.click());
    expect(wurzel.querySelector('[role="alert"]')?.textContent).toContain("Tailscale");

    // Valid Tailscale URL + session token persists cleanly and connects.
    await act(async () => {
      setzeEingabe(urlInput, "http://100.64.5.9:8765");
      setzeEingabe(tokenInput, "sitzung-42");
    });
    await act(async () => testenKnopf.click());

    expect(localStorage.getItem(BRIDGE_URL_KEY)).toBe("http://100.64.5.9:8765");
    expect(localStorage.getItem(BRIDGE_TOKEN_KEY)).toBeNull();
    expect(sessionStorage.getItem(BRIDGE_TOKEN_KEY)).toBe("sitzung-42");
    expect(wurzel.querySelector('[data-testid="browser-bridge-status"]')?.textContent).toBe("Verbunden");
    expect(wurzel.textContent).toContain("v0.8.98");

    // Escape closes the popover.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(wurzel.querySelector(".browser-popover")).toBeNull();
  });

  it("unterstützt Englisch über useAppSprache", async () => {
    setzeAppSprache("en");
    await rendere(<BrowserModusBanner autoPruefen={false} />);

    expect(wurzel.textContent).toContain("Disconnected");
    expect(wurzel.textContent).toContain("Microphone & local file dialogs stay on the desktop.");
    expect(wurzel.textContent).toContain("Configure bridge");

    const oeffnenKnopf = wurzel.querySelector<HTMLButtonElement>(".browser-banner-knopf")!;
    await act(async () => oeffnenKnopf.click());
    expect(wurzel.textContent).toContain("Bridge URL");
    expect(wurzel.textContent).toContain("Test connection");
  });

  it("löst bei neuem Inline-onStatusWechsel beim Re-Render keinen zweiten /api/health-Request aus", async () => {
    const fetchMock = vi.fn().mockImplementation(() =>
      Promise.resolve(
        new Response(JSON.stringify({ version: "0.8.98" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        }),
      ),
    );
    vi.stubGlobal("fetch", fetchMock);
    localStorage.setItem(BRIDGE_URL_KEY, "http://100.64.5.9:8765");

    const meldungen: boolean[] = [];
    await rendere(<BrowserModusBanner onStatusWechsel={(s) => meldungen.push(s.verbunden)} />);
    await rendere(<BrowserModusBanner onStatusWechsel={(s) => meldungen.push(s.verbunden)} />);

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(meldungen).toEqual([true]);
  });
});
