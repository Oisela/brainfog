import { LruCache } from "../../markdown/cache";
import { FORMEL_CACHE_MAX, formelFehler, formelTeile, renderFormel, type Vertrauen } from "../../markdown/render";
import type { BrettRechenzeile } from "../../../../typen/BrettRechenzeile";

// The formula engine (0.6, A3): it checks every formula before it shows and works out, from two
// lines of a calculation, what goes away and what is new. The tutor only writes the lines.

/** The formula inside exactly one `$…$` (contract of `formel` and of both sides of a line), else `null`. */
export const innen = (quelle: string): string | null => /^\$((?:\\[\s\S]|[^$\\])+)\$$/.exec(quelle)?.[1] ?? null;

// KaTeX is the slow part and the board draws often: each formula is asked once.
const fehler = new LruCache<string>(FORMEL_CACHE_MAX);

/** What KaTeX says is wrong with a formula, `null` if it sets. */
export function setzFehler(tex: string): string | null {
  let f = fehler.get(tex);
  if (f === undefined) fehler.set(tex, (f = formelFehler(tex, false) ?? ""));
  return f || null;
}

/**
 * The set formula, or `null` when KaTeX cannot set it: then nothing of it may reach the board.
 * Asked with errors thrown: left to itself KaTeX would show an unknown command as grey source.
 */
export const gesetzt = (tex: string, vertrauen: Vertrauen): string | null => (setzFehler(tex) === null ? renderFormel(tex, false, vertrauen) : null);

/** What is wrong with a line of a calculation, in KaTeX's words for the tutor; `null` if it sets. */
export function zeilenFehler(z: BrettRechenzeile): string | null {
  for (const quelle of [z.links, z.rechts]) {
    const tex = innen(quelle);
    if (tex === null) return `„${quelle}“ ist nicht genau eine Formel in $…$`;
    const f = setzFehler("\\displaystyle " + tex);
    if (f !== null) return f;
  }
  return z.zeichen === undefined ? null : setzFehler(z.zeichen);
}

/** What is wrong with the first formula in a text with `$…$` that does not set (title, note); `null` if all set. */
export function textFehler(text: string | undefined): string | null {
  for (const t of formelTeile(text ?? "")) {
    const f = t.formel ? setzFehler(t.wert) : null;
    if (f !== null) return f;
  }
  return null;
}

// Commands that take their argument also without braces (`\vec E`, `\frac12`).
const EIN = /^(vec|hat|bar|dot|ddot|tilde|sqrt|mathbf|mathrm|mathcal|mathbb|mathit|boldsymbol|bm|overline|underline|widehat|widetilde|text|operatorname)$/;
const ZWEI = /^([dt]?frac|binom)$/;
const NAME = /\\([a-zA-Z]+|[\s\S]?)/y;
const ZAHL = /\d+(?:(?:\.|\{,\})\d+)?/y;

/**
 * A formula cut into the pieces that come and go as one: a symbol or number with its indices and
 * powers, a command with its arguments, a `{…}` group, `\left…\right`, an environment. Never
 * throws and always ends, also on a formula that does not close; joined, the pieces are the formula.
 */
export function bausteine(tex: string): string[] {
  const n = tex.length;
  const leer = (i: number) => {
    while (i < n && /\s/.test(tex[i])) i++;
    return i;
  };
  // After the `}` that closes the `{` at `i`.
  const gruppe = (i: number) => {
    for (let tiefe = 0; i < n; i++) {
      if (tex[i] === "\\") i++;
      else if (tex[i] === "{") tiefe++;
      else if (tex[i] === "}" && --tiefe === 0) return i + 1;
    }
    return n;
  };
  // After the `\zu` that closes the `\auf` just read, nested ones counted (skipping `\\` line breaks).
  const paar = (i: number, auf: string, zu: string) => {
    const re = new RegExp(String.raw`\\(?:\\|(${auf}|${zu})(?![a-zA-Z]))`, "g");
    re.lastIndex = i;
    let tiefe = 1;
    for (let m; (m = re.exec(tex)); ) {
      if (!m[1]) continue;
      if (m[1] === auf) tiefe++;
      else if (--tiefe === 0) return m.index + m[0].length;
    }
    return n;
  };
  const befehl = (i: number) => {
    NAME.lastIndex = i;
    return NAME.exec(tex)![1];
  };
  // One piece without its scripts; `einzeln` as TeX reads an argument: one digit, not the number.
  const atom = (i: number, einzeln = false): number => {
    if (i >= n) return n;
    if (tex[i] === "{") return gruppe(i);
    if (tex[i] !== "\\") {
      ZAHL.lastIndex = i;
      const zahl = einzeln ? null : ZAHL.exec(tex);
      return i + (zahl ? zahl[0].length : tex.codePointAt(i)! > 0xffff ? 2 : 1);
    }
    const name = befehl(i);
    let e = i + 1 + name.length;
    // A size command only sets with its delimiter (`\big(`, `\Bigl[`, `\bigg\|`).
    if (/^[bB]igg?[lrm]?$/.test(name)) return atom(leer(e), true);
    if (name === "left") {
      // With its closing delimiter (`)`, `.`, `\rangle`).
      e = leer(paar(e, "left", "right"));
      return e >= n ? n : tex[e] === "\\" ? e + 1 + befehl(e).length : e + 1;
    }
    if (name === "begin") {
      e = leer(paar(e, "begin", "end"));
      return tex[e] === "{" ? gruppe(e) : e;
    }
    if (name === "sqrt" && tex[leer(e)] === "[") {
      const zu = tex.indexOf("]", e);
      e = zu < 0 ? n : zu + 1;
    }
    let args = 0;
    for (let j = leer(e); tex[j] === "{"; j = leer(e)) {
      e = gruppe(j);
      args++;
    }
    for (const soll = ZWEI.test(name) ? 2 : EIN.test(name) ? 1 : 0; args < soll && leer(e) < n; args++) e = atom(leer(e), true);
    return e;
  };
  const stuecke: string[] = [];
  for (let i = leer(0); i < n; ) {
    let e = atom(i);
    // Scripts and `\limits` belong to the piece before them; alone they do not set.
    for (let j = leer(e); j < n; j = leer(e)) {
      if ("^_'".includes(tex[j])) e = tex[j] === "'" ? j + 1 : Math.max(j + 1, atom(leer(j + 1), true));
      else if (/^\\(no)?limits(?![a-zA-Z])/.test(tex.slice(j, j + 10))) e = j + (tex[j + 1] === "n" ? 9 : 7);
      else break;
    }
    stuecke.push(tex.slice(i, e));
    i = leer(e);
  }
  return stuecke;
}

/** Which pieces of `a` are not in `b` and the other way round (longest common subsequence). */
function vergleich(a: string[], b: string[]): [boolean[], boolean[]] {
  const lang = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) lang[i][j] = a[i] === b[j] ? lang[i + 1][j + 1] + 1 : Math.max(lang[i + 1][j], lang[i][j + 1]);
  }
  const weg = a.map(() => true), neu = b.map(() => true);
  for (let i = 0, j = 0; i < a.length && j < b.length; ) {
    if (a[i] === b[j]) weg[i++] = neu[j++] = false;
    else if (lang[i + 1][j] >= lang[i][j + 1]) i++;
    else j++;
  }
  return [weg, neu];
}

/** The formula with each run of marked pieces in `\htmlClass{klasse}{…}`. */
function markiert(tex: string, stuecke: string[], an: boolean[], klasse: string): string {
  if (!an.includes(true)) return tex;
  const mit = stuecke.map((s, i) => (an[i] && !an[i - 1] ? `\\htmlClass{${klasse}}{` : "") + s + (an[i] && !an[i + 1] ? "}" : "")).join(" ");
  // A mark can cut a command from its argument (`\underbrace x`); then the whole side changes.
  // shortcut: a mark also changes the spacing around an operator a little, so the line can shift
  // by a pixel when it settles; upgrade (measure and hold the width) if that is seen.
  return gesetzt(mit, "umformung") === null ? `\\htmlClass{${klasse}}{${tex}}` : mit;
}

export type Seiten = { links: string; rechts: string };

/**
 * From the line above (`vorher`) to the new one (`nachher`), both sides without their `$`: the old
 * line with what goes away marked `f-weg`, the new one with what is new marked `f-neu`, and how it
 * is shown (v0.6, "Formeln"): with the cursor where it is about *where to* (a term goes over to
 * the other side, something is inserted, or the note says "rüberbringen", "ausklammern",
 * "einfügen"), else fading out and in at the same place. Both sides must set.
 */
export function umformung(vorher: Seiten, nachher: Seiten, warum = ""): { alt: Seiten; neu: Seiten; weg: boolean; kommt: boolean; cursor: boolean } {
  const seite = (k: keyof Seiten) => {
    const a = bausteine(vorher[k]), b = bausteine(nachher[k]);
    const [weg, neu] = vergleich(a, b);
    return { alt: markiert(vorher[k], a, weg, "f-weg"), neu: markiert(nachher[k], b, neu, "f-neu"), weg: weg.includes(true), kommt: neu.includes(true) };
  };
  const l = seite("links"), r = seite("rechts");
  const weg = l.weg || r.weg, kommt = l.kommt || r.kommt;
  const rueber = (a: typeof l, b: typeof l) => a.weg && !a.kommt && b.kommt;
  return {
    alt: { links: l.alt, rechts: r.alt },
    neu: { links: l.neu, rechts: r.neu },
    weg,
    kommt,
    cursor: /rüber|ausklammer|einfüg/i.test(warum) || rueber(l, r) || rueber(r, l) || (kommt && !weg),
  };
}
