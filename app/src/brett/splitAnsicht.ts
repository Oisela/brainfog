import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { PlanStand } from "../../../typen/PlanStand";
import { aktuelleAufgabeNr } from "./lektion";

export type SplitModus = "frei" | "split";
export type SplitRechtsTab = "schreibblatt" | "loesungsblatt";

export interface SplitZustand {
  modus: SplitModus;
  rechts: SplitRechtsTab;
  angepinnteTheorieId: string | null;
  angepinnteTheorieBrett: string | null;
}

const STANDARD: SplitZustand = {
  modus: "frei",
  rechts: "schreibblatt",
  angepinnteTheorieId: null,
  angepinnteTheorieBrett: null,
};

let stand: SplitZustand = { ...STANDARD };
const hoerer = new Set<() => void>();

function melde() {
  for (const fn of hoerer) fn();
}

function setze(teil: Partial<SplitZustand>) {
  const neu: SplitZustand = { ...stand, ...teil };
  if (
    neu.modus === stand.modus &&
    neu.rechts === stand.rechts &&
    neu.angepinnteTheorieId === stand.angepinnteTheorieId &&
    neu.angepinnteTheorieBrett === stand.angepinnteTheorieBrett
  ) {
    return;
  }
  stand = neu;
  melde();
}

/** Reactive store for the whiteboard two-column split mode (Karte 3506). */
export const splitAnsicht = {
  zustand: (): SplitZustand => stand,
  abonniere: (fn: () => void) => {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  setzeModus: (modus: SplitModus) => setze({ modus }),
  wechsleModus: () => setze({ modus: stand.modus === "split" ? "frei" : "split" }),
  oeffne: (rechts?: SplitRechtsTab) => setze({ modus: "split", ...(rechts ? { rechts } : {}) }),
  setzeRechts: (rechts: SplitRechtsTab) => setze({ rechts }),
  pinneTheorie: (kachelId: string | null, brettId: string | null = null) =>
    setze({ angepinnteTheorieId: kachelId, angepinnteTheorieBrett: kachelId ? brettId : null }),
  wechsleTheoriePin: (kachelId: string, brettId: string | null = null) => {
    const gleich =
      stand.angepinnteTheorieId === kachelId &&
      (!brettId || !stand.angepinnteTheorieBrett || stand.angepinnteTheorieBrett === brettId);
    setze({
      angepinnteTheorieId: gleich ? null : kachelId,
      angepinnteTheorieBrett: gleich ? null : brettId,
    });
  },
  zuruecksetzen: () => {
    stand = { ...STANDARD };
    melde();
  },
};

export interface TheorieKachelOption {
  id: string;
  titel: string;
  el: BrettLiegend;
  istPlanTheorie: boolean;
}

const NICHT_THEORIE_ARTEN = new Set(["loesungsblatt", "strich", "pfeil", "pfad", "pruefblatt", "pruefbilanz"]);

/** Short readable label for any pinnable tile on the left split column. */
export function kachelKurzTitel(el: BrettLiegend): string {
  if ("titel" in el && typeof el.titel === "string" && el.titel.trim()) return el.titel.trim();
  if (el.art === "text" || el.art === "anwendung" || el.art === "ausschnitt") {
    const zeile = el.text.trim().split("\n", 1)[0]?.trim() ?? "";
    if (zeile) return zeile.length > 42 ? `${zeile.slice(0, 41)}…` : zeile;
  }
  if (el.art === "formel") {
    const roh = (el.formel ?? el.zeilen?.[0]?.formel ?? "").trim();
    if (roh) return roh.length > 36 ? `${roh.slice(0, 35)}…` : roh;
  }
  if (el.art === "notiz" || el.art === "pdf") {
    const name = el.ziel.split("/").at(-1)?.trim();
    if (name) return name;
  }
  if (el.art === "rechnung") return el.titel?.trim() || "Rechnung";
  return el.id;
}

/**
 * Collects pinnable theory/reference tiles for the left split column:
 * prefers explicit `planStand.theorie` tiles (`weg.hauptkachel` / `kacheln`),
 * and falls back to content tiles on boards without an explicit theory list.
 */
export function ermittleTheorieKacheln(
  elemente: readonly BrettLiegend[],
  planStand: PlanStand | null,
): TheorieKachelOption[] {
  const nachId = new Map<string, BrettLiegend>();
  for (const el of elemente) nachId.set(el.id, el);

  const gesehen = new Set<string>();
  const ergebnis: TheorieKachelOption[] = [];

  for (const punkt of planStand?.theorie ?? []) {
    const kachelId = punkt.weg?.hauptkachel ?? punkt.kacheln?.find((id) => nachId.has(id));
    if (!kachelId || gesehen.has(kachelId)) continue;
    const el = nachId.get(kachelId);
    if (!el) continue;
    gesehen.add(kachelId);
    ergebnis.push({
      id: kachelId,
      titel: punkt.titel?.trim() || kachelKurzTitel(el),
      el,
      istPlanTheorie: true,
    });
  }

  if (ergebnis.length > 0) return ergebnis;

  for (const el of elemente) {
    if (NICHT_THEORIE_ARTEN.has(el.art) || gesehen.has(el.id)) continue;
    gesehen.add(el.id);
    ergebnis.push({
      id: el.id,
      titel: kachelKurzTitel(el),
      el,
      istPlanTheorie: false,
    });
  }
  return ergebnis;
}

export type LoesungsblattElement = Extract<BrettLiegend, { art: "loesungsblatt" }>;

/** Picks the active solution sheet tile for the right split column. */
export function waehleAktivesLoesungsblatt(
  elemente: readonly BrettLiegend[],
  planStand: PlanStand | null,
  wahlId?: string | null,
): { alle: LoesungsblattElement[]; aktiv: LoesungsblattElement | null } {
  const alle = elemente.filter((el): el is LoesungsblattElement => el.art === "loesungsblatt");
  if (alle.length === 0) return { alle, aktiv: null };
  if (wahlId) {
    const gewaehlt = alle.find((el) => el.id === wahlId);
    if (gewaehlt) return { alle, aktiv: gewaehlt };
  }
  const aktuellNr = aktuelleAufgabeNr(planStand);
  if (aktuellNr) {
    const passend = alle.find((el) => el.aufgabe === aktuellNr);
    if (passend) return { alle, aktiv: passend };
  }
  return { alle, aktiv: alle[alle.length - 1] };
}
