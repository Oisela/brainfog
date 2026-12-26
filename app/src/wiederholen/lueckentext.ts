/**
 * Pure cloze/formula-block exercise ("Lückentext") logic (#2648):
 * deterministic block shuffling, 1:1 slot filling/releasing, evaluation,
 * partial reset of wrong slots, and stable ID keys for prop-change resets.
 */

export interface LueckentextTextSegment {
  typ: "text";
  text: string;
}

export interface LueckentextLuecke {
  typ: "luecke";
  id: string;
  /** ID of the expected block in `bausteine`. */
  richtigId: string;
  /** Optional short placeholder/hint shown when the slot is empty. */
  hinweis?: string;
}

export type LueckentextSegment = LueckentextTextSegment | LueckentextLuecke;

export interface LueckentextBaustein {
  id: string;
  inhalt: string;
}

/** Strict 1:1 map from `lueckeId` to `bausteinId`. */
export type LueckenBelegung = Record<string, string>;

export interface LueckeBefund {
  lueckeId: string;
  gewaehltBausteinId: string | null;
  richtig: boolean;
}

export interface LueckentextErgebnis {
  gesamt: number;
  richtig: number;
  falsch: number;
  offen: number;
  alleRichtig: boolean;
  versuch: number;
  richtigProLuecke: Record<string, boolean>;
  luecken: LueckeBefund[];
}

export interface BausteinMischOptionen {
  /** Optional deterministic seed; defaults to a hash of the block IDs. */
  seed?: number | string;
  /** Explicit order of block IDs (takes precedence over `seed`). */
  bausteinReihenfolge?: readonly string[];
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

/** Extracts all gap segments in reading order. */
export function extrahiereLuecken(segmente: readonly LueckentextSegment[]): LueckentextLuecke[] {
  return segmente.filter((s): s is LueckentextLuecke => s.typ === "luecke");
}

/** Stable structural key derived from gap and block IDs for clean prop-change resets. */
export function stabilerAufgabenSchluessel(
  segmente: readonly LueckentextSegment[],
  bausteine: readonly LueckentextBaustein[],
): string {
  const lueckenTeil = extrahiereLuecken(segmente)
    .map((l) => `${l.id}=${l.richtigId}`)
    .join(",");
  const bausteinTeil = bausteine.map((b) => b.id).join(",");
  return `${lueckenTeil}::${bausteinTeil}`;
}

/**
 * Deterministically orders the block bank. Uses `bausteinReihenfolge` if provided,
 * otherwise Fisher-Yates with a seeded PRNG. For >= 2 blocks, avoids returning the
 * exact identity order so the learner never gets trivially pre-sorted blocks.
 */
export function mischeBausteine(
  bausteine: readonly LueckentextBaustein[],
  optionen: BausteinMischOptionen = {},
): LueckentextBaustein[] {
  if (bausteine.length <= 1) return [...bausteine];

  if (optionen.bausteinReihenfolge && optionen.bausteinReihenfolge.length > 0) {
    const nachId = new Map(bausteine.map((b) => [b.id, b]));
    const gesehen = new Set<string>();
    const geordnet: LueckentextBaustein[] = [];
    for (const id of optionen.bausteinReihenfolge) {
      const b = nachId.get(id);
      if (b && !gesehen.has(id)) {
        gesehen.add(id);
        geordnet.push(b);
      }
    }
    for (const b of bausteine) {
      if (!gesehen.has(b.id)) geordnet.push(b);
    }
    return geordnet;
  }

  const rohSeed = optionen.seed ?? bausteine.map((b) => b.id).join("|");
  const zufall = mulberry32(hashSeed(rohSeed));
  const liste = [...bausteine];
  for (let i = liste.length - 1; i > 0; i--) {
    const j = Math.floor(zufall() * (i + 1));
    [liste[i], liste[j]] = [liste[j], liste[i]];
  }
  if (liste.every((b, idx) => b.id === bausteine[idx].id)) {
    liste.push(liste.shift()!);
  }
  return liste;
}

/** Returns the first unfilled gap ID in reading order, or `null` if all are filled. */
export function naechsteFreieLuecke(
  luecken: readonly LueckentextLuecke[],
  stand: LueckenBelegung,
): string | null {
  for (const l of luecken) {
    if (!stand[l.id]) return l.id;
  }
  return null;
}

/** Places `bausteinId` into `lueckeId` with strict 1:1 semantics (releases any prior slot holding the block). */
export function setzeEin(stand: LueckenBelegung, lueckeId: string, bausteinId: string): LueckenBelegung {
  const neu: LueckenBelegung = {};
  for (const [l, b] of Object.entries(stand)) {
    if (l !== lueckeId && b !== bausteinId) neu[l] = b;
  }
  neu[lueckeId] = bausteinId;
  return neu;
}

/** Releases the block currently placed in `lueckeId`, if any. */
export function loeseLuecke(stand: LueckenBelegung, lueckeId: string): LueckenBelegung {
  if (!(lueckeId in stand)) return stand;
  const neu = { ...stand };
  delete neu[lueckeId];
  return neu;
}

/** Finds the gap ID currently holding `bausteinId`, or `null`. */
export function findeLueckeFuerBaustein(stand: LueckenBelegung, bausteinId: string): string | null {
  for (const [l, b] of Object.entries(stand)) {
    if (b === bausteinId) return l;
  }
  return null;
}

function istLueckeRichtig(
  luecke: LueckentextLuecke,
  gewaehltBausteinId: string,
  inhaltNachId: ReadonlyMap<string, string>,
): boolean {
  if (gewaehltBausteinId === luecke.richtigId) return true;
  // Treat duplicate blocks with identical content (e.g. two "+" tokens) as interchangeable.
  const gewaehltInhalt = inhaltNachId.get(gewaehltBausteinId);
  const erwartetInhalt = inhaltNachId.get(luecke.richtigId);
  return gewaehltInhalt !== undefined && gewaehltInhalt === erwartetInhalt;
}

/** Evaluates all gaps against the current block placement. */
export function werteLueckentextAus(
  luecken: readonly LueckentextLuecke[],
  bausteine: readonly LueckentextBaustein[],
  stand: LueckenBelegung,
  versuch: number,
): LueckentextErgebnis {
  const inhaltNachId = new Map(bausteine.map((b) => [b.id, b.inhalt]));
  let richtig = 0;
  let falsch = 0;
  let offen = 0;
  const richtigProLuecke: Record<string, boolean> = {};

  const befunde: LueckeBefund[] = luecken.map((l) => {
    const gewaehlt = stand[l.id] || null;
    if (gewaehlt === null) {
      offen++;
      richtigProLuecke[l.id] = false;
      return { lueckeId: l.id, gewaehltBausteinId: null, richtig: false };
    }
    const ok = istLueckeRichtig(l, gewaehlt, inhaltNachId);
    if (ok) richtig++;
    else falsch++;
    richtigProLuecke[l.id] = ok;
    return { lueckeId: l.id, gewaehltBausteinId: gewaehlt, richtig: ok };
  });

  return {
    gesamt: luecken.length,
    richtig,
    falsch,
    offen,
    alleRichtig: luecken.length > 0 && richtig === luecken.length && falsch === 0 && offen === 0,
    versuch,
    richtigProLuecke,
    luecken: befunde,
  };
}

/** Keeps only correctly filled gaps so the learner can immediately retry wrong ones. */
export function behalteNurRichtigeLuecken(
  luecken: readonly LueckentextLuecke[],
  bausteine: readonly LueckentextBaustein[],
  stand: LueckenBelegung,
): LueckenBelegung {
  const inhaltNachId = new Map(bausteine.map((b) => [b.id, b.inhalt]));
  const neu: LueckenBelegung = {};
  for (const l of luecken) {
    const gewaehlt = stand[l.id];
    if (gewaehlt && istLueckeRichtig(l, gewaehlt, inhaltNachId)) {
      neu[l.id] = gewaehlt;
    }
  }
  return neu;
}
