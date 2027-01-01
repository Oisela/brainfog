import { leseAppSprache, uebersetze, type AppSprache } from "../../einstellungen/appSprache";
import { lies, loesche, schreib } from "../../einstellungen/speicher";
import type { Werkzeug } from "../werkzeug";

/** One sampled stylus or pointer point in world pixels with normalized pressure in (0, 1]. */
export interface StiftPunkt {
  x: number;
  y: number;
  pressure: number;
}

/** Structural subset of PointerEvent so tests and React synthetic events share one contract. */
export interface ZeigerProbe {
  clientX: number;
  clientY: number;
  pressure?: number;
  pointerType?: string;
  button?: number;
  buttons?: number;
  getCoalescedEvents?: () => readonly ZeigerProbe[];
}

/** Palm-rejection state: manual "Nur Stift" toggle, session pen detection, and active/cooldown contact. */
export interface HandballenStand {
  nurStift: boolean;
  stiftErkannt: boolean;
  stiftAktiv?: boolean;
  letzterStiftKontaktMs?: number;
}

export const NUR_STIFT_KEY = "brainfog.brett.nurStift";
export const PALM_COOLDOWN_MS = 400;

const FALLBACK_PRESSURE = 0.5;
const MIN_PEN_PRESSURE = 0.01;
const MIN_BOARD_WIDTH = 0.1;
const MAX_BOARD_WIDTH = 10.0;

/**
 * Extracts high-frequency coalesced samples from a PointerEvent, falling back cleanly to `[e]`
 * when `getCoalescedEvents` is missing, throws, or returns an empty list.
 */
export function coalescedEvents(e: ZeigerProbe): readonly ZeigerProbe[] {
  if (typeof e.getCoalescedEvents === "function") {
    try {
      const list = e.getCoalescedEvents();
      if (list && list.length > 0) return list;
    } catch {
      // Synthetic or restricted pointer events may throw; fall back to the outer event.
    }
  }
  return [e];
}

/**
 * Normalizes pointer pressure to (0, 1], returning the neutral 0.5 fallback for non-pen pointers,
 * missing/non-finite values, 0 (hover/unsupported), or 0.5 (default button pressure).
 */
export function normalizePressure(pressure: number | undefined, pointerType?: string): number {
  if (pointerType !== "pen") return FALLBACK_PRESSURE;
  if (pressure === undefined || !Number.isFinite(pressure) || pressure <= 0 || pressure === FALLBACK_PRESSURE) {
    return FALLBACK_PRESSURE;
  }
  return Math.min(1, Math.max(MIN_PEN_PRESSURE, pressure));
}

/**
 * Maps stylus pressure to a smooth stroke width centered at `baseWidth` for neutral pressure 0.5:
 * light touch scales down toward 0.5x and full pressure up to 2x.
 */
export function pressureWidth(pressure: number | undefined, pointerType?: string, baseWidth = 2): number {
  const p = normalizePressure(pressure, pointerType);
  if (pointerType !== "pen" || p === FALLBACK_PRESSURE) return baseWidth;
  return baseWidth * Math.pow(2, 2 * p - 1);
}

/**
 * Computes the persisted stroke width in board units (clamped to core bounds [0.1, 10.0]), or
 * `undefined` when pointer/pressure carries no pen pressure variation so default strokes omit it.
 */
export function strokeBoardWidth(
  points: readonly StiftPunkt[],
  pointerType?: string,
  baseBoardWidth = 0.2,
): number | undefined {
  if (pointerType !== "pen" || points.length === 0) return undefined;
  const hasRealPressure = points.some((p) => p.pressure !== FALLBACK_PRESSURE);
  if (!hasRealPressure) return undefined;
  const avg = points.reduce((sum, p) => sum + pressureWidth(p.pressure, "pen", baseBoardWidth), 0) / points.length;
  const clamped = Math.min(MAX_BOARD_WIDTH, Math.max(MIN_BOARD_WIDTH, avg));
  return Math.round(clamped * 100) / 100;
}

/** Maps all coalesced samples of `e` into world coordinates with normalized pressure. */
export function extractWorldPoints(
  e: ZeigerProbe,
  toWorld: (cx: number, cy: number) => [number, number],
): StiftPunkt[] {
  return coalescedEvents(e).map((sample) => {
    const [x, y] = toWorld(sample.clientX, sample.clientY);
    return {
      x,
      y,
      pressure: normalizePressure(sample.pressure, sample.pointerType ?? e.pointerType),
    };
  });
}

/**
 * Palm-rejection predicate for drawing/erasing tools: ignores touch pointers while "Nur Stift" is
 * toggled on, once a stylus was detected in this session, during active pen contact, or within
 * `cooldownMs` (default 400 ms) after pen lift.
 */
export function shouldIgnoreDrawingPointer(
  pointerType: string | undefined,
  state: HandballenStand,
  jetzt = Date.now(),
  cooldownMs = PALM_COOLDOWN_MS,
): boolean {
  if (pointerType === "pen") return false;
  if (pointerType !== "touch") return false;
  if (state.nurStift || state.stiftErkannt || state.stiftAktiv) return true;
  return (
    typeof state.letzterStiftKontaktMs === "number" &&
    state.letzterStiftKontaktMs > 0 &&
    jetzt - state.letzterStiftKontaktMs < cooldownMs
  );
}

/**
 * Detects Windows Ink stylus eraser buttons: tail eraser (`button === 5` or `buttons & 32`) or pen
 * barrel/side button (`button === 2` or `buttons & 2` exclusively while `pointerType === "pen"`).
 */
export function isStylusEraser(e: Pick<ZeigerProbe, "pointerType" | "button" | "buttons">): boolean {
  const buttons = e.buttons ?? 0;
  if (e.button === 5 || (buttons & 32) !== 0) return true;
  return e.pointerType === "pen" && (e.button === 2 || (buttons & 2) !== 0);
}

/**
 * Resolves the effective whiteboard tool for a pointer event without manual toolbar switching:
 * - Stylus (`pen`) draws directly when the toolbar is on `"schieben"` (on editable boards).
 * - Mouse (`mouse`) selects/moves (`"schieben"`) when the toolbar is on `"stift"` and a stylus was
 *   detected or "Nur Stift" is active; without a stylus, mouse can still draw when `"stift"` is chosen.
 */
export function zeigerWerkzeug(
  werkzeug: Werkzeug,
  pointerType: string | undefined,
  aendern: boolean,
  handballen: Pick<HandballenStand, "nurStift" | "stiftErkannt">,
): Werkzeug {
  if (!aendern) return "schieben";
  if (pointerType === "pen" && werkzeug === "schieben") return "stift";
  if (pointerType === "mouse" && werkzeug === "stift" && (handballen.stiftErkannt || handballen.nurStift)) {
    return "schieben";
  }
  return werkzeug;
}

let stiftErkannt = false;
let stiftAktiv = false;
let letzterStiftKontaktMs = 0;
let nurStiftCache: boolean | null = null;
let snapshot: HandballenStand | null = null;
const hoerer = new Set<() => void>();

function syncNurStift(): boolean {
  const gespeichert = lies(NUR_STIFT_KEY) === "an";
  nurStiftCache = gespeichert;
  return gespeichert;
}

function melde(): void {
  snapshot = null;
  for (const fn of hoerer) fn();
}

export function leseNurStift(): boolean {
  return nurStiftCache ?? syncNurStift();
}

export function setzeNurStift(an: boolean): void {
  const wert = Boolean(an);
  if (leseNurStift() === wert && lies(NUR_STIFT_KEY) === (wert ? "an" : "aus")) return;
  nurStiftCache = wert;
  schreib(NUR_STIFT_KEY, wert ? "an" : "aus");
  melde();
}

export function istStiftErkannt(): boolean {
  return stiftErkannt;
}

export function meldeStiftErkannt(): void {
  if (stiftErkannt) return;
  stiftErkannt = true;
  melde();
}

/** Records active pen contact (pointerdown / moving with buttons) to engage palm rejection. */
export function meldeStiftKontakt(jetzt = Date.now()): void {
  stiftAktiv = true;
  letzterStiftKontaktMs = jetzt;
  meldeStiftErkannt();
}

/** Records pen lift (pointerup / pointercancel), starting the post-contact palm-rejection cooldown. */
export function meldeStiftEnde(jetzt = Date.now()): void {
  stiftAktiv = false;
  letzterStiftKontaktMs = jetzt;
}

/** True while a pen is touching or within `cooldownMs` (default 400 ms) after pen lift. */
export function istImHandballenCooldown(jetzt = Date.now(), cooldownMs = PALM_COOLDOWN_MS): boolean {
  if (stiftAktiv) return true;
  return letzterStiftKontaktMs > 0 && jetzt - letzterStiftKontaktMs < cooldownMs;
}

/** Stable snapshot for `useSyncExternalStore`. */
export function handballenStand(): HandballenStand {
  const nurStift = leseNurStift();
  if (!snapshot || snapshot.nurStift !== nurStift || snapshot.stiftErkannt !== stiftErkannt) {
    snapshot = { nurStift, stiftErkannt };
  }
  return snapshot;
}

export function abonniereHandballen(fn: () => void): () => void {
  hoerer.add(fn);
  return () => {
    hoerer.delete(fn);
  };
}

/** Shared tooltip for palm-rejection buttons, noting automatic palm rejection after pen detection. */
export function nurStiftTooltip(stand: HandballenStand, sprache: AppSprache = leseAppSprache()): string {
  if (stand.nurStift) {
    return uebersetze(
      sprache,
      "Handballen-Schutz aktiv (Nur Stift): Nur der Stift zeichnet, Finger verschieben die Ansicht.",
      "Palm rejection active: only the stylus draws, fingers pan the view.",
    );
  }
  if (stand.stiftErkannt) {
    return uebersetze(
      sprache,
      "Handballen-Schutz (Nur Stift – automatischer Handballenschutz nach Stifterkennung aktiv): Nur der Stift zeichnet, Finger verschieben die Ansicht.",
      "Palm rejection (automatic after stylus detection): only the stylus draws, fingers pan the view.",
    );
  }
  return uebersetze(
    sprache,
    "Handballen-Schutz (Nur Stift): Nur der Stift zeichnet, Finger verschieben die Ansicht (nach Stifterkennung automatisch aktiv).",
    "Palm rejection: only the stylus draws, fingers pan the view (activates automatically when a stylus is detected).",
  );
}

/** For tests only. */
export function leereHandballenFuerTest(): void {
  stiftErkannt = false;
  stiftAktiv = false;
  letzterStiftKontaktMs = 0;
  nurStiftCache = null;
  snapshot = null;
  loesche(NUR_STIFT_KEY);
  for (const fn of hoerer) fn();
}
