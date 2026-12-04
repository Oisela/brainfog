// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import type { SchreibMarke } from "../../../typen/SchreibMarke";
import { coach, GRUEN_MS, MARKEN_MS, type CoachSteuerung } from "./coach";
import type { SchreibMarken } from "./api";

// A stand-in for the core: two wrong words, the word at the cursor waits (as `lern_core::schreiben`).
const FALSCH: Record<string, string> = { dan: "dann", Stopuhr: "Stoppuhr", dahn: "dann" };

function kernMarken(text: string, cursor: number | null): SchreibMarke[] {
  const out: SchreibMarke[] = [];
  for (const m of text.matchAll(/\p{L}+/gu)) {
    const start = m.index!;
    const end = start + m[0].length;
    if (cursor !== null && cursor >= start && cursor <= end) continue;
    if (FALSCH[m[0]]) out.push({ start, end, word: m[0], art: "wort", frage: "", right: FALSCH[m[0]] });
  }
  return out;
}

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, a: Record<string, unknown>) => {
    if (befehl === "schreiben_marken") {
      return { marken: kernMarken(String(a.text), a.cursor as number | null), wortliste: true };
    }
    if (befehl === "schreiben_sprung") {
      const ms = a.marken as SchreibMarke[];
      const von = a.von as number;
      const vor = ms.filter((m) => m.end <= von);
      return vor.length ? vor[vor.length - 1] : ms.length ? (a.nochmal ? ms[ms.length - 1] : ms[0]) : null;
    }
    return null;
  }),
}));

describe("coach in the editor", () => {
  let view: EditorView;
  let st: CoachSteuerung;
  let gemeldet: SchreibMarken | null;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.mocked(invoke).mockClear();
    gemeldet = null;
  });
  afterEach(() => {
    view.destroy();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  function oeffne(text: string, stufe: "aus" | "woerter" = "woerter") {
    st = coach(stufe, (m) => (gemeldet = m));
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    // The browser's spelling on, as the note editor (SeitenEditor) has it.
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: text, selection: { anchor: text.length }, extensions: [st.erweiterung, EditorView.contentAttributes.of({ spellcheck: "true" })] }),
    });
  }

  const zeit = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const text = () => view.state.doc.toString();
  const sel = () => [view.state.selection.main.from, view.state.selection.main.to];
  const rot = () => [...view.contentDOM.querySelectorAll(".schreib-falsch")].map((e) => e.textContent);
  const tipp = () => document.querySelector('[data-testid="schreib-tipp"]')?.textContent ?? null;

  function taste(key: string, code = key) {
    const e = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
    view.contentDOM.dispatchEvent(e);
    return e.defaultPrevented;
  }
  /** Typing replaces the selection, as a key would. */
  function tippe(s: string) {
    const { from, to } = view.state.selection.main;
    view.dispatch({ changes: { from, to, insert: s }, selection: { anchor: from + s.length }, userEvent: "input.type" });
  }

  it("marks wrong words once checked, never the word being written; no browser spelling", async () => {
    oeffne("Die Zeit haben wir dan");
    await zeit(MARKEN_MS);
    expect(rot()).toEqual([]);
    tippe(" mit der Stopuhr ");
    await zeit(MARKEN_MS);
    expect(rot()).toEqual(["dan", "Stopuhr"]);
    expect(gemeldet?.marken).toHaveLength(2);
    expect(view.contentDOM.getAttribute("spellcheck")).toBe("false");
  });

  it("jumps to the mark before the cursor, typing the right word fixes it and goes back", async () => {
    oeffne("Die Zeit haben wir dan mit der Stopuhr gemessen.");
    await zeit(MARKEN_MS);
    expect(taste("§", "Backquote")).toBe(true);
    await zeit(0);
    expect(sel()).toEqual([31, 38]);
    expect(tipp()).toBeNull();
    expect(view.contentDOM.querySelector(".schreib-dran")?.textContent).toBe("Stopuhr");
    tippe("Stopp");
    expect(view.contentDOM.querySelector(".schreib-dran")?.textContent).toBe("Stopp");
    tippe("uhr");
    await zeit(0);
    expect(text()).toBe("Die Zeit haben wir dan mit der Stoppuhr gemessen.");
    expect(view.contentDOM.querySelector(".schreib-dran")).toBeNull();
    expect(sel()).toEqual([text().length, text().length]);
    expect(view.contentDOM.querySelector(".schreib-gut")?.textContent).toBe("Stoppuhr");
    await zeit(GRUEN_MS);
    expect(view.contentDOM.querySelector(".schreib-gut")).toBeNull();
  });

  it("a wrong confirm shows the solution above the spot, the text stays his", async () => {
    oeffne("Wir dan gehen.");
    await zeit(MARKEN_MS);
    taste("§", "Backquote");
    await zeit(0);
    tippe("dahn");
    expect(taste(" ")).toBe(true);
    await zeit(0);
    expect(text()).toBe("Wir dahn gehen.");
    expect(sel()).toEqual([4, 8]);
    expect(tipp()).toBe("dann");
    tippe("dann");
    await zeit(0);
    expect(tipp()).toBeNull();
    expect(sel()).toEqual([15, 15]);
  });

  it("the key again without typing goes to the mark before; Esc goes back, the mark stays", async () => {
    oeffne("Wir dan mit der Stopuhr.");
    await zeit(MARKEN_MS);
    taste("§", "Backquote");
    await zeit(0);
    expect(sel()).toEqual([16, 23]);
    taste("§", "Backquote");
    await zeit(0);
    expect(sel()).toEqual([4, 7]);
    expect(taste("Escape")).toBe(true);
    expect(sel()).toEqual([24, 24]);
    await zeit(MARKEN_MS);
    expect(rot()).toEqual(["dan", "Stopuhr"]);
    expect(text()).toBe("Wir dan mit der Stopuhr.");
  });

  it("a text loaded anew from the file ends the repair", async () => {
    oeffne("Wir dan gehen.");
    await zeit(MARKEN_MS);
    taste("§", "Backquote");
    await zeit(0);
    expect(tipp()).toBeNull();
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "Wir dan gehen jetzt." } });
    await zeit(0);
    expect(view.contentDOM.querySelector(".schreib-dran")).toBeNull();
    expect(taste(" ")).toBe(false);
  });

  it("Aus: no marks, the key types its char", async () => {
    oeffne("Wir dan gehen.", "aus");
    await zeit(MARKEN_MS);
    expect(rot()).toEqual([]);
    expect(taste("§", "Backquote")).toBe(false);
    expect(view.contentDOM.getAttribute("spellcheck")).toBe("true");
    st.setzeStufe("woerter");
    await zeit(0);
    expect(view.contentDOM.getAttribute("spellcheck")).toBe("false");
    expect(rot()).toEqual(["dan"]);
    st.setzeStufe("aus");
    await zeit(0);
    expect(rot()).toEqual([]);
    expect(gemeldet).toBeNull();
  });
});
