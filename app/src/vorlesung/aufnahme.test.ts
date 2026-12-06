import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bauVorlesungAufnahme, uhr, type AufnahmeStand } from "./aufnahme";

const stand = (s: Partial<AufnahmeStand> = {}): AufnahmeStand => ({
  id: "01M6", titel: "VO 03 · 07.12.", sekunden: 0, pausiert: false, abgebrochen: false, ...s,
});

function api() {
  const a = {
    sek: 0,
    start: vi.fn(async (_fach: string) => stand()),
    stand: vi.fn(async (): Promise<AufnahmeStand | null> => stand({ sekunden: a.sek })),
    pause: vi.fn(async (an: boolean) => stand({ sekunden: a.sek, pausiert: an })),
    stopp: vi.fn(async (): Promise<{ id: string } | null> => ({ id: "01M6" })),
    angefangene: vi.fn(async () => [{ id: "01M5", titel: "VO 02 · 30.11." }]),
    retten: vi.fn(async (_id: string): Promise<unknown> => ({})),
  };
  return a;
}

describe("vorlesungAufnahme", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("shows the clock past the hour", () => {
    expect(uhr(0)).toBe("00:00");
    expect(uhr(754)).toBe("12:34");
    expect(uhr(3723)).toBe("1:02:03");
  });

  it("follows the running recording every second, pauses and stops", async () => {
    const a = api();
    const nach = vi.fn();
    const v = bauVorlesungAufnahme(a, 1000, nach);
    await v.start("F1");
    expect(a.start).toHaveBeenCalledWith("F1");
    a.sek = 2;
    await vi.advanceTimersByTimeAsync(1000);
    expect(v.zustand().stand?.sekunden).toBe(2);
    await v.pause(true);
    expect(v.zustand().stand?.pausiert).toBe(true);
    await v.pause(false);
    await v.stopp();
    expect(a.stopp).toHaveBeenCalled();
    expect(v.zustand().stand).toBeNull();
    // VL4: the text is started for the lecture right after the stop.
    expect(nach).toHaveBeenCalledWith("01M6");
    const vorher = a.stand.mock.calls.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(a.stand.mock.calls.length).toBe(vorher);
  });

  it("picks up a recording after a reload and offers what a crash left", async () => {
    const a = api();
    a.sek = 600;
    const v = bauVorlesungAufnahme(a);
    await v.pruefe();
    expect(v.zustand().stand?.sekunden).toBe(600);
    expect(v.zustand().angefangene).toHaveLength(1);
    await v.retten("01M5");
    expect(a.retten).toHaveBeenCalledWith("01M5");
    expect(v.zustand().angefangene).toEqual([]);
  });

  it("a recording that broke off is stopped to learn why", async () => {
    const a = api();
    a.stand.mockResolvedValue(stand({ abgebrochen: true }));
    a.stopp.mockRejectedValue("Kein Platz mehr auf der Platte.");
    const v = bauVorlesungAufnahme(a, 1000, vi.fn());
    await v.pruefe();
    await vi.waitFor(() => expect(v.zustand().meldung).toBe("Kein Platz mehr auf der Platte."));
    expect(v.zustand().stand).toBeNull();
  });

  it("stays quiet without a shell", async () => {
    const a = api();
    a.stand.mockRejectedValue(new Error("no tauri"));
    const v = bauVorlesungAufnahme(a);
    await v.pruefe();
    expect(v.zustand()).toEqual({ stand: null, angefangene: [], meldung: null });
  });
});
