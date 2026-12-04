import type { Stufe, ThemaZeile } from "../api";
import {
  stufenKlasse,
  stufenWort,
  stufenZeichen,
  themenStand,
  type ThemenStand,
} from "./faecher-darstellung";

/** Small stage mark: color, form and letter (readable without color). */
export function StufenMarke({ stufe }: { stufe: Stufe | null }) {
  return (
    <span className={`mk mk-${stufenKlasse(stufe)}`} title={stufenWort(stufe)} aria-label={stufenWort(stufe)}>
      {stufenZeichen(stufe)}
    </span>
  );
}

const TEILE: readonly [keyof ThemenStand, string, Stufe | null][] = [
  ["a", "A", "A"],
  ["av", "A?", "A?"],
  ["h", "H", "H"],
  ["c", "C", "C"],
  ["offen", "offen", null],
];

/** Stage bar of a subject (topics, most done first) with the counts underneath. */
export function StufenBalken({ themen }: { themen: readonly Pick<ThemaZeile, "stufe">[] }) {
  const s = themenStand(themen);
  const text = TEILE.filter(([k]) => s[k] > 0)
    .map(([k, name]) => `${s[k]} ${name}`)
    .join(", ");
  return (
    <div className="stufen-balken">
      <div className="sbar" role="img" aria-label={text || "noch keine Themen"} title={text}>
        {s.gesamt > 0 &&
          TEILE.filter(([k]) => k !== "offen" && s[k] > 0).map(([k]) => (
            <i key={k} className={`s-${k}`} style={{ width: `${(s[k] / s.gesamt) * 100}%` }} />
          ))}
      </div>
      <ul className="zaehler" aria-hidden="true">
        {TEILE.map(([k, name, stufe]) => (
          <li key={k} className={s[k] === 0 ? "null" : undefined}>
            <StufenMarke stufe={stufe} />
            <b>{s[k]}</b>
            {k === "offen" && <span>{name}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
