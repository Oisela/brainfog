import { neueId, type BrettApi } from "./api";
import { leeren, werkzeug } from "./werkzeug";

/**
 * Takes everything off the board (WB1), one `brett_weg` each. It reads the board fresh, so what the
 * tutor laid a moment ago goes too; one "Rückgängig" brings all of it back. Also used by the
 * exercise's "Von vorn" (UE7).
 */
export async function leereBrett(api: BrettApi, id: string, beiMerke?: () => void): Promise<void> {
  const stand = await api.lesen(id);
  const weg: typeof stand.elemente = [];
  try {
    for (const el of stand.elemente) {
      await api.anhaengen(id, { art: "brett_weg", wer: "ich", id: el.id });
      weg.push(el);
    }
  } finally {
    // What went through stays, so taking it back must stay possible.
    const ids = new Set(weg.map((e) => e.id));
    const zurueck = leeren({ ...stand, elemente: weg, verbindungen: stand.verbindungen.filter((v) => ids.has(v.von) || ids.has(v.nach)) }, neueId);
    if (zurueck) {
      werkzeug.merke(id, zurueck.gegenteil);
      beiMerke?.();
    }
  }
}
