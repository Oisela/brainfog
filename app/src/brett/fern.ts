import type { Kiste } from "./geometrie";

/**
 * Below this zoom every tile is a light box (card #580), as applet frames already are (brainfog#11).
 * Why 0.35: the small board font (16 px) is then under 6 px on screen and can't be read anyway,
 * while formulas, images and PDF pages would still be painted on every frame of a pan.
 */
export const FERN_AB = 0.35;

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
  // A margin of half a screen: a tile is drawn again before it comes into view.
  // Loading tiles (`aria-busy="true"`) stay visible so scrolling away never hides them (AB1).
  const io = new IntersectionObserver(
    (eintraege) =>
      eintraege.forEach((e) =>
        e.target.toggleAttribute("data-weg", !e.isIntersecting && e.target.getAttribute("aria-busy") !== "true"),
      ),
    { root: raum, rootMargin: "50%" },
  );
  welt.querySelectorAll(".brett-el:not(.brett-karte)").forEach((el) => io.observe(el));
  return () => io.disconnect();
}
