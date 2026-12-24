import type { FachZeile, NotizListe, NotizZeile } from "../api";
import { enthaelt, normalisiere } from "../lernen/liste";
import { uniZuerst } from "./liste";

const WURZEL = "notizen/";
/** Levels below `notizen/`, as in `ordner.rs`: deeper folders from Obsidian show, new ones do not. */
export const MAX_EBENEN = 2;
/**
 * The place of a subject's folder that does not exist yet. A real path never starts like this:
 * `ordner.rs` refuses `:` in every folder it reads or makes.
 */
const FACH_ZIEL = "fach:";

export interface BaumOrdner {
  /** Relative to `notizen/`, with `/`; empty for `notizen/` itself; `fach:<id>` for a folder still to make. */
  pfad: string;
  titel: string;
  fach: string | null;
  unter: BaumOrdner[];
  notizen: NotizZeile[];
  /**
   * Only shown: the folder of a subject or field that has none on disk yet. It is made the
   * first time something goes into it, never silently before.
   */
  virtuell?: boolean;
}

/** The folder a note lies in, relative to `notizen/`. */
export function ablageVon(pfad: string): string {
  const unter = pfad.startsWith(WURZEL) ? pfad.slice(WURZEL.length) : pfad;
  const ende = unter.lastIndexOf("/");
  return ende < 0 ? "" : unter.slice(0, ende);
}

function eltern(pfad: string): string {
  const ende = pfad.lastIndexOf("/");
  return ende < 0 ? "" : pfad.slice(0, ende);
}

export function ebene(pfad: string): number {
  return pfad === "" ? 0 : pfad.split("/").length;
}

function nachTitel(a: { titel: string }, b: { titel: string }): number {
  return a.titel.localeCompare(b.titel, "de");
}

/** The place of a subject's folder that is only shown (see `BaumOrdner.virtuell`). */
export function fachZiel(fach: string): string {
  return FACH_ZIEL + fach;
}

/** The subject whose folder still has to be made, if `ablage` names one. */
export function fachVonZiel(ablage: string): string | null {
  return ablage.startsWith(FACH_ZIEL) ? ablage.slice(FACH_ZIEL.length) : null;
}

/**
 * The real folders with their notes, like Obsidian shows them, and the subjects and fields among
 * them: folders, fields and subjects are one tree (3. 11.). The folder of thoughts is left
 * out, it has its place above the tree.
 *
 * - Every subject and field has a folder: its own (`ordner.md` with `fach`), or one only shown.
 * - A note lying loose in `notizen/` with a `fach` stands under that folder. A note in a folder
 *   stays where it lies: the tree must not tell a different story than the disk.
 * - On top the folders of subjects in the order of `uniZuerst`, then the other folders, then the
 *   loose notes, each by name. Without `faecher` this is the tree of the folders as it was.
 */
export function baue(
  liste: Pick<NotizListe, "notizen" | "ordner"> & { fach_ordner?: Record<string, string> },
  faecher: readonly FachZeile[] = [],
): BaumOrdner {
  const wurzel: BaumOrdner = { pfad: "", titel: "Notizen", fach: null, unter: [], notizen: [] };
  const je = new Map<string, BaumOrdner>([["", wurzel]]);
  const gesperrt = new Set(liste.ordner.filter((o) => o.gesperrt).map((o) => o.pfad));

  const ordner = (pfad: string): BaumOrdner => {
    const da = je.get(pfad);
    if (da) return da;
    // A note in a folder the list does not know (a hidden one): it still has to show somewhere.
    const neu: BaumOrdner = { pfad, titel: pfad.slice(pfad.lastIndexOf("/") + 1), fach: null, unter: [], notizen: [] };
    je.set(pfad, neu);
    ordner(eltern(pfad)).unter.push(neu);
    return neu;
  };

  for (const o of liste.ordner) {
    if (o.gesperrt || !o.pfad) continue;
    const da = je.get(o.pfad);
    if (da) {
      da.titel = o.titel;
      da.fach = o.fach;
      continue;
    }
    const neu: BaumOrdner = { pfad: o.pfad, titel: o.titel, fach: o.fach, unter: [], notizen: [] };
    je.set(o.pfad, neu);
    ordner(eltern(o.pfad)).unter.push(neu);
  }

  const geordnet = uniZuerst(faecher);
  const rang = new Map(geordnet.map((f, i) => [f.id, i]));
  const vonFach = new Map<string, BaumOrdner>();
  for (const f of geordnet) {
    const daPfad = liste.fach_ordner?.[f.id];
    if (daPfad && je.has(daPfad)) {
      vonFach.set(f.id, je.get(daPfad)!);
      continue;
    }
    const neu: BaumOrdner = {
      pfad: fachZiel(f.id),
      titel: f.kurz ?? f.titel,
      fach: f.id,
      unter: [],
      notizen: [],
      virtuell: true,
    };
    vonFach.set(f.id, neu);
    wurzel.unter.push(neu);
  }

  for (const n of liste.notizen) {
    const ablage = ablageVon(n.pfad);
    if (gesperrt.has(ablage)) continue;
    const zuFach = ablage === "" && n.fach ? vonFach.get(n.fach) : undefined;
    (zuFach ?? ordner(ablage)).notizen.push(n);
  }

  for (const o of [...je.values(), ...vonFach.values()]) {
    o.unter.sort(nachTitel);
    o.notizen.sort(nachTitel);
  }
  // Subjects first, in the order of the overview; a stale or unknown one is a plain folder.
  const fachRang = (o: BaumOrdner) => (o.fach !== null && rang.has(o.fach) ? rang.get(o.fach)! : Infinity);
  wurzel.unter.sort((a, b) => {
    const ra = fachRang(a);
    const rb = fachRang(b);
    return ra === rb ? nachTitel(a, b) : ra < rb ? -1 : 1;
  });
  return wurzel;
}

/** Every folder a note can be moved to, in the order of the tree; also those still to make. */
export function ziele(wurzel: BaumOrdner): { pfad: string; titel: string }[] {
  const out = [{ pfad: "", titel: wurzel.titel }];
  const gehe = (o: BaumOrdner, vorne: string) => {
    for (const u of o.unter) {
      if (!u.virtuell && ebene(u.pfad) > MAX_EBENEN) continue;
      out.push({ pfad: u.pfad, titel: `${vorne}${u.titel}` });
      gehe(u, `${vorne}${u.titel} / `);
    }
  };
  gehe(wurzel, "");
  return out;
}

/** The folder of the tree a note stands in, also one still to make; `null` if it is not in the tree. */
export function ordnerVon(wurzel: BaumOrdner, id: string): string | null {
  if (wurzel.notizen.some((n) => n.id === id)) return wurzel.pfad;
  for (const u of wurzel.unter) {
    const pfad = ordnerVon(u, id);
    if (pfad !== null) return pfad;
  }
  return null;
}

/** Every note of the tree by ID, wherever it stands. */
export function notizenIm(wurzel: BaumOrdner): Map<string, NotizZeile> {
  const m = new Map<string, NotizZeile>();
  const gehe = (o: BaumOrdner) => {
    for (const n of o.notizen) m.set(n.id, n);
    o.unter.forEach(gehe);
  };
  gehe(wurzel);
  return m;
}

function dateinameVon(pfad: string): string {
  return pfad.slice(pfad.lastIndexOf("/") + 1);
}

/** Match against note title or filename (`suchText` already trimmed and through `normalisiere`). */
export function notizPasst(n: Pick<NotizZeile, "titel" | "pfad">, suchText: string): boolean {
  return (
    enthaelt(normalisiere(n.titel || "Ohne Titel"), suchText) ||
    enthaelt(normalisiere(dateinameVon(n.pfad)), suchText)
  );
}

function ordnerPasst(o: BaumOrdner, suchText: string): boolean {
  if (!o.pfad) return false;
  return (
    enthaelt(normalisiere(o.titel), suchText) ||
    (!o.virtuell && enthaelt(normalisiere(dateinameVon(o.pfad)), suchText))
  );
}

function zaehleNotizen(o: BaumOrdner): number {
  let n = o.notizen.length;
  for (const u of o.unter) n += zaehleNotizen(u);
  return n;
}

export interface GefilterterBaum {
  wurzel: BaumOrdner;
  notizenTreffer: number;
  ordnerTreffer: number;
}

/**
 * Single O(N) pass filtering the tree by note title/filename and folder name (`suchText` trimmed and
 * through `normalisiere`). A matching folder keeps its whole subtree visible; ancestor folders of matching
 * notes stay visible.
 */
export function filtereBaum(wurzel: BaumOrdner, suchText: string): GefilterterBaum {
  const filtere = (o: BaumOrdner, istWurzel: boolean): { ordner: BaumOrdner; notizenTreffer: number; ordnerTreffer: number } | null => {
    if (!istWurzel && ordnerPasst(o, suchText)) {
      return { ordner: o, notizenTreffer: zaehleNotizen(o), ordnerTreffer: 1 };
    }
    const notizen = o.notizen.filter((n) => notizPasst(n, suchText));
    const unter: BaumOrdner[] = [];
    let notizenTreffer = notizen.length;
    let ordnerTreffer = 0;
    for (const u of o.unter) {
      const kind = filtere(u, false);
      if (kind) {
        unter.push(kind.ordner);
        notizenTreffer += kind.notizenTreffer;
        ordnerTreffer += kind.ordnerTreffer;
      }
    }
    if (!istWurzel && notizen.length === 0 && unter.length === 0) return null;
    return { ordner: { ...o, unter, notizen }, notizenTreffer, ordnerTreffer };
  };
  const res = filtere(wurzel, true)!;
  return { wurzel: res.ordner, notizenTreffer: res.notizenTreffer, ordnerTreffer: res.ordnerTreffer };
}

