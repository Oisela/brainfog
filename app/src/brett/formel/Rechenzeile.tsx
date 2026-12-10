import { createContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { Text } from "../karten";
import { tempo } from "../tempo";
import { stillGewuenscht } from "../../heute-himmel/bewegung";
import { legeVor } from "../../tutor/anfrage";
import { gesetzt, innen, textFehler, umformung, zeilenFehler } from "./umformung";
import type { BrettRechenzeile } from "../../../../typen/BrettRechenzeile";
import "./formel.css";

/**
 * The line of a calculation the playing block step writes right now (`schritt` names the step, so
 * the same line plays anew in a new one); `null` when nothing plays. Only that line moves, every
 * other one just stands.
 */
export const FormelSpiel = createContext<{ kachel: string; zeile: number; schritt: string } | null>(null);

/** While an exercise runs (0.7, A7): a line tapped is "das verstehe ich nicht" (`kachel`, `zeile` from 0). */
export const ZeileAntippen = createContext<((kachel: string, zeile: number) => void) | null>(null);

// How a line comes, phase by phase, in ms at tempo 1. The first line is typed; every other one
// starts as the line above and is changed there.
const MS = { "tippt-l": 700, "tippt-q": 200, "tippt-r": 700, alt: 500, markiert: 450, weg: 400, neu: 600 };
type Phase = keyof typeof MS;
/** The longest a line takes to come, in ms at tempo 1: a step that writes one stands at least so long. */
export const FORMEL_DAUER = 2000;

// What the cursor runs along in a phase.
const BAHN: Partial<Record<Phase, string>> = { "tippt-l": ".brett-rz-l .katex", "tippt-r": ".brett-rz-r .katex", markiert: ".f-weg", neu: ".f-neu" };

const seiten = (z: BrettRechenzeile) => ({ links: innen(z.links) ?? "", rechts: innen(z.rechts) ?? "" });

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
}: {
  nr: number;
  zeile: BrettRechenzeile;
  vorher?: BrettRechenzeile;
  spielt: boolean;
  ort: string;
  kennung: string;
  titel?: string;
  antippen?: () => void;
}) {
  const fehler = useMemo(() => zeilenFehler(zeile), [zeile]);
  // The line above as the start, unless there is none that sets.
  const u = useMemo(() => (!fehler && vorher && !zeilenFehler(vorher) ? umformung(seiten(vorher), seiten(zeile), zeile.warum) : null), [fehler, vorher, zeile]);
  const ablauf = useMemo<Phase[]>(() => {
    if (!spielt || fehler || stillGewuenscht()) return [];
    if (!u) return ["tippt-l", "tippt-q", "tippt-r"];
    return u.weg ? (u.cursor ? ["alt", "markiert", "weg", "neu"] : ["alt", "weg", "neu"]) : u.kommt ? ["alt", "neu"] : [];
  }, [spielt, fehler, u]);
  const [p, setP] = useState(0);
  const phase = ablauf[p] as Phase | undefined;
  useEffect(() => {
    if (!phase) return;
    const t = setTimeout(() => setP(p + 1), MS[phase] / tempo.wert());
    return () => clearTimeout(t);
  }, [phase, p]);
  // shortcut: the error is put into the tutor's field, not sent: sent by itself, a tutor that keeps
  // writing broken formulas would loop; upgrade once the round can count its own repairs.
  useEffect(() => {
    const kaputt = ([[`Zeile ${nr + 1}`, fehler], [`Die Anmerkung zu Zeile ${nr + 1}`, textFehler(zeile.warum)], ["Der Titel", textFehler(titel)]] as const).find(([, f]) => f);
    if (spielt && kaputt) legeVor(`${ort}${kaputt[0]} lässt sich nicht setzen (${kaputt[1]}). Schreib das bitte neu.`, kennung);
  }, []);

  const reihe = useRef<HTMLDivElement>(null);
  const cursor = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const c = cursor.current, r = reihe.current;
    if (!c || !r || !phase) return;
    c.className = "brett-rz-cursor";

    const timers: number[] = [];
    const faktor = tempo.wert();
    const gesamtMs = MS[phase] / faktor;
    const a = r.getBoundingClientRect();
    const k = a.width / r.offsetWidth || 1;

    const lauf = (el: Element, dauerMs: number) => {
      const b = el.getBoundingClientRect();
      c.style.cssText = `left: ${(b.left - a.left) / k}px; top: ${(b.top - a.top) / k}px; height: ${b.height / k}px`;
      c.getBoundingClientRect(); // lay out start before transitioning
      c.style.transition = `left ${Math.max(80, dauerMs)}ms linear`;
      c.style.left = `${(b.right - a.left) / k}px`;
    };

    // Sequential term-by-term marking: cursor sweeps each `.f-weg` one after another and highlights only what it touches.
    if (phase === "markiert") {
      const teile = Array.from(r.querySelectorAll<HTMLElement>(".f-weg"));
      if (teile.length === 0) return void (c.style.cssText = "opacity: 0");
      const proTeil = gesamtMs / teile.length;
      teile.forEach((el, idx) => {
        const starte = () => {
          el.classList.add("f-aktiv");
          lauf(el, proTeil);
        };
        if (idx === 0) starte();
        else timers.push(window.setTimeout(starte, idx * proTeil));
      });
      return () => timers.forEach((t) => window.clearTimeout(t));
    }

    // Sequential term-by-term deletion: each `.f-weg` fades out one after another instead of vanishing all at once.
    if (phase === "weg") {
      c.style.cssText = "opacity: 0";
      const teile = Array.from(r.querySelectorAll<HTMLElement>(".f-weg"));
      if (teile.length === 0) return;
      const proTeil = gesamtMs / teile.length;
      teile.forEach((el, idx) => {
        el.classList.add("f-aktiv");
        el.style.animationDelay = `${Math.round(idx * proTeil)}ms`;
        el.style.animationDuration = `${Math.max(120, Math.round(proTeil))}ms`;
      });
      return;
    }

    // Sequential term-by-term writing: each `.f-neu` writes smoothly left-to-right one after another with the cursor.
    if (phase === "neu") {
      const teile = Array.from(r.querySelectorAll<HTMLElement>(".f-neu"));
      if (teile.length === 0) return void (c.style.cssText = "opacity: 0");
      const proTeil = gesamtMs / teile.length;
      teile.forEach((el, idx) => {
        el.style.animationDelay = `${Math.round(idx * proTeil)}ms`;
        el.style.animationDuration = `${Math.max(160, Math.round(proTeil))}ms`;
        if (u?.cursor) {
          const starte = () => lauf(el, proTeil);
          if (idx === 0) starte();
          else timers.push(window.setTimeout(starte, idx * proTeil));
        }
      });
      if (!u?.cursor) c.style.cssText = "opacity: 0";
      return () => timers.forEach((t) => window.clearTimeout(t));
    }

    const bahn = r.querySelector(BAHN[phase] ?? ":not(*)");
    if (!bahn) return void (c.style.cssText = "opacity: 0");
    lauf(bahn, gesamtMs);
  }, [phase, u]);

  if (fehler) {
    return (
      <div className="brett-rz-kaputt" data-zeile={nr} title={fehler}>
        Diese Zeile lässt sich nicht setzen.
      </div>
    );
  }
  const alt = phase === "alt" || phase === "markiert" || phase === "weg";
  const s = u && alt ? u.alt : u && phase === "neu" ? u.neu : seiten(zeile);
  const html = (tex: string) => ({ __html: gesetzt("\\displaystyle " + tex, phase ? "umformung" : "marken") ?? "" });
  const zeichen = (alt ? vorher?.zeichen : zeile.zeichen) ?? "=";
  const tippt = (seite: Phase, davor: Phase[]) => (phase === seite ? " tippt" : phase && davor.includes(phase) ? " verborgen" : "");
  return (
    <div
      className={phase ? `brett-rz ph-${phase}` : "brett-rz"}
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
      <span className={"brett-rz-l" + tippt("tippt-l", [])} dangerouslySetInnerHTML={html(s.links)} />
      <span className={"brett-rz-q" + tippt("tippt-q", ["tippt-l"])} dangerouslySetInnerHTML={{ __html: gesetzt(zeichen, "keins") ?? "" }} />
      <span className={"brett-rz-r" + tippt("tippt-r", ["tippt-l", "tippt-q"])} dangerouslySetInnerHTML={html(s.rechts)} />
      <span className="brett-rz-w">{zeile.warum && <Text text={zeile.warum} />}</span>
      {phase && <span className="brett-rz-cursor" ref={cursor} aria-hidden="true" />}
    </div>
  );
}
