import { Channel, invoke } from "@tauri-apps/api/core";
import type { BudgetZeitraum } from "../../../typen/BudgetZeitraum";
import type { Redemenge } from "../../../typen/Redemenge";
import type { Budgetstand, PanelAntwort, PanelStand } from "./typen";

/**
 * The tutor commands of the shell (`app/src-tauri/src/tutor.rs`). An interface, so the panel
 * can be tested against a fake. The API key never comes back from the shell: the UI only
 * learns whether one is set.
 */
export interface TutorApi {
  stand(): Promise<PanelStand>;
  /** One turn. `stueck` gets the streamed text piece by piece, always a prefix of the answer. */
  frage(frage: string, stueck: (text: string) => void): Promise<PanelAntwort>;
  keyDa(): Promise<boolean>;
  keySetzen(key: string): Promise<void>;
  keyEntfernen(): Promise<void>;
}

export function tutorBudget(): Promise<Budgetstand> {
  return invoke<Budgetstand>("tutor_budget");
}

export function tutorBudgetSetzen(budgetUsd: number, zeitraum: BudgetZeitraum | null): Promise<Budgetstand> {
  return invoke<Budgetstand>("tutor_budget_setzen", { budgetUsd, zeitraum });
}

/** How much the tutor talks (RM1), for all devices (`ki.json`). */
export function tutorRedemenge(): Promise<Redemenge> {
  return invoke<Redemenge>("tutor_redemenge");
}

export function tutorRedemengeSetzen(redemenge: Redemenge): Promise<void> {
  return invoke<void>("tutor_redemenge_setzen", { redemenge });
}

/** Where the period starts: weekday 1 to 7 (Monday first) or day of the month 1 to 28; `null` is the default. */
export function tutorZeitraumStartSetzen(start: number | null): Promise<Budgetstand> {
  return invoke<Budgetstand>("tutor_zeitraum_start_setzen", { start });
}

/** The limit of one connection on top of the total; `null` removes it. */
export function tutorBudgetVerbindungSetzen(id: string, budgetUsd: number | null): Promise<Budgetstand> {
  return invoke<Budgetstand>("tutor_budget_verbindung_setzen", { id, budgetUsd });
}

export const tauriTutorApi: TutorApi = {
  stand: () => invoke<PanelStand>("tutor_stand"),
  frage: (frage, stueck) => {
    const kanal = new Channel<{ text: string }>();
    kanal.onmessage = (m) => stueck(m.text);
    return invoke<PanelAntwort>("tutor_frage", { frage, kanal });
  },
  keyDa: () => invoke<boolean>("tutor_key_da"),
  keySetzen: (key) => invoke<void>("tutor_key_setzen", { key }),
  keyEntfernen: () => invoke<void>("tutor_key_entfernen"),
};
