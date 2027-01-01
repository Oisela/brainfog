import type { GehirnFach } from "../../../typen/GehirnFach";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import type { KantenStand } from "../../../typen/KantenStand";

type KantenLink = Pick<KantenStand, "von" | "nach"> & Partial<Pick<KantenStand, "staerke">>;

/** Case- and accent-insensitive normalization for fast client-side node lookup. */
function normalisiere(text: string): string {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

function ortTexte(faecher?: readonly GehirnFach[]): { fach: Map<string, string>; thema: Map<string, string> } {
  const fach = new Map<string, string>();
  const thema = new Map<string, string>();
  if (!faecher) return { fach, thema };
  for (const f of faecher) {
    fach.set(f.id, normalisiere(`${f.kurz ?? ""} ${f.titel} ${f.id}`));
    for (const t of f.themen) {
      thema.set(t.id, normalisiere(`${t.titel} ${t.kapitel_titel ?? ""} ${t.id}`));
    }
  }
  return { fach, thema };
}

/**
 * Accent- and case-insensitive search over node title, aliases, statement, topic and subject.
 * Ranks exact title > prefix title > title/alias substring > statement > topic/subject.
 */
export function sucheKnoten(
  knoten: readonly GehirnKnoten[],
  query: string,
  limit = 8,
  faecher?: readonly GehirnFach[],
): GehirnKnoten[] {
  const q = normalisiere(query);
  if (!q || limit <= 0 || knoten.length === 0) return [];

  const orte = ortTexte(faecher);
  const treffer: { k: GehirnKnoten; rang: number; normTitel: string }[] = [];

  for (const k of knoten) {
    const normTitel = normalisiere(k.titel);
    let rang = -1;

    if (normTitel === q) {
      rang = 0;
    } else if (normTitel.startsWith(q)) {
      rang = 1;
    } else if (normTitel.includes(q) || k.aliase.some((a) => normalisiere(a).includes(q))) {
      rang = 2;
    } else if (k.aussage && normalisiere(k.aussage).includes(q)) {
      rang = 3;
    } else {
      const themaText = k.thema ? (orte.thema.get(k.thema) ?? normalisiere(k.thema)) : "";
      const fachText = k.fach ? (orte.fach.get(k.fach) ?? normalisiere(k.fach)) : "";
      if (themaText.includes(q) || fachText.includes(q)) {
        rang = 4;
      }
    }

    if (rang >= 0) treffer.push({ k, rang, normTitel });
  }

  treffer.sort(
    (a, b) =>
      a.rang - b.rang ||
      a.normTitel.length - b.normTitel.length ||
      a.normTitel.localeCompare(b.normTitel) ||
      a.k.id.localeCompare(b.k.id),
  );

  return treffer.slice(0, limit).map((t) => t.k);
}

/**
 * Deterministic "Surprise me" node selection: prefers unvisited nodes, surfaces shaky/barely-seen
 * nodes and well-connected hubs, never repeats the current node, and resets cleanly when all are visited.
 */
export function waehleNeugierKnoten(
  knoten: readonly GehirnKnoten[],
  kanten: readonly KantenLink[],
  besuchtIds: ReadonlySet<string> | readonly string[],
  aktuellId: string | null,
  seed = 0,
): GehirnKnoten | null {
  if (knoten.length === 0) return null;

  const besucht = besuchtIds instanceof Set ? besuchtIds : new Set(besuchtIds);
  const ohneAktuell = knoten.filter((k) => k.id !== aktuellId);
  if (ohneAktuell.length === 0) return null;

  const unbesucht = ohneAktuell.filter((k) => !besucht.has(k.id));
  const pool = unbesucht.length > 0 ? unbesucht : ohneAktuell;

  const grad = new Map<string, number>();
  for (const e of kanten) {
    grad.set(e.von, (grad.get(e.von) ?? 0) + 1);
    grad.set(e.nach, (grad.get(e.nach) ?? 0) + 1);
  }

  const bewertet = pool.map((k) => {
    let punkte = Math.min(grad.get(k.id) ?? 0, 6);
    if (k.wiederholen) punkte += 3;
    if (k.stand.koennen === "wackelig") punkte += 4;
    else if (k.stand.koennen === "kaum" || k.beherrschung === "neu") punkte += 3;
    else if (k.beherrschung === "gesehen" || k.beherrschung === "mit_hilfe") punkte += 2;
    if (k.wissen) punkte += 1;
    return { k, punkte };
  });

  bewertet.sort((a, b) => b.punkte - a.punkte || a.k.id.localeCompare(b.k.id));

  const topAnzahl = Math.min(bewertet.length, 5);
  const idx = Math.abs(Math.trunc(seed)) % topAnzahl;
  return bewertet[idx]?.k ?? null;
}

/**
 * Direct neighbor nodes (incoming + outgoing edges) for 1-click hopping in the knowledge graph.
 */
export function verwandteNachbarn(
  knotenId: string,
  alleKnoten: readonly GehirnKnoten[] | ReadonlyMap<string, GehirnKnoten>,
  kanten: readonly KantenLink[],
  limit = 6,
): GehirnKnoten[] {
  if (!knotenId || limit <= 0) return [];

  const map: ReadonlyMap<string, GehirnKnoten> = Array.isArray(alleKnoten)
    ? new Map(alleKnoten.map((k) => [k.id, k]))
    : (alleKnoten as ReadonlyMap<string, GehirnKnoten>);
  const staerke = new Map<string, number>();

  for (const e of kanten) {
    const nachbarId = e.von === knotenId ? e.nach : e.nach === knotenId ? e.von : null;
    if (!nachbarId || nachbarId === knotenId || !map.has(nachbarId)) continue;
    const wert = e.staerke ?? 0;
    const alt = staerke.get(nachbarId);
    if (alt === undefined || wert > alt) staerke.set(nachbarId, wert);
  }

  return [...staerke.entries()]
    .map(([id, s]) => ({ k: map.get(id)!, s }))
    .sort((a, b) => b.s - a.s || a.k.titel.localeCompare(b.k.titel) || a.k.id.localeCompare(b.k.id))
    .slice(0, limit)
    .map((x) => x.k);
}
