import type { FeedbackArt } from "../../../typen/FeedbackArt";
import type { AppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";

/** Device-local opt-in key for public feedback sharing. Default is always off (false). */
export const FEEDBACK_TEILEN_KEY = "lern.feedbackTeilen";

/** Public GitHub new-issue endpoint for opt-in external feedback. */
export const GITHUB_FEEDBACK_URL = "https://github.com/Oisela/brainfog/issues/new";

const MAX_URL_LAENGE = 1800;
const MAX_TITEL_TEXT = 80;

const ART_LABEL: Record<FeedbackArt, { de: string; en: string }> = {
  fehler: { de: "Fehler", en: "Bug" },
  wunsch: { de: "Wunsch", en: "Feature request" },
  aussehen: { de: "Aussehen", en: "Look & feel" },
  inhalt: { de: "Inhalt", en: "Content" },
};

const PRIVATE_SEKTION = /(?:^|\r?\n+)## (?:Konsolenfehler|Debug|Kontext|Absturz-Diagnose|Glasbox-Ausschnitt)\b/i;
const LOKALER_PFAD = /(?:file:\/\/\/[^\s)]+|\/(?:home|Users|mnt|var|tmp|etc|opt)\/[^\s)]+|[A-Za-z]:\\[^\s)]+)/g;

export interface OeffentlichesFeedback {
  art?: FeedbackArt | null;
  text: string;
  ansicht?: string | null;
  version?: string | null;
  os?: string | null;
  sprache?: AppSprache;
}

/** Whether the learner opted in to sharing feedback publicly with the developers. Defaults to `false`. */
export function feedbackTeilenAn(): boolean {
  return lies(FEEDBACK_TEILEN_KEY) === "1";
}

/** Persists the device-local opt-in choice (`false` keeps everything local). */
export function setzeFeedbackTeilen(an: boolean): void {
  schreib(FEEDBACK_TEILEN_KEY, an ? "1" : "0");
}

/** Coarse OS name only — never exposes full user-agent strings or machine details. */
export function ermittleOs(userAgent?: string): string | undefined {
  const ua = userAgent ?? (typeof navigator !== "undefined" ? navigator.userAgent : "");
  if (/windows/i.test(ua)) return "Windows";
  if (/macintosh|mac os x/i.test(ua)) return "macOS";
  if (/linux/i.test(ua)) return "Linux";
  return undefined;
}

function bereinigeText(roh: string): string {
  const ohneSektionen = roh.split(PRIVATE_SEKTION)[0] ?? "";
  return ohneSektionen.replace(LOKALER_PFAD, "[pfad]").trim();
}

function bereinigeAnsicht(ansicht?: string | null): string | null {
  const sauber = ansicht?.trim() ?? "";
  if (!sauber || sauber.startsWith("/") || sauber.includes("..") || /\.[a-z0-9]{1,5}$/i.test(sauber)) return null;
  return /^[a-z0-9][a-z0-9/_-]{0,39}$/i.test(sauber) ? sauber : null;
}

function bereinigeKurzfeld(wert?: string | null, max = 32): string | null {
  const sauber = wert?.replace(/[\r\n]+/g, " ").trim() ?? "";
  if (!sauber || LOKALER_PFAD.test(sauber)) {
    LOKALER_PFAD.lastIndex = 0;
    return null;
  }
  LOKALER_PFAD.lastIndex = 0;
  return sauber.slice(0, max);
}

/**
 * Builds a pre-filled public GitHub issue URL containing only sanitized, public fields.
 * Never includes vault paths, filenames, console errors, logs, or screenshots, and caps the
 * resulting URL length safely below browser limits.
 */
export function baueOeffentlichenGithubLink(daten: OeffentlichesFeedback): string {
  const sprache: AppSprache = daten.sprache === "en" ? "en" : "de";
  const text = bereinigeText(daten.text);
  const artText = daten.art ? ART_LABEL[daten.art][sprache] : null;
  const ansicht = bereinigeAnsicht(daten.ansicht);
  const version = bereinigeKurzfeld(daten.version, 24);
  const os = bereinigeKurzfeld(daten.os, 24);

  const ersteZeile = text.split(/\r?\n/)[0]?.trim() ?? "";
  const titelBasis = ersteZeile || artText || "Feedback";
  const titelText =
    titelBasis.length > MAX_TITEL_TEXT ? `${titelBasis.slice(0, MAX_TITEL_TEXT - 1).trimEnd()}…` : titelBasis;
  const title = `[bf-extern] ${titelText}`;

  const meta: string[] = [];
  if (artText) meta.push(`- ${sprache === "en" ? "Category" : "Kategorie"}: ${artText}`);
  if (ansicht) meta.push(`- ${sprache === "en" ? "View" : "Ansicht"}: ${ansicht}`);
  if (version) meta.push(`- Version: ${version}`);
  if (os) meta.push(`- OS: ${os}`);
  const fuss = meta.length > 0 ? meta.join("\n") : "";

  const baueUrl = (koerperText: string): string => {
    const body = [koerperText, fuss].filter(Boolean).join("\n\n");
    const params = new URLSearchParams({
      title,
      body,
      labels: "feedback,extern",
    });
    return `${GITHUB_FEEDBACK_URL}?${params.toString()}`;
  };

  const voll = baueUrl(text);
  if (voll.length <= MAX_URL_LAENGE) return voll;

  // Binary search the longest prefix of `text` that keeps the encoded URL within MAX_URL_LAENGE.
  let lo = 0;
  let hi = text.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const kandidat = baueUrl(`${text.slice(0, mid).trimEnd()}…`);
    if (kandidat.length <= MAX_URL_LAENGE) lo = mid;
    else hi = mid - 1;
  }
  return baueUrl(lo > 0 ? `${text.slice(0, lo).trimEnd()}…` : "");
}

