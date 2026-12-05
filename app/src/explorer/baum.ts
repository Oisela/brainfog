import type { Datei } from "../../../typen/Datei";
import { appOrdnerArt } from "./ArtZeichen";

/** One row of the tree: a folder (with `kinder`) or a file (with `datei`). */
export interface Knoten {
  name: string;
  /** Relative to the Datei-Vault, `/`-separated. */
  pfad: string;
  kinder?: Knoten[];
  datei?: Datei;
}

export function ordnerVon(pfad: string): string {
  const i = pfad.lastIndexOf("/");
  return i < 0 ? "" : pfad.slice(0, i);
}

/** The order of the kinds the app makes and fills (EX2): whiteboards, lessons, applets. */
const APP_REIHE = ["whiteboard", "lektion", "applet"];

/**
 * App things first (their folders in a Cortex, and files of an app kind), then folders, then
 * files (EX2); within a group by name.
 */
function vergleiche(cortex: ReadonlySet<string>) {
  const rang = (k: Knoten): [number, number] => {
    const art = k.kinder ? (cortex.has(ordnerVon(k.pfad)) ? appOrdnerArt(k.name) : undefined) : k.datei?.art;
    const i = art ? APP_REIHE.indexOf(art) : -1;
    return i >= 0 ? [0, i] : [k.kinder ? 1 : 2, 0];
  };
  return (a: Knoten, b: Knoten) => {
    const [ra, ia] = rang(a);
    const [rb, ib] = rang(b);
    return ra - rb || ia - ib || a.name.localeCompare(b.name, "de", { numeric: true, sensitivity: "base" });
  };
}

/**
 * The tree of a Datei-Vault from the files the memory knows and the folders on disk. A file whose
 * folder is not on disk yet (it "kommt noch") still gets that folder.
 */
export function baueBaum(dateien: readonly Datei[], ordner: readonly string[], cortex: readonly string[] = []): Knoten[] {
  const wurzel: Knoten = { name: "", pfad: "", kinder: [] };
  const alle = new Map<string, Knoten>([["", wurzel]]);
  function ordnerKnoten(pfad: string): Knoten {
    let k = alle.get(pfad);
    if (!k) {
      k = { name: pfad.slice(pfad.lastIndexOf("/") + 1), pfad, kinder: [] };
      alle.set(pfad, k);
      ordnerKnoten(ordnerVon(pfad)).kinder!.push(k);
    }
    return k;
  }
  ordner.forEach(ordnerKnoten);
  for (const d of dateien) ordnerKnoten(ordnerVon(d.pfad)).kinder!.push({ name: d.pfad.slice(d.pfad.lastIndexOf("/") + 1), pfad: d.pfad, datei: d });
  const vergleich = vergleiche(new Set(cortex));
  for (const k of alle.values()) k.kinder!.sort(vergleich);
  return wurzel.kinder!;
}
