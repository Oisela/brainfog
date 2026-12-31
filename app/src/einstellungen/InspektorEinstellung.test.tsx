// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ENTWICKLER_INSPEKTOR_KEY, InspektorEinstellung, leseInspektorAktiv } from "./InspektorEinstellung";

const aufrufe: string[] = [];

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (cmd: string) => {
    aufrufe.push(cmd);
    if (cmd === "inspektor_trace_lesen") {
      return {
        statistik: { kapazitaet: 500, eintraege: 0, gesamt: 0, verworfen: 0, fehler: 0 },
        eintraege: [],
      };
    }
    throw `unbekannter Befehl ${cmd}`;
  }),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

async function spuelen() {
  for (let i = 0; i < 6; i++) await Promise.resolve();
}

describe("InspektorEinstellung", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    aufrufe.length = 0;
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  it("ist standardmäßig AUS und macht den Inspektor unerreichbar", async () => {
    expect(leseInspektorAktiv()).toBe(false);
    await act(async () => {
      root.render(<InspektorEinstellung />);
      await spuelen();
    });
    const schalter = ziel.querySelector<HTMLButtonElement>('[role="switch"]');
    expect(schalter?.getAttribute("aria-checked")).toBe("false");
    expect(ziel.querySelector('[data-testid="inspektor-panel"]')).toBeNull();
    expect(aufrufe).toEqual([]);
  });

  it("öffnet das Inspektor-Panel nur wenn AN und speichert den Zustand", async () => {
    await act(async () => {
      root.render(<InspektorEinstellung />);
      await spuelen();
    });
    const schalter = ziel.querySelector<HTMLButtonElement>('[role="switch"]')!;
    await act(async () => {
      schalter.click();
      await spuelen();
    });
    expect(schalter.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem(ENTWICKLER_INSPEKTOR_KEY)).toBe("1");
    expect(ziel.querySelector('[data-testid="inspektor-panel"]')).not.toBeNull();
    expect(aufrufe).toContain("inspektor_trace_lesen");

    await act(async () => {
      schalter.click();
      await spuelen();
    });
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem(ENTWICKLER_INSPEKTOR_KEY)).toBe("0");
    expect(ziel.querySelector('[data-testid="inspektor-panel"]')).toBeNull();
  });

  it("fällt bei kaputtem Speicherwert sicher auf AUS zurück", () => {
    localStorage.setItem(ENTWICKLER_INSPEKTOR_KEY, "irgendwas");
    expect(leseInspektorAktiv()).toBe(false);
    localStorage.setItem(ENTWICKLER_INSPEKTOR_KEY, "1");
    expect(leseInspektorAktiv()).toBe(true);
  });

  it("zeigt bei aktivem Inspektor den Schalter für Automatisches Technik-Feedback (Standard AN) und lässt ihn abschalten", async () => {
    localStorage.setItem(ENTWICKLER_INSPEKTOR_KEY, "1");
    await act(async () => {
      root.render(<InspektorEinstellung />);
      await spuelen();
    });
    const schalter = Array.from(ziel.querySelectorAll<HTMLButtonElement>('[role="switch"]'));
    const autoSchalter = schalter.find((s) => s.textContent?.includes("Automatisches Technik-Feedback"));
    expect(autoSchalter).toBeDefined();
    expect(autoSchalter!.getAttribute("aria-checked")).toBe("true");

    await act(async () => {
      autoSchalter!.click();
      await spuelen();
    });
    expect(autoSchalter!.getAttribute("aria-checked")).toBe("false");
    expect(localStorage.getItem("lern.glasbox.autoFeedback")).toBe("0");

    await act(async () => {
      autoSchalter!.click();
      await spuelen();
    });
    expect(autoSchalter!.getAttribute("aria-checked")).toBe("true");
    expect(localStorage.getItem("lern.glasbox.autoFeedback")).toBe("1");
  });
});
