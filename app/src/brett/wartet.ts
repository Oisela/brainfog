import { ansichtStand } from "../layout/ansichtStand";
import { freiSteuerung } from "../tutor/frei/steuerung";

/**
 * What the tutor holds back while he is not on the page Tutor (SL2). A lesson or exercise that was
 * started from the window on another page does not start talking there: it waits for him and
 * begins when the page Tutor shows. A turn of the board that ends while he is away is marked „fertig“ until he
 * comes back, and it is not read aloud (`sprache/leiste.ts`). The status bar shows both.
 */
const wartend = new Map<string, () => Promise<void>>();
let fertig = false;
let stand = { wartet: false, fertig: false };
const hoerer = new Set<() => void>();
const melde = () => {
  const neu = { wartet: wartend.size > 0, fertig };
  if (neu.wartet !== stand.wartet || neu.fertig !== stand.fertig) stand = neu;
  for (const f of hoerer) f();
};

export const tutorWartet = {
  /** Starts at once on the page Tutor, else when he gets there. */
  starte(brett: string, los: () => Promise<void>): Promise<void> {
    if (ansichtStand.beiTutor()) return los();
    wartend.set(brett, los);
    melde();
    return Promise.resolve();
  },
  hat: (brett: string | null): boolean => !!brett && wartend.has(brett),
  stand: () => stand,
  abonniere(f: () => void) {
    hoerer.add(f);
    return () => void hoerer.delete(f);
  },
  /** For tests only. */
  leere() {
    wartend.clear();
    fertig = false;
    melde();
  },
};

let laufDavor = false;
/** The running turn began on the page Tutor, so it belongs to the board and not to a free question elsewhere. */
let zugAmBrett = true;
let beobachtet = false;
/** Called once by the shell: starts what waited when the page Tutor shows, marks turns that ended away. */
export function beobachteTutorWartet(): void {
  if (beobachtet) return;
  beobachtet = true;
  ansichtStand.abonniere(() => {
    if (ansichtStand.jetzt() !== "tutor") return;
    fertig = false;
    const los = [...wartend.values()];
    wartend.clear();
    melde();
    for (const l of los) void l().catch(() => {});
  });
  freiSteuerung.abonniere(() => {
    const laeuft = freiSteuerung.laeuft();
    if (!laufDavor && laeuft) zugAmBrett = ansichtStand.beiTutor();
    // Only a turn of the board: a free question asked in the bar of another page says nothing about the exercise.
    if (laufDavor && !laeuft && zugAmBrett && !ansichtStand.beiTutor()) {
      fertig = true;
      melde();
    }
    laufDavor = laeuft;
  });
}
