import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";

/** How long the fog and the letters take; the word stands at least this long. */
export const WORT_MS = 3200;
/** The ring is drawn around the word … */
export const RING_MS = 800;
/** … and the page opens through it. */
export const AUF_MS = 900;

let startAktiv = false;
const startHoerer = new Set<() => void>();
const meldeStart = () => {
  for (const h of startHoerer) h();
};

/** Whether the start animation is currently covering the app (VB1): delays startup animations beneath it. */
export const startStand = {
  laeuft: () => startAktiv,
  setze(aktiv: boolean) {
    if (startAktiv === aktiv) return;
    startAktiv = aktiv;
    meldeStart();
  },
  abonniere(h: () => void) {
    startHoerer.add(h);
    return () => void startHoerer.delete(h);
  },
};

// Where each bank of fog starts (angle, distance) and how each letter tumbles in (drop, turn).
const NEBEL = [
  [0, 230],
  [55, 280],
  [120, 200],
  [190, 270],
  [250, 220],
  [310, 250],
] as const;
const BUCHSTABEN = [
  ["B", 14, -8],
  ["r", -18, 6],
  ["a", 10, -5],
  ["ı", -12, 9],
  ["n", 16, -7],
  ["f", -10, 5],
  ["o", 12, -9],
  ["g", -16, 7],
] as const;

/**
 * The start animation (0.8.20, A1): night over the loading app. The word stands as long as the app
 * loads (`bereit`); only then a ring is drawn around it and the page opens through it. A click or a
 * key skips it. The caller leaves it out with "Weniger Bewegung" (einstellungen/darstellung.ts).
 * Decoration: a screen reader gets the app beneath at once.
 */
export function Start({ bereit, onFertig }: { bereit: boolean; onFertig: () => void }) {
  const [wortSteht, setWortSteht] = useState(false);
  // The newest callback, so a re-render of the caller never restarts the last timer.
  const fertig = useRef(onFertig);
  fertig.current = onFertig;
  const oeffnet = bereit && wortSteht;

  useLayoutEffect(() => {
    startStand.setze(true);
    return () => startStand.setze(false);
  }, []);

  useEffect(() => {
    const zeit = window.setTimeout(() => setWortSteht(true), WORT_MS);
    // The key only skips; it must not also press what has the focus beneath.
    const taste = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      fertig.current();
    };
    window.addEventListener("keydown", taste, true);
    return () => {
      window.clearTimeout(zeit);
      window.removeEventListener("keydown", taste, true);
    };
  }, []);

  useEffect(() => {
    if (!oeffnet) return;
    const zeit = window.setTimeout(() => fertig.current(), RING_MS + AUF_MS);
    return () => window.clearTimeout(zeit);
  }, [oeffnet]);

  return (
    <div className={oeffnet ? "startbild oeffnet" : "startbild"} aria-hidden="true" onClick={() => fertig.current()}>
      {NEBEL.map(([winkel, weg], i) => (
        <i
          key={i}
          className={i % 3 === 1 ? "startbild-nebel gruen" : "startbild-nebel"}
          style={{ "--a": `${winkel}deg`, "--d": `${weg}px` } as CSSProperties}
        />
      ))}
      <div className="startbild-wort">
        <b>
          {BUCHSTABEN.map(([zeichen, y, w], i) => (
            <span
              key={i}
              className={zeichen === "ı" ? "licht" : undefined}
              style={{ "--i": i, "--y": `${y}px`, "--w": `${w}deg` } as CSSProperties}
            >
              {zeichen}
            </span>
          ))}
        </b>
        <small>Clear the fog.</small>
      </div>
      <svg className="startbild-ring" viewBox="0 0 200 200">
        <path pathLength={1} d="M104 12C152 9 191 50 188 100 186 148 148 190 98 187 50 186 10 148 12 98 14 52 52 14 108 13" />
      </svg>
    </div>
  );
}
