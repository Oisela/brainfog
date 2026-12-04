import { invoke } from "@tauri-apps/api/core";
import type { CheckinVorschau } from "../../../typen/CheckinVorschau";
import type { CheckoutVorschau } from "../../../typen/CheckoutVorschau";
import type { Frist } from "../../../typen/Frist";
import type { TagesPunkt } from "../../../typen/TagesPunkt";

export type { CheckinVorschau, CheckoutVorschau, Frist, TagesPunkt };

// Hand-mirrored from `lern_core::plan::{WocheFortschritt, FachWocheFortschritt}` (no ts-rs there).
export interface FachWocheStand {
  fach: string;
  soll_lerntage: number;
  ist_lerntage: number;
  offen_lerntage: number;
  anteil: number;
}

export interface WocheStand {
  ab: string;
  titel?: string;
  verfuegbar_lerntage: number;
  faecher: FachWocheStand[];
}

// Hand-mirrored from `lern_core::plan::{VorschlagPunkt, VorschlagZiel}` (no ts-rs there).
export type VorschlagZiel =
  | {
      art: "posten";
      plan: string;
      posten: string;
      thema?: string;
      lektion?: string;
      pruefung?: string;
      nr?: string;
      datei?: string;
      seite?: number;
    }
  | { art: "todo"; todo: string; bis?: string }
  | { art: "blatt"; pruefung: string; nr?: string; bis?: string };

export interface VorschlagPunkt {
  punkt_id: string;
  grund: "dein_tag" | "frist_nah" | "mit_hilfe_offen" | "woche_posten" | "naechste_woche";
  titel: string;
  erklaerung: string;
  fach?: string;
  ziel: VorschlagZiel;
}

/** What check-in and check-out need from the core (0.8.20, D1 and K2); tests pass their own. */
export interface TagApi {
  checkinVorschau(): Promise<CheckinVorschau>;
  checkinAbschliessen(punkte: string[]): Promise<TagesPunkt[]>;
  checkoutVorschau(): Promise<CheckoutVorschau>;
  checkoutAbschliessen(notiz: string | null, morgen: string[]): Promise<CheckoutVorschau>;
  /** This week of the plan in force, `null` without one. */
  woche(): Promise<WocheStand | null>;
  /** Ticks a plan posten or a to-do off by hand. */
  punktAbhaken(id: string): Promise<void>;
  /** What a click opens: point `id` while open, `null` for "Weiter" (0.8.20, S2). */
  ziel(id: string | null): Promise<VorschlagPunkt | null>;
}

export const tauriTagApi: TagApi = {
  checkinVorschau: () => invoke<CheckinVorschau>("checkin_vorschau"),
  checkinAbschliessen: (punkte) => invoke<TagesPunkt[]>("checkin_abschliessen", { punkte }),
  checkoutVorschau: () => invoke<CheckoutVorschau>("checkout_vorschau"),
  checkoutAbschliessen: (notiz, morgen) => invoke<CheckoutVorschau>("checkout_abschliessen", { notiz, morgen }),
  woche: () => invoke<WocheStand | null>("woche_stand"),
  punktAbhaken: (id) => invoke<void>("punkt_abhaken", { id }),
  ziel: (id) => invoke<VorschlagPunkt | null>("tag_ziel", { id }),
};
