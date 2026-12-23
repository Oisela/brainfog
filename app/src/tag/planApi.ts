import { invoke } from "@tauri-apps/api/core";

// Hand-mirrored from `lern_core::plan` (no ts-rs there), only the fields the plan page reads.

export type Tagesart = "ganz" | "halb" | "frei" | "reise";

export interface Posten {
  id: string;
  text?: string;
  tag?: string;
  farbe?: string;
  zeichen?: string;
}

export interface FachWoche {
  fach: string;
  lerntage: number;
  posten?: Posten[];
}

export interface Woche {
  ab: string;
  titel?: string;
  tage: Record<string, Tagesart>;
  faecher: FachWoche[];
}

export interface Plan {
  id: string;
  titel: string;
  wochen: Woche[];
  meilensteine?: { tag: string; titel: string; bedingung?: string }[];
  streichen?: { text: string }[];
  hintergrund?: { nicht_im_plan?: string[]; beruht_auf?: string[]; regeln?: string[] };
}

export interface FachAnteil {
  fach: string;
  lerntage: number;
  posten: number;
}

export interface WochenAuslastung {
  ab: string;
  titel?: string;
  verfuegbar: number;
  verplant: number;
  puffer: number;
  zu_viel: number;
  lage: "frei" | "puffer" | "voll" | "ueberbucht";
  faecher: FachAnteil[];
}

export interface PlanAuslastung {
  verfuegbar: number;
  verplant: number;
  puffer: number;
  zu_viel: number;
  je_fach: FachAnteil[];
}

export type PostenStand = "offen" | "mit_hilfe" | "allein";

export interface PlanFortschritt {
  wochen: {
    ab: string;
    status: "geplant" | "laeuft" | "geschafft";
    abgehakt?: boolean;
    notiz?: string;
    faecher: { fach: string; soll_lerntage: number; ist_lerntage: number; posten: { id: string; stand: PostenStand; abgehakt: boolean; notiz?: string }[] }[];
  }[];
  pausierte_faecher: string[];
}

export interface WochenendeVorschlag {
  woche: string;
  rest_lerntage: number;
  faecher: { fach: string; offen_lerntage: number; posten: { id: string }[] }[];
  empfehlung: "verschieben" | "streichen" | "klaeren";
  verschieben?: unknown;
  streichen?: { schritte: string[]; nachher?: unknown };
}

export type PostenAenderung =
  | { art: "hinzugefuegt" | "entfernt"; woche: string; fach: string; posten: Posten }
  | { art: "verschoben"; von_woche: string; nach_woche: string; nach_fach: string; posten: Posten }
  | { art: "geaendert"; woche: string; fach: string; nachher: Posten };

export interface WochenVergleich {
  ab: string;
  titel?: string;
  art: "neu" | "geaendert" | "entfernt";
  vorher?: WochenAuslastung;
  ohne_aenderung?: WochenAuslastung;
  nachher?: WochenAuslastung;
  tage_geaendert?: { tag: string; vorher: Tagesart; nachher: Tagesart }[];
}

export interface PlanVorschlag {
  id: string;
  quelle?: string;
  grund?: string;
  bedacht?: string[];
  nachteile?: string[];
  hinweis?: string;
  vergleich: { neu: boolean; wochen: WochenVergleich[]; posten: PostenAenderung[] };
}

/** Mirrors `plan_seite::PlanSeite` in the shell. */
export interface PlanSeiteDaten {
  tag: string;
  plan: Plan | null;
  auslastung: PlanAuslastung | null;
  fortschritt: PlanFortschritt | null;
  rest: WochenendeVorschlag | null;
  vorschlaege: PlanVorschlag[];
  titel: Record<string, string>;
  /** Per proposal its open blocks in learning order, each with the short reasons for its place. */
  begruendung?: Record<string, { posten: string; gruende: string[] }[]>;
}

export interface PlanApi {
  seite(): Promise<PlanSeiteDaten>;
  entscheiden(id: string, uebernehmen: boolean): Promise<void>;
  /** The end-of-week rest as a proposal; gives its ID. */
  restVorschlagen(art: "verschieben" | "streichen"): Promise<string>;
}

export const tauriPlanApi: PlanApi = {
  seite: () => invoke<PlanSeiteDaten>("plan_seite"),
  entscheiden: (id, uebernehmen) => invoke<void>("plan_vorschlag_entscheiden", { id, uebernehmen }),
  restVorschlagen: (art) => invoke<string>("plan_rest_vorschlagen", { art }),
};
