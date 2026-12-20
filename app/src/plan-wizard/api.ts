import { invoke } from "@tauri-apps/api/core";
import {
  faecherUebersicht,
  prioSetzen,
  tutorBrainErfahrungZurueck,
  tutorBrainUebersicht,
  type FachZeile,
  type Prio,
  type TutorBrainUebersicht,
} from "../api";
import { fachPauseSetzen, lernmittelListe, lernmittelSetzen, type Entscheidung, type LernmittelZeile } from "../cortex/fachApi";
import { tauriPlanApi, type PlanSeiteDaten } from "../tag/planApi";
import { tauriFreiApi } from "../tutor/frei/api";
import type { CortexLernregel } from "../../../typen/CortexLernregel";

// Only existing shell commands; tests pass their own.
export interface PlanWizardApi {
  faecher(): Promise<FachZeile[]>;
  brain(): Promise<TutorBrainUebersicht>;
  plan(): Promise<PlanSeiteDaten>;
  regelSpeichern(cortex: string, text: string, quelle: string): Promise<CortexLernregel>;
  regelEntfernen(id: string): Promise<unknown>;
  erfahrungZurueck(id: string): Promise<unknown>;
  pauseSetzen(fach: string, an: boolean): Promise<void>;
  prioSetzen(fach: string, prio: Prio | null): Promise<void>;
  lernmittel(fach: string): Promise<LernmittelZeile[]>;
  lernmittelSetzen(fach: string, datei: string, entscheidung: Entscheidung): Promise<void>;
  /** Asks the tutor; it may leave a plan proposal. */
  tutorFragen(text: string): Promise<string>;
  /** The end-of-week rest as a proposal, without AI. */
  restVorschlagen(): Promise<string>;
  entscheiden(id: string, uebernehmen: boolean): Promise<void>;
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
  lernmittel: (fach) => lernmittelListe(fach),
  lernmittelSetzen: (fach, datei, e) => lernmittelSetzen(fach, datei, e, null),
  tutorFragen: async (text) => (await tauriFreiApi.frage(text, { ansicht: "plan", fach: null, blatt: null }, () => {})).text,
  restVorschlagen: () => tauriPlanApi.restVorschlagen("verschieben"),
  entscheiden: (id, uebernehmen) => tauriPlanApi.entscheiden(id, uebernehmen),
};
