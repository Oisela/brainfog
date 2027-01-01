/** Result of a three-way merge between the last known baseline, local edits, and a remote update. */
export type DreiWegeErgebnis =
  | { art: "unveraendert"; text: string }
  | { art: "remote-uebernommen"; text: string }
  | { art: "zusammengefuehrt"; text: string }
  | { art: "konflikt"; basis: string; lokal: string; remote: string };

interface Hunk {
  von: number;
  bis: number;
  ersatz: string[];
}

// Guard against quadratic DP memory on unusually large notes.
const MAX_ABSAETZE = 1500;

function normalisiere(text: string): string {
  return text.replace(/\r\n/g, "\n");
}

function inAbsaetze(text: string): string[] {
  if (text === "") return [];
  return text.split(/\n[ \t]*\n+/);
}

/** Longest common subsequence matches `[basisIndex, neuIndex]` in ascending order. */
function lcsPaare(a: readonly string[], b: readonly string[]): [number, number][] {
  const m = a.length;
  const n = b.length;
  const dp: Uint32Array[] = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const paare: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      paare.push([i, j]);
      i++;
      j++;
    } else if (dp[i + 1][j] >= dp[i][j + 1]) {
      i++;
    } else {
      j++;
    }
  }
  return paare;
}

function hunksGegenBasis(basis: readonly string[], neu: readonly string[]): Hunk[] {
  const paare = lcsPaare(basis, neu);
  paare.push([basis.length, neu.length]);
  const hunks: Hunk[] = [];
  let pb = 0;
  let pn = 0;
  for (const [bi, ni] of paare) {
    if (pb !== bi || pn !== ni) {
      hunks.push({ von: pb, bis: bi, ersatz: neu.slice(pn, ni) });
    }
    pb = bi + 1;
    pn = ni + 1;
  }
  return hunks;
}

function gleicherHunk(a: Hunk, b: Hunk): boolean {
  if (a.von !== b.von || a.bis !== b.bis || a.ersatz.length !== b.ersatz.length) return false;
  for (let i = 0; i < a.ersatz.length; i++) {
    if (a.ersatz[i] !== b.ersatz[i]) return false;
  }
  return true;
}

function ueberlappen(a: Hunk, b: Hunk): boolean {
  const aEinf = a.von === a.bis;
  const bEinf = b.von === b.bis;
  if (aEinf && bEinf) return a.von === b.von;
  if (aEinf) return b.von < a.von && a.von < b.bis;
  if (bEinf) return a.von < b.von && b.von < a.bis;
  return a.von < b.bis && b.von < a.bis;
}

/**
 * Three-way paragraph merge for concurrent edits across devices.
 * Disjoint paragraph changes merge cleanly; edits touching the same paragraph report a conflict
 * so no text is silently overwritten.
 */
export function fuehreTextDreiWegeZusammen(basis: string, lokal: string, remote: string): DreiWegeErgebnis {
  if (remote === basis) return { art: "unveraendert", text: lokal };
  if (lokal === basis) return { art: "remote-uebernommen", text: remote };
  if (lokal === remote) return { art: "unveraendert", text: lokal };

  const bNorm = normalisiere(basis);
  const lNorm = normalisiere(lokal);
  const rNorm = normalisiere(remote);
  if (rNorm === bNorm) return { art: "unveraendert", text: lokal };
  if (lNorm === bNorm) return { art: "remote-uebernommen", text: remote };
  if (lNorm === rNorm) return { art: "unveraendert", text: lokal };

  const bTeile = inAbsaetze(bNorm);
  const lTeile = inAbsaetze(lNorm);
  const rTeile = inAbsaetze(rNorm);

  if (bTeile.length > MAX_ABSAETZE || lTeile.length > MAX_ABSAETZE || rTeile.length > MAX_ABSAETZE) {
    return { art: "konflikt", basis, lokal, remote };
  }

  const lHunks = hunksGegenBasis(bTeile, lTeile);
  const rHunks = hunksGegenBasis(bTeile, rTeile);

  const kombiniert: Hunk[] = [];
  for (const lh of lHunks) {
    let doppelt = false;
    for (const rh of rHunks) {
      if (ueberlappen(lh, rh)) {
        if (gleicherHunk(lh, rh)) {
          doppelt = true;
        } else {
          return { art: "konflikt", basis, lokal, remote };
        }
      }
    }
    if (!doppelt) kombiniert.push(lh);
  }
  for (const rh of rHunks) kombiniert.push(rh);

  kombiniert.sort((a, b) => a.von - b.von || a.bis - b.bis);

  const erg: string[] = [];
  let pos = 0;
  for (const h of kombiniert) {
    for (let i = pos; i < h.von; i++) erg.push(bTeile[i]);
    for (const s of h.ersatz) erg.push(s);
    pos = h.bis;
  }
  for (let i = pos; i < bTeile.length; i++) erg.push(bTeile[i]);

  return { art: "zusammengefuehrt", text: erg.join("\n\n") };
}

/** Stacks both versions separated by a horizontal rule so neither side's text is lost. */
export function verbindeBeideFassungen(lokal: string, remote: string): string {
  const a = lokal.trimEnd();
  const b = remote.trimStart();
  if (!a) return remote;
  if (!b) return lokal;
  return `${a}\n\n---\n\n${b}`;
}
