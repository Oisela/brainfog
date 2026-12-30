// @vitest-environment happy-dom
import { history, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it, vi } from "vitest";
import type { BildLader } from "../../bild/bild";
import { popupInhalt } from "./formel-popup";
import { fokusWechsel, liveFeld, liveOptionen, schreibtFeld, verweisAn } from "./live-vorschau";
import { matheSyntax } from "./mathe";

const ID = "01JF0000000000000000000000";

/** A state with the cursor at `|` (or at the start). */
function zustand(mit: string, titel: Record<string, string> = {}, bildLader?: BildLader): EditorState {
  const pos = Math.max(0, mit.indexOf("|"));
  const s = EditorState.create({
    doc: mit.replace("|", ""),
    selection: { anchor: pos },
    extensions: [
      history(),
      markdown({ base: markdownLanguage, extensions: matheSyntax }),
      liveOptionen.of({ titelVon: (id) => titel[id], onLink: () => {}, bildLader }),
      liveFeld,
    ],
  });
  ensureSyntaxTree(s, s.doc.length, 1000);
  // A fresh field after the full parse, as the editor has it once the parser is through.
  return s.update({ selection: s.selection }).state;
}

/** What is replaced, as the source text of each replacement; widgets show what they draw. */
function ersetzt(s: EditorState): string[] {
  const out: string[] = [];
  s.field(liveFeld).ersetzt.between(0, s.doc.length, (von, bis, d) => {
    const w = d.spec.widget as { quelle?: string; text?: string; pfad?: string; block?: boolean } | undefined;
    const was =
      w?.quelle !== undefined
        ? (w.block ? "Block " : "Formel ") + w.quelle
        : w?.pfad !== undefined
          ? `Bild ${w.pfad}`
          : w?.text !== undefined
            ? `Link ${w.text}`
            : w
              ? "•"
              : "weg";
    out.push(`${was} = ${JSON.stringify(s.sliceDoc(von, bis))}`);
  });
  return out;
}

function zeilenKlassen(s: EditorState): string[] {
  const out: string[] = [];
  s.field(liveFeld).deko.between(0, s.doc.length, (von, _bis, d) => {
    if (d.spec.class && d.startSide < 0 && !d.spec.widget) out.push(`${s.doc.lineAt(von).number}:${d.spec.class}`);
  });
  return out;
}

describe("live preview", () => {
  it("renders a formula outside the cursor line, and keeps the cursor line as source", () => {
    expect(ersetzt(zustand("|Erste Zeile\nEs gilt $E = mc^2$."))).toEqual(["Formel E = mc^2 = \"$E = mc^2$\""]);
    expect(ersetzt(zustand("Erste Zeile\nEs gilt $E = |mc^2$."))).toEqual([]);
    // The cursor at the very end of the line still counts as on it.
    expect(ersetzt(zustand("Erste Zeile\nEs gilt $E$|"))).toEqual([]);
  });

  it("turns a $$ block of its own lines into one block, shown as source when any of its lines is touched", () => {
    const text = "Davor\n\n$$\n\\dv{x}{t}\n$$\n\nDanach";
    expect(ersetzt(zustand("|" + text))).toEqual(['Block \\dv{x}{t} = "$$\\n\\\\dv{x}{t}\\n$$"']);
    expect(ersetzt(zustand(text.replace("\\dv", "|\\dv")))).toEqual([]);
    expect(ersetzt(zustand(text.replace("$$\n\nDanach", "$$|\n\nDanach")))).toEqual([]);
    expect(ersetzt(zustand(text.replace("Danach", "Dan|ach")))).toHaveLength(1);
  });

  it("leaves a formula inside a sentence or quote in its line", () => {
    expect(ersetzt(zustand("|x\nText $$a$$ Text"))).toEqual(['Formel a = "$$a$$"']);
    const w = zustand("|x\n\n> $$\n> a\n> $$").field(liveFeld).ersetzt;
    let block = true;
    w.between(0, 100, (_v, _b, d) => {
      block = !!d.spec.block;
    });
    expect(block).toBe(false);
  });

  it("leaves an empty, broken or unclosed formula and code alone", () => {
    expect(ersetzt(zustand("|x\n`$a$` und $ a$ und $5 und $6"))).toEqual(['weg = "`"', 'weg = "`"']);
    expect(ersetzt(zustand("|x\n\n$$\na = b"))).toEqual([]);
    expect(ersetzt(zustand("|x\n\n```\n$a$ **b**\n```"))).toEqual([]);
  });

  it("shows a link as its title, or the title of its target", () => {
    expect(ersetzt(zustand(`|x\nSiehe [[${ID}-bloch|Bloch-Welle]].`))).toEqual([`Link Bloch-Welle = "[[${ID}-bloch|Bloch-Welle]]"`]);
    expect(ersetzt(zustand(`|x\nSiehe [[${ID}]].`, { [ID]: "Bloch" }))).toEqual([`Link Bloch = "[[${ID}]]"`]);
    expect(ersetzt(zustand(`x\nSiehe [[${ID}|B]]|.`))).toEqual([]);
  });

  it("hides the marks of headings, emphasis, highlights, quotes, lists and inline code", () => {
    const s = zustand("|x\n# Titel\n**fett** und *kursiv* und ==neu==\n> Zitat\n- Punkt\n`code`");
    expect(ersetzt(s)).toEqual([
      'weg = "# "',
      'weg = "**"',
      'weg = "**"',
      'weg = "*"',
      'weg = "*"',
      'weg = "=="',
      'weg = "=="',
      'weg = "> "',
      '• = "-"',
      'weg = "`"',
      'weg = "`"',
    ]);
    expect(zeilenKlassen(s)).toEqual(["1:cm-quelle", "2:cm-h cm-h1", "4:cm-zitat"]);
  });

  it("keeps the size of a heading on the cursor line, with its marks", () => {
    const s = zustand("# Ti|tel\nText");
    expect(ersetzt(s)).toEqual([]);
    // The same heading classes as without the cursor, only the quiet ground is added.
    expect(zeilenKlassen(s)).toEqual(["1:cm-quelle", "1:cm-h cm-h1"]);
  });

  it("styles every text line of a multi-line setext heading consistently", () => {
    const h2 = zustand("|x\n\nDer Titel\nund der Rest vom Satz\n---");
    expect(zeilenKlassen(h2)).toEqual(["1:cm-quelle", "3:cm-h cm-h2", "4:cm-h cm-h2 cm-h-fort"]);
    expect(ersetzt(h2)).toEqual(['weg = "---"']);

    const h1 = zustand("|x\n\nHaupttitel\nFortsetzung\n===");
    expect(zeilenKlassen(h1)).toEqual(["1:cm-quelle", "3:cm-h cm-h1", "4:cm-h cm-h1 cm-h-fort"]);
    expect(ersetzt(h1)).toEqual(['weg = "==="']);
  });

  it("does not jump the preceding paragraph to heading size while typing - or = below it", () => {
    expect(zeilenKlassen(zustand("Ein Satz\n-|"))).toEqual(["2:cm-quelle"]);
    expect(zeilenKlassen(zustand("Ein Satz\n--|"))).toEqual(["2:cm-quelle"]);
    expect(zeilenKlassen(zustand("Ein Satz\n=|"))).toEqual(["2:cm-quelle"]);
    expect(zeilenKlassen(zustand("Ein Satz\n==|"))).toEqual(["2:cm-quelle"]);
    expect(zeilenKlassen(zustand("Ein Satz\n- |"))).toEqual(["2:cm-quelle"]);
  });

  it("shows every line of a selection as source", () => {
    const s = zustand("$a$\n$b$\n$c$").update({ selection: { anchor: 0, head: 5 } }).state;
    expect(ersetzt(s)).toEqual(['Formel c = "$c$"']);
  });

  it("is plain text for undo: Ctrl+Z after typing restores the text and the widgets", () => {
    let s = zustand("|x\n$a$");
    s = s.update({ changes: { from: 0, insert: "y" }, selection: { anchor: 1 } }).state;
    expect(ersetzt(s)).toHaveLength(1);
    undo({ state: s, dispatch: (tr) => (s = tr.state) });
    expect(s.doc.toString()).toBe("x\n$a$");
    expect(ersetzt(s)).toHaveLength(1);
  });

  it("shows no source while the writer is not in the text, and the cursor's line once he is", () => {
    const aus = EditorState.create({
      doc: "Es gilt $E$.",
      extensions: [markdown({ base: markdownLanguage, extensions: matheSyntax }), schreibtFeld.init(() => false), liveFeld],
    });
    ensureSyntaxTree(aus, aus.doc.length, 1000);
    const ohne = aus.update({ selection: aus.selection }).state;
    expect(ersetzt(ohne)).toEqual(['Formel E = "$E$"']);
    expect(zeilenKlassen(ohne)).toEqual([]);
    const drin = ohne.update({ effects: fokusWechsel.of(true) }).state;
    expect(ersetzt(drin)).toEqual([]);
    expect(zeilenKlassen(drin)).toEqual(["1:cm-quelle"]);
    expect(ersetzt(drin.update({ effects: fokusWechsel.of(false) }).state)).toHaveLength(1);
  });

  it("finds the link under the cursor for Ctrl+Enter", () => {
    const s = zustand(`Siehe [[${ID}-bloch|Bloch]] dort`);
    expect(verweisAn(s, 8)).toBe(ID);
    expect(verweisAn(s, 2)).toBeNull();
  });

  it("renders an image widget for ![alt](anhang/…) only when a bildLader is given and cursor is off the line", async () => {
    const doc = "Text|\n\n![a](anhang/x.svg)";
    expect(ersetzt(zustand(doc))).toEqual([]);

    const lader = vi.fn(async () => new TextEncoder().encode("<svg/>").buffer);
    const mit = zustand(doc, {}, lader);
    expect(ersetzt(mit)).toEqual(['Bild anhang/x.svg = "![a](anhang/x.svg)"']);
    expect(ersetzt(zustand("Text\n\n![a|](anhang/x.svg)", {}, lader))).toEqual([]);

    // Render widget DOM and check that it loads via bildLader
    let dom: HTMLElement | null = null;
    mit.field(liveFeld).deko.between(0, mit.doc.length, (_von, _bis, d) => {
      if (d.spec.widget && "pfad" in d.spec.widget) {
        dom = d.spec.widget.toDOM({} as never);
      }
    });
    expect(dom).not.toBeNull();
    expect(lader).toHaveBeenCalledWith("anhang/x.svg");
    await Promise.resolve();
    expect((dom as unknown as HTMLElement).querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
  });
});

describe("formula popup", () => {
  it("shows the formula under the cursor and KaTeX's error", () => {
    expect(popupInhalt(zustand("Text $\\frac{a}{b}|$"))).toMatchObject({ quelle: "\\frac{a}{b}", anzeige: false, fehler: null });
    expect(popupInhalt(zustand("Text $\\frac{a}{b|$"))?.fehler).toMatch(/expected '}'/);
    expect(popupInhalt(zustand("$$\n\\dv{x}{t}|\n$$"))).toMatchObject({ anzeige: true, fehler: null, pos: 15 });
    expect(popupInhalt(zustand("Text| $a$"))).toBeNull();
  });
});
