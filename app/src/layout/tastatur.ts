import type { AnsichtId } from "./ansichten";
import kuerzelDaten from "./kuerzel.json";

/** The parts of a KeyboardEvent the shortcuts depend on; keeps the mapping testable. */
export interface Taste {
  key: string;
  ctrlKey: boolean;
  metaKey: boolean;
  shiftKey: boolean;
  altKey: boolean;
  getModifierState?: (keyArg: "AltGraph") => boolean;
}

/**
 * True when AltGr (AltGraph) is active — including Windows where AltGr is reported as Ctrl+Alt
 * (`ctrlKey && altKey`) to type `@`, `€`, `{`, `}`, `[`, `]`, `\`, `~`, `|` on DE/AT/CH layouts (#2466).
 */
export function istAltGr(
  e: Pick<Taste, "ctrlKey" | "altKey" | "getModifierState"> & { key?: string },
): boolean {
  if (e.key === "AltGraph") return true;
  if (e.ctrlKey && e.altKey) return true;
  // On Linux/X11/Wayland AltGr sets AltGraph without altKey/ctrlKey; `!e.altKey` also avoids
  // happy-dom's getModifierState("AltGraph") quirk that aliases altKey.
  return !e.altKey && typeof e.getModifierState === "function" && e.getModifierState("AltGraph");
}

type ImeTaste = Pick<KeyboardEvent, "isComposing" | "keyCode">;

/**
 * True while an IME owns the key. Takes native and React events; some webviews (WebKitGTK, Safari)
 * report composition only as `keyCode` 229 (#2900).
 */
export function istImeKomposition(e: ImeTaste | { nativeEvent: ImeTaste }): boolean {
  const t = "nativeEvent" in e ? e.nativeEvent : e;
  return t.isComposing || t.keyCode === 229;
}

/** Matches `buchstabe` by `key`, falling back to `code` only for non-ASCII Option output (e.g. Mac), never overriding QWERTZ letters. */
function istBuchstabeTaste(e: Taste & { code?: string }, buchstabe: string, code: string): boolean {
  const k = e.key.toLowerCase();
  return k === buchstabe || (!/^[a-z]$/.test(k) && e.code === code);
}

export type Aktion =
  | { art: "ansicht"; id: AnsichtId }
  | { art: "fokus" }
  | { art: "fokusEnde" }
  | { art: "feedback" }
  /** The quick switcher of the notes (`notizen/Schnellwechsler`), from anywhere. */
  | { art: "wechsler" }
  /** The global quick-launch command palette (`layout/Befehlspalette`). */
  | { art: "befehlspalette" };

/**
 * Ctrl+1..5 learn (Home, Tutor, Gehirn, Cortex, Dateien), Ctrl+9 Bau. Its Alt variant stays out:
 * in a lesson Alt+1/2/3 picks a line of the Hänger-Zeile (`lernen/tasten.ts`). 6, 7 and 8 are free.
 */
export const ZIFFERN: Record<string, AnsichtId> = kuerzelDaten.ziffern as Record<string, AnsichtId>;

/** Alt+↑/↓ walks the history of the tutor window (`buehne/Buehne`): -1 back, 1 on. */
export function verlaufSchritt(e: Taste): -1 | 1 | null {
  if (istAltGr(e) || !e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
  return e.key === "ArrowUp" ? -1 : e.key === "ArrowDown" ? 1 : null;
}

/** Alt+Z shows what the tutor wants to show while the learner was busy (`buehne/Buehne`). */
export function istZeigenTaste(e: Taste & { code?: string }): boolean {
  return !istAltGr(e) && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && istBuchstabeTaste(e, "z", "KeyZ");
}

/** A key typed here is text, not a shortcut. */
export function istTextfeld(el: EventTarget | null): boolean {
  return el instanceof HTMLElement && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName));
}

/** Alt+T opens or closes the tutor bar and jumps into its field. */
export function istTutorTaste(e: Pick<Taste, "key" | "altKey" | "ctrlKey" | "metaKey" | "getModifierState">): boolean {
  return !istAltGr(e) && e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === "t";
}

/** Alt+K drops a timestamped mark during voice feedback (#2251; avoids Alt+Shift which switches Windows keyboard layout, #2466). */
export function istMarkeTaste(e: Taste & { code?: string }): boolean {
  return !istAltGr(e) && e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && istBuchstabeTaste(e, "k", "KeyK");
}

type SpracheTaste = Pick<Taste, "key" | "altKey" | "ctrlKey" | "metaKey" | "getModifierState"> & {
  shiftKey?: boolean;
  repeat?: boolean;
  code?: string;
  isComposing?: boolean;
  keyCode?: number;
};

/** Alt+D starts or ends dictation in the active text field (FB3460: AltGr-, IME- and Option-key-safe). */
export function istDiktatTaste(e: SpracheTaste): boolean {
  if (e.isComposing || e.keyCode === 229 || e.repeat) return false;
  return (
    !istAltGr(e) &&
    e.altKey &&
    !e.shiftKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    istBuchstabeTaste({ ...e, shiftKey: !!e.shiftKey }, "d", "KeyD")
  );
}

/** Alt+G collects a spoken thought from anywhere in the app. */
export function istGedankeTaste(e: SpracheTaste): boolean {
  if (e.isComposing || e.keyCode === 229 || e.repeat) return false;
  return (
    !istAltGr(e) &&
    e.altKey &&
    !e.shiftKey &&
    !e.ctrlKey &&
    !e.metaKey &&
    istBuchstabeTaste({ ...e, shiftKey: !!e.shiftKey }, "g", "KeyG")
  );
}

/** Alt+C opens a margin comment on the selected text (#2437; AltGr-safe, #2466). */
export function istKommentarTaste(
  e: Taste & { code?: string; isComposing?: boolean; defaultPrevented?: boolean },
): boolean {
  if (e.isComposing || e.defaultPrevented) return false;
  return !istAltGr(e) && e.altKey && !e.shiftKey && !e.ctrlKey && !e.metaKey && istBuchstabeTaste(e, "c", "KeyC");
}

function istAltGraphAktiv(e: Pick<Taste, "altKey" | "getModifierState">): boolean {
  return !e.altKey && typeof e.getModifierState === "function" && e.getModifierState("AltGraph");
}

function istLiveBlickTaste(e: Taste & { isComposing?: boolean }, buchstabe: string): boolean {
  if (e.isComposing || e.key === "AltGraph" || istAltGraphAktiv(e)) return false;
  return e.ctrlKey && e.altKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === buchstabe;
}

/** Ctrl+Alt+B starts or stops Live-Blick (ASCII `b` only so AltGr characters never fire it). */
export function istLiveBlickStartTaste(e: Taste & { isComposing?: boolean }): boolean {
  return istLiveBlickTaste(e, "b");
}

/** Ctrl+Alt+S triggers Live-Blick "Jetzt schauen" (ASCII `s` only so AltGr characters never fire it). */
export function istLiveBlickSchauTaste(e: Taste & { isComposing?: boolean }): boolean {
  return istLiveBlickTaste(e, "s");
}

/** Ctrl+Alt+M toggles the microphone / live voice mode (ASCII `m` only so AltGr `µ` never fires it). */
export function istLiveBlickMikroTaste(e: Taste & { isComposing?: boolean }): boolean {
  return istLiveBlickTaste(e, "m");
}

/**
 * Global shortcuts. Cmd counts as Ctrl so the app behaves the same on a Mac later.
 * `fokusEnde` is only a fallback: views that use Esc themselves call preventDefault first.
 */
export function aktionFuer(t: Taste): Aktion | null {
  if (istAltGr(t)) return null;
  const strg = t.ctrlKey || t.metaKey;
  if (strg && !t.altKey) {
    if (!t.shiftKey && t.key in ZIFFERN) return { art: "ansicht", id: ZIFFERN[t.key] };
    if (!t.shiftKey && t.key === ",") return { art: "ansicht", id: "einstellungen" };
    // O for "öffnen", as in Obsidian.
    if (!t.shiftKey && t.key.toLowerCase() === "o") return { art: "wechsler" };
    if (!t.shiftKey && t.key.toLowerCase() === "k") return { art: "befehlspalette" };
    if (t.shiftKey && t.key.toLowerCase() === "f") return { art: "fokus" };
    // M for "Mitteilung": F is taken by the focus mode and Ctrl+Shift+B by browsers.
    if (t.shiftKey && t.key.toLowerCase() === "m") return { art: "feedback" };
  }
  if (t.key === "Escape" && !strg && !t.altKey && !t.shiftKey) return { art: "fokusEnde" };
  return null;
}

export interface ShellZustand {
  ansicht: AnsichtId;
  fokus: boolean;
  /** The feedback field is open and owns the keyboard. */
  feedback: boolean;
}

/**
 * New shell state for an action, or `null` if the shell does not consume it
 * (then the key keeps its default behavior, e.g. Esc outside focus mode).
 */
export function wendeAn(aktion: Aktion, z: ShellZustand): ShellZustand | null {
  // The open field owns the keyboard: no view switch may eat a draft. Only a bare Esc
  // reaches the shell when focus is outside the field (click elsewhere), and it must
  // still close the overlay; there is no other way out on a keyboard-less device.
  if (z.feedback) return aktion.art === "fokusEnde" ? { ...z, feedback: false } : null;
  switch (aktion.art) {
    case "ansicht":
      return { ...z, ansicht: aktion.id };
    case "fokus":
      return { ...z, fokus: !z.fokus };
    case "feedback":
      return { ...z, feedback: true };
    // The switcher and command palette keep their own state; the shell only takes the key from the browser.
    case "wechsler":
    case "befehlspalette":
      return z;
    case "fokusEnde":
      return z.fokus ? { ...z, fokus: false } : null;
  }
}
