import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
export function vaultOpen(path) {
    return invoke("vault_open", { path });
}
export function vaultInfo() {
    return invoke("vault_info");
}
export function geraetSetzen(name) {
    return invoke("geraet_setzen", { name });
}
export function heuteLaden() {
    return invoke("heute_laden");
}
export function abendVorschau() {
    return invoke("abend_vorschau");
}
export function abendAbschliessen(satz) {
    return invoke("abend_abschliessen", { satz });
}
export function todoAnlegen(text, bis, fach = null) {
    return invoke("todo_anlegen", { text, bis, fach });
}
export function faecherBereit() {
    return invoke("faecher_bereit");
}
/** Weather and calendar as last known, from local files only: this never waits for the network. */
export function aussenStand() {
    return invoke("aussen_stand");
}
/** Fetches what is due in the background; nothing goes out without settings. */
export function aussenAktualisieren() {
    return invoke("aussen_aktualisieren");
}
/** Opens the lesson at the step "Heute" names; "Lernen" then shows the running session. */
export function heuteWeiter(t) {
    return invoke("heute_weiter", { t });
}
export function checkoutSpeichern(text, lektion, schritt) {
    return invoke("checkout_speichern", { text, lektion, schritt });
}
export function faecherUebersicht() {
    return invoke("faecher_uebersicht");
}
export function wirkungen(tage) {
    return invoke("wirkungen", { tage });
}
/** The sheets of a subject with where they stand, computed in the core. */
export function blaetter(fachId) {
    return invoke("blaetter", { fachId });
}
/** Every sheet, each with the title of its subject (0.8.21, A4). */
export function alleBlaetter() {
    return invoke("alle_blaetter");
}
/** A sheet by hand. `nummern` is `5` or `1a, 1b, 2`. */
export function blattNeu(fachId, titel, abgabe, nummern) {
    return invoke("blatt_neu", { fachId, titel, abgabe, nummern });
}
/** A sheet from its PDF: numbers read by the core, `trocken` only shows them (0.8.21, T1b). */
export function blattAusPdf(eingabe) {
    return invoke("blatt_aus_pdf", { eingabe });
}
/** Changes a sheet: what is not named stays, an empty text removes it. */
export function blattSchreiben(eingabe) {
    return invoke("blatt_schreiben", { eingabe });
}
export function blattStandSetzen(blattId, nr, stand) {
    return invoke("blatt_stand_setzen", { blattId, nr, stand });
}
export function blattAnsatzSetzen(blattId, nr, text) {
    return invoke("blatt_ansatz_setzen", { blattId, nr, text });
}
/** Deadlines in the next three days. */
export function abgabenNah() {
    return invoke("abgaben_nah");
}
/** The sheet "Heute" shows (nearest deadline with something open) and its subject's title. */
export function blattNaechstes() {
    return invoke("blatt_naechstes");
}
/** The parts to work out again, the earliest first. */
export function nochmalRechnen() {
    return invoke("nochmal_rechnen");
}
/** The reading plan of a subject; `null` without one. */
export function leseplan(fachId) {
    return invoke("leseplan", { fachId });
}
/** The section that is next, across the subjects. */
export function weiterlesen() {
    return invoke("weiterlesen");
}
/** Ticks a section off; `false` takes the tick back. */
export function abschnittAbhaken(fachId, nr, gelesen) {
    return invoke("abschnitt_abhaken", { fachId, nr, gelesen });
}
/** Opens the link of a section. The core decides what may leave the app. */
export function abschnittOeffnen(fachId, nr) {
    return invoke("abschnitt_oeffnen", { fachId, nr });
}
/** What is next in a subject and the mixed start of its tasks. */
export function fachJetzt(fachId) {
    return invoke("fach_jetzt", { fachId });
}
/** `null` removes the priority set by hand; the date decides again. */
export function prioSetzen(fachId, prio) {
    return invoke("prio_setzen", { fachId, prio });
}
/** Saves a feedback in the vault and resolves with the path of the new file. */
export function feedbackSenden(text, sperrtLernen, kontext, anhang) {
    return invoke("feedback_senden", { text, sperrtLernen, kontext, anhang: anhang ?? null });
}
/** A dragged file as data URL; rejects with a German reason if it is no allowed picture. */
export function feedbackBildLesen(pfad) {
    return invoke("feedback_bild_lesen", { pfad });
}
/** The core's check of a picture (Base64); rejects with a German reason. */
export function feedbackBildPruefen(bild) {
    return invoke("feedback_bild_pruefen", { bild });
}
/**
 * Files dragged over the window. Tauri's native handler stays on (no `dragDropEnabled: false`):
 * it gives paths for the whole window, also over applet frames, and a drop anywhere else stays
 * harmless. Without it WebView2 would navigate the app to a dropped file. Returns the undo.
 */
export function hoereBildAbwurf(aufAbwurf) {
    let beendet = false;
    let stopp = null;
    void (async () => {
        try {
            const ende = await getCurrentWebview().onDragDropEvent(({ payload }) => {
                if (payload.type === "enter")
                    aufAbwurf({ art: "kommt" });
                else if (payload.type === "leave")
                    aufAbwurf({ art: "weg" });
                else if (payload.type === "drop") {
                    // Tauri gives physical pixels; the page counts in CSS pixels.
                    const { x, y } = payload.position.toLogical(window.devicePixelRatio);
                    aufAbwurf({ art: "da", pfade: payload.paths, x, y });
                }
            });
            if (beendet)
                ende();
            else
                stopp = ende;
        }
        catch {
            // Outside Tauri (plain browser, tests) paste and the file picker still work.
        }
    })();
    return () => {
        beendet = true;
        stopp?.();
    };
}
export function altpruefungen(fachId) {
    return invoke("altpruefungen", { fachId });
}
export function pruefbereich(fachId) {
    return invoke("pruefbereich", { fachId });
}
export function kiProbeStand(fachId, dauerMin) {
    return invoke("ki_probe_stand", { fachId, dauerMin: dauerMin ?? null });
}
export function kiProbeErzeugen(fachId, dauerMin) {
    return invoke("ki_probe_erzeugen", { fachId, dauerMin: dauerMin ?? null });
}
export function kiProbeBestaetigen(pruefungId) {
    return invoke("ki_probe_bestaetigen", { pruefungId });
}
export function miniStarten(fachId, thema) {
    return invoke("mini_starten", { fachId, thema });
}
export function miniAntworten(sitzung, karte, gewaehlt, weissNicht) {
    const antwort = { stichworte: "", weiss_nicht: weissNicht, gewaehlt };
    return invoke("mini_antworten", { sitzung, karte, antwort });
}
export function miniBeenden(sitzung) {
    return invoke("mini_beenden", { sitzung });
}
/** "Anschauen" of a subject: its tafeln and applets per topic, "Ohne Thema" last (`lern_core::anschauen`). */
export function anschauen(fachId) {
    return invoke("anschauen", { fachId });
}
/** Opens a tafel or an applet in the tutor window, the way `zeige_tafel` and `zeige_applet` do. */
export function anschauenZeigen(art, ziel) {
    return invoke("anschauen_zeigen", { art, ziel });
}
/** The applets of a subject, sorted by chapter and topic, to open each without a lesson. */
export function appletsListe(fachId) {
    return invoke("applets_liste", { fachId });
}
export function unberuehrtSetzen(pruefungId, wert) {
    return invoke("unberuehrt_setzen", { pruefungId, wert });
}
export function probeStarten(pruefungId, limitMin) {
    return invoke("probe_starten", { pruefungId, limitMin: limitMin ?? null });
}
export function probePausieren(probe) {
    return invoke("probe_pausieren", { probe });
}
export function probeWeiter(probe) {
    return invoke("probe_weiter", { probe });
}
export function probeAbgeben(probe) {
    return invoke("probe_abgeben", { probe });
}
export function probeErwarten(probe, punkte, nr) {
    return invoke("probe_erwarten", { probe, punkte, nr: nr ?? null });
}
export function probeKorrigieren(probe, nr, punkte, fehler, notiz, 
/** The proposal of the tutor these points rest on; the log then says so. */
vorschlag) {
    return invoke("probe_korrigieren", {
        probe,
        nr,
        punkte,
        fehler: fehler ?? null,
        notiz: notiz ?? null,
        vorschlag: vorschlag ?? null,
    });
}
export function korrekturKeyDa() {
    return invoke("korrektur_key_da");
}
export function korrekturStand(probe, nr, text, foto) {
    return invoke("korrektur_stand", { probe, nr, text, foto });
}
/** One paid call. It writes a proposal, never a correction. */
export function korrekturVorschlagHolen(probe, nr, text, foto) {
    return invoke("korrektur_vorschlag_holen", { probe, nr, text, foto });
}
export function korrekturVorschlaege(probe) {
    return invoke("korrektur_vorschlaege", { probe });
}
export function probeUhr(probe) {
    return invoke("probe_uhr", { probe });
}
export function probeAuswertung(probe) {
    return invoke("probe_auswertung", { probe });
}
export function probeListe() {
    return invoke("probe_liste");
}
/**
 * The parts of the exam of a started mock exam, also of an untouched one whose parts the
 * list hides. Solutions only come after the hand-in.
 */
export function probeAufgaben(probe) {
    return invoke("probe_aufgaben", { probe });
}
/** Sets the exam date of a subject (ISO date), or removes it with "". */
export function pruefungsdatumSetzen(fachId, datum) {
    return invoke("pruefungsdatum_setzen", { fachId, datum });
}
/** Renames a subject, a topic or a lesson. */
export function titelSetzen(art, id, titel) {
    return invoke("titel_setzen", { art, id, titel });
}
/** Questions of a placement test for a topic, from `lern_core::einstufung` like the MCP. */
export function einstufungFragen(thema) {
    return invoke("einstufung_fragen", { thema });
}
/** Checks one typed number or formula right away; reads only. */
export function einstufungEingabePruefen(thema, frage, eingabe) {
    return invoke("einstufung_eingabe_pruefen", { thema, frage, eingabe });
}
/** Evaluates the answers and appends one `einstufung` line per node to `fortschritt/`. */
export function einstufungAuswerten(thema, antworten) {
    return invoke("einstufung_auswerten", { thema, antworten });
}
/** The note of a topic; empty text if it has none yet. */
export function notizLaden(themaId) {
    return invoke("notiz_laden", { themaId });
}
/**
 * Replaces the text of the topic's note unless it changed since `stand` (a sync, Obsidian);
 * then nothing is written. The first non-empty text creates the note.
 */
export function notizSchreiben(themaId, text, stand) {
    return invoke("notiz_schreiben", { themaId, text, stand });
}
/** All notes of the vault for the view "Notizen". */
export function notizenListe() {
    return invoke("notizen_liste");
}
export function notizSeiteLesen(id) {
    return invoke("notiz_seite_lesen", { id });
}
/** Creates a note; one about a single topic becomes its note, or a further page if it has one. */
export function notizSeiteAnlegen(titel, fach, themen, knoten, 
/** The folder below `notizen/`; without one the note lies in `notizen/` itself. */
ablage = null) {
    return invoke("notiz_seite_anlegen", { titel, ablage, fach, themen, knoten });
}
/** Moves a note to a folder below `notizen/` (`""` is `notizen/` itself); the file name stays. */
export function notizVerschieben(id, ablage) {
    return invoke("notiz_verschieben", { id, ablage });
}
/** Takes a move back, with the subject it gave the note. */
export function notizVerschiebenZurueck(id, von, fach) {
    return invoke("notiz_verschieben_zurueck", { id, von, fach });
}
/** A new folder with its `ordner.md`; `pfad` is relative to `notizen/`. */
export function ordnerAnlegen(pfad, fach = null) {
    return invoke("ordner_anlegen", { pfad, fach });
}
export function ordnerUmbenennen(pfad, name) {
    return invoke("ordner_umbenennen", { pfad, name });
}
/** The subject new notes in this folder take. */
export function ordnerFachSetzen(pfad, fach) {
    return invoke("ordner_fach_setzen", { pfad, fach });
}
/** The folder of a subject: either the existing one or a new one made from its title. */
export function ordnerFuerFach(fach) {
    return invoke("ordner_fuer_fach", { fach });
}
/** Turns an existing folder into a field (Bereich, subject without an exam) in one step. */
export function ordnerAlsBereich(pfad) {
    return invoke("ordner_als_bereich", { pfad });
}
/** Undoes turning a folder into a field. */
export function ordnerBereichZurueck(pfad, fach) {
    return invoke("ordner_bereich_zurueck", { pfad, fach });
}
/** Saves the text unless the file changed since `stand`; then nothing is written. */
export function notizSeiteSpeichern(id, text, stand) {
    return invoke("notiz_seite_speichern", { id, text, stand });
}
export function notizTitelSetzen(id, titel) {
    return invoke("notiz_titel_setzen", { id, titel });
}
/** Replaces subject, topics and nodes of a note. */
export function notizZuordnen(id, fach, themen, knoten) {
    return invoke("notiz_zuordnen", { id, fach, themen, knoten });
}
/** Moves a note to the bin (`papierkorb/notizen/`). */
export function notizLoeschen(id) {
    return invoke("notiz_loeschen", { id });
}
export function notizWiederherstellen(id) {
    return invoke("notiz_wiederherstellen", { id });
}
/** Notes, lessons, nodes and topics a `[[id|Titel]]` link can lead to. */
export function verweisZiele() {
    return invoke("verweis_ziele");
}
/** Notes in the vault that link to this note. */
export function notizRueckverweise(id) {
    return invoke("notiz_rueckverweise", { id });
}
/** Today's learning time and the daily limit (`grenze_min: null` without a limit). */
export function lernzeitHeute() {
    return invoke("lernzeit_heute");
}
/** Swaps the places of two topics of one chapter. */
export function themenTauschen(a, b) {
    return invoke("themen_tauschen", { a, b });
}
/** Renames a chapter of a subject; "" removes the name ("Kapitel n" again). */
export function kapitelTitelSetzen(fachId, kapitel, titel) {
    return invoke("kapitel_titel_setzen", { fachId, kapitel, titel });
}
/** What a link of an exam names on this device; `null` when it is no local PDF. */
export function pdfStand(link) {
    return invoke("pdf_stand", { link });
}
export function pdfLesen(datei) {
    return invoke("pdf_lesen", { datei });
}
export function bytesZuBase64(daten) {
    let bin = "";
    for (let i = 0; i < daten.length; i += 0x8000) {
        bin += String.fromCharCode(...daten.subarray(i, i + 0x8000));
    }
    return btoa(bin);
}
/**
 * Headers for a raw body: a header takes no umlauts, so each value goes as base64 of its UTF-8
 * (`pruefungsbereich::kopf` in the shell).
 */
export function koepfe(werte) {
    return Object.fromEntries(Object.entries(werte).map(([k, v]) => [k, bytesZuBase64(new TextEncoder().encode(v))]));
}
/**
 * The PDF goes raw, not as base64 text a third larger (audit 0.6, finding 30). `stand` is the
 * {@link pdfVersion} of the version the bytes were made from; the core refuses ("inzwischen
 * geändert") when the file is another one by now.
 */
export function pdfSchreiben(datei, daten, stand) {
    return invoke("pdf_schreiben", daten, { headers: koepfe({ datei, stand }) });
}
/** The version of PDF bytes, the SHA-256 `pdf_anmerkungen::stand` compares in the core. */
export async function pdfVersion(daten) {
    // pdf.js types its bytes over ArrayBufferLike; they are never shared memory.
    const summe = await crypto.subtle.digest("SHA-256", daten);
    return Array.from(new Uint8Array(summe), (b) => b.toString(16).padStart(2, "0")).join("");
}
/** The notes in a PDF, real PDF notes in the file (`lern_core::pdf_notizen`). */
export function pdfNotizen(datei) {
    return invoke("pdf_notizen", { datei });
}
/** Sets his note at a place (shares of the page). With `@Tutor` in it the second value is the question for the tutor. */
export function pdfNotizSetzen(datei, seite, x, y, text) {
    return invoke("pdf_notiz_setzen", { datei, seite, x, y, text });
}
/** Adds a folder with PDFs on this device (subfolders count); those chosen before stay. */
export function pdfOrdnerHinzufuegen(ordner) {
    return invoke("pdf_ordner_hinzufuegen", { ordner });
}
/** The PDF folders of this device, in the order they were added. */
export function pdfOrdnerListe() {
    return invoke("pdf_ordner_liste");
}
export function pdfOrdnerEntfernen(ordner) {
    return invoke("pdf_ordner_entfernen", { ordner });
}
/** PDFs of the folders whose text is still to be read for the search (`lern_core::pdftext`). */
export function pdfTextOffen() {
    return invoke("pdf_text_offen");
}
/** `label`: what is printed on the page (`/PageLabels`), so „Seite 17“ finds it (LZ1). */
export function pdfTextAblegen(quelle, seiten) {
    const labels = seiten.some((s) => s.label) ? seiten.map((s) => s.label ?? "") : null;
    return invoke("pdf_text_ablegen", { quelle, seiten: seiten.map(({ seite, text }) => ({ seite, text })), labels });
}
/** Sets the first examiner of a subject; "" removes it. */
export function prueferSetzen(fachId, name) {
    return invoke("pruefer_setzen", { fachId, name });
}
/** Sets what may be used in the exam; neither mode nor text removes it. */
export function hilfsmittelSetzen(fachId, modus, text) {
    return invoke("hilfsmittel_setzen", { fachId, modus, text });
}
/** Replaces the further exam dates of a subject. */
export function termineSetzen(fachId, termine) {
    return invoke("termine_setzen", { fachId, termine });
}
export function themaAnlegen(fachId, titel, ziel) {
    return invoke("thema_anlegen", { fachId, titel, kapitel: ziel.kapitel, neuesKapitel: ziel.neu ?? null });
}
/** Moves a topic before `vor`, or to the end of the chapter without it. */
export function themaVerschieben(themaId, ziel, vor) {
    return invoke("thema_verschieben", { themaId, kapitel: ziel.kapitel, neuesKapitel: ziel.neu ?? null, vor });
}
/** The whole graph: nodes with depth, mastery, both queries and where to learn them. */
export function gehirnAnsicht() {
    return invoke("gehirn_ansicht");
}
/** The days gone by, for the slider of the cloud. Reads the logs, writes nothing. */
export function gehirnVerlauf() {
    return invoke("gehirn_verlauf");
}
/** What happened lately, newest first. */
export function gehirnChronik() {
    return invoke("gehirn_chronik");
}
/**
 * Opens a lesson at a step; "Lernen" then shows it. `false` while a lesson is running: then
 * nothing happened, and "Lernen" has to show that one or ask before ending it.
 */
export function gehirnSchrittOeffnen(lektion, schritt, t) {
    return invoke("gehirn_schritt_oeffnen", { lektion, schritt, t });
}
/** Opens the PDF of a source with the system's viewer. */
export function gehirnQuelleOeffnen(quelle) {
    return invoke("gehirn_quelle_oeffnen", { quelle });
}
/** Reassigns the topic of a whiteboard entry (`null` moves it to "Ohne Thema"). */
export function gehirnThemaAendern(plan, thema) {
    return invoke("gehirn_thema_aendern", { plan, thema });
}
/** All suggestions and comments, placed in `text` (the editor's), without it in the file's text. */
export function notizVorschlaege(notiz, text) {
    return invoke("notiz_vorschlaege", { notiz, text });
}
/** Takes `ids` (empty: all open ones) in `text`; the changes refer to `text`, all at once. */
export function notizVorschlaegeAnnehmen(notiz, ids, text) {
    return invoke("notiz_vorschlaege_annehmen", { notiz, ids, text });
}
/** Refuses a suggestion or closes a comment. */
export function notizVorschlagAblehnen(notiz, zu) {
    return invoke("notiz_vorschlag_ablehnen", { notiz, zu });
}
/** Opens a taken or refused one again; the editor puts the old text back itself. */
export function notizVorschlagZuruecknehmen(notiz, zu) {
    return invoke("notiz_vorschlag_zuruecknehmen", { notiz, zu });
}
export function notizVorschlagAntworten(notiz, zu, text) {
    return invoke("notiz_vorschlag_antworten", { notiz, zu, text });
}
/** The shell's event with every new state of the automatic sync, see `sicherung::AUTO_EREIGNIS`. */
export const AUTO_SYNC_EREIGNIS = "auto-sync";
/** What the automatic sync stands at now; `null` until a vault is open. */
export function autoSyncStand() {
    return invoke("auto_sync_stand");
}
/** Calls `bei` with every new state. The promise gives the function that stops listening. */
export function beiAutoSync(bei) {
    return listen(AUTO_SYNC_EREIGNIS, (e) => bei(e.payload));
}
export function chatgptStand() {
    return invoke("chatgpt_stand");
}
export function chatgptAnmelden() {
    return invoke("chatgpt_anmelden");
}
export function chatgptAbmelden() {
    return invoke("chatgpt_abmelden");
}
