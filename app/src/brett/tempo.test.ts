// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "vitest";

const befehl = vi.hoisted(() => vi.fn(async (_b: string, _a?: unknown) => undefined));
vi.mock("@tauri-apps/api/core", () => ({ invoke: befehl }));

describe("Tempo und Stimme (TP1)", () => {
  beforeEach(() => {
    vi.resetModules();
    befehl.mockClear();
    delete (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__;
    localStorage.clear();
  });

  it("tells the shell only inside the app, at start and with every move of the slider", async () => {
    let { tempo } = await import("./tempo");
    tempo.setze(1.5);
    expect(befehl).not.toHaveBeenCalled();
    vi.resetModules();
    (window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {};
    ({ tempo } = await import("./tempo"));
    // Kept from before: the voice starts with the slider's value, not with 1.
    expect(befehl).toHaveBeenLastCalledWith("tempo_setze", { wert: 1.5 });
    tempo.setze(0.5);
    expect(befehl).toHaveBeenLastCalledWith("tempo_setze", { wert: 0.5 });
  });

  it("makes the pause after a sentence shorter when faster, longer when slower", async () => {
    const { pauseNachStimme } = await import("./tempo");
    expect(pauseNachStimme(1)).toBe(450);
    expect(pauseNachStimme(2)).toBe(225);
    expect(pauseNachStimme(0.5)).toBe(900);
  });
});
