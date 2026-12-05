import { Channel, invoke } from "@tauri-apps/api/core";
import { loesche, lies, schreib } from "../einstellungen/speicher";
export const HOEREN_WEG_KEY = "lern.hoerenWeg";
/** Where speech recognition runs on this device: local model or ElevenLabs Scribe. */
export function gemerkterHoerenWeg() {
    return lies(HOEREN_WEG_KEY) === "elevenlabs" ? "elevenlabs" : "lokal";
}
export function merkeHoerenWeg(weg) {
    schreib(HOEREN_WEG_KEY, weg);
}
export const FACHWOERTER_KEY = "lern.fachwoerter";
/** 0.8.14, ST1: subject words as a hint to Scribe cost extra, so only on his own yes; off by default. */
export function gemerkteFachwoerter() {
    return lies(FACHWOERTER_KEY) === "an";
}
export function merkeFachwoerter(an) {
    if (an)
        schreib(FACHWOERTER_KEY, "an");
    else
        loesche(FACHWOERTER_KEY);
}
export const tauriAufnahmeApi = {
    start: (melde) => {
        const kanal = new Channel();
        if (melde)
            kanal.onmessage = melde;
        return invoke("sprache_start", { weg: gemerkterHoerenWeg(), fachwoerter: gemerkteFachwoerter(), kanal });
    },
    stopp: (stand) => {
        const kanal = new Channel();
        kanal.onmessage = (m) => stand(m.fertig, m.gesamt);
        return invoke("sprache_stopp", { kanal });
    },
    abbruch: () => invoke("sprache_abbruch"),
};
export function spracheStand() {
    return invoke("sprache_stand");
}
export function modellWaehlen(variante) {
    return invoke("sprache_modell_waehlen", { variante });
}
/** Resolves when the model is complete, with `false` if it was cancelled. */
export function modellLaden(stand) {
    const kanal = new Channel();
    kanal.onmessage = (m) => stand(m.bytes, m.gesamt);
    return invoke("sprache_modell_laden", { kanal });
}
export function modellAbbruch() {
    return invoke("sprache_modell_abbruch");
}
export function modellLoeschen(variante) {
    return invoke("sprache_modell_loeschen", { variante });
}
export function stimmeProbe(satz, sprache) {
    return invoke("stimme_sprich", { satz, sprache });
}
export function stimmeKosten() {
    return invoke("stimme_kosten");
}
export function stimmeGrenzeSetzen(anbieter, usd) {
    return invoke("stimme_grenze_setzen", { anbieter, usd });
}
export function gedankeSammeln(text, lektion) {
    return invoke("gedanke_sammeln", { text, lektion });
}
/** Chosen audio devices, kept on this device only (device names differ on every machine). `null` is the system default. */
export const MIKROFON_KEY = "lern.mikrofon";
export const AUSGABE_KEY = "lern.ausgabe";
export function gemerktesGeraet(key) {
    return lies(key) || null;
}
export function merkeGeraet(key, name) {
    if (name)
        schreib(key, name);
    else
        loesche(key);
}
/** Hands the remembered choice to the app; dictation, live mode and reading aloud open their devices from it. */
export function geraeteAnwenden() {
    return invoke("geraete_waehlen", {
        eingang: gemerktesGeraet(MIKROFON_KEY),
        ausgang: gemerktesGeraet(AUSGABE_KEY),
    });
}
export const geraeteListe = () => invoke("geraete_liste");
export const geraeteTestton = () => invoke("geraete_testton");
export const pegelStart = () => invoke("geraete_pegel_start");
export const pegelLesen = () => invoke("geraete_pegel");
export const pegelStopp = () => invoke("geraete_pegel_stopp");
/** The peak of the microphone that records now, since the last call (0 to 1); 0 when nothing arrives. */
export const mikrofonPegel = () => invoke("mikrofon_pegel");
