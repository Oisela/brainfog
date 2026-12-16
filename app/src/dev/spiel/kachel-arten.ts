import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { neueId, tauriBrettApi } from "../../brett/api";
import { tutorBrett } from "../../brett/seite";
import { tauriLernApi } from "../../lernen/api";
import { plaetze } from "./raster";

// DEV: one real whiteboard in the test vault with every tile kind the test vault has, as it really is
// (its own buttons, its own frame), laid in two rasters: what the tutor lays, what you lay.

const TITEL = "Kachel-Arten (Dev)";

/** Order and start size (board units) per kind; PDF in 2:3. */
const TUTOR: [BrettLiegend["art"], number, number][] = [
  ["tafel", 48, 32],
  ["applet", 48, 32],
  ["rechnung", 48, 32],
  ["frage", 48, 32],
  ["formel", 48, 12],
  ["tabelle", 48, 24],
  ["graph", 48, 32],
  ["lektion", 48, 24],
  ["ausschnitt", 48, 32],
  ["pdf", 48, 72],
  ["brett", 48, 32],
];
// The sheet grows with its tasks (height auto), so it gets the last raster and room below.
const BLATT: [BrettLiegend["art"], number, number][] = [["loesungsblatt", 64, 40]];
const ICH: [BrettLiegend["art"], number, number][] = [
  ["notiz", 40, 24],
  ["text", 40, 8],
  ["bild", 40, 30],
];

const OHNE_GROESSE = new Set(["formel", "rechnung", "text"]);

/** Kinds the core refused, with its message. */
export const kaputt: string[] = [];

export async function legeKachelArtenBrett(): Promise<string> {
  const api = tauriBrettApi;
  const koepfe = await api.liste();
  // One sample per kind from the test vault's boards, so tiles show real tables, sheets and PDFs.
  const muster = new Map<string, BrettLiegend>();
  let anderesBrett: string | null = null;
  for (const k of koepfe) {
    if (k.titel === TITEL) continue;
    anderesBrett ??= k.id;
    for (const e of (await api.lesen(k.id)).elemente) if (!muster.has(e.art)) muster.set(e.art, e);
  }
  const lektion = (await tauriLernApi.lektionen().catch(() => []))[0];
  const ersatz: Partial<Record<string, BrettLiegend>> = {
    applet: { art: "applet", id: "", wer: "tutor", ziel: "test-feder", x: 0, y: 0, b: 0, h: 0 },
    lektion: lektion ? { art: "lektion", id: "", wer: "tutor", ziel: lektion.id, x: 0, y: 0, b: 0, h: 0 } : undefined,
    brett: anderesBrett ? { art: "brett", id: "", wer: "tutor", ziel: anderesBrett, x: 0, y: 0, b: 0, h: 0 } : undefined,
  };

  const id = koepfe.find((k) => k.titel === TITEL)?.id ?? (await api.anlegen(TITEL)).id;
  for (const e of (await api.lesen(id)).elemente) await api.anhaengen(id, { art: "brett_weg", wer: "ich", id: e.id });

  let y = 2;
  for (const [name, farbe, wer, liste] of [
    ["Vom Tutor · Kachel-Arten", "blau", "tutor", TUTOR],
    ["Von dir", "gruen", "ich", ICH],
    ["Übung · Lösungsblatt (wächst nach unten)", "orange", "tutor", BLATT],
  ] as const) {
    const da = liste.map(([art, b, h]) => [muster.get(art) ?? ersatz[art], b, h] as const).filter((x): x is readonly [BrettLiegend, number, number] => !!x[0]);
    const p = plaetze(2, y, 4, da.map(([, b, h]) => ({ b, h })));
    const gid = neueId();
    await api.anhaengen(id, { art: "brett_lege", wer, element: { art: "gruppe", id: gid, farbe, titel: name, ...p.rahmen } });
    for (const [i, [el, b, h]] of da.entries()) {
      const z = p.zellen[i];
      // The author goes with the event, not the element; the sample's own step stays behind.
      const { schritt: _s, wer: _w, ...rein } = el;
      const element = { ...rein, id: neueId(), x: z.x, y: z.y, ...(OHNE_GROESSE.has(el.art) ? ("b" in el ? { b } : {}) : { b, h }) };
      await api.anhaengen(id, { art: "brett_lege", wer, element }).catch((e) => kaputt.push(`${el.art}: ${String(e)}`));
    }
    y = p.rahmen.y + p.rahmen.h + 6;
  }
  tutorBrett.setze({ art: "brett", brett: id, titel: TITEL });
  return id;
}

