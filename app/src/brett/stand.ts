import { createContext } from "react";
import { EINHEIT } from "./geometrie";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { BrettVerbindung } from "../../../typen/BrettVerbindung";
import type { Stelle } from "../../../typen/Stelle";

/**
 * What the board shows up to step `schritt`: elements without a step always, with a step only up
 * to it. Connections only between two drawn elements; elements of an unknown art only as a count.
 */
export function sichtbar(
  stand: BrettStand,
  schritt = Infinity,
): { elemente: BrettLiegend[]; verbindungen: BrettVerbindung[]; fremde: number } {
  const da = (e: { schritt?: number }) => e.schritt === undefined || e.schritt <= schritt;
  const elemente = stand.elemente.filter(da);
  const ids = new Set(elemente.map((e) => e.id));
  return {
    elemente,
    verbindungen: stand.verbindungen.filter((v) => ids.has(v.von) && ids.has(v.nach)),
    fremde: stand.fremde.filter(da).length,
  };
}

/**
 * Playing the steps (B6): position `pos` counts the steps that lie (0 is the first), clamped to
 * them, since steps come and go live. Only the view knows the position; nothing is stored.
 * Without steps `nr` is `undefined`, and the board shows everything.
 */
export function schrittAn(stand: BrettStand, pos: number): { pos: number; nr?: number; satz?: string; anzahl: number } {
  const anzahl = stand.schritte.length;
  const p = Math.max(0, Math.min(pos, anzahl - 1));
  const s = stand.schritte[p];
  return { pos: p, nr: s?.nr, satz: s?.satz, anzahl };
}

/**
 * What Enter and "Weiter" do (B7): the next step, and at the last one the tutor's turn to lay the
 * next. Nothing while the tutor works, so a second Enter cannot send twice; nothing on a board
 * without steps, which has no step controls.
 */
export function weiterTat(s: { pos: number; anzahl: number }, tutorArbeitet: boolean): "naechster" | "tutor" | null {
  if (s.anzahl === 0) return null;
  if (s.pos < s.anzahl - 1) return "naechster";
  return tutorArbeitet ? null : "tutor";
}

/** The message "Weiter" sends at the last step; the board and the step go along as context. */
export const WEITER = "Weiter: Leg den nächsten Schritt auf das Brett.";

/** The message "Weiter" sends after a block (0.6, A2). */
export const WEITER_BLOCK = "Weiter: Zeig den nächsten Block, wenn noch etwas fehlt; sonst sag in einem Satz, dass es das war.";

/** The short text of an element, as in `brett_lesen` (`kurz`): its first 20 characters, `…` if cut. */
export function kurzText(el: BrettLiegend): string {
  const t =
    el.art === "text" || el.art === "ausschnitt" || el.art === "frage" ? el.text
    : el.art === "formel" ? (el.formel ?? el.zeilen?.[0]?.formel ?? "")
    : el.art === "zeile" ? el.formel
    : el.art === "kasten" ? (el.titel ?? "Kasten")
    : el.art === "pfeil" ? (el.text ?? "Pfeil")
    : el.art === "pfad" ? "Skizze"
    : el.art === "strich" ? "Strich"
    : el.art === "bild" ? (el.text ?? "Bild")
    : el.art === "notiz" ? "Notiz"
    : el.art === "web" ? (el.auszug ?? el.titel ?? el.url)
    : el.art === "tafel" || el.art === "applet" || el.art === "lektion" ? el.ziel
    : (("titel" in el ? el.titel : undefined) ?? { rechnung: "Rechnung", graph: "Graph", tabelle: "Tabelle", dreid: "3D", brett: "Whiteboard", gruppe: "Gruppe", pdf: "PDF", loesungsblatt: "Lösungsblatt", abfrage: "Abfrage", anwendung: "Anwendung", kopie: "Kopie", pruefblatt: "Prüfungsblatt", pruefbilanz: "Prüfungsbilanz" }[el.art]);
  const z = [...t];
  return z.length > 20 ? z.slice(0, 20).join("") + "…" : t;
}

/**
 * What "Frage dazu" and "Zeigen" put into the tutor's field: the element by its short text and the
 * line he means, counted from 1. No ID: he reads the field (finding 6); that goes with `kennung`.
 */
export function bezug(el: BrettLiegend, stelle?: Stelle): string {
  return `Zu „${kurzText(el)}“${stelle?.zeile !== undefined ? `, Zeile ${stelle.zeile + 1}` : ""}: `;
}

/** Sent unseen with the question after `bezug`: the ID and the fields of that `Stelle` as the tutor's tools name them. */
export function kennung(el: BrettLiegend, stelle?: Stelle): string {
  const wo = [
    stelle?.zeile !== undefined && `zeile ${stelle.zeile}`,
    stelle?.marke && `marke ${stelle.marke}`,
    stelle?.punkt && `punkt [${stelle.punkt.join(", ")}]`,
  ].filter(Boolean);
  return [el.id, ...wo].join(", ");
}

export const NotizKachelKontext = createContext({
  brett: null as string | null,
  wahl: null as string | null,
  bearbeitet: null as string | null,
  coach: false,
  bearbeite: undefined as ((id: string) => void) | undefined,
  fertig: () => {},
});

/** Current settled whiteboard camera zoom scale (`kam.k`), so embedded PDF tiles render sharply when zoomed in (#2600). */
export const KamSkalaKontext = createContext(1);

/** A tile unfolds (or folds up) an editor as large as itself on its left: the board makes room for it (0.9, WBC1). */
export const AufklappKontext = createContext<(id: string, offen: boolean) => void>(() => {});

/** Arts he moves by dragging (B7, A4). */
export const SCHIEBBAR = new Set(["text", "formel", "zeile", "kasten", "rechnung", "graph", "tabelle", "dreid", "strich", "ausschnitt", "bild", "notiz", "pdf", "brett", "gruppe", "web"]);
/** These move by their title only: a big box could no longer pan the board, and a graph keeps its sliders. */
export const AM_TITEL = new Set(["kasten", "graph", "tabelle", "dreid", "gruppe"]);

/** Element `el` moved by (dx, dy) board units; a stroke and an arrow move all their points. The same object without a place to move. */
export function versetzt(el: BrettLiegend, dx: number, dy: number): BrettLiegend {
  const zehntel = (n: number) => Math.round(n * 10) / 10;
  if (el.art === "strich") return { ...el, punkte: el.punkte.map(([x, y]) => [zehntel(x + dx), zehntel(y + dy)]) };
  // An arrow moves with the sketch it is part of (`entzerre`).
  if (el.art === "pfeil") return { ...el, von: [el.von[0] + dx, el.von[1] + dy], nach: [el.nach[0] + dx, el.nach[1] + dy] };
  return "x" in el ? { ...el, x: el.x + dx, y: el.y + dy } : el;
}

/**
 * The one `brett_aendere` after dragging element `el` by (dx, dy) world pixels (B7), in whole
 * units as the app writes them; `null` when it did not move a whole unit or has no place to move.
 * A stroke replaces its points as a whole (bretter.md).
 */
export function verschoben(el: BrettLiegend, dx: number, dy: number): Record<string, unknown> | null {
  const ex = Math.round(dx / EINHEIT), ey = Math.round(dy / EINHEIT);
  const neu = versetzt(el, ex, ey);
  // An arrow is not dragged (`SCHIEBBAR`); it only moves with its sketch.
  if (neu === el || el.art === "pfeil" || (ex === 0 && ey === 0)) return null;
  const felder = neu.art === "strich" ? { punkte: neu.punkte } : { x: (neu as { x: number }).x, y: (neu as { y: number }).y };
  return { art: "brett_aendere", wer: "ich", id: el.id, felder };
}

/** A tile's place and size in board units; a text and a calculation have no height (bretter.md). */
export type Box = { x: number; y: number; b: number; h?: number };
const ALLE_GRIFFE = ["n", "ne", "e", "se", "s", "sw", "w", "nw"];
/**
 * The edges and corners (compass letters) at which he sizes `el` (0.8.9, R3): all for a tile with a
 * width and a height but a sketch's path and a cut-out (it keeps its proportions at its own corner);
 * the two sides for a text and a calculation, which only have a width.
 */
export const griffe = (el: BrettLiegend): string[] =>
  el.art === "text" || el.art === "rechnung" ? ["e", "w"] : "b" in el && "h" in el && el.art !== "pfad" && el.art !== "ausschnitt" ? ALLE_GRIFFE : [];

/**
 * Box `el` (board units) dragged at its side or corner `seite` (compass letters: n, e, s, w, ne …)
 * by (dx, dy) world pixels, in whole units: the opposite side stays, never under four units.
 */
export function gezogen(el: Box, seite: string, dx: number, dy: number): Box {
  const ex = Math.round(dx / EINHEIT), ey = Math.round(dy / EINHEIT);
  let { x, y, b, h } = el;
  if (seite.includes("e")) b = Math.max(4, b + ex);
  if (seite.includes("w")) [x, b] = [x + b - Math.max(4, b - ex), Math.max(4, b - ex)];
  if (h === undefined) return { x, y, b };
  if (seite.includes("s")) h = Math.max(4, h + ey);
  if (seite.includes("n")) [y, h] = [y + h - Math.max(4, h - ey), Math.max(4, h - ey)];
  return { x, y, b, h };
}

/**
 * The one `brett_aendere` after he resized `el`, at `box` when he took hold (a text without a width
 * written has the width it is drawn with), as `gezogen`, with only the fields that changed; `null` for none.
 */
export function groesseNeu(el: BrettLiegend, box: Box, seite: string, dx: number, dy: number): Record<string, unknown> | null {
  const g = gezogen(box, seite, dx, dy);
  const felder = Object.fromEntries((["x", "y", "b", "h"] as const).filter((k) => g[k] !== box[k]).map((k) => [k, g[k]]));
  return Object.keys(felder).length ? { art: "brett_aendere", wer: "ich", id: el.id, felder } : null;
}

/** What he writes himself at world pixel (px, py) (B7): a `text` with `wer: ich`; `null` for blank text. */
export function eigenerText(text: string, px: number, py: number, id: string): Record<string, unknown> | null {
  const t = text.trim();
  if (!t) return null;
  return { art: "brett_lege", wer: "ich", element: { art: "text", id, text: t, x: Math.round(px / EINHEIT), y: Math.round(py / EINHEIT) } };
}
