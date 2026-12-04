import { invoke } from "@tauri-apps/api/core";

export interface PausenErfolg {
  allein: number;
  gesamt: number;
  satz: string | null;
}

export function pausenErfolg(seitMs: number): Promise<PausenErfolg> {
  return invoke("pausen_erfolg", { seitMs });
}
