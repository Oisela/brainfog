// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { history, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import type { SchreibMarke } from "../../../typen/SchreibMarke";
import type { SchreibUeberdacht } from "../../../typen/SchreibUeberdacht";
import { coach, MARKEN_MS, type CoachSteuerung, type UeberStand } from "./coach";
import { verschiebung, type Vor } from "./ueberdenken";

const TEXT = "Der Effekt ist zu klein. Die Messung lief zwei Stunden. Wir messen die Zeit.";

let antwort: SchreibUeberdacht;

vi.mock("@tauri-apps/api/core", () => ({
  invoke: vi.fn(async (befehl: string, a?: unknown) => {
    const args = a as Record<string, unknown>;
    if (befehl === "schreiben_marken") return { marken: [], wortliste: true };
    if (befehl === "schreiben_sprung") {
      const ms = args.marken as SchreibMarke[];
      const von = args.von as number;
      const vor = ms.filter((m) => m.end <= von);
      return vor.length ? vor[vor.length - 1] : ms.length ? (args.nochmal ? ms[ms.length - 1] : ms[0]) : null;
    }
    if (befehl === "schreiben_anschluss") {
      const t = String(args.text);
      return (args.stellen as number[]).flatMap((x) => {
        const m = /^\s*Daher/.exec(t.slice(x));
        return m ? [{ at: x + m[0].length - 5, len: 5, wort: "Daher" }] : [];
      });
    }
    if (befehl === "schreiben_ueberdenken") return { ergebnis: antwort, kosten_usd: 0.01, fehler: null };
    return null;
  }),
}));

const standard = vi.mocked(invoke).getMockImplementation()!;

describe("verschiebung", () => {
  const v: Vor = { von: 25, bis: 55, nach: 24, satz: "Die Messung lief zwei Stunden.", grund: "x" };
  const wende = (text: string, vv: Vor) => {
    const s = EditorState.create({ doc: text });
    const ch = verschiebung(text, vv);
    return ch && s.update({ changes: ch }).state.doc.toString();
  };

  it("moves a sentence behind another with one blank, in both directions", () => {
    // Behind the last sentence.
    const hinten: Vor = { ...v, nach: TEXT.length };
    expect(wende(TEXT, hinten)).toBe("Der Effekt ist zu klein. Wir messen die Zeit. Die Messung lief zwei Stunden.");
    // The last sentence behind the first.
    const letzter: Vor = { von: 56, bis: 76, nach: 24, satz: "Wir messen die Zeit.", grund: "x" };
    expect(wende(TEXT, letzter)).toBe("Der Effekt ist zu klein. Wir messen die Zeit. Die Messung lief zwei Stunden.");
  });

  it("refuses a text that changed, and a place inside the sentence's own blanks", () => {
    expect(verschiebung("Anderer Text", v)).toBeNull();
    expect(verschiebung(TEXT, { ...v, nach: 30 })).toBeNull();
    expect(verschiebung(TEXT, { ...v, nach: 24 })).toBeNull();
  });
});

describe("Überdenken in the editor", () => {
  let view: EditorView;
  let st: CoachSteuerung;
  let stand: UeberStand | null;

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.mocked(invoke).mockClear();
    vi.mocked(invoke).mockImplementation(standard);
    stand = null;
    antwort = {
      anmerkungen: [{ at: 0, len: 24, stelle: "Der Effekt ist zu klein.", was: "Nicht präzise genug.", warum: "Es fehlt eine Größe.", tun: "Nenne die Größe in Prozent.", fassung: "Der Effekt beträgt nur 3 Prozent." }],
      verschiebungen: [{ von: 56, bis: 76, nach: 24, satz: "Wir messen die Zeit.", grund: "Erst die Methode, dann die Dauer." }],
      punkte: [],
    };
    st = coach("woerter", () => {}, () => {}, (u) => (stand = u));
    const parent = document.createElement("div");
    document.body.appendChild(parent);
    view = new EditorView({
      parent,
      state: EditorState.create({ doc: TEXT, selection: { anchor: TEXT.length }, extensions: [history(), st.erweiterung] }),
    });
  });
  afterEach(() => {
    view.destroy();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  const zeit = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const text = () => view.state.doc.toString();
  const taste = (key: string, code = key, mehr: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, ...mehr });
    view.contentDOM.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const tippe = (s: string) => {
    const { from, to } = view.state.selection.main;
    view.dispatch({ changes: { from, to, insert: s }, selection: { anchor: from + s.length }, userEvent: "input.type" });
  };
  const aufrufe = (name: string) => vi.mocked(invoke).mock.calls.filter((c) => c[0] === name);
  const grund = () => document.querySelector('[data-testid="schreib-grund"]')?.textContent ?? null;
  const tipp = () => document.querySelector('[data-testid="schreib-tipp"]')?.textContent ?? null;

  async function ueberdenke() {
    await st.ueberdenke("01TEXT");
    await zeit(0);
  }

  it("asks only when called, and marks the remark with its own line", async () => {
    await zeit(5000);
    expect(aufrufe("schreiben_ueberdenken")).toHaveLength(0);
    await ueberdenke();
    expect(aufrufe("schreiben_ueberdenken")[0][1]).toEqual({ id: "01TEXT", text: TEXT });
    expect(view.contentDOM.querySelector(".schreib-anmerkung")?.textContent).toBe("Der Effekt ist zu klein.");
    expect(stand).toMatchObject({ laeuft: false, anmerkungen: 1, vorschlaege: 1, fehler: null });
  });

  it("says why it could not, and leaves the text and the marks alone", async () => {
    vi.mocked(invoke).mockImplementation(async (b: string) => (b === "schreiben_ueberdenken" ? { ergebnis: null, kosten_usd: 0, fehler: "Kein Schlüssel." } : null));
    await ueberdenke();
    expect(stand?.fehler).toBe("Kein Schlüssel.");
    expect(view.contentDOM.querySelector(".schreib-anmerkung")).toBeNull();
    expect(text()).toBe(TEXT);
  });

  it("the jump shows the whole remark at once; Enter without a change shows the coach's wording to type off, the text stays his", async () => {
    antwort.verschiebungen = [];
    await ueberdenke();
    view.dispatch({ selection: { anchor: TEXT.length } });
    expect(taste("§", "Backquote")).toBe(true);
    await zeit(0);
    expect(tipp()).toBe("Nicht präzise genug. Es fehlt eine Größe. Ich würde: Nenne die Größe in Prozent.");
    expect(text()).toBe(TEXT);
    taste("Enter");
    await zeit(0);
    expect(tipp()).toBe("Der Effekt beträgt nur 3 Prozent.");
    expect(text()).toBe(TEXT);
  });

  it("without a wording of the coach the advice stays a remark, never a text to type off", async () => {
    antwort.verschiebungen = [];
    antwort.anmerkungen[0].fassung = "";
    await ueberdenke();
    taste("§", "Backquote");
    await zeit(0);
    taste("Enter");
    await zeit(0);
    expect(tipp()).toBe("Nicht präzise genug. Es fehlt eine Größe. Ich würde: Nenne die Größe in Prozent.");
  });

  it("writing the spot anew solves the remark and counts it for the log, once, at the end", async () => {
    antwort.verschiebungen = [];
    await ueberdenke();
    taste("§", "Backquote");
    await zeit(0);
    tippe("Der Effekt beträgt 3 Prozent.");
    taste("Enter");
    await zeit(0);
    expect(view.contentDOM.querySelector(".schreib-anmerkung")).toBeNull();
    expect(stand?.anmerkungen).toBe(0);
    expect(aufrufe("schreiben_ueberdacht_logge")).toHaveLength(0);
    view.destroy();
    expect(aufrufe("schreiben_ueberdacht_logge")[0][1]).toEqual({
      id: "01TEXT",
      anmerkungen: 1,
      vorschlaege: 0,
      angenommen: 0,
      abgelehnt: 0,
      selbstGeloest: 1,
    });
    view = new EditorView({ parent: document.body, state: EditorState.create({ doc: "x", extensions: [] }) });
  });

  it("two dots with a reason; Ja moves the sentence in one step and Ctrl+Z brings it back", async () => {
    await ueberdenke();
    expect(view.contentDOM.querySelectorAll(".schreib-punkt")).toHaveLength(2);
    expect(grund()).toContain("Erst die Methode, dann die Dauer.");
    expect(taste(" ", "Space")).toBe(true);
    await zeit(0);
    expect(text()).toBe("Der Effekt ist zu klein. Wir messen die Zeit. Die Messung lief zwei Stunden.");
    expect(view.contentDOM.querySelectorAll(".schreib-punkt")).toHaveLength(0);
    expect(stand?.vorschlaege).toBe(0);
    undo(view);
    expect(text()).toBe(TEXT);
  });

  it("Nein leaves everything as it is; typing ends the wait, so the space types again", async () => {
    await ueberdenke();
    expect(taste("Escape")).toBe(true);
    await zeit(0);
    expect(text()).toBe(TEXT);
    expect(view.contentDOM.querySelectorAll(".schreib-punkt")).toHaveLength(0);
    await ueberdenke();
    tippe("!");
    await zeit(0);
    expect(taste(" ", "Space")).toBe(false);
    expect(grund()).toBeNull();
  });

  it("Ja and Nein are the keys set in Einstellungen", async () => {
    localStorage.setItem("lern.schreiben.jataste", JSON.stringify({ code: "F6", label: "F6" }));
    await ueberdenke();
    expect(taste(" ", "Space")).toBe(false);
    expect(text()).toBe(TEXT);
    expect(taste("F6")).toBe(true);
    await zeit(MARKEN_MS);
    expect(text()).not.toBe(TEXT);
  });
});

describe("Anschluss nach dem Verschieben", () => {
  it("a moved sentence that leans on the one before gets a remark, by the core's list", async () => {
    vi.useFakeTimers();
    localStorage.clear();
    vi.mocked(invoke).mockImplementation(standard);
    const t = "Wir messen die Zeit. Daher ist der Wert klein. Die Messung lief lange.";
    antwort = {
      anmerkungen: [],
      verschiebungen: [{ von: 21, bis: 46, nach: 70, satz: "Daher ist der Wert klein.", grund: "Erst die Messung." }],
      punkte: [],
    };
    const st = coach("woerter", () => {});
    const view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: t, selection: { anchor: 0 }, extensions: [st.erweiterung] }),
    });
    await st.ueberdenke("01TEXT");
    await vi.advanceTimersByTimeAsync(0);
    view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key: " ", code: "Space", bubbles: true, cancelable: true }));
    await vi.advanceTimersByTimeAsync(0);
    expect(view.state.doc.toString()).toBe("Wir messen die Zeit. Die Messung lief lange. Daher ist der Wert klein.");
    expect(view.contentDOM.querySelector(".schreib-anmerkung")?.textContent).toBe("Daher");
    view.destroy();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });
});

describe("Wort verschieben (SW1)", () => {
  const T = "Ich habe gestern das Buch gelesen.";
  const wortMarke: SchreibMarke = { start: 9, end: 16, word: "gestern", art: "grammatik", frage: "Erst was, dann wann.", right: "", nach: 25 };
  let view: EditorView;
  let log: [string, boolean][];

  beforeEach(() => {
    vi.useFakeTimers();
    localStorage.clear();
    log = [];
    vi.mocked(invoke).mockImplementation(async (b: string, a?: unknown) => {
      const args = a as Record<string, unknown>;
      // The core keeps the finding while its sentence stays as it was.
      if (b === "schreiben_marken") return { marken: args.text === T ? [wortMarke] : [], wortliste: true };
      return standard(b, a as Parameters<typeof standard>[1]);
    });
    const st = coach("saetze", () => {}, undefined, undefined, undefined, undefined, (w, ja) => log.push([w, ja]));
    view = new EditorView({
      parent: document.body,
      state: EditorState.create({ doc: T, selection: { anchor: T.length }, extensions: [history(), st.erweiterung] }),
    });
  });
  afterEach(() => {
    view.destroy();
    document.body.innerHTML = "";
    vi.useRealTimers();
  });

  const taste = (key: string, code = key) => {
    const e = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
    view.contentDOM.dispatchEvent(e);
    return e.defaultPrevented;
  };
  const punkte = () => view.contentDOM.querySelectorAll(".schreib-punkt").length;

  it("a word in the wrong place gets two dots, not a mark; the jump and Ja move it in one step, Ctrl+Z brings it back", async () => {
    await vi.advanceTimersByTimeAsync(MARKEN_MS);
    expect(punkte()).toBe(2);
    expect(view.contentDOM.querySelector(".schreib-grammatik")).toBeNull();
    expect(taste("§", "Backquote")).toBe(true);
    await vi.advanceTimersByTimeAsync(0);
    expect(document.querySelector('[data-testid="schreib-tipp"]')?.textContent).toContain("Erst was, dann wann.");
    expect(taste(" ", "Space")).toBe(true);
    await vi.advanceTimersByTimeAsync(MARKEN_MS);
    expect(view.state.doc.toString()).toBe("Ich habe das Buch gestern gelesen.");
    expect(punkte()).toBe(0);
    // Counted for the log in normal writing, without „Überdenken“.
    expect(log).toEqual([["gestern", true]]);
    undo(view);
    expect(view.state.doc.toString()).toBe(T);
  });

  it("Nein leaves the text and does not offer the same move again", async () => {
    await vi.advanceTimersByTimeAsync(MARKEN_MS);
    taste("§", "Backquote");
    await vi.advanceTimersByTimeAsync(0);
    expect(taste("Escape")).toBe(true);
    // A click elsewhere asks the core again; it still has the finding.
    view.dispatch({ selection: { anchor: 0 } });
    await vi.advanceTimersByTimeAsync(MARKEN_MS * 3);
    expect(vi.mocked(invoke).mock.calls.filter((c) => c[0] === "schreiben_marken").length).toBeGreaterThan(2);
    expect(view.state.doc.toString()).toBe(T);
    expect(punkte()).toBe(0);
    expect(log).toEqual([["gestern", false]]);
  });
});
