// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { invoke } from "@tauri-apps/api/core";
import { coach, GRUEN_MS, MARKEN_MS, RUHE_MS } from "./coach";
// A stand-in for the core: two wrong words, the word at the cursor waits (as `lern_core::schreiben`).
const FALSCH = { dan: "dann", Stopuhr: "Stoppuhr", dahn: "dann" };
function kernMarken(text, cursor) {
    const out = [];
    for (const m of text.matchAll(/\p{L}+/gu)) {
        const start = m.index;
        const end = start + m[0].length;
        if (cursor !== null && cursor >= start && cursor <= end)
            continue;
        if (FALSCH[m[0]])
            out.push({ start, end, word: m[0], art: "wort", frage: "", right: FALSCH[m[0]] });
    }
    return out;
}
vi.mock("@tauri-apps/api/core", () => ({
    invoke: vi.fn(async (befehl, a) => {
        if (befehl === "schreiben_marken") {
            return { marken: kernMarken(String(a.text), a.cursor), wortliste: true };
        }
        if (befehl === "schreiben_sprung") {
            const ms = a.marken;
            const von = a.von;
            const vor = ms.filter((m) => m.end <= von);
            return vor.length ? vor[vor.length - 1] : ms.length ? (a.nochmal ? ms[ms.length - 1] : ms[0]) : null;
        }
        if (befehl === "schreiben_ki")
            return { gefragt: 0, kosten_usd: 0, fehler: null };
        if (befehl === "schreiben_eigenes_wort")
            return null;
        return null;
    }),
}));
const standardKern = vi.mocked(invoke).getMockImplementation();
describe("coach in the editor", () => {
    let view;
    let st;
    let gemeldet;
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
    let fehler;
    function oeffne(text, stufe = "woerter") {
        fehler = [];
        st = coach(stufe, (m) => (gemeldet = m), undefined, undefined, (f, r, v, l) => fehler.push([f, r, v, l]));
        const parent = document.createElement("div");
        document.body.appendChild(parent);
        // The browser's spelling on, as the note editor (SeitenEditor) has it.
        view = new EditorView({
            parent,
            state: EditorState.create({ doc: text, selection: { anchor: text.length }, extensions: [st.erweiterung, EditorView.contentAttributes.of({ spellcheck: "true" })] }),
        });
    }
    const zeit = (ms) => vi.advanceTimersByTimeAsync(ms);
    const text = () => view.state.doc.toString();
    const sel = () => [view.state.selection.main.from, view.state.selection.main.to];
    const rot = () => [...view.contentDOM.querySelectorAll(".schreib-falsch")].map((e) => e.textContent);
    const tipp = () => document.querySelector('[data-testid="schreib-tipp"]')?.textContent ?? null;
    function taste(key, code = key) {
        const e = new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true });
        view.contentDOM.dispatchEvent(e);
        return e.defaultPrevented;
    }
    /** Typing replaces the selection, as a key would. */
    function tippe(s) {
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
        vi.mocked(invoke).mockImplementation(async (befehl, args) => {
            const a = args;
            if (befehl === "schreiben_marken")
                return { marken: kernMarken(String(a.text), a.cursor), wortliste: true };
            if (befehl === "schreiben_ki")
                return { gefragt: runde++ === 0 ? 2 : 0, kosten_usd: 0, fehler: null };
            return null;
        });
        oeffne("Wir dan gehen.", "saetze");
        await zeit(MARKEN_MS);
        expect(kiAufrufe()).toHaveLength(0);
        await zeit(RUHE_MS);
        expect(kiAufrufe().map((c) => c[1])).toEqual([
            { text: "Wir dan gehen.", cursor: 14, idle: true, saetze: true, woerter: true },
            { text: "Wir dan gehen.", cursor: 14, idle: true, saetze: true, woerter: true },
        ]);
        const markenAnfragen = vi.mocked(invoke).mock.calls.filter((c) => c[0] === "schreiben_marken");
        expect(markenAnfragen.at(-1)[1]).toMatchObject({ saetze: true });
    });
    it("does not ask the AI with the words switched off in the stage Wörter, and not again after an error", async () => {
        localStorage.setItem("lern.schreiben.woerter-ki", "nein");
        oeffne("Wir dan gehen.", "woerter");
        await zeit(RUHE_MS + MARKEN_MS);
        expect(kiAufrufe()).toHaveLength(0);
        localStorage.removeItem("lern.schreiben.woerter-ki");
        vi.mocked(invoke).mockImplementation(async (befehl, args) => {
            const a = args;
            if (befehl === "schreiben_marken")
                return { marken: kernMarken(String(a.text), a.cursor), wortliste: true };
            if (befehl === "schreiben_ki")
                return { gefragt: 0, kosten_usd: 0, fehler: "Kein Schlüssel." };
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
        const worte = [];
        st = coach("woerter", (m) => (gemeldet = m), () => { }, () => { }, () => { }, (w) => worte.push(w));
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
});
