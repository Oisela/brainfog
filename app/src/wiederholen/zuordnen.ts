/**
 * Pure matching-exercise ("Zuordnen") logic (#2644): deterministic right-column shuffling,
 * strict 1:1 pairing/reassigning/unlinking, evaluation, and partial reset of wrong pairs.
 */

export interface ZuordnenPaar {
  id: string;
  links: string;
  rechts: string;
}

/** Strict 1:1 map from `linksId` to `rechtsId`. */
export type Zuordnungen = Record<string, string>;

export interface ZuordnenPaarBefund {
  paarId: string;
  gewaehltRechtsId: string | null;
  richtig: boolean;
}

export interface ZuordnenErgebnis {
  gesamt: number;
  richtig: number;
  falsch: number;
  offen: number;
  alleRichtig: boolean;
  versuch: number;
  paare: ZuordnenPaarBefund[];
}

export interface MischOptionen {
  /** Optional deterministic seed; defaults to a hash of the pair IDs. */
  seed?: number | string;
  /** Explicit order of right-side pair IDs (takes precedence over `seed`). */
  rechtsReihenfolge?: readonly string[];
}

/** FNV-1a 32-bit hash for deterministic seeding from string or number. */
function hashSeed(wert: number | string): number {
  const text = String(wert);
  let h = 2166136261;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mulberry32 PRNG returning values in [0, 1). */
function mulberry32(start: number): () => number {
  let s = start >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Deterministically orders the right column. Uses `rechtsReihenfolge` if provided,
 * otherwise Fisher-Yates with a seeded PRNG. For >= 2 pairs, avoids returning the
 * exact identity order so the learner never gets a trivially aligned exercise.
 */
export function mischeRechts(paare: readonly ZuordnenPaar[], optionen: MischOptionen = {}): ZuordnenPaar[] {
  if (paare.length <= 1) return [...paare];

  if (optionen.rechtsReihenfolge && optionen.rechtsReihenfolge.length > 0) {
    const nachId = new Map(paare.map((p) => [p.id, p]));
    const gesehen = new Set<string>();
    const geordnet: ZuordnenPaar[] = [];
    for (const id of optionen.rechtsReihenfolge) {
      const p = nachId.get(id);
      if (p && !gesehen.has(id)) {
        gesehen.add(id);
        geordnet.push(p);
      }
    }
    for (const p of paare) {
      if (!gesehen.has(p.id)) geordnet.push(p);
    }
    return geordnet;
  }

  const rohSeed = optionen.seed ?? paare.map((p) => p.id).join("|");
  const zufall = mulberry32(hashSeed(rohSeed));
  const liste = [...paare];
  for (let i = liste.length - 1; i > 0; i--) {
    const j = Math.floor(zufall() * (i + 1));
    [liste[i], liste[j]] = [liste[j], liste[i]];
  }
  if (liste.every((p, idx) => p.id === paare[idx].id)) {
    liste.push(liste.shift()!);
  }
  return liste;
}

/** Links `linksId` ↔ `rechtsId` with strict 1:1 semantics (detaches any prior partner on either side). */
export function verknuepfe(stand: Zuordnungen, linksId: string, rechtsId: string): Zuordnungen {
  const neu: Zuordnungen = {};
  for (const [l, r] of Object.entries(stand)) {
    if (l !== linksId && r !== rechtsId) neu[l] = r;
  }
  neu[linksId] = rechtsId;
  return neu;
}

/** Removes the link starting at `linksId`, if any. */
export function loeseLinks(stand: Zuordnungen, linksId: string): Zuordnungen {
  if (!(linksId in stand)) return stand;
  const neu = { ...stand };
  delete neu[linksId];
  return neu;
}

/** Removes the link pointing to `rechtsId`, if any. */
export function loeseRechts(stand: Zuordnungen, rechtsId: string): Zuordnungen {
  let geaendert = false;
  const neu: Zuordnungen = {};
  for (const [l, r] of Object.entries(stand)) {
    if (r === rechtsId) geaendert = true;
    else neu[l] = r;
  }
  return geaendert ? neu : stand;
}

/** Finds the left ID paired with `rechtsId`, or `null`. */
export function findeLinksZuRechts(stand: Zuordnungen, rechtsId: string): string | null {
  for (const [l, r] of Object.entries(stand)) {
    if (r === rechtsId) return l;
  }
  return null;
}

/** Evaluates all pairs against the current 1:1 links. */
export function werteAus(paare: readonly ZuordnenPaar[], stand: Zuordnungen, versuch: number): ZuordnenErgebnis {
  let richtig = 0;
  let falsch = 0;
  let offen = 0;
  const befunde: ZuordnenPaarBefund[] = paare.map((p) => {
    const gewaehlt = stand[p.id] || null;
    if (gewaehlt === null) {
      offen++;
      return { paarId: p.id, gewaehltRechtsId: null, richtig: false };
    }
    const ok = gewaehlt === p.id;
    if (ok) richtig++;
    else falsch++;
    return { paarId: p.id, gewaehltRechtsId: gewaehlt, richtig: ok };
  });
  return {
    gesamt: paare.length,
    richtig,
    falsch,
    offen,
    alleRichtig: paare.length > 0 && richtig === paare.length && falsch === 0 && offen === 0,
    versuch,
    paare: befunde,
  };
}

/** Keeps only correctly paired entries so the learner can immediately retry wrong ones. */
export function behalteNurRichtige(stand: Zuordnungen): Zuordnungen {
  const neu: Zuordnungen = {};
  for (const [l, r] of Object.entries(stand)) {
    if (l === r) neu[l] = r;
  }
  return neu;
}
