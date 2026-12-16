import type { BrettRechenzeile } from "../../../../typen/BrettRechenzeile";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BlockSchritt } from "../../../../typen/BlockSchritt";
import type { Farbe } from "../../../../typen/Farbe";
import { neueId, protokolliere, tauriBrettApi } from "../../brett/api";
import { tutorBrett } from "../../brett/seite";
import { explorerApi } from "../../explorer/api";
import { matrixPlaetze, type MatrixZelle, plaetze } from "./raster";
import { type AbfrageArt, PUNKTLADUNG, type StandardArt } from "./KachelStandard";
import { aufdecken, type Spiel, spielKacheln } from "./SpielKacheln";

// DEV: one real whiteboard in the test vault with every tile kind, as it really is (its own buttons,
// its own frame), filled with the test packages (Elektrostatik big; Fourier and Carnot small).

/** Folder of the Elektrostatik package in the test file vault (script, sheet 1, own note). */
export const PAKET = "10-Testpaket Elektrostatik";

const TITEL = "Kachel-Arten (Dev)";

// Every place of a raster has the same size, so the raster reads as a grid; each place is a frame
// (a `kasten` named after the kind and who lays it) and the tile fills it.
const PLATZ = { b: 52, h: 36 };
// Tiles that take their height from their content share rasters of their own, so no row stretches
// them into an empty place.
const TUTOR: BrettLiegend["art"][] = ["tafel", "applet", "frage", "tabelle", "graph", "lektion", "ausschnitt", "brett"];
const TUTOR_ZEILEN: BrettLiegend["art"][] = ["formel", "rechnung"];
const ICH: BrettLiegend["art"][] = ["notiz", "bild", "text"];
// Both A4 (1 : √2) and wide enough that the PDF's text is as big as the tiles' text (11 pt on
// 21 cm at 18 px needs about 110 units); the sheet shows two pages and grows by whole pages.
export const A4 = { b: 110, h: 156 };
const UEBUNG: [BrettLiegend["art"], number, number][] = [
  ["pdf", A4.b, A4.h],
  ["loesungsblatt", A4.b, 2 * A4.h],
];
/** Kinds whose content needs more height than the standard place (controls below the picture). */
const HOEHER: Partial<Record<string, number>> = { applet: 66, lektion: 46, formel: 8, rechnung: 22, text: 8 };

/** Gap = 4 board units (40 px), strictly above BrettFlaeche's ABSTAND_MIN (32 px) so `entzerre` never pushes tiles. */
const LUECKE = 4;

const OHNE_GROESSE = new Set(["formel", "rechnung", "text"]);

/** Kinds the core refused, with its message. */
export const kaputt: string[] = [];

export async function legeKachelArtenBrett(): Promise<string> {
  const { id, koepfe } = await leeresBrett(TITEL);
  // Files of the test packages (the PDFs and the note lie in the file vault, the core knows them by id).
  const datei = await paketDateien();
  // The preview shows the package's own board where the test vault has one.
  const anderesBrett = (koepfe.find((k) => k.titel === "Gauß und Coulomb") ?? koepfe.find((k) => k.titel !== TITEL))?.id ?? "";
  const muster = inhalte(datei, anderesBrett);

  let y = 2;
  // New on top (16. 12.): at the bottom of the long board nobody found them.
  // The tile standard (kachel-standard.md): what every tile of a kind always has, and the queries.
  const std = (was: StandardArt, h = 36): Kachel => ({ spiel: { art: "standard", was }, b: PLATZ.b, h });
  y = await legeRaster(id, 2, y, {
    name: "NEU: Kachel-Standard", farbe: "blau", wer: "tutor", spalten: 4,
    kacheln: [std("mc", 40), std("mc-falsch", 40), std("formel", 40), std("tafel"), std("simulation"), std("sim3d", 44), std("anwendung", 40), std("laedt"), std("fehler")],
  });
  // The calculation is no played stand-in: the real tile, played by the board's own player.
  y = await legeRechnung(id, 2, y + 4, PUNKTLADUNG);
  const abfragen: AbfrageArt[] = ["feynman", "einsortieren", "reihenfolge", "zuordnen", "luecke", "vorhersage", "fehler", "beschriften", "abdecken", "kurzcheck"];
  y = await legeRaster(id, 2, y, {
    name: "NEU: Abfragen, kann ich es?", farbe: "gelb", wer: "tutor", spalten: 5,
    kacheln: abfragen.map((was) => ({ spiel: { art: "abfrage", was }, b: PLATZ.b, h: 36 })),
  });
  const groessen = (l: readonly BrettLiegend["art"][]) => l.map((a) => [a, PLATZ.b, HOEHER[a] ?? PLATZ.h] as [BrettLiegend["art"], number, number]);
  for (const [name, farbe, wer, liste, spalten] of [
    ["Kacheln", "blau", "tutor", groessen(TUTOR), 4],
    ["Formel und Rechnung", "blau", "tutor", groessen(TUTOR_ZEILEN), 4],
    ["Eigenes", "gruen", "ich", groessen(ICH), 3],
    ["Übung: PDF und Lösungsblatt", "orange", "tutor", UEBUNG, 2],
  ] as const) {
    const kacheln = liste.flatMap(([art, b, h]) => (muster[art] ? [{ el: muster[art], b, h }] : []));
    y = await legeRaster(id, 2, y, { name, farbe, wer, spalten, kacheln });
  }
  return id;
}

/** Fixed ids of the package files in the test file vault, by their name in the package folder ("" if missing). */
export async function paketDateien(): Promise<(pfad: string) => string> {
  await explorerApi.abgleichen(false).catch(() => undefined);
  const dateien = new Map<string, string>();
  for (const v of await explorerApi.vaults().catch(() => [])) for (const d of (await explorerApi.baum(v.id).catch(() => null))?.dateien ?? []) dateien.set(d.pfad, d.kennung);
  return (pfad) => dateien.get(`${PAKET}/${pfad}`) ?? "";
}

/** A tile for a place; without `el` the place stays empty and `spiel` plays in it (SpielKacheln). */
export type Kachel = { el?: BrettLiegend; spiel?: Spiel; b: number; h: number; titel?: string };

/** Creates or reuses the board `titel`, opens it at once (it fills live) and clears it. */
export async function leeresBrett(titel: string) {
  const api = tauriBrettApi;
  const koepfe = await api.liste();
  const id = koepfe.find((k) => k.titel === titel)?.id ?? (await api.anlegen(titel)).id;
  tutorBrett.setze({ art: "brett", brett: id, titel });
  for (const e of (await api.lesen(id)).elemente) await api.anhaengen(id, { art: "brett_weg", wer: "ich", id: e.id });
  return { id, koepfe };
}

/**
 * A worked calculation as the tutor sends it: the lines, one spoken sentence per line (no LaTeX,
 * it is said), and the side formulas the lines put in (`einsetzen` names them by their index).
 * Alessio's order (16. 12.): name the law, look at the simulation, then each side formula is named
 * (`nennt`) right before it is dragged in, and at the end what the result means (`schluss`).
 */
export type Beispiel = {
  titel: string;
  neben?: { formel: string; nennt: string; herkunft: BrettHerkunft }[];
  zeilen: (neben: string[]) => BrettRechenzeile[];
  saetze: string[];
  /** Before line `vor` the pointer goes to the simulation on this board and says `satz` there. */
  simulation?: { vor: number; satz: string };
  schluss?: string;
};
type BrettHerkunft = NonNullable<BrettRechenzeile["herkunft"]>;

/** The package's script, section 3 (Gauß); the side formulas name their own place or "hergeleitet". */
export const SKRIPT_GAUSS: BrettHerkunft = { pdf: `${PAKET}/skript.pdf`, seite: 1, abschnitt: "3 Gaußsches Gesetz, Formel (4)" };

/**
 * A calculation exactly as the tutor lays it (Alessio 16. 12.: "die Kachel soll die Engine nicht
 * verändern"): the real `rechnung` tile at its natural width and its side formulas as one unit, a
 * frame with the side formulas in a row on top, and a real block (`wb_block`) the board's own player
 * types. `spielen: false` lays it played already (a confirmed block), so stepping through a dev lesson
 * does not say the whole calculation again at every step. Returns the y below.
 */
export async function legeRechnung(id: string, x: number, y: number, bsp: Beispiel, spielen = true): Promise<number> {
  const api = tauriBrettApi;
  const neben = (bsp.neben ?? []).map((n) => ({ ...n, id: neueId() }));
  const zeilen = bsp.zeilen(neben.map((n) => n.id)).map((z, i) => ({ herkunft: i === 0 ? SKRIPT_GAUSS : ("hergeleitet" as const), ...z }));
  const rechnung = neueId();
  // shortcut: the frame's size is estimated (a line about 6.5 units, the widest about 46); the real tile
  // would measure itself, core work for the Main.
  const oben = neben.length ? 12 : 0;
  const rahmen = { x, y, b: 50, h: 4 + oben + 4 + Math.ceil(6.5 * zeilen.length) };
  await api.anhaengen(id, { art: "brett_lege", wer: "tutor", element: { art: "gruppe", id: neueId(), farbe: "blau", titel: `Rechnung: ${bsp.titel} · Tutor`, ...rahmen } });
  // The side formulas first: the core takes `einsetzen` only of a formula already on the board.
  for (const [i, n] of neben.entries())
    await api.anhaengen(id, { art: "brett_lege", wer: "tutor", element: { art: "formel", id: n.id, x: x + 2 + i * 24, y: y + 2, formel: n.formel, herkunft: n.herkunft } as BrettLiegend });
  await api.anhaengen(id, { art: "brett_lege", wer: "tutor", element: { art: "rechnung", id: rechnung, x: x + 2, y: y + 2 + oben, titel: bsp.titel, zeilen } as BrettLiegend });
  const sim = bsp.simulation && (await api.lesen(id)).elemente.find((e) => e.art === "applet")?.id;
  const block = neueId();
  await spieleRechnung(id, block, rechnung, zeilen, bsp, neben, sim);
  if (!spielen) await protokolliere({ art: "wb_weiter", brett: id, block });
  letzteRasterIds = [rechnung];
  return rahmen.y + rahmen.h + 8;
}

/**
 * One step per line, each with its sentence. A side formula is first named with the pointer on it,
 * then the line drags it in (the player draws its one pointer only for a step with `zeiger`).
 */
function spieleRechnung(brett: string, block: string, rechnung: string, zeilen: BrettRechenzeile[], bsp: Beispiel, neben: { id: string; nennt: string }[], sim?: string) {
  const zeigt = (kachel: string) => ({ zeiger: [{ art: "zeigen" as const, stelle: { kachel } }] });
  const schritte: BlockSchritt[] = zeilen.flatMap((z, zeile) => {
    const vor: BlockSchritt[] = [];
    if (sim && bsp.simulation?.vor === zeile) vor.push({ kachel: sim, satz: bsp.simulation.satz, ...zeigt(sim) });
    const n = neben.find((x) => x.id === z.einsetzen);
    if (n) vor.push({ kachel: n.id, satz: n.nennt, ...zeigt(n.id) });
    return [...vor, { kachel: rechnung, zeile, satz: bsp.saetze[zeile], ...(n ? zeigt(n.id) : {}) }];
  });
  if (bsp.schluss) schritte.push({ kachel: rechnung, satz: bsp.schluss });
  return protokolliere({ art: "wb_block", brett, block, kacheln: [rechnung], schritte });
}

/**
 * Lays one raster at (x, y): a coloured group named after its content and who lays it, and each tile
 * filling its whole place (one frame, one header: the tile's own). A row is as tall as its tallest tile
 * and the others stretch to it; formula, calculation and text set their own height and keep it.
 * A played tile (`spiel`) gets an empty frame to play in. Returns the y below the raster.
 */
/** Tile IDs laid by the most recent `legeRaster` / `legeRechnung` call, so step runners can focus any tile. */
export let letzteRasterIds: string[] = [];

/** A tile for a fixed Matrix-Raster cell (`1×1`, `2×1`, `1×2`, `2×2`, `2×3`): tutor never computes x/y. */
export type MatrixKachel = MatrixZelle & {
  el?: BrettLiegend;
  spiel?: Spiel;
  /** Embeds a real worked calculation (engine + side formulas + block player) directly inside this matrix cell! */
  rechnung?: { bsp: Beispiel; spielen?: boolean };
  titel?: string;
};

/**
 * Lays one fixed Matrix-Raster at `(x, y)` where every tile occupies exact integer multiples of the
 * base cell (`1×1`, `2×1`, `1×2`, `2×2`, `2×3`). Returns `{ rechts, unten }` so neighboring rasters
 * can be placed side-by-side or cleanly below with zero overlap.
 */
export async function legeMatrixRaster(
  id: string,
  x: number,
  y: number,
  r: { name: string; farbe: Farbe; wer: "tutor" | "ich"; kacheln: MatrixKachel[]; aufdecken?: boolean; scharfBis?: number },
): Promise<{ rechts: number; unten: number; ids: string[] }> {
  const api = tauriBrettApi;
  const m = matrixPlaetze(x, y, r.kacheln);
  const wem = r.wer === "tutor" ? "Tutor" : "du";
  await api.anhaengen(id, {
    art: "brett_lege",
    wer: r.wer,
    element: { art: "gruppe", id: neueId(), farbe: r.farbe, titel: `${r.name} · ${wem}`, ...m.rahmen },
  });
  const scharfBis = r.scharfBis ?? r.kacheln.length;
  const marke = (elId: string, i: number) =>
    r.kacheln.length > 1 && aufdecken.setze(elId, String.fromCharCode(65 + i), !!r.aufdecken && i >= scharfBis);
  const gelegt: string[] = [];

  for (const [i, k] of r.kacheln.entries()) {
    const z = m.kisten[i];
    if (k.rechnung) {
      const { bsp, spielen = true } = k.rechnung;
      const neben = (bsp.neben ?? []).map((n) => ({ ...n, id: neueId() }));
      const zeilen = bsp.zeilen(neben.map((n) => n.id)).map((zz, idx) => ({ herkunft: idx === 0 ? SKRIPT_GAUSS : ("hergeleitet" as const), ...zz }));
      const rahmenId = neueId();
      const rechnungId = neueId();
      const oben = neben.length ? 18 : 0;
      // Transparent outer frame filling the exact 2×2 matrix cell; real side formulas + math engine sit inside with ≥40 px spacing so `entzerre` never pushes them!
      await api.anhaengen(id, { art: "brett_lege", wer: r.wer, element: { art: "kasten", id: rahmenId, titel: "", x: z.x, y: z.y, b: z.b, h: z.h } });
      spielKacheln.setze(rahmenId, { art: "rechenrahmen", titel: bsp.titel });
      for (const [ni, n] of neben.entries()) {
        await api.anhaengen(id, {
          art: "brett_lege",
          wer: r.wer,
          element: { art: "formel", id: n.id, x: z.x + 3 + ni * 45, y: z.y + 6, formel: n.formel, herkunft: n.herkunft } as BrettLiegend,
        });
      }
      await api.anhaengen(id, {
        art: "brett_lege",
        wer: r.wer,
        element: { art: "rechnung", id: rechnungId, x: z.x + 3, y: z.y + 6 + oben, titel: bsp.titel, zeilen } as BrettLiegend,
      });
      // Emit live `wb_block` ONLY when this step is actively playing the calculation; otherwise skip it so BrettAbspielen never hijacks the camera on other steps!
      if (spielen) {
        const sim = bsp.simulation && (await api.lesen(id)).elemente.find((e) => e.art === "applet")?.id;
        await spieleRechnung(id, neueId(), rechnungId, zeilen, bsp, neben, sim);
      }
      marke(rahmenId, i);
      gelegt.push(rahmenId);
      continue;
    }
    if (k.spiel) {
      const platz = neueId();
      await api.anhaengen(id, { art: "brett_lege", wer: r.wer, element: { art: "kasten", id: platz, titel: k.titel ?? "", x: z.x, y: z.y, b: z.b, h: z.h } });
      spielKacheln.setze(platz, k.spiel);
      marke(platz, i);
      gelegt.push(platz);
    }
    if (!k.el) continue;
    const { schritt: _s, wer: _w, ...rein } = k.el;
    if (OHNE_GROESSE.has(k.el.art)) delete (rein as { h?: number }).h;
    if (k.el.art === "rechnung") delete (rein as { b?: number }).b;
    const element = {
      ...rein,
      id: rein.id || neueId(),
      x: z.x,
      y: z.y,
      ...(k.el.art === "rechnung" ? {} : OHNE_GROESSE.has(k.el.art) ? { b: z.b } : { b: z.b, h: z.h }),
    };
    await api.anhaengen(id, { art: "brett_lege", wer: r.wer, element }).catch((e) => kaputt.push(`${k.el!.art}: ${String(e)}`));
    marke(element.id, i);
    gelegt.push(element.id);
  }
  letzteRasterIds = gelegt;
  return { rechts: m.rahmen.x + m.rahmen.b + 8, unten: m.rahmen.y + m.rahmen.h + 10, ids: gelegt };
}

export async function legeRaster(
  id: string,
  x: number,
  y: number,
  r: { name: string; farbe: Farbe; wer: "tutor" | "ich"; spalten: number; kacheln: Kachel[]; aufdecken?: boolean; scharfBis?: number },
): Promise<number> {
  const api = tauriBrettApi;
  const p = plaetze(x, y, r.spalten, r.kacheln.map(({ b, h }) => ({ b, h })), LUECKE);
  const wem = r.wer === "tutor" ? "Tutor" : "du";
  await api.anhaengen(id, { art: "brett_lege", wer: r.wer, element: { art: "gruppe", id: neueId(), farbe: r.farbe, titel: `${r.name} · ${wem}`, ...p.rahmen } });
  // Letters only where there is more than one tile to tell apart; tiles beyond `scharfBis` stay blurred until reached.
  const scharfBis = r.scharfBis ?? 1;
  const marke = (el: string, i: number) => r.kacheln.length > 1 && aufdecken.setze(el, String.fromCharCode(65 + i), !!r.aufdecken && i >= scharfBis);
  const gelegt: string[] = [];
  for (const [i, { el, spiel, titel }] of r.kacheln.entries()) {
    const z = p.zellen[i];
    if (spiel) {
      const platz = neueId();
      await api.anhaengen(id, { art: "brett_lege", wer: r.wer, element: { art: "kasten", id: platz, titel: titel ?? "", x: z.x, y: z.y, b: z.b, h: z.h } });
      spielKacheln.setze(platz, spiel);
      marke(platz, i);
      gelegt.push(platz);
    }
    if (!el) continue;
    // The author goes with the event, not the element; the sample's own step stays behind.
    const { schritt: _s, wer: _w, ...rein } = el;
    if (OHNE_GROESSE.has(el.art)) delete (rein as { h?: number }).h;
    if (el.art === "rechnung") delete (rein as { b?: number }).b;
    const element = { ...rein, id: rein.id || neueId(), x: z.x, y: z.y, ...(el.art === "rechnung" ? {} : OHNE_GROESSE.has(el.art) ? { b: z.b } : { b: z.b, h: z.h }) };
    await api.anhaengen(id, { art: "brett_lege", wer: r.wer, element }).catch((e) => kaputt.push(`${el.art}: ${String(e)}`));
    marke(element.id, i);
    gelegt.push(element.id);
  }
  letzteRasterIds = gelegt;
  return p.rahmen.y + p.rahmen.h + 8;
}

/** Objects of the test vault the package uses (tafel, applet, lesson, sheet of Aufgabe 1). */
export const VAULT = {
  tafel: "01M8YDRN0KXP0VGSXBBJRR8QNA",
  applet: "gauss-fluss",
  lektion: "01M8YDRN09A4CKS5HZNEAH9E77",
  loesungsblatt: "01M9YVYSHS21V1FDH0BFV822AT",
  bild: "anhang/gauss-kugel.svg",
};

/** One tile per kind, with the content of the test packages; place and size come later. */
function inhalte(datei: (pfad: string) => string, anderesBrett: string): Partial<Record<string, BrettLiegend>> {
  const o = { id: "", wer: "tutor" as const, x: 0, y: 0, b: 0, h: 0 };
  return {
    tafel: { ...o, art: "tafel", ziel: VAULT.tafel },
    applet: { ...o, art: "applet", ziel: VAULT.applet },
    rechnung: {
      ...o, art: "rechnung", titel: "Carnot: Wirkungsgrad",
      zeilen: [
        { links: "$\\eta$", zeichen: "=", rechts: "$\\dfrac{W}{Q_w}$", warum: "Nutzen durch Aufwand" },
        { links: "$\\eta$", zeichen: "=", rechts: "$1-\\dfrac{Q_k}{Q_w}$", warum: "Energieerhaltung" },
        { links: "$\\eta$", zeichen: "=", rechts: "$1-\\dfrac{T_k}{T_w}$", warum: "zwei Isothermen, zwei Adiabaten" },
      ],
    },
    frage: {
      ...o, art: "frage",
      text: "Eine homogen geladene Kugel (Radius $R$). Wie hängt $E$ im Inneren von $r$ ab?",
      optionen: [
        { text: "$E \\propto r$", erklaerung: "Richtig: $Q_{ein} \\propto r^3$, geteilt durch $4\\pi r^2$." },
        { text: "$E \\propto 1/r^2$", erklaerung: "Das gilt nur außen." },
        { text: "$E = 0$", erklaerung: "Das gilt im Leiter, nicht in der geladenen Kugel." },
      ],
      richtig: [0],
    },
    formel: { ...o, art: "formel", formel: "$\\oint_{\\partial V} \\vec E\\cdot \\mathrm d\\vec A = \\dfrac{Q_{ein}}{\\varepsilon_0}$" },
    tabelle: {
      ...o, art: "tabelle", titel: "Carnot-Zyklus: die vier Ecken",
      spalten: [{ name: "Zustand" }, { name: "$p$", einheit: "bar" }, { name: "$V$", einheit: "L" }, { name: "$T$", einheit: "K" }],
      zeilen: [["1", 10, 4.99, 600], ["2", 5, 9.98, 600], ["3", 0.88, 28.2, 300], ["4", 1.77, 14.1, 300]],
    },
    graph: {
      ...o, art: "graph", titel: "Fourier: Rechteck mit 3 Gliedern", variable: "t",
      funktionen: [{ ausdruck: "4/pi*(sin(t) + sin(3*t)/3 + sin(5*t)/5)", name: "$S_3(t)$" }],
      x_achse: { von: -3.2, bis: 3.2, name: "t" }, y_achse: { von: -1.5, bis: 1.5, name: "S" },
    },
    lektion: { ...o, art: "lektion", ziel: VAULT.lektion },
    ausschnitt: {
      ...o, art: "ausschnitt", quelle: `${PAKET}/skript.pdf`, seite: 1,
      bereich: { x: 0.12, y: 0.53, b: 0.76, h: 0.19 }, text: "Gaußsches Gesetz im Skriptum, Seite 1",
    },
    brett: anderesBrett ? { ...o, art: "brett", ziel: anderesBrett } : undefined,
    notiz: datei("Meine Notiz Gauß.md") ? { ...o, wer: "ich", art: "notiz", ziel: datei("Meine Notiz Gauß.md") } : undefined,
    text: { ...o, wer: "ich", art: "text", text: "Gauß: Fluss raus = Ladung drin", groesse: "gross" },
    bild: { ...o, wer: "ich", art: "bild", pfad: VAULT.bild, text: "Gaußkugel um eine Punktladung" },
    pdf: datei("blatt-1.pdf") ? { ...o, art: "pdf", ziel: datei("blatt-1.pdf"), seite: 1 } : undefined,
    loesungsblatt: {
      ...o, art: "loesungsblatt", ziel: VAULT.loesungsblatt, aufgabe: "1",
      ausschnitte: [{ quelle: `${PAKET}/blatt-1.pdf`, seite: 1, bereich: { x: 0.12, y: 0.145, b: 0.78, h: 0.145 } }],
      angabe: "a) $E(r)$ innen und außen mit Gauß\nb) Skizze von $E(r)$\nc) Potential $\\varphi(r)$ mit $\\varphi(\\infty)=0$",
    },
  } as Partial<Record<string, BrettLiegend>>;
}
