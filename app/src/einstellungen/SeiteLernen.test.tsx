// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { kartenGrenzenSetzen, pomodoroSetzen } from "./befehle";
import { KartenGrenzenEinstellung, PausenEinstellung } from "./SeiteLernen";

vi.mock("./befehle", async (original) => ({
  ...(await original<typeof import("./befehle")>()),
  kartenGrenzenLesen: vi.fn(async () => ({ minuten: 20, neue: 15, mc_richtig: 2 })),
  kartenGrenzenSetzen: vi.fn(async () => undefined),
  pomodoroLesen: vi.fn(async () => ({ an: true, arbeit_min: 25, pause_min: 5 })),
  pomodoroSetzen: vi.fn(async () => undefined),
}));

async function tippe(feld: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(feld, text);
    feld.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await act(async () => {
    feld.focus();
    feld.blur();
  });
}

describe("Karten-Grenzen", () => {
  it("sets how many right answers lead out of multiple choice", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(<KartenGrenzenEinstellung />));
    const feld = wurzel.querySelector<HTMLInputElement>("#karten-mc-richtig")!;
    expect(feld.value).toBe("2");

    await tippe(feld, "3");
    expect(kartenGrenzenSetzen).toHaveBeenCalledWith({ minuten: 20, neue: 15, mc_richtig: 3 });

    vi.mocked(kartenGrenzenSetzen).mockClear();
    await tippe(feld, "0");
    expect(kartenGrenzenSetzen).not.toHaveBeenCalled();
    expect(wurzel.textContent).toContain("mindestens 1 richtige Antwort");
    await act(async () => root.unmount());
    wurzel.remove();
  });

  it("refuses an empty field and still allows a typed 0 for new cards", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(<KartenGrenzenEinstellung />));
    const feld = wurzel.querySelector<HTMLInputElement>("#karten-neue")!;
    vi.mocked(kartenGrenzenSetzen).mockClear();

    for (const leer of ["", "  "]) {
      await tippe(feld, leer);
      expect(kartenGrenzenSetzen).not.toHaveBeenCalled();
      expect(wurzel.textContent).toContain("Bitte ganze Zahlen eintragen");
    }

    await tippe(feld, "0");
    expect(kartenGrenzenSetzen).toHaveBeenCalledWith({ minuten: 20, neue: 0, mc_richtig: 2 });
    await act(async () => root.unmount());
    wurzel.remove();
  });

  it("serializes saves when tabbing quickly across fields while a save is still in flight (#2622)", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(<KartenGrenzenEinstellung />));

    const minFeld = wurzel.querySelector<HTMLInputElement>("#karten-minuten")!;
    const neueFeld = wurzel.querySelector<HTMLInputElement>("#karten-neue")!;
    let frei!: () => void;
    let laufend = 0;
    let maxLaufend = 0;
    const mockSetzen = vi.mocked(kartenGrenzenSetzen);
    mockSetzen.mockClear();
    mockSetzen.mockImplementationOnce(
      () =>
        new Promise<void>((r) => {
          laufend++;
          maxLaufend = Math.max(maxLaufend, laufend);
          frei = () => {
            laufend--;
            r();
          };
        }),
    );
    mockSetzen.mockImplementationOnce(async () => {
      laufend++;
      maxLaufend = Math.max(maxLaufend, laufend);
      laufend--;
    });

    // Edit minutes and blur: first save starts and stays pending.
    await tippe(minFeld, "30");
    expect(mockSetzen).toHaveBeenCalledTimes(1);
    expect(mockSetzen).toHaveBeenNthCalledWith(1, { minuten: 30, neue: 15, mc_richtig: 2 });

    // Edit new cards and blur while the first save is still in flight: second save must wait.
    await tippe(neueFeld, "10");
    expect(mockSetzen).toHaveBeenCalledTimes(1);

    await act(async () => frei());
    expect(maxLaufend).toBe(1);
    expect(mockSetzen).toHaveBeenCalledTimes(2);
    expect(mockSetzen).toHaveBeenNthCalledWith(2, { minuten: 30, neue: 10, mc_richtig: 2 });

    await act(async () => root.unmount());
    wurzel.remove();
  });
});

describe("Pausen-Einstellung", () => {
  it("switches breaks on and off and preserves the work phase", async () => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(<PausenEinstellung />));

    const schalter = wurzel.querySelector<HTMLButtonElement>('button[role="switch"]')!;
    expect(schalter).not.toBeNull();
    expect(schalter.getAttribute("aria-checked")).toBe("true");

    const arbeitFeld = wurzel.querySelector<HTMLInputElement>("#pomodoro-arbeit")!;
    const pauseFeld = wurzel.querySelector<HTMLInputElement>("#pomodoro-pause")!;
    expect(arbeitFeld.value).toBe("25");
    expect(pauseFeld.value).toBe("5");

    // Click switch to turn off: work time is preserved
    await act(async () => schalter.click());
    expect(pomodoroSetzen).toHaveBeenCalledWith({ an: false, arbeit_min: 25, pause_min: 5 });
    expect(schalter.getAttribute("aria-checked")).toBe("false");
    expect(arbeitFeld.value).toBe("25");

    // Edit work phase while off
    vi.mocked(pomodoroSetzen).mockClear();
    await tippe(arbeitFeld, "45");
    expect(pomodoroSetzen).toHaveBeenCalledWith({ an: false, arbeit_min: 45, pause_min: 5 });

    // Click switch to turn back on: keeps the edited work time
    vi.mocked(pomodoroSetzen).mockClear();
    await act(async () => schalter.click());
    expect(pomodoroSetzen).toHaveBeenCalledWith({ an: true, arbeit_min: 45, pause_min: 5 });

    // Rejects 0 or out of range
    vi.mocked(pomodoroSetzen).mockClear();
    await tippe(arbeitFeld, "0");
    expect(pomodoroSetzen).not.toHaveBeenCalled();
    expect(wurzel.textContent).toContain("Arbeit 1 bis 240");

    await act(async () => root.unmount());
    wurzel.remove();
  });
});
