import { useEffect, useSyncExternalStore } from "react";

/**
 * Where the exercise's buttons can sit on the board (UK1): the cover while his start is open, the
 * foot of the solution tile after. Each of them says so while it is mounted. Where there is none
 * (no tile lies yet, no room for the cover) the buttons stay in the tutor window, as before.
 */
export type LoesungsOrt = "verdeckt" | "fuss";

const da = new Map<string, number>();
const hoerer = new Set<() => void>();
const schluessel = (art: LoesungsOrt, brett: string) => `${art}:${brett}`;
const melde = () => hoerer.forEach((f) => f());

/** Mounted inside the place: tells the buttons there is room for them on the board. */
export function OrtMarke({ art, brett }: { art: LoesungsOrt; brett: string | null }) {
  useEffect(() => {
    if (!brett) return;
    const k = schluessel(art, brett);
    da.set(k, (da.get(k) ?? 0) + 1);
    melde();
    return () => {
      da.set(k, (da.get(k) ?? 1) - 1);
      melde();
    };
  }, [art, brett]);
  return null;
}

/** Whether the place is there now. */
export function useOrtDa(art: LoesungsOrt, brett: string | null): boolean {
  return useSyncExternalStore(
    (f) => {
      hoerer.add(f);
      return () => void hoerer.delete(f);
    },
    () => !!brett && (da.get(schluessel(art, brett)) ?? 0) > 0,
  );
}
