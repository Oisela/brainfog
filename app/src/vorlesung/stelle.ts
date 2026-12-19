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

export interface ZeitmarkeStelle {
  sekunde: number;
  ton_ms?: number;
}

/** Exact second on the sound track from a marker (FL10A); `null` on negative or invalid values. */
export function sekundeAusZeitmarke(m: ZeitmarkeStelle): number | null {
  if (m.ton_ms !== undefined) {
    if (!Number.isInteger(m.ton_ms) || m.ton_ms < 0) return null;
    return m.ton_ms / 1000;
  }
  if (!Number.isFinite(m.sekunde) || m.sekunde < 0) return null;
  return m.sekunde;
}

/** Formats a marker timestamp as `h:mm:ss`, adding `.mmm` when millisecond precision is set. */
export function zeitmarkeLabel(m: ZeitmarkeStelle): string {
  const sek = sekundeAusZeitmarke(m);
  if (sek === null) return "";
  const ganz = Math.floor(sek);
  if (m.ton_ms === undefined) return minute(ganz);
  const rest = Math.round(m.ton_ms - ganz * 1000);
  return rest === 0 ? minute(ganz) : `${minute(ganz)}.${String(rest).padStart(3, "0")}`;
}

/** Exact jump window for a linked marker (`ton_ms` or `sekunde`, without the 30 s lead-in). */
export function sprungStelle(
  m: ZeitmarkeStelle,
  dauer: number,
): { von: number; bis: number } | null {
  const von = sekundeAusZeitmarke(m);
  if (von === null || !Number.isFinite(dauer) || dauer < 0) return null;
  if (dauer > 0 && von > dauer) return null;
  return { von, bis: dauer > 0 ? Math.min(dauer, von + 60) : von + 60 };
}
