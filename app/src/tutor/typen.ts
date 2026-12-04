/**
 * Mirrors the serde output of `lern_ki_http::panel` and `lern_core::ki`. The UI only reads
 * these; whether the panel is ready, the cut after three sentences and the tool checks all
 * live in the core.
 */

export type { Budgetstand } from "../../../typen/Budgetstand";
import type { Budgetstand } from "../../../typen/Budgetstand";

export interface Austausch {
  frage: string;
  antwort: string;
}

export interface PanelStand {
  /** `false`: the panel is grey and shows `grund`; the lesson goes on. */
  bereit: boolean;
  grund: string | null;
  budget: Budgetstand | null;
  /** Exchanges of the running lesson, oldest first. */
  verlauf: Austausch[];
  laeuft: boolean;
}

export interface AppletEintrag {
  key: string;
  titel: string;
}

/** Mirrors `lern_core::modellmeldung::Modellmeldung`: the model that answered, as reported. */
export interface Modellmeldung {
  /** `null`: the connection named none. */
  gemeldet: string | null;
  gewaehlt: string;
  aufwand: string;
  weicht_ab: boolean;
}

export interface PanelAntwort {
  text: string;
  abgelehnt: boolean;
  /** Hint level offered as a button. Only its click opens the hint, through the lesson. */
  hinweis_angeboten: number | null;
  applet_angeboten: AppletEintrag | null;
  kosten_usd: number;
  warnungen: string[];
  meldung?: Modellmeldung;
}
