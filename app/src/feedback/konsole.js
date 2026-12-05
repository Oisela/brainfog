/**
 * The last console errors, attached to feedback so a bug report carries its trace without
 * the learner opening the developer tools. Only errors, only a few, each cut short: the
 * feedback file is read by a person (or Claude), not searched like a log.
 */
/** Errors kept; older ones are dropped. */
export const KONSOLE_MAX = 5;
/** Characters per error. A React stack can be kilobytes long; its head says enough. */
export const ZEILE_MAX = 300;
let puffer = [];
let abbauen = null;
function uhrzeit(d) {
    const zwei = (n) => String(n).padStart(2, "0");
    return `${zwei(d.getHours())}:${zwei(d.getMinutes())}:${zwei(d.getSeconds())}`;
}
function kuerze(text) {
    // One line per error, so the section stays a plain list.
    const zeile = text.replace(/\r?\n/g, " ⏎ ").trim();
    const zeichen = Array.from(zeile);
    return zeichen.length <= ZEILE_MAX ? zeile : zeichen.slice(0, ZEILE_MAX).join("") + "…";
}
const fehlerHoerer = new Set();
export function merkeFehler(text, jetzt = new Date()) {
    puffer = [...puffer, `${uhrzeit(jetzt)} ${kuerze(text)}`].slice(-KONSOLE_MAX);
    fehlerHoerer.forEach((h) => h(kuerze(text)));
}
/** Hears every error as it is recorded, cut like the section (the voice feedback traces them). */
export function beobachteFehler(h) {
    fehlerHoerer.add(h);
    return () => fehlerHoerer.delete(h);
}
/** A copy, oldest first. */
export function leseFehler() {
    return [...puffer];
}
/**
 * Drops errors that went out with a feedback, so the next one does not repeat them. By value,
 * not by clearing: an error recorded while sending stays for the next report.
 */
export function vergissFehler(gesendet) {
    puffer = puffer.filter((f) => !gesendet.includes(f));
}
/** How `console.error` would print its arguments, close enough for a report. */
export function formatiere(teile) {
    return teile
        .map((t) => {
        if (typeof t === "string")
            return t;
        if (t instanceof Error)
            return `${t.name}: ${t.message}`;
        try {
            return JSON.stringify(t) ?? String(t);
        }
        catch {
            return String(t);
        }
    })
        .join(" ");
}
/** The feedback text with the errors as a section of their own below it (docs/FORMAT.md). */
export function mitKonsolenfehlern(text, fehler) {
    if (fehler.length === 0)
        return text;
    const liste = fehler.map((f) => `- ${codeSpanne(f)}`).join("\n");
    return `${text.trimEnd()}\n\n## Konsolenfehler\n\n${liste}\n`;
}
/** Markdown code span that survives backticks inside (CommonMark: a longer fence). */
function codeSpanne(text) {
    if (!text.includes("`"))
        return `\`${text}\``;
    const laengste = Math.max(...(text.match(/`+/g) ?? []).map((s) => s.length));
    const zaun = "`".repeat(laengste + 1);
    return `${zaun} ${text} ${zaun}`;
}
/**
 * Starts recording: `console.error`, uncaught errors and unhandled rejections. Call once at
 * start-up; a second call does nothing. Returns a function that restores everything.
 */
export function fangeKonsolenfehler(fenster = window, uhr = () => new Date()) {
    if (abbauen)
        return () => { };
    const original = fenster.console.error;
    fenster.console.error = (...daten) => {
        merkeFehler(formatiere(daten), uhr());
        original.apply(fenster.console, daten);
    };
    const beiFehler = (e) => {
        const { error, message } = e;
        // A cross-origin script reports `error: null` and only "Script error." as message.
        merkeFehler(error != null ? formatiere([error]) : String(message ?? "Fehler"), uhr());
    };
    const beiAblehnung = (e) => {
        merkeFehler(`Unbehandelt: ${formatiere([e.reason])}`, uhr());
    };
    fenster.addEventListener("error", beiFehler);
    fenster.addEventListener("unhandledrejection", beiAblehnung);
    abbauen = () => {
        fenster.console.error = original;
        fenster.removeEventListener("error", beiFehler);
        fenster.removeEventListener("unhandledrejection", beiAblehnung);
        abbauen = null;
    };
    return abbauen;
}
/** For tests only. */
export function setzeFehlerZurueck() {
    puffer = [];
}
