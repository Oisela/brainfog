import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import type { Extension } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { tags } from "@lezer/highlight";
import { formelTag } from "./mathe";

/** Weight and slant from the syntax; sizes come from the line classes of the live preview. */
const schrift = HighlightStyle.define([
  { tag: [tags.heading1, tags.heading2, tags.heading3, tags.heading4, tags.heading5, tags.heading6], fontWeight: "600" },
  { tag: tags.strong, fontWeight: "600" },
  { tag: tags.emphasis, fontStyle: "italic" },
  { tag: tags.strikethrough, textDecoration: "line-through" },
  { tag: [tags.link, tags.url], color: "var(--accent)" },
  { tag: tags.monospace, fontFamily: "var(--mono)", fontSize: "0.9em" },
  { tag: tags.quote, color: "var(--muted)" },
  { tag: [tags.processingInstruction, tags.contentSeparator], color: "var(--muted)" },
  // Formula source looks like code among the prose, so the eye finds the words.
  { tag: formelTag, fontFamily: "var(--mono)", fontSize: "0.88em", color: "var(--accent)" },
]);

/**
 * No own scroll bar: the page (or the card field) around the editor scrolls, so title,
 * properties and text move as one sheet. Reading font, sizes only from the type scale.
 */
const thema = EditorView.theme({
  "&": { backgroundColor: "transparent", color: "var(--ink)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": {
    fontFamily: "var(--lesefont)",
    fontSize: "var(--lesetext)",
    lineHeight: "1.6",
    overflow: "visible",
  },
  ".cm-content": { padding: "var(--s3) var(--s4)", caretColor: "var(--ink)" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--ink)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": {
    backgroundColor: "var(--accent-soft)",
  },
  ".cm-placeholder": { color: "var(--muted)" },
  ".cm-verweis-ziel": { fontFamily: "var(--mono)", fontSize: "0.62em", color: "var(--muted)" },

  // Live preview.
  ".cm-h": { fontWeight: "600", lineHeight: "1.3" },
  ".cm-h1": { fontSize: "var(--t-titel)" },
  ".cm-h2": { fontSize: "var(--t-xl)" },
  ".cm-h3": { fontSize: "var(--t-l)" },
  ".cm-h1:not(.cm-h-fort)": { paddingTop: "var(--s4) !important" },
  ".cm-h2:not(.cm-h-fort)": { paddingTop: "var(--s3) !important" },
  ".cm-h3:not(.cm-h-fort)": { paddingTop: "var(--s2) !important" },
  ".cm-h4, .cm-h5, .cm-h6": { fontFamily: "var(--sans)" },
  // The hidden `## ` leaves CodeMirror's buffer images in the line; on the baseline they make it one
  // pixel taller than with the source shown, and the heading would jump when the cursor enters it.
  ".cm-h > .cm-widgetBuffer": { verticalAlign: "top" },
  // The line in source (.cm-quelle) shows only the cursor, like plain text: no ground, no bar
  // (0.5 for Dateien, 4. 12. for Schreiben).
  ".cm-zitat": { borderLeft: "1px solid var(--rule)", paddingLeft: "var(--s4) !important", color: "var(--muted)" },
  ".cm-codeblock": { fontFamily: "var(--mono)", fontSize: "0.9em", backgroundColor: "var(--faint)" },
  ".cm-trenner": { borderBottom: "1px solid var(--rule)" },
  ".cm-markiert": { backgroundColor: "var(--neu)" },
  ".cm-listenpunkt": { color: "var(--muted)" },
  ".cm-verweis": { color: "var(--accent)", cursor: "pointer" },
  ".cm-verweis:hover": { textDecoration: "underline" },
  ".cm-formel-bild": { cursor: "text" },
  ".cm-formel-bild .katex-display": { display: "inline-block", margin: "0" },
  ".cm-formel-block": { cursor: "text", padding: "var(--s1) 0", textAlign: "center", overflowX: "auto", overflowY: "hidden" },
  ".cm-formel-block .katex-display": { margin: "0" },
  ".cm-tabstopp": { borderBottom: "1px dashed var(--muted)" },

  // The formula under the cursor, as it will look.
  ".cm-tooltip": {
    backgroundColor: "var(--sheet)",
    border: "1px solid var(--rule)",
    borderRadius: "var(--r-xs)",
    color: "var(--ink)",
  },
  ".cm-formel-popup": { padding: "var(--s2) var(--s3)", maxWidth: "min(42em, 90vw)", fontFamily: "var(--lesefont)" },
  ".cm-formel-popup-bild": { overflowX: "auto" },
  ".cm-formel-popup-bild .katex-display": { margin: "0" },
  ".cm-formel-popup-fehler": {
    marginTop: "var(--s1)",
    fontFamily: "var(--sans)",
    fontSize: "var(--t-s)",
    color: "var(--bad)",
  },

  ".cm-tooltip.cm-tooltip-autocomplete > ul": { fontFamily: "var(--sans)", fontSize: "var(--t-s)", maxHeight: "16em" },
  ".cm-tooltip.cm-tooltip-autocomplete > ul > li": { padding: "var(--s1) var(--s2)" },
  ".cm-tooltip-autocomplete ul li[aria-selected]": { backgroundColor: "var(--accent-soft)", color: "var(--ink)" },
  ".cm-completionDetail": { marginLeft: "var(--s3)", color: "var(--muted)", fontStyle: "normal" },
});

export function aussehen(): Extension {
  return [syntaxHighlighting(schrift), thema];
}
