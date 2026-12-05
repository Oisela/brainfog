import { invoke } from "@tauri-apps/api/core";
/** What the MCP bridge may do on this device, and what it wrote last. */
export function mcpStatus() {
    return invoke("mcp_status");
}
/** The learner's release: without it the bridge only reads. */
export function mcpSchreibenSetzen(an) {
    return invoke("mcp_schreiben_setzen", { an });
}
/** What ran and what stands, for the page "Einblick". Reads only. */
export function einblickStand() {
    return invoke("einblick_stand");
}
/** Daily limit in minutes, `null` without one. */
export function tagesgrenzeLesen() {
    return invoke("tagesgrenze_lesen");
}
/** Sets the daily limit (1 … 1440 minutes) or removes it with `null`. */
export function tagesgrenzeSetzen(minuten) {
    return invoke("tagesgrenze_setzen", { minuten });
}
/** Minutes and new cards per day for the round of cards, the same on every device. */
export function kartenGrenzenLesen() {
    return invoke("karten_grenzen_lesen");
}
export function kartenGrenzenSetzen(g) {
    return invoke("karten_grenzen_setzen", { minuten: g.minuten, neue: g.neue, mcRichtig: g.mc_richtig });
}
/** Lengths of work phase and break; `an: false` or `arbeit_min: 0` switches the breaks off. */
export function pomodoroLesen() {
    return invoke("pomodoro_lesen");
}
export function pomodoroSetzen(l) {
    return invoke("pomodoro_setzen", { an: l.an, arbeitMin: l.arbeit_min, pauseMin: l.pause_min });
}
/** A break ended: that time does not count as learning. */
export function lernpauseMerken(sekunden) {
    return invoke("lernpause_merken", { sekunden });
}
/** Place and kind of calendar. The calendar address itself never comes back from the shell. */
export function aussenEinstellung() {
    return invoke("aussen_einstellung");
}
/** Looks the place up once; "" switches the weather off. */
export function wetterOrtSetzen(name) {
    return invoke("wetter_ort_setzen", { name });
}
/** Sets an https address or the path of an .ics file; "" switches the calendar off. */
export function kalenderSetzen(quelle) {
    return invoke("kalender_setzen", { quelle });
}
export function lernzeitHeute() {
    return invoke("lernzeit_heute");
}
/** Ids of the "Was ist neu" entries the learner has ticked off (in the vault, all devices). */
export function neuAbgehakt() {
    return invoke("neu_abgehakt");
}
/** Ticks off one entry; returns all ticked ids. */
export function neuAbhaken(id) {
    return invoke("neu_abhaken", { id });
}
export function backupStatus() {
    return invoke("backup_status");
}
export function backupJetzt() {
    return invoke("backup_jetzt");
}
export function syncStatus() {
    return invoke("sync_status");
}
export function syncJetzt() {
    return invoke("sync_jetzt");
}
/** The switch "Automatisch synchronisieren", per device (`.lern/sync.json`). */
export function autoSyncAn() {
    return invoke("auto_sync_an");
}
/** Sets the switch and gives back what is stored now. */
export function autoSyncSetzen(an) {
    return invoke("auto_sync_setzen", { an });
}
/** The learner's feedback files with status and answer of the lead, newest first. */
export function feedbackListe() {
    return invoke("feedback_liste");
}
/** The big features from features.json at the vault root; an empty list without the file. */
export function featuresListe() {
    return invoke("features_liste");
}
/** False in a test build (debug build, own data folder, self-test): no update channel there. */
export function updateKanal() {
    return invoke("update_kanal");
}
/** The platform ideas from ideen.md at the vault root. */
export function ideenListe() {
    return invoke("ideen_liste");
}
/** Sets or updates an idea in ideen.md atomically. */
export function ideeSetzen(aenderung) {
    return invoke("idee_setzen", { aenderung });
}
export function zuruecksetzenVorschau(a) {
    return invoke("zuruecksetzen_vorschau", a);
}
/** Resets and returns the ID of the reset; with `vorschlag` it takes over that proposal. */
export function zuruecksetzenAusfuehren(a, vorschlag = null) {
    return invoke("zuruecksetzen_ausfuehren", { ...a, vorschlag });
}
/** Open proposals of the tutor, oldest first. */
export function zuruecksetzenVorschlaege() {
    return invoke("zuruecksetzen_vorschlaege");
}
export function zuruecksetzenVorschlagLassen(vorschlag) {
    return invoke("zuruecksetzen_vorschlag_lassen", { vorschlag });
}
export function zuruecksetzenAufheben(id) {
    return invoke("zuruecksetzen_aufheben", { id });
}
/** „Bisher zurückgesetzt“, newest first. */
export function zuruecksetzenListe() {
    return invoke("zuruecksetzen_liste");
}
