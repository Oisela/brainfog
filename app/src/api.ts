import { invoke as rawInvoke, type InvokeArgs, type InvokeOptions } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { leseAppSprache, type AppSprache } from "./einstellungen/appSprache";
import type { Stand } from "./lernen/typen";

const IPC_CODES: Record<string, { de: string; en: string }> = {
  NO_VAULT: { de: "Es ist kein Vault geöffnet.", en: "No vault is open." },
  KERN_KEIN_VAULT: { de: "Kein Vault (vault.json fehlt).", en: "Not a vault (missing vault.json)." },
  KERN_KEIN_GERAET: {
    de: "Für diesen Vault ist kein Gerätename gesetzt (führe `lern geraet <name>` aus).",
    en: "No device name set for this vault (run `lern geraet <name>`).",
  },
  KERN_LEERES_FEEDBACK: { de: "Der Feedback-Text ist leer.", en: "Feedback text is empty." },
  ABLAUF_NICHT_GESTARTET: { de: "Keine Lektion läuft.", en: "No lesson is running." },
};

const IPC_EXAKT_EN: Record<string, string> = {
  "Es ist kein Vault geöffnet.": "No vault is open.",
  "Ungültige Lektions-ID.": "Invalid lesson ID.",
  "Keine Live-Quelle aktiv.": "No live source active.",
  "Unbekanntes Live-Blick-Fenster.": "Unknown Live View window.",
  "Befehle nur aus dem Hauptfenster.": "Commands are only allowed from the main window.",
  "Bitte zuerst einen Schlüssel eingeben.": "Please enter an API key first.",
  "Diese Denkstufe gibt es nicht.": "This reasoning level does not exist.",
  "Diese Art von Verbindung nutzt keinen API-Schlüssel.": "This connection type does not use an API key.",
  "Diese Art von Verbindung gibt es in dieser Fassung der App nicht.": "This connection type is not available in this build of the app.",
  "Keine Verbindung zum KI-Dienst.": "No connection to the AI service.",
  "Das Abo gibt es in dieser Fassung der App nicht.": "Subscription mode is not available in this build of the app.",
  "Dieses Backup steht nicht (mehr) in der Liste.": "This backup is no longer in the list.",
  "Es ist kein Vault bekannt.": "No vault is known.",
  "Der Backup-Ordner dieses Vaults ist nicht bekannt.": "The backup folder for this vault is unknown.",
  "Das Modell hat die Erzeugung abgelehnt.": "The model refused to generate a response.",
  "Die Antwort wurde am Token-Limit abgeschnitten. Bitte noch einmal versuchen oder knapperes Feedback geben.":
    "The response was cut off at the token limit. Please try again or give shorter feedback.",
  "Antwort enthält keine `variante_a`. Bitte Minitest erneut starten.":
    "Response is missing `variante_a`. Please restart the mini test.",
  "Antwort enthält keine `variante_b`. Bitte Minitest erneut starten.":
    "Response is missing `variante_b`. Please restart the mini test.",
  "Mindestens eine Variante hat leeres HTML geliefert.": "At least one variant returned empty HTML.",
  "Das Modell hat keine gültigen A/B-Varianten geliefert.": "The model did not return valid A/B variants.",
  "G2-Kalibrierung muss ein JSON-Objekt sein.": "G2 calibration must be a JSON object.",
  "Vorlagen-HTML darf nicht leer sein.": "Template HTML must not be empty.",
  "Keine Verbindung für den Benchmark gewählt.": "No connection selected for the benchmark.",
  "Das Modell wird schon geladen.": "The model is already downloading.",
  "Gerade wird ein Modell geladen. Lösche danach.": "A model is currently downloading. Delete afterwards.",
  "Diese Fassung hat keine Sprache eingebaut.": "Speech recognition is not included in this build.",
  "Ungültige Zeichen im Drive-Befehl.": "Invalid characters in Drive command.",
  "Git ist nicht installiert oder nicht im PATH. Backup und Sync brauchen es (git-scm.com, danach die App neu starten).":
    "Git is not installed or not in PATH. Backup and sync require it (git-scm.com, then restart the app).",
  "Der Vault ist noch kein Git-Repository. Backup und Sync brauchen eins.":
    "This vault is not a Git repository yet. Backup and sync require one.",
  "Für den Sync ist kein Ziel (Remote `origin`) eingerichtet.":
    "No sync destination (remote `origin`) is configured.",
  "Im Vault ist noch nichts committet, es gibt nichts zu sichern.":
    "Nothing has been committed in the vault yet; there is nothing to back up.",
  "Ein Abgleich ist noch offen: erst die Konflikte lösen.":
    "A merge is still open: please resolve the conflicts first.",
  "Gerade gleicht schon ein anderer Vorgang ab oder Git ist beschäftigt. In einem Moment klappt es.":
    "Another sync is already running or Git is busy. Please try again in a moment.",
  "Der Server ist gerade nicht erreichbar. Deine Änderungen bleiben hier und werden später abgeglichen.":
    "The server is currently unreachable. Your changes stay safe here and will sync later.",
};

const IPC_PRAEFIX_EN: readonly [string, string][] = [
  ["Unbekannte Stufe ", "Unknown level "],
  ["Ungültige A/B-Datei im Vault: ", "Invalid A/B file in vault: "],
  ["Ungültige G2-Kalibrierungsdatei im Vault: ", "Invalid G2 calibration file in vault: "],
  ["Ungültige Vorlage-ID: ", "Invalid template ID: "],
  ["Benchmark-Datei im Vault ungültig: ", "Invalid benchmark file in vault: "],
  ["Benchmark konnte nicht gespeichert werden: ", "Could not save benchmark: "],
  ["Unbekannter Sprach-Anbieter: ", "Unknown voice provider: "],
  ["Datenordner nicht gefunden: ", "Data folder not found: "],
  ["Kamera-Fenster öffnen: ", "Open camera window: "],
  ["Kamera-Berechtigung: ", "Camera permission: "],
  ["Ungültige Update-Adresse: ", "Invalid update URL: "],
  ["In diesen Dateien stehen noch Konfliktmarken: ", "Conflict markers remain in these files: "],
  ["E/A-Fehler bei ", "I/O error at "],
  ["Kein Vault (vault.json fehlt): ", "Not a vault (missing vault.json): "],
  ["Ungültiges Frontmatter in ", "Invalid frontmatter in "],
  ["JSON-Fehler: ", "JSON error: "],
];

/** Translates known Tauri IPC error codes and German core messages into the active UI language without dropping technical details. */
export function uebersetzeIpcFehler(fehler: unknown, sprache: AppSprache = leseAppSprache()): string {
  const roh = typeof fehler === "string" ? fehler : fehler instanceof Error ? fehler.message : String(fehler);
  const getrimmt = roh.trim();
  const codeTreffer = IPC_CODES[getrimmt];
  if (codeTreffer) return codeTreffer[sprache];
  if (sprache !== "en") return roh;
  if (IPC_EXAKT_EN[getrimmt]) return IPC_EXAKT_EN[getrimmt];
  for (const [de, en] of IPC_PRAEFIX_EN) {
    if (roh.startsWith(de)) return `${en}${roh.slice(de.length)}`;
  }
  return roh;
}

function invoke<T>(cmd: string, args?: InvokeArgs, options?: InvokeOptions): Promise<T> {
  const aufruf =
    options !== undefined
      ? rawInvoke<T>(cmd, args, options)
      : args !== undefined
        ? rawInvoke<T>(cmd, args)
        : rawInvoke<T>(cmd);
  return aufruf.catch((err) => {
    throw uebersetzeIpcFehler(err);
  });
}

// Generated from lern-core by ts-rs (see typen/README.md), so Rust and the UI cannot drift
// apart. Type-only imports: nothing from outside app/ ends up in the bundle.
import type { Kaputt } from "../../typen/Kaputt";
import type { Notiz as PdfNotiz } from "../../typen/PdfNotiz";
import type { Uebersicht } from "../../typen/Uebersicht";
import type { Wirkung } from "../../typen/Wirkung";
import type { Bereich as PdfBereich } from "../../typen/PdfBereich";
import type { VorlesungAnsicht } from "../../typen/VorlesungAnsicht";
import type { VorlesungTreffer } from "../../typen/VorlesungTreffer";
import type { VorlesungZeile } from "../../typen/VorlesungZeile";
import type { AbsturzBefund } from "../../typen/AbsturzBefund";
import type { FeedbackArt } from "../../typen/FeedbackArt";
import type { FeedbackMarkierung } from "../../typen/FeedbackMarkierung";
import type { FeedbackSprache } from "../../typen/FeedbackSprache";
import type { Art as AnschauenArt } from "../../typen/AnschauenArt";
import type { Eintrag as AnschauenEintrag } from "../../typen/AnschauenEintrag";
import type { Thema as AnschauenThema } from "../../typen/AnschauenThema";
import type { AppletZeile } from "../../typen/AppletZeile";
import type { AussenStand } from "../../typen/AussenStand";
import type { HeuteLage } from "../../typen/HeuteLage";
import type { AbendCheckout } from "../../typen/AbendCheckout";
import type { VorlesungHeute } from "../../typen/VorlesungHeute";
import type { Frist } from "../../typen/Frist";
import type { TagesPunkt } from "../../typen/TagesPunkt";
import type { Dazugekommen } from "../../typen/Dazugekommen";
export type { AbendCheckout, Dazugekommen };
import type { LernzeitHeute } from "../../typen/LernzeitHeute";
import type { CortexLernregel } from "../../typen/CortexLernregel";
import type { ChronikEintrag } from "../../typen/ChronikEintrag";
import type { GehirnAnsicht } from "../../typen/GehirnAnsicht";
import type { GehirnVerlauf } from "../../typen/GehirnVerlauf";
import type { NotizGespeichert } from "../../typen/NotizGespeichert";
import type { NotizListe } from "../../typen/NotizListe";
import type { NotizOrdner } from "../../typen/NotizOrdner";
import type { NotizSeite } from "../../typen/NotizSeite";
import type { NotizVerschoben } from "../../typen/NotizVerschoben";
import type { VerweisZiel } from "../../typen/VerweisZiel";
import type { Einschaetzung } from "../../typen/Einschaetzung";
import type { FachAngaben } from "../../typen/FachAngaben";
import type { Hilfsmittel } from "../../typen/Hilfsmittel";
import type { ProfStand } from "../../typen/ProfStand";
import type { Termin } from "../../typen/Termin";
export type { Einschaetzung, FachAngaben, Hilfsmittel, ProfStand, Termin };
import type { EingabeGeprueft } from "../../typen/EingabeGeprueft";
import type { Einstufung } from "../../typen/Einstufung";
import type { EinstufungsAntwort } from "../../typen/EinstufungsAntwort";
import type { EinstufungsErgebnis } from "../../typen/EinstufungsErgebnis";
import type { EinstufungsFrage } from "../../typen/EinstufungsFrage";
import type { EinstufungsUrteil } from "../../typen/EinstufungsUrteil";
export type { EingabeGeprueft, Einstufung, EinstufungsAntwort, EinstufungsErgebnis, EinstufungsFrage, EinstufungsUrteil };
import type { Ausblick } from "../../typen/Ausblick";
import type { AusblickThema } from "../../typen/AusblickThema";
import type { Einordnung } from "../../typen/Einordnung";
import type { MiniErgebnis } from "../../typen/MiniErgebnis";
import type { MiniFrage } from "../../typen/MiniFrage";
import type { MiniRueckmeldung } from "../../typen/MiniRueckmeldung";
import type { MiniStand } from "../../typen/MiniStand";
import type { MiniTest } from "../../typen/MiniTest";
import type { MiniThema } from "../../typen/MiniThema";
import type { PlanThema } from "../../typen/PlanThema";
import type { KorrekturVorschlag } from "../../typen/KorrekturVorschlag";
import type { ProbePlan } from "../../typen/ProbePlan";
export type {
  Ausblick,
  AusblickThema,
  Einordnung,
  MiniErgebnis,
  MiniFrage,
  MiniRueckmeldung,
  MiniStand,
  MiniTest,
  MiniThema,
  PlanThema,
  KorrekturVorschlag,
  ProbePlan,
};
import type { AbgabeNah } from "../../typen/AbgabeNah";
import type { Blatt } from "../../typen/Blatt";
import type { BlattEingabe } from "../../typen/BlattEingabe";
import type { BlattAusPdf } from "../../typen/BlattAusPdf";
import type { BlattAusPdfErgebnis } from "../../typen/BlattAusPdfErgebnis";
import type { BlattFrist } from "../../typen/BlattFrist";
import type { BlattNotiz } from "../../typen/BlattNotiz";
import type { BlattTeil } from "../../typen/BlattTeil";
import type { FachJetzt } from "../../typen/FachJetzt";
import type { JetztSchritt } from "../../typen/JetztSchritt";
import type { LeseAbschnitt } from "../../typen/LeseAbschnitt";
import type { LeseArt } from "../../typen/LeseArt";
import type { Leseplan } from "../../typen/Leseplan";
import type { LeseThema } from "../../typen/LeseThema";
import type { Prio } from "../../typen/Prio";
import type { TeilStand } from "../../typen/TeilStand";
import type { Weiterlesen } from "../../typen/Weiterlesen";
export type { AbgabeNah, Blatt, BlattAusPdf, BlattAusPdfErgebnis, BlattEingabe, BlattFrist, BlattNotiz, BlattTeil, FachJetzt, JetztSchritt, Prio, TeilStand };
export type { LeseAbschnitt, LeseArt, Leseplan, LeseThema, Weiterlesen };
import type { NotizZeile } from "../../typen/NotizZeile";
export type { NotizZeile };
export type { DoppelteId } from "../../typen/DoppelteId";
export type { NotizGespeichert, NotizListe, NotizOrdner, NotizSeite, NotizVerschoben, VerweisZiel };
export type { AussenStand, HeuteLage, LernzeitHeute };
export type { Budgetstand } from "../../typen/Budgetstand";
export type { NaechstesZiel } from "../../typen/NaechstesZiel";
export type { Planlage } from "../../typen/Planlage";
export type { KalenderTermin } from "../../typen/KalenderTermin";
export type { Wetter } from "../../typen/Wetter";
export type { WetterArt } from "../../typen/WetterArt";
export type { AppletThema } from "../../typen/AppletThema";
export type { AppletZeile };
export type { AnschauenArt, AnschauenEintrag, AnschauenThema };
export type { FachZeile } from "../../typen/FachZeile";
export type { Stufe } from "../../typen/Stufe";
export type { ThemaZeile } from "../../typen/ThemaZeile";
export type { Verteilung } from "../../typen/Verteilung";
export type { Kaputt, Uebersicht, Wirkung };
import type { Bereit } from "../../typen/Bereit";
import type { Todo } from "../../typen/Todo";
import type { Whiteboard } from "../../typen/Whiteboard";
export type { Bereit, Todo, Whiteboard };

/** Syncs the active UI language (`"de"` / `"en"`) to the Tauri backend. */
export function appSpracheSetzen(sprache: AppSprache): Promise<string> {
  return invoke<string>("app_sprache_setzen", { sprache });
}

// Mirrors `VaultSummary` in src-tauri/src/lib.rs. Replace with the ts-rs types once F-TS lands.
export interface VaultSummary {
  root: string;
  id: string;
  schema: number;
  device: string | null;
  devices: string[];
  stats: Record<string, number>;
  /** A generated test vault (`vault.json` `test: true`), see layout/TestvaultRahmen. */
  test?: boolean;
}

export function vaultOpen(path: string): Promise<VaultSummary> {
  return invoke<VaultSummary>("vault_open", { path });
}

export function vaultInfo(): Promise<VaultSummary | null> {
  return invoke<VaultSummary | null>("vault_info");
}

export function geraetSetzen(name: string): Promise<VaultSummary> {
  return invoke<VaultSummary>("geraet_setzen", { name });
}

// Hand-mirrored from `lern_core::heute` (not exported via ts-rs yet).
export interface Fortsetzung {
  text: string;
  zeitpunkt: string;
  lektion: string | null;
  schritt: string | null;
}

export interface LetzteSitzung {
  lektion: string;
  titel: string | null;
  schritte_erreicht: number;
  zeitpunkt: string;
  letzter_schritt: string | null;
  fertig: boolean;
  kernaussage: string | null;
}

/** Where "Weiter" opens the lesson; computed in the core. */
export interface Einstieg {
  lektion: string;
  titel: string;
  schritt: string | null;
  nummer: number;
  schritte: number;
  /** After a break of two days or more: starts at a step already mastered. */
  sicher: boolean;
}

export interface Checkout {
  vorschlag: string;
  lektion: string | null;
  schritt: string | null;
}

export interface Heute {
  fortsetzung: Fortsetzung | null;
  letzte_sitzung: LetzteSitzung | null;
  tage_seit_letzter_lernsitzung: number | null;
  sicherer_einstieg: boolean;
  weiter: Einstieg | null;
  checkout: Checkout;
  lerntag: string;
  whiteboard: Whiteboard | null;
  todos: Todo[];
  ruhe: boolean;
  startfrage: string | null;
  /** No check-in or check-out yet on this learning day (0.8.20, D1). */
  checkin_faellig: boolean;
  /** Points chosen in today's check-in (0.8.20, D1). */
  dein_tag: TagesPunkt[];
  /** Deadlines from sheets, to-dos with a day and exam dates (0.8.20, D1). */
  fristen: Frist[];
}

export function heuteLaden(): Promise<Heute> {
  return invoke<Heute>("heute_laden");
}

/** KW12: what was on in today's lecture, ordered by the core. */
export function vorlesungHeute(): Promise<VorlesungHeute> {
  return invoke<VorlesungHeute>("vorlesung_heute");
}

/** How many forgotten topics the core has for tonight, 0 for none (KW14, FX1 B5). */
export function vergessenAnzahl(): Promise<number> {
  return invoke<number>("vergessen_anzahl");
}

export function abendVorschau(): Promise<AbendCheckout> {
  return invoke<AbendCheckout>("abend_vorschau");
}

export function abendAbschliessen(satz: string | null): Promise<AbendCheckout> {
  return invoke<AbendCheckout>("abend_abschliessen", { satz });
}

export function todoAnlegen(text: string, bis: string | null, fach: string | null = null): Promise<Todo> {
  return invoke<Todo>("todo_anlegen", { text, bis, fach });
}

export function faecherBereit(): Promise<Record<string, Bereit>> {
  return invoke<Record<string, Bereit>>("faecher_bereit");
}

/** Weather and calendar as last known, from local files only: this never waits for the network. */
export function aussenStand(): Promise<AussenStand> {
  return invoke<AussenStand>("aussen_stand");
}

/** Fetches what is due in the background; nothing goes out without settings. */
export function aussenAktualisieren(): Promise<AussenStand> {
  return invoke<AussenStand>("aussen_aktualisieren");
}

/** Opens the lesson at the step "Heute" names; "Lernen" then shows the running session. */
export function heuteWeiter(t: number): Promise<Stand> {
  return invoke<Stand>("heute_weiter", { t });
}

export function checkoutSpeichern(
  text: string,
  lektion: string | null,
  schritt: string | null,
): Promise<void> {
  return invoke<void>("checkout_speichern", { text, lektion, schritt });
}

export function faecherUebersicht(): Promise<Uebersicht> {
  return invoke<Uebersicht>("faecher_uebersicht");
}

export function wirkungen(tage: number): Promise<Wirkung[]> {
  return invoke<Wirkung[]>("wirkungen", { tage });
}

/** The sheets of a subject with where they stand, computed in the core. */
export function blaetter(fachId: string): Promise<Blatt[]> {
  return invoke<Blatt[]>("blaetter", { fachId });
}

/** Every sheet, each with the title of its subject (0.8.21, A4). */
export function alleBlaetter(): Promise<[string, Blatt][]> {
  return invoke<[string, Blatt][]>("alle_blaetter");
}

/** A sheet by hand. `nummern` is `5` or `1a, 1b, 2`. */
export function blattNeu(fachId: string, titel: string, abgabe: string, nummern: string): Promise<string> {
  return invoke<string>("blatt_neu", { fachId, titel, abgabe, nummern });
}

/** A sheet from its PDF: numbers read by the core, `trocken` only shows them (0.8.21, T1b). */
export function blattAusPdf(eingabe: BlattAusPdf): Promise<BlattAusPdfErgebnis> {
  return invoke<BlattAusPdfErgebnis>("blatt_aus_pdf", { eingabe });
}

/** Changes a sheet: what is not named stays, an empty text removes it. */
export function blattSchreiben(eingabe: BlattEingabe): Promise<string> {
  return invoke<string>("blatt_schreiben", { eingabe });
}

export function blattStandSetzen(blattId: string, nr: string, stand: TeilStand): Promise<void> {
  return invoke<void>("blatt_stand_setzen", { blattId, nr, stand });
}

export function blattAnsatzSetzen(blattId: string, nr: string, text: string): Promise<void> {
  return invoke<void>("blatt_ansatz_setzen", { blattId, nr, text });
}

/** Deadlines in the next three days. */
export function abgabenNah(): Promise<AbgabeNah[]> {
  return invoke<AbgabeNah[]>("abgaben_nah");
}

/** The sheet "Heute" shows (nearest deadline with something open) and its subject's title. */
export function blattNaechstes(): Promise<[string, Blatt] | null> {
  return invoke<[string, Blatt] | null>("blatt_naechstes");
}

// Hand-mirrored from `lern_core::blatt::NochmalRechnen` (no ts-rs export there).
/** A part solved with help that is not known again yet. */
export interface NochmalRechnen {
  blatt: string;
  titel: string;
  fach_titel: string;
  nr: string;
  /** Day of the last help, `YYYY-MM-DD`. */
  hilfe_am: string;
  /** From this day on, alone counts as known. */
  ab: string;
  /** `ab` has come: it is due now. */
  dran: boolean;
}

/** The parts to work out again, the earliest first. */
export function nochmalRechnen(): Promise<NochmalRechnen[]> {
  return invoke<NochmalRechnen[]>("nochmal_rechnen");
}

/** The reading plan of a subject; `null` without one. */
export function leseplan(fachId: string): Promise<Leseplan | null> {
  return invoke<Leseplan | null>("leseplan", { fachId });
}

/** The section that is next, across the subjects. */
export function weiterlesen(): Promise<Weiterlesen | null> {
  return invoke<Weiterlesen | null>("weiterlesen");
}

/** Ticks a section off; `false` takes the tick back. */
export function abschnittAbhaken(fachId: string, nr: string, gelesen: boolean): Promise<void> {
  return invoke<void>("abschnitt_abhaken", { fachId, nr, gelesen });
}

/** Opens the link of a section. The core decides what may leave the app. */
export function abschnittOeffnen(fachId: string, nr: string): Promise<void> {
  return invoke<void>("abschnitt_oeffnen", { fachId, nr });
}

/** What is next in a subject and the mixed start of its tasks. */
export function fachJetzt(fachId: string): Promise<FachJetzt> {
  return invoke<FachJetzt>("fach_jetzt", { fachId });
}

/** `null` removes the priority set by hand; the date decides again. */
export function prioSetzen(fachId: string, prio: Prio | null): Promise<void> {
  return invoke<void>("prio_setzen", { fachId, prio });
}

/** Mirrors `AnsichtKontext` in src-tauri/src/lib.rs; the app version is added there. */
export interface FeedbackKontextEingabe {
  ansicht: string;
  lektion: string | null;
  schritt: string | null;
  stufe: string | null;
  letzte_eingabe: string | null;
  /** `1280x800`, CSS pixels. */
  fenster?: string | null;
  /** `dunkel`. */
  darstellung?: string | null;
  /** A comment on a feature of the former Bau › Features page; kept so older feedback still reads. */
  feature?: string | null;
  unterpunkt?: string | null;
  /** Feedback on a novelty (Bau › Neuerungen): its id in neu/neuigkeiten.ts. */
  neuerung?: string | null;
}

/** Mirrors `FeedbackAnhang` in src-tauri/src/lib.rs; pictures as Base64 without `data:` prefix. */
export interface FeedbackAnhang {
  art?: FeedbackArt;
  screenshot?: string;
  screenshot_roh?: string;
  screenshot_hinweis?: string;
  markierungen: FeedbackMarkierung[];
  anhaenge?: string[];
  /** Voice feedback (SF1): transcript and trace, saved as `quelle: sprache`. */
  sprache?: FeedbackSprache;
  /** Opt-in flag: true when marked for public sharing (`extern: true`). */
  extern?: boolean;
  /** Opt-in flag (CR2632): appends strictly redacted technical log lines (no study data). */
  mit_log?: boolean;
  /** Opt-in flag (#3118): an answer or A/B/C preview from the lead is wanted. */
  rueckmeldung_gewuenscht?: boolean;
}

export type { AbsturzBefund };

/** Returns the sanitized crash finding from the previous run, if Brainfog exited unexpectedly (CR2632). */
export function absturzBefund(): Promise<AbsturzBefund | null> {
  return invoke<AbsturzBefund | null>("absturz_befund");
}

/** Acknowledges/dismisses the pending crash finding so the restart banner disappears (CR2632). */
export function absturzQuittieren(): Promise<void> {
  return invoke<void>("absturz_quittieren");
}

/** Removes the run marker before a planned restart (e.g. update installer) or re-arms it on failure. */
export function absturzGeplanterNeustart(aktiv: boolean): Promise<void> {
  return invoke<void>("absturz_geplanter_neustart", { aktiv });
}

/** Saves a feedback in the vault and resolves with the path of the new file. */
export function feedbackSenden(
  text: string,
  sperrtLernen: boolean,
  kontext: FeedbackKontextEingabe,
  anhang?: FeedbackAnhang,
): Promise<string> {
  return invoke<string>("feedback_senden", { text, sperrtLernen, kontext, anhang: anhang ?? null });
}

/** A dragged file as data URL; rejects with a German reason if it is no allowed picture. */
export function feedbackBildLesen(pfad: string): Promise<string> {
  return invoke<string>("feedback_bild_lesen", { pfad });
}

/** The core's check of a picture (Base64); rejects with a German reason. */
export function feedbackBildPruefen(bild: string): Promise<void> {
  return invoke<void>("feedback_bild_pruefen", { bild });
}

/** `x`, `y`: where the files were dropped, in CSS pixels of the window. */
export type BildAbwurf = { art: "kommt" } | { art: "weg" } | { art: "da"; pfade: string[]; x: number; y: number };

/**
 * Files dragged over the window. Tauri's native handler stays on (no `dragDropEnabled: false`):
 * it gives paths for the whole window, also over applet frames, and a drop anywhere else stays
 * harmless. Without it WebView2 would navigate the app to a dropped file. Returns the undo.
 */
export function hoereBildAbwurf(aufAbwurf: (a: BildAbwurf) => void): () => void {
  let beendet = false;
  let stopp: (() => void) | null = null;
  void (async () => {
    try {
      const ende = await getCurrentWebview().onDragDropEvent(({ payload }) => {
        if (payload.type === "enter") aufAbwurf({ art: "kommt" });
        else if (payload.type === "leave") aufAbwurf({ art: "weg" });
        else if (payload.type === "drop") {
          // Tauri gives physical pixels; the page counts in CSS pixels.
          const { x, y } = payload.position.toLogical(window.devicePixelRatio);
          aufAbwurf({ art: "da", pfade: payload.paths, x, y });
        }
      });
      if (beendet) ende();
      else stopp = ende;
    } catch {
      // Outside Tauri (plain browser, tests) paste and the file picker still work.
    }
  })();
  return () => {
    beendet = true;
    stopp?.();
  };
}

// Mirrors `lern_core::altpruefung` and the shell types in src-tauri/src/lib.rs.
export type PruefungArt = "pruefung" | "gedaechtnisprotokoll" | "altfragen" | "uebung" | "ki_probe";

export interface Teilaufgabe {
  nr: string;
  punkte: number;
  typ: string | null;
  familie: string | null;
  hauptknoten: string | null;
  themen: string[];
  /** Chapters of `themen`, derived by the core; missing when there are none. */
  kapitel?: string[];
  titel?: string | null;
  link?: string | null;
  /** Where the task stands on the page of `link`, in shares of the page (PP1); the mock exam shows only that. */
  ausschnitt?: PdfBereich | null;
  /** Linked past exam task lessons (`rolle: altaufgabe`). */
  lektionen?: string[];
  /** Task text and solution of those lessons, derived by the core. */
  altaufgaben?: Altaufgabe[];
}

export interface Altaufgabe {
  lektion: string;
  titel: string;
  /** Markdown of the task (`:::frage`). */
  aufgabe: string;
  loesung: string | null;
  /** Images of the lesson's introduction; missing when there are none. */
  bilder?: AufgabeBild[];
}

export interface AufgabeBild {
  /** Vault-relative path under `anhang/`. */
  pfad: string;
  /** Caption, Markdown; may be empty. */
  text: string;
}

export interface PruefungKurz {
  id: string;
  titel: string;
  /** ISO date. */
  datum: string | null;
  art: PruefungArt;
  dauer_min: number | null;
  max: number;
  unberuehrt: boolean;
  /** `null` for the untouched exam: nothing may be revealed about it. */
  teilaufgaben: Teilaufgabe[] | null;
  /** Where the exam sheet is, e.g. `alt.pdf#page=47` (not in the vault). */
  link?: string | null;
  prof?: string | null;
  /** What this exam allowed, from the line "Erlaubt: …" of its text. */
  hilfsmittel?: string | null;
  /** Examiner and age against the subject, computed by the core; missing outside the list. */
  einschaetzung?: Einschaetzung;
  /** Only for `art: ki_probe`: nobody checked it until this says so. */
  ki?: "ungeprueft" | "geprueft";
  ki_bestaetigt?: "nutzer" | "rechnung";
  /** Computed by the core from file and sessions; missing outside the list. */
  zustand?: "aufgespart" | "zum_ueben" | "geschrieben";
  /** Mondays (ISO) of the plan weeks with a posten on this exam. */
  im_plan?: string[];
}

export interface FamilieZeile {
  familie: string;
  punkte: number;
  /** Share of all points that belong to a family, 0..1. */
  anteil: number;
  teilaufgaben: number;
  antritte: number;
  zuletzt: string | null;
}

export interface Heatmap {
  familien: FamilieZeile[];
  /** Parts without a family by the chapters of their topics; `familie` is the chapter label. */
  kapitel: FamilieZeile[];
  /** Parts with neither a family nor a known topic. */
  ohne_familie_punkte: number;
  ohne_familie_teilaufgaben: number;
}

/** PP3: mirrors `ProfZeile` in lern-core `altpruefung.rs`. */
export interface ProfZeile {
  prof: string;
  /** The subject names them as its examiner now. */
  aktuell: boolean;
  pruefungen: number;
  /** Kept back for the mock exam: counted with points only. */
  zurueckgehalten: number;
  punkte: number;
  heatmap: Heatmap;
  zuletzt: string | null;
}

/** PP3: mirrors `JeProf` in lern-core `altpruefung.rs`. */
export interface JeProf {
  profs: ProfZeile[];
  naechster: string | null;
  ohne_prof: number;
}

export interface Vorschlag {
  pruefung: string;
  antritte: number;
}

export interface Altpruefungen {
  pruefungen: PruefungKurz[];
  heatmap: Heatmap;
  vorschlag: Vorschlag | null;
  kaputt: Kaputt[];
  /** Examiner, aids and further dates of the subject, if it states any. */
  angaben?: FachAngaben | null;
  /** PP3: the exams by examiner; missing in an older shell. */
  je_prof?: JeProf;
}

export function altpruefungen(fachId: string): Promise<Altpruefungen> {
  return invoke<Altpruefungen>("altpruefungen", { fachId });
}

/** Mirrors `Pruefbereich` in src-tauri/src/pruefungsbereich.rs. */
export interface Pruefbereich {
  ausblick: Ausblick | null;
  plan: ProbePlan | null;
  mini: MiniStand;
}

export function pruefbereich(fachId: string): Promise<Pruefbereich> {
  return invoke<Pruefbereich>("pruefbereich", { fachId });
}

/** Mirrors `KiProbeStand` in src-tauri/src/tutor.rs. The key itself never reaches the UI. */
export interface KiProbeStand {
  bereit: boolean;
  key_da: boolean;
  grund: string | null;
  kosten_usd: number | null;
  plan: ProbePlan | null;
}

/** PP2: what the learner chose beside the duration; mirrors `kiprobe::Optionen`. */
export interface KiProbeOptionen {
  schwierigkeit: "leichter" | "wie_echt" | "schwerer";
  /** IDs of topics of the plan; empty means all. */
  themen: string[];
  /** The script of the subject as a second source. */
  skriptum: boolean;
}

export function kiProbeStand(fachId: string, dauerMin?: number, optionen?: KiProbeOptionen): Promise<KiProbeStand> {
  return invoke<KiProbeStand>("ki_probe_stand", { fachId, dauerMin: dauerMin ?? null, optionen: optionen ?? null });
}

export interface ProbeErzeugt {
  pruefung: string;
  titel: string;
  kosten_usd: number;
  warnungen: string[];
}

export function kiProbeErzeugen(fachId: string, dauerMin?: number, optionen?: KiProbeOptionen): Promise<ProbeErzeugt> {
  return invoke<ProbeErzeugt>("ki_probe_erzeugen", { fachId, dauerMin: dauerMin ?? null, optionen: optionen ?? null });
}

export function kiProbeBestaetigen(pruefungId: string): Promise<"nutzer" | "rechnung"> {
  return invoke("ki_probe_bestaetigen", { pruefungId });
}

export function miniStarten(fachId: string, thema: string | null): Promise<MiniTest> {
  return invoke<MiniTest>("mini_starten", { fachId, thema });
}

export function miniAntworten(
  sitzung: string,
  karte: string,
  gewaehlt: number[],
  weissNicht: boolean,
): Promise<MiniRueckmeldung> {
  const antwort = { stichworte: "", weiss_nicht: weissNicht, gewaehlt };
  return invoke<MiniRueckmeldung>("mini_antworten", { sitzung, karte, antwort });
}

export function miniBeenden(sitzung: string): Promise<MiniErgebnis | null> {
  return invoke<MiniErgebnis | null>("mini_beenden", { sitzung });
}

/** "Anschauen" of a subject: its tafeln and applets per topic, "Ohne Thema" last (`lern_core::anschauen`). */
export function anschauen(fachId: string): Promise<AnschauenThema[]> {
  return invoke<AnschauenThema[]>("anschauen", { fachId });
}

/** Opens a tafel or an applet in the tutor window, the way `zeige_tafel` and `zeige_applet` do. */
export function anschauenZeigen(art: AnschauenArt, ziel: string): Promise<void> {
  return invoke<void>("anschauen_zeigen", { art, ziel });
}

/** The applets of a subject, sorted by chapter and topic, to open each without a lesson. */
export function appletsListe(fachId: string): Promise<AppletZeile[]> {
  return invoke<AppletZeile[]>("applets_liste", { fachId });
}

/** FX3: the frame he drew on page `seite` of the exam's PDF becomes the cut-out of part `nr`; resolves to the part's new `link`. */
export function ausschnittSetzen(pruefungId: string, nr: string, seite: number, bereich: PdfBereich): Promise<string> {
  return invoke<string>("ausschnitt_setzen", { pruefungId, nr, seite, bereich });
}

export function unberuehrtSetzen(pruefungId: string, wert: boolean): Promise<void> {
  return invoke<void>("unberuehrt_setzen", { pruefungId, wert });
}

// Mirrors `lern_core::probepruefung`.
export type Fehlertyp =
  | "modell"
  | "gueltigkeit"
  | "konzept"
  | "faktor_vorzeichen"
  | "einheit"
  | "mathe"
  | "lesen"
  | "zeit";

export interface UhrDaten {
  gerechnet_s: number;
  pausiert_s: number;
  limit_s: number;
  ohne_limit?: boolean;
  rest_s: number;
  ueberzogen_s: number;
  laeuft: boolean;
  abgegeben: boolean;
}

export type ProbePhase = "laeuft" | "pausiert" | "abgegeben";

export interface ProbeZeile {
  probe: string;
  pruefung: string;
  titel: string | null;
  fach: string | null;
  start: string;
  phase: ProbePhase;
  vollstaendig: boolean;
}

export interface TeilErgebnis {
  nr: string;
  max: number;
  erreicht: number | null;
  erwartet: number | null;
  familie: string | null;
  fehler: Fehlertyp | null;
  notiz: string | null;
  /** The counting correction took a proposal of the tutor. */
  vom_tutor?: boolean;
  tutor_punkte?: number | null;
}

export interface FamilieErgebnis {
  familie: string;
  max: number;
  erreicht: number;
}

export interface Auswertung {
  probe: string;
  pruefung: string;
  max: number;
  erwartet: number | null;
  erreicht: number;
  differenz: number | null;
  minuten: number;
  pause_min: number;
  ueberzogen_min: number;
  minuten_pro_punkt: number | null;
  soll_minuten_pro_punkt: number | null;
  teilaufgaben: TeilErgebnis[];
  offen: string[];
  vollstaendig: boolean;
  pro_familie: FamilieErgebnis[];
  fehler: Partial<Record<Fehlertyp, number>>;
  ignoriert: { art: string; nr: string | null; grund: string }[];
  /** Grade by the subject's key once every part is corrected. */
  note: Note | null;
}

export interface Note {
  note: number;
  /** Points missing for the next better grade, in half points; `null` at grade 1. */
  bis_besser: number | null;
}

export function probeStarten(pruefungId: string, limitMin?: number): Promise<string> {
  return invoke<string>("probe_starten", { pruefungId, limitMin: limitMin ?? null });
}
export function probePausieren(probe: string): Promise<void> {
  return invoke<void>("probe_pausieren", { probe });
}
export function probeWeiter(probe: string): Promise<void> {
  return invoke<void>("probe_weiter", { probe });
}
export function probeAbgeben(probe: string): Promise<void> {
  return invoke<void>("probe_abgeben", { probe });
}
export function probeErwarten(probe: string, punkte: number, nr?: string): Promise<void> {
  return invoke<void>("probe_erwarten", { probe, punkte, nr: nr ?? null });
}
export function probeKorrigieren(
  probe: string,
  nr: string,
  punkte: number,
  fehler?: Fehlertyp | null,
  notiz?: string | null,
  /** The proposal of the tutor these points rest on; the log then says so. */
  vorschlag?: string | null,
): Promise<void> {
  return invoke<void>("probe_korrigieren", {
    probe,
    nr,
    punkte,
    fehler: fehler ?? null,
    notiz: notiz ?? null,
    vorschlag: vorschlag ?? null,
  });
}

/** Mirrors `KorrekturStand` in src-tauri/src/tutor.rs. The key itself never reaches the UI. */
export interface KorrekturStand {
  bereit: boolean;
  key_da: boolean;
  grund: string | null;
  kosten_usd: number | null;
  hat_aufgabe: boolean;
  hat_loesung: boolean;
  prof: string | null;
  antwort: string | null;
}

export interface KorrekturErgebnis {
  vorschlag: KorrekturVorschlag;
  kosten_usd: number;
  warnungen: string[];
}

export function korrekturKeyDa(): Promise<boolean> {
  return invoke<boolean>("korrektur_key_da");
}
export function korrekturStand(probe: string, nr: string, text: string, foto: boolean): Promise<KorrekturStand> {
  return invoke<KorrekturStand>("korrektur_stand", { probe, nr, text, foto });
}
/** One paid call. It writes a proposal, never a correction. */
export function korrekturVorschlagHolen(probe: string, nr: string, text: string, foto: string | null): Promise<KorrekturErgebnis> {
  return invoke<KorrekturErgebnis>("korrektur_vorschlag_holen", { probe, nr, text, foto });
}
export function korrekturVorschlaege(probe: string): Promise<KorrekturVorschlag[]> {
  return invoke<KorrekturVorschlag[]>("korrektur_vorschlaege", { probe });
}
export function probeUhr(probe: string): Promise<UhrDaten> {
  return invoke<UhrDaten>("probe_uhr", { probe });
}
export function probeAuswertung(probe: string): Promise<Auswertung> {
  return invoke<Auswertung>("probe_auswertung", { probe });
}
export function probeListe(): Promise<ProbeZeile[]> {
  return invoke<ProbeZeile[]>("probe_liste");
}
/**
 * The parts of the exam of a started mock exam, also of an untouched one whose parts the
 * list hides. Solutions only come after the hand-in.
 */
export function probeAufgaben(probe: string): Promise<Teilaufgabe[]> {
  return invoke<Teilaufgabe[]>("probe_aufgaben", { probe });
}

/** Sets the exam date of a subject (ISO date), or removes it with "". */
export function pruefungsdatumSetzen(fachId: string, datum: string): Promise<void> {
  return invoke<void>("pruefungsdatum_setzen", { fachId, datum });
}

/** Renames a subject, a topic or a lesson. */
export function titelSetzen(art: "fach" | "thema" | "lektion", id: string, titel: string): Promise<void> {
  return invoke<void>("titel_setzen", { art, id, titel });
}

/** Mirrors `NotizStand` in src-tauri/src/notiz.rs: the note's text and further hidden notes. */
export interface NotizStand {
  /** Missing while the topic has no note yet; with it the note opens as a whole page. */
  id?: string | null;
  text: string;
  /** Identifies `text`; writing needs it back. */
  stand: string;
  weitere: number;
}

/** Mirrors `NotizGeschrieben` in src-tauri/src/notiz.rs; `geaendert`: nothing was written. */
export type NotizGeschrieben = { art: "ok"; stand: string } | { art: "geaendert"; text: string; stand: string };

/** Questions of a placement test for a topic, from `lern_core::einstufung` like the MCP. */
export function einstufungFragen(thema: string): Promise<Einstufung> {
  return invoke<Einstufung>("einstufung_fragen", { thema });
}

/** Checks one typed number or formula right away; reads only. */
export function einstufungEingabePruefen(thema: string, frage: string, eingabe: string): Promise<EingabeGeprueft> {
  return invoke<EingabeGeprueft>("einstufung_eingabe_pruefen", { thema, frage, eingabe });
}

/** Evaluates the answers and appends one `einstufung` line per node to `fortschritt/`. */
export function einstufungAuswerten(thema: string, antworten: EinstufungsAntwort[]): Promise<EinstufungsErgebnis> {
  return invoke<EinstufungsErgebnis>("einstufung_auswerten", { thema, antworten });
}

/** The note of a topic; empty text if it has none yet. */
export function notizLaden(themaId: string): Promise<NotizStand> {
  return invoke<NotizStand>("notiz_laden", { themaId });
}

/**
 * Replaces the text of the topic's note unless it changed since `stand` (a sync, Obsidian);
 * then nothing is written. The first non-empty text creates the note.
 */
export function notizSchreiben(themaId: string, text: string, stand: string): Promise<NotizGeschrieben> {
  return invoke<NotizGeschrieben>("notiz_schreiben", { themaId, text, stand });
}

/** All notes of the vault for the view "Notizen". */
export function notizenListe(): Promise<NotizListe> {
  return invoke<NotizListe>("notizen_liste");
}

export function notizSeiteLesen(id: string): Promise<NotizSeite> {
  return invoke<NotizSeite>("notiz_seite_lesen", { id });
}

/** Creates a note; one about a single topic becomes its note, or a further page if it has one. */
export function notizSeiteAnlegen(
  titel: string,
  fach: string | null,
  themen: string[],
  knoten: string[],
  /** The folder below `notizen/`; without one the note lies in `notizen/` itself. */
  ablage: string | null = null,
): Promise<NotizSeite> {
  return invoke<NotizSeite>("notiz_seite_anlegen", { titel, ablage, fach, themen, knoten });
}

/** Moves a note to a folder below `notizen/` (`""` is `notizen/` itself); the file name stays. */
export function notizVerschieben(id: string, ablage: string): Promise<NotizVerschoben> {
  return invoke<NotizVerschoben>("notiz_verschieben", { id, ablage });
}

/** Takes a move back, with the subject it gave the note. */
export function notizVerschiebenZurueck(id: string, von: string, fach: string | null): Promise<NotizSeite> {
  return invoke<NotizSeite>("notiz_verschieben_zurueck", { id, von, fach });
}

/** A new folder with its `ordner.md`; `pfad` is relative to `notizen/`. */
export function ordnerAnlegen(pfad: string, fach: string | null = null): Promise<NotizOrdner> {
  return invoke<NotizOrdner>("ordner_anlegen", { pfad, fach });
}

export function ordnerUmbenennen(pfad: string, name: string): Promise<NotizOrdner> {
  return invoke<NotizOrdner>("ordner_umbenennen", { pfad, name });
}

/** The subject new notes in this folder take. */
export function ordnerFachSetzen(pfad: string, fach: string | null): Promise<NotizOrdner> {
  return invoke<NotizOrdner>("ordner_fach_setzen", { pfad, fach });
}

/** The folder of a subject: either the existing one or a new one made from its title. */
export function ordnerFuerFach(fach: string): Promise<NotizOrdner> {
  return invoke<NotizOrdner>("ordner_fuer_fach", { fach });
}

/** Turns an existing folder into a field (Bereich, subject without an exam) in one step. */
export function ordnerAlsBereich(pfad: string): Promise<NotizOrdner> {
  return invoke<NotizOrdner>("ordner_als_bereich", { pfad });
}

/** Undoes turning a folder into a field. */
export function ordnerBereichZurueck(pfad: string, fach: string): Promise<NotizOrdner> {
  return invoke<NotizOrdner>("ordner_bereich_zurueck", { pfad, fach });
}

/** Saves the text unless the file changed since `stand`; then nothing is written. */
export function notizSeiteSpeichern(id: string, text: string, stand: string): Promise<NotizGespeichert> {
  return invoke<NotizGespeichert>("notiz_seite_speichern", { id, text, stand });
}

export function notizTitelSetzen(id: string, titel: string): Promise<void> {
  return invoke<void>("notiz_titel_setzen", { id, titel });
}

/** Replaces subject, topics and nodes of a note. */
export function notizZuordnen(
  id: string,
  fach: string | null,
  themen: string[],
  knoten: string[],
): Promise<NotizSeite> {
  return invoke<NotizSeite>("notiz_zuordnen", { id, fach, themen, knoten });
}

/** Moves a note to the bin (`papierkorb/notizen/`). */
export function notizLoeschen(id: string): Promise<string> {
  return invoke<string>("notiz_loeschen", { id });
}

export function notizWiederherstellen(id: string): Promise<NotizSeite> {
  return invoke<NotizSeite>("notiz_wiederherstellen", { id });
}

/** Notes, lessons, nodes and topics a `[[id|Titel]]` link can lead to. */
export function verweisZiele(): Promise<VerweisZiel[]> {
  return invoke<VerweisZiel[]>("verweis_ziele");
}

/** Notes in the vault that link to this note. */
export function notizRueckverweise(id: string): Promise<NotizZeile[]> {
  return invoke<NotizZeile[]>("notiz_rueckverweise", { id });
}

/** Today's learning time and the daily limit (`grenze_min: null` without a limit). */
export function lernzeitHeute(): Promise<LernzeitHeute> {
  return invoke<LernzeitHeute>("lernzeit_heute");
}

/** Swaps the places of two topics of one chapter. */
export function themenTauschen(a: string, b: string): Promise<void> {
  return invoke<void>("themen_tauschen", { a, b });
}

/** Renames a chapter of a subject; "" removes the name ("Kapitel n" again). */
export function kapitelTitelSetzen(fachId: string, kapitel: number, titel: string): Promise<void> {
  return invoke<void>("kapitel_titel_setzen", { fachId, kapitel, titel });
}

/** Mirrors `PdfStand` in src-tauri/src/pruefungsbereich.rs. */
export interface PdfStand {
  datei: string;
  /** 1-based, from `#page=<n>`. */
  seite: number | null;
  vorhanden: boolean;
  ordner: string | null;
  /** Why it is missing although it lies in the folders (its name is there twice). */
  hinweis?: string | null;
}

/** What a link of an exam names on this device; `null` when it is no local PDF. */
export function pdfStand(link: string): Promise<PdfStand | null> {
  return invoke<PdfStand | null>("pdf_stand", { link });
}

export function pdfLesen(datei: string): Promise<ArrayBuffer> {
  return invoke<ArrayBuffer>("pdf_lesen", { datei });
}

export interface PdfDateiMeta {
  mtimeMs: number;
  groesse: number;
}

/** Lightweight mtime/size check so the PDF document cache can validate without transferring bytes. */
export function pdfMeta(datei: string): Promise<PdfDateiMeta> {
  return invoke<PdfDateiMeta>("pdf_meta", { datei });
}

export function bytesZuBase64(daten: Uint8Array): string {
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
export function koepfe(werte: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(werte).map(([k, v]) => [k, bytesZuBase64(new TextEncoder().encode(v))]));
}

/**
 * The PDF goes raw, not as base64 text a third larger (audit 0.6, finding 30). `stand` is the
 * {@link pdfVersion} of the version the bytes were made from; the core refuses ("inzwischen
 * geändert") when the file is another one by now.
 */
export function pdfSchreiben(datei: string, daten: Uint8Array, stand: string): Promise<void> {
  return invoke<void>("pdf_schreiben", daten, { headers: koepfe({ datei, stand }) });
}

/** The version of PDF bytes, the SHA-256 `pdf_anmerkungen::stand` compares in the core. */
export async function pdfVersion(daten: ArrayBuffer | Uint8Array): Promise<string> {
  // pdf.js types its bytes over ArrayBufferLike; they are never shared memory.
  const summe = await crypto.subtle.digest("SHA-256", daten as BufferSource);
  return Array.from(new Uint8Array(summe), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The notes in a PDF, real PDF notes in the file (`lern_core::pdf_notizen`). */
export function pdfNotizen(datei: string): Promise<PdfNotiz[]> {
  return invoke<PdfNotiz[]>("pdf_notizen", { datei });
}

/** Sets his note at a place (shares of the page). With `@Tutor` in it the second value is the question for the tutor. */
export function pdfNotizSetzen(datei: string, seite: number, x: number, y: number, text: string): Promise<[PdfNotiz, string | null]> {
  return invoke<[PdfNotiz, string | null]>("pdf_notiz_setzen", { datei, seite, x, y, text });
}

/** Updates an existing note in a PDF. With `@Tutor` in it the second value is the question for the tutor. */
export function pdfNotizBearbeiten(datei: string, notiz: string, text: string): Promise<[PdfNotiz, string | null]> {
  return invoke<[PdfNotiz, string | null]>("pdf_notiz_bearbeiten", { datei, notiz, text });
}

/** Deletes an existing note from a PDF. */
export function pdfNotizLoeschen(datei: string, notiz: string): Promise<void> {
  return invoke<void>("pdf_notiz_loeschen", { datei, notiz });
}

/** Adds a folder with PDFs on this device (subfolders count); those chosen before stay. */
export function pdfOrdnerHinzufuegen(ordner: string): Promise<void> {
  return invoke<void>("pdf_ordner_hinzufuegen", { ordner });
}

/** The PDF folders of this device, in the order they were added. */
export function pdfOrdnerListe(): Promise<string[]> {
  return invoke<string[]>("pdf_ordner_liste");
}

export function pdfOrdnerEntfernen(ordner: string): Promise<void> {
  return invoke<void>("pdf_ordner_entfernen", { ordner });
}

/** PDFs of the folders whose text is still to be read for the search (`lern_core::pdftext`). */
export function pdfTextOffen(): Promise<string[]> {
  return invoke<string[]>("pdf_text_offen");
}

/** `label`: what is printed on the page (`/PageLabels`), so „Seite 17“ finds it (LZ1). */
export function pdfTextAblegen(quelle: string, seiten: { seite: number; text: string; label?: string }[]): Promise<void> {
  const labels = seiten.some((s) => s.label) ? seiten.map((s) => s.label ?? "") : null;
  return invoke<void>("pdf_text_ablegen", { quelle, seiten: seiten.map(({ seite, text }) => ({ seite, text })), labels });
}

/** Sets the first examiner of a subject; "" removes it. */
export function prueferSetzen(fachId: string, name: string): Promise<void> {
  return invoke<void>("pruefer_setzen", { fachId, name });
}

/** Sets what may be used in the exam; neither mode nor text removes it. */
export function hilfsmittelSetzen(fachId: string, modus: string | null, text: string | null): Promise<void> {
  return invoke<void>("hilfsmittel_setzen", { fachId, modus, text });
}

/** Replaces the further exam dates of a subject. */
export function termineSetzen(fachId: string, termine: readonly Termin[]): Promise<void> {
  return invoke<void>("termine_setzen", { fachId, termine });
}

/** A chapter by its number, `null` for no chapter, or a new one under `neu`. */
export interface KapitelWahl {
  kapitel: number | null;
  neu?: string | null;
}

export function themaAnlegen(
  fachId: string,
  titel: string,
  ziel: KapitelWahl,
): Promise<{ id: string; kapitel: number | null }> {
  return invoke("thema_anlegen", { fachId, titel, kapitel: ziel.kapitel, neuesKapitel: ziel.neu ?? null });
}

/** Moves a topic before `vor`, or to the end of the chapter without it. */
export function themaVerschieben(themaId: string, ziel: KapitelWahl, vor: string | null): Promise<void> {
  return invoke<void>("thema_verschieben", { themaId, kapitel: ziel.kapitel, neuesKapitel: ziel.neu ?? null, vor });
}

/** The whole graph: nodes with depth, mastery, both queries and where to learn them. */
export function gehirnAnsicht(): Promise<GehirnAnsicht> {
  return invoke<GehirnAnsicht>("gehirn_ansicht");
}

/** The days gone by, for the slider of the cloud. Reads the logs, writes nothing. */
export function gehirnVerlauf(): Promise<GehirnVerlauf> {
  return invoke<GehirnVerlauf>("gehirn_verlauf");
}

/** What happened lately, newest first. */
export function gehirnChronik(): Promise<ChronikEintrag[]> {
  return invoke<ChronikEintrag[]>("gehirn_chronik");
}

/**
 * Opens a lesson at a step; "Lernen" then shows it. `false` while a lesson is running: then
 * nothing happened, and "Lernen" has to show that one or ask before ending it.
 */
export function gehirnSchrittOeffnen(lektion: string, schritt: string, t: number): Promise<boolean> {
  return invoke<boolean>("gehirn_schritt_oeffnen", { lektion, schritt, t });
}

/** Opens the PDF of a source with the system's viewer. */
export function gehirnQuelleOeffnen(quelle: string): Promise<void> {
  return invoke<void>("gehirn_quelle_oeffnen", { quelle });
}

/** Reassigns the topic of a whiteboard entry (`null` moves it to "Ohne Thema"). */
export function gehirnThemaAendern(plan: string, thema: string | null): Promise<void> {
  return invoke<void>("gehirn_thema_aendern", { plan, thema });
}

export interface TutorErfahrung {
  id: string;
  regel: string;
  grund: string;
  seit: string;
  ersetzt?: string;
  erklaerart?: string;
  cortex?: string;
}

export interface TutorBrainUebersicht {
  haupt_brain: {
    begleitung_version: number;
    begleitung_ueberschrieben: boolean;
    didaktik_module: string[];
    skills_version: number;
    modus_prompts: string[];
  };
  nutzer_gedaechtnis: {
    profil_vorhanden: boolean;
    profil_vorschau?: string;
    globale_erfahrungen: TutorErfahrung[];
    cortex_erfahrungen: Record<string, TutorErfahrung[]>;
    cortex_lernregeln: Record<string, CortexLernregel[]>;
    max_regeln_je_bereich: number;
  };
}

/** 2-layer overview of the tutor brain (app core + vault user memory & Cortex rules). */
export function tutorBrainUebersicht(cortex?: string): Promise<TutorBrainUebersicht> {
  return invoke<TutorBrainUebersicht>("tutor_brain_uebersicht", { cortex: cortex ?? null });
}

/** Reverts one personal experience rule by ID (append-only). */
export function tutorBrainErfahrungZurueck(id: string): Promise<TutorErfahrung> {
  return invoke<TutorErfahrung>("tutor_brain_erfahrung_zurueck", { id });
}

// Suggestions and comments on a note over the MCP bridge (docs/format/notiz-vorschlaege.md).
// They never change the note; taking one gives the editor its changes, the usual saving writes them.
import type { VorschlagAnker } from "../../typen/VorschlagAnker";
import type { VorschlagAnnahme } from "../../typen/VorschlagAnnahme";
import type { VorschlagEintrag } from "../../typen/VorschlagEintrag";
import type { VorschlagErsetzung } from "../../typen/VorschlagErsetzung";
import type { VorschlagListe } from "../../typen/VorschlagListe";
export type { VorschlagAnker, VorschlagAnnahme, VorschlagEintrag, VorschlagErsetzung, VorschlagListe };

/** All suggestions and comments, placed in `text` (the editor's), without it in the file's text. */
export function notizVorschlaege(notiz: string, text: string | null): Promise<VorschlagListe> {
  return invoke<VorschlagListe>("notiz_vorschlaege", { notiz, text });
}

/** Records a user comment on a note ID or `.md` path without modifying the file itself. */
export function notizVorschlagKommentieren(
  notiz: string,
  text: string | null,
  anker: VorschlagAnker | null,
  kommentar: string,
): Promise<string> {
  return invoke<string>("notiz_vorschlag_kommentieren", { notiz, text, anker, kommentar });
}

/** Takes `ids` (empty: all open ones) in `text`; the changes refer to `text`, all at once. */
export function notizVorschlaegeAnnehmen(notiz: string, ids: string[], text: string): Promise<VorschlagAnnahme> {
  return invoke<VorschlagAnnahme>("notiz_vorschlaege_annehmen", { notiz, ids, text });
}

/** Refuses a suggestion or closes a comment. */
export function notizVorschlagAblehnen(notiz: string, zu: string): Promise<void> {
  return invoke<void>("notiz_vorschlag_ablehnen", { notiz, zu });
}

/** Opens a taken or refused one again; the editor puts the old text back itself. */
export function notizVorschlagZuruecknehmen(notiz: string, zu: string): Promise<void> {
  return invoke<void>("notiz_vorschlag_zuruecknehmen", { notiz, zu });
}

export function notizVorschlagAntworten(notiz: string, zu: string, text: string): Promise<void> {
  return invoke<void>("notiz_vorschlag_antworten", { notiz, zu, text });
}

// ---- Automatic sync (sign at the foot of the sidebar) ----

import type { AutoStand } from "../../typen/AutoStand";
export type { AutoStand };
export type { AutoAus } from "../../typen/AutoAus";
export type { Hindernis } from "../../typen/SyncHindernis";

/** The shell's event with every new state of the automatic sync, see `sicherung::AUTO_EREIGNIS`. */
export const AUTO_SYNC_EREIGNIS = "auto-sync";

/** What the automatic sync stands at now; `null` until a vault is open. */
export function autoSyncStand(): Promise<AutoStand | null> {
  return invoke<AutoStand | null>("auto_sync_stand");
}

/** Calls `bei` with every new state. The promise gives the function that stops listening. */
export function beiAutoSync(bei: (s: AutoStand) => void): Promise<() => void> {
  return listen<AutoStand>(AUTO_SYNC_EREIGNIS, (e) => bei(e.payload));
}

export interface ChatGptStand {
  angemeldet: boolean | null;
  email: string | null;
}

export function chatgptStand(): Promise<ChatGptStand> {
  return invoke<ChatGptStand>("chatgpt_stand");
}

export function chatgptAnmelden(): Promise<ChatGptStand> {
  return invoke<ChatGptStand>("chatgpt_anmelden");
}

export function chatgptAbmelden(): Promise<void> {
  return invoke<void>("chatgpt_abmelden");
}

// VL6: the page "Vorlesungen" of a subject.

/** The sections the model found, or why the lecture got one every ten minutes (VL9). */
export interface Gegliedert {
  abschnitte: { sekunde: number; titel?: string; themen?: string[] }[];
  kandidaten: { art: "pruefungsinfo" | "todo"; sekunde: number; text: string }[];
  ausweichen: string | null;
  kosten_usd: number;
}

/** The sound file of a place and the seconds to play; none when the sound is gone. */
export interface Stelle {
  pfad: string;
  von: number;
  bis: number;
}

export function vorlesungenListe(fach: string): Promise<VorlesungZeile[]> {
  return invoke<VorlesungZeile[]>("vorlesungen_liste", { fach });
}

export function vorlesungAnsicht(id: string): Promise<VorlesungAnsicht> {
  return invoke<VorlesungAnsicht>("vorlesung_ansicht", { id });
}

export function vorlesungSuche(id: string, text: string): Promise<VorlesungTreffer[]> {
  return invoke<VorlesungTreffer[]>("vorlesung_suche", { id, text });
}

export function vorlesungLoeschen(id: string): Promise<void> {
  return invoke<void>("vorlesung_loeschen", { id });
}

/** True if there was sound to delete. */
export function vorlesungTonLoeschen(id: string): Promise<boolean> {
  return invoke<boolean>("vorlesung_ton_loeschen", { id });
}

export function vorlesungStelle(id: string, sekunde: number): Promise<Stelle | null> {
  return invoke<Stelle | null>("vorlesung_stelle", { id, sekunde });
}

/** VL8: a marker at a place of a finished lecture; only a line is added to the log. */
export function vorlesungMarkerSetzen(id: string, was: string, sekunde: number, text: string): Promise<void> {
  return invoke<void>("vorlesung_marker_an_stelle", { id, was, sekunde, text });
}

/** One call of the model, only on a click. */
export function vorlesungGliedern(id: string): Promise<Gegliedert> {
  return invoke<Gegliedert>("vorlesung_gliedern", { id });
}
