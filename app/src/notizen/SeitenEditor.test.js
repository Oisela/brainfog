import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act, createRef } from "react";
import { createRoot } from "react-dom/client";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptCompletion, currentCompletions, startCompletion } from "@codemirror/autocomplete";
import { vorschlagSteuerung } from "./editor/vorschlaege";
import SeitenEditor from "./SeitenEditor";
// The real editor of a note page, with every extension it has and the suggestions' compartment
// filled as `Seite` fills it. Keys go in as DOM key events, so the keymaps meet in their real
// order; typed characters go through the input handlers one by one, as CodeMirror does with
// what the browser typed. The unit tests of `snippet-motor.ts` call its functions directly and
// would not see a keymap or input handler that comes first.
let wurzel = null;
let ort = null;
afterEach(() => {
    act(() => wurzel?.unmount());
    ort?.remove();
    wurzel = null;
    ort = null;
});
function editor(anfang, ziele = []) {
    ort = document.createElement("div");
    document.body.appendChild(ort);
    wurzel = createRoot(ort);
    const griff = createRef();
    const erweiterungen = [vorschlagSteuerung().erweiterung];
    act(() => wurzel.render(_jsx(SeitenEditor, { anfang: anfang, eigeneId: "01JF0000000000000000000000", bereich: "Text", ziele: () => ziele, onAendern: () => { }, onSpeichern: () => { }, erweiterungen: erweiterungen, griff: griff })));
    const view = griff.current.ansicht();
    // Not focused: happy-dom answers CodeMirror's DOM selection with a nested update.
    view.dispatch({ selection: { anchor: anfang.length } });
    return view;
}
/** One character after the other, through the input handlers as CodeMirror runs them for typed text. */
function tippe(view, text) {
    for (const z of text) {
        const { from, to } = view.state.selection.main;
        const einfuegen = () => view.state.update({ changes: { from, to, insert: z }, selection: { anchor: from + z.length }, userEvent: "input.type" });
        if (!view.state.facet(EditorView.inputHandler).some((h) => h(view, from, to, z, einfuegen)))
            view.dispatch(einfuegen());
    }
}
const CODES = { Tab: 9, Escape: 27, Enter: 13 };
/** A key press on the editor; `true` if the editor took it (the browser would not move the focus). */
function taste(view, key) {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    // happy-dom leaves `keyCode` at 0; CodeMirror reads it for Tab and Escape.
    Object.defineProperty(e, "keyCode", { value: CODES[key] ?? 0 });
    view.contentDOM.dispatchEvent(e);
    return e.defaultPrevented;
}
/** Text and `|` for the cursor. */
function mitCursor(view) {
    const d = view.state.doc.toString();
    const h = view.state.selection.main.head;
    return d.slice(0, h) + "|" + d.slice(h);
}
describe("snippets in the editor of a note page", () => {
    it("opens a formula with mk and Tab and expands in it", () => {
        const v = editor("## Energie\n\n");
        tippe(v, "mk");
        expect(taste(v, "Tab")).toBe(true);
        tippe(v, "@a x/");
        tippe(v, "y");
        taste(v, "Tab");
        expect(mitCursor(v)).toBe("## Energie\n\n$\\alpha \\frac{x}{y}|$");
        tippe(v, " + dv");
        taste(v, "Tab");
        tippe(v, "f");
        taste(v, "Tab");
        tippe(v, "x");
        taste(v, "Tab");
        expect(mitCursor(v)).toBe("## Energie\n\n$\\alpha \\frac{x}{y} + \\dv{f}{x}|$");
        // Out of the formula, then on with the text.
        taste(v, "Tab");
        tippe(v, " und");
        expect(mitCursor(v)).toBe("## Energie\n\n$\\alpha \\frac{x}{y} + \\dv{f}{x}$ und|");
    });
    it("closes a typed $ and is in math mode at once", () => {
        const v = editor("Es gilt ");
        tippe(v, "$");
        expect(mitCursor(v)).toBe("Es gilt $|$");
        tippe(v, "@a x/");
        expect(mitCursor(v)).toBe("Es gilt $\\alpha \\frac{x}{|}$");
    });
    it("lets lr( reach its snippet before auto-closing", () => {
        const v = editor("Es gilt ");
        tippe(v, "$lr(");
        expect(mitCursor(v)).toBe("Es gilt $\\left( | \\right)$");
    });
    it("closes $$ on its own line with Enter", () => {
        const v = editor("Davor\n\n");
        tippe(v, "dm");
        taste(v, "Tab");
        tippe(v, "a = b");
        expect(mitCursor(v)).toBe("Davor\n\n$$\na = b|\n$$");
    });
});
describe("Tab in the editor of a note page", () => {
    it("indents and keeps the focus, one press after the other", () => {
        const v = editor("Wort");
        expect(taste(v, "Tab")).toBe(true);
        expect(taste(v, "Tab")).toBe(true);
        expect(v.state.doc.toString()).toBe("    Wort");
    });
    it("lets the focus go with Escape and then Tab", () => {
        const v = editor("Wort");
        taste(v, "Escape");
        expect(taste(v, "Tab")).toBe(false);
        expect(v.state.doc.toString()).toBe("Wort");
    });
    it("does not expand in a line of four spaces: that is a code block in Markdown", () => {
        // What made the snippets look broken in live mode: the line had been indented.
        const v = editor("Absatz\n\n    ");
        tippe(v, "mk");
        taste(v, "Tab");
        expect(v.state.doc.toString()).toBe("Absatz\n\n      mk");
    });
});
describe("[[ link completion", () => {
    const GAUSS = {
        id: "01M7DJM3T4N2NVTBJAMWN5P507",
        link: "01M7DJM3T4N2NVTBJAMWN5P507-gausssches-gesetz",
        art: "notiz",
        titel: "Gaußsches Gesetz",
        aussage: null,
        fach: null,
        thema: null,
    };
    it("completes [[Gau typed slowly without leftover characters", async () => {
        const v = editor("Text", [GAUSS]);
        tippe(v, " [[G");
        await new Promise((r) => setTimeout(r, 150));
        tippe(v, "a");
        await new Promise((r) => setTimeout(r, 150));
        tippe(v, "u");
        await new Promise((r) => setTimeout(r, 150));
        expect(taste(v, "Enter")).toBe(true);
        expect(v.state.doc.toString()).toBe("Text [[01M7DJM3T4N2NVTBJAMWN5P507-gausssches-gesetz|Gaußsches Gesetz]]");
    });
    it("completes [[G followed by au without waiting and keeps trailing text after ]]", async () => {
        const v = editor(" davor  danach", [GAUSS]);
        v.dispatch({ selection: { anchor: 7 } });
        tippe(v, "[[G");
        startCompletion(v);
        // The list opens when the source has answered, however long the machine takes; CodeMirror
        // takes the choice only once it was open for its interactionDelay (75 ms). Then "au" at once.
        await vi.waitFor(() => expect(currentCompletions(v.state)).not.toHaveLength(0));
        await new Promise((r) => setTimeout(r, 100));
        tippe(v, "au");
        expect(acceptCompletion(v)).toBe(true);
        expect(v.state.doc.toString()).toBe(" davor [[01M7DJM3T4N2NVTBJAMWN5P507-gausssches-gesetz|Gaußsches Gesetz]] danach");
    });
    it("completes [[Gau typed fast then accepted", async () => {
        const v = editor("Text", [GAUSS]);
        tippe(v, " [[Gau");
        startCompletion(v);
        await new Promise((r) => setTimeout(r, 150));
        expect(acceptCompletion(v)).toBe(true);
        expect(v.state.doc.toString()).toBe("Text [[01M7DJM3T4N2NVTBJAMWN5P507-gausssches-gesetz|Gaußsches Gesetz]]");
    });
    it("ignores stale apply bounds and replaces through cursor and trailing ]]", async () => {
        const v = editor(" davor [[G]] danach", [GAUSS]);
        v.dispatch({ selection: { anchor: 10 } });
        startCompletion(v);
        await new Promise((r) => setTimeout(r, 150));
        const treffer = currentCompletions(v.state).find((c) => c.label === "Gaußsches Gesetz");
        expect(treffer).toBeTruthy();
        tippe(v, "au");
        expect(typeof treffer.apply).toBe("function");
        treffer.apply(v, treffer, 9, 10);
        expect(v.state.doc.toString()).toBe(" davor [[01M7DJM3T4N2NVTBJAMWN5P507-gausssches-gesetz|Gaußsches Gesetz]] danach");
    });
});
