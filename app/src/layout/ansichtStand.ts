import type { AnsichtId } from "./ansichten";

/**
 * Which page is shown now (SL2), for pieces outside the shell that must not act while he is
 * elsewhere: the tutor does not start talking on a board he does not look at.
 */
let jetzt: AnsichtId | null = null;
const hoerer = new Set<() => void>();

export const ansichtStand = {
  setze(a: AnsichtId) {
    if (a === jetzt) return;
    jetzt = a;
    for (const f of hoerer) f();
  },
  jetzt: (): AnsichtId | null => jetzt,
  /** On the page Tutor, or before the shell said anything (tests, start-up). */
  beiTutor: (): boolean => jetzt === null || jetzt === "tutor",
  abonniere(f: () => void) {
    hoerer.add(f);
    return () => void hoerer.delete(f);
  },
};
