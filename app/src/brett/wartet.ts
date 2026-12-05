import { ansichtStand } from "../layout/ansichtStand";
import { freiSteuerung } from "../tutor/frei/steuerung";

/**
 * What the tutor holds back while he is not on the page Tutor (SL2). A lesson or exercise that was
 * started from the window on another page does not start talking there: it waits for him and
 * begins when the page Tutor shows. A turn that ends while he is away is marked „fertig“ until he
 * comes back. The status bar shows both.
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
    if (ansichtStand.jetzt() === "tutor" || ansichtStand.jetzt() === null) return los();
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
    if (laufDavor && !laeuft && ansichtStand.jetzt() !== "tutor") {
      fertig = true;
      melde();
    }
    laufDavor = laeuft;
  });
}
