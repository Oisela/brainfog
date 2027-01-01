import { createContext, Fragment, lazy, memo, Suspense, useContext, useId, type ComponentType, type CSSProperties, type ReactNode } from "react";
import { formelTeile, type Vertrauen } from "../markdown/render";
import { gesetzt, innen } from "./formel/umformung";
import { FormelNavigation } from "./formel/FormelNavigation";
import { Herkunft } from "./formel/Herkunft";
import type { BrettElement } from "../../../typen/BrettElement";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { Farbe } from "../../../typen/Farbe";
import { gefuellt, Steckplatz } from "../design/steckplatz";
import { Schalter } from "../design/Schalter";
import { leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { wegStationen, ZUSAMMENFASSUNG, ZUSAMMENFASSUNG_EN } from "./abschluss";
import { EINHEIT, huelle, skizzeVon, spitze, umSkizze, zeichnungVon, type Kiste } from "./geometrie";
export { skizzeVon, zeichnungVon };
import { AbfrageKachel } from "./kacheln/Abfrage";
import { BildKachel } from "./kacheln/Bild";
import { TafelKarte } from "./kacheln/Erklaer";
import { AnwendungKachel, KopieKachel } from "./kacheln/KachelRahmen";
import { FrageKarte } from "./FrageKarte";
import { Platzhalter } from "./kacheln/Platzhalter";
import { GraphKachel } from "./kacheln/Graph";
import { LektionKachel } from "./kacheln/Lektion";
import type { LoesungsblattEl } from "./kacheln/Loesungsblatt";
import { PruefbilanzKachel, type PruefbilanzEl } from "../pruefung/PruefbilanzKachel";
import type { PruefblattEl } from "../pruefung/PruefblattKachel";
import type { PdfEl } from "./kacheln/Pdf";
import type { WhiteboardEl } from "./kacheln/Whiteboard";
import { GRUPPE, type GruppeEl } from "./flaeche";
import { RechnungKachel } from "./kacheln/Rechnung";
import { StrichKachel } from "./kacheln/Strich";
import { TabelleKachel } from "./kacheln/Tabelle";
import { WebAusschnittKarte, WebKachel } from "./kacheln/Web";
import type { Uebersetzung } from "../../../typen/Uebersetzung";
import { feldVon } from "./felder";

/** Controls and core-computed hints for Feld A (translation help) and Feld C (cover switch). */
export interface FeldSteuerung {
  feldA?: string;
  uebersetzungen: readonly Uebersetzung[];
  glossar: readonly Uebersetzung[];
  glossarOffen: boolean;
  setGlossarOffen: (offen: boolean) => void;
  feldC?: string;
  feldCVerdeckt: boolean;
  setFeldCVerdeckt: (verdeckt: boolean) => void;
}
export const FeldKontext = createContext<FeldSteuerung | null>(null);

// The card table: one row per element art. A new art is one row here plus one component; an art
// missing here (from a newer version) comes in `fremde` and is only counted on the board.

// Heavy tiles stay off the startup bundle (TE7): many eager modules import `Text` from this file.
const DreidKachel = lazy(() => import("./kacheln/DreiD").then((m) => ({ default: m.DreidKachel })));
const LoesungsblattKachel = lazy(() => import("./kacheln/Loesungsblatt").then((m) => ({ default: m.LoesungsblattKachel })));
const PdfKachel = lazy(() => import("./kacheln/Pdf").then((m) => ({ default: m.PdfKachel })));
const AusschnittKarte = lazy(() => import("./AusschnittKarte").then((m) => ({ default: m.AusschnittKarte })));
const RahmenKarte = lazy(() => import("./RahmenKarte").then((m) => ({ default: m.RahmenKarte })));
const PruefblattKachel = lazy(() => import("../pruefung/PruefblattKachel").then((m) => ({ default: m.PruefblattKachel })));

type ElementArt = BrettElement | PdfEl | WhiteboardEl | GruppeEl | LoesungsblattEl | PruefblattEl | PruefbilanzEl;
type Von<A extends ElementArt["art"]> = Extract<ElementArt, { art: A }>;
type Karten = { [A in ElementArt["art"]]: ComponentType<{ el: Von<A> }> };

// The same color words as the templates (docs/beispiel/vault/vorlagen/zeiger), on theme tokens.
const FARBEN: Record<Farbe, string> = {
  accent: "var(--accent)",
  gruen: "var(--x2)",
  orange: "var(--x3)",
  pink: "var(--x4)",
  rot: "var(--bad)",
  ink: "var(--ink)",
  muted: "var(--muted)",
  gelb: "var(--sk-gelb)",
  blau: "var(--sk-blau)",
  himmelblau: "var(--sk-himmelblau)",
  tuerkis: "var(--sk-tuerkis)",
  hellgruen: "var(--sk-hellgruen)",
  mint: "var(--sk-mint)",
  sand: "var(--sk-sand)",
  pfirsich: "var(--sk-pfirsich)",
  rosa: "var(--sk-rosa)",
  lila: "var(--sk-lila)",
  lavendel: "var(--sk-lavendel)",
};
// An unknown color word draws as no color.
export const farbe = (f: unknown) => (typeof f === "string" && Object.hasOwn(FARBEN, f) ? FARBEN[f as Farbe] : undefined);

/** The board the cards lie on: a `frage` answers to it and shows its answers (BRETT-K2). */
export const BrettKontext = createContext<BrettStand | null>(null);

export const px = (einheiten: number) => einheiten * EINHEIT;

function lage(el: { x: number; y: number; farbe?: unknown }, mehr: CSSProperties = {}): CSSProperties {
  return { left: px(el.x), top: px(el.y), color: farbe(el.farbe), ...mehr };
}

// Punctuation right after a formula: it stays on the formula's line (test Z1: a line began with ", dann").
const DANACH = /^[,.;:!?)\]]+/;

// `**fett**` and `*kursiv*` between words; a star inside a word or a product („2*3“) stays as it is.
const BETONT = /\*\*(.+?)\*\*|(?<![\p{L}\p{N}*])\*(?![\s*])(.+?)(?<![\s*])\*(?![\p{L}\p{N}*])/gu;

/** T6o: Markdown emphasis of the model shown set, never with its stars (test 7. 12.: „**nicht**“). */
export function betont(text: string): ReactNode {
  const teile: ReactNode[] = [];
  let ab = 0;
  for (const m of text.matchAll(BETONT)) {
    teile.push(text.slice(ab, m.index));
    teile.push(m[1] !== undefined ? <strong key={m.index}>{m[1]}</strong> : <em key={m.index}>{m[2]}</em>);
    ab = m.index + m[0].length;
  }
  if (!ab) return text;
  teile.push(text.slice(ab));
  return teile;
}

/**
 * Model text with embedded `$…$` (contract: every text field). Text stays text nodes; formulas go
 * through the formula engine with nothing trusted: one KaTeX cannot set shows as a hint, never as source.
 */
export function Text({ text }: { text: string }) {
  const teile = formelTeile(text, true);
  return (
    <>
      {teile.map((t, i) => {
        if (!t.formel) return <Fragment key={i}>{betont(teile[i - 1]?.formel ? t.wert.replace(DANACH, "") : t.wert)}</Fragment>;
        const html = gesetzt(t.wert, "keins");
        const formel = html === null ? <span key={i} className="brett-formel-kaputt">Diese Formel lässt sich nicht setzen.</span> : <span key={i} dangerouslySetInnerHTML={{ __html: html }} />;
        const danach = teile[i + 1] && !teile[i + 1].formel ? (DANACH.exec(teile[i + 1].wert)?.[0] ?? "") : "";
        return danach ? (
          <span key={i} className="brett-ohne-umbruch">
            {formel}
            {danach}
          </span>
        ) : (
          formel
        );
      })}
    </>
  );
}

/**
 * The frames of sketches (test Z1, design `erklaeren/`): one for each path of the tutor laid at no
 * drawing before it, around it and all that was laid at it (labels, arrows, parts), in the measured
 * world pixels of `kisten`.
 */
export function skizzen(elemente: readonly BrettLiegend[], kisten: Map<string, Kiste>): { id: string; kiste: Kiste }[] {
  const von = skizzeVon(elemente);
  const nachId = new Map(elemente.map((e) => [e.id, e]));
  const gruppen = new Map<string, Kiste[]>();
  for (const el of elemente) {
    const k = kisten.get(el.id);
    const w = nachId.get(von.get(el.id) ?? el.id);
    if (k && w && skizzeDesTutors(w)) gruppen.set(w.id, [...(gruppen.get(w.id) ?? []), k]);
  }
  return [...gruppen].map(([id, ks]) => ({ id, kiste: huelle(ks)! }));
}

/** Only a path of the tutor at no drawing is a sketch of its own (#567: a path in a box follows its box). */
const skizzeDesTutors = (el: BrettLiegend) => el.art === "pfad" && el.wer !== "ich";

/**
 * Whether `el` is part of a sketch of the tutor: not dragged, as its path is not (#567). The push of
 * the sketch is only shown, so a moved label jumped by it again or left as a free „Merksatz“.
 */
export function teilEinerSkizze(el: BrettLiegend, elemente: readonly BrettLiegend[]): boolean {
  const w = elemente.find((d) => d.id === skizzeVon(elemente).get(el.id));
  return !!w && skizzeDesTutors(w);
}

/**
 * A formula or note of the tutor stands on a tile with frame and title like a calculation or a
 * graph (design `erklaeren/`, test Z1); one at a drawing is its label, a heading or his own stays
 * free. A line alone in its calculation is a formula with marks (#545 lays it so). The titles by ID;
 * a note is named by the part of its block in `teile` (`teileDerKacheln`), else „Merksatz“; a
 * station ticked off as a whole (`abgehakt`) says so in its title; `hilfe1` are the Hilfe 1 tiles of a running exercise (`hilfe1Paare`).
 */
export function rahmenTitel(
  elemente: readonly BrettLiegend[],
  teile: ReadonlyMap<string, string> = new Map(),
  haken: Abgehakt = new Map(),
  hilfe1: ReadonlyMap<string, string> = new Map(),
  sprache: AppSprache = leseAppSprache(),
): Map<string, string> {
  const titel = new Map<string, string>();
  const zeilen = new Map<string, number>();
  const zusammen = sprache === "en" ? ZUSAMMENFASSUNG_EN : ZUSAMMENFASSUNG;
  const notizen = sprache === "en" ? NOTIZ_TITEL_EN : NOTIZ_TITEL;
  for (const el of elemente) if (el.art === "zeile") zeilen.set(el.rechnung, (zeilen.get(el.rechnung) ?? 0) + 1);
  for (const el of elemente) {
    const allein = el.art === "zeile" && zeilen.get(el.rechnung) === 1;
    if (el.wer === "ich" || (el.art !== "formel" && el.art !== "text" && !allein) || (el.art === "text" && el.groesse === "gross") || zeichnungVon(el, elemente)) continue;
    const teil = teile.get(el.id) ?? "";
    // A part of a summary is named as in the design, a formula too (Vortest Z2: „Merksatz“ tiles);
    // Hilfe 1 gets its own title and help colour instead of „Merksatz“ (0.8, F5, point 2).
    const name = hilfe1.has(el.id)
      ? uebersetze(sprache, "Hilfe 1 · in einfachen Worten", "Hint 1 · in plain words")
      : (zusammen[teil] ?? (el.art === "text" ? (notizen[teil] ?? uebersetze(sprache, "Merksatz", "Key note")) : uebersetze(sprache, "Formel", "Formula")));
    titel.set(el.id, name + (haken.get(el.id)?.has(-1) ? " ✓" : ""));
  }
  return titel;
}
/** The way of a summary as a line of stations (design `lehren/`, Zusammenfassen), the last one reached; else the note as written. */
function Weg({ text }: { text: string }) {
  const stationen = wegStationen(text);
  if (!stationen) return <Text text={text} />;
  return (
    <ol className="weg">
      {stationen.map((s, i) => (
        <li key={i} className={`weg-station${s.sackgasse ? " sackgasse" : ""}${i === stationen.length - 1 ? " ziel" : ""}`}>
          <Text text={s.text} />
        </li>
      ))}
    </ol>
  );
}
/** Titles of a note by the part of its block (`bretter/arten.rs`) where the part names what it says (test Z1b: every text was „Merksatz“). */
const NOTIZ_TITEL: Record<string, string> = {
  satz: "Satz",
  idee: "Idee",
  schluss: "Schluss",
  bedingung: "Bedingung",
  voraussetzung: "Voraussetzung",
  voraussetzungen: "Voraussetzungen",
  gilt: "Gilt",
  vorzeichen: "Vorzeichen",
  spezialfall: "Spezialfall",
  ergebnis: "Ergebnis",
  kern: "Kern",
  deuten: "Deutung",
  rand: "Rand",
  guete: "Wie gut",
};

const NOTIZ_TITEL_EN: Record<string, string> = {
  satz: "Theorem",
  idee: "Idea",
  schluss: "Conclusion",
  bedingung: "Condition",
  voraussetzung: "Assumption",
  voraussetzungen: "Assumptions",
  gilt: "Valid for",
  vorzeichen: "Sign",
  spezialfall: "Special case",
  ergebnis: "Result",
  kern: "Core idea",
  deuten: "Interpretation",
  rand: "Boundary",
  guete: "Accuracy",
};
/** The stations of a red thread ticked off (`block.ts::abgehakt`): rows by tile, -1 for the whole tile. */
type Abgehakt = ReadonlyMap<string, ReadonlySet<number>>;
export const AbgehaktKontext = createContext<Abgehakt>(new Map());
/** `rahmenTitel` of the board the cards lie on; none outside a board. */
export const RahmenKontext = createContext<ReadonlyMap<string, string>>(new Map());

/**
 * `formel` and `zeile.formel` are exactly one `$…$`; anything else shows as plain text. What KaTeX
 * cannot set never shows as an error (0.6): the formula engine checks it first.
 */
function Formel({ quelle, vertrauen, mitNavigation }: { quelle: string; vertrauen: Vertrauen; mitNavigation?: boolean }) {
  const tex = innen(quelle);
  if (tex === null) return <>{quelle}</>;
  const html = gesetzt("\\displaystyle " + tex, vertrauen);
  if (html === null) return <span className="brett-formel-kaputt">Diese Formel lässt sich nicht setzen.</span>;
  if (mitNavigation) return <FormelNavigation tex={tex} html={html} vertrauen={vertrauen} />;
  return <span dangerouslySetInnerHTML={{ __html: html }} />;
}

/** Whether the line from `a` to `b` runs more up and down than sideways. */
const steil = (a: readonly number[], b: readonly number[]) => Math.abs(b[1] - a[1]) > Math.abs(b[0] - a[0]);
/**
 * Where an arrow's label goes (test Z1b: on a slanted arrow the centred label lay on the line):
 * beside a steep one, above a flat one, and for a slanted one into the corner at its middle that
 * the line does not run through.
 */
const marke = (a: readonly number[], b: readonly number[]) => {
  const faellt = Math.sign((b[0] - a[0]) * (b[1] - a[1]));
  if (steil(a, b)) return faellt > 0 ? " seitlich oben" : faellt < 0 ? " seitlich unten" : " seitlich";
  return faellt > 0 ? " rechts" : faellt < 0 ? " links" : "";
};

// Only path commands, numbers, signs, dots, commas and spaces (contract): `d` never carries markup.
export const PFAD_OK = /^[MLHVCSQTAZmlhvcsqtaz0-9.,+\- ]{1,5000}$/;

// A formula of the tutor with origin and mark (0.8, A3) stands in the formula color.
const mitHerkunft = (el: { herkunft?: unknown; marke?: unknown }) => (el.herkunft || el.marke ? " brett-mit-herkunft" : "");

export const KARTEN: Karten = {
  text: ({ el }) => {
    const titel = useContext(RahmenKontext).get(el.id);
    const istWeg =
      (!!titel?.startsWith(ZUSAMMENFASSUNG.weg) || !!titel?.startsWith(ZUSAMMENFASSUNG_EN.weg)) && !!wegStationen(el.text);
    const hilfe = !!titel?.startsWith("Hilfe 1 · ") || !!titel?.startsWith("Hint 1 · ");
    return (
      <div
        className={`brett-el brett-text brett-${el.groesse ?? "normal"}${titel ? " brett-gerahmt" : ""}${hilfe ? " brett-hilfe1" : ""}${"wer" in el && el.wer === "ich" ? " brett-eigen-text" : ""}`}
        data-id={el.id}
        data-titel={titel}
        style={lage(el, el.b ? (istWeg ? { minWidth: px(el.b) } : { width: px(el.b) }) : {})}
      >
        {istWeg ? <Weg text={el.text} /> : <Text text={el.text} />}
      </div>
    );
  },
  formel: ({ el }) => {
    const titel = useContext(RahmenKontext).get(el.id);
    return (
      <div className={`brett-el brett-formel${titel ? " brett-gerahmt" : ""}${el.zeilen ? " brett-formelzeilen brett-mit-herkunft" : mitHerkunft(el)}`} data-id={el.id} data-titel={titel} style={lage(el)}>
        {el.zeilen ? (
          // FG1: formulas explained together, one row each; `data-zeile` lets pointers find a row.
          el.zeilen.map((z, i) => (
            <div key={i} className="brett-formelzeile" data-zeile={i}>
              <Formel quelle={z.formel} vertrauen="keins" mitNavigation />
              {z.text && (
                <span className="brett-warum">
                  <Text text={z.text} />
                </span>
              )}
              <Herkunft kachel={el.id} zeile={i} herkunft={z.herkunft} marke={z.marke} />
            </div>
          ))
        ) : (
          <>
            <Formel quelle={el.formel ?? ""} vertrauen="keins" mitNavigation />
            <Herkunft kachel={el.id} herkunft={el.herkunft} marke={el.marke} />
          </>
        )}
      </div>
    );
  },
  zeile: ({ el }) => {
    const titel = useContext(RahmenKontext).get(el.id);
    return (
      // Term marks `t-…` stay in the markup: the tutor points at a term by its mark (0.6).
      <div className={`brett-el brett-zeile${titel ? " brett-gerahmt" : ""}${mitHerkunft(el)}`} data-id={el.id} data-titel={titel} data-rechnung={el.rechnung} style={lage(el)}>
        <Formel quelle={el.formel} vertrauen="marken" />
        {el.warum && (
          <span className="brett-warum">
            <Text text={el.warum} />
          </span>
        )}
        <Herkunft kachel={el.id} herkunft={el.herkunft} marke={el.marke} />
      </div>
    );
  },
  kasten: ({ el }) => {
    const [sprache] = useAppSprache();
    const feld = feldVon(el.titel);
    const steuerung = useContext(FeldKontext);
    const glossarId = useId();
    const istFeldA = feld === "A" && steuerung?.feldA === el.id;
    const istFeldC = feld === "C" && steuerung?.feldC === el.id;
    return (
      <div
        className="brett-el brett-kasten"
        data-id={el.id}
        data-feld={feld}
        style={lage(el, { width: px(el.b), height: px(el.h), borderColor: farbe(el.farbe) })}
      >
        {el.titel && (
          <span className="brett-kasten-titel">
            <Text text={el.titel} />
          </span>
        )}
        {istFeldA && (
          <>
            <button
              type="button"
              className="brett-feld-knopf"
              aria-expanded={steuerung.glossarOffen}
              aria-controls={glossarId}
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                steuerung.setGlossarOffen(!steuerung.glossarOffen);
              }}
            >
              {uebersetze(sprache, "Übersetzung", "Translation")}
            </button>
            {steuerung.uebersetzungen.length > 0 && (
              <div className="brett-feld-uebersetzung" data-feld-hilfe="A" aria-label={uebersetze(sprache, "Übersetzungshilfe", "Translation aid")}>
                {steuerung.uebersetzungen.map((u) => (
                  <span key={u.begriff} className="brett-uebersetzungs-chip">
                    <span>{u.begriff.includes("$") ? <Text text={u.begriff} /> : u.begriff} →</span>
                    <Text text={u.formel} />
                  </span>
                ))}
              </div>
            )}
            {steuerung.glossarOffen && (
              <ul
                id={glossarId}
                className="brett-feld-glossar"
                role="region"
                aria-label={uebersetze(sprache, "Übersetzungshilfe Normalsprache zu Physiksprache", "Plain language to physics glossary")}
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
              >
                {steuerung.glossar.map((u) => {
                  const treffer = steuerung.uebersetzungen.some((t) => t.begriff === u.begriff);
                  return (
                    <li key={u.begriff} data-treffer={treffer ? "ja" : undefined}>
                      <span>
                        {u.begriff.includes("$") ? <Text text={u.begriff} /> : u.begriff}
                        {treffer && <span className="brett-feld-treffer">{uebersetze(sprache, " (erkannt)", " (matched)")}</span>}
                      </span>
                      <span className="brett-feld-glossar-formel">
                        <Text text={u.formel} />
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </>
        )}
        {istFeldC && (
          <>
            <div
              className="brett-feld-aktion"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => e.stopPropagation()}
            >
              <Schalter an={steuerung.feldCVerdeckt} onWechsel={steuerung.setFeldCVerdeckt}>
                {uebersetze(sprache, "Zudecken", "Cover")}
              </Schalter>
            </div>
            {steuerung.feldCVerdeckt && (
              <p className="brett-feld-status" role="status">
                {uebersetze(
                  sprache,
                  "Herleitung verdeckt — erst selbst rekonstruieren, dann aufdecken.",
                  "Derivation hidden — reconstruct it yourself first, then reveal.",
                )}
              </p>
            )}
          </>
        )}
      </div>
    );
  },
  pfeil: ({ el }) => {
    const rand = 12;
    const x0 = Math.min(el.von[0], el.nach[0]), y0 = Math.min(el.von[1], el.nach[1]);
    const a: [number, number] = [px(el.von[0] - x0) + rand, px(el.von[1] - y0) + rand];
    const b: [number, number] = [px(el.nach[0] - x0) + rand, px(el.nach[1] - y0) + rand];
    return (
      <div
        className="brett-el brett-pfeil"
        data-id={el.id}
        style={lage({ x: x0, y: y0, farbe: el.farbe }, { marginLeft: -rand, marginTop: -rand })}
      >
        <svg width={Math.abs(a[0] - b[0]) + 2 * rand} height={Math.abs(a[1] - b[1]) + 2 * rand} aria-hidden="true">
          {/* It grows from its start (F18); a dashed one keeps its dashes. */}
          <line x1={a[0]} y1={a[1]} x2={b[0]} y2={b[1]} strokeDasharray={el.gestrichelt ? "6 5" : undefined} pathLength={el.gestrichelt ? undefined : 1} className={el.gestrichelt ? undefined : "waechst"} />
          {el.spitze !== false && <polygon points={spitze(a, b)} />}
        </svg>
        {el.text && (
          // Beside a steep arrow, not across it (test Z1: the label lay on the arrow).
          <span className={`brett-pfeil-text${marke(a, b)}`} style={{ left: (a[0] + b[0]) / 2, top: (a[1] + b[1]) / 2 }}>
            <Text text={el.text} />
          </span>
        )}
      </div>
    );
  },
  pfad: ({ el }) => (
    <div className="brett-el brett-pfad" data-id={el.id} style={lage(el, { width: px(el.b), height: px(el.h) })}>
      {PFAD_OK.test(el.d) && (
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path
            d={el.d}
            vectorEffect="non-scaling-stroke"
            strokeDasharray={el.gestrichelt ? "6 5" : undefined}
            pathLength={el.gestrichelt || el.fuellen ? undefined : 1}
            className={el.fuellen ? "gefuellt" : el.gestrichelt ? undefined : "waechst"}
          />
        </svg>
      )}
    </div>
  ),
  tafel: ({ el }) => <TafelKarte el={el} style={lage(el, { width: px(el.b), height: px(el.h) })} />,
  applet: ({ el }) => {
    const style = lage(el, { width: px(el.b), height: px(el.h) });
    return (
      <Suspense fallback={<div className="brett-el" data-id={el.id} aria-busy="true" style={style} />}>
        <RahmenKarte el={el} art="applet" style={style} />
      </Suspense>
    );
  },
  lektion: ({ el }) => <LektionKachel el={el} style={lage(el, { width: px(el.b), height: px(el.h) })} />,
  // Grows at the bottom with its lines (0.8.21, A1): `h` is only its least height.
  loesungsblatt: ({ el }) => {
    const style = lage(el, { width: px(el.b), minHeight: px(el.h) });
    return (
      <Suspense fallback={<div className="brett-el brett-loesungsblatt" data-id={el.id} aria-busy="true" style={style} />}>
        <LoesungsblattKachel el={el} style={style} />
      </Suspense>
    );
  },
  pruefblatt: ({ el }) => {
    const style = lage(el, { width: px(el.b), minHeight: px(el.h) });
    return (
      <Suspense fallback={<div className="brett-el" data-id={el.id} aria-busy="true" style={style} />}>
        <PruefblattKachel el={el} style={style} />
      </Suspense>
    );
  },
  pruefbilanz: ({ el }) => <PruefbilanzKachel el={el} style={lage(el, { width: px(el.b), minHeight: px(el.h) })} />,
  notiz: lazy(() => import("./kacheln/Notiz")),
  brett: lazy(() => import("./kacheln/Whiteboard")),
  gruppe: ({ el }) => {
    const [sprache] = useAppSprache();
    return (
      <div className={`brett-el brett-gruppe${farbe(el.farbe) ? " gefaerbt" : ""}`} data-id={el.id} style={lage(el, { width: px(el.b), height: px(el.h) })}>
        <span className="brett-gruppe-titel">{el.titel ?? uebersetze(sprache, GRUPPE, "Group")}</span>
      </div>
    );
  },
  pdf: ({ el }) => {
    const style = lage(el, { width: px(el.b), height: px(el.h) });
    return (
      <Suspense fallback={<div className="brett-el" data-id={el.id} aria-busy="true" style={style} />}>
        <PdfKachel el={el} style={style} />
      </Suspense>
    );
  },
  web: ({ el }) =>
    el.auszug || el.bild ? <WebAusschnittKarte el={el} style={lage(el, { width: px(el.b), height: px(el.h) })} /> : <WebKachel el={el} style={lage(el, { width: px(el.b), height: px(el.h) })} />,
  ausschnitt: ({ el }) => {
    const style = lage(el, { width: px(el.b), height: px(el.h) });
    return (
      <Suspense fallback={<div className="brett-el" data-id={el.id} aria-busy="true" style={style} />}>
        <AusschnittKarte el={el} style={style} />
      </Suspense>
    );
  },
  bild: ({ el }) => <BildKachel el={el} style={lage(el, { width: px(el.b), height: px(el.h) })} />,
  frage: ({ el }) => <FrageKarte el={el} style={lage(el, { width: px(el.b), minHeight: px(el.h) })} />,
  // The tiles of 0.6: placeholders until their pieces draw them (I1, I2, A4); `rechnung` is drawn (A3).
  rechnung: ({ el }) => (
    // The room the core guesses for it (`bretter::kurz`): 40 wide; the height by the lines it shows (Rechnung.tsx).
    <RechnungKachel el={el} style={lage(el, { width: px(el.b ?? 40) })} />
  ),
  graph: ({ el }) => <GraphKachel el={el} style={lage(el, { width: px(el.b), height: px(el.h) })} />,
  // Grows at the bottom with its rows and tall formulas (#2888): `h` is only its least height.
  tabelle: ({ el }) => <TabelleKachel el={el} style={lage(el, { width: px(el.b), minHeight: px(el.h) })} />,
  dreid: ({ el }) => {
    const [sprache] = useAppSprache();
    const style = lage(el, { width: px(el.b), height: px(el.h) });
    return (
      <Suspense fallback={<Platzhalter id={el.id} art="dreid" name={uebersetze(sprache, "3D-Modell wird geladen …", "Loading 3D model …")} style={style} />}>
        <DreidKachel el={el} style={style} />
      </Suspense>
    );
  },
  strich: ({ el }) => <StrichKachel el={el} style={{ color: farbe(el.farbe) }} />,
  abfrage: ({ el }) => <AbfrageKachel el={el} style={lage(el, { width: px(el.b), minHeight: px(el.h) })} />,
  anwendung: ({ el }) => <AnwendungKachel el={el} style={lage(el, { width: px(el.b), minHeight: px(el.h) })} />,
  kopie: ({ el }) => <KopieKachel el={el} brett={useContext(BrettKontext)?.id ?? null} style={lage(el, { width: px(el.b), minHeight: px(el.h) })} />,
};

/**
 * One element through its row of the table. Every new state from the core is fresh JSON, so equal
 * content counts as unchanged: a block step renders only the tiles it touches (audit 0.6, finding 2).
 */
export const Karte = memo(
  function Karte({ el }: { el: BrettLiegend }) {
    // Unknown arts come in `fremde`; this guard only keeps a malformed state from crashing the board.
    if (!Object.hasOwn(KARTEN, el.art)) return null;
    const Bauteil = KARTEN[el.art] as ComponentType<{ el: BrettLiegend }>;
    return <Bauteil el={el} />;
  },
  (a, b) => a.el === b.el || JSON.stringify(a.el) === JSON.stringify(b.el),
);

/**
 * The place at the top right corner of every tile (0.7, G3): what fills the slot `kachel` shows
 * there. In the layer above the tiles, from their measured boxes, since a text or a formula has no
 * size of its own; pen strokes have none. Nothing in the DOM while the slot is empty. A sketch or
 * box with its parts is one tile: one place, at the corner of its frame (test Z1d, E5: nine flags in one box).
 */
// Memo: the board renders with every frame of a pan, and finding the sketches runs over all tiles.
// `nur`: on the board only the chosen tile shows its place (3. 12.); null = none chosen, none shown.
export const KachelPlaetze = memo(function KachelPlaetze({ elemente, kisten, brett, nur }: { elemente: BrettLiegend[]; kisten: Map<string, Kiste>; brett: string; nur?: string | null }) {
  if (!gefuellt("kachel")) return null;
  const teil = skizzeVon(elemente);
  const rahmen = new Map(skizzen(elemente, kisten).map(({ id, kiste }) => [id, umSkizze(kiste)]));
  return (
    <>
      {elemente.map((el) => {
        const k = el.art !== "strich" && !teil.has(el.id) && (nur === undefined || nur === el.id) && (rahmen.get(el.id) ?? kisten.get(el.id));
        return k ? (
          // The click is the part's, not the start of a pan.
          <div key={el.id} className="brett-kachel-platz" data-fuer={el.id} style={{ left: k.x + k.b, top: k.y }} onPointerDown={(e) => e.stopPropagation()}>
            <Steckplatz platz="kachel" el={el} brett={brett} />
          </div>
        ) : null;
      })}
    </>
  );
});
