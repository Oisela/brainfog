import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { formelAn, imMatheModus, matheSyntax } from "./mathe";
function zustand(text) {
    const s = EditorState.create({ doc: text, extensions: markdown({ base: markdownLanguage, extensions: matheSyntax }) });
    ensureSyntaxTree(s, s.doc.length, 1000);
    return s;
}
/** `|` marks the position asked about. */
function mathe(mit) {
    const pos = mit.indexOf("|");
    return imMatheModus(zustand(mit.replace("|", "")), pos);
}
describe("math mode", () => {
    it.each([
        ["Text $x|$ mehr", true],
        ["Text $|x$ mehr", true],
        ["Text $x$| mehr", false],
        ["|Text $x$", false],
        ["$\\frac{a}{b|}$", true],
        ["kostet $5 und $|6", false],
        ["kostet $5| und $6", false],
        ["Leer $ x|$", false],
        ["`$x|$` ist Code", false],
        ["```\n$x|$\n```", false],
        ["$$\na = |b\n$$", true],
        ["$$\na = b\n$$|", false],
        ["Satz\n$$\nx|\n$$\nweiter", true],
        ["Mitten $$x|$$ im Satz", true],
        ["> $$\n> x|\n> $$", true],
        ["$$\nwird getippt|", true],
        ["$$\nwird getippt\n\nText|", false],
        ["\\$x|$ ist kein Anfang", false],
        ["$a*b|*c$ ist keine Betonung", true],
    ])("%j → %s", (text, erwartet) => {
        expect(mathe(text)).toBe(erwartet);
    });
    it("knows the kind of formula and its inside", () => {
        const s = zustand("A $x$ B $$y$$\n\n$$\nz\n$$");
        expect(formelAn(s, 3)).toMatchObject({ art: "inline", von: 2, bis: 5, innenVon: 3, innenBis: 4 });
        expect(formelAn(s, 10)).toMatchObject({ art: "anzeige", innenVon: 10, innenBis: 11 });
        expect(formelAn(s, 18)).toMatchObject({ art: "block", von: 15, geschlossen: true, innenVon: 17, innenBis: 20 });
    });
    it("calls a block still being typed open", () => {
        const s = zustand("$$\nx");
        expect(formelAn(s, 4)).toMatchObject({ art: "block", geschlossen: false, innenBis: 4 });
    });
});
