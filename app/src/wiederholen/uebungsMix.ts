/**
 * Pure, transient exercise-format mixer (#2657): rotates deterministically across
 * multiple-choice, matching, cloze, and open recall without repeating the same hard
 * format back-to-back, and gently downgrades to an easy format after a mistake.
 */

export type UebungsFormat = "auswahl" | "zuordnen" | "lueckentext" | "offen";

/** Initial least-recently-used order alternating easy and hard formats for natural variety. */
export const ALLE_UEBUNGSFORMATE: readonly UebungsFormat[] = [
  "auswahl",
  "lueckentext",
  "zuordnen",
  "offen",
];

const SCHWERE_FORMATE: ReadonlySet<UebungsFormat> = new Set(["lueckentext", "offen"]);

export interface UebungsMixStand {
  /** Most recently evaluated format, or null before the first step / after reset. */
  readonly letztesFormat: UebungsFormat | null;
  /** Least-recently-used order (front = oldest / preferred next). */
  readonly reihenfolge: readonly UebungsFormat[];
  /** Gentle downgrade after a mistake: prefer an easy format on the next step. */
  readonly rueckstufungAktiv: boolean;
  /** Consecutive successful steps since the last mistake. */
  readonly erfolgsSerie: number;
  /** Total evaluated steps in the current session. */
  readonly schritte: number;
}

/** Returns true for cognitively heavier formats (cloze and open recall). */
export function istSchweresFormat(format: UebungsFormat): boolean {
  return SCHWERE_FORMATE.has(format);
}

/** Creates a fresh transient exercise-mix state. */
export function erzeugeUebungsMix(): UebungsMixStand {
  return {
    letztesFormat: null,
    reihenfolge: [...ALLE_UEBUNGSFORMATE],
    rueckstufungAktiv: false,
    erfolgsSerie: 0,
    schritte: 0,
  };
}

/** Resets the mixer to a fresh initial state without mutating any prior state. */
export function zuruecksetzen(): UebungsMixStand {
  return erzeugeUebungsMix();
}

/**
 * Picks the next exercise format deterministically from `verfuegbar`.
 * Returns `null` when no supported format is available.
 */
export function naechstesFormat(
  stand: UebungsMixStand,
  verfuegbar: readonly UebungsFormat[] = ALLE_UEBUNGSFORMATE,
): UebungsFormat | null {
  if (verfuegbar.length === 0) return null;

  const erlaubt = new Set(verfuegbar);
  let kandidaten = stand.reihenfolge.filter((f) => erlaubt.has(f));
  if (kandidaten.length === 0) return null;

  if (stand.rueckstufungAktiv) {
    const leicht = kandidaten.filter((f) => !istSchweresFormat(f));
    if (leicht.length > 0) kandidaten = leicht;
  }

  // Never serve the same hard format twice in a row when an alternative exists.
  if (stand.letztesFormat && istSchweresFormat(stand.letztesFormat)) {
    const ohneWiederholung = kandidaten.filter((f) => f !== stand.letztesFormat);
    if (ohneWiederholung.length > 0) kandidaten = ohneWiederholung;
  }

  return kandidaten[0];
}

/**
 * Records the outcome of a completed exercise step and returns the next immutable state.
 * A mistake activates a gentle downgrade to easy formats; a confident success clears it.
 */
export function bewerteSchritt(
  stand: UebungsMixStand,
  format: UebungsFormat,
  erfolgreich: boolean,
): UebungsMixStand {
  const reihenfolge = [...stand.reihenfolge.filter((f) => f !== format), format];
  return {
    letztesFormat: format,
    reihenfolge,
    rueckstufungAktiv: !erfolgreich,
    erfolgsSerie: erfolgreich ? stand.erfolgsSerie + 1 : 0,
    schritte: stand.schritte + 1,
  };
}
