import type { Beherrschung } from "../../../typen/Beherrschung";
import type { BelegArt } from "../../../typen/BelegArt";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { GehirnFach } from "../../../typen/GehirnFach";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { GehirnVoraussetzung } from "../../../typen/GehirnVoraussetzung";
import type { Koennen } from "../../../typen/Koennen";
import type { ThemaStand } from "../../../typen/ThemaStand";
import type { ThemaWert } from "../../../typen/ThemaWert";
import { themaNummer } from "../ansichten/faecher-darstellung";

/** Semantic star colors on the Gehirn page (0.8, E3): green alone, ochre guided, pale dashed open. */
export type SternFarbe = "allein" | "gefuehrt" | "offen";

export const STERN_STUFEN: readonly SternFarbe[] = ["allein", "gefuehrt", "offen"];

export const STERN_FARBE: Record<SternFarbe, { wort: string; kurz: string }> = {
  allein: { wort: "allein gekonnt", kurz: "allein" },
  gefuehrt: { wort: "geführt", kurz: "geführt" },
  offen: { wort: "könntest du noch lernen", kurz: "offen" },
};

export const THEMA_STERN_PREFIX = "thema:";

export function istThemaStern(id: string): boolean {
  return id.startsWith(THEMA_STERN_PREFIX);
}

export function themaIdVonStern(id: string): string {
  return id.slice(THEMA_STERN_PREFIX.length);
}

/** Star color of a topic without nodes: green if solved alone, ochre if guided, pale dashed if untouched. */
export function themaSternFarbe(stand?: ThemaStand | null): SternFarbe {
  const allein = (stand?.anfang.allein ?? 0) + (stand?.durchgerechnet.allein ?? 0);
  const hilfe = (stand?.anfang.mit_hilfe ?? 0) + (stand?.durchgerechnet.mit_hilfe ?? 0);
  if (allein > 0 && allein >= hilfe) return "allein";
  if (allein + hilfe > 0) return "gefuehrt";
  return "offen";
}

/** Star color of a knowledge node, combining its own state with whiteboard evidence on its topic. */
export function sternFarbeVon(
  k: Pick<GehirnKnoten, "stand" | "thema">,
  themaStand?: ThemaStand | null,
): SternFarbe {
  const wbAllein = (themaStand?.anfang.allein ?? 0) + (themaStand?.durchgerechnet.allein ?? 0);
  const wbHilfe = (themaStand?.anfang.mit_hilfe ?? 0) + (themaStand?.durchgerechnet.mit_hilfe ?? 0);
  if (k.stand.koennen === "sitzt" || (wbAllein > 0 && wbAllein >= wbHilfe)) return "allein";
  if (k.stand.koennen === "wackelig" || k.stand.belege > 0 || wbAllein + wbHilfe > 0) return "gefuehrt";
  return "offen";
}

export function zaehleSterne(farben: readonly SternFarbe[]): Record<SternFarbe, number> {
  const n: Record<SternFarbe, number> = { allein: 0, gefuehrt: 0, offen: 0 };
  for (const f of farben) n[f]++;
  return n;
}

/** Formats one whiteboard skill dimension ("Anfang allein" or "Durchgerechnet") next to its ring. */
export function wertText(w: ThemaWert): string {
  if (w.gesamt === 0) return "noch offen";
  return w.mit_hilfe === 0 ? `${w.allein}-mal` : `${w.allein} von ${w.gesamt}`;
}

/** Fill percentage (0..100) for the conic-gradient ring of one skill dimension. */
export function wertAnteil(w: ThemaWert): number {
  if (w.gesamt === 0) return 0;
  return Math.round((w.allein / w.gesamt) * 100);
}

/** Topics available for reassigning an entry: restricted to its Cortex/subject when known. */
export function themenWahlFuer(a: GehirnAnsicht, fach: string | null): { id: string; name: string }[] {
  const liste = fach ? a.faecher.filter((f) => f.id === fach) : a.faecher;
  const mehrere = liste.length > 1;
  return liste.flatMap((f) =>
    f.themen.map((t) => {
      const name = `${themaNummer(t)} ${t.titel}`.trim();
      return { id: t.id, name: mehrere ? `${f.kurz ?? f.titel} · ${name}` : name };
    }),
  );
}

/** Synthetic star entries for Cortex topics that have no knowledge node yet (pale or whiteboard-only). */
export function themaSterneVon(
  a: GehirnAnsicht,
  fach: string,
  themaFilter: string,
  vorhandeneThemen: ReadonlySet<string>,
  alleKey: string,
): GehirnKnoten[] {
  const standMap = new Map(a.themen.map((t) => [t.thema, t]));
  const out: GehirnKnoten[] = [];
  for (const f of a.faecher) {
    if (fach !== alleKey && f.id !== fach) continue;
    for (const t of f.themen) {
      if (themaFilter !== alleKey && t.id !== themaFilter) continue;
      if (vorhandeneThemen.has(t.id)) continue;
      const ts = standMap.get(t.id);
      const farbe = themaSternFarbe(ts);
      const belege = (ts?.anfang.gesamt ?? 0) + (ts?.durchgerechnet.gesamt ?? 0);
      const zuletzt =
        ts?.anfang.zuletzt && ts?.durchgerechnet.zuletzt
          ? ts.anfang.zuletzt > ts.durchgerechnet.zuletzt
            ? ts.anfang.zuletzt
            : ts.durchgerechnet.zuletzt
          : (ts?.anfang.zuletzt ?? ts?.durchgerechnet.zuletzt ?? null);
      out.push({
        id: `${THEMA_STERN_PREFIX}${t.id}`,
        titel: t.titel,
        art: "thema",
        aussage: null,
        aliase: [],
        wissen: true,
        fach: f.id,
        thema: t.id,
        tiefe: 0,
        beherrschung: farbe === "allein" ? "allein" : farbe === "gefuehrt" ? "mit_hilfe" : "neu",
        stand: {
          staerke: Math.max(ts?.anfang.staerke ?? 0, ts?.durchgerechnet.staerke ?? 0),
          koennen: farbe === "allein" ? "sitzt" : farbe === "gefuehrt" ? "wackelig" : "kaum",
          vertrauen: ts?.vertrauen ?? 0,
          gewissheit: belege > 0 ? "unsicher" : "unbekannt",
          stand: 0,
          vor_einer_woche: 0,
          belege,
          tage: 0,
          zuletzt,
          herkunft: [],
          seit: null,
          frische: "ruhig",
        },
        folgt_aus: [],
        verwechselbar: [],
        voraussetzungen: [],
        haengt_an: [],
        verweise: [],
        notizen: [],
        wiederholen: false,
        aufgabe: null,
      });
    }
  }
  return out;
}

/** Order of the legend: from what is missing to what carries. */
export const STUFEN: readonly Beherrschung[] = ["neu", "gesehen", "mit_hilfe", "allein"];

/** The word always comes along; `status` names the class of `.status` in `base.css`. */
export const BEHERRSCHUNG: Record<Beherrschung, { wort: string; status: string }> = {
  neu: { wort: "Neu", status: "status-offen" },
  gesehen: { wort: "Gesehen", status: "status-laeuft" },
  mit_hilfe: { wort: "Mit Hilfe", status: "status-hilfe" },
  allein: { wort: "Allein", status: "status-geloest" },
};

/** Order of the legend of the cloud: from what is missing to what carries. */
export const KOENNEN_STUFEN: readonly Koennen[] = ["kaum", "wackelig", "sitzt"];

export const KOENNEN: Record<Koennen, { wort: string; status: string }> = {
  kaum: { wort: "Kaum gesehen", status: "status-offen" },
  wackelig: { wort: "Wackelig", status: "status-hilfe" },
  sitzt: { wort: "Sitzt", status: "status-geloest" },
};

/** The area of a node: a number for its color behind the cloud, -1 for none. */
export type GebietVon = (k: GehirnKnoten) => number;

export interface Gebiete {
  /** The names of the legend; the place in the list is the number of the area. */
  namen: string[];
  von: GebietVon;
}

/**
 * The areas behind the cloud are the subjects. With only one subject in view that would be one
 * color for everything and say nothing, so its chapters take over, and without chapters its
 * topics. A node with no place has no color: nothing would be true of it.
 */
export function gebieteVon(knoten: readonly GehirnKnoten[], faecher: readonly GehirnFach[]): Gebiete {
  // By ID, which only grows: a new subject does not repaint the others.
  const da = new Set(knoten.map((k) => k.fach));
  const sichtbar = [...faecher].filter((f) => da.has(f.id)).sort((a, b) => (a.id < b.id ? -1 : 1));
  if (sichtbar.length !== 1) {
    const nr = new Map(sichtbar.map((f, i) => [f.id, i]));
    return { namen: sichtbar.map((f) => f.kurz ?? f.titel), von: (k) => nr.get(k.fach ?? "") ?? -1 };
  }
  const themen = sichtbar[0].themen.filter((t) => knoten.some((k) => k.thema === t.id));
  const kapitel = [...new Set(themen.flatMap((t) => (t.kapitel === null ? [] : [t.kapitel])))];
  if (kapitel.length > 1) {
    const nr = new Map(kapitel.map((k, i) => [k, i]));
    const ort = new Map(themen.map((t) => [t.id, nr.get(t.kapitel ?? -1) ?? -1]));
    const namen = kapitel.map((k) => themen.find((t) => t.kapitel === k)?.kapitel_titel ?? `Kapitel ${k}`);
    return { namen, von: (k) => ort.get(k.thema ?? "") ?? -1 };
  }
  const ort = new Map(themen.map((t, i) => [t.id, i]));
  return { namen: themen.map((t) => t.titel), von: (k) => ort.get(k.thema ?? "") ?? -1 };
}

/** Where a node lives: "E4 · 2.3 Phononen". */
export function ortVon(k: GehirnKnoten, a: GehirnAnsicht): string | null {
  const f = a.faecher.find((f) => f.id === k.fach);
  if (!f) return null;
  const t = f.themen.find((t) => t.id === k.thema);
  const thema = t ? `${themaNummer(t)} ${t.titel}`.trim() : null;
  return [f.kurz ?? f.titel, thema].filter(Boolean).join(" · ");
}

export const BELEG_ART: Record<BelegArt, string> = {
  karte: "Karte",
  lektion: "Lektion",
  aufgabe: "Aufgabe",
  probe: "Probeprüfung",
  belastungsprobe: "Belastungsprobe",
  stufe: "Stufe",
  tutor: "Tutor",
  einstufung: "Einstufung",
};

/** How a piece of evidence went, in a word: the exact value would only look like a grade. */
export function belegWort(wert: number): string {
  if (wert >= 0.75) return "gut";
  return wert >= 0.4 ? "mittel" : "schwach";
}

export function prozent(staerke: number): number {
  return Math.round(staerke * 100);
}

/** `2026-10-31` → `31. 10.` */
export function tagKurz(iso: string): string {
  const [, monat, tag] = iso.split("-").map(Number);
  return `${tag}. ${monat}.`;
}

const ARTEN: Record<string, string> = {
  aussage: "Aussage",
  formel: "Formel",
  begriff: "Begriff",
  methode: "Methode",
  aufgabe: "Aufgabe",
  groessenordnung: "Größenordnung",
  skizze: "Skizze",
};

export function artWort(art: string | null): string {
  return art ? (ARTEN[art] ?? art) : "Knoten";
}

export function zaehle(knoten: readonly GehirnKnoten[]): Record<Beherrschung, number> {
  const n: Record<Beherrschung, number> = { neu: 0, gesehen: 0, mit_hilfe: 0, allein: 0 };
  for (const k of knoten) n[k.beherrschung]++;
  return n;
}

/** The label of a depth on the axis. */
export function tiefeWort(tiefe: number, tiefste: number): string {
  if (tiefe === 0) return "Grundlagen";
  return tiefe === tiefste ? "Schlüsse" : `Stufe ${tiefe}`;
}

export interface BaumZeile extends GehirnVoraussetzung {
  /** A new, independent justification starts here. */
  oder: boolean;
}

/** Marks where in the tree the alternatives of one node begin. */
export function baumZeilen(zeilen: readonly GehirnVoraussetzung[]): BaumZeile[] {
  const letzte: number[] = [];
  return zeilen.map((z) => {
    letzte.length = z.ebene + 1;
    const vorher = letzte[z.ebene];
    letzte[z.ebene] = z.begruendung;
    return { ...z, oder: vorher !== undefined && vorher !== z.begruendung };
  });
}

/** What is lit up around a node: its whole chain downwards and upwards. */
export interface Umfeld {
  vor: ReadonlySet<string>;
  nach: ReadonlySet<string>;
}

export function umfeldVon(k: GehirnKnoten): Umfeld {
  return { vor: new Set(k.voraussetzungen.map((v) => v.knoten)), nach: new Set(k.haengt_an) };
}
