// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AUSGABE_KEY, MIKROFON_KEY } from "../sprache/api";
import { GeraeteWahl, type GeraeteApi } from "./GeraeteWahl";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function attrappe(): GeraeteApi {
  return {
    liste: vi.fn(async () => ({
      eingaenge: ["Eingebaut", "Headset"],
      ausgaenge: ["Lautsprecher", "Headset"],
      standard_eingang: "Eingebaut",
      standard_ausgang: "Lautsprecher",
    })),
    anwenden: vi.fn(async () => {}),
    testton: vi.fn(async () => {}),
    pegelStart: vi.fn(async () => {}),
    pegel: vi.fn(async () => 0.5),
    pegelStopp: vi.fn(async () => {}),
  };
}

describe("GeraeteWahl", () => {
  let ziel: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    localStorage.clear();
    ziel = document.createElement("div");
    document.body.appendChild(ziel);
    root = createRoot(ziel);
  });

  afterEach(() => {
    act(() => root.unmount());
    ziel.remove();
  });

  async function zeige(api: GeraeteApi) {
    await act(async () => {
      root.render(<GeraeteWahl api={api} />);
    });
  }

  const wahl = (id: string) => ziel.querySelector<HTMLSelectElement>(`[data-testid="${id}"]`)!;

  function setze(el: HTMLSelectElement, wert: string) {
    el.value = wert;
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  it("lists the devices with the system default first", async () => {
    await zeige(attrappe());
    const optionen = [...wahl("geraet-mikrofon").options].map((o) => o.textContent);
    expect(optionen).toEqual(["Systemstandard (Eingebaut)", "Eingebaut", "Headset"]);
    expect(wahl("geraet-mikrofon").value).toBe("");
  });

  it("remembers the microphone on this device and hands it to the app", async () => {
    const api = attrappe();
    await zeige(api);
    await act(async () => setze(wahl("geraet-mikrofon"), "Headset"));
    expect(localStorage.getItem(MIKROFON_KEY)).toBe("Headset");
    expect(api.anwenden).toHaveBeenCalledTimes(2);
    expect(api.pegelStopp).toHaveBeenCalled();
    await act(async () => setze(wahl("geraet-mikrofon"), ""));
    expect(localStorage.getItem(MIKROFON_KEY)).toBeNull();
  });

  it("remembers the output and plays the test tone on it", async () => {
    const api = attrappe();
    await zeige(api);
    await act(async () => setze(wahl("geraet-ausgabe"), "Headset"));
    expect(localStorage.getItem(AUSGABE_KEY)).toBe("Headset");
    await act(async () => {
      ziel.querySelector<HTMLButtonElement>('[data-testid="geraet-testton"]')!.click();
    });
    expect(api.testton).toHaveBeenCalledTimes(1);
  });

  it("says a chosen device is missing and keeps the choice for when it is back", async () => {
    localStorage.setItem(MIKROFON_KEY, "USB-Mikrofon");
    await zeige(attrappe());
    expect(ziel.querySelector('[data-testid="geraet-mikrofon-fehlt"]')!.textContent).toContain(
      "nicht angeschlossen",
    );
    expect(wahl("geraet-mikrofon").value).toBe("USB-Mikrofon");
  });

  it("shows the level of the microphone", async () => {
    vi.useFakeTimers();
    try {
      await zeige(attrappe());
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      const pegel = ziel.querySelector('[data-testid="geraet-pegel"]')!;
      expect(pegel.getAttribute("aria-valuenow")).toBe("50");
    } finally {
      vi.useRealTimers();
    }
  });

  it("tells when the microphone cannot be opened", async () => {
    const api = attrappe();
    api.pegelStart = vi.fn(async () => {
      throw "Es wurde kein Mikrofon gefunden.";
    });
    await zeige(api);
    expect(ziel.querySelector('[data-testid="geraet-pegel-fehler"]')!.textContent).toContain("kein Mikrofon");
  });

  it("does not leave the microphone open when unmounted before anwenden resolves", async () => {
    let anwendenFertig!: () => void;
    const api = attrappe();
    api.anwenden = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          anwendenFertig = resolve;
        }),
    );

    await zeige(api);
    await act(async () => root.unmount());
    root = createRoot(ziel);

    await act(async () => {
      anwendenFertig();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(api.pegelStart).not.toHaveBeenCalled();
  });

  it("stops the microphone immediately if unmounted while pegelStart is in flight", async () => {
    let startFertig!: () => void;
    const api = attrappe();
    api.pegelStart = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          startFertig = resolve;
        }),
    );

    await zeige(api);
    await act(async () => root.unmount());
    root = createRoot(ziel);

    await act(async () => {
      startFertig();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(api.pegelStopp).toHaveBeenCalledTimes(1);
  });
});
