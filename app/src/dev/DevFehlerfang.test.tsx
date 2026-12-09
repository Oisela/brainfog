// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DevFehlerfang } from "./DevFehlerfang";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root | null = null;

function Absturz(): never {
  throw new Error("kaputt");
}

afterEach(() => {
  act(() => root?.unmount());
  root = null;
  vi.restoreAllMocks();
});

describe("DevFehlerfang", () => {
  it("reicht Kinder ohne Fehler unverändert durch", () => {
    const el = document.createElement("div");
    root = createRoot(el);
    act(() =>
      root!.render(
        <DevFehlerfang>
          <p>Alles gut</p>
        </DevFehlerfang>,
      ),
    );
    expect(el.querySelector('[role="alert"]')).toBeNull();
    expect(el.textContent).toBe("Alles gut");
  });

  it("fängt einen Render-Fehler ab, zeigt die Meldung und lädt per Knopf neu", () => {
    const fehlerLog = vi.spyOn(console, "error").mockImplementation(() => {});
    const reload = vi.spyOn(location, "reload").mockImplementation(() => {});
    const el = document.createElement("div");
    root = createRoot(el);
    act(() =>
      root!.render(
        <DevFehlerfang>
          <Absturz />
        </DevFehlerfang>,
      ),
    );

    const meldung = el.querySelector('[role="alert"]');
    expect(meldung).not.toBeNull();
    expect(meldung?.textContent).toContain("Oberflächen-Fehler (Test-Vault)");
    expect(meldung?.querySelector("pre")?.textContent).toContain("Error: kaputt");
    expect(fehlerLog).toHaveBeenCalled();

    const knopf = meldung?.querySelector<HTMLButtonElement>("button");
    expect(knopf?.textContent).toContain("Neu laden");
    act(() => knopf?.click());
    expect(reload).toHaveBeenCalledTimes(1);
  });
});
