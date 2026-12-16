import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { Farbe } from "../../../../typen/Farbe";
import { neueId, tauriBrettApi } from "../../brett/api";
import { tutorBrett } from "../../brett/seite";
import { explorerApi } from "../../explorer/api";
import { plaetze } from "./raster";
import { type Spiel, spielKacheln } from "./SpielKacheln";

// DEV: one real whiteboard in the test vault with every tile kind, as it really is (its own buttons,
// its own frame), filled with the test packages (Elektrostatik big; Fourier and Carnot small).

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
  const { id, koepfe } = await leeresBrett(TITEL);
  // Files of the test packages (the PDFs and the note lie in the file vault, the core knows them by id).
  const datei = await paketDateien();
  // The preview shows the package's own board where the test vault has one.
  const anderesBrett = (koepfe.find((k) => k.titel === "Gauß und Coulomb") ?? koepfe.find((k) => k.titel !== TITEL))?.id ?? "";
  const muster = inhalte(datei, anderesBrett);

  let y = 2;
  const groessen = (l: readonly BrettLiegend["art"][]) => l.map((a) => [a, PLATZ.b, HOEHER[a] ?? PLATZ.h] as [BrettLiegend["art"], number, number]);
  for (const [name, farbe, wer, liste, spalten] of [
    ["Vom Tutor", "blau", "tutor", groessen(TUTOR), 5],
    ["Von dir", "gruen", "ich", groessen(ICH), 5],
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

/** Lays one raster at (x, y): a coloured group, a named frame per place, the tile inside. Returns the y below it. */
export async function legeRaster(
  id: string,
  x: number,
  y: number,
  r: { name: string; farbe: Farbe; wer: "tutor" | "ich"; spalten: number; kacheln: Kachel[] },
): Promise<number> {
  const api = tauriBrettApi;
  const p = plaetze(x, y, r.spalten, r.kacheln.map(({ b, h }) => ({ b: b + 2 * RAND, h: h + KOPF_PLATZ + RAND })), LUECKE);
  await api.anhaengen(id, { art: "brett_lege", wer: r.wer, element: { art: "gruppe", id: neueId(), farbe: r.farbe, titel: r.name, ...p.rahmen } });
  const wem = r.wer === "tutor" ? "Tutor" : "du";
  for (const [i, { el, spiel, b, h, titel }] of r.kacheln.entries()) {
    const z = p.zellen[i];
    const platz = neueId();
    await api.anhaengen(id, { art: "brett_lege", wer: r.wer, element: { art: "kasten", id: platz, titel: titel ?? `${NAME[el?.art ?? ""] ?? el?.art} · ${wem}`, x: z.x, y: z.y, b: z.b, h: z.h } });
    if (spiel) spielKacheln.setze(platz, spiel);
    if (!el) continue;
    // The author goes with the event, not the element; the sample's own step stays behind.
    // Formula, calculation and text take their height from their lines: they carry no `h`.
    const { schritt: _s, wer: _w, ...rein } = el;
    if (OHNE_GROESSE.has(el.art)) delete (rein as { h?: number }).h;
    const element = { ...rein, id: neueId(), x: z.x + RAND, y: z.y + KOPF_PLATZ, ...(OHNE_GROESSE.has(el.art) ? { b } : { b, h }) };
    await api.anhaengen(id, { art: "brett_lege", wer: r.wer, element }).catch((e) => kaputt.push(`${el.art}: ${String(e)}`));
  }
  return p.rahmen.y + p.rahmen.h + 8;
}

/** Folder of the Elektrostatik package in the test file vault (script, sheet 1, own note). */
export const PAKET = "10-Testpaket Elektrostatik";
/** Objects of the test vault the package uses (tafel, applet, lesson, sheet of Aufgabe 1). */
const VAULT = {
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
      titel: "Aufgabe 1: Homogen geladene Kugel",
      ausschnitte: [{ quelle: `${PAKET}/blatt-1.pdf`, seite: 1, bereich: { x: 0.12, y: 0.145, b: 0.78, h: 0.17 } }],
      angabe: "a) $E(r)$ innen und außen mit Gauß\nb) Skizze von $E(r)$\nc) Potential $\\varphi(r)$ mit $\\varphi(\\infty)=0$",
    },
  } as Partial<Record<string, BrettLiegend>>;
}
