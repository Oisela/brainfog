import type { Kiste } from "./geometrie";

/**
 * Below this zoom every tile is a light box (card #580), as applet frames already are (brainfog#11).
 * Lowered from 0.35 to 0.14 (Alessio 16. 12.): wide A4 exam/exercise boards sit around 20–30 % zoom
 * in overview and must stay readable instead of turning into blank grey boxes.
 */
export const FERN_AB = 0.14;

export const istFern = (k: number) => k < FERN_AB;

/**
 * Below this zoom the board is an overview (UI1): the small board font (18 px) is under 13 px on
 * screen, so the labels of a lesson's way grow against the zoom and its menus step aside.
 */
export const UEBERBLICK_AB = 0.7;

export const istUeberblick = (k: number) => k < UEBERBLICK_AB;

/**
 * The rooms a lesson keeps for tiles to come (`.weg-platzhalter`, weg.platz.tsx), read from their
 * inline place: "Ganzes Brett" shows the whole way, not only what already lies (UI1).
 */
export function wegPlaetze(welt: HTMLElement | null): Kiste[] {
  return [...(welt?.querySelectorAll<HTMLElement>(".weg-platzhalter") ?? [])].flatMap((n) => {
    const [x, y, b, h] = [n.style.left, n.style.top, n.style.width, n.style.height].map(Number.parseFloat);
    return [x, y, b, h].every(Number.isFinite) && b > 0 && h > 0 ? [{ x, y, b, h }] : [];
  });
}

/**
 * Marks the tiles in `welt` that are out of view of `raum` with `data-weg`, straight on the DOM:
 * a pan must not render the board again. Applet frames watch themselves (`RahmenKarte`). Without
 * IntersectionObserver (tests, old webviews) every tile stays drawn.
 */
export function beobachteWeg(welt: HTMLElement, raum: HTMLElement): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  // A full screen margin around the viewport: tiles stay drawn while panning across wide raster boards.
  // Loading tiles (`aria-busy="true"`) stay visible so scrolling away never hides them (AB1).
  const io = new IntersectionObserver(
    (eintraege) =>
      eintraege.forEach((e) =>
        e.target.toggleAttribute("data-weg", !e.isIntersecting && e.target.getAttribute("aria-busy") !== "true"),
      ),
    { root: raum, rootMargin: "100%" },
  );
  welt.querySelectorAll(".brett-el:not(.brett-karte)").forEach((el) => io.observe(el));
  return () => io.disconnect();
}
