// Jumping to a mark and writing it anew (0.8.30, feature 3): which part of the text is being
// repaired, when it is done, what stands above it. Ported from the draft's "repair" block
// (docs/entwurf/v0.8.30/schreib-coach/index.html), whose tests are mirrored in reparatur.test.ts.
// Which marks exist and which one the key jumps to is decided in the core; this only holds the
// spot he is repairing right now.
import { lies, schreib } from "../einstellungen/speicher";
/** The three kinds the page shows (the core's `Art::klasse`), each its own color and line. */
export const KLASSE = {
    wort: "falsch",
    komma: "zeichen",
    zeichen: "zeichen",
    gross: "grammatik",
    grammatik: "grammatik",
    satz: "grammatik",
    anmerkung: "anmerkung",
};
export function neueReparatur(m, home, textLen) {
    return {
        start: m.start,
        len: m.end - m.start,
        tail: textLen - m.end,
        wrong: m.word,
        right: m.right,
        art: m.art,
        frage: m.frage,
        home,
        misses: 0,
        typed: false,
    };
}
export function stelleEnde(r, textLen) {
    return Math.max(r.start, textLen - r.tail);
}
export function reparaturText(r, text) {
    return text.slice(r.start, stelleEnde(r, text.length));
}
export function inReparatur(r, text, a, b) {
    return a >= r.start && b <= text.length - r.tail;
}
const BESTAETIGT = [" ", "Enter", ".", ",", ";", ":", "!", "?"];
/** Spelling: space and punctuation confirm. Elsewhere they are part of the fix, only Enter. */
export function bestaetigtMit(r, key) {
    return r.art === "wort" ? BESTAETIGT.includes(key) : key === "Enter";
}
const GENAU = {
    wort: "Rechtschreibung",
    komma: "Komma",
    zeichen: "Satzzeichen",
    gross: "Groß oder klein",
    grammatik: "Grammatik",
    satz: "Kein ganzer Satz",
    anmerkung: "Anmerkung",
};
const GROB = {
    falsch: "Rechtschreibung",
    zeichen: "Satzzeichen",
    grammatik: "Grammatik",
    anmerkung: "Anmerkung",
};
/**
 * What stands above the spot. Spelling: nothing first, the solution after a miss. Punctuation and
 * grammar: a hint at once (as set), the solution after a miss. No solution known: nothing.
 */
export function hinweisFuer(r, stufe = "grob") {
    // A remark of „Überdenken“ says everything at once, whatever „Hinweis beim Sprung“ is set to.
    // Only the coach's own wording (`right`) is a solution to type off, after a miss; the advice is not.
    if (r.art === "anmerkung" && (r.misses === 0 || !r.right))
        return r.frage ? { text: r.frage, frage: true } : null;
    if (r.misses > 0)
        return r.right ? { text: r.right, frage: false } : null;
    if (r.art === "wort" || stufe === "aus")
        return null;
    const text = stufe === "frage" ? r.frage : stufe === "genau" ? GENAU[r.art] : GROB[KLASSE[r.art]];
    return text ? { text, frage: true } : null;
}
export function heimNach(r, newLen) {
    return r.home >= r.start + r.len ? r.home + newLen - r.len : r.home;
}
/** `ok` undefined: only typing. true/false: the confirming check found no mark / still a mark at the spot. */
export function reparaturErgebnis(r, typed, ok) {
    if ((r.right && typed === r.right) || (ok === true && typed.trim())) {
        return { done: true, home: heimNach(r, typed.length), withHint: r.misses > 0 };
    }
    if (ok === undefined)
        return null;
    return { done: false, rep: { ...r, misses: r.misses + 1, typed: false } };
}
/** Done when no mark of the same kind is left at the spot. */
export function bestaetigungOk(r, marken, text) {
    // A remark has no check to pass: it is solved when he wrote the spot anew.
    if (r.art === "anmerkung") {
        const neu = reparaturText(r, text);
        return neu.trim() !== "" && neu !== r.wrong;
    }
    const a = r.start;
    const b = stelleEnde(r, text.length);
    return !marken.some((m) => KLASSE[m.art] === KLASSE[r.art] && m.start < b && a < m.end);
}
/** The key left of 1; on the user's keyboard „§“. */
export const STANDARD_TASTE = { code: "Backquote", label: "§" };
const TASTE_KEY = "lern.schreiben.sprungtaste";
const HINWEIS_KEY = "lern.schreiben.hinweis";
const SS_KEY = "lern.schreiben.ss";
const WOERTER_KI_KEY = "lern.schreiben.woerter-ki";
const JA_KEY = "lern.schreiben.jataste";
const NEIN_KEY = "lern.schreiben.neintaste";
/**
 * Keys that type or move cannot jump. By the typed char too: on German and Swiss keyboards ü, ö,
 * ä, ß, the period and the comma have codes like `BracketLeft` or `Period`. § (the default), ^, <,
 * # and the F keys stay allowed.
 */
export function tasteErlaubt(code, key = "") {
    return (!!code &&
        !/^(Tab|Enter|NumpadEnter|Space|Backspace|Escape|Arrow\w+|Key[A-Z]|Digit\d|Numpad\d|Shift\w*|Control\w*|Alt\w*|Meta\w*)$/.test(code) &&
        !/^[\p{L}\p{N}.,;:!?'"()\-]$/u.test(key));
}
export function sprungTaste() {
    try {
        const t = JSON.parse(lies(TASTE_KEY) ?? "null");
        if (t && typeof t.code === "string" && typeof t.label === "string" && tasteErlaubt(t.code, t.label))
            return t;
    }
    catch {
        // A broken entry is the default.
    }
    return STANDARD_TASTE;
}
export function merkeSprungTaste(t) {
    schreib(TASTE_KEY, JSON.stringify(t));
}
const HINWEISE = ["aus", "grob", "genau", "frage"];
export function hinweisStufe() {
    const h = lies(HINWEIS_KEY);
    return HINWEISE.includes(h) ? h : "grob";
}
export function merkeHinweisStufe(h) {
    schreib(HINWEIS_KEY, h);
}
/** ß is the default; ss for Swiss spelling. */
export function schweizerSs() {
    return lies(SS_KEY) === "ja";
}
export function merkeSchweizerSs(an) {
    schreib(SS_KEY, an ? "ja" : "nein");
}
/** Whether unknown words may go to the AI (costs a little); on unless switched off. */
export function woerterKi() {
    return lies(WOERTER_KI_KEY) !== "nein";
}
export function merkeWoerterKi(an) {
    schreib(WOERTER_KI_KEY, an ? "ja" : "nein");
}
/** Yes and no when moving a sentence (A4); nothing in the editor reads them before that. */
export const STANDARD_JA = { code: "Space", label: "Leertaste" };
export const STANDARD_NEIN = { code: "Escape", label: "Esc" };
function lieseTaste(key, standard) {
    try {
        const t = JSON.parse(lies(key) ?? "null");
        if (t && typeof t.code === "string" && typeof t.label === "string" && tasteErlaubt(t.code, t.label))
            return t;
    }
    catch {
        // A broken entry is the default.
    }
    return standard;
}
/** „Ja“ when moving a sentence. */
export function jaTaste() {
    return lieseTaste(JA_KEY, STANDARD_JA);
}
export function merkeJaTaste(t) {
    schreib(JA_KEY, JSON.stringify(t));
}
/** „Nein“ when moving a sentence: everything stays. */
export function neinTaste() {
    return lieseTaste(NEIN_KEY, STANDARD_NEIN);
}
export function merkeNeinTaste(t) {
    schreib(NEIN_KEY, JSON.stringify(t));
}
/** Whether a key event is the jump key. Also by the typed char: some keyboards report another code. */
export function istSprung(e, t) {
    return (e.code === t.code || e.key === t.label) && !e.ctrlKey && !e.metaKey && !e.altKey;
}
