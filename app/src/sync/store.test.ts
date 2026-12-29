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

  it("runs periodic auto-sync via takt_s, stops on aus/pause/conflict, and triggers on online", async () => {
    vi.useFakeTimers();
    try {
      const leerBericht = {
        hochgeladen: [],
        heruntergeladen: [],
        zusammengefuehrt: [],
        lokal_geloescht: [],
        remote_geloescht: [],
        uebersprungen: [],
        konflikte: [],
        papierkorb_snapshots: [],
      };
      const s3Konfig = (takt_s: number) => ({
        konfig: {
          ziel: "s3" as const,
          endpoint: "https://acct.r2.cloudflarestorage.com",
          bucket: "vault",
          region: "auto",
          prefix: "",
          zugang: "AKIA",
          webdav_bearer: false,
          selektiv: {
            logs: true,
            notizen_latex: true,
            pdfs: true,
            podcasts_audio: true,
            bilder: true,
          },
          e2e_aktiv: true,
          takt_s,
        },
        hat_geheimnis: true,
        hat_e2e_schluessel: true,
      });

      mocks.syncV2KonfigLesen.mockResolvedValueOnce(s3Konfig(10));
      mocks.syncV2Abgleichen.mockResolvedValue(leerBericht);

      const stopp = syncV2Store.autoSyncStarten();
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.syncV2Abgleichen).not.toHaveBeenCalled();

      // Periodic tick after takt_s = 10s (automatic run passes true).
      await vi.advanceTimersByTimeAsync(10_000);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(1);
      expect(mocks.syncV2Abgleichen).toHaveBeenLastCalledWith(true);

      // Next periodic tick after another 10s.
      await vi.advanceTimersByTimeAsync(10_000);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(2);

      // Pause stops scheduled ticks and online triggers.
      syncV2Store.setzePausiert(true);
      await vi.advanceTimersByTimeAsync(30_000);
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(2);

      // Unpause resumes periodic ticks and online triggers.
      syncV2Store.setzePausiert(false);
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(3);
      expect(mocks.syncV2Abgleichen).toHaveBeenLastCalledWith(true);

      // Conflict stops periodic ticks and online triggers until resolved.
      mocks.syncV2Abgleichen.mockResolvedValueOnce({
        ...leerBericht,
        konflikte: [
          {
            pfad: "notizen/k.md",
            lokal: "a",
            remote: "b",
            markiert: "",
            bloecke: [],
            ist_binaer: false,
          },
        ],
      });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(4);
      expect(syncV2Store.zustand().stand).toBe("konflikt");

      await vi.advanceTimersByTimeAsync(30_000);
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(4);

      // Resolving the last conflict resumes periodic scheduling.
      syncV2Store.konfliktAlsGeloestEntfernen("notizen/k.md");
      await vi.advanceTimersByTimeAsync(10_000);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(5);

      // Updating takt_s reschedules to the new interval.
      syncV2Store.setzeKonfigAntwort(s3Konfig(25));
      await vi.advanceTimersByTimeAsync(15_000);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(5);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(6);

      // Switching target to "aus" stops periodic ticks and online triggers.
      syncV2Store.setzeKonfigAntwort({
        ...s3Konfig(10),
        konfig: { ...s3Konfig(10).konfig, ziel: "aus" },
      });
      await vi.advanceTimersByTimeAsync(30_000);
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(6);

      stopp();
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops auto-sync on KEY_UNREADABLE / fehler, keeps retrying only on offline, and deduplicates concurrent konfigLaden", async () => {
    vi.useFakeTimers();
    try {
      const leerBericht = {
        hochgeladen: [],
        heruntergeladen: [],
        zusammengefuehrt: [],
        lokal_geloescht: [],
        remote_geloescht: [],
        uebersprungen: [],
        konflikte: [],
        papierkorb_snapshots: [],
      };
      const s3Konfig = {
        konfig: {
          ziel: "s3" as const,
          endpoint: "https://acct.r2.cloudflarestorage.com",
          bucket: "vault",
          region: "auto",
          prefix: "",
          zugang: "AKIA",
          webdav_bearer: false,
          selektiv: {
            logs: true,
            notizen_latex: true,
            pdfs: true,
            podcasts_audio: true,
            bilder: true,
          },
          e2e_aktiv: true,
          takt_s: 10,
        },
        hat_geheimnis: false,
        hat_e2e_schluessel: false,
      };

      let resolveKonfig!: (v: unknown) => void;
      mocks.syncV2KonfigLesen.mockImplementationOnce(
        () => new Promise((res) => { resolveKonfig = res; }),
      );

      // Starting auto-sync and calling konfigLaden concurrently triggers only one IPC call.
      const stopp = syncV2Store.autoSyncStarten();
      const zweite = syncV2Store.konfigLaden();
      expect(mocks.syncV2KonfigLesen).toHaveBeenCalledTimes(1);
      resolveKonfig(s3Konfig);
      await zweite;

      // Offline error keeps scheduling periodic ticks and reacts to online events.
      mocks.syncV2Abgleichen.mockRejectedValueOnce(new Error("network timeout: offline"));
      await vi.advanceTimersByTimeAsync(10_000);
      expect(syncV2Store.zustand().stand).toBe("offline");
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(1);
      expect(mocks.syncV2Abgleichen).toHaveBeenLastCalledWith(true);

      // Next automatic run hits KEY_UNREADABLE -> stand = "fehler", scheduler pauses completely.
      mocks.syncV2Abgleichen.mockRejectedValueOnce("Der API-Schlüssel ist gerade nicht lesbar.");
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
      expect(syncV2Store.zustand().stand).toBe("fehler");
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(2);
      expect(mocks.syncV2Abgleichen).toHaveBeenLastCalledWith(true);

      // No further automatic retries on timer or online while in "fehler".
      await vi.advanceTimersByTimeAsync(60_000);
      window.dispatchEvent(new Event("online"));
      await vi.advanceTimersByTimeAsync(0);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(2);

      // Manual click uses automatisch = false (allowed to prompt keychain) and resumes scheduler on success.
      mocks.syncV2Abgleichen.mockResolvedValue(leerBericht);
      await syncV2Store.jetztAbgleichen();
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(3);
      expect(mocks.syncV2Abgleichen).toHaveBeenLastCalledWith(false);
      expect(syncV2Store.zustand().stand).toBe("synchron");

      await vi.advanceTimersByTimeAsync(10_000);
      expect(mocks.syncV2Abgleichen).toHaveBeenCalledTimes(4);
      expect(mocks.syncV2Abgleichen).toHaveBeenLastCalledWith(true);

      stopp();
    } finally {
      vi.useRealTimers();
    }
  });
});
