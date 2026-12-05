import { history, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { matheSyntax } from "./mathe";
import { entfalte, enterSpec, snippetSpec, stoppFeld, stoppSpec, suche, tabSpec } from "./snippet-motor";
import { SNIPPETS, zaehlerVor } from "./snippets";
/** A state with the cursor at `|`. */
function zustand(mit) {
    const pos = mit.indexOf("|");
    const s = EditorState.create({
        doc: mit.replace("|", ""),
        selection: { anchor: pos },
        extensions: [history(), markdown({ base: markdownLanguage, extensions: matheSyntax }), stoppFeld],
    });
    ensureSyntaxTree(s, s.doc.length, 1000);
    return s;
}
function anwenden(s, spec) {
    return spec ? s.update(spec).state : s;
}
/** Types like the editor does: each character, then the auto snippet it completes. `⇥` is Tab, `⇤` Shift+Tab, `⏎` Enter. */
function tippe(s, eingabe) {
    for (const z of eingabe) {
        if (z === "⇥")
            s = anwenden(s, tabSpec(s));
        else if (z === "⇤")
            s = anwenden(s, stoppSpec(s, -1));
        else if (z === "⏎")
            s = anwenden(s, enterSpec(s) ?? { changes: { from: s.selection.main.head, insert: "\n" }, selection: { anchor: s.selection.main.head + 1 } });
        else {
            const pos = s.selection.main.head;
            s = s.update({ changes: { from: pos, to: s.selection.main.to, insert: z }, selection: { anchor: pos + 1 }, userEvent: "input.type" }).state;
            s = anwenden(s, snippetSpec(s, true));
        }
    }
    return s;
}
function mitCursor(s) {
    const { from, to } = s.selection.main;
    const d = s.doc.toString();
    return from === to ? d.slice(0, from) + "|" + d.slice(from) : d.slice(0, from) + "[" + d.slice(from, to) + "]" + d.slice(to);
}
describe("snippets", () => {
    it.each([
        // Greek letters and operators, typed inside a formula.
        ["$|$", "@a", "$\\alpha|$"],
        ["$|$", "@G", "$\\Gamma|$"],
        ["$|$", "@ve", "$\\varepsilon|$"],
        ["$|$", "a->b", "$a\\to b|$"],
        ["$|$", "a<=b", "$a\\leq b|$"],
        ["$|$", "a<=>b", "$a\\iff b|$"],
        ["$|$", "a<->b", "$a\\leftrightarrow b|$"],
        ["$|$", "a**b", "$a\\cdot b|$"],
        ["$|$", "x^-", "$x^{-|}$"],
        // Fractions.
        ["$|$", "x/", "$\\frac{x}{|}$"],
        ["$|$", "x/y⇥", "$\\frac{x}{y}|$"],
        ["$|$", "(a+b)/", "$\\frac{a+b}{|}$"],
        ["$|$", "x_1^2/", "$\\frac{x_1^2}{|}$"],
        ["$|$", "2\\pi/", "$\\frac{2\\pi}{|}$"],
        ["$|$", "f(x)/", "$\\frac{f(x)}{|}$"],
        ["$|$", "//", "$\\frac{|}{}$"],
        ["$|$", "//a⇥b⇥", "$\\frac{a}{b}|$"],
        // Exponents and indices with more than one character.
        ["$|$", "x^2", "$x^2|$"],
        ["$|$", "x^12", "$x^{12|}$"],
        ["$|$", "x^123⇥+", "$x^{123}+|$"],
        ["$|$", "e^ikx", "$e^{ikx|}$"],
        ["$|$", "x_ij⇥", "$x_{ij}|$"],
        ["$|$", "x^2y", "$x^2y|$"],
        // Tab snippets.
        ["$|$", "dv⇥f⇥t⇥", "$\\dv{f}{t}|$"],
        ["$|$", "pdv⇥", "$\\pdv{|}{}$"],
        ["$|$", "vb⇥r", "$\\vb{r|}$"],
        ["$|$", "ket⇥\\psi⇥", "$\\ket{\\psi}|$"],
        ["$|$", "braket⇥a⇥b⇥", "$\\braket{a}{b}|$"],
        ["$|$", "abs⇥", "$\\abs{|}$"],
        ["$|$", "alpha⇥", "$\\alpha|$"],
        ["$|$", "sin⇥", "$\\sin|$"],
        ["$|$", "pmat⇥", "$\\begin{pmatrix} | &  \\\\  &  \\end{pmatrix}$"],
        ["$|$", "pmat⇥1⇥2⇥3⇥4⇥", "$\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}|$"],
        ["$|$", "sqrt⇥x⇥", "$\\sqrt{x}|$"],
        // Snippets inside snippets: the outer one goes on afterwards.
        ["$|$", "//@a⇥b", "$\\frac{\\alpha}{b|}$"],
        ["$|$", "//vb⇥r⇥⇥b⇥", "$\\frac{\\vb{r}}{b}|$"],
        // Shift+Tab goes back.
        ["$|$", "//a⇥⇤", "$\\frac{[a]}{}$"],
        // Words only at the start of a word, and not after a backslash: Tab just leaves the formula.
        ["$|$", "\\pdv⇥", "$\\pdv$|"],
        ["$|$", "xdv⇥", "$xdv$|"],
        // Tab leaves brackets, then the formula.
        ["$\\sqrt{x|}$", "⇥", "$\\sqrt{x}|$"],
        ["$\\sqrt{x}|$", "⇥", "$\\sqrt{x}$|"],
        // Opening formulas, in text only.
        ["Text |", "mk⇥x", "Text $x|$"],
        ["Text |", "mk⇥x⇥ weiter", "Text $x$ weiter|"],
        ["|", "dm⇥a", "$$\na|\n$$"],
        ["$|$", "⇥", "$$\n|\n$$"],
        ["$$|", "⏎x", "$$\nx|\n$$"],
        // Nothing in plain text or code.
        ["Text |", "@a x/y a->b", "Text @a x/y a->b|"],
        ["`|`", "@a", "`@a|`"],
        ["```\n$|$\n```", "@a", "```\n$@a|$\n```"],
        ["Text |", "sin⇥", "Text sin|"],
    ])("%j + %j → %j", (start, eingabe, erwartet) => {
        expect(mitCursor(tippe(zustand(start), eingabe))).toBe(erwartet);
    });
    it("takes only the expansion back with Ctrl+Z", () => {
        const s = tippe(zustand("$|$"), "@a");
        expect(s.doc.toString()).toBe("$\\alpha$");
        let zurueck = s;
        undo({ state: zurueck, dispatch: (tr) => (zurueck = tr.state) });
        expect(zurueck.doc.toString()).toBe("$@a$");
    });
    it("ends the tab stops at the last stop and when the cursor leaves", () => {
        let s = tippe(zustand("$|$ Text"), "//");
        expect(s.field(stoppFeld)).not.toBeNull();
        s = s.update({ selection: { anchor: s.doc.length } }).state;
        expect(s.field(stoppFeld)).toBeNull();
        s = tippe(zustand("$|$"), "//⇥⇥");
        expect(s.field(stoppFeld)).toBeNull();
    });
    it("leaves Tab alone where nothing is to do", () => {
        expect(tabSpec(zustand("Text |"))).toBeNull();
        expect(tabSpec(zustand("- Punkt|"))).toBeNull();
    });
});
describe("the parts of the engine", () => {
    it("parses stops in the order Tab visits them", () => {
        expect(entfalte("\\frac{#2}{#1}#0")).toEqual({
            text: "\\frac{}{}",
            stopps: [
                { nr: 1, pos: 8 },
                { nr: 2, pos: 6 },
                { nr: 0, pos: 9 },
            ],
        });
        expect(entfalte("a##b#1")).toEqual({ text: "a#b", stopps: [{ nr: 1, pos: 3 }, { nr: 0, pos: 3 }] });
    });
    it("prefers the longest trigger", () => {
        expect(suche(SNIPPETS, "a<-", "mathe", true)).toBeNull();
        expect(suche(SNIPPETS, "a<->", "mathe", true)).toEqual({ laenge: 3, ersatz: "\\leftrightarrow " });
        expect(suche(SNIPPETS, "braket", "mathe", false)?.ersatz).toBe("\\braket{#1}{#2}#0");
    });
    it.each([
        ["x", "x"],
        ["a+x_1", "x_1"],
        ["\\vb{r}", "\\vb{r}"],
        ["3(a+b)", "a+b"],
        ["\\left(a\\right)", "\\left(a\\right)"],
        ["a+f(x)", "f(x)"],
        ["a ", null],
    ])("divides %j by %j", (vor, zaehler) => {
        expect(zaehlerVor(vor)?.zaehler ?? null).toBe(zaehler);
    });
});
