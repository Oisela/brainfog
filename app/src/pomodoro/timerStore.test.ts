// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../einstellungen/befehle", () => ({
  lernpauseMerken: vi.fn(() => Promise.resolve()),
  pomodoroLesen: vi.fn(() => Promise.resolve({ arbeit_min: 25, pause_min: 5 })),
  pomodoroSetzen: vi.fn(() => Promise.resolve()),
}));

import { lernpauseMerken } from "../einstellungen/befehle";
import { fokusPauseMs, timerStore } from "./timerStore";

afterEach(() => {
  timerStore.zuruecksetzen();
  vi.useRealTimers();
});

it("fokusPauseMs: 1/5 der Arbeit, mindestens 2 min", () => {
  expect(fokusPauseMs(0)).toBe(120_000);
  expect(fokusPauseMs(25 * 60_000)).toBe(5 * 60_000);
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
});
