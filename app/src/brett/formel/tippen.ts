import { bausteine } from "./umformung";

// The typing engine of Alessio's "Umformung Testfeld" (9. 10.), ported: a line of a calculation is
// a list of pieces, and a step from the line above to the new one is a list of cursor actions
// (go there, select, delete, type), worked out from the two lines by their longest common
// subsequence. Played as frames: with a cursor that walks, selects, deletes and types piece by
// piece, or fading (what goes turns red and fades, what comes fades in blue at the same place).

/** Between the left and the right side of a line; never typed or deleted. */
export const MITTE = "\u0000";

export type Akt = ["move", number] | ["sel", number] | ["del"] | ["type", string[]];
export type Stil = "cursor" | "blend";

/** One picture of a line while it changes, and how long it stands, in ms at tempo 1. */
export type Bild = {
  tok: string[];
  /** Where the cursor stands (between pieces), `null`: no cursor. */
  caret: number | null;
  /** Selected pieces `[von, bis)`. */
  sel: [number, number] | null;
  /** Pieces that fade out right now. */
  weg: [number, number] | null;
  /** Pieces just typed (in the accent until the line stands). */
  neu: number[];
  ms: number;
  /** While the pointer puts a side formula in (E2): it points at it, takes it, drags it here, lets go. */
  maus?: "zeigt" | "greift" | "zieht" | "los";
};

/** The cursor actions that turn `a` into `b` (Testfeld `LIB.acts`): per run of changes go to its end, select, delete, type. */
export function akte(a: string[], b: string[], ab = 0): Akt[] {
  const n = a.length, m = b.length;
  const T = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) T[i][j] = a[i] === b[j] ? T[i + 1][j + 1] + 1 : Math.max(T[i + 1][j], T[i][j + 1]);
  const stuecke: { at: number; del: number; ins: string[] }[] = [];
  let h: { at: number; del: number; ins: string[] } | null = null;
  for (let i = 0, j = 0; i < n || j < m; ) {
    if (i < n && j < m && a[i] === b[j]) {
      if (h) stuecke.push(h), (h = null);
      i++, j++;
    } else if (j < m && (i >= n || T[i][j + 1] >= T[i + 1][j])) (h ??= { at: i, del: 0, ins: [] }).ins.push(b[j++]);
    else (h ??= { at: i, del: 0, ins: [] }).del++, i++;
  }
  if (h) stuecke.push(h);
  const A: Akt[] = [];
  let off = ab;
  for (const s of stuecke) {
    const p = s.at + off;
    if (s.del) A.push(["move", p + s.del], ["sel", s.del], ["del"]);
    else A.push(["move", p]);
    if (s.ins.length) A.push(["type", s.ins]);
    off += s.ins.length - s.del;
  }
  return A;
}

/** A line as pieces: left side, `MITTE`, right side. */
export const stuecke = (links: string, rechts: string): string[] => [...bausteine(links), MITTE, ...bausteine(rechts)];

/** The actions from line `a` to line `b` (both from `stuecke`), side by side: a term never crosses the sign in one run. */
export function zeilenAkte(a: string[], b: string[]): Akt[] {
  const ma = a.indexOf(MITTE), mb = b.indexOf(MITTE);
  return [...akte(a.slice(0, ma), b.slice(0, mb)), ...akte(a.slice(ma + 1), b.slice(mb + 1), mb + 1)];
}

// Times of the Testfeld, ms at tempo 1.
const T = { schritt: 110, angekommen: 250, markiere: 170, markiert: 450, loesche: 200, geloescht: 300, tippe: 260, getippt: 250, steht: 500, blendStart: 150, blendSel: 700, blendWeg: 480, blendLuecke: 200, blendNeu: 650, blendSteht: 400 };

/** The frames from `start` through `akte`, the last one is the new line standing (`ms` 0). */
export function bilder(start: string[], akte: Akt[], stil: Stil): Bild[] {
  const out: Bild[] = [];
  let tok = start.slice(), caret = tok.length, sel: [number, number] | null = null, neu: number[] = [];
  const zeige = (ms: number, mehr: Partial<Bild> = {}) => out.push({ tok: tok.slice(), caret: stil === "cursor" ? caret : null, sel, weg: null, neu: neu.slice(), ms, ...mehr });
  const dazu = (ms: number) => out.length && (out[out.length - 1].ms += ms);
  const loescheNeu = (von: number, bis: number) => (neu = neu.filter((x) => x < von).concat(neu.filter((x) => x >= bis).map((x) => x - (bis - von))));
  zeige(stil === "cursor" ? 0 : T.blendStart);
  for (const a of akte) {
    if (a[0] === "move") {
      const ziel = Math.max(0, Math.min(tok.length, a[1]));
      if (stil === "blend") caret = ziel;
      else {
        while (caret !== ziel) (caret += caret < ziel ? 1 : -1), zeige(T.schritt);
        dazu(T.angekommen);
      }
    } else if (a[0] === "sel") {
      if (stil === "blend") (sel = [caret - a[1], caret]), zeige(T.blendSel);
      else {
        for (let k = 1; k <= a[1]; k++) (sel = [caret - k, caret]), zeige(T.markiere);
        dazu(T.markiert);
      }
    } else if (a[0] === "del") {
      const r: [number, number] = sel ?? [caret - 1, caret];
      sel = null;
      if (stil === "blend") {
        zeige(T.blendWeg, { weg: r });
        tok.splice(r[0], r[1] - r[0]);
        loescheNeu(r[0], r[1]);
        caret = r[0];
        zeige(T.blendLuecke);
      } else {
        for (let i = r[1]; i > r[0]; i--) {
          tok.splice(i - 1, 1);
          loescheNeu(i - 1, i);
          caret = i - 1;
          sel = i - 1 > r[0] ? [r[0], i - 1] : null;
          zeige(T.loesche);
        }
        dazu(T.geloescht);
      }
    } else {
      const n = a[1].length;
      const schiebe = (k: number) => (neu = neu.map((x) => (x >= caret ? x + k : x)));
      if (stil === "blend") {
        schiebe(n);
        tok.splice(caret, 0, ...a[1]);
        for (let j = 0; j < n; j++) neu.push(caret + j);
        caret += n;
        zeige(T.blendNeu);
      } else {
        for (const t of a[1]) schiebe(1), tok.splice(caret, 0, t), neu.push(caret), caret++, zeige(T.tippe);
        dazu(T.getippt);
      }
    }
  }
  sel = null;
  if (stil === "cursor") out.push({ tok: tok.slice(), caret: null, sel: null, weg: null, neu: neu.slice(), ms: T.steht });
  else dazu(T.blendSteht);
  out.push({ tok: tok.slice(), caret: null, sel: null, weg: null, neu: [], ms: 0 });
  return out;
}

/** How long the frames take, ms at tempo 1. */
export const dauer = (b: Bild[]): number => b.reduce((s, x) => s + x.ms, 0);

/** The TeX of one side of a frame (`von`..`bis` of its pieces), the engine's marks in `\htmlClass`. */
export function seitenTex(b: Bild, von: number, bis: number): string {
  const out: string[] = [];
  for (let i = von; i <= bis; i++) {
    if (b.caret === i) out.push(String.raw`\htmlClass{f-caret}{\vphantom{X}}`);
    if (i === bis) break;
    const t = b.tok[i];
    const k = b.weg && i >= b.weg[0] && i < b.weg[1] ? "f-del" : b.sel && i >= b.sel[0] && i < b.sel[1] ? "f-sel" : b.neu.includes(i) ? "f-neu" : null;
    out.push(k ? `\\htmlClass{${k}}{${t}}` : t);
  }
  return out.join(" ");
}

// Times of putting a side formula in (Alessio, 11. 12.: first point at it, then take it and drag).
const E = { zeigt: 1800, greift: 400, zieht: 1100 };

/**
 * Putting a side formula in (0.8.34, E2): fading, but before the first run that goes, the pointer
 * shows the side formula, takes it and drags it onto that run, which lights up; then it lets go,
 * the run fades red and the new pieces fade in at the same place. `traegt`: the pieces it carries.
 * Without a run that goes there is nothing to drag onto: plain fading.
 */
export function einsetzBilder(start: string[], akte: Akt[]): { bilder: Bild[]; traegt: string } {
  const b = bilder(start, akte, "blend");
  const i = b.findIndex((x) => x.sel);
  const nach = akte.findIndex((a) => a[0] === "sel");
  const tippt = akte.slice(nach).find((a) => a[0] === "type") as ["type", string[]] | undefined;
  if (i < 1 || !tippt) return { bilder: b, traegt: "" };
  const vor = { ...b[i - 1], ms: E.zeigt, maus: "zeigt" as const };
  const greift = { ...b[i], ms: E.greift, maus: "greift" as const };
  const zieht = { ...b[i], ms: E.zieht, maus: "zieht" as const };
  const los = { ...b[i + 1], maus: "los" as const };
  return { bilder: [...b.slice(0, i), vor, greift, zieht, los, ...b.slice(i + 2)], traegt: tippt[1].join(" ") };
}
