import type { CSSProperties } from "react";

// Drawings of the notebook (0.8.20, A1), made for this app: a tick, a circle, small sketches and the
// scribbled progress bar. Inline SVG in the color of the text; every stroke runs through the ink
// filter of index.html (#tinte) and can draw itself (design/notizbuch.css). Always decoration: the
// word beside a drawing carries the meaning. Line, frame and margin stroke are classes there.

/** A tick. `zieht` lets it draw itself when it appears (something was just done). */
export function Haken({ zieht }: { zieht?: boolean }) {
  return (
    <svg className={zieht ? "tinte haken zieht" : "tinte haken"} viewBox="0 0 24 24" aria-hidden="true">
      <path pathLength={1} d="M3.5 12.5C6 14.5 8 16.6 9.8 19.6 13 12.6 16.5 7 20.6 3.4" />
    </svg>
  );
}

/** The circle of the plan: empty = planned, hatched = running, full = done. */
export function Kreis({ art = "leer" }: { art?: "leer" | "laeuft" | "voll" }) {
  return (
    <svg className={`tinte kreis kreis-${art}`} viewBox="0 0 24 24" aria-hidden="true">
      <path className="rand" d="M12.6 3.6C17.6 3.3 20.9 7.4 20.5 12.2 20.2 16.8 16.6 20.6 12 20.4 7.2 20.3 3.4 16.7 3.6 11.8 3.8 7.4 7.4 3.8 12.9 3.7" />
      {art === "laeuft" && (
        <path className="schraffur" d="M6 8.4C9.6 7.9 14.4 8 18.2 8.4M4.6 11.6C9 11.2 15.6 11.3 19.6 11.8M5 14.9C9 14.4 15 14.5 19 15M7.2 17.8C10.2 17.4 13.8 17.5 16.7 17.9" />
      )}
    </svg>
  );
}

// Each sketch: strokes in the order they are drawn, the green one last.
const FORMEN = {
  // A notebook page with a tick: what is planned.
  heft: [
    "M26 14C52 12 80 13 102 15 104 36 103 60 102 80 76 82 50 81 26 80 24 58 25 36 26 14",
    "M38 32C54 31 72 33 88 31M38 47C52 46 66 48 80 46M38 62C48 61 58 63 68 61",
    "M80 58L87 66 100 48",
  ],
  // A flag: a deadline.
  fahne: [
    "M36 12C35 36 37 60 36 84",
    "M37 16C52 10 66 24 88 16 86 27 88 37 87 46 68 54 52 40 37 48",
    "M20 84C38 83 56 85 72 84",
    "M48 28C56 26 66 31 76 28",
  ],
  // A summit with a flag: the exams.
  gipfel: [
    "M10 80L44 32 60 54 76 38 112 80",
    "M6 81C40 79 82 82 118 80",
    "M44 32V14",
    "M45 15C53 13 57 19 64 17 63 21 64 24 63 27 56 29 52 24 45 26",
  ],
  // A calendar sheet: this week.
  woche: [
    "M16 22C46 20 86 21 112 22 114 42 113 62 112 78 82 80 46 79 16 78 14 60 15 40 16 22",
    "M16 36C46 35 86 36 112 35M36 12V28M92 12V28",
    "M30 50H38M52 50H60M74 50H82M96 50H102M30 64H38M52 64H60",
    "M72 62L77 68 86 56",
  ],
  // The sun coming up: the check-in.
  sonne: ["M10 70C38 68 84 71 118 69", "M38 69C38 46 86 46 86 69", "M62 34V22M42 42L34 33M82 42L90 33M30 58L19 55M94 58L105 55"],
  // Moon and stars: the check-out.
  mond: [
    "M72 16C52 20 44 46 60 62 76 76 100 66 104 48 92 60 70 56 67 38 66 29 68 22 72 16Z",
    "M30 26V36M25 31H35M44 58V64M41 61H47M20 62V66M18 64H22",
  ],
} as const;

export type SkizzeName = keyof typeof FORMEN;
export const SKIZZEN = Object.keys(FORMEN) as SkizzeName[];

/** A small sketch beside a section, like in a notebook; it draws itself when it appears. */
export function Skizze({ name }: { name: SkizzeName }) {
  const striche = FORMEN[name];
  return (
    <svg className="skizze" viewBox="0 0 128 96" aria-hidden="true">
      {striche.map((d, i) => (
        <path key={i} pathLength={1} className={i === striche.length - 1 ? "gruen" : undefined} d={d} />
      ))}
    </svg>
  );
}

/**
 * Progress as if scribbled in by hand. `anteil` from 0 to 1, `farbe` the subject's color (default:
 * the accent), `name` what a screen reader says, since the bar itself carries no text.
 */
export function Balken({ anteil, farbe, name }: { anteil: number; farbe?: string; name: string }) {
  const prozent = Math.round(Math.min(1, Math.max(0, anteil || 0)) * 100);
  return (
    <span
      className="kritzel"
      role="progressbar"
      aria-label={name}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={prozent}
      style={farbe ? ({ "--kritzel-farbe": farbe } as CSSProperties) : undefined}
    >
      <i style={{ width: `${prozent}%` }} />
    </span>
  );
}
