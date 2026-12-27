import { invoke } from "@tauri-apps/api/core";
import type { FeedbackAutoKontext } from "../../../typen/FeedbackAutoKontext";
import type { FeedbackAutoKontextEingabe } from "../../../typen/FeedbackAutoKontextEingabe";
import type { FeedbackBadgeStand } from "../../../typen/FeedbackBadgeStand";
import type { FeedbackNutzerAktion } from "../../../typen/FeedbackNutzerAktion";
import type { FeedbackNutzerAntwortEingabe } from "../../../typen/FeedbackNutzerAntwortEingabe";
import type { FeedbackQueueEintrag } from "../../../typen/FeedbackQueueEintrag";
import type { FeedbackQueueFlushErgebnis } from "../../../typen/FeedbackQueueFlushErgebnis";
import type { FeedbackThread } from "../../../typen/FeedbackThread";
import type { FeedbackThreadAntwortErgebnis } from "../../../typen/FeedbackThreadAntwortErgebnis";
import type { FeedbackThreadEintrag } from "../../../typen/FeedbackThreadEintrag";
import type { FeedbackVorschauVariante } from "../../../typen/FeedbackVorschauVariante";

export type {
  FeedbackAutoKontext,
  FeedbackAutoKontextEingabe,
  FeedbackBadgeStand,
  FeedbackNutzerAktion,
  FeedbackNutzerAntwortEingabe,
  FeedbackQueueEintrag,
  FeedbackQueueFlushErgebnis,
  FeedbackThread,
  FeedbackThreadAntwortErgebnis,
  FeedbackThreadEintrag,
  FeedbackVorschauVariante,
};

export const LEERER_BADGE_STAND: FeedbackBadgeStand = {
  gesamt: 0,
  offene_rueckfragen: 0,
  offene_vorschauen: 0,
  hat_hinweis: false,
  ausstehende_antworten: 0,
};

function hatTauri(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

/** Loads all 2-way feedback threads from the vault (or empty array outside Tauri). */
export async function feedbackThreadsLaden(): Promise<FeedbackThread[]> {
  if (!hatTauri()) return [];
  return invoke<FeedbackThread[]>("feedback_threads_laden");
}

/** Loads one 2-way feedback thread by ID. */
export async function feedbackThreadLaden(feedbackId: string): Promise<FeedbackThread> {
  if (!hatTauri()) {
    throw new Error("2-Wege-Feedback-Threads sind nur in der Desktop-App verfügbar.");
  }
  return invoke<FeedbackThread>("feedback_thread_laden", { feedbackId });
}

/** Loads the attached screenshot of a feedback thread as a data URL (or null if absent). */
export async function feedbackThreadScreenshot(feedbackId: string): Promise<string | null> {
  if (!hatTauri()) return null;
  return invoke<string | null>("feedback_thread_screenshot", { feedbackId });
}

/** Computes the anti-nag badge summary (only open `rueckfrage` + ready `vorschau`). */
export async function feedbackBadgeStand(): Promise<FeedbackBadgeStand> {
  if (!hatTauri()) return LEERER_BADGE_STAND;
  return invoke<FeedbackBadgeStand>("feedback_badge_stand");
}

/** Submits a structured 1-click user reply (or buffers it in the crash-safe offline queue). */
export async function feedbackThreadAntworten(
  eingabe: FeedbackNutzerAntwortEingabe,
  nurWarteschlange = false,
): Promise<FeedbackThreadAntwortErgebnis> {
  if (!hatTauri()) {
    const antwortId = eingabe.antwort_id ?? `browser-${Date.now()}`;
    return {
      antwort_id: antwortId,
      sofort_gespeichert: false,
      in_warteschlange: true,
      eintrag: {
        id: antwortId,
        art: "nutzer-antwort",
        erstellt: new Date().toISOString(),
        text: eingabe.freitext?.trim() ?? "",
        aktion: eingabe.aktion,
        ausgewaehlte_option: eingabe.ausgewaehlte_option,
        antwort_auf: eingabe.antwort_auf,
        ausstehend: true,
      },
    };
  }
  return invoke<FeedbackThreadAntwortErgebnis>("feedback_thread_antworten", {
    eingabe,
    nurWarteschlange,
  });
}

/** Flushes buffered offline replies into their vault threads (idempotent). */
export async function feedbackQueueFlushen(): Promise<FeedbackQueueFlushErgebnis> {
  if (!hatTauri()) {
    return { synchronisiert: 0, uebersprungen_duplikat: 0, fehlgeschlagen: 0, verbleibend: 0 };
  }
  return invoke<FeedbackQueueFlushErgebnis>("feedback_queue_flushen");
}

/** Reads currently buffered offline replies. */
export async function feedbackQueueStand(): Promise<FeedbackQueueEintrag[]> {
  if (!hatTauri()) return [];
  return invoke<FeedbackQueueEintrag[]>("feedback_queue_stand");
}

/** Builds strictly redacted diagnostic context for a reply. */
export async function feedbackAutoKontextBauen(
  eingabe: FeedbackAutoKontextEingabe,
): Promise<FeedbackAutoKontext> {
  if (!hatTauri()) {
    return {
      app_version: "browser",
      ansicht: eingabe.ansicht,
      fenster: eingabe.fenster,
      inspektor_traces: [],
      redaktiert: true,
    };
  }
  return invoke<FeedbackAutoKontext>("feedback_auto_kontext_bauen", { eingabe });
}

export interface FeedbackThreadApi {
  threadsLaden: () => Promise<FeedbackThread[]>;
  threadLaden: (feedbackId: string) => Promise<FeedbackThread>;
  screenshotLaden?: (feedbackId: string) => Promise<string | null>;
  badgeStand: () => Promise<FeedbackBadgeStand>;
  antworten: (
    eingabe: FeedbackNutzerAntwortEingabe,
    nurWarteschlange?: boolean,
  ) => Promise<FeedbackThreadAntwortErgebnis>;
  queueFlushen: () => Promise<FeedbackQueueFlushErgebnis>;
  queueStand: () => Promise<FeedbackQueueEintrag[]>;
  autoKontextBauen: (eingabe: FeedbackAutoKontextEingabe) => Promise<FeedbackAutoKontext>;
}

export const standardThreadApi: FeedbackThreadApi = {
  threadsLaden: feedbackThreadsLaden,
  threadLaden: feedbackThreadLaden,
  screenshotLaden: feedbackThreadScreenshot,
  badgeStand: feedbackBadgeStand,
  antworten: feedbackThreadAntworten,
  queueFlushen: feedbackQueueFlushen,
  queueStand: feedbackQueueStand,
  autoKontextBauen: feedbackAutoKontextBauen,
};

/**
 * Strict anti-nag rule: badge is ONLY shown when there is at least one unanswered
 * `rueckfrage` or ready A/B/C `vorschau`. Never for routine status, info, or queue counts.
 */
export function badgeZeigtHinweis(stand: FeedbackBadgeStand | null | undefined): boolean {
  if (!stand) return false;
  const relevanteAnzahl = stand.offene_rueckfragen + stand.offene_vorschauen;
  return stand.hat_hinweis && stand.gesamt > 0 && relevanteAnzahl > 0;
}

/** Compact human-readable tooltip text for the anti-nag developer badge. */
export function badgeHinweisText(stand: FeedbackBadgeStand | null | undefined): string | null {
  if (!badgeZeigtHinweis(stand) || !stand) return null;
  const teile: string[] = [];
  if (stand.offene_rueckfragen > 0) {
    teile.push(
      stand.offene_rueckfragen === 1 ? "1 Rückfrage" : `${stand.offene_rueckfragen} Rückfragen`,
    );
  }
  if (stand.offene_vorschauen > 0) {
    teile.push(
      stand.offene_vorschauen === 1 ? "1 Vorschau" : `${stand.offene_vorschauen} Vorschauen`,
    );
  }
  return teile.join(" · ") || `${stand.gesamt} offen`;
}

// Reactive external store for the developer anti-nag badge so FeedbackSymbol and FeedbackOverlay stay in sync.
const badgeBeobachter = new Set<() => void>();
let aktuellerBadge: FeedbackBadgeStand = LEERER_BADGE_STAND;
let badgeRunde = 0;

function meldeBadge() {
  badgeBeobachter.forEach((b) => b());
}

function setzeBadgeWennGeaendert(neu: FeedbackBadgeStand) {
  if (
    neu.gesamt === aktuellerBadge.gesamt &&
    neu.offene_rueckfragen === aktuellerBadge.offene_rueckfragen &&
    neu.offene_vorschauen === aktuellerBadge.offene_vorschauen &&
    neu.hat_hinweis === aktuellerBadge.hat_hinweis &&
    neu.ausstehende_antworten === aktuellerBadge.ausstehende_antworten
  ) {
    return;
  }
  aktuellerBadge = neu;
  meldeBadge();
}

export function devBadgeStand(): FeedbackBadgeStand {
  return aktuellerBadge;
}

export function beobachteDevBadge(cb: () => void): () => void {
  badgeBeobachter.add(cb);
  return () => badgeBeobachter.delete(cb);
}

/** Refreshes the developer anti-nag badge with race protection against stale responses. */
export async function ladeDevBadge(
  lese: () => Promise<FeedbackBadgeStand> = feedbackBadgeStand,
): Promise<FeedbackBadgeStand> {
  const runde = ++badgeRunde;
  try {
    const neu = await lese();
    if (runde === badgeRunde) setzeBadgeWennGeaendert(neu);
    return neu;
  } catch {
    return aktuellerBadge;
  }
}

/** For tests only. */
export function setzeDevBadgeFuerTest(stand: FeedbackBadgeStand): void {
  badgeRunde++;
  setzeBadgeWennGeaendert(stand);
}

/** For tests only. */
export function setzeDevBadgeZurueck(): void {
  badgeRunde++;
  setzeBadgeWennGeaendert(LEERER_BADGE_STAND);
}
