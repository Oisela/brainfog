/**
 * Below this zoom every tile is a light box (card #580), as applet frames already are (brainfog#11).
 * Why 0.35: the small board font (16 px) is then under 6 px on screen and can't be read anyway,
 * while formulas, images and PDF pages would still be painted on every frame of a pan.
 */
export const FERN_AB = 0.35;

export const istFern = (k: number) => k < FERN_AB;

/**
 * Marks the tiles in `welt` that are out of view of `raum` with `data-weg`, straight on the DOM:
 * a pan must not render the board again. Applet frames watch themselves (`RahmenKarte`). Without
 * IntersectionObserver (tests, old webviews) every tile stays drawn.
 */
export function beobachteWeg(welt: HTMLElement, raum: HTMLElement): () => void {
  if (typeof IntersectionObserver === "undefined") return () => {};
  // A margin of half a screen: a tile is drawn again before it comes into view.
  const io = new IntersectionObserver(
    (eintraege) => eintraege.forEach((e) => e.target.toggleAttribute("data-weg", !e.isIntersecting)),
    { root: raum, rootMargin: "50%" },
  );
  welt.querySelectorAll(".brett-el:not(.brett-karte)").forEach((el) => io.observe(el));
  return () => io.disconnect();
}
