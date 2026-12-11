// Bound states of the finite square well, so the tile shows real energies and real decay
// lengths instead of hand-tuned factors. Dimensionless: z = k·a and z0 = a·sqrt(2mV0)/ħ with
// a = half the well width. Outside the well the wave decays as exp(-kappaA·(|x|/a - 1)).

export interface TopfZustand {
  /** k·a inside the well. */
  z: number;
  /** κ·a outside the well; Infinity for infinitely high walls. */
  kappaA: number;
}

/**
 * State number n (1 = ground state) of a well with strength z0. States alternate in parity:
 * odd n solves z·tan z = sqrt(z0² − z²), even n solves −z·cot z = sqrt(z0² − z²). Each
 * branch has exactly one root in ((n−1)·π/2, n·π/2), which is why plain bisection is enough.
 * Returns null when the well is too shallow to bind state n.
 */
export function topfZustand(n: number, z0: number): TopfZustand | null {
  const unten = ((n - 1) * Math.PI) / 2;
  if (!(z0 > unten)) return null;
  const oben = Math.min((n * Math.PI) / 2, z0);
  const rest = (z: number) => {
    const wurzel = Math.sqrt(Math.max(0, z0 * z0 - z * z));
    return n % 2 === 1 ? z * Math.tan(z) - wurzel : -z / Math.tan(z) - wurzel;
  };
  // Stay a hair inside the interval: tan and cot have their poles exactly on its ends.
  let lo = unten + 1e-9;
  let hi = oben - 1e-9;
  for (let i = 0; i < 60; i++) {
    const mitte = (lo + hi) / 2;
    if (rest(mitte) < 0) lo = mitte;
    else hi = mitte;
  }
  const z = (lo + hi) / 2;
  return { z, kappaA: Math.sqrt(Math.max(0, z0 * z0 - z * z)) };
}

/** The same state for infinitely high walls: the wave vanishes at the wall, z = n·π/2. */
export function topfZustandUnendlich(n: number): TopfZustand {
  return { z: (n * Math.PI) / 2, kappaA: Infinity };
}

/** Wave function at u = x/a, scaled to a maximum of about 1 inside the well. */
export function topfPsi(n: number, zustand: TopfZustand, u: number): number {
  const innen = (v: number) => (n % 2 === 1 ? Math.cos(zustand.z * v) : Math.sin(zustand.z * v));
  if (Math.abs(u) <= 1) return innen(u);
  if (!Number.isFinite(zustand.kappaA)) return 0;
  return innen(Math.sign(u)) * Math.exp(-zustand.kappaA * (Math.abs(u) - 1));
}

/** Zeros of the wave strictly inside the well, as u = x/a. State n has n − 1 of them. */
export function topfKnoten(n: number, zustand: TopfZustand): number[] {
  const knoten: number[] = [];
  const versatz = n % 2 === 1 ? Math.PI / 2 : 0;
  for (let m = -n; m <= n; m++) {
    const u = (versatz + m * Math.PI) / zustand.z;
    if (Math.abs(u) < 1 - 1e-6) knoten.push(u);
  }
  return knoten;
}
