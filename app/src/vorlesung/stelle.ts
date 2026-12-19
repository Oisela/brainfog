/** The part of the sound that plays for a place of the text (VL6): from a few seconds before to a minute after. */
export interface Spieler {
  currentTime: number;
  src: string;
  play(): Promise<void>;
  pause(): void;
  addEventListener(art: "timeupdate" | "ended", f: () => void): void;
}

export type SpielerBauer = (url: string) => Spieler;

export interface Lauf {
  stopp(): void;
}

/**
 * Plays `url` from second `von` to second `bis` and stops itself there. A new place stops the one
 * before: the caller keeps the returned run and stops it first.
 */
export function spieleStelle(
  url: string,
  von: number,
  bis: number,
  bauer: SpielerBauer,
): Lauf {
  const s = bauer(url);
  let aus = false;
  const stopp = () => {
    if (aus) return;
    aus = true;
    s.pause();
  };
  s.currentTime = von;
  s.addEventListener("timeupdate", () => {
    if (s.currentTime >= bis) stopp();
  });
  s.addEventListener("ended", stopp);
  void s.play().catch(stopp);
  return { stopp };
}

/** `h:mm:ss` for a second of the lecture. */
export function minute(sekunde: number): string {
  const h = Math.floor(sekunde / 3600);
  const m = Math.floor(sekunde / 60) % 60;
  const s = sekunde % 60;
  return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
