// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import type { SchreibMarke } from "../../../typen/SchreibMarke";
import { history, undo } from "@codemirror/commands";
import { coach, einzusetzen, GRUEN_MS, MARKEN_MS, RUHE_MS, type CoachSteuerung, type UeberStand } from "./coach";
import type { KiStand, SchreibMarken } from "./api";
import { merkeCoachQualitaet, merkeStartStufe } from "./stufe";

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
    if (befehl === "schreiben_ki") return { gefragt: 0, kosten_usd: 0, fehler: null };
    if (befehl === "schreiben_eigenes_wort") return null;
    return null;
  }),
}));

const standardKern = vi.mocked(invoke).getMockImplementation()!;

describe("coach in the editor", () => {
  let view: EditorView;
  let st: CoachSteuerung;
  let gemeldet: SchreibMarken | null;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.mocked(invoke).mockClear();
    vi.mocked(invoke).mockImplementation(standardKern);
    gemeldet = null;
  });
  afterEach(() => {
    view.destroy();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  let fehler: [string, string, number, boolean][];
  let ki: KiStand | null;
  let ueber: UeberStand | null;

  function oeffne(text: string, stufe: "aus" | "woerter" | "saetze" = "woerter") {
    fehler = [];
    ki = null;
    ueber = null;
    st = coach(
      stufe,
      (m) => (gemeldet = m),
      (k) => (ki = k),
      (u) => (ueber = u),
      (f, r, v, l) => fehler.push([f, r, v, l]),
    );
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

  it("reports a repaired word for the list Üben: tries, and whether the solution was shown", async () => {
    oeffne("Die Zeit haben wir dan mit der Stopuhr gemessen.");
    await zeit(MARKEN_MS);
    taste("§", "Backquote");
    await zeit(0);
    tippe("Stoppuhr");
    await zeit(0);
    expect(fehler).toEqual([["Stopuhr", "Stoppuhr", 1, false]]);
    // A wrong confirm first: the solution stood above the spot, two tries.
    taste("§", "Backquote");
    await zeit(0);
    tippe("dahn");
    taste(" ");
    await zeit(0);
    tippe("dann");
    await zeit(0);
    expect(fehler[1]).toEqual(["dan", "dann", 2, true]);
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

  const kiAufrufe = () => vi.mocked(invoke).mock.calls.filter((c) => c[0] === "schreiben_ki");

  it("asks the AI only after a pause, with the stage's sentences, and asks the marks again when it brought something", async () => {
    let runde = 0;
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = args as Record<string, unknown> | undefined;
      if (befehl === "schreiben_marken") return { marken: kernMarken(String(a!.text), a!.cursor as number | null), wortliste: true };
      if (befehl === "schreiben_ki") return { gefragt: runde++ === 0 ? 2 : 0, kosten_usd: 0, fehler: null };
      return null;
    });
    oeffne("Wir dan gehen.", "saetze");
    await zeit(MARKEN_MS);
    expect(kiAufrufe()).toHaveLength(0);
    await zeit(RUHE_MS);
    expect(kiAufrufe().map((c) => c[1])).toEqual([
      { text: "Wir dan gehen.", cursor: 14, idle: true, saetze: true, woerter: true, schnell: false },
      { text: "Wir dan gehen.", cursor: 14, idle: true, saetze: true, woerter: true, schnell: false },
    ]);
    const markenAnfragen = vi.mocked(invoke).mock.calls.filter((c) => c[0] === "schreiben_marken");
    expect(markenAnfragen.at(-1)![1]).toMatchObject({ saetze: true });
  });

  it("does not ask the AI with the words switched off in the stage Wörter, and not again after an error", async () => {
    localStorage.setItem("lern.schreiben.woerter-ki", "nein");
    oeffne("Wir dan gehen.", "woerter");
    await zeit(RUHE_MS + MARKEN_MS);
    expect(kiAufrufe()).toHaveLength(0);
    localStorage.removeItem("lern.schreiben.woerter-ki");
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = args as Record<string, unknown> | undefined;
      if (befehl === "schreiben_marken") return { marken: kernMarken(String(a!.text), a!.cursor as number | null), wortliste: true };
      if (befehl === "schreiben_ki") return { gefragt: 0, kosten_usd: 0, fehler: "Kein Schlüssel." };
      return null;
    });
    st.setzeStufe("woerter");
    await zeit(RUHE_MS + MARKEN_MS);
    expect(kiAufrufe()).toHaveLength(1);
    st.setzeStufe("woerter");
    await zeit(RUHE_MS + MARKEN_MS);
    expect(kiAufrufe()).toHaveLength(2);
  });

  it("tells the line which misspelling may be declared right, until he types over it or it is done", async () => {
    const worte: (string | null)[] = [];
    st = coach("woerter", (m) => (gemeldet = m), () => {}, () => {}, () => {}, (w) => worte.push(w));
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: "Wir dan gehen.", selection: { anchor: 14 }, extensions: [st.erweiterung] }),
    });
    await zeit(MARKEN_MS);
    expect(worte).toEqual([]);
    taste("§", "Backquote");
    await zeit(0);
    expect(worte).toEqual(["dan"]);
    // The button does what Ctrl+Enter does.
    await st.wortStimmt();
    await zeit(0);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("schreiben_eigenes_wort", { wort: "dan", an: true });
    expect(worte).toEqual(["dan", null]);
  });

  it("„Das Wort stimmt“ (Ctrl+Enter) at a red mark adds the word to the own words", async () => {
    oeffne("Wir dan gehen.", "woerter");
    await zeit(MARKEN_MS);
    taste("§", "Backquote");
    await zeit(0);
    expect(vi.mocked(invoke).mock.calls.some((c) => c[0] === "schreiben_eigenes_wort")).toBe(false);
    const e = new KeyboardEvent("keydown", { key: "Enter", code: "Enter", ctrlKey: true, bubbles: true, cancelable: true });
    view.contentDOM.dispatchEvent(e);
    await zeit(0);
    expect(e.defaultPrevented).toBe(true);
    expect(vi.mocked(invoke)).toHaveBeenCalledWith("schreiben_eigenes_wort", { wort: "dan", an: true });
  });

  it("removes the red mark immediately (4 -> 3) on wortStimmt and keeps it untouched in Schnell (#1762)", async () => {
    const eigene = new Set<string>();
    const lokalFalsch: Record<string, string> = { ...FALSCH, Groesse: "Größe" };
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = args as Record<string, unknown> | undefined;
      if (befehl === "schreiben_marken") {
        const text = String(a!.text);
        const cursor = a!.cursor as number | null;
        const out: SchreibMarke[] = [];
        for (const m of text.matchAll(/\p{L}+/gu)) {
          const start = m.index!;
          const end = start + m[0].length;
          if (cursor !== null && cursor >= start && cursor <= end) continue;
          if (!eigene.has(m[0]) && lokalFalsch[m[0]]) {
            out.push({ start, end, word: m[0], art: "wort", frage: "", right: lokalFalsch[m[0]] });
          }
        }
        return { marken: out, wortliste: true, fehler: null };
      }
      if (befehl === "schreiben_sprung") {
        const ms = a!.marken as SchreibMarke[];
        const von = a!.von as number;
        const vor = ms.filter((m) => m.end <= von);
        return vor.length ? vor[vor.length - 1] : ms[0] ?? null;
      }
      if (befehl === "schreiben_eigenes_wort") {
        if (a!.an) eigene.add(String(a!.wort));
        return null;
      }
      if (befehl === "schreiben_ki") return { gefragt: 0, kosten_usd: 0, fehler: null };
      return null;
    });

    const worte: (string | null)[] = [];
    const wortFehler: (string | null)[] = [];
    st = coach(
      "woerter",
      (m) => (gemeldet = m),
      (k) => (ki = k),
      (u) => (ueber = u),
      (f, r, v, l) => fehler.push([f, r, v, l]),
      (w) => worte.push(w),
      () => {},
      (f) => wortFehler.push(f),
    );
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    const wortKnopf = document.createElement("button");
    document.body.appendChild(wortKnopf);
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: "Wir dan dahn Stopuhr Groesse.", selection: { anchor: 29 }, extensions: [st.erweiterung] }),
    });
    await zeit(MARKEN_MS);
    expect(gemeldet?.marken).toHaveLength(4);
    expect(rot()).toEqual(["dan", "dahn", "Stopuhr", "Groesse"]);

    await st.springe();
    await zeit(0);
    expect(worte.at(-1)).toBe("Groesse");
    // Clicking „Das Wort ‚Groesse‘ stimmt“ moves focus to the toolbar button and calls wortStimmt().
    wortKnopf.focus();
    await st.wortStimmt();
    expect(eigene.has("Groesse")).toBe(true);
    expect(worte.at(-1)).toBeNull();
    expect(gemeldet?.marken).toHaveLength(3);
    expect(rot()).toEqual(["dan", "dahn", "Stopuhr"]);

    // Switching to Schnell fixes the remaining 3 marks, leaving Groesse untouched.
    st.setzeStufe("schnell");
    await zeit(RUHE_MS + MARKEN_MS);
    expect(text()).toBe("Wir dann dann Stoppuhr Groesse.");
    expect(wortFehler.every((f) => f === null)).toBe(true);
  });

  it("waits for an in-flight wortStimmt before Schnell checks marks and reports save errors (#1762)", async () => {
    const eigene = new Set<string>();
    const lokalFalsch: Record<string, string> = { ...FALSCH, Groesse: "Größe" };
    let gibFrei!: () => void;
    let fehlschlag = false;
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = args as Record<string, unknown> | undefined;
      if (befehl === "schreiben_marken") {
        const text = String(a!.text);
        const cursor = a!.cursor as number | null;
        const out: SchreibMarke[] = [];
        for (const m of text.matchAll(/\p{L}+/gu)) {
          const start = m.index!;
          const end = start + m[0].length;
          if (cursor !== null && cursor >= start && cursor <= end) continue;
          if (!eigene.has(m[0]) && lokalFalsch[m[0]]) {
            out.push({ start, end, word: m[0], art: "wort", frage: "", right: lokalFalsch[m[0]] });
          }
        }
        return { marken: out, wortliste: true, fehler: null };
      }
      if (befehl === "schreiben_sprung") {
        const ms = a!.marken as SchreibMarke[];
        return ms[0] ?? null;
      }
      if (befehl === "schreiben_eigenes_wort") {
        if (fehlschlag) throw new Error("Kein Vault offen.");
        await new Promise<void>((r) => (gibFrei = r));
        eigene.add(String(a!.wort));
        return null;
      }
      if (befehl === "schreiben_ki") return { gefragt: 0, kosten_usd: 0, fehler: null };
      return null;
    });

    const wortFehler: (string | null)[] = [];
    st = coach(
      "woerter",
      (m) => (gemeldet = m),
      () => {},
      () => {},
      () => {},
      () => {},
      () => {},
      (f) => wortFehler.push(f),
    );
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: "Groesse.", selection: { anchor: 8 }, extensions: [st.erweiterung] }),
    });
    await zeit(RUHE_MS);
    await st.springe();

    // Error path reports instead of swallowing silently, keeping the red mark intact.
    fehlschlag = true;
    await st.wortStimmt();
    expect(wortFehler.at(-1)).toContain("Kein Vault offen.");
    expect(rot()).toEqual(["Groesse"]);

    // Race path: switching to Schnell while wortStimmt is saving waits for wortStimmt first.
    fehlschlag = false;
    const lauf = st.wortStimmt();
    st.setzeStufe("schnell");
    await zeit(0);
    expect(text()).toBe("Groesse.");
    gibFrei();
    await lauf;
    await zeit(MARKEN_MS);
    expect(text()).toBe("Groesse.");
    expect(rot()).toEqual([]);
  });

  it("does not fire schreiben_ki from the 2s idle timer while Überdenken is running, then catches up cleanly", async () => {
    let belegt = false;
    let beendeUeber!: () => void;
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = args as Record<string, unknown> | undefined;
      if (befehl === "schreiben_marken") return { marken: kernMarken(String(a!.text), a!.cursor as number | null), wortliste: true };
      if (befehl === "schreiben_ki") {
        if (belegt) return { gefragt: 0, kosten_usd: 0, fehler: "Der Tutor ist gerade beschäftigt." };
        return { gefragt: 0, kosten_usd: 0, fehler: null };
      }
      if (befehl === "schreiben_ueberdenken") {
        if (belegt) return { ergebnis: null, kosten_usd: 0, fehler: "Der Tutor ist gerade beschäftigt." };
        belegt = true;
        await new Promise<void>((r) => (beendeUeber = r));
        belegt = false;
        return { ergebnis: { anmerkungen: [], verschiebungen: [], punkte: [] }, kosten_usd: 0.01, fehler: null };
      }
      return null;
    });

    oeffne("Wir dan gehen.", "saetze");
    await zeit(MARKEN_MS);
    const lauf = st.ueberdenke("01TEXT");
    // Cross the 2s idle threshold while Überdenken holds the shared backend lock.
    await zeit(RUHE_MS * 2);
    // Selection change during Überdenken also must not launch schreiben_ki.
    view.dispatch({ selection: { anchor: 0 } });
    await zeit(MARKEN_MS);
    expect(kiAufrufe()).toHaveLength(0);
    expect(ki).toBeNull();

    beendeUeber();
    await lauf;
    expect(ueber).toMatchObject({ laeuft: false, fehler: null });

    // Once Überdenken finishes, the paused idle timer catches up without a lock error.
    await zeit(RUHE_MS);
    expect(kiAufrufe()).toHaveLength(1);
    expect(ki?.fehler).toBeNull();
  });

  it("waits for an active schreiben_ki round when Überdenken is clicked, without a lock error", async () => {
    let belegt = false;
    let runde = 0;
    let beendeKi!: () => void;
    const reihenfolge: string[] = [];
    vi.mocked(invoke).mockImplementation(async (befehl: string, args?: unknown) => {
      const a = args as Record<string, unknown> | undefined;
      if (befehl === "schreiben_marken") return { marken: kernMarken(String(a!.text), a!.cursor as number | null), wortliste: true };
      if (befehl === "schreiben_ki") {
        reihenfolge.push("schreiben_ki");
        if (belegt) return { gefragt: 0, kosten_usd: 0, fehler: "Der Tutor ist gerade beschäftigt." };
        if (runde++ === 0) {
          belegt = true;
          await new Promise<void>((r) => (beendeKi = r));
          belegt = false;
          return { gefragt: 2, kosten_usd: 0, fehler: null };
        }
        return { gefragt: 0, kosten_usd: 0, fehler: null };
      }
      if (befehl === "schreiben_ueberdenken") {
        reihenfolge.push("schreiben_ueberdenken");
        if (belegt) return { ergebnis: null, kosten_usd: 0, fehler: "Der Tutor ist gerade beschäftigt." };
        return { ergebnis: { anmerkungen: [], verschiebungen: [], punkte: [] }, kosten_usd: 0.01, fehler: null };
      }
      return null;
    });

    oeffne("Wir dan gehen.", "saetze");
    await zeit(RUHE_MS);
    expect(kiAufrufe()).toHaveLength(1);

    const lauf = st.ueberdenke("01TEXT");
    await zeit(0);
    // UI already shows Überdenken as running, while waiting for schreiben_ki to free the lock.
    expect(ueber?.laeuft).toBe(true);
    expect(reihenfolge).toEqual(["schreiben_ki"]);

    beendeKi();
    await lauf;
    await zeit(0);
    expect(ueber).toMatchObject({ laeuft: false, fehler: null });
    expect(ki?.fehler).toBeNull();
    // Überdenken ran right after round 1 and the remaining AI round caught up afterwards.
    expect(reihenfolge).toEqual(["schreiben_ki", "schreiben_ueberdenken", "schreiben_ki"]);
  });

});

describe("stage „Schnell“ (SW2)", () => {
  let view: EditorView;
  let fehler: unknown[][];

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.mocked(invoke).mockClear();
    vi.mocked(invoke).mockImplementation(standardKern);
  });
  afterEach(() => {
    view.destroy();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  function oeffne(text: string) {
    fehler = [];
    const st = coach("schnell", () => {}, undefined, undefined, (...a) => void fehler.push(a));
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: text, selection: { anchor: text.length }, extensions: [history(), st.erweiterung] }),
    });
  }
  const text = () => view.state.doc.toString();

  it("puts the solutions in itself after a pause, each one its own step for Strg+Z, never twice", async () => {
    oeffne("Die Zeit haben wir dan mit der Stopuhr gemessen.");
    await vi.advanceTimersByTimeAsync(MARKEN_MS);
    expect(text()).toBe("Die Zeit haben wir dan mit der Stopuhr gemessen.");
    await vi.advanceTimersByTimeAsync(RUHE_MS);
    expect(text()).toBe("Die Zeit haben wir dann mit der Stoppuhr gemessen.");
    expect([...view.contentDOM.querySelectorAll(".schreib-schnell")].map((e) => e.textContent)).toEqual(["dann", "Stoppuhr"]);
    // Logged as put in by the coach: „Üben“ counts these apart.
    expect(fehler).toEqual([
      ["Stopuhr", "Stoppuhr", 1, true, true],
      ["dan", "dann", 1, true, true],
    ]);
    undo(view);
    expect(text()).toBe("Die Zeit haben wir dan mit der Stoppuhr gemessen.");
    // Undone word immediately loses its dotted `.schreib-schnell` decoration while remaining quick-fixes keep theirs (#1729).
    expect([...view.contentDOM.querySelectorAll(".schreib-schnell")].map((e) => e.textContent)).toEqual(["Stoppuhr"]);
    // Taken back stays taken back: a plain mark now, not put in again.
    await vi.advanceTimersByTimeAsync(RUHE_MS + MARKEN_MS);
    expect(text()).toBe("Die Zeit haben wir dan mit der Stoppuhr gemessen.");
    expect([...view.contentDOM.querySelectorAll(".schreib-falsch")].map((e) => e.textContent)).toEqual(["dan"]);
    expect([...view.contentDOM.querySelectorAll(".schreib-schnell")].map((e) => e.textContent)).toEqual(["Stoppuhr"]);
    expect(view.contentDOM.querySelector(".schreib-falsch .schreib-schnell, .schreib-schnell .schreib-falsch")).toBeNull();
    // Nothing left to put in: the AI of this stage is asked, with its own prompt.
    expect(vi.mocked(invoke).mock.calls.some((c) => c[0] === "schreiben_ki" && (c[1] as { schnell: boolean }).schnell)).toBe(true);
  });

  it("jumps cleanly to a mark when calling st.springe() directly (#1729)", async () => {
    vi.useFakeTimers();
    const st = coach("woerter", () => {});
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: "Wir dan mit der Stopuhr.", selection: { anchor: 24 }, extensions: [st.erweiterung] }),
    });
    await vi.advanceTimersByTimeAsync(MARKEN_MS);
    expect(await st.springe()).toBe(true);
    expect([view.state.selection.main.from, view.state.selection.main.to]).toEqual([16, 23]);
    expect(view.contentDOM.querySelector(".schreib-dran")?.textContent).toBe("Stopuhr");
  });

  it("leaves the cursor's spot, word moves, spots it changed and what it did once", () => {
    const m = (start: number, end: number, right: string, x: Partial<SchreibMarke> = {}): SchreibMarke => ({
      start,
      end,
      word: "abcdefghij".slice(start, end),
      art: "grammatik",
      frage: "",
      right,
      ...x,
    });
    const t = "abcdefghij";
    const alle = [m(0, 2, "AB"), m(3, 4, "D"), m(5, 6, "F", { nach: 9 }), m(7, 8, "H"), m(8, 9, "i"), m(9, 10, "")];
    expect(einzusetzen(alle, t, null, [], new Set()).map((x) => x.right)).toEqual(["H", "D", "AB"]);
    // The cursor in „d“, „h“ already changed by the coach, „AB“ once put in and taken back.
    const gemacht = new Set([`ab\u0000AB`]);
    expect(einzusetzen(alle, t, 3, [{ from: 7, to: 8 }], gemacht).map((x) => x.right)).toEqual([]);
    // Two marks on the same spot: only one goes in.
    expect(einzusetzen([m(0, 3, "X"), m(1, 2, "Y")], t, null, [], new Set())).toHaveLength(1);
  });

  it("forwards non-default coach thoroughness (qualitaet) to schreiben_ki and re-checks on change (#3020)", async () => {
    vi.useFakeTimers();
    localStorage.setItem("lern.schreiben.qualitaet", "sanft");
    const st = coach("saetze", () => {});
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    try {
      view = new EditorView({
        parent,
        state: EditorState.create({ doc: "Ein ganzer Satz.", selection: { anchor: 16 }, extensions: [st.erweiterung] }),
      });
      await vi.advanceTimersByTimeAsync(MARKEN_MS + RUHE_MS);
      const aufrufe = () => vi.mocked(invoke).mock.calls.filter((c) => c[0] === "schreiben_ki");
      expect(aufrufe()).toHaveLength(1);
      // "sanft" is the backward-compatible default of schreiben_ki and is omitted on the wire.
      expect((aufrufe()[0][1] as { qualitaet?: string }).qualitaet).toBeUndefined();

      // Changing default opening stage must NOT re-ask the AI for the open text.
      merkeStartStufe("woerter");
      await vi.advanceTimersByTimeAsync(0);
      expect(aufrufe()).toHaveLength(1);

      // Switching thoroughness re-asks the open idle text immediately with the new quality.
      merkeCoachQualitaet("gruendlich");
      await vi.advanceTimersByTimeAsync(0);
      expect(aufrufe()).toHaveLength(2);
      expect((aufrufe()[1][1] as { qualitaet?: string }).qualitaet).toBe("gruendlich");
    } finally {
      localStorage.removeItem("lern.schreiben.qualitaet");
      localStorage.removeItem("lern.schreiben.stufe");
    }
  });
});
