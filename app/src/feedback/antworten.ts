import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { feedbackListe, type FeedbackEintrag } from "../einstellungen/befehle";
import { lies, schreib } from "../einstellungen/speicher";

const GELESEN_KEY = "lern.feedback.antworten.gelesen";

type GelesenKarte = Record<string, string>;

const beobachter = new Set<() => void>();
let alle: FeedbackEintrag[] = [];
let stand: readonly FeedbackEintrag[] = [];

function melde() {
  beobachter.forEach((b) => b());
}

function liesGelesen(): GelesenKarte {
  const roh = lies(GELESEN_KEY);
  if (!roh) return {};
  try {
    const parsed: unknown = JSON.parse(roh);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const ergebnis: GelesenKarte = {};
    for (const [k, v] of Object.entries(parsed)) {
      if (typeof v === "string") ergebnis[k] = v;
    }
    return ergebnis;
  } catch {
    return {};
  }
}

function schreibGelesen(karte: GelesenKarte) {
  schreib(GELESEN_KEY, JSON.stringify(karte));
}

/** Stable signature of an answer; changes if the lead later writes a newer answer on the same id. */
export function antwortSignatur(e: Pick<FeedbackEintrag, "antwort" | "antwort_am">): string | null {
  const text = e.antwort?.trim();
  if (!text) return null;
  return `${e.antwort_am ?? ""}\n${text}`;
}

/** Entries that have a non-empty answer not yet ticked off in `gelesen`. */
export function ungeleseneAntworten(
  liste: readonly FeedbackEintrag[],
  gelesen: Readonly<GelesenKarte>,
): FeedbackEintrag[] {
  return liste.filter((e) => {
    const sig = antwortSignatur(e);
    return sig !== null && gelesen[e.id] !== sig;
  });
}

function aktualisiereStand(gelesen: Readonly<GelesenKarte> = liesGelesen()) {
  const neu = ungeleseneAntworten(alle, gelesen);
  if (
    neu.length === stand.length &&
    neu.every((e, i) => e.id === stand[i].id && e.status === stand[i].status && e.antwort === stand[i].antwort && e.antwort_am === stand[i].antwort_am)
  ) {
    return;
  }
  stand = neu;
  melde();
}

/**
 * Needs the learner (FB2497): the lead asks back (a "?" outside URLs in the answer) or answered
 * without settling the point (status still `neu`). Everything else is a routine note and makes no noise.
 */
export function brauchtDich(e: Pick<FeedbackEintrag, "status" | "antwort">): boolean {
  if (e.status === "neu") return true;
  const ohneUrls = (e.antwort ?? "").replace(/\b(?:https?:\/\/|www\.)\S+/gi, (url) =>
    /\?[)"'\]}>»“”!]*$/.test(url) ? "?" : "",
  );
  return ohneUrls.includes("?");
}

/** Prefills a follow-up reference to an earlier feedback without losing an existing draft. */
export function nachhakenText(
  e: Pick<FeedbackEintrag, "id" | "titel">,
  bisher: string,
  sprache: AppSprache = leseAppSprache(),
): string {
  const bezug = uebersetze(sprache, `Bezug auf „${e.titel}“ (${e.id}):\n`, `Re: "${e.titel}" (${e.id}):\n`);
  if (bisher.includes(`(${e.id})`)) return bisher;
  return bisher.trim() ? `${bezug}${bisher}` : bezug;
}

/** Short label suffix for the feedback buttons when unread questions to the learner are waiting. */
export function antwortenHinweis(anzahl: number, englisch = false): string | null {
  if (anzahl <= 0) return null;
  if (englisch) return anzahl === 1 ? "1 question" : `${anzahl} questions`;
  return anzahl === 1 ? "1 Rückfrage" : `${anzahl} Rückfragen`;
}

/** Loads all feedback entries via the existing Tauri command and updates the unread snapshot. */
export async function ladeFeedbackAntworten(): Promise<readonly FeedbackEintrag[]> {
  try {
    alle = await feedbackListe();
    aktualisiereStand();
  } catch {
    // No open vault or IPC unavailable (e.g. in tests): stay quiet.
  }
  return stand;
}

/** Marks one answered feedback as read in local storage so the indicator disappears. */
export function hakeAntwortAb(e: Pick<FeedbackEintrag, "id" | "antwort" | "antwort_am">): void {
  const sig = antwortSignatur(e);
  if (!sig) return;
  const karte = liesGelesen();
  karte[e.id] = sig;
  schreibGelesen(karte);
  aktualisiereStand(karte);
}

/** "Alle passt": ticks off every unread answer at once. */
export function hakeAlleAntwortenAb(): void {
  const karte = liesGelesen();
  for (const e of stand) karte[e.id] = antwortSignatur(e)!;
  schreibGelesen(karte);
  aktualisiereStand(karte);
}

/** Snapshot for `useSyncExternalStore`: stable reference until unread answers change. */
export function ungeleseneAntwortenStand(): readonly FeedbackEintrag[] {
  return stand;
}

export function beobachteAntworten(b: () => void): () => void {
  beobachter.add(b);
  return () => beobachter.delete(b);
}

/** For tests only. */
export function setzeAntwortenFuerTest(liste: readonly FeedbackEintrag[], gelesen?: GelesenKarte): void {
  alle = [...liste];
  if (gelesen) schreibGelesen(gelesen);
  aktualisiereStand(gelesen ?? liesGelesen());
}

/** For tests only. */
export function setzeAntwortenZurueck(): void {
  alle = [];
  stand = [];
  melde();
}
