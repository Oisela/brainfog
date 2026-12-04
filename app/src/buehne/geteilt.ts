import { useEffect, useState } from "react";
import { lies, schreib } from "../einstellungen/speicher";

// Whether the tutor window stands beside the view instead of over it (BUEHNE-10, Decided 9. 11.:
// nothing jumps, nothing covers). On a small laptop two columns are too narrow, so he can turn it off.

const KEY = "lern.buehneGeteilt";

/** From this window width on the window stands beside the view, unless he chose otherwise. */
export const GETEILT_AB = 1400;

/** His choice ("an"/"aus") wins; without one the width of the window decides. */
export function istGeteilt(gemerkt: string | null, breite: number): boolean {
  return gemerkt === "an" || (gemerkt !== "aus" && breite >= GETEILT_AB);
}

/** The setting and its switch; the choice is kept, the default follows the window width. */
export function useGeteilt(): [boolean, (an: boolean) => void] {
  const [gemerkt, setGemerkt] = useState(() => lies(KEY));
  const [breite, setBreite] = useState(() => window.innerWidth);
  useEffect(() => {
    const onGroesse = () => setBreite(window.innerWidth);
    window.addEventListener("resize", onGroesse);
    return () => window.removeEventListener("resize", onGroesse);
  }, []);
  const setze = (an: boolean) => {
    const wert = an ? "an" : "aus";
    schreib(KEY, wert);
    setGemerkt(wert);
  };
  return [istGeteilt(gemerkt, breite), setze];
}
