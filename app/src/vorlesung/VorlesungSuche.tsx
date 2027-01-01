import type { ReactNode } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { falte, normalisiere } from "../lernen/liste";
import "./vorlesung.css";

export interface SuchAbschnitt {
  titel: string;
  marker: readonly { text: string }[];
  stuecke: readonly { text: string }[];
}

/** Same rule as `falte()` in `../lernen/liste`, while keeping original UTF-16 [start, end) spans. */
function falteMitSpans(
  heu: string,
  starts: number[],
  enden: number[],
): { text: string; starts: number[]; enden: number[] } {
  let text = "";
  const fStarts: number[] = [];
  const fEnden: number[] = [];
  for (let i = 0; i < heu.length; ) {
    const c = heu[i];
    const istDigraph =
      (c === "a" || c === "o" || c === "u") &&
      heu[i + 1] === "e" &&
      !(c === "u" && i > 0 && "aeq".includes(heu[i - 1]) && heu[i + 2] !== "b");
    text += c;
    fStarts.push(starts[i]);
    if (istDigraph) {
      fEnden.push(enden[i + 1]);
      i += 2;
    } else {
      fEnden.push(enden[i]);
      i += 1;
    }
  }
  return { text, starts: fStarts, enden: fEnden };
}

function sucheSpans(
  heu: string,
  starts: number[],
  enden: number[],
  nadel: string,
): [number, number][] {
  const treffer: [number, number][] = [];
  let pos = 0;
  while (pos <= heu.length - nadel.length) {
    const fund = heu.indexOf(nadel, pos);
    if (fund === -1) break;
    const fundEnde = fund + nadel.length;
    const origStart = starts[fund];
    const origEnde = enden[fundEnde - 1];
    treffer.push([origStart, origEnde]);
    // Skip remaining expanded chars (e.g. second "s" of "ß") so original spans never overlap.
    pos = fundEnde;
    while (pos < starts.length && starts[pos] < origEnde) pos += 1;
  }
  return treffer;
}

/** Finds non-overlapping match spans as UTF-16 [start, end) offsets in the original text. */
function findeTreffer(text: string, suchbegriff: string): [number, number][] {
  const nadel = normalisiere(suchbegriff.trim());
  if (!nadel || !text) return [];
  let heu = "";
  const starts: number[] = [];
  const enden: number[] = [];
  for (let i = 0; i < text.length; ) {
    const cp = text.codePointAt(i)!;
    const len = cp > 0xffff ? 2 : 1;
    const norm = normalisiere(text.slice(i, i + len));
    if (norm.length === 0) {
      // Attach combining diacritics to the preceding base character's span.
      if (enden.length > 0) enden[enden.length - 1] = i + len;
    } else {
      for (let j = 0; j < norm.length; j += 1) {
        starts.push(i);
        enden.push(i + len);
      }
      heu += norm;
    }
    i += len;
  }
  const exakt = sucheSpans(heu, starts, enden, nadel);
  const fNadel = falte(nadel);
  const gefaltet = falteMitSpans(heu, starts, enden);
  if (gefaltet.text === heu && fNadel === nadel) return exakt;
  const fTreffer = sucheSpans(gefaltet.text, gefaltet.starts, gefaltet.enden, fNadel);
  if (fTreffer.length === 0) return exakt;
  if (exakt.length === 0) return fTreffer;
  // Prefer shorter (exact) span on equal start; skip any overlap.
  const kombiniert = [...exakt, ...fTreffer].sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const treffer: [number, number][] = [];
  let letztesEnde = 0;
  for (const span of kombiniert) {
    if (span[0] >= letztesEnde) {
      treffer.push(span);
      letztesEnde = span[1];
    }
  }
  return treffer;
}

/** Counts case-, umlaut-, and ß/ss-insensitive, non-overlapping literal occurrences (regex-safe). */
export function zaehleTreffer(text: string, suchbegriff: string): number {
  return findeTreffer(text, suchbegriff).length;
}

/** Counts matches across all visible lecture sections in DOM render order. */
export function zaehleVorlesungTreffer(
  abschnitte: readonly SuchAbschnitt[],
  suchbegriff: string,
): number {
  if (!suchbegriff.trim()) return 0;
  let summe = 0;
  for (const ab of abschnitte) {
    summe += zaehleTreffer(ab.titel, suchbegriff);
    for (const m of ab.marker) {
      if (m.text) summe += zaehleTreffer(m.text, suchbegriff);
    }
    for (const s of ab.stuecke) {
      summe += zaehleTreffer(s.text, suchbegriff);
    }
  }
  return summe;
}

/** Splits text into plain segments and React <mark> elements without innerHTML. */
export function markiereText(
  text: string,
  suchbegriff: string,
  startIndex: number,
  aktivIndex: number,
): { inhalt: ReactNode; anzahl: number } {
  const treffer = findeTreffer(text, suchbegriff);
  if (treffer.length === 0) return { inhalt: text, anzahl: 0 };
  const teile: ReactNode[] = [];
  let pos = 0;
  for (let i = 0; i < treffer.length; i += 1) {
    const [fundStart, fundEnde] = treffer[i];
    if (fundStart > pos) teile.push(text.slice(pos, fundStart));
    const idx = startIndex + i;
    const istAktiv = idx === aktivIndex;
    teile.push(
      <mark
        key={idx}
        className={istAktiv ? "vl-fund vl-fund-aktiv" : "vl-fund"}
        data-fund-idx={idx}
        data-aktiv={istAktiv ? "true" : undefined}
      >
        {text.slice(fundStart, fundEnde)}
      </mark>,
    );
    pos = fundEnde;
  }
  if (pos < text.length) teile.push(text.slice(pos));
  return { inhalt: teile, anzahl: treffer.length };
}

/** Compact live search bar for a lecture view: counter, prev/next wrap navigation, Esc/× clear. */
export function VorlesungSuche({
  wert,
  gesamt,
  aktiv,
  onChange,
  onSprung,
  onLeeren,
}: {
  wert: string;
  gesamt: number;
  aktiv: number;
  onChange: (neu: string) => void;
  onSprung: (delta: 1 | -1) => void;
  onLeeren: () => void;
}) {
  const [sprache] = useAppSprache();
  const hatSuche = wert.trim().length > 0;
  return (
    <div
      className="vl-suche"
      role="search"
      aria-label={uebersetze(sprache, "Vorlesung durchsuchen", "Search lecture")}
    >
      <input
        type="search"
        aria-label={uebersetze(sprache, "Text durchsuchen", "Search text")}
        placeholder={uebersetze(sprache, "Im Text suchen", "Search in text")}
        value={wert}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          // The input method keeps the key (no preventDefault), but its Escape must not close anything around the field.
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
            if (e.key === "Escape") e.stopPropagation();
            return;
          }
          if (e.key === "Enter") {
            e.preventDefault();
            if (gesamt > 0) onSprung(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape" && wert.length > 0) {
            e.preventDefault();
            e.stopPropagation();
            e.nativeEvent.stopPropagation();
            onLeeren();
          }
        }}
      />
      {hatSuche && (
        <>
          <span
            className="vl-suche-stand klein"
            aria-live="polite"
            data-testid="vorlesung-suche-stand"
          >
            {gesamt > 0 ? `${aktiv + 1} / ${gesamt}` : uebersetze(sprache, "0 Treffer", "0 matches")}
          </span>
          <button
            type="button"
            className="vl-suche-knopf"
            aria-label={uebersetze(sprache, "Vorheriger Treffer", "Previous match")}
            disabled={gesamt === 0}
            onClick={() => onSprung(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="vl-suche-knopf"
            aria-label={uebersetze(sprache, "Nächster Treffer", "Next match")}
            disabled={gesamt === 0}
            onClick={() => onSprung(1)}
          >
            ↓
          </button>
        </>
      )}
      {wert.length > 0 && (
        <button
          type="button"
          className="vl-suche-knopf"
          aria-label={uebersetze(sprache, "Suche leeren", "Clear search")}
          onClick={onLeeren}
        >
          ×
        </button>
      )}
    </div>
  );
}
