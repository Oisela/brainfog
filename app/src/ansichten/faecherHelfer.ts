import { kontrastFarbe } from "../einstellungen/darstellung";

/** Subject color: the one chosen (`farbe`, 0.8.20) adjusted to WCAG AA on `--paper`, else x1–x5 by position. */
export function fachFarbe(index: number, farbe?: string | null): string {
  const sauber = farbe?.trim();
  return sauber ? kontrastFarbe(sauber) : `var(--x${(index % 5) + 1})`;
}
