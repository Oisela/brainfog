import { Fragment, useMemo, type ReactNode } from "react";
import { Text } from "../brett/karten";
import { aktivesWortIndexBei, byteZuUtf16, useLesespur, type WortMarke } from "./lesespur";
import "./sprache.css";

interface FettBereich {
  rohStart: number;
  innenStart: number;
  innenEnde: number;
  rohEnde: number;
}

function fettBereiche(text: string): FettBereich[] {
  const out: FettBereich[] = [];
  for (const m of text.matchAll(/\*\*(.+?)\*\*/g)) {
    const rohStart = m.index;
    const rohEnde = rohStart + m[0].length;
    out.push({ rohStart, innenStart: rohStart + 2, innenEnde: rohEnde - 2, rohEnde });
  }
  return out;
}

function renderStueck(
  text: string,
  start: number,
  end: number,
  istFormel: boolean,
  fett: readonly FettBereich[],
  keyPrefix: string,
): ReactNode {
  if (start >= end) return null;
  if (istFormel) {
    const inFett = fett.some((b) => start >= b.innenStart && end <= b.innenEnde);
    const knoten = <Text text={text.slice(start, end)} />;
    return inFett ? <strong key={keyPrefix}>{knoten}</strong> : <Fragment key={keyPrefix}>{knoten}</Fragment>;
  }
  if (fett.length === 0) return <Text key={keyPrefix} text={text.slice(start, end)} />;

  const teile: ReactNode[] = [];
  let pos = start;
  let k = 0;
  for (const b of fett) {
    if (b.rohEnde <= pos) continue;
    if (b.rohStart >= end) break;
    if (pos < b.rohStart) {
      teile.push(<Text key={`${keyPrefix}-${k++}`} text={text.slice(pos, b.rohStart)} />);
    }
    const iStart = Math.max(pos, b.innenStart);
    const iEnd = Math.min(end, b.innenEnde);
    if (iStart < iEnd) {
      teile.push(
        <strong key={`${keyPrefix}-${k++}`}>
          <Text text={text.slice(iStart, iEnd)} />
        </strong>,
      );
    }
    pos = Math.min(end, b.rohEnde);
  }
  if (pos < end) {
    teile.push(<Text key={`${keyPrefix}-${k++}`} text={text.slice(pos, end)} />);
  }
  return teile.length === 1 ? teile[0] : <Fragment key={keyPrefix}>{teile}</Fragment>;
}

const satzAnhang = /^[,.;:!?)}\]]+/;

/**
 * Renders `text` with synchronized word and sentence highlighting driven by `WortMarke[]` and
 * `posMs`. When inactive (`posMs === null`), empty, in a gap between words, or past the end, it
 * returns `fallback` (or plain `<Text />`) unchanged so idle rendering is untouched.
 */
export function LesespurText({
  text,
  marken,
  posMs,
  fallback,
}: {
  text: string;
  marken: readonly WortMarke[];
  posMs: number | null;
  fallback?: ReactNode;
}) {
  const utf16 = useMemo(() => byteZuUtf16(text), [text]);
  const fett = useMemo(() => fettBereiche(text), [text]);

  if (!text || posMs === null || marken.length === 0) {
    return <>{fallback ?? <Text text={text} />}</>;
  }
  const aktivIdx = aktivesWortIndexBei(marken, posMs);
  if (aktivIdx < 0) {
    return <>{fallback ?? <Text text={text} />}</>;
  }

  const mapByte = (b: number) => utf16[Math.min(Math.max(b, 0), utf16.length - 1)];
  const aktivSatz = marken[aktivIdx].satz_idx;
  const ausgabe: ReactNode[] = [];
  let cursor = 0;
  let i = 0;

  while (i < marken.length) {
    const satzIdx = marken[i].satz_idx;
    const gruppenStart = i;
    while (i < marken.length && marken[i].satz_idx === satzIdx) i++;
    const gruppenEnde = i;

    const ersterStart = mapByte(marken[gruppenStart].byte_start);
    if (cursor < ersterStart) {
      ausgabe.push(renderStueck(text, cursor, ersterStart, false, fett, `gap-${gruppenStart}`));
    }

    const kinder: ReactNode[] = [];
    let satzCursor = ersterStart;
    for (let j = gruppenStart; j < gruppenEnde; j++) {
      const m = marken[j];
      const wStart = mapByte(m.byte_start);
      const wEnde = mapByte(m.byte_ende);
      if (satzCursor < wStart) {
        kinder.push(renderStueck(text, satzCursor, wStart, false, fett, `ws-${j}`));
      }
      const istAktiv = j === aktivIdx;
      kinder.push(
        <span
          key={`w-${j}`}
          className={istAktiv ? "lesespur-wort lesespur-wort-aktiv" : "lesespur-wort"}
          data-lesespur-aktiv={istAktiv ? "wort" : undefined}
          aria-current={istAktiv ? "true" : undefined}
        >
          {renderStueck(text, wStart, wEnde, m.ist_formel, fett, `wt-${j}`)}
        </span>,
      );
      satzCursor = Math.max(satzCursor, wEnde);
    }

    const anhang = satzAnhang.exec(text.slice(satzCursor))?.[0] ?? "";
    if (anhang) {
      kinder.push(renderStueck(text, satzCursor, satzCursor + anhang.length, false, fett, `end-${gruppenStart}`));
      satzCursor += anhang.length;
    }

    if (satzIdx === aktivSatz) {
      ausgabe.push(
        <span key={`s-${satzIdx}-${gruppenStart}`} className="lesespur-satz-aktiv" data-lesespur-aktiv="satz">
          {kinder}
        </span>,
      );
    } else {
      ausgabe.push(<Fragment key={`s-${satzIdx}-${gruppenStart}`}>{kinder}</Fragment>);
    }
    cursor = satzCursor;
  }

  if (cursor < text.length) {
    ausgabe.push(renderStueck(text, cursor, text.length, false, fett, "tail"));
  }
  return <>{ausgabe}</>;
}

/** Connects `useLesespur` and `LesespurText` for one live read-aloud text slot. */
export function LesespurZeile({
  text,
  aktiv,
  pausiert = false,
  tempo = 1,
  fallback,
}: {
  text: string;
  aktiv: boolean;
  pausiert?: boolean;
  tempo?: number;
  fallback?: ReactNode;
}) {
  const { marken, posMs } = useLesespur(text, aktiv, pausiert, tempo);
  return <LesespurText text={text} marken={marken} posMs={posMs} fallback={fallback} />;
}
