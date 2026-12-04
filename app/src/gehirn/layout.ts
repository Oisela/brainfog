import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import { themaNummer } from "../ansichten/faecher-darstellung";

/** Size of a node in the graph's own units. */
export const KNOTEN_B = 132;
export const KNOTEN_H = 56;
const ZEILE = 12;
const SPALTE = 12;
const EBENEN_ABSTAND = 140;
const KAPITEL_ABSTAND = 40;
const FACH_ABSTAND = 96;

/** A place in the graph: top left corner of the node. */
export interface Punkt {
  x: number;
  y: number;
}

/** One topic: a column, all its nodes in it. */
export interface Spalte {
  /** Topic ID, or `ohne:<fach>` for the nodes of a subject without a topic. */
  id: string;
  titel: string;
  /** Short label for a narrow column. */
  kurz: string;
  x0: number;
  x1: number;
}

/** Columns that belong together: a chapter, or a subject without chapters. */
export interface Gruppe {
  id: string;
  titel: string;
  x0: number;
  x1: number;
}

/** One level of justification depth: a horizontal band. */
export interface Ebene {
  tiefe: number;
  y0: number;
  y1: number;
}

export interface Kante {
  /** The premise. */
  von: string;
  /** The node that follows from it. */
  nach: string;
}

export interface Layout {
  punkte: ReadonlyMap<string, Punkt>;
  spalten: readonly Spalte[];
  gruppen: readonly Gruppe[];
  ebenen: readonly Ebene[];
  kanten: readonly Kante[];
  /** Pairs of `verwechselbar_mit`, each once. */
  verwechslungen: readonly Kante[];
  breite: number;
  hoehe: number;
}

/** Filter value for all subjects. */
export const ALLE = "";
/** Filter value for the nodes without a subject. */
export const OHNE_FACH = "ohne";

interface Saeule {
  id: string;
  titel: string;
  kurz: string;
  gruppe: string;
  gruppenTitel: string;
  /** Extra gap in front of this column. */
  abstand: number;
  knoten: GehirnKnoten[];
}

function fachName(f: { kurz: string | null; titel: string }): string {
  return f.kurz ?? f.titel;
}

/** The columns in the order of the overview, empty ones left out. */
function saeulen(a: GehirnAnsicht, fach: string): Saeule[] {
  const zuThema = new Map<string, GehirnKnoten[]>();
  for (const n of a.knoten) {
    if (fach !== ALLE && (n.fach ?? OHNE_FACH) !== fach) continue;
    const schluessel = n.thema ?? `ohne:${n.fach ?? ""}`;
    const l = zuThema.get(schluessel);
    if (l) l.push(n);
    else zuThema.set(schluessel, [n]);
  }

  const raus: Saeule[] = [];
  let letzteGruppe: string | null = null;
  let letztesFach: string | null = null;
  const schiebe = (s: Omit<Saeule, "abstand" | "knoten">, fachId: string, knoten: GehirnKnoten[]) => {
    const neuesFach = letztesFach !== null && letztesFach !== fachId;
    const neueGruppe = letzteGruppe !== null && letzteGruppe !== s.gruppe;
    raus.push({ ...s, knoten, abstand: neuesFach ? FACH_ABSTAND : neueGruppe ? KAPITEL_ABSTAND : 0 });
    letzteGruppe = s.gruppe;
    letztesFach = fachId;
  };

  const mehrereFaecher = a.faecher.length > 1 && fach === ALLE;
  for (const f of a.faecher) {
    const name = fachName(f);
    for (const t of f.themen) {
      const knoten = zuThema.get(t.id);
      if (!knoten) continue;
      const kapitel = t.kapitel_titel ?? (t.kapitel !== null ? `Kapitel ${t.kapitel}` : null);
      const gruppenTitel = [mehrereFaecher ? name : null, kapitel].filter(Boolean).join(" · ") || name;
      const gruppe = `${f.id}:${t.kapitel ?? "ohne"}`;
      schiebe({ id: t.id, titel: t.titel, kurz: themaNummer(t) || t.titel, gruppe, gruppenTitel }, f.id, knoten);
    }
    const ohne = zuThema.get(`ohne:${f.id}`);
    if (ohne) {
      schiebe({ id: `ohne:${f.id}`, titel: "Ohne Thema", kurz: "–", gruppe: `${f.id}:ohne`, gruppenTitel: name }, f.id, ohne);
    }
  }
  const lose = zuThema.get("ohne:");
  if (lose) {
    schiebe({ id: "ohne:", titel: "Ohne Thema", kurz: "–", gruppe: "ohne", gruppenTitel: "Ohne Fach" }, "", lose);
  }
  return raus;
}

/**
 * The graph, calculated from scratch: the justification depth decides the height (foundations
 * at the bottom), the topic the column. A level is as high as its fullest topic needs, so all
 * nodes of one depth stand in one band across the whole graph.
 *
 * Deterministic: the same data gives the same picture, on every start and every device.
 */
export function rechneLayout(a: GehirnAnsicht, fach: string = ALLE): Layout {
  const liste = saeulen(a, fach);

  const zeilen = new Map<number, number>();
  for (const s of liste) {
    const proTiefe = new Map<number, number>();
    for (const k of s.knoten) proTiefe.set(k.tiefe, (proTiefe.get(k.tiefe) ?? 0) + 1);
    for (const [t, n] of proTiefe) zeilen.set(t, Math.max(zeilen.get(t) ?? 0, n));
  }
  const tiefste = Math.max(-1, ...zeilen.keys());

  const ebenen: Ebene[] = [];
  const ebeneVon = new Map<number, Ebene>();
  let y = 0;
  for (let t = tiefste; t >= 0; t--) {
    const n = zeilen.get(t) ?? 0;
    // A level without nodes keeps a thin band, so the axis stays honest about the depth.
    const hoch = n === 0 ? KNOTEN_H / 2 : n * KNOTEN_H + (n - 1) * ZEILE;
    const e = { tiefe: t, y0: y, y1: y + hoch };
    ebenen.push(e);
    ebeneVon.set(t, e);
    y = e.y1 + EBENEN_ABSTAND;
  }
  const hoehe = ebenen.length ? y - EBENEN_ABSTAND : 0;

  const punkte = new Map<string, Punkt>();
  const spalten: Spalte[] = [];
  const gruppen: Gruppe[] = [];
  let x = 0;
  for (const s of liste) {
    x += s.abstand;
    const naechste = new Map<number, number>();
    for (const k of s.knoten) {
      const e = ebeneVon.get(k.tiefe)!;
      const i = naechste.get(k.tiefe) ?? 0;
      naechste.set(k.tiefe, i + 1);
      // From the bottom of the band, next to the premises the edges come from.
      punkte.set(k.id, { x, y: e.y1 - KNOTEN_H - i * (KNOTEN_H + ZEILE) });
    }
    const x1 = x + KNOTEN_B;
    spalten.push({ id: s.id, titel: s.titel, kurz: s.kurz, x0: x, x1 });
    const g = gruppen[gruppen.length - 1];
    if (g?.id === s.gruppe) g.x1 = x1;
    else gruppen.push({ id: s.gruppe, titel: s.gruppenTitel, x0: x, x1 });
    x = x1 + SPALTE;
  }

  const kanten: Kante[] = [];
  const verwechslungen: Kante[] = [];
  const gesehen = new Set<string>();
  for (const k of a.knoten) {
    if (!punkte.has(k.id)) continue;
    for (const p of new Set(k.folgt_aus.flat())) {
      if (punkte.has(p) && p !== k.id) kanten.push({ von: p, nach: k.id });
    }
    for (const v of k.verwechselbar) {
      const schluessel = [k.id, v].sort().join("|");
      if (punkte.has(v) && !gesehen.has(schluessel)) {
        gesehen.add(schluessel);
        verwechslungen.push({ von: k.id, nach: v });
      }
    }
  }
  return {
    punkte,
    spalten,
    gruppen,
    ebenen,
    kanten,
    verwechslungen,
    breite: spalten.length ? x - SPALTE : 0,
    hoehe,
  };
}

/**
 * The line of an edge. Normally from the top of the premise up to the bottom of what follows
 * from it; inside a cycle both stand on one level, then the line runs from side to side.
 */
export function kantenPfad(von: Punkt, nach: Punkt): string {
  const unten = nach.y + KNOTEN_H;
  if (unten > von.y) {
    const rechts = nach.x >= von.x;
    const x1 = von.x + (rechts ? KNOTEN_B : 0);
    const x2 = nach.x + (rechts ? 0 : KNOTEN_B);
    return `M${x1} ${von.y + KNOTEN_H / 2}L${x2} ${nach.y + KNOTEN_H / 2}`;
  }
  const x1 = von.x + KNOTEN_B / 2;
  const x2 = nach.x + KNOTEN_B / 2;
  const mitte = (von.y + unten) / 2;
  return `M${x1} ${von.y}C${x1} ${mitte} ${x2} ${mitte} ${x2} ${unten}`;
}

const PRO_ZEILE = 20;
const ZEILEN = 3;

/** Up to three lines of a title for the node; a longer one ends in "…". The tooltip has it all. */
export function zeilenVon(titel: string): string[] {
  const raus: string[] = [];
  let zeile = "";
  for (const wort of titel.trim().split(/\s+/)) {
    const neu = zeile ? `${zeile} ${wort}` : wort;
    if (neu.length <= PRO_ZEILE) {
      zeile = neu;
      continue;
    }
    if (zeile) raus.push(zeile);
    zeile = wort;
    if (raus.length === ZEILEN) break;
  }
  if (raus.length < ZEILEN && zeile) {
    raus.push(zeile);
    zeile = "";
  }
  const kurz = (t: string) => `${t.slice(0, PRO_ZEILE - 1).trimEnd()}…`;
  // A word longer than a line (German compounds) is cut where it stands.
  const fertig = raus.map((z) => (z.length > PRO_ZEILE ? kurz(z) : z));
  // Something is left over.
  if (zeile) fertig[fertig.length - 1] = kurz(fertig[fertig.length - 1]);
  return fertig;
}
