// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../einstellungen/befehle", () => ({
  lernpauseMerken: vi.fn(() => Promise.resolve()),
  pomodoroLesen: vi.fn(() => Promise.resolve({ arbeit_min: 25, pause_min: 5 })),
  pomodoroSetzen: vi.fn(() => Promise.resolve()),
}));

import { lernpauseMerken } from "../einstellungen/befehle";
import { fokusPauseMs, pauseDauerText, POMODORO_PRESETS, timerStore } from "./timerStore";

afterEach(() => {
  timerStore.zuruecksetzen();
  vi.useRealTimers();
});

it("fokusPauseMs: 1/5 der Arbeit, mindestens 2 min", () => {
  expect(fokusPauseMs(0)).toBe(120_000);
  expect(fokusPauseMs(5_000)).toBe(120_000);
  expect(fokusPauseMs(9 * 60_000 + 59_000)).toBe(120_000);
  expect(fokusPauseMs(10 * 60_000)).toBe(120_000);
  expect(fokusPauseMs(12 * 60_000 + 30_000)).toBe(150_000);
  expect(fokusPauseMs(15 * 60_000)).toBe(180_000);
  expect(fokusPauseMs(22 * 60_000 + 30_000)).toBe(270_000);
  expect(fokusPauseMs(25 * 60_000)).toBe(5 * 60_000);
  expect(fokusPauseMs(50 * 60_000)).toBe(10 * 60_000);
});

it("pauseDauerText formats whole minutes and minute:second durations", () => {
  expect(pauseDauerText(120_000)).toBe("2 min");
  expect(pauseDauerText(150_000)).toBe("2:30 min");
  expect(pauseDauerText(270_000)).toBe("4:30 min");
  expect(pauseDauerText(300_000)).toBe("5 min");
  expect(pauseDauerText(132_000)).toBe("2:12 min");
  expect(pauseDauerText(120_200)).toBe("2 min");
});

it("ein Fokus-Stopp nach 5 s startet eine Pause von 2 min", () => {
  vi.useFakeTimers();
  timerStore.setzeModus("fokus");
  timerStore.starte();
  vi.advanceTimersByTime(5_000);
  timerStore.startePause();
  expect(timerStore.zustand()).toMatchObject({ status: "pause", pauseZielMs: 120_000, gearbeitetMs: 5_000 });
});

it("setzeLaengen behält gespeichertes an: false bei", async () => {
  const { pomodoroLesen, pomodoroSetzen } = await import("../einstellungen/befehle");
  vi.mocked(pomodoroLesen).mockResolvedValueOnce({ an: false, arbeit_min: 25, pause_min: 5 });
  vi.mocked(pomodoroSetzen).mockClear();
  timerStore.setzeLaengen(30, 10);
  await vi.waitFor(() => {
    expect(pomodoroSetzen).toHaveBeenCalledWith({ an: false, arbeit_min: 30, pause_min: 10 });
  });
});

describe("wall clock", () => {
  const MIN = 60_000;
  let ab: () => void;

  beforeEach(() => {
    vi.useFakeTimers();
    ab = timerStore.abonniere(() => {});
    timerStore.setzeModus("pomodoro");
    timerStore.setzeLaengen(25, 5);
    vi.mocked(lernpauseMerken).mockClear();
  });
  afterEach(() => ab());

  /** The laptop sleeps: time passes, no tick runs. */
  const schlafe = (ms: number) => vi.setSystemTime(Date.now() + ms);

  it("stays exact after a time jump", () => {
    timerStore.starte();
    schlafe(10 * MIN);
    vi.advanceTimersByTime(1000);
    expect(timerStore.zustand()).toMatchObject({ status: "laeuft", vergangenMs: 10 * MIN + 1000 });
  });

  it("starts the break at the end of the work, not at the late tick", () => {
    timerStore.starte();
    schlafe(27 * MIN);
    vi.advanceTimersByTime(1000);
    expect(timerStore.zustand()).toMatchObject({ status: "pause", vergangenMs: 2 * MIN + 1000, gearbeitetMs: 25 * MIN });
    vi.advanceTimersByTime(3 * MIN);
    expect(timerStore.zustand()).toMatchObject({ status: "bereit", vergangenMs: 0 });
  });

  it("is ready again when work and break both passed in sleep, and logs the break once at its length", () => {
    timerStore.starte();
    schlafe(8 * 60 * MIN);
    vi.advanceTimersByTime(5000);
    expect(timerStore.zustand()).toMatchObject({ status: "bereit", vergangenMs: 0 });
    expect(vi.mocked(lernpauseMerken).mock.calls).toEqual([[5 * 60]]);
  });

  it("gives the whole break when the work length is shortened below the elapsed time", () => {
    timerStore.starte();
    vi.advanceTimersByTime(20 * MIN);
    timerStore.setzeLaengen(10, 5);
    vi.advanceTimersByTime(1000);
    expect(timerStore.zustand()).toMatchObject({ status: "pause", vergangenMs: 1000 });
  });

  it("does not count while paused and goes on to the millisecond", () => {
    timerStore.starte();
    vi.advanceTimersByTime(90_500);
    timerStore.pausiere();
    expect(vi.getTimerCount()).toBe(0);
    schlafe(60 * MIN);
    expect(timerStore.zustand()).toMatchObject({ status: "pausiert", vergangenMs: 90_500 });
    timerStore.starte();
    vi.advanceTimersByTime(1000);
    expect(timerStore.zustand().vergangenMs).toBe(91_500);
  });

  it("never runs two intervals and ignores a second click on break", () => {
    timerStore.starte();
    timerStore.starte();
    expect(vi.getTimerCount()).toBe(1);
    vi.advanceTimersByTime(3000);
    expect(timerStore.zustand().vergangenMs).toBe(3000);
    timerStore.startePause();
    timerStore.startePause();
    expect(vi.getTimerCount()).toBe(1);
    expect(timerStore.zustand()).toMatchObject({ status: "pause", gearbeitetMs: 3000 });
  });

  it("never goes below zero when the system clock is set back", () => {
    timerStore.starte();
    schlafe(-MIN);
    vi.advanceTimersByTime(1000);
    expect(timerStore.zustand().vergangenMs).toBe(0);
  });

  it("clears the interval with the last listener and catches up with the next one", () => {
    timerStore.starte();
    ab();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(MIN);
    ab = timerStore.abonniere(() => {});
    expect(vi.getTimerCount()).toBe(1);
    expect(timerStore.zustand().vergangenMs).toBe(MIN);
  });

  it("applies Pomodoro presets across idle, running, and paused states without losing elapsed time", () => {
    expect(POMODORO_PRESETS).toEqual([
      { arbeitMin: 15, pauseMin: 3 },
      { arbeitMin: 25, pauseMin: 5 },
      { arbeitMin: 50, pauseMin: 10 },
    ]);

    // Idle
    timerStore.setzeLaengen(15, 3);
    expect(timerStore.zustand()).toMatchObject({ status: "bereit", arbeitMin: 15, pauseMin: 3, vergangenMs: 0 });

    // Running: elapsed time and startZeit stay intact
    timerStore.starte();
    const start = timerStore.zustand().startZeit;
    vi.advanceTimersByTime(4 * MIN);
    timerStore.setzeLaengen(50, 10);
    expect(timerStore.zustand()).toMatchObject({
      status: "laeuft",
      arbeitMin: 50,
      pauseMin: 10,
      vergangenMs: 4 * MIN,
      startZeit: start,
    });

    // Paused: elapsed time stays intact and resumes with the new preset
    timerStore.pausiere();
    timerStore.setzeLaengen(25, 5);
    expect(timerStore.zustand()).toMatchObject({
      status: "pausiert",
      arbeitMin: 25,
      pauseMin: 5,
      vergangenMs: 4 * MIN,
      startZeit: start,
    });
    timerStore.starte();
    vi.advanceTimersByTime(MIN);
    expect(timerStore.zustand().vergangenMs).toBe(5 * MIN);
  });

  it("ignores configured Pomodoro break length in Fokus while running, paused, and after break", () => {
    timerStore.setzeModus("fokus");
    timerStore.setzeLaengen(25, 10);
    timerStore.starte();
    vi.advanceTimersByTime(12 * MIN + 30_000);
    timerStore.pausiere();
    vi.advanceTimersByTime(5 * MIN);
    timerStore.startePause();
    expect(timerStore.zustand()).toMatchObject({
      modus: "fokus",
      status: "pause",
      gearbeitetMs: 12 * MIN + 30_000,
      pauseZielMs: 150_000,
    });

    // Ending a Fokus break seamlessly restarts at 0:00, so an immediate stop gets the 2 min minimum.
    timerStore.beendePause();
    expect(timerStore.zustand()).toMatchObject({ modus: "fokus", status: "laeuft", vergangenMs: 0 });
    timerStore.startePause();
    expect(timerStore.zustand()).toMatchObject({ modus: "fokus", status: "pause", pauseZielMs: 120_000, gearbeitetMs: 0 });

    // Pomodoro uses its fixed break length instead.
    timerStore.setzeModus("pomodoro");
    timerStore.setzeLaengen(25, 10);
    timerStore.starte();
    vi.advanceTimersByTime(30_000);
    timerStore.startePause();
    expect(timerStore.zustand()).toMatchObject({ modus: "pomodoro", status: "pause", pauseZielMs: 10 * MIN });
  });
});
