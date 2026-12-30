import { allesSpeichern } from "../ansichten/notiz-offen";
import { ONBOARDING_NEU_KEY } from "../ansichten/ersterStartLogik";
import { vergissHash } from "./seiten";
import { loesche, schreib } from "./speicher";

/**
 * Exactly what „Lokale App-Einstellungen zurücksetzen“ removes. A list and never `localStorage.clear()`:
 * the same storage holds the learner's work (handwriting `brainfog.brett.schreibblatt.*`, drafts, ratings,
 * his star map, pinned chats, subject words), the last vault and the pause of the sync, and all of that stays.
 */
export const LOKALE_KEYS: readonly string[] = [
  // Look and language
  "lern.darstellung",
  "lern.thema",
  "lern.lesetext",
  "lern.appSprache",
  "lern.formel.stil",
  "lern.formel.detail",
  "lern.loesungsblatt.stil",
  "lern.pdfMarkerFarbe",
  // Widths, folded parts, last tabs and pages
  "lern.leiste.auf",
  "lern.reiter.breite",
  "lern.reiter.zu",
  "lern.verlauf.nachCortex",
  "lern.verlauf.altZuerst",
  "lern.tutorLeiste",
  "lern.tutorLeisteBreite",
  "lern.wbPdfBreite",
  "lern.dateienTutorZu",
  "lern.hansZeigen",
  "lern.hansKachelHoehe.v2",
  "lern.explorerBaumBreite",
  "lern.explorerSplit",
  "lern.buehneGeteilt",
  "lern.buehneRechtsBreite",
  "lern.buehneVerlauf",
  "lern.pdfLeisteRand",
  "lern.pdfLeisteZuletzt",
  "lern.notizen.tabs",
  "lern.notizen.offen",
  "lern.notizen.zu",
  "lern.notizen.sicht",
  "lern.notizen.ordner",
  "lern.notizen.gliederung",
  "lern.notizen.ansicht",
  "lern.notizen.a4Standard",
  "lern.notizen.mdZoom",
  "lern.gehirn.fach",
  "lern.gehirn.reiter",
  "lern.neuOffen",
  "lern.bauSeite",
  "lern.einstellungenSeite",
  "lern.feedback.fenster",
  "lernen.liste.filter",
  // Writing, pen and exercises
  "lern.schreiben.stufe",
  "lern.schreiben.qualitaet",
  "lern.schreiben.sprungtaste",
  "lern.schreiben.hinweis",
  "lern.schreiben.ss",
  "lern.schreiben.woerter-ki",
  "lern.schreiben.jataste",
  "lern.schreiben.neintaste",
  "lern.latex.compiler",
  "lern.latex.auto",
  "brainfog.brett.nurStift",
  "brainfog.brett.stift.werkzeug",
  "uebung.schreibort",
  "uebung.stillerModus",
  "probe-aufgaben-als",
  // Tutor, voice and camera
  "lern.tutorAufwand",
  "lern.tempo",
  "lern.vorlesen",
  "lern.hoerenWeg",
  "lern.vorlesungWeg",
  "lern.fachwoerter",
  "lern.ketteStimmen",
  "lern.mikrofon",
  "lern.ausgabe",
  "lern.gespraechsweg",
  "lern.liveRegeln",
  "lern.liveQuittung",
  "lern.kameraEinstellungen",
  "lern.liveblickEinstellungen",
  // Opt-ins: back to off
  "lern.feedbackTeilen",
  "lern.entwickler.modus",
  "lern.entwicklerInspektor",
  // Onboarding and hints seen once
  "lern.claudeOffen",
  "lern.ortFrage",
  "lern.vorlesung.einverstaendnis",
  "lern.didaktikHinweisGesehen.v1",
  "probe-ablauf-gesehen",
];

/** Settings kept once per window, page, place or board. */
export const LOKALE_PREFIXE: readonly string[] = [
  "lern.fenster.",
  "lern.reiter.zu.",
  "lern.dateienTutorZu.",
  "lern.tutorSeite.",
  "lern.hansSpalteBreite",
  "brett.ueberlappen.",
  "brett.coach.",
];

function gespeicherteKeys(): string[] {
  try {
    return Object.keys(localStorage);
  } catch {
    return [];
  }
}

/** The reload also empties what the stores hold in memory; App opens the first start on the mark. */
function oeffneErstenStart(): void {
  schreib(ONBOARDING_NEU_KEY, "1");
  // A settings page in the address would win over Dateien once the first start is done.
  vergissHash();
  location.reload();
}

export async function onboardingNeuStarten(): Promise<void> {
  await allesSpeichern();
  oeffneErstenStart();
}

/** Removes the local settings, then opens the first start again. Vault and keychain are never touched. */
export async function lokaleEinstellungenZuruecksetzen(): Promise<void> {
  await allesSpeichern();
  LOKALE_KEYS.forEach(loesche);
  gespeicherteKeys()
    .filter((k) => LOKALE_PREFIXE.some((p) => k.startsWith(p)))
    .forEach(loesche);
  oeffneErstenStart();
}
