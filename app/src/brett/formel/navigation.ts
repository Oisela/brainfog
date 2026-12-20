import { invoke } from "@tauri-apps/api/core";

/** Mirrors `FormelTeil` in `crates/lern-core/src/formel.rs`. */
export interface FormelTeil {
  id: string;
  latex: string;
  sprechtext: string;
  tiefe: number;
}

/** Thin wrapper over `lern_core::formel::formel_teilstuecke`. */
export function formelTeilstuecke(latex: string): Promise<FormelTeil[]> {
  return invoke<FormelTeil[]>("formel_teilstuecke", { latex });
}

/** Thin wrapper over `lern_core::formel::formel_sprechtext`. */
export function formelSprechtext(latex: string): Promise<string | null> {
  return invoke<string | null>("formel_sprechtext", { latex });
}

/** Initial piece when entering navigation: first top-level child if present, else root. */
export function startTeilIndex(teile: readonly FormelTeil[]): number {
  if (teile.length === 0) return -1;
  return teile.length > 1 ? 1 : 0;
}

/** Next sibling at the same depth within the same parent (mirrors `lern_core::formel::naechster_teil`). */
export function naechsterTeil(teile: readonly FormelTeil[], aktuell: number): number | null {
  if (aktuell < 0 || aktuell >= teile.length) return null;
  const tiefe = teile[aktuell].tiefe;
  for (let i = aktuell + 1; i < teile.length; i++) {
    if (teile[i].tiefe < tiefe) return null;
    if (teile[i].tiefe === tiefe) return i;
  }
  return null;
}

/** Previous sibling at the same depth within the same parent (mirrors `lern_core::formel::voriger_teil`). */
export function vorigerTeil(teile: readonly FormelTeil[], aktuell: number): number | null {
  if (aktuell < 0 || aktuell >= teile.length) return null;
  const tiefe = teile[aktuell].tiefe;
  for (let i = aktuell - 1; i >= 0; i--) {
    if (teile[i].tiefe < tiefe) return null;
    if (teile[i].tiefe === tiefe) return i;
  }
  return null;
}

/** First direct child of `aktuell` (mirrors `lern_core::formel::hinein`). */
export function hineinTeil(teile: readonly FormelTeil[], aktuell: number): number | null {
  if (aktuell < 0 || aktuell + 1 >= teile.length) return null;
  const tiefe = teile[aktuell].tiefe;
  return teile[aktuell + 1].tiefe === tiefe + 1 ? aktuell + 1 : null;
}

/** Direct parent of `aktuell` (mirrors `lern_core::formel::hinaus`). */
export function hinausTeil(teile: readonly FormelTeil[], aktuell: number): number | null {
  if (aktuell < 0 || aktuell >= teile.length) return null;
  const tiefe = teile[aktuell].tiefe;
  if (tiefe === 0) return null;
  for (let i = aktuell - 1; i >= 0; i--) {
    if (teile[i].tiefe === tiefe - 1) return i;
  }
  return null;
}

/** All sibling indices sharing the same parent and depth as `aktuell`, in order. */
export function geschwisterIndizes(teile: readonly FormelTeil[], aktuell: number): number[] {
  if (aktuell < 0 || aktuell >= teile.length) return [];
  const tiefe = teile[aktuell].tiefe;
  const links: number[] = [];
  for (let i = aktuell - 1; i >= 0; i--) {
    if (teile[i].tiefe < tiefe) break;
    if (teile[i].tiefe === tiefe) links.push(i);
  }
  links.reverse();
  const rechts: number[] = [];
  for (let i = aktuell + 1; i < teile.length; i++) {
    if (teile[i].tiefe < tiefe) break;
    if (teile[i].tiefe === tiefe) rechts.push(i);
  }
  return [...links, aktuell, ...rechts];
}
