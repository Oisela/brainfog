import type { LernzeitHeute } from "../api";

/** From this hour on "Heute" says what the day brought; before that the time stays out of sight. */
export const ABENDS_AB = 18;

/** „45 Minuten“, „1 Std. 5 Min.“, „2 Std.“ */
export function dauerText(minuten: number): string {
  if (minuten < 60) return minuten === 1 ? "1 Minute" : `${minuten} Minuten`;
  const rest = minuten % 60;
  return rest === 0 ? `${minuten / 60} Std.` : `${Math.floor(minuten / 60)} Std. ${rest} Min.`;
}

/**
 * The one quiet line about today's learning time on "Heute". During the day nothing counts along:
 * a goal in view demotivates and takes the flow. In the evening it says what was really invested,
 * and at a daily limit it only suggests stopping and blocks nothing.
 */
export function lernzeitText(l: LernzeitHeute | null, jetzt: Date): string | null {
  if (!l) return null;
  const abends = jetzt.getHours() >= ABENDS_AB && l.minuten > 0;
  const grenze = l.erreicht ? "Für heute reicht’s – neue Lernpfade warten bis morgen" : null;
  if (!abends) return grenze;
  const zeit = `Heute ${dauerText(l.minuten)} gelernt`;
  return grenze ? `${zeit}. ${grenze}` : zeit;
}
