// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bauVorlesungText, dollar, gemerkterTextWeg, merkeTextWeg, prozent, type TextStand } from "./text";

const stand = (s: Partial<TextStand> = {}): TextStand => ({
  id: "A", titel: "VO 03 · 07.12.", weg: "lokal", bis: 0, dauer: 5400, fertig: false, abgebrochen: false, fehler: null, ...s,
});

function api() {
  const a = {
    bis: 0,
    start: vi.fn(async (_id: string, weg: "lokal" | "scribe") => stand({ weg })),
    stand: vi.fn(async (): Promise<TextStand | null> => stand({ bis: a.bis, fertig: a.bis >= 5400 })),
    abbrechen: vi.fn(async (): Promise<TextStand | null> => stand({ bis: a.bis, fertig: true, abgebrochen: true })),
    quittieren: vi.fn(async () => {}),
    offen: vi.fn(async () => [{ id: "B", titel: "VO 02 · 30.11.", bis: 600, dauer: 5400 }]),
    preis: vi.fn(async (_id: string) => ({ usd: 0.375, fachwoerter: 12, ausgegeben_usd: 1, grenze_usd: 5 })),
  };
  return a;
}

describe("vorlesungText", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("says the progress and the price in his words", () => {
    expect(prozent(2700, 5400)).toBe(50);
    expect(prozent(0, 0)).toBe(100);
    expect(dollar(0.375)).toBe("0,38 $");
  });

  it("remembers the way chosen in the settings, the device by default", () => {
    localStorage.clear();
    expect(gemerkterTextWeg()).toBe("lokal");
    merkeTextWeg("scribe");
    expect(gemerkterTextWeg()).toBe("scribe");
    localStorage.clear();
  });

  it("follows a run until it is done", async () => {
    const a = api();
    const t = bauVorlesungText(a);
    await t.start("A", "lokal");
    expect(a.start).toHaveBeenCalledWith("A", "lokal");
    a.bis = 2700;
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.zustand().stand?.bis).toBe(2700);
    a.bis = 5400;
    await vi.advanceTimersByTimeAsync(2000);
    expect(t.zustand().stand?.fertig).toBe(true);
    const vorher = a.stand.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(a.stand.mock.calls.length).toBe(vorher);
    await t.schliessen();
    expect(a.quittieren).toHaveBeenCalled();
    expect(t.zustand().stand).toBeNull();
  });

  it("stops, and what stopped half way can go on", async () => {
    const a = api();
    const t = bauVorlesungText(a);
    await t.pruefe();
    expect(t.zustand().offen).toHaveLength(1);
    await t.start("B", "lokal");
    expect(t.zustand().offen).toEqual([]);
    await t.abbrechen();
    expect(t.zustand().stand?.abgebrochen).toBe(true);
  });

  it("asks Scribe's price before anything is sent", async () => {
    const a = api();
    const t = bauVorlesungText(a);
    await t.fragScribe("A");
    expect(a.start).not.toHaveBeenCalled();
    expect(t.zustand().frage?.preis.usd).toBe(0.375);
    t.verwirf();
    expect(t.zustand().frage).toBeNull();
    await t.fragScribe("A");
    await t.start("A", "scribe");
    expect(a.start).toHaveBeenCalledWith("A", "scribe");
    expect(t.zustand().frage).toBeNull();
  });

  it("shows why a start was refused", async () => {
    const a = api();
    a.start.mockRejectedValue("Das Sprachmodell fehlt.");
    const t = bauVorlesungText(a);
    await t.start("A", "lokal");
    expect(t.zustand().meldung).toBe("Das Sprachmodell fehlt.");
  });

  it("ignores an in-flight stand() poll that resolves after schliessen()", async () => {
    const a = api();
    let loesePoll!: (s: TextStand | null) => void;
    a.stand.mockImplementationOnce(() => new Promise((r) => (loesePoll = r)));
    const t = bauVorlesungText(a, 2000);
    await t.start("A", "lokal");
    await vi.advanceTimersByTimeAsync(2000);
    await t.schliessen();
    expect(t.zustand().stand).toBeNull();

    loesePoll(stand({ bis: 1200, fertig: false }));
    await Promise.resolve();
    expect(t.zustand().stand).toBeNull();
    const calls = a.stand.mock.calls.length;
    await vi.advanceTimersByTimeAsync(6000);
    expect(a.stand.mock.calls.length).toBe(calls);
  });
});
