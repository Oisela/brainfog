// @vitest-environment happy-dom
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { history, historyKeymap, undo } from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, type Extension, type TransactionSpec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { afterEach, describe, expect, it } from "vitest";
import { formelAn, matheSyntax } from "./mathe";
import { enterSpec, entfalte, entfaltung, snippets, snippetSpec, stoppFeld, stoppSpec, suche, tabSpec } from "./snippet-motor";
import type { Snippet } from "./snippets";

// The engine by itself, with small lists of its own. What the real list does is in
// `snippets.test.ts`, the keys in the full editor are in `SeitenEditor.test.tsx`.

/** A state with the cursor at `|`, or from the first `|` to the second. */
function zustand(mit: string, ...mehr: Extension[]): EditorState {
  const [a, b, c] = mit.split("|");
  const s = EditorState.create({
    doc: a + b + (c ?? ""),
    selection: { anchor: a.length, head: c === undefined ? a.length : a.length + b.length },
    extensions: [
      history(),
      EditorState.allowMultipleSelections.of(true),
      markdown({ base: markdownLanguage, extensions: matheSyntax }),
      snippets(),
      ...mehr,
    ],
  });
  ensureSyntaxTree(s, s.doc.length, 1000);
  return s;
}

function dann(s: EditorState, spec: TransactionSpec | null): EditorState {
  expect(spec).not.toBeNull();
  return s.update(spec!).state;
}

function tippe(s: EditorState, text: string): EditorState {
  for (const z of text) s = s.update({ ...s.replaceSelection(z), userEvent: "input.type" }).state;
  return s;
}

function rueckgaengig(s: EditorState): EditorState {
  expect(undo({ state: s, dispatch: (tr) => (s = tr.state) })).toBe(true);
  return s;
}

/** The text with the cursor as `|`, a selection as `[…]`. */
function bild(s: EditorState): string {
  const { from, to } = s.selection.main;
  const d = s.doc.toString();
  return from === to ? d.slice(0, from) + "|" + d.slice(from) : `${d.slice(0, from)}[${d.slice(from, to)}]${d.slice(to)}`;
}

/** `\frac{|}{}` in a formula, with its stops open. */
function bruch(): EditorState {
  const s = zustand("$|$ Text");
  return dann(s, entfaltung(s, 1, 1, "\\frac{#1}{#2}#0"));
}

describe("suche", () => {
  const LISTE: Snippet[] = [
    { ausloeser: "ab", ersatz: "mathe-tab", modus: "mathe" },
    { ausloeser: "ab", ersatz: "mathe-auto", modus: "mathe", auto: true },
    { ausloeser: "ab", ersatz: "text-tab", modus: "text" },
  ];

  it("takes only snippets of the mode and the way they fire", () => {
    expect(suche(LISTE, "ab", "mathe", false)?.ersatz).toBe("mathe-tab");
    expect(suche(LISTE, "ab", "mathe", true)?.ersatz).toBe("mathe-auto");
    expect(suche(LISTE, "ab", "text", false)?.ersatz).toBe("text-tab");
    expect(suche(LISTE, "ab", "text", true)).toBeNull();
  });

  it("prefers the longest trigger wherever it stands, then the first in the list", () => {
    const kurz: Snippet = { ausloeser: "->", ersatz: "kurz", modus: "mathe" };
    const lang: Snippet = { ausloeser: "<->", ersatz: "lang", modus: "mathe" };
    const gleich: Snippet = { ausloeser: /<->$/, ersatz: "gleich", modus: "mathe" };
    expect(suche([kurz, lang, gleich], "a<->", "mathe", false)).toEqual({ laenge: 3, ersatz: "lang" });
    expect(suche([gleich, lang, kurz], "a<->", "mathe", false)).toEqual({ laenge: 3, ersatz: "gleich" });
  });

  it("fires a word only at the start of a word, a sign anywhere", () => {
    const liste: Snippet[] = [
      { ausloeser: "dv", ersatz: "wort", modus: "mathe" },
      { ausloeser: "@a", ersatz: "zeichen", modus: "mathe" },
    ];
    for (const vor of ["dv", "2dv", " dv", "{dv", "_dv"]) expect(suche(liste, vor, "mathe", false)?.ersatz, vor).toBe("wort");
    for (const vor of ["pdv", "Xdv", "\\dv", "dv ", "d"]) expect(suche(liste, vor, "mathe", false), vor).toBeNull();
    expect(suche(liste, "x@a", "mathe", false)?.ersatz).toBe("zeichen");
  });

  it("puts the groups of a RegExp into the text, a group that did not match as nothing", () => {
    const liste: Snippet[] = [{ ausloeser: /([a-z])(\d)(!)?$/, ersatz: "$2-$1-$1[$3][$9]", modus: "mathe" }];
    expect(suche(liste, "xy7", "mathe", false)).toEqual({ laenge: 2, ersatz: "7-y-y[][]" });
    expect(suche(liste, "7", "mathe", false)).toBeNull();
  });

  it("lets a function decide by itself", () => {
    const liste: Snippet[] = [
      { ausloeser: (vor) => (vor.endsWith("!") ? { laenge: vor.length, ersatz: vor.toUpperCase() } : null), modus: "text" },
    ];
    expect(suche(liste, "ab!", "text", false)).toEqual({ laenge: 3, ersatz: "AB!" });
    expect(suche(liste, "ab", "text", false)).toBeNull();
  });
});

describe("entfalte", () => {
  it.each([
    ["sorts by number, #0 last", "#0a#2b#1c", "abc", [[1, 2], [2, 1], [0, 0]]],
    ["keeps stops of one number in the order of the text", "#2a#1b#2c#1", "abc", [[1, 1], [1, 3], [2, 0], [2, 2], [0, 3]]],
    ["ends at the end without #0", "a#1b", "ab", [[1, 1], [0, 2]]],
    ["has one stop without any marker", "ab", "ab", [[0, 2]]],
    ["makes ## a #, not a marker", "##1#1##", "#1#", [[1, 2], [0, 3]]],
    ["keeps a # that marks nothing", "#a#", "#a#", [[0, 3]]],
  ])("%s", (_, ersatz, text, stopps) => {
    expect(entfalte(ersatz)).toEqual({ text, stopps: stopps.map(([nr, pos]) => ({ nr, pos })) });
  });
});

describe("the tab stops", () => {
  it("go forward and back and end at the last one", () => {
    let s = bruch();
    expect(bild(s)).toBe("$\\frac{|}{}$ Text");
    expect(stoppSpec(s, -1)).toBeNull();
    s = tippe(s, "ab");
    s = dann(s, stoppSpec(s, 1));
    expect(bild(s)).toBe("$\\frac{ab}{|}$ Text");
    expect(s.field(stoppFeld)?.jetzt).toBe(1);
    // Typing widened the empty stop: going back selects all of it.
    s = dann(s, stoppSpec(s, -1));
    expect(bild(s)).toBe("$\\frac{[ab]}{}$ Text");
    s = dann(s, stoppSpec(s, 1));
    s = tippe(s, "c");
    s = dann(s, stoppSpec(s, 1));
    expect(bild(s)).toBe("$\\frac{ab}{c}|$ Text");
    expect(s.field(stoppFeld)).toBeNull();
    expect(stoppSpec(s, 1)).toBeNull();
    expect(stoppSpec(s, -1)).toBeNull();
  });

  it("push #0 ahead of what is typed right before it", () => {
    let s = zustand("$|$");
    s = tippe(dann(s, entfaltung(s, 1, 1, "x#1#0")), "yz");
    expect(s.field(stoppFeld)?.liste).toEqual([
      { von: 2, bis: 4, punkt: false },
      { von: 4, bis: 4, punkt: true },
    ]);
  });

  it("go on with the outer snippet after an inner one", () => {
    let s = bruch();
    s = dann(s, entfaltung(s, 7, 7, "\\vb{#1}#0"));
    expect(bild(s)).toBe("$\\frac{\\vb{|}}{}$ Text");
    s = dann(s, stoppSpec(s, 1));
    expect(bild(s)).toBe("$\\frac{\\vb{}|}{}$ Text");
    s = dann(s, stoppSpec(s, 1));
    expect(bild(s)).toBe("$\\frac{\\vb{}}{|}$ Text");
    s = dann(s, stoppSpec(s, 1));
    expect(bild(s)).toBe("$\\frac{\\vb{}}{}|$ Text");
  });

  it("end when the cursor leaves them on either side, not at their edges", () => {
    const s = bruch();
    const nach = (anchor: number) => s.update({ selection: { anchor } }).state.field(stoppFeld);
    expect(nach(7)).not.toBeNull();
    expect(nach(10)).not.toBeNull();
    expect(nach(6)).toBeNull();
    expect(nach(11)).toBeNull();
  });

  it("end with a click, even inside", () => {
    const s = bruch();
    expect(s.update({ selection: { anchor: 9 }, userEvent: "select" }).state.field(stoppFeld)).not.toBeNull();
    expect(s.update({ selection: { anchor: 9 }, userEvent: "select.pointer" }).state.field(stoppFeld)).toBeNull();
  });

  it("end when Ctrl+Z takes the snippet back", () => {
    let s = tippe(zustand("$|$"), "//");
    s = rueckgaengig(dann(s, snippetSpec(s, true)));
    expect(bild(s)).toBe("$//|$");
    expect(s.field(stoppFeld)).toBeNull();
    // Tab leaves the formula, as if there had been no snippet.
    expect(bild(dann(s, tabSpec(s)))).toBe("$//$|");
  });

  it("stay when Ctrl+Z takes back what was typed in one", () => {
    const s = rueckgaengig(tippe(bruch(), "ab"));
    expect(bild(s)).toBe("$\\frac{|}{}$ Text");
    expect(bild(dann(s, stoppSpec(s, 1)))).toBe("$\\frac{}{|}$ Text");
  });

  it("keep the outer snippet when Ctrl+Z takes an inner one back", () => {
    let s = tippe(bruch(), "vb");
    s = rueckgaengig(dann(s, snippetSpec(s, false)));
    expect(bild(s)).toBe("$\\frac{vb|}{}$ Text");
    s = dann(s, tabSpec(s));
    expect(bild(s)).toBe("$\\frac{\\vb{|}}{}$ Text");
    s = dann(s, stoppSpec(s, 1));
    s = dann(s, stoppSpec(s, 1));
    expect(bild(s)).toBe("$\\frac{\\vb{}}{|}$ Text");
  });
});

describe("snippetSpec", () => {
  const LISTE: Snippet[] = [
    { ausloeser: "zz", ersatz: "M#1", modus: "mathe" },
    { ausloeser: "zz", ersatz: "T#1", modus: "text" },
  ];
  const nach = (mit: string) => {
    const s = zustand(mit);
    const spec = snippetSpec(s, false, LISTE);
    return spec && bild(s.update(spec).state);
  };

  it("takes the list of the place the cursor is in", () => {
    expect(nach("a zz| b")).toBe("a T| b");
    expect(nach("$a zz| b$")).toBe("$a M| b$");
    expect(nach("$$\nzz|\n$$")).toBe("$$\nM|\n$$");
  });

  it("does nothing in code", () => {
    expect(nach("`zz|`")).toBeNull();
    expect(nach("`$zz|$`")).toBeNull();
    expect(nach("```\nzz|\n```")).toBeNull();
    expect(nach("Absatz\n\n    zz|")).toBeNull();
    expect(nach("`a` zz|")).toBe("`a` T|");
  });

  it("does nothing with a selection or several cursors", () => {
    expect(nach("|zz|")).toBeNull();
    const s = zustand("zz zz|").update({
      selection: EditorSelection.create([EditorSelection.cursor(2), EditorSelection.cursor(5)], 1),
    }).state;
    expect(s.selection.ranges).toHaveLength(2);
    expect(snippetSpec(s, false, LISTE)).toBeNull();
  });

  it("looks for a trigger in the cursor's line only", () => {
    const s = zustand("a\nb|");
    expect(snippetSpec(s, false, [{ ausloeser: /a\s*b$/, ersatz: "x", modus: "text" }])).toBeNull();
  });
});

describe("tabSpec", () => {
  const nach = (mit: string) => {
    const s = zustand(mit);
    const spec = tabSpec(s);
    return spec && bild(s.update(spec).state);
  };

  it("makes a block of an empty $$ line only", () => {
    expect(nach("a\n\n$|$\n\nb")).toBe("a\n\n$$\n|\n$$\n\nb");
    expect(nach("a $|$")).toBeNull();
    expect(nach("$$|")).toBeNull();
  });

  it.each([
    ["$(a|)$", "$(a)|$"],
    ["$[a|]$", "$[a]|$"],
    ["$\\sqrt{a|}$", "$\\sqrt{a}|$"],
    ["$\\frac{a|}{b}$", "$\\frac{a}|{b}$"],
    ["$a|b$", "$ab$|"],
    ["$$\na|\n$$", "$$\na\n$$|"],
    ["$a|$ (b)", "$a$| (b)"],
    // Brackets that open after the cursor are not the ones it is in.
    ["$\\frac{a| + (b)}{c}$", "$\\frac{a + (b)}|{c}$"],
    ["$a| + f(x)$", "$a + f(x)$|"],
    // A half-open interval never closes its bracket.
    ["$\\frac{a| \\in [0,1[}{c}$", "$\\frac{a \\in [0,1[}|{c}$"],
  ])("leaves the bracket, then the formula: %j → %j", (mit, erwartet) => {
    expect(nach(mit)).toBe(erwartet);
  });

  it("expands first, then goes to the next stop, then leaves the bracket", () => {
    let s = tippe(bruch(), "vb");
    s = dann(s, tabSpec(s));
    expect(bild(s)).toBe("$\\frac{\\vb{|}}{}$ Text");
    s = dann(s, tabSpec(s));
    s = dann(s, tabSpec(s));
    expect(bild(s)).toBe("$\\frac{\\vb{}}{|}$ Text");
  });

  it("goes on from a selected stop, and leaves any other selection alone", () => {
    let s = tippe(bruch(), "a");
    s = dann(s, stoppSpec(s, 1));
    s = dann(s, stoppSpec(s, -1));
    expect(bild(s)).toBe("$\\frac{[a]}{}$ Text");
    expect(bild(dann(s, tabSpec(s)))).toBe("$\\frac{a}{|}$ Text");
    expect(tabSpec(zustand("$(|a|)$"))).toBeNull();
  });
});

describe("enterSpec", () => {
  const nach = (mit: string) => {
    const s = zustand(mit);
    const spec = enterSpec(s);
    return spec && bild(s.update(spec).state);
  };

  it("closes the $$ that opens a formula", () => {
    expect(nach("$$|")).toBe("$$\n|\n$$");
    expect(nach("a\n\n$$|\n\nb")).toBe("a\n\n$$\n|\n$$\n\nb");
  });

  it("leaves every other place alone", () => {
    for (const mit of ["$$\na\n$$|", "$$|\na\n$$", "$|$", "|$$", "$$| ", "a $$|", "Text|", "```\n$$|\n```", "|$$|"]) expect(nach(mit), mit).toBeNull();
  });

  it("keeps the formula of a list item in the list item", () => {
    expect(nach("- a\n\n  $$|")).toBe("- a\n\n  $$\n  |\n  $$");
    let s = zustand("- a\n\n  $$|");
    s = tippe(dann(s, enterSpec(s)), "x");
    ensureSyntaxTree(s, s.doc.length, 1000);
    expect(formelAn(s, s.selection.main.head)).toMatchObject({ art: "block", geschlossen: true });
  });
});

describe("the keys and the input handler", () => {
  let view: EditorView | null = null;
  afterEach(() => {
    view?.destroy();
    view = null;
  });

  function ansicht(s: EditorState): EditorView {
    view = new EditorView({ state: s, parent: document.body });
    return view;
  }

  const CODES: Record<string, number> = { Tab: 9, Enter: 13, Escape: 27, Backspace: 8, z: 90, y: 89 };
  function taste(v: EditorView, key: string, mehr: KeyboardEventInit = {}): boolean {
    const e = new KeyboardEvent("keydown", { key, ...mehr, bubbles: true, cancelable: true });
    // happy-dom leaves `keyCode` at 0; CodeMirror reads it.
    Object.defineProperty(e, "keyCode", { value: CODES[key] });
    v.contentDOM.dispatchEvent(e);
    return e.defaultPrevented;
  }

  it("Tab and Shift+Tab walk the stops, Escape drops them and keeps the text", () => {
    const v = ansicht(bruch());
    expect(taste(v, "Tab")).toBe(true);
    expect(bild(v.state)).toBe("$\\frac{}{|}$ Text");
    expect(taste(v, "Tab", { shiftKey: true })).toBe(true);
    expect(bild(v.state)).toBe("$\\frac{|}{}$ Text");
    expect(taste(v, "Escape")).toBe(true);
    expect(v.state.field(stoppFeld)).toBeNull();
    expect(bild(v.state)).toBe("$\\frac{|}{}$ Text");
    // Without stops Escape is free for whoever comes next.
    expect(taste(v, "Escape")).toBe(false);
  });

  /** Bracket closing and history around the engine, in the order of `SeitenEditor`. */
  function mitKlammern(): EditorView {
    return ansicht(zustand("$|$", closeBrackets(), keymap.of([...closeBracketsKeymap, ...historyKeymap])));
  }

  /** Types through the input handlers, as CodeMirror does; `⇥` is Tab, `⌫` Backspace. */
  function druecke(v: EditorView, eingabe: string) {
    for (const z of eingabe) {
      if (z === "⇥") taste(v, "Tab");
      else if (z === "⌫") taste(v, "Backspace");
      else {
        const { from, to } = v.state.selection.main;
        const einfuegen = () => v.state.update({ ...v.state.replaceSelection(z), userEvent: "input.type" });
        if (!v.state.facet(EditorView.inputHandler).some((h) => h(v, from, to, z, einfuegen))) v.dispatch(einfuegen());
      }
    }
  }

  // Backspace in an empty `{|}` takes both brackets: the stop goes on without them.
  it.each([
    ["int⇥a⇥⌫b⇥", "$\\int_{a}^b | \\,\\mathrm{d}$"],
    ["sum⇥a⇥⌫b⇥", "$\\sum_{a}^b |$"],
    ["//⌫b⇥", "$\\fracb{|}$"],
    ["//a⇥⌫b⇥", "$\\frac{a}b|$"],
  ])("does not skip a stop after Backspace took the brackets: %j", (eingabe, erwartet) => {
    const v = mitKlammern();
    druecke(v, eingabe);
    expect(bild(v.state)).toBe(erwartet);
  });

  it("keeps the way through the stops after Ctrl+Z and Ctrl+Y on that Backspace", () => {
    const v = mitKlammern();
    druecke(v, "int⇥a⇥⌫");
    expect(taste(v, "z", { ctrlKey: true })).toBe(true);
    expect(bild(v.state)).toBe("$\\int_{a}^{|}  \\,\\mathrm{d}$");
    expect(taste(v, "y", { ctrlKey: true })).toBe(true);
    expect(bild(v.state)).toBe("$\\int_{a}^|  \\,\\mathrm{d}$");
    druecke(v, "b⇥");
    expect(bild(v.state)).toBe("$\\int_{a}^b | \\,\\mathrm{d}$");
  });

  it("goes on with the outer snippet after Ctrl+Z and Ctrl+Y on an inner one", () => {
    const v = mitKlammern();
    druecke(v, "//vb⇥");
    taste(v, "z", { ctrlKey: true });
    expect(bild(v.state)).toBe("$\\frac{vb|}{}$");
    taste(v, "y", { ctrlKey: true });
    // CodeMirror puts the cursor behind what it brings back.
    expect(bild(v.state)).toBe("$\\frac{\\vb{}|}{}$");
    taste(v, "Tab");
    expect(bild(v.state)).toBe("$\\frac{\\vb{}}{|}$");
  });

  it("marks the stops that are filled and not current", () => {
    const v = ansicht(tippe(bruch(), "ab"));
    expect(v.dom.querySelector(".cm-tabstopp")).toBeNull();
    taste(v, "Tab");
    expect([...v.dom.querySelectorAll(".cm-tabstopp")].map((e) => e.textContent)).toEqual(["ab"]);
  });

  it("changes nothing in a page that is only read", () => {
    const tab = ansicht(zustand("mk|", EditorState.readOnly.of(true)));
    expect(taste(tab, "Tab")).toBe(false);
    expect(tab.state.doc.toString()).toBe("mk");
    tab.destroy();
    const enter = ansicht(zustand("$$|", EditorState.readOnly.of(true)));
    expect(taste(enter, "Enter")).toBe(false);
    expect(enter.state.doc.toString()).toBe("$$");
  });
});
