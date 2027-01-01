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
import { grenzeJeTagLesen, quellenRang, quellenRangSetzen, type QuellenRang } from "../cortex/befehle";
import { fachPauseSetzen, lernmittelListe, lernmittelSetzen, type Entscheidung, type LernmittelZeile } from "../cortex/fachApi";
import { tagesgrenzeLesen } from "../einstellungen/befehle";
import { explorerApi } from "../explorer/api";
import { tauriPlanApi, type PlanSeiteDaten } from "../tag/planApi";
import { tauriFreiApi } from "../tutor/frei/api";
import type { QuellenArt as AufgabenQuellenArt } from "../../../typen/AufgabenQuellenArt";
import type { AufgabenTreffer } from "../../../typen/AufgabenTreffer";
import type { CortexLernregel } from "../../../typen/CortexLernregel";
import type { Datei } from "../../../typen/Datei";
import type { PlanAenderungen } from "../../../typen/PlanAenderungen";
import type { Lernzeit } from "./logik";

/** A file-vault document paired with the vault ID needed to persist type changes via `dateien_einordnen`. */
export interface PlanWizardDatei extends Datei {
  vaultId: string;
}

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
  /** All file-vault documents known locally, so Step 2 lists every Cortex document (not only open ones). */
  cortexDateien?(): Promise<PlanWizardDatei[]>;
  /** Persists a document's kind via the existing `dateien_einordnen` command. */
  dateiArtSetzen?(vaultId: string, datei: string, art: string, cortex: string | null): Promise<void>;
  /** Reads the subject's PDF source rank and pinned `hauptskriptum`. */
  quellenRang?(fach: string): Promise<QuellenRang>;
  /** Updates the subject's PDF source rank and pinned `hauptskriptum`. */
  quellenRangSetzen?(fach: string, quellen: string[], hauptskriptum: string | null): Promise<QuellenRang>;
  /** Asks the tutor; it may leave a plan proposal (Step 4). */
  tutorFragen(text: string): Promise<string>;
  /** Ends the running `tutorFragen`, which then rejects. */
  tutorAbbrechen(): Promise<void>;
  /** Learning time per weekday plus the daily limit behind it (Step 3 preview, Step 4 request). */
  lernzeit(): Promise<Lernzeit>;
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
  cortexDateien: async () => {
    const vaults = await explorerApi.vaults();
    const listen = await Promise.all(
      vaults.map(async (v) => {
        try {
          const baum = await explorerApi.baum(v.id);
          return baum.dateien.map((d) => ({ ...d, vaultId: v.id }));
        } catch {
          return [];
        }
      }),
    );
    return listen.flat();
  },
  dateiArtSetzen: (vaultId, datei, art, cortex) => explorerApi.einordnen(vaultId, datei, art, cortex),
  quellenRang: (fach) => quellenRang(fach),
  quellenRangSetzen: (fach, quellen, hauptskriptum) => quellenRangSetzen(fach, quellen, hauptskriptum),
  tutorFragen: async (text) => (await tauriFreiApi.frage(text, { ansicht: "plan", fach: null, blatt: null }, () => {})).text,
  tutorAbbrechen: () => tauriFreiApi.abbrechen(),
  lernzeit: async () => {
    const [jeTag, grenze] = await Promise.all([grenzeJeTagLesen(), tagesgrenzeLesen()]);
    return { jeTag: jeTag ?? [], grenze: grenze ?? null };
  },
  tutorBeraten: (text) => invoke<string>("plan_wizard_tutor_fragen", { frage: text }),
  restVorschlagen: () => tauriPlanApi.restVorschlagen("verschieben"),
  entscheiden: (id, uebernehmen) => tauriPlanApi.entscheiden(id, uebernehmen),
  aenderungen: () => invoke<PlanAenderungen>("plan_aenderungen"),
  snoozeSetzen: (tage) => invoke<void>("plan_hinweis_snooze", { tage }),
  aufgabenSuchen: (fach, begriff, art) => invoke<AufgabenTreffer[]>("aufgaben_suchen", { fach, begriff, art: art ?? null }),
};
