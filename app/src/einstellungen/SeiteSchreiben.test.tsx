// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { invoke } from "@tauri-apps/api/core";

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string) =>
    befehl === "schreiben_eigene_woerter"
      ? ["Stoppuhr", "Zeitmessung"]
      : befehl === "latex_compiler_status"
        ? { aktiv: { art: "tectonic", pfad: "/usr/bin/tectonic", version: "0.15.0" }, hinweis: null }
        : null,
  ),
}));
import { hinweisStufe, jaTaste, neinTaste, schweizerSs, sprungTaste, woerterKi } from "../schreiben/reparatur";
import { startStufe } from "../schreiben/stufe";
import { GespeichertRahmen } from "./gespeichert";
import { SeiteSchreiben, tasteAus } from "./SeiteSchreiben";

let root: Root;
let wurzel: HTMLElement;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

beforeEach(async () => {
  localStorage.clear();
  wurzel = document.createElement("div");
  document.body.appendChild(wurzel);
  root = createRoot(wurzel);
  await act(async () =>
    root.render(
      <GespeichertRahmen>
        <SeiteSchreiben />
      </GespeichertRahmen>,
    ),
  );
});

afterEach(async () => {
  await act(async () => root.unmount());
  wurzel.remove();
});

const knopf = (text: string, gruppe?: string) =>
  [...wurzel.querySelectorAll<HTMLButtonElement>(gruppe ? `[aria-label="${gruppe}"] button` : "button")].find(
    (b) => b.textContent === text,
  )!;
const per = (id: string) => wurzel.querySelector<HTMLElement>(`[data-testid="${id}"]`);
const taste = (code: string, key: string, mehr: KeyboardEventInit = {}) =>
  act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { code, key, bubbles: true, ...mehr }));
  });

describe("Einstellungen › Schreiben", () => {
  it("LaTeX & Compiler: shows what was found and stores compiler and auto build (L3)", async () => {
    expect(per("latex-gefunden")!.textContent).toBe("tectonic 0.15.0 · /usr/bin/tectonic");
    expect(knopf("Automatisch", "Compiler").getAttribute("aria-pressed")).toBe("true");
    await act(async () => knopf("System-TeX (latexmk)", "Compiler").click());
    expect(localStorage.getItem("lern.latex.compiler")).toBe("latexmk");
    const auto = [...wurzel.querySelectorAll<HTMLButtonElement>("[role=switch]")].at(-1)!;
    expect(auto.getAttribute("aria-checked")).toBe("true");
    await act(async () => auto.click());
    expect(localStorage.getItem("lern.latex.auto")).toBe("aus");
  });

  it("shows the defaults: §, grob, Wörter, Sanft, ß", () => {
    expect(per("sprungtaste")!.textContent).toBe("§");
    expect(knopf("grob", "Hinweis beim Sprung").getAttribute("aria-pressed")).toBe("true");
    expect(knopf("Wörter", "Coach beim Öffnen").getAttribute("aria-pressed")).toBe("true");
    expect(knopf("Sanft", "Gründlichkeit").getAttribute("aria-pressed")).toBe("true");
    expect(knopf("ß", "ß oder ss").getAttribute("aria-pressed")).toBe("true");
  });

  it("stores coach thoroughness (Gründlichkeit) and syncs with open coach menus (#3020)", async () => {
    await act(async () => knopf("Gründlich", "Gründlichkeit").click());
    expect(localStorage.getItem("lern.schreiben.qualitaet")).toBe("gruendlich");
    expect(knopf("Gründlich", "Gründlichkeit").getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.textContent).toContain("Gespeichert");
  });

  it("stores each choice at once, for the coach to read", async () => {
    await act(async () => knopf("Frage", "Hinweis beim Sprung").click());
    await act(async () => knopf("Aus", "Coach beim Öffnen").click());
    await act(async () => knopf("ss", "ß oder ss").click());
    expect(hinweisStufe()).toBe("frage");
    expect(startStufe()).toBe("aus");
    expect(schweizerSs()).toBe(true);
    expect(knopf("Frage", "Hinweis beim Sprung").getAttribute("aria-pressed")).toBe("true");
    expect(wurzel.textContent).toContain("Gespeichert");
  });

  it("takes the next key as jump key and keeps it from the rest of the app", async () => {
    let durch = 0;
    const zaehle = () => durch++;
    window.addEventListener("keydown", zaehle);
    await act(async () => knopf("Ändern").click());
    expect(per("sprungtaste-wartet")).not.toBeNull();
    await taste("F2", "F2");
    window.removeEventListener("keydown", zaehle);
    expect(durch).toBe(0);
    expect(sprungTaste()).toEqual({ code: "F2", label: "F2" });
    expect(per("sprungtaste")!.textContent).toBe("F2");
  });

  it("refuses a key that types or moves, and Esc keeps the old one", async () => {
    await act(async () => knopf("Ändern").click());
    await taste("KeyA", "a");
    expect(wurzel.querySelector('[role="alert"]')!.textContent).toContain("Nimm eine andere");
    expect(per("sprungtaste-wartet")).not.toBeNull();
    for (const [code, key] of [["BracketLeft", "ü"], ["Semicolon", "ö"], ["Quote", "ä"], ["Minus", "ß"], ["Period", "."], ["Comma", ","]]) {
      await taste(code, key);
      expect(sprungTaste().code).toBe("Backquote");
    }
    await taste("Escape", "Escape");
    expect(per("sprungtaste")!.textContent).toBe("§");
    expect(sprungTaste().code).toBe("Backquote");
  });

  it("names a key by what it types, else by its code, and never stores 'Dead' (#3024)", () => {
    expect(tasteAus({ code: "Backquote", key: "§" })).toEqual({ code: "Backquote", label: "§" });
    expect(tasteAus({ code: "Backquote", key: "Dead" })).toEqual({ code: "Backquote", label: "^" });
    expect(tasteAus({ code: "Equal", key: "Dead" })).toEqual({ code: "Equal", label: "Equal" });
    expect(tasteAus({ code: "F4", key: "F4" })).toEqual({ code: "F4", label: "F4" });
    expect(tasteAus({ code: "Insert", key: "Insert" })).toEqual({ code: "Insert", label: "Insert" });
  });

  it("ignores standalone modifiers, blocks duplicate assignments, and offers Standard reset (#3024)", async () => {
    await act(async () => knopf("Ändern").click());
    await taste("ShiftLeft", "Shift");
    await taste("ControlLeft", "Control");
    expect(wurzel.querySelector('[role="alert"]')).toBeNull();
    expect(per("sprungtaste-wartet")).not.toBeNull();
    await taste("F2", "F2");
    expect(sprungTaste()).toEqual({ code: "F2", label: "F2" });

    // Assigning the same key (F2) to Ja-Taste is rejected with a conflict alert.
    await act(async () => [...wurzel.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "Ändern")[1]!.click());
    await taste("F2", "F2");
    expect(wurzel.querySelector('[role="alert"]')!.textContent).toContain("bereits");
    expect(jaTaste().code).toBe("Space");
    await taste("Escape", "Escape");

    // Customizing Ja-Taste shows a Standard reset button that restores Leertaste.
    await act(async () => [...wurzel.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "Ändern")[1]!.click());
    await taste("F6", "F6");
    expect(jaTaste()).toEqual({ code: "F6", label: "F6" });
    const resetKnoepfe = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "Standard");
    expect(resetKnoepfe).toHaveLength(2);
    await act(async () => resetKnoepfe[1]!.click());
    expect(jaTaste()).toEqual({ code: "Space", label: "Leertaste" });
    expect(per("jataste")!.textContent).toBe("Leertaste");

    // Standard reset must also refuse colliding with another key (Sprungtaste F2, Ja-Taste -> §, reset Sprungtaste).
    await act(async () => [...wurzel.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "Ändern")[1]!.click());
    await taste("Backquote", "§");
    expect(jaTaste()).toEqual({ code: "Backquote", label: "§" });
    const sprungReset = [...wurzel.querySelectorAll<HTMLButtonElement>("button")].find((b) => b.textContent === "Standard")!;
    await act(async () => sprungReset.click());
    expect(wurzel.querySelector('[role="alert"]')!.textContent).toContain("bereits");
    expect(sprungTaste()).toEqual({ code: "F2", label: "F2" });
    expect(jaTaste()).toEqual({ code: "Backquote", label: "§" });
  });

  it("has the AI words switched on, Space and Esc as Ja and Nein", () => {
    expect(woerterKi()).toBe(true);
    expect(jaTaste().code).toBe("Space");
    expect(neinTaste().code).toBe("Escape");
    expect(per("jataste")!.textContent).toBe("Leertaste");
    expect(per("neintaste")!.textContent).toBe("Esc");
  });

  it("switches the unknown words to the AI off and stores it", async () => {
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[role="switch"]')!.click());
    expect(woerterKi()).toBe(false);
  });

  it("sets the Ja key apart from the jump key", async () => {
    await act(async () => [...wurzel.querySelectorAll<HTMLButtonElement>("button")].filter((b) => b.textContent === "Ändern")[1]!.click());
    await taste("F6", "F6");
    expect(jaTaste()).toEqual({ code: "F6", label: "F6" });
    expect(sprungTaste().code).toBe("Backquote");
  });

  it("lists the own words and takes one out", async () => {
    expect(per("eigene-woerter")!.textContent).toContain("Stoppuhr");
    await act(async () => wurzel.querySelector<HTMLButtonElement>('[aria-label="Stoppuhr entfernen"]')!.click());
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("schreiben_eigenes_wort", { wort: "Stoppuhr", an: false });
    expect(per("eigene-woerter")!.textContent).not.toContain("Stoppuhr");
  });

  it("restores own word and shows role=alert when removal fails (#2688)", async () => {
    vi.mocked(invoke).mockRejectedValueOnce("Schreibfehler");
    await act(async () => {
      wurzel.querySelector<HTMLButtonElement>('[aria-label="Stoppuhr entfernen"]')!.click();
      for (let i = 0; i < 4; i++) await Promise.resolve();
    });
    expect(per("eigene-woerter")!.textContent).toContain("Stoppuhr");
    expect(wurzel.querySelector('[role="alert"]')!.textContent).toContain("Schreibfehler");
  });

  it("shows role=alert instead of endless loading when LaTeX status fails (#2688)", async () => {
    await act(async () => root.unmount());
    vi.mocked(invoke).mockImplementation(async (befehl: string) => {
      if (befehl === "schreiben_eigene_woerter") return [];
      if (befehl === "latex_compiler_status") throw "Compiler-Check fehlgeschlagen";
      return null;
    });
    root = createRoot(wurzel);
    await act(async () =>
      root.render(
        <GespeichertRahmen>
          <SeiteSchreiben />
        </GespeichertRahmen>,
      ),
    );
    const statusEl = per("latex-gefunden")!;
    expect(statusEl.getAttribute("role")).toBe("alert");
    expect(statusEl.textContent).toContain("Compiler-Check fehlgeschlagen");
  });
});
