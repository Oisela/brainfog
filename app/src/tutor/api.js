import { Channel, invoke } from "@tauri-apps/api/core";
export function tutorBudget() {
    return invoke("tutor_budget");
}
export function tutorBudgetSetzen(budgetUsd, zeitraum) {
    return invoke("tutor_budget_setzen", { budgetUsd, zeitraum });
}
/** The limit of one connection on top of the total; `null` removes it. */
export function tutorBudgetVerbindungSetzen(id, budgetUsd) {
    return invoke("tutor_budget_verbindung_setzen", { id, budgetUsd });
}
export const tauriTutorApi = {
    stand: () => invoke("tutor_stand"),
    frage: (frage, stueck) => {
        const kanal = new Channel();
        kanal.onmessage = (m) => stueck(m.text);
        return invoke("tutor_frage", { frage, kanal });
    },
    keyDa: () => invoke("tutor_key_da"),
    keySetzen: (key) => invoke("tutor_key_setzen", { key }),
    keyEntfernen: () => invoke("tutor_key_entfernen"),
};
