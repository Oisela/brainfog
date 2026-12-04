// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";
import { geladenText, SeiteBau } from "./SeiteBau";

vi.mock("@tauri-apps/api/core", () => ({ invoke: vi.fn(async () => null) }));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("SeiteBau", () => {
  it("reads the state again on Aktualisieren, the same way as on opening, and says when", async () => {
    vi.useFakeTimers();
    const ziel = document.createElement("div");
    const root = createRoot(ziel);
    await act(async () => root.render(<SeiteBau />));
    expect(invoke).toHaveBeenCalledTimes(1);
    expect(ziel.textContent).toContain("Geladen um");
    const knopf = ziel.querySelector<HTMLButtonElement>("button.verweis")!;
    // Right after reading the button says so for a moment, then offers itself again.
    expect(knopf.textContent).toBe("liest …");
    expect(knopf.disabled).toBe(true);
    await act(async () => vi.advanceTimersByTime(400));
    expect(knopf.textContent).toBe("Aktualisieren");
    await act(async () => knopf.click());
    expect(knopf.textContent).toBe("liest …");
    expect(vi.mocked(invoke).mock.calls).toEqual([["baustand_laden"], ["baustand_laden"]]);
    act(() => root.unmount());
    vi.useRealTimers();
  });

  it("names the time of the last load", () => {
    expect(geladenText(new Date(2026, 10, 12, 9, 5))).toBe("Geladen um 09:05");
  });
});
