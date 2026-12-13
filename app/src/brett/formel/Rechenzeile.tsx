import { createContext, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from "react";
import { Text } from "../karten";
import { tempo } from "../tempo";
import { stillGewuenscht } from "../../heute-himmel/bewegung";
import { legeVor } from "../../tutor/anfrage";
import { gesetzt, innen, textFehler, umformung, zeilenFehler } from "./umformung";
import { bilder, dauer, einsetzBilder, MITTE, seitenTex, stuecke, zeilenAkte, type Bild, type Stil } from "./tippen";
import { fuehrung } from "../fuehrung";
import { formelWahl } from "./wahl";
import type { BrettRechenzeile } from "../../../../typen/BrettRechenzeile";
import "./formel.css";

/**
 * The line of a calculation the playing block step writes right now (`schritt` names the step, so
 * the same line plays anew in a new one); `null` when nothing plays. Only that line moves, every
 * other one just stands.
 */
export const FormelSpiel = createContext<{ kachel: string; zeile: number; schritt: string } | null>(null);

/** Calculations a block has not written to their end yet: their last line shown is no result. */
export const RechnungWaechst = createContext<ReadonlySet<string>>(new Set());

/** While an exercise runs (0.7, A7): a line tapped is "das verstehe ich nicht" (`kachel`, `zeile` from 0). */
export const ZeileAntippen = createContext<((kachel: string, zeile: number) => void) | null>(null);

/**
 * How long every line takes to come, in ms at tempo 1: the cursor's way is squeezed into it when
 * longer, a shorter one stands the rest, so a step's time does not hang on its line.
 */
export const FORMEL_DAUER = 2000;

const seiten = (z: BrettRechenzeile) => ({ links: innen(z.links) ?? "", rechts: innen(z.rechts) ?? "" });

/**
 * How a line comes (Testfeld "Umformung"): the first line is typed, every other one starts as the
 * line above and is changed there, with the cursor or fading. "passend" (the default) takes the
 * cursor where it is about where to (a term goes over, something is inserted, the note says
 * "rüberbringen", "ausklammern", "einfügen"), else fades. `null` for a line that does not set.
 */
export function ablauf(zeile: BrettRechenzeile, vorher?: BrettRechenzeile): { bilder: Bild[]; stil: Stil; traegt?: string } | null {
  if (zeilenFehler(zeile)) return null;
  const s = seiten(zeile), nach = stuecke(s.links, s.rechts);
  const v = vorher && !zeilenFehler(vorher) ? seiten(vorher) : null;
  // A side formula put in takes its natural time: pointing, taking and dragging are not squeezed.
  if (zeile.einsetzen && v) {
    const von = stuecke(v.links, v.rechts);
    const e = einsetzBilder(von, zeilenAkte(von, nach));
    if (e.traegt) return { bilder: e.bilder, stil: "blend", traegt: e.traegt };
  }
  const wahl = formelWahl.stil();
  const stil: Stil = wahl !== "auto" ? wahl : !v || umformung(v, s, zeile.warum).cursor ? "cursor" : "blend";
  const von = v ? stuecke(v.links, v.rechts) : [MITTE];
  const b = bilder(von, zeilenAkte(von, nach), stil);
  const lang = dauer(b);
  if (lang > FORMEL_DAUER) for (const x of b) x.ms *= FORMEL_DAUER / lang;
  else b[b.length - 2].ms += FORMEL_DAUER - lang;
  return { bilder: b, stil };
}

/**
 * How long line `i` of a calculation takes to come, in ms at tempo 1: 0 for an in-between step the
 * detail "kurz" leaves out; a line that puts a side formula in, as long as its pointer needs.
 */
export function rechnungDauer(zeilen: BrettRechenzeile[], i: number): number {
  const kurz = formelWahl.detail() === "kurz";
  if (!zeilen[i] || (kurz && zeilen[i].ausfuehrlich)) return 0;
  if (!zeilen[i].einsetzen) return FORMEL_DAUER;
  let j = i - 1;
  while (j >= 0 && kurz && zeilen[j].ausfuehrlich) j--;
  const a = ablauf(zeilen[i], zeilen[j]);
  return a?.traegt ? dauer(a.bilder) : FORMEL_DAUER;
}

/**
 * One line of a `rechnung`: left side, sign, right side and the note, in the same four columns as
 * every other line, so the signs stand below each other. `data-zeile` and the term marks are how
 * the tutor's signs find their place. A line KaTeX cannot set never shows: it says so instead, and
 * while a block plays it the error goes into the tutor's field. The same for a formula in the note
 * and in `titel` (the tile's title, given to its first line only).
 *
 * `spielt`: the block writes this line now. The parent gives the line a new key when that
 * changes, so the phases always start at the first.
 */
export function Rechenzeile({
  nr,
  zeile,
  vorher,
  spielt,
  ort,
  kennung,
  titel,
  antippen,
  ergebnis,
}: {
  nr: number;
  zeile: BrettRechenzeile;
  vorher?: BrettRechenzeile;
  spielt: boolean;
  ort: string;
  kennung: string;
  titel?: string;
  antippen?: () => void;
  /** The result of the calculation: doubly underlined. */
  ergebnis?: boolean;
}) {
  const fehler = useMemo(() => zeilenFehler(zeile), [zeile]);
  // Re-planned when the style is changed in the settings.
  const wahl = useSyncExternalStore(formelWahl.abonniere, formelWahl.stil);
  const lauf = useMemo(() => (spielt && !fehler && !stillGewuenscht() ? ablauf(zeile, vorher) : null), [spielt, fehler, zeile, vorher, wahl]);
  const [p, setP] = useState(0);
  const bild = lauf && p < lauf.bilder.length - 1 ? lauf.bilder[p] : undefined;
  useEffect(() => {
    if (!bild) return;
    const t = setTimeout(() => setP(p + 1), bild.ms / tempo.wert());
    return () => clearTimeout(t);
  }, [bild, p]);
  // E2: the frames name what the pointer does; the board's one pointer follows (fuehrung.ts).
  const spiel = useContext(FormelSpiel);
  const reihe = useRef<HTMLDivElement>(null);
  const fuehrt = useRef(false);
  useEffect(() => {
    const m = bild?.maus;
    const welt = reihe.current?.closest(".brett-welt");
    const quelle = zeile.einsetzen && welt ? [...welt.children].find((n) => (n as HTMLElement).dataset?.id === zeile.einsetzen) : undefined;
    if (!m || m === "los" || !quelle || !spiel || !lauf?.traegt) {
      if (fuehrt.current) fuehrung.setze(null), (fuehrt.current = false);
      return;
    }
    const neben = { kachel: zeile.einsetzen!, el: quelle.querySelector(".katex") ?? quelle };
    const ziel = reihe.current!.querySelector(".f-sel");
    const traegt = gesetzt("\\displaystyle " + lauf.traegt, "marken") ?? undefined;
    fuehrt.current = true;
    if (m === "zeigt") fuehrung.setze({ nach: neben, ms: 900, leuchten: [neben] });
    else if (m === "greift") fuehrung.setze({ nach: neben, ms: 300, leuchten: [neben], traegt });
    else if (ziel) fuehrung.setze({ nach: { kachel: spiel.kachel, el: ziel }, ms: 1000, leuchten: [{ kachel: spiel.kachel, el: ziel }], traegt });
  }, [bild?.maus]);
  useEffect(() => () => void (fuehrt.current && fuehrung.setze(null)), []);
  // shortcut: the error is put into the tutor's field, not sent: sent by itself, a tutor that keeps
  // writing broken formulas would loop; upgrade once the round can count its own repairs.
  const gemeldet = useRef<string | null>(null);
  useEffect(() => {
    const kaputt = ([[`Zeile ${nr + 1}`, fehler], [`Die Anmerkung zu Zeile ${nr + 1}`, textFehler(zeile.warum)], ["Der Titel", textFehler(titel)]] as const).find(([, f]) => f);
    if (!spielt || !kaputt) return;
    const text = `${ort}${kaputt[0]} lässt sich nicht setzen (${kaputt[1]}). Schreib das bitte neu.`;
    const schluessel = `${kennung}:${text}`;
    if (gemeldet.current === schluessel) return;
    gemeldet.current = schluessel;
    legeVor(text, kennung);
  }, [spielt, fehler, zeile.warum, titel, nr, ort, kennung]);

  if (fehler) {
    return (
      <div className="brett-rz-kaputt" data-zeile={nr} title={fehler}>
        Diese Zeile lässt sich nicht setzen.
      </div>
    );
  }
  const html = (tex: string) => ({ __html: gesetzt("\\displaystyle " + tex, "marken") ?? "" });
  // A frame as both sides; a frame whose marks would not set shows without them, one that does
  // not set at all shows the side as it will stand, never an empty side.
  const seite = (b: Bild, von: number, bis: number, fertig: string) => ({
    __html: gesetzt("\\displaystyle " + seitenTex(b, von, bis), "umformung") ?? gesetzt("\\displaystyle " + b.tok.slice(von, bis).join(" "), "marken") ?? html(fertig).__html,
  });
  const mitte = bild ? bild.tok.indexOf(MITTE) : -1;
  const s = seiten(zeile);
  const zeichen = (bild && vorher ? vorher.zeichen : zeile.zeichen) ?? "=";
  // The first line's sign comes once its left side is typed.
  const zeichenWartet = !!bild && !vorher && bild.caret !== null && bild.caret <= mitte;
  return (
    <div
      className={bild ? `brett-rz spielt${lauf!.stil === "blend" ? " blend" : ""}` : ergebnis ? "brett-rz ergebnis" : "brett-rz"}
      data-zeile={nr}
      ref={reihe}
      {...(antippen && {
        role: "button",
        tabIndex: 0,
        title: "Das verstehe ich nicht: kleinere Schritte",
        // A finger's or mouse's tap is counted by the whiteboard, which tells it from a drag; this
        // is the click of a screen reader (no pointer, `detail` 0).
        onClick: (e: MouseEvent) => e.detail === 0 && antippen(),
        onKeyDown: (e: KeyboardEvent) => {
          if (e.key !== "Enter" && e.key !== " ") return;
          // Enter here is this line's, not the whiteboard's "Weiter".
          e.preventDefault();
          e.stopPropagation();
          antippen();
        },
      })}
    >
      <span className="brett-rz-l" dangerouslySetInnerHTML={bild ? seite(bild, 0, mitte, s.links) : html(s.links)} />
      <span className={"brett-rz-q" + (zeichenWartet ? " verborgen" : "")} dangerouslySetInnerHTML={{ __html: gesetzt(zeichen, "keins") ?? "" }} />
      <span className="brett-rz-r" dangerouslySetInnerHTML={bild ? seite(bild, mitte + 1, bild.tok.length, s.rechts) : html(s.rechts)} />
      <span className="brett-rz-w">{zeile.warum && <Text text={zeile.warum} />}</span>
    </div>
  );
}
