import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bauVorlesungAufnahme, uhr, type AufnahmeQuelle, type AufnahmeStand, type Marker, type MarkerWas, type PcTonStand } from "./aufnahme";

const stand = (s: Partial<AufnahmeStand> = {}): AufnahmeStand => ({
  id: "01M6", titel: "VO 03 · 07.12.", sekunden: 0, audio_ms: 0, pausiert: false, abgebrochen: false, ...s,
});

function api() {
  const a = {
    sek: 0,
    start: vi.fn(async (_fach: string, _quelle?: AufnahmeQuelle) => stand()),
    pcTonStand: vi.fn(async (): Promise<PcTonStand> => ({ verfuegbar: true, grund: null })),
    stand: vi.fn(async (): Promise<AufnahmeStand | null> => stand({ sekunden: a.sek })),
    pause: vi.fn(async (an: boolean) => stand({ sekunden: a.sek, pausiert: an })),
    stopp: vi.fn(async (): Promise<{ id: string } | null> => ({ id: "01M6" })),
    angefangene: vi.fn(async () => [{ id: "01M5", titel: "VO 02 · 30.11." }]),
    retten: vi.fn(async (_id: string): Promise<unknown> => ({})),
    marker: vi.fn(async (was: MarkerWas, text?: string): Promise<Marker> => ({ id: `M${a.sek}`, was, sekunde: a.sek, text: text ?? "" })),
    markerListe: vi.fn(async (): Promise<Marker[]> => [{ id: "M1", was: "merken", sekunde: 5, text: "" }]),
    vorschlag: vi.fn(async (_fach: string) => "VO 03 · 07.12."),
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
    expect(a.start).toHaveBeenCalledWith("F1", "mikro");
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

  it("VL5: a tap sets a marker at once, the list is by second; the window opens at the start and closes at the stop", async () => {
    const a = api();
    const v = bauVorlesungAufnahme(a);
    await v.start("F1");
    expect(v.zustand().fenster).toBe(true);
    a.sek = 90;
    await v.marker("idee", "Maxwell-Relation");
    a.sek = 30;
    await v.marker("merken");
    expect(a.marker).toHaveBeenLastCalledWith("merken", undefined);
    expect(v.zustand().marker.map((m) => [m.sekunde, m.was, m.text])).toEqual([[30, "merken", ""], [90, "idee", "Maxwell-Relation"]]);
    v.zeige(false);
    expect(v.zustand().fenster).toBe(false);
    expect(v.zustand().stand).not.toBeNull();
    await v.stopp();
    expect(v.zustand().marker).toEqual([]);
  });

  it("VL5: after a reload the markers set so far are back", async () => {
    const v = bauVorlesungAufnahme(api());
    await v.pruefe();
    expect(v.zustand().marker).toHaveLength(1);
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
    expect(v.zustand()).toEqual({ stand: null, angefangene: [], meldung: null, marker: [], fenster: false });
  });

  it("ignores an in-flight stand() poll that resolves after stopp()", async () => {
    const a = api();
    let loesePoll!: (s: AufnahmeStand | null) => void;
    a.stand.mockImplementationOnce(() => new Promise((r) => (loesePoll = r)));
    const v = bauVorlesungAufnahme(a, 1000, vi.fn());
    await v.start("F1");
    await vi.advanceTimersByTimeAsync(1000);
    await v.stopp();
    expect(v.zustand().stand).toBeNull();

    loesePoll(stand({ sekunden: 1 }));
    await Promise.resolve();
    expect(v.zustand().stand).toBeNull();
    const calls = a.stand.mock.calls.length;
    await vi.advanceTimersByTimeAsync(3000);
    expect(a.stand.mock.calls.length).toBe(calls);
  });

  it("VL7: starts with PC-Ton and falls back cleanly when availability check fails", async () => {
    const a = api();
    const v = bauVorlesungAufnahme(a, 1000, vi.fn());
    expect(await v.pcTonStand()).toEqual({ verfuegbar: true, grund: null });
    await v.start("F1", "pc");
    expect(a.start).toHaveBeenCalledWith("F1", "pc");
    expect(v.zustand().fenster).toBe(true);

    a.pcTonStand.mockRejectedValueOnce(new Error("no tauri"));
    const stand = await v.pcTonStand();
    expect(stand.verfuegbar).toBe(false);
    expect(stand.grund).toBeTruthy();
  });

  it("ignores stale angefangene() from an older pruefe() and stale marker() after stopp() (#2676)", async () => {
    const a = api();
    let loeseAltAngefangen!: (list: { id: string; titel: string }[]) => void;
    a.stand.mockResolvedValue(null);
    a.angefangene
      .mockImplementationOnce(() => new Promise((r) => (loeseAltAngefangen = r)))
      .mockResolvedValueOnce([{ id: "NEU", titel: "Neu" }]);

    const v = bauVorlesungAufnahme(a, 1000, vi.fn());
    const altPruefe = v.pruefe();
    await Promise.resolve();
    await v.pruefe();
    expect(v.zustand().angefangene).toEqual([{ id: "NEU", titel: "Neu" }]);

    loeseAltAngefangen([{ id: "ALT", titel: "Alt" }]);
    await altPruefe;
    expect(v.zustand().angefangene).toEqual([{ id: "NEU", titel: "Neu" }]);

    // Now test marker() resolving after stopp().
    let loeseMarker!: (m: Marker) => void;
    a.marker.mockImplementationOnce(() => new Promise((r) => (loeseMarker = r)));
    await v.start("F1");
    const markerLauf = v.marker("merken");
    await v.stopp();
    expect(v.zustand().marker).toEqual([]);

    loeseMarker({ id: "M_ALT", was: "merken", sekunde: 12, text: "" });
    await markerLauf;
    expect(v.zustand().marker).toEqual([]);
  });
});
