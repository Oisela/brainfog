// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useNachVerlauf, VERLAUF_PAUSE_MS } from "./nachVerlauf";

const wache = vi.hoisted(() => ({ bei: null as null | (() => void), stop: vi.fn() }));
vi.mock("../brett/api", () => ({
  tauriBrettApi: {
    beiVerlauf: vi.fn(async (bei: () => void) => {
      wache.bei = bei;
      return wache.stop;
    }),
  },
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ neu }: { neu: () => void }) {
  useNachVerlauf(neu);
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  wache.bei = null;
  wache.stop.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("useNachVerlauf (PF1)", () => {
  it("liest nach mehreren Zeilen einer Übung einmal neu und hört beim Schließen auf", async () => {
    const neu = vi.fn();
    const root = createRoot(document.createElement("div"));
    await act(async () => root.render(<Probe neu={neu} />));
    await act(async () => {
      wache.bei!();
      wache.bei!();
      wache.bei!();
      vi.advanceTimersByTime(VERLAUF_PAUSE_MS - 1);
    });
    expect(neu).not.toHaveBeenCalled();
    await act(async () => void vi.advanceTimersByTime(1));
    expect(neu).toHaveBeenCalledTimes(1);
    await act(async () => root.unmount());
    expect(wache.stop).toHaveBeenCalledTimes(1);
    wache.bei!();
    vi.advanceTimersByTime(VERLAUF_PAUSE_MS * 2);
    expect(neu).toHaveBeenCalledTimes(1);
  });
});
