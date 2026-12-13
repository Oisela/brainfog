// @vitest-environment happy-dom
import { afterEach, expect, it, vi } from "vitest";

vi.mock("../einstellungen/befehle", () => ({
  lernpauseMerken: vi.fn(() => Promise.resolve()),
  pomodoroLesen: vi.fn(() => Promise.resolve({ arbeit_min: 25, pause_min: 5 })),
  pomodoroSetzen: vi.fn(() => Promise.resolve()),
}));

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
