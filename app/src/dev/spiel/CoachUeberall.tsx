import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import "../../schreiben/schreiben.css";

// DEV: the writing coach's marks wherever he types in a plain text field (sheet notes, the tutor's
// input, Feynman). Notes already have the real coach (MdDatei), LaTeX its own marks. A text field
// cannot underline words itself, so a mirror of the field lies over it with transparent text and
// only the coach's lines visible. The marks are fake: a few fixed patterns, no core check.
// shortcut: fake patterns; the real thing sends the text to `schreiben_marken` like MdDatei does.

type Art = "falsch" | "grammatik" | "zeichen";
const MUSTER: [RegExp, Art, string][] = [
  [/\b(gleichmässig|Wiederstand|warscheinlich|vorraus|seperat)\b/gi, "falsch", "Rechtschreibung"],
  [/\bdas(?= (ich|du|er|sie|es|man|wir)\b)/gi, "grammatik", "„dass“ nach einem Satz, der etwas einleitet"],
  [/\b(\p{L}+) \1\b/giu, "grammatik", "Wort doppelt"],
  [/ ,| \.(?!\d)/g, "zeichen", "Leerzeichen vor dem Satzzeichen"],
];

type Stelle = { von: number; bis: number; art: Art; hinweis: string };

/** Marks of the fake coach in `text`, in order and without overlaps. */
export function coachStellen(text: string): Stelle[] {
  const alle = MUSTER.flatMap(([re, art, hinweis]) => [...text.matchAll(re)].map((m) => ({ von: m.index!, bis: m.index! + m[0].length, art, hinweis })));
  alle.sort((a, b) => a.von - b.von);
  let bis = 0;
  return alle.filter((s) => s.von >= bis && ((bis = s.bis), true));
}

/** The style a mirror needs to put each letter where the field draws it. */
const GLEICH = ["font", "letterSpacing", "lineHeight", "padding", "borderWidth", "boxSizing", "textIndent", "tabSize"] as const;

export function CoachUeberall() {
  const [feld, setFeld] = useState<HTMLTextAreaElement | null>(null);
  const [, neu] = useState(0);
  useEffect(() => {
    const an = (e: FocusEvent) => setFeld(e.target instanceof HTMLTextAreaElement ? e.target : null);
    const tippt = () => neu((x) => x + 1);
    document.addEventListener("focusin", an);
    document.addEventListener("input", tippt, true);
    document.addEventListener("scroll", tippt, true);
    window.addEventListener("resize", tippt);
    return () => {
      document.removeEventListener("focusin", an);
      document.removeEventListener("input", tippt, true);
      document.removeEventListener("scroll", tippt, true);
      window.removeEventListener("resize", tippt);
    };
  }, []);
  if (!feld?.isConnected) return null;
  const stellen = coachStellen(feld.value);
  if (!stellen.length) return null;
  const r = feld.getBoundingClientRect();
  const cs = getComputedStyle(feld);
  const stil = Object.fromEntries(GLEICH.map((k) => [k, cs[k]]));
  const teile: (string | Stelle)[] = [];
  let i = 0;
  for (const s of stellen) {
    teile.push(feld.value.slice(i, s.von), s);
    i = s.bis;
  }
  teile.push(feld.value.slice(i));
  return createPortal(
    <>
      <div
        aria-hidden="true"
        style={{
          ...stil,
          position: "fixed",
          left: r.left,
          top: r.top,
          width: r.width,
          height: r.height,
          overflow: "hidden",
          whiteSpace: "pre-wrap",
          overflowWrap: "break-word",
          borderColor: "transparent",
          borderStyle: "solid",
          color: "transparent",
          pointerEvents: "none",
          zIndex: "var(--z-vollbild)",
        }}>
        <div style={{ transform: `translateY(${-feld.scrollTop}px)` }}>
          {teile.map((t, k) => (typeof t === "string" ? t : <span key={k} className={`schreib-${t.art}`}>{feld.value.slice(t.von, t.bis)}</span>))}
        </div>
      </div>
      <div className="gedaempft" style={{ position: "fixed", left: r.left, top: r.bottom + 2, fontSize: "var(--t-xs)", pointerEvents: "none", zIndex: "var(--z-vollbild)" }}>
        Schreib-Coach: {stellen.map((s) => s.hinweis).join(" · ")}
      </div>
    </>,
    document.body,
  );
}
