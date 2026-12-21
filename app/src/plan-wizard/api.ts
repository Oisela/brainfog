import { invoke } from "@tauri-apps/api/core";
import {
  faecherUebersicht,
  prioSetzen,
  pruefungsdatumSetzen,
  tutorBrainErfahrungZurueck,
  tutorBrainUebersicht,
  type FachZeile,
  type Prio,
  type TutorBrainUebersicht,
} from "../api";
import { fachPauseSetzen, lernmittelListe, lernmittelSetzen, type Entscheidung, type LernmittelZeile } from "../cortex/fachApi";
import { tauriPlanApi, type PlanSeiteDaten } from "../tag/planApi";
import { tauriFreiApi } from "../tutor/frei/api";
import type { QuellenArt as AufgabenQuellenArt } from "../../../typen/AufgabenQuellenArt";
import type { AufgabenTreffer } from "../../../typen/AufgabenTreffer";
import type { CortexLernregel } from "../../../typen/CortexLernregel";
import type { PlanAenderungen } from "../../../typen/PlanAenderungen";

// Only existing shell commands plus the 0.8.56 P2 detector commands; tests pass their own.
export interface PlanWizardApi {
  faecher(): Promise<FachZeile[]>;
  brain(): Promise<TutorBrainUebersicht>;
  plan(): Promise<PlanSeiteDaten>;
  regelSpeichern(cortex: string, text: string, quelle: string): Promise<CortexLernregel>;
  regelEntfernen(id: string): Promise<unknown>;
  erfahrungZurueck(id: string): Promise<unknown>;
  pauseSetzen(fach: string, an: boolean): Promise<void>;
  prioSetzen(fach: string, prio: Prio | null): Promise<void>;
  pruefungsdatumSetzen(fach: string, datum: string): Promise<void>;
  lernmittel(fach: string): Promise<LernmittelZeile[]>;
  lernmittelSetzen(fach: string, datei: string, entscheidung: Entscheidung): Promise<void>;
  /** Asks the tutor; it may leave a plan proposal (Step 5). */
  tutorFragen(text: string): Promise<string>;
  /** Tool-less, history-free sidebar call that only proposes diffs (`KEIN_CHAT`). */
  tutorBeraten(text: string): Promise<string>;
  /** The end-of-week rest as a proposal, without AI. */
  restVorschlagen(): Promise<string>;
  entscheiden(id: string, uebernehmen: boolean): Promise<void>;
  /** Deterministic change check against the last plan check (`lern-core`). */
  aenderungen(): Promise<PlanAenderungen>;
  /** Snoozes the update hint for `tage` days; `null` resets the snooze. */
  snoozeSetzen(tage: number | null): Promise<void>;
  /** Searches cached exercise-sheet and past-exam task briefs without scanning PDFs. */
  aufgabenSuchen(fach: string, begriff: string, art?: AufgabenQuellenArt): Promise<AufgabenTreffer[]>;
}

// Every call resolves its import on use, so tests that mock one of these modules wholesale still load this.
export const tauriPlanWizardApi: PlanWizardApi = {
  faecher: async () => (await faecherUebersicht()).faecher,
  brain: () => tutorBrainUebersicht(),
  plan: () => tauriPlanApi.seite(),
  regelSpeichern: (cortex, text, quelle) => invoke<CortexLernregel>("cortex_lernregel_speichern", { cortex, text, quelle }),
  regelEntfernen: (id) => invoke("cortex_lernregel_entfernen", { id }),
  erfahrungZurueck: (id) => tutorBrainErfahrungZurueck(id),
  pauseSetzen: (fach, an) => fachPauseSetzen(fach, an),
  prioSetzen: (fach, prio) => prioSetzen(fach, prio),
  pruefungsdatumSetzen: (fach, datum) => pruefungsdatumSetzen(fach, datum),
  lernmittel: (fach) => lernmittelListe(fach),
  lernmittelSetzen: (fach, datei, e) => lernmittelSetzen(fach, datei, e, null),
  tutorFragen: async (text) => (await tauriFreiApi.frage(text, { ansicht: "plan", fach: null, blatt: null }, () => {})).text,
  tutorBeraten: (text) => invoke<string>("plan_wizard_tutor_fragen", { frage: text }),
  restVorschlagen: () => tauriPlanApi.restVorschlagen("verschieben"),
  entscheiden: (id, uebernehmen) => tauriPlanApi.entscheiden(id, uebernehmen),
  aenderungen: () => invoke<PlanAenderungen>("plan_aenderungen"),
  snoozeSetzen: (tage) => invoke<void>("plan_hinweis_snooze", { tage }),
  aufgabenSuchen: (fach, begriff, art) => invoke<AufgabenTreffer[]>("aufgaben_suchen", { fach, begriff, art: art ?? null }),
};
