import { invoke } from "@tauri-apps/api/core";
import { lies } from "../einstellungen/speicher";
import { tutorBudget, tutorBudgetVerbindungSetzen } from "./api";
/** The keychain entry correction, generated exams, sheets and the lesson panel read as well. */
export const STANDARD_KONTO = "anthropic-api-key";
export const OPENAI_KONTO = "openai-api-key";
export const GOOGLE_KONTO = "google-api-key";
export const ELEVENLABS_KONTO = "elevenlabs-api-key";
/** Fired on `window` after the settings changed a connection, so the hint at the top can check again. */
export const VERBINDUNGEN_GEAENDERT = "lern:verbindungen-geaendert";
/** What this device kept before connections (#268 and the default of guided sessions). */
function alt() {
    return {
        abo: lies("lern.tutorMotor") === "abo",
        abo_modell: lies("lern.tutorAboModell"),
        gefuehrt_modell: lies("lern.tutorModell"),
    };
}
export const tauriVerbindungenApi = {
    // The old settings only count the first time, when the shell has no file yet.
    lesen: () => invoke("verbindungen_lesen", { alt: alt() }),
    speichern: (daten) => invoke("verbindungen_speichern", { daten }),
    keySetzen: (id, key) => invoke("verbindung_key_setzen", { id, key }),
    keyEntfernen: (id) => invoke("verbindung_key_entfernen", { id }),
    neuAnlegen: () => invoke("verbindungen_neu_anlegen", { alt: alt() }),
    testen: (id) => invoke("verbindung_testen", { id }),
    budget: tutorBudget,
    grenzeSetzen: tutorBudgetVerbindungSetzen,
};
let eingerichtet = null;
/**
 * Once per start, before a tutor asks for its state: the shell writes the file from the old
 * settings the first time, so a tutor never runs on the wrong way until the settings are opened.
 */
export function einrichten() {
    eingerichtet ??= tauriVerbindungenApi.lesen().catch(() => null);
    return eingerichtet;
}
/** The connection whose key the rest of the app reads, if the file still has one. */
export function standardVerbindung(daten) {
    return daten.verbindungen.find((v) => v.schluessel === STANDARD_KONTO);
}
/**
 * A new connection of a kind, with the shell's key account for its own key. Without a standard API
 * connection left, a new API connection becomes it, so the shared key can always be set.
 */
export function neueVerbindung(art, vorhanden) {
    let n = vorhanden.length + 1;
    while (vorhanden.some((v) => v.id === `v${n}`))
        n++;
    const id = `v${n}`;
    const normal = art.modelle[0]?.id ?? "";
    const schnell = (art.modelle[1] ?? art.modelle[0])?.id ?? "";
    const name = art.art === "anthropic-api"
        ? `API-Schlüssel ${n}`
        : art.art === "openai-api"
            ? `ChatGPT ${n}`
            : art.art === "google-api"
                ? `Gemini ${n}`
                : art.art === "openai-abo"
                    ? `ChatGPT-Abo ${n}`
                    : art.art === "elevenlabs"
                        ? `ElevenLabs ${n}`
                        : `Claude-Abo ${n}`;
    const schluessel = art.art === "anthropic-api"
        ? vorhanden.some((v) => v.schluessel === STANDARD_KONTO)
            ? `${STANDARD_KONTO}-${id}`
            : STANDARD_KONTO
        : art.art === "openai-api"
            ? `${OPENAI_KONTO}-${id}`
            : art.art === "google-api"
                ? `${GOOGLE_KONTO}-${id}`
                : art.art === "elevenlabs"
                    ? `${ELEVENLABS_KONTO}-${id}`
                    : undefined;
    return {
        id,
        name,
        art: art.art,
        modelle: { normal, schnell },
        ...(schluessel ? { schluessel } : {}),
    };
}
/** Which tutors run on the connection; without its own, the guided tutor takes the free one's. */
export function nutzer(daten, id) {
    const frei = daten.tutoren.frei === id;
    const gefuehrt = (daten.tutoren.gefuehrt ?? daten.tutoren.frei) === id;
    if (frei && gefuehrt)
        return "Freier und geführter Tutor";
    if (frei)
        return "Freier Tutor";
    if (gefuehrt)
        return "Geführter Tutor";
    if (daten.tutoren.vorbereiten === id)
        return "Lektion";
    return "Kein Tutor";
}
/** Without the connection: tutors that named it fall back to the first one left. */
export function ohne(daten, id) {
    const verbindungen = daten.verbindungen.filter((v) => v.id !== id);
    const erste = verbindungen[0]?.id;
    const frei = daten.tutoren.frei === id ? erste : daten.tutoren.frei;
    const gefuehrt = daten.tutoren.gefuehrt === id ? undefined : daten.tutoren.gefuehrt;
    const vorbereiten = daten.tutoren.vorbereiten === id ? undefined : daten.tutoren.vorbereiten;
    return { ...daten, verbindungen, tutoren: { ...daten.tutoren, frei, gefuehrt, vorbereiten } };
}
