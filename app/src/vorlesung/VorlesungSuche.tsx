import type { ReactNode } from "react";
import "./vorlesung.css";

export interface SuchAbschnitt {
  titel: string;
  marker: readonly { text: string }[];
  stuecke: readonly { text: string }[];
}

/** Counts case-insensitive, non-overlapping literal occurrences (regex-safe). */
export function zaehleTreffer(text: string, suchbegriff: string): number {
  const nadel = suchbegriff.trim().toLowerCase();
  if (!nadel || !text) return 0;
  const heu = text.toLowerCase();
  let anzahl = 0;
  let pos = 0;
  while (pos <= heu.length - nadel.length) {
    const fund = heu.indexOf(nadel, pos);
    if (fund === -1) break;
    anzahl += 1;
    pos = fund + nadel.length;
  }
  return anzahl;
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
  const nadel = suchbegriff.trim().toLowerCase();
  if (!nadel || !text) return { inhalt: text, anzahl: 0 };
  const heu = text.toLowerCase();
  let pos = 0;
  let anzahl = 0;
  const teile: ReactNode[] = [];
  while (pos <= heu.length - nadel.length) {
    const fund = heu.indexOf(nadel, pos);
    if (fund === -1) break;
    if (fund > pos) teile.push(text.slice(pos, fund));
    const idx = startIndex + anzahl;
    const istAktiv = idx === aktivIndex;
    teile.push(
      <mark
        key={idx}
        className={istAktiv ? "vl-fund vl-fund-aktiv" : "vl-fund"}
        data-fund-idx={idx}
        data-aktiv={istAktiv ? "true" : undefined}
      >
        {text.slice(fund, fund + nadel.length)}
      </mark>,
    );
    anzahl += 1;
    pos = fund + nadel.length;
  }
  if (anzahl === 0) return { inhalt: text, anzahl: 0 };
  if (pos < text.length) teile.push(text.slice(pos));
  return { inhalt: teile, anzahl };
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
  const hatSuche = wert.trim().length > 0;
  return (
    <div className="vl-suche" role="search" aria-label="Vorlesung durchsuchen">
      <input
        type="search"
        aria-label="Text durchsuchen"
        placeholder="Im Text suchen"
        value={wert}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter") {
            e.preventDefault();
            if (gesamt > 0) onSprung(e.shiftKey ? -1 : 1);
          } else if (e.key === "Escape" && wert.length > 0) {
            e.preventDefault();
            e.stopPropagation();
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
            {gesamt > 0 ? `${aktiv + 1} / ${gesamt}` : "0 Treffer"}
          </span>
          <button
            type="button"
            className="vl-suche-knopf"
            aria-label="Vorheriger Treffer"
            disabled={gesamt === 0}
            onClick={() => onSprung(-1)}
          >
            ↑
          </button>
          <button
            type="button"
            className="vl-suche-knopf"
            aria-label="Nächster Treffer"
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
          aria-label="Suche leeren"
          onClick={onLeeren}
        >
          ×
        </button>
      )}
    </div>
  );
}
