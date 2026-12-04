import type { Datei } from "../../../typen/Datei";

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

const vergleich = (a: Knoten, b: Knoten) =>
  Number(!a.kinder) - Number(!b.kinder) || a.name.localeCompare(b.name, "de", { numeric: true, sensitivity: "base" });

/**
 * The tree of a Datei-Vault from the files the memory knows and the folders on disk. A file whose
 * folder is not on disk yet (it "kommt noch") still gets that folder.
 */
export function baueBaum(dateien: readonly Datei[], ordner: readonly string[]): Knoten[] {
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
  for (const k of alle.values()) k.kinder!.sort(vergleich);
  return wurzel.kinder!;
}
