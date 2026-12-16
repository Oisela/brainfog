import type { BuehnenBefehl, BuehnenZustand } from "../buehne/api";
import { appZustand } from "../buehne/zustand";
import { bereinige, leseFehler } from "./konsole";
import { beobachteOrt, type FeedbackKontext } from "./kontext";
import { beschriftungFuer, FEEDBACK_UI, selektorFuer } from "./markierung";

/**
 * Always-on in-memory ring buffer (~0 CPU/RAM) for clicks, view changes, and recent tutor
 * activity (both the learner's inputs and the tutor's replies), plus the compact `## Kontext` snapshot attached on feedback submission (#2250).
 * Stays strictly in the learner's private vault; everything passes through `konsole.bereinige()`.
 */

export const SPUR_MAX = 15;
export const TUTOR_NACHRICHTEN_MAX = 3;
export const TUTOR_AUFRUFE_MAX = 6;
/** Hard UTF-8 byte cap for the `## Kontext` section (2.5 KB). */
export const KONTEXT_MAX_BYTES = 2560;

const SPUR_ZEILE_MAX = 140;
const NACHRICHT_MAX = 120;
const ENCODER = new TextEncoder();

export interface TutorToolCall {
  name: string;
  abgelehnt: boolean;
  modell?: string | null;
  zeit: string;
}

export interface KontextDaten {
  zustand?: BuehnenZustand;
  eingaben?: readonly string[];
  nachrichten?: readonly string[];
  aufrufe?: readonly TutorToolCall[];
  spur?: readonly string[];
  fehler?: readonly string[];
}

let spurPuffer: string[] = [];
let eingabenPuffer: string[] = [];
let nachrichtenPuffer: string[] = [];
let aufrufePuffer: TutorToolCall[] = [];
let spurAbbauen: (() => void) | null = null;
const tutorHoerer = new Set<(zeile: string) => void>();

function uhrzeit(d: Date): string {
  const zwei = (n: number) => String(n).padStart(2, "0");
  return `${zwei(d.getHours())}:${zwei(d.getMinutes())}:${zwei(d.getSeconds())}`;
}

function einzeilig(text: string, maxZeichen: number): string {
  const sauber = bereinige(text).replace(/\r?\n/g, " ").replace(/\s+/g, " ").trim();
  const zeichen = Array.from(sauber);
  return zeichen.length <= maxZeichen ? sauber : zeichen.slice(0, maxZeichen).join("") + "…";
}

/** Elements whose own label names the action; a click elsewhere keeps only its selector. */
const KLICKBAR =
  "button, a, summary, label, select, input, textarea, [role='button'], [role='tab'], [role='menuitem'], [role='option'], [role='checkbox'], [role='switch'], [role='radio']";
const EDITIERBAR = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

/**
 * One trace line for a click: selector and visible label, never typed text. In a field only its
 * label or placeholder counts; outside clickable things no label at all, because a plain block
 * can show what the learner wrote before.
 */
export function klickZeile(start: Element): string | null {
  if (start.closest(`[${FEEDBACK_UI}]`)) return null;
  const editierbar = start.closest(EDITIERBAR);
  const el = editierbar ?? start.closest(KLICKBAR) ?? start;
  let beschriftung: string | null = null;
  if (editierbar) {
    const t = el.getAttribute("aria-label") ?? el.getAttribute("title") ?? el.getAttribute("placeholder");
    beschriftung = t?.trim() ? t.trim().slice(0, 80) : null;
  } else if (el !== start || start.matches(KLICKBAR)) {
    beschriftung = beschriftungFuer(el);
  }
  return `Klick: ${selektorFuer(el)}${beschriftung ? ` „${beschriftung}“` : ""}`;
}

export function ortZeile(k: FeedbackKontext): string {
  const teile = [`Ansicht: ${k.ansicht || "unbekannt"}`];
  if (k.lektion) teile.push(`Lektion: ${k.lektion}`);
  if (k.schritt) teile.push(`Schritt: ${k.schritt}`);
  return teile.join(", ");
}

export function merkeSpur(zeile: string, jetzt: Date = new Date()): void {
  const sauber = einzeilig(zeile, SPUR_ZEILE_MAX);
  if (!sauber) return;
  spurPuffer = [...spurPuffer, `${uhrzeit(jetzt)} ${sauber}`].slice(-SPUR_MAX);
}

export function leseSpur(): string[] {
  return [...spurPuffer];
}

/** Starts the always-on click & view-change ring buffer. Idempotent; returns a stop function. */
export function starteSpur(doc: Document = document, uhr: () => Date = () => new Date()): () => void {
  if (spurAbbauen) return () => {};
  const onKlick = (e: MouseEvent) => {
    if (!(e.target instanceof Element)) return;
    const zeile = klickZeile(e.target);
    if (zeile) merkeSpur(zeile, uhr());
  };
  doc.addEventListener("click", onKlick, true);
  const ohneOrt = beobachteOrt((k) => merkeSpur(ortZeile(k), uhr()));
  spurAbbauen = () => {
    doc.removeEventListener("click", onKlick, true);
    ohneOrt();
    spurAbbauen = null;
  };
  return spurAbbauen;
}

export function merkeTutorNachricht(text: string): void {
  const sauber = einzeilig(text, NACHRICHT_MAX);
  if (!sauber) return;
  nachrichtenPuffer = [...nachrichtenPuffer, sauber].slice(-TUTOR_NACHRICHTEN_MAX);
  for (const h of tutorHoerer) h(`Tutor: ${sauber}`);
}

/** The learner's typed question or spoken transcript to the tutor (#2332). */
export function merkeNutzerEingabe(text: string): void {
  const sauber = einzeilig(text, NACHRICHT_MAX);
  if (!sauber) return;
  eingabenPuffer = [...eingabenPuffer, sauber].slice(-TUTOR_NACHRICHTEN_MAX);
  for (const h of tutorHoerer) h(`Ich: ${sauber}`);
}

export function leseNutzerEingaben(): string[] {
  return [...eingabenPuffer];
}

export function leseTutorNachrichten(): string[] {
  return [...nachrichtenPuffer];
}

export function merkeTutorAufruf(aufruf: Omit<TutorToolCall, "zeit">, jetzt: Date = new Date()): void {
  const eintrag: TutorToolCall = {
    name: einzeilig(aufruf.name, 60),
    abgelehnt: aufruf.abgelehnt,
    modell: aufruf.modell ? einzeilig(aufruf.modell, 60) : null,
    zeit: uhrzeit(jetzt),
  };
  aufrufePuffer = [...aufrufePuffer, eintrag].slice(-TUTOR_AUFRUFE_MAX);
  const status = eintrag.abgelehnt ? "abgelehnt" : "ok";
  const detail = eintrag.modell ? `${status}, ${eintrag.modell}` : status;
  for (const h of tutorHoerer) h(`Tool-Call: ${eintrag.name} (${detail})`);
}

export function leseTutorAufrufe(): TutorToolCall[] {
  return [...aufrufePuffer];
}

/** Subscribes to live tutor replies and tool calls for voice-feedback traces (#2251). */
export function beobachteTutor(fn: (zeile: string) => void): () => void {
  tutorHoerer.add(fn);
  return () => {
    tutorHoerer.delete(fn);
  };
}

/** Sanitizes and caps a spoken whiteboard sentence for `## Spur` (#2251). */
export function tutorSatzZeile(satz: string): string | null {
  const sauber = einzeilig(satz, NACHRICHT_MAX);
  return sauber ? `Tutor-Satz: ${sauber}` : null;
}

/** Formats a lightweight `MARKE` trace line with compact `appZustand()`, without taking a screenshot (#2251). */
export function markeZeile(z: BuehnenZustand = appZustand()): string {
  const teile = [`Ansicht: ${z.ansicht || "unbekannt"}${z.split ? " (Split)" : ""}`];
  const buehneText = beschreibeBuehne(z.buehne);
  if (buehneText) teile.push(`Bühne: ${buehneText}`);
  if (z.links?.buehne) {
    const linksText = beschreibeBuehne(z.links.buehne);
    if (linksText) teile.push(`Links: ${linksText}`);
  }
  if (z.pdf) teile.push(`PDF: ${z.pdf.datei} S. ${z.pdf.seite}`);
  if (z.lektion) teile.push(`Lektion: ${z.lektion.id}${z.lektion.schritt ? ` (${z.lektion.schritt})` : ""}`);
  if (z.brett) teile.push(`Brett: ${z.brett.id} (${z.brett.schritt}/${z.brett.schritte})`);
  if (z.applet) teile.push(`Applet: ${z.applet.key}`);
  return `MARKE | ${einzeilig(teile.join(", "), 240)}`;
}

function beschreibeBuehne(b: BuehnenBefehl | null): string | null {
  if (!b) return null;
  switch (b.art) {
    case "pdf":
      return `pdf (${b.datei}, S. ${b.seite})`;
    case "applet":
      return `applet (${b.key})`;
    case "tafel":
      return `tafel (${b.tafel})`;
    case "brett":
      return `brett (${b.brett})`;
    case "lektion":
      return `lektion (${b.lektion})`;
    case "link":
      return `link (${b.titel || "extern"})`;
    default:
      return (b as { art?: string }).art ?? null;
  }
}

/** Cuts `text` to at most `maxBytes` UTF-8 bytes without splitting a Unicode code point. */
function kuerzeAufBytes(text: string, maxBytes: number): string {
  if (ENCODER.encode(text).length <= maxBytes) return text;
  const suffix = "…\n";
  const grenze = Math.max(0, maxBytes - ENCODER.encode(suffix).length);
  let ergebnis = "";
  let belegt = 0;
  for (const ch of text) {
    const n = ENCODER.encode(ch).length;
    if (belegt + n > grenze) break;
    ergebnis += ch;
    belegt += n;
  }
  return ergebnis.trimEnd() + suffix;
}

/** Builds the compact `## Kontext` section, redacted via `bereinige()` and capped at <= 2560 bytes. */
export function baueKontextAbschnitt(daten: KontextDaten = {}): string {
  const z = daten.zustand ?? appZustand();
  const eingaben = daten.eingaben ?? eingabenPuffer;
  const nachrichten = daten.nachrichten ?? nachrichtenPuffer;
  const aufrufe = daten.aufrufe ?? aufrufePuffer;
  const spur = daten.spur ?? spurPuffer;
  const fehler = daten.fehler ?? leseFehler();

  const zeilen: string[] = [];
  const ansicht = z.ansicht || "unbekannt";
  zeilen.push(`- Ansicht: ${ansicht}${z.split ? " (Split)" : ""}`);

  const buehneText = beschreibeBuehne(z.buehne);
  if (buehneText) zeilen.push(`- Bühne: ${buehneText}`);
  if (z.links?.buehne) {
    const linksText = beschreibeBuehne(z.links.buehne);
    if (linksText) zeilen.push(`- Links: ${linksText}`);
  }
  if (z.pdf) zeilen.push(`- PDF: ${z.pdf.datei} S. ${z.pdf.seite}`);
  if (z.lektion) zeilen.push(`- Lektion: ${z.lektion.id}${z.lektion.schritt ? ` (${z.lektion.schritt})` : ""}`);
  if (z.brett) zeilen.push(`- Brett: ${z.brett.id} (${z.brett.schritt}/${z.brett.schritte})`);
  if (z.applet) zeilen.push(`- Applet: ${z.applet.key}`);

  if (eingaben.length > 0) {
    const teile = eingaben.slice(-TUTOR_NACHRICHTEN_MAX).map((n) => einzeilig(n, NACHRICHT_MAX));
    zeilen.push(`- Ich: ${teile.join(" | ")}`);
  }

  if (nachrichten.length > 0) {
    const teile = nachrichten.slice(-TUTOR_NACHRICHTEN_MAX).map((n) => einzeilig(n, NACHRICHT_MAX));
    zeilen.push(`- Tutor: ${teile.join(" | ")}`);
  }

  if (aufrufe.length > 0) {
    const teile = aufrufe.slice(-TUTOR_AUFRUFE_MAX).map((a) => {
      const status = a.abgelehnt ? "abgelehnt" : "ok";
      return `${a.name} (${a.modell ? `${status}, ${a.modell}` : status})`;
    });
    zeilen.push(`- Tool-Calls: ${teile.join("; ")}`);
  }

  if (spur.length > 0) {
    zeilen.push(`- Spur: ${spur.slice(-SPUR_MAX).join(" ; ")}`);
  }

  if (fehler.length > 0) {
    zeilen.push(`- Fehler: ${fehler.join(" ; ")}`);
  }

  const sauber = bereinige(`## Kontext\n\n${zeilen.join("\n")}\n`);
  return kuerzeAufBytes(sauber, KONTEXT_MAX_BYTES);
}

/** Appends a `## Kontext` section below the existing feedback text. */
export function mitKontext(text: string, abschnitt: string): string {
  const teil = abschnitt.trim();
  if (!teil) return text;
  const kopf = text.trimEnd();
  return kopf ? `${kopf}\n\n${teil}\n` : `${teil}\n`;
}

/** For tests only. */
export function setzeRingpufferZurueck(): void {
  spurPuffer = [];
  eingabenPuffer = [];
  nachrichtenPuffer = [];
  aufrufePuffer = [];
  tutorHoerer.clear();
  spurAbbauen?.();
}
