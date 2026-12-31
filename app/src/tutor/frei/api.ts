import { EXPLORER_GEMERKT } from "../../explorer/oeffnen";
import { Channel, invoke } from "@tauri-apps/api/core";
import type { BlattVorschau } from "../../../../typen/BlattVorschau";
import type { BlattWahl } from "../../../../typen/BlattWahl";
import type { BrettSicht } from "../../../../typen/BrettSicht";
import type { Bereich } from "../../../../typen/PdfBereich";
import type { KlickKarte } from "../../../../typen/KlickKarte";
import type { Modellmeldung, PanelStand } from "../typen";
import { einrichten } from "../verbindungen";
import { stueckOderVorschau, type Vorschau } from "../../brett/vorschau";
import { mitUebungLiveBlick, type UebungLiveBlickKontext } from "../../liveblick/uebungBruecke";

export type { BlattVorschau, BlattWahl, KlickKarte, UebungLiveBlickKontext };

/** Mirrors `lern_mcp::tutor::Vorhaben`: a write that waits for a click. */
export interface Vorhaben {
  id: string;
  titel: string;
  art: string;
  vorschau: string;
}

/** `PanelStand` and the connection of the free tutor (`tutor_frei.rs`, `FreiStand`). */
export interface FreiStand extends PanelStand {
  /** "Claude-Abo · Opus 5.5"; `null` without a connection. */
  verbindung?: string | null;
  /** A running question can be ended (only on the subscription). */
  abbrechbar?: boolean;
  /** Stable ID of the active free chat in the log (`null` before its first persisted exchange). */
  chat_id?: string | null;
  /** MA2: which model answered each exchange of `verlauf`, from the log; `null` for one from before. */
  meldungen?: (Modellmeldung | null)[];
}

/** Unsent pen strokes of the open whiteboard as PNG base64 and one-line position (0.6, A7). */
export interface StiftBild {
  bild: string;
  ort: string;
}

/** Active prepared-lesson coordinates `(plan, punkt, zeile)` for live `erklaer_befehl` on side questions (Karte 3323). */
export interface ErklaerOrt {
  plan: string;
  punkt: number;
  zeile: number;
}

/** Where the learner is; the shell looks the IDs up and keeps only what it finds. */
export interface FreiKontext {
  ansicht: string;
  fach: string | null;
  blatt: string | null;
  /** The board on screen and the step he sees (B7); the shell looks it up like the rest. */
  brett?: BrettSicht | null;
  /** Fixed ID of the Markdown or LaTeX file open in the Explorer; the shell adds its text (`lern_core::dateien`). */
  datei?: string | null;
  /** Unsent pen strokes of the open whiteboard (0.6, A7). */
  stift?: StiftBild | null;
  /** What "Frage dazu" points at (`kennung`), sent unseen beside the question (finding 6). */
  bezug?: string;
  /** Active structured Tutor workspace location (`strukturKontextText`). */
  struktur?: string | null;
  /** Whether the temporary Tafel at the top of the Tutor column is open or closed. */
  tafel_offen?: boolean;
  /** Whether Vorlesen (voice/live mode) is currently active. */
  vorlesen_an?: boolean;
  /** The file open beside the board and the place he means (0.9, WBB3); the core holds its rules. */
  begleit?: BegleitKontext;
  /** Active flashcard in "Wiederholen" (`null`/`undefined` outside or when cleared). */
  karte?: OffeneKarte | null;
  /** Active exercise bound to a running Live-Blick session (0.9, SW1889). */
  uebung_liveblick?: UebungLiveBlickKontext | null;
  /** Active prepared-lesson coordinates `(plan, punkt, zeile)` for live `erklaer_befehl` on side questions (Karte 3323). */
  erklaer_ort?: ErklaerOrt | null;
}

/** `lern_core::bretter::begleit::Begleit`, as far as the window knows it. */
export interface BegleitKontext {
  datei: string;
  kennung?: string;
  seite?: number;
  text?: string;
  bereich?: Bereich;
  abschnitt?: string;
}

/** Card currently shown in "Wiederholen", forwarded only while that view is active. */
export interface OffeneKarte {
  id: string;
  art: string;
  frage: string;
  auftrag?: string;
  antwort: string;
  optionen?: string[];
  luecke?: string | null;
  thema?: string | null;
  thema_titel?: string | null;
  quelle?: string | null;
  gueltig_wenn?: string | null;
  grenzfaelle?: string[];
  fallen?: string[];
  aufgedeckt?: boolean;
}

let offen: string | null = null;
let karteOffen: OffeneKarte | null = null;
let erklaerOrtLeser: ((brett: string) => ErklaerOrt | null) | null = null;

/** Reports the open Explorer Markdown file ID to the tutor bar (`null` when none is open). */
export function meldeOffeneDatei(id: string | null): void {
  offen = id;
}

/** The LaTeX workspace does not report its file; Dateien keeps the open one for the session. */
function offeneTexDatei(): string | null {
  try {
    const d = JSON.parse(sessionStorage.getItem(EXPLORER_GEMERKT) ?? "{}")?.offen?.datei;
    return typeof d?.kennung === "string" && /\.tex$/i.test(d.pfad) ? d.kennung : null;
  } catch {
    return null;
  }
}

/** Fixed ID of the Markdown file currently open in the Explorer, if any; in Dateien also of a `.tex` file. */
export const offeneDatei = (ansicht?: string): string | null => offen ?? (ansicht === "dateien" ? offeneTexDatei() : null);

/** Reports the open "Wiederholen" card to the tutor (`null` when not in a card round). */
export function meldeOffeneKarte(karte: OffeneKarte | null): void {
  karteOffen = karte;
}

/** Currently open "Wiederholen" card, if any. */
export const offeneKarte = (): OffeneKarte | null => karteOffen;

/** Registers the active prepared-lesson position reader (`lektion.ts:abspiel.ort`) without a circular import (Karte 3323). */
export function meldeErklaerOrtLeser(leser: ((brett: string) => ErklaerOrt | null) | null): void {
  erklaerOrtLeser = leser;
}

function mitOffenerKarte(kontext: FreiKontext): FreiKontext {
  if (kontext.ansicht !== "wiederholen" || kontext.karte !== undefined || !karteOffen) {
    return kontext;
  }
  return { ...kontext, karte: karteOffen };
}

function mitErklaerOrt(kontext: FreiKontext): FreiKontext {
  if (kontext.erklaer_ort !== undefined || kontext.ansicht !== "tutor" || !kontext.brett?.id || !erklaerOrtLeser) {
    return kontext;
  }
  const ort = erklaerOrtLeser(kontext.brett.id);
  return ort ? { ...kontext, erklaer_ort: ort } : kontext;
}

function mitLaufendemKontext(kontext: FreiKontext): FreiKontext {
  return mitErklaerOrt(mitUebungLiveBlick(mitOffenerKarte(kontext)));
}

export interface FreiErgebnis {
  text: string;
  abgelehnt: boolean;
  kosten_usd: number;
  warnungen: string[];
  karten: KlickKarte[];
  vorhaben: Vorhaben[];
  /** The model that answered, as reported (MA1). */
  meldung?: Modellmeldung;
}

/** A sheet as the app read it: its text, or pictures as base64 when it has none. */
export interface BlattDatei {
  name: string | null;
  text: string | null;
  fotos: string[];
}

export interface BlattGelesen {
  schluessel: string;
  vorschau: BlattVorschau;
  kosten_usd: number;
  warnungen: string[];
}

export interface BlattEingetragen {
  blatt: string;
  fach: string;
}

export interface BildAnhang {
  medientyp?: string;
  daten: string;
}

export interface FreiStreamMeldungen {
  gelesen?: (zeile: string) => void;
  aktion?: (text: string) => void;
  modell?: (name: string) => void;
  lebt?: () => void;
  verbrauch?: (v: { tokens_ein: number; tokens_aus: number; cache_treffer?: number }) => void;
}

/** The commands of `app/src-tauri/src/tutor_frei.rs`. An interface, so tests need no shell. */
export interface FreiApi {
  stand(): Promise<FreiStand>;
  frage(
    frage: string,
    kontext: FreiKontext,
    stueck: (text: string) => void,
    bilder?: BildAnhang[],
    meldungen?: FreiStreamMeldungen,
  ): Promise<FreiErgebnis>;
  /** BG2: what the tutor says when the core takes this question to the background, else `null`. */
  hintergrundAnsage(frage: string): Promise<string | null>;
  /** BG2: the question in a run of its own, logged as `id`; the free tutor stays free. */
  vorbereiten(id: string, frage: string, kontext: FreiKontext): Promise<FreiErgebnis>;
  /** A new chat; the old one stays in the log. */
  leeren(): Promise<void>;
  /** Goes on with an earlier chat. Reads only, the next `stand` shows it. */
  oeffnen(id: string): Promise<void>;
  /** Takes a chat out of the list. */
  loeschen(id: string): Promise<void>;
  vorhabenAusfuehren(id: string): Promise<void>;
  vorhabenVerwerfen(id: string): Promise<void>;
  blattLesen(datei: BlattDatei): Promise<BlattGelesen>;
  blattEintragen(schluessel: string, wahl: BlattWahl): Promise<BlattEingetragen>;
  /** Ends a running question (or a specific free background preparation) on the tutor. */
  abbrechen(vorbereitung?: string): Promise<void>;
}

export const tauriFreiApi: FreiApi = {
  stand: () => einrichten().then(() => invoke<FreiStand>("tutor_frei_stand")),
  frage: (frage, kontext, stueck, bilder, meldungen) => {
    const kanal = new Channel<{
      text: string;
      gelesen?: string;
      vorschau?: Vorschau;
      aktion?: string;
      modell?: string;
      lebt?: boolean;
      verbrauch?: { tokens_ein: number; tokens_aus: number; cache_treffer?: number };
    }>();
    kanal.onmessage = (m) => {
      if (m.gelesen !== undefined) meldungen?.gelesen?.(m.gelesen);
      else if (m.aktion !== undefined) meldungen?.aktion?.(m.aktion);
      else if (m.modell !== undefined) meldungen?.modell?.(m.modell);
      else if (m.verbrauch !== undefined) meldungen?.verbrauch?.(m.verbrauch);
      else if (m.lebt) meldungen?.lebt?.();
      else stueckOderVorschau(m, stueck);
    };
    const args: Record<string, unknown> = { frage, kontext: mitLaufendemKontext(kontext), kanal };
    if (bilder && bilder.length > 0) args.bilder = bilder;
    return invoke<FreiErgebnis>("tutor_frei_frage", args);
  },
  hintergrundAnsage: (frage) => invoke<string | null>("tutor_hintergrund_ansage", { frage }),
  vorbereiten: (id, frage, kontext) =>
    invoke<FreiErgebnis>("tutor_frei_vorbereiten", {
      frage,
      kontext: mitLaufendemKontext(kontext),
      kanal: new Channel(),
      vorbereitung: id,
    }),
  leeren: () => invoke<void>("tutor_frei_leeren"),
  oeffnen: (id) => invoke<void>("tutor_frei_oeffnen", { id }),
  loeschen: (id) => invoke<void>("tutor_frei_loeschen", { id }),
  vorhabenAusfuehren: (id) => invoke<void>("tutor_vorhaben_ausfuehren", { id }),
  vorhabenVerwerfen: (id) => invoke<void>("tutor_vorhaben_verwerfen", { id }),
  blattLesen: (datei) => invoke<BlattGelesen>("tutor_blatt_lesen", { datei }),
  blattEintragen: (schluessel, wahl) => invoke<BlattEingetragen>("tutor_blatt_eintragen", { schluessel, wahl }),
  abbrechen: (vorbereitung) => invoke<void>("tutor_frei_abbrechen", { vorbereitung: vorbereitung ?? null }),
};
