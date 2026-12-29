import { lies, schreib } from "../einstellungen/speicher";

export const FEEDBACK_LAGE_KEY = "lern.feedback.fenster";
export const FEEDBACK_MIN_BREITE = 280;
export const FEEDBACK_MIN_HOEHE = 220;
export const FEEDBACK_STANDARD_BREITE = 420;
export const FEEDBACK_STANDARD_HOEHE = 460;
export const FEEDBACK_VIEWPORT_RAND = 12;

export type FeedbackSeite = "rechts" | "links";

export interface Viewport {
  breite: number;
  hoehe: number;
}

export interface FeedbackFensterLage {
  seite: FeedbackSeite;
  x?: number;
  y?: number;
  width?: number;
  height?: number;
}

export interface ViewportGrenzen {
  randX: number;
  randY: number;
  maxBreite: number;
  maxHoehe: number;
  minBreite: number;
  minHoehe: number;
}

const STANDARD_LAGE: FeedbackFensterLage = { seite: "rechts" };

const klemme = (wert: number, min: number, max: number) => Math.min(Math.max(wert, min), max);

const endlicheZahl = (v: unknown): number | undefined =>
  typeof v === "number" && Number.isFinite(v) ? v : undefined;

const positiveZahl = (v: unknown): number | undefined => {
  const n = endlicheZahl(v);
  return n !== undefined && n > 0 ? n : undefined;
};

/** Normalizes any untrusted or partial placement record into rounded, valid fields. */
function normalisiereLage(p: Record<string, unknown>): FeedbackFensterLage {
  const ergebnis: FeedbackFensterLage = {
    seite: p.seite === "links" ? "links" : "rechts",
  };
  const x = endlicheZahl(p.x);
  const y = endlicheZahl(p.y);
  if (x !== undefined && y !== undefined) {
    ergebnis.x = Math.round(x);
    ergebnis.y = Math.round(y);
  }
  const width = positiveZahl(p.width);
  const height = positiveZahl(p.height);
  if (width !== undefined) ergebnis.width = Math.round(width);
  if (height !== undefined) ergebnis.height = Math.round(height);
  return ergebnis;
}

/** Shared viewport margins and min/max size bounds for clamping and interactive resizing. */
export function viewportGrenzen(viewport: Viewport): ViewportGrenzen {
  const randX = viewport.breite > FEEDBACK_VIEWPORT_RAND * 2 ? FEEDBACK_VIEWPORT_RAND : 0;
  const randY = viewport.hoehe > FEEDBACK_VIEWPORT_RAND * 2 ? FEEDBACK_VIEWPORT_RAND : 0;
  const maxBreite = Math.max(1, Math.floor(viewport.breite - randX * 2));
  const maxHoehe = Math.max(1, Math.floor(viewport.hoehe - randY * 2));
  return {
    randX,
    randY,
    maxBreite,
    maxHoehe,
    minBreite: Math.min(FEEDBACK_MIN_BREITE, maxBreite),
    minHoehe: Math.min(FEEDBACK_MIN_HOEHE, maxHoehe),
  };
}

/** Reads the persisted feedback window placement and size; falls back cleanly on corrupt or missing data. */
export function liesFeedbackLage(): FeedbackFensterLage {
  const raw = lies(FEEDBACK_LAGE_KEY);
  if (!raw) return { ...STANDARD_LAGE };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return { ...STANDARD_LAGE };
    return normalisiereLage(parsed as Record<string, unknown>);
  } catch {
    return { ...STANDARD_LAGE };
  }
}

/** Persists the current feedback window placement and size to localStorage. */
export function schreibFeedbackLage(lage: FeedbackFensterLage): void {
  schreib(FEEDBACK_LAGE_KEY, JSON.stringify(normalisiereLage(lage as unknown as Record<string, unknown>)));
}

/**
 * Clamps position and size inside the current viewport so title bar, close button and minimum
 * dimensions always remain accessible — even after moving between monitors or shrinking the window.
 */
export function klemmeFeedbackLage(
  lage: FeedbackFensterLage,
  viewport: Viewport,
  gemessen?: { breite?: number; hoehe?: number },
): FeedbackFensterLage {
  const seite: FeedbackSeite = lage.seite === "links" ? "links" : "rechts";
  if (
    !Number.isFinite(viewport.breite) ||
    viewport.breite <= 0 ||
    !Number.isFinite(viewport.hoehe) ||
    viewport.hoehe <= 0
  ) {
    return { ...lage, seite };
  }

  const { randX, randY, maxBreite, maxHoehe, minBreite, minHoehe } = viewportGrenzen(viewport);

  const widthRaw = positiveZahl(lage.width);
  const heightRaw = positiveZahl(lage.height);
  const width = widthRaw !== undefined ? Math.round(klemme(widthRaw, minBreite, maxBreite)) : undefined;
  const height = heightRaw !== undefined ? Math.round(klemme(heightRaw, minHoehe, maxHoehe)) : undefined;

  const ergebnis: FeedbackFensterLage = { seite };
  const xRaw = endlicheZahl(lage.x);
  const yRaw = endlicheZahl(lage.y);
  if (xRaw !== undefined && yRaw !== undefined) {
    const aktBreite =
      width ??
      (gemessen?.breite && gemessen.breite > 0
        ? Math.min(gemessen.breite, maxBreite)
        : Math.min(FEEDBACK_STANDARD_BREITE, maxBreite));
    const aktHoehe =
      height ??
      (gemessen?.hoehe && gemessen.hoehe > 0
        ? Math.min(gemessen.hoehe, maxHoehe)
        : Math.min(FEEDBACK_STANDARD_HOEHE, maxHoehe));
    const maxX = Math.max(randX, viewport.breite - aktBreite - randX);
    const maxY = Math.max(randY, viewport.hoehe - aktHoehe - randY);
    ergebnis.x = Math.round(klemme(xRaw, randX, maxX));
    ergebnis.y = Math.round(klemme(yRaw, randY, maxY));
  }
  if (width !== undefined) ergebnis.width = width;
  if (height !== undefined) ergebnis.height = height;
  return ergebnis;
}
