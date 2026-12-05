/**
 * Ctrl+1..5 learn (Home, Tutor, Gehirn, Cortex, Dateien), Ctrl+9 Bau. Its Alt variant stays out:
 * in a lesson Alt+1/2/3 picks a line of the Hänger-Zeile (`lernen/tasten.ts`). 6, 7 and 8 are free.
 */
export const ZIFFERN = {
    "1": "heute",
    "2": "tutor",
    "3": "gehirn",
    "4": "faecher",
    "5": "dateien",
    "9": "bau",
};
/** Alt+↑/↓ walks the history of the tutor window (`buehne/Buehne`): -1 back, 1 on. */
export function verlaufSchritt(e) {
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey)
        return null;
    return e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : null;
}
/** Alt+Z shows what the tutor wants to show while the learner was busy (`buehne/Buehne`). */
export function istZeigenTaste(e) {
    // `code` as a fallback: on a Mac Option+Z gives "Ω" in `key`.
    return e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && (e.key.toLowerCase() === "z" || e.code === "KeyZ");
}
/** A key typed here is text, not a shortcut. */
export function istTextfeld(el) {
    return el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}
/** Alt+T opens or closes the tutor bar and jumps into its field. */
export function istTutorTaste(e) {
    return e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "t";
}
/**
 * Global shortcuts. Cmd counts as Ctrl so the app behaves the same on a Mac later.
 * `fokusEnde` is only a fallback: views that use Esc themselves call preventDefault first.
 */
export function aktionFuer(t) {
    const strg = t.ctrlKey || t.metaKey;
    if (strg && !t.altKey) {
        if (!t.shiftKey && t.key in ZIFFERN)
            return { art: "ansicht", id: ZIFFERN[t.key] };
        if (!t.shiftKey && t.key === ",")
            return { art: "ansicht", id: "einstellungen" };
        // O for "öffnen", as in Obsidian.
        if (!t.shiftKey && t.key.toLowerCase() === "o")
            return { art: "wechsler" };
        if (t.shiftKey && t.key.toLowerCase() === "f")
            return { art: "fokus" };
        // M for "Mitteilung": F is taken by the focus mode and Ctrl+Shift+B by browsers.
        if (t.shiftKey && t.key.toLowerCase() === "m")
            return { art: "feedback" };
    }
    if (t.key === "Escape" && !strg && !t.altKey && !t.shiftKey)
        return { art: "fokusEnde" };
    return null;
}
/**
 * New shell state for an action, or `null` if the shell does not consume it
 * (then the key keeps its default behavior, e.g. Esc outside focus mode).
 */
export function wendeAn(aktion, z) {
    // The open field owns the keyboard: no view switch may eat a draft. Only a bare Esc
    // reaches the shell when focus is outside the field (click elsewhere), and it must
    // still close the overlay; there is no other way out on a keyboard-less device.
    if (z.feedback)
        return aktion.art === "fokusEnde" ? { ...z, feedback: false } : null;
    switch (aktion.art) {
        case "ansicht":
            return { ...z, ansicht: aktion.id };
        case "fokus":
            return { ...z, fokus: !z.fokus };
        case "feedback":
            return { ...z, feedback: true };
        // The switcher keeps its own state; the shell only takes the key from the browser.
        case "wechsler":
            return z;
        case "fokusEnde":
            return z.fokus ? { ...z, fokus: false } : null;
    }
}
