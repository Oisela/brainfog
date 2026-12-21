// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  syncV2Abgleichen: vi.fn(),
  syncV2KonfigLesen: vi.fn(),
}));

vi.mock("./befehle", async (orig) => {
  const real = await orig<typeof import("./befehle")>();
  return {
    ...real,
    syncV2Abgleichen: mocks.syncV2Abgleichen,
    syncV2KonfigLesen: mocks.syncV2KonfigLesen,
  };
});

import { lokalZeitIso, syncV2Store } from "./store";

describe("sync/store", () => {
  beforeEach(() => {
    localStorage.clear();
    mocks.syncV2Abgleichen.mockReset();
    mocks.syncV2KonfigLesen.mockReset();
    syncV2Store.resetFuerTest();
  });

  afterEach(() => {
    localStorage.clear();
    syncV2Store.resetFuerTest();
  });

  it("formats local time without UTC shift in lokalZeitIso", () => {
    const d = new Date(2026, 4, 7, 9, 5);
    expect(lokalZeitIso(d)).toBe("2026-05-07T09:05");
  });

  it("skips sync when paused or already running, and transitions through laeuft -> synchron / konflikt", async () => {
    syncV2Store.setzePausiert(true);
    expect(localStorage.getItem("lern.syncV2.pausiert")).toBe("1");
    await syncV2Store.jetztAbgleichen();
    expect(mocks.syncV2Abgleichen).not.toHaveBeenCalled();

    syncV2Store.togglePause();
    expect(syncV2Store.zustand().pausiert).toBe(false);

    let fertig!: (v: unknown) => void;
    mocks.syncV2Abgleichen.mockImplementationOnce(() => new Promise((res) => { fertig = res; }));

    const p1 = syncV2Store.jetztAbgleichen();
    expect(syncV2Store.zustand().stand).toBe("laeuft");
    expect(syncV2Store.zustand().fortschritt).toBe(20);

    // Second concurrent call while running is ignored.
    await syncV2Store.jetztAbgleichen();
    expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(1);

    fertig({
      hochgeladen: ["notizen/a.md"],
      heruntergeladen: [],
      zusammengefuehrt: [],
      lokal_geloescht: [],
      remote_geloescht: [],
      konflikte: [
        { pfad: "notizen/k1.md", lokal_zeit: "", fern_zeit: "" },
        { pfad: "notizen/k2.md", lokal_zeit: "", fern_zeit: "" },
      ],
    });
    await p1;

    expect(syncV2Store.zustand().stand).toBe("konflikt");
    expect(syncV2Store.zustand().konflikte).toHaveLength(2);
    expect(syncV2Store.zustand().zuletzt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/);

    // Removing first conflict keeps 'konflikt'; removing last returns to 'synchron'.
    syncV2Store.konfliktAlsGeloestEntfernen("notizen/k1.md");
    expect(syncV2Store.zustand().stand).toBe("konflikt");
    syncV2Store.konfliktAlsGeloestEntfernen("notizen/k2.md");
    expect(syncV2Store.zustand().stand).toBe("synchron");
  });

  it("distinguishes offline vs general sync errors and resets runtime state cleanly", async () => {
    mocks.syncV2Abgleichen.mockRejectedValueOnce(new Error("network timeout: offline"));
    await syncV2Store.jetztAbgleichen();
    expect(syncV2Store.zustand().stand).toBe("offline");
    expect(syncV2Store.zustand().fehler).toContain("offline");

    mocks.syncV2Abgleichen.mockRejectedValueOnce(new Error("Ungültiger Token"));
    await syncV2Store.jetztAbgleichen();
    expect(syncV2Store.zustand().stand).toBe("fehler");
    expect(syncV2Store.zustand().fehler).toContain("Ungültiger Token");

    syncV2Store.setzePausiert(true);
    syncV2Store.laufzeitZuruecksetzen();
    expect(syncV2Store.zustand()).toMatchObject({
      stand: "synchron",
      pausiert: false,
      fortschritt: null,
      letzteDateien: [],
      zuletzt: null,
      fehler: null,
      konflikte: [],
    });
    expect(localStorage.getItem("lern.syncV2.pausiert")).toBe("0");
  });

  it("konfigLaden updates state on success and returns null on failure", async () => {
    const konfig = { konfiguriert: true, geraet: "Laptop" };
    mocks.syncV2KonfigLesen.mockResolvedValueOnce(konfig);
    expect(await syncV2Store.konfigLaden()).toEqual(konfig);
    expect(syncV2Store.zustand().konfigAntwort).toEqual(konfig);

    mocks.syncV2KonfigLesen.mockRejectedValueOnce(new Error("kaputt"));
    expect(await syncV2Store.konfigLaden()).toBeNull();
  });
});
