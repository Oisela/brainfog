import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { neueId, tauriBrettApi } from "../../brett/api";
import { tutorBrett } from "../../brett/seite";
import { tauriLernApi } from "../../lernen/api";
import { plaetze } from "./raster";

// DEV: one real whiteboard in the test vault with every tile kind the test vault has, as it really is
// (its own buttons, its own frame), laid in two rasters: what the tutor lays, what you lay.

const TITEL = "Kachel-Arten (Dev)";

// Every place of a raster has the same size, so the raster reads as a grid; each place is a frame
// (a `kasten` named after the kind and who lays it) and the tile fills it.
const PLATZ = { b: 52, h: 36 };
const TUTOR: BrettLiegend["art"][] = ["tafel", "applet", "rechnung", "frage", "formel", "tabelle", "graph", "lektion", "ausschnitt", "brett"];
const ICH: BrettLiegend["art"][] = ["notiz", "text", "bild"];
// Both A4 (1 : √2): the PDF one page, the sheet two pages (it grows by whole pages).
const UEBUNG: [BrettLiegend["art"], number, number][] = [
  ["pdf", 52, 74],
  ["loesungsblatt", 52, 148],
];
/** Kinds whose content needs more height than the standard place (controls below the picture). */
const HOEHER: Partial<Record<string, number>> = { applet: 46, lektion: 46 };

const NAME: Record<string, string> = {
  tafel: "Tafel", applet: "Simulation", rechnung: "Rechnung", frage: "Multiple Choice", formel: "Formel", tabelle: "Tabelle",
  graph: "Graph", lektion: "Lektion", ausschnitt: "Ausschnitt", brett: "Whiteboard-Vorschau", notiz: "Notiz", text: "Text", bild: "Bild",
  pdf: "PDF", loesungsblatt: "Lösungsblatt",
};

/** Frame around a tile inside its place, room for the name of the place, gap between places. */
const RAND = 1;
const KOPF_PLATZ = 6;
const LUECKE = 4;

const OHNE_GROESSE = new Set(["formel", "rechnung", "text"]);

/** Kinds the core refused, with its message. */
export const kaputt: string[] = [];

export async function legeKachelArtenBrett(): Promise<string> {
  const api = tauriBrettApi;
  const koepfe = await api.liste();
  const id = koepfe.find((k) => k.titel === TITEL)?.id ?? (await api.anlegen(TITEL)).id;
  // Open at once and fill it live: collecting the samples takes a few seconds.
  tutorBrett.setze({ art: "brett", brett: id, titel: TITEL });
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

  for (const e of (await api.lesen(id)).elemente) await api.anhaengen(id, { art: "brett_weg", wer: "ich", id: e.id });

  let y = 2;
  const groessen = (l: readonly BrettLiegend["art"][]) => l.map((a) => [a, PLATZ.b, HOEHER[a] ?? PLATZ.h] as [BrettLiegend["art"], number, number]);
  for (const [name, farbe, wer, liste, spalten] of [
    ["Vom Tutor", "blau", "tutor", groessen(TUTOR), 5],
    ["Von dir", "gruen", "ich", groessen(ICH), 5],
    ["Übung: PDF und Lösungsblatt", "orange", "tutor", UEBUNG, 2],
  ] as const) {
    const da = liste.map(([art, b, h]) => [muster.get(art) ?? ersatz[art], b, h] as const).filter((x): x is readonly [BrettLiegend, number, number] => !!x[0]);
    const p = plaetze(2, y, spalten, da.map(([, b, h]) => ({ b: b + 2 * RAND, h: h + KOPF_PLATZ + RAND })), LUECKE);
    await api.anhaengen(id, { art: "brett_lege", wer, element: { art: "gruppe", id: neueId(), farbe, titel: name, ...p.rahmen } });
    for (const [i, [el, b, h]] of da.entries()) {
      const z = p.zellen[i];
      const wem = wer === "tutor" ? "Tutor" : "du";
      await api.anhaengen(id, { art: "brett_lege", wer, element: { art: "kasten", id: neueId(), titel: `${NAME[el.art] ?? el.art} · ${wem}`, x: z.x, y: z.y, b: z.b, h: z.h } });
      // The author goes with the event, not the element; the sample's own step stays behind.
      const { schritt: _s, wer: _w, ...rein } = el;
      const element = { ...rein, id: neueId(), x: z.x + RAND, y: z.y + KOPF_PLATZ, ...(OHNE_GROESSE.has(el.art) ? ("b" in el ? { b } : {}) : { b, h }) };
      await api.anhaengen(id, { art: "brett_lege", wer, element }).catch((e) => kaputt.push(`${el.art}: ${String(e)}`));
    }
    y = p.rahmen.y + p.rahmen.h + 8;
  }
  return id;
}
