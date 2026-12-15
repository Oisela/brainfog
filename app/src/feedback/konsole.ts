/**
 * The last console errors, attached to feedback so a bug report carries its trace without
 * the learner opening the developer tools. Only errors, only a few, each cut short: the
 * feedback file is read by a person (or Claude), not searched like a log.
 */

/** Errors kept; older ones are dropped. */
export const KONSOLE_MAX = 10;
/** Characters per error. A React stack can be kilobytes long; its head says enough. */
export const ZEILE_MAX = 300;

let puffer: string[] = [];
let abbauen: (() => void) | null = null;

function uhrzeit(d: Date): string {
  const zwei = (n: number) => String(n).padStart(2, "0");
  return `${zwei(d.getHours())}:${zwei(d.getMinutes())}:${zwei(d.getSeconds())}`;
}

/**
 * Strips secrets, addresses, emails and local user paths from errors and logs before they are
 * shown, copied or stored in feedback.
 */
export function bereinige(text: string): string {
  return text
    .replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"<>]+/gi, "[Adresse]")
    .replace(/\bBearer\s+[^\s"']+/gi, "Bearer [Schlüssel]")
    .replace(/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}\b/g, "[Schlüssel]")
    .replace(/\b(?:sk-|xi-|AIza|gh[pousr]_|github_pat_)[A-Za-z0-9_-]{8,}/g, "[Schlüssel]")
    .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, "[E-Mail]")
    .replace(
      /(?:\/(?:home|Users)\/|\b[A-Za-z]:[/\\]Users[/\\])(?:[^/\\"'<>\r\n,;:=()[\]{}]*[^\s/\\"'<>\r\n,;:=()[\]{}](?=[/\\"'<>\r\n,;:=()[\]{}]|$)|[^/\\\s"'<>]+)/gi,
      "~",
    );
}

function kuerze(text: string): string {
  // One line per error, so the section stays a plain list.
  const zeile = text.replace(/\r?\n/g, " ⏎ ").trim();
  const zeichen = Array.from(zeile);
  return zeichen.length <= ZEILE_MAX ? zeile : zeichen.slice(0, ZEILE_MAX).join("") + "…";
}

const fehlerHoerer = new Set<(zeile: string) => void>();
let letzterFehlerRoh: unknown;
let letzterFehlerMs = 0;

export function merkeFehler(text: string, jetzt: Date = new Date()): void {
  const zeile = kuerze(bereinige(text));
  puffer = [...puffer, `${uhrzeit(jetzt)} ${zeile}`].slice(-KONSOLE_MAX);
  fehlerHoerer.forEach((h) => h(zeile));
}

/**
 * Central error hook for caught app errors (Tauri invoke, sync, tutor controllers).
 * Deduplicates the exact same rejected value within 50ms so an invoke rejection re-caught
 * by a controller across an `await` boundary is recorded only once.
 */
export function meldeAppFehler(quelle: string, fehler: unknown, jetzt: Date = new Date()): void {
  const ms = Date.now();
  if (fehler !== undefined && fehler === letzterFehlerRoh && ms - letzterFehlerMs < 50) return;
  letzterFehlerRoh = fehler;
  letzterFehlerMs = ms;
  merkeFehler(`[${quelle}] ${formatiere([fehler])}`, jetzt);
}

/** Hears every error as it is recorded, cut like the section (the voice feedback traces them). */
export function beobachteFehler(h: (zeile: string) => void): () => void {
  fehlerHoerer.add(h);
  return () => fehlerHoerer.delete(h);
}

/** A copy, oldest first. */
export function leseFehler(): string[] {
  return [...puffer];
}

/**
 * Drops errors that went out with a feedback, so the next one does not repeat them. By value,
 * not by clearing: an error recorded while sending stays for the next report.
 */
export function vergissFehler(gesendet: readonly string[]): void {
  puffer = puffer.filter((f) => !gesendet.includes(f));
}

/** How `console.error` would print its arguments, close enough for a report. */
export function formatiere(teile: readonly unknown[]): string {
  return teile
    .map((t) => {
      if (typeof t === "string") return t;
      if (t instanceof Error) return `${t.name}: ${t.message}`;
      try {
        return JSON.stringify(t, (_k, v) => (typeof v === "string" ? bereinige(v) : v)) ?? String(t);
      } catch {
        return String(t);
      }
    })
    .join(" ");
}

/** The feedback text with the errors as a section of their own below it (docs/FORMAT.md). */
export function mitKonsolenfehlern(text: string, fehler: readonly string[]): string {
  if (fehler.length === 0) return text;
  const liste = fehler.map((f) => `- ${codeSpanne(bereinige(f))}`).join("\n");
  const kopf = text.trimEnd();
  return kopf ? `${kopf}\n\n## Konsolenfehler\n\n${liste}\n` : `## Konsolenfehler\n\n${liste}\n`;
}

/** Markdown code span that survives backticks inside (CommonMark: a longer fence). */
function codeSpanne(text: string): string {
  if (!text.includes("`")) return `\`${text}\``;
  const laengste = Math.max(...(text.match(/`+/g) ?? []).map((s) => s.length));
  const zaun = "`".repeat(laengste + 1);
  return `${zaun} ${text} ${zaun}`;
}

/** The part of `window` used here, so tests need no browser. */
export interface Fenster {
  console: { error: (...daten: unknown[]) => void };
  addEventListener(typ: string, f: (e: Event) => void): void;
  removeEventListener(typ: string, f: (e: Event) => void): void;
  __TAURI_INTERNALS__?: TauriInternals;
}

export interface TauriInternals {
  invoke?: (cmd: string, args?: unknown, options?: unknown) => Promise<unknown>;
}

/**
 * Wraps Tauri's global `invoke` bridge so caught IPC rejections still land in the error ring
 * buffer. Never logs `args` (may contain typed input or secrets); rethrows every error unchanged.
 */
export function fangeInvokeFehler(
  ziel: { __TAURI_INTERNALS__?: TauriInternals } = window as { __TAURI_INTERNALS__?: TauriInternals },
  uhr: () => Date = () => new Date(),
): () => void {
  const internals = ziel.__TAURI_INTERNALS__;
  const original = internals?.invoke;
  if (!internals || typeof original !== "function") return () => {};
  const wrapped = function wrappedInvoke(cmd: string, args?: unknown, options?: unknown) {
    return Promise.resolve(original.call(internals, cmd, args, options)).catch((e) => {
      meldeAppFehler(`invoke:${cmd}`, e, uhr());
      throw e;
    });
  };
  // Tauri defines `internals.invoke` non-writable/non-configurable, so shadow it on a prototype
  // wrapper assigned to the writable `__TAURI_INTERNALS__` property instead of mutating in place.
  const ersatz = Object.create(internals, {
    invoke: { value: wrapped, configurable: true, enumerable: true },
  }) as TauriInternals;
  try {
    ziel.__TAURI_INTERNALS__ = ersatz;
  } catch {
    return () => {};
  }
  return () => {
    try {
      if (ziel.__TAURI_INTERNALS__ === ersatz) {
        ziel.__TAURI_INTERNALS__ = internals;
      }
    } catch {
      // ignore if frozen
    }
  };
}

/**
 * Starts recording: `console.error`, uncaught errors, unhandled rejections and Tauri `invoke`
 * rejections. Call once at start-up; a second call does nothing. Returns a restore function.
 */
export function fangeKonsolenfehler(fenster: Fenster = window, uhr: () => Date = () => new Date()): () => void {
  if (abbauen) return () => {};
  const original = fenster.console.error;
  fenster.console.error = (...daten: unknown[]) => {
    merkeFehler(formatiere(daten), uhr());
    original.apply(fenster.console, daten);
  };
  const beiFehler = (e: Event) => {
    const { error, message } = e as Partial<ErrorEvent>;
    // A cross-origin script reports `error: null` and only "Script error." as message.
    merkeFehler(error != null ? formatiere([error]) : String(message ?? "Fehler"), uhr());
  };
  const beiAblehnung = (e: Event) => {
    merkeFehler(`Unbehandelt: ${formatiere([(e as Partial<PromiseRejectionEvent>).reason])}`, uhr());
  };
  fenster.addEventListener("error", beiFehler);
  fenster.addEventListener("unhandledrejection", beiAblehnung);
  const ohneInvoke = fangeInvokeFehler(fenster, uhr);
  abbauen = () => {
    fenster.console.error = original;
    fenster.removeEventListener("error", beiFehler);
    fenster.removeEventListener("unhandledrejection", beiAblehnung);
    ohneInvoke();
    abbauen = null;
  };
  return abbauen;
}

/** For tests only. */
export function setzeFehlerZurueck(): void {
  puffer = [];
  letzterFehlerRoh = undefined;
  letzterFehlerMs = 0;
}
