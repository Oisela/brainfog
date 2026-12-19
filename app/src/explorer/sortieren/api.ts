import { invoke } from "@tauri-apps/api/core";

/** One validated move entry (`lern_core::sortieren::SortierEintrag`). */
export interface SortierEintrag {
  datei?: string | null;
  quelle: string;
  ziel: string;
  art?: string | null;
  herkunft?: string | null;
  begruendung?: string | null;
  neuer_ordner: boolean;
  duplikat_von?: string | null;
  freigabe_fehler?: string | null;
  kollision_vorschlag?: string | null;
}

/** Validated sorting plan (`lern_core::sortieren::Sortierplan`). */
export interface Sortierplan {
  lauf_id: string;
  vault: string;
  erstellt_am: string;
  eintraege: SortierEintrag[];
}

/** Summary of an applied sorting run (`lern_core::sortieren::AnwendenErgebnis`). */
export interface AnwendenErgebnis {
  lauf_id: string;
  verschoben: number;
  angelegte_ordner: string[];
}

/** Summary of an undone sorting run (`lern_core::sortieren::RueckgaengigErgebnis`). */
export interface RueckgaengigErgebnis {
  lauf_id: string;
  zurueckgeschoben: number;
  entfernte_ordner: string[];
}

/** Deterministic local sorting rule (`lern_core::sortieren::SortierRegel`). */
export interface SortierRegel {
  id: string;
  vault: string;
  muster: string;
  cortex?: string | null;
  ziel_ordner: string;
  art?: string | null;
  aktiv: boolean;
}

export interface PlanOptionen {
  vault: string;
  ordner: string;
  verschieben: boolean;
  dateinamenSaeubern: boolean;
  pdfErsteSeite: boolean;
}

export interface RegelEingabe {
  vault: string;
  muster: string;
  zielOrdner: string;
  art: string | null;
  cortex: string | null;
}

/** Thin Tauri IPC wrappers for `app/src-tauri/src/sortieren.rs` (`lern_core::sortieren`). */
export const sortierenApi = {
  planLesen: () => invoke<Sortierplan | null>("sortieren_plan_lesen"),
  planVerwerfen: () => invoke<void>("sortieren_plan_verwerfen"),
  planErstellen: (opt: PlanOptionen) =>
    invoke<Sortierplan>("sortieren_plan_erstellen", {
      vault: opt.vault,
      ordner: opt.ordner,
      verschieben: opt.verschieben,
      dateinamenSaeubern: opt.dateinamenSaeubern,
      pdfErsteSeite: opt.pdfErsteSeite,
    }),
  anwenden: (plan: Sortierplan, auswahl: number[]) =>
    invoke<AnwendenErgebnis>("sortieren_anwenden", { plan, auswahl }),
  rueckgaengig: (vault: string, laufId: string) =>
    invoke<RueckgaengigErgebnis>("sortieren_rueckgaengig", { vault, laufId }),
  regelnLaden: (vault: string) =>
    invoke<SortierRegel[]>("sortieren_regeln_laden", { vault }),
  regelSpeichern: (eingabe: RegelEingabe) =>
    invoke<SortierRegel>("sortieren_regel_speichern", {
      vault: eingabe.vault,
      muster: eingabe.muster,
      zielOrdner: eingabe.zielOrdner,
      art: eingabe.art,
      cortex: eingabe.cortex,
    }),
  regelLoeschen: (vault: string, regelId: string) =>
    invoke<void>("sortieren_regel_loeschen", { vault, regelId }),
};

export type SortierenApi = typeof sortierenApi;
