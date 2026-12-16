import { tauriBrettApi } from "../../brett/api";

// DEV: a lesson or exercise board played step by step from the dev strip ("◀ 3/9 ▶"). Each step
// lays what it adds; going to step n clears the board and lays steps 1..n again, so back works too.
// `zuletzt` tells a step whether it is the newest, for what only shows while it is fresh (loading veil);
// `ziel` lets an early step draw a state a later step changes (the sheet's progress).

export type Schritt = { name: string; lege: (zuletzt: boolean, ziel: number) => Promise<void> };
type Lauf = { brett: string; titel: string; schritte: Schritt[]; n: number };

let lauf: Lauf | null = null;
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};

export const ablauf = {
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => void hoerer.delete(h);
  },
  jetzt: () => lauf,
  async starte(brett: string, titel: string, schritte: Schritt[]) {
    lauf = { brett, titel, schritte, n: 0 };
    await ablauf.gehe(1);
  },
  async gehe(n: number) {
    if (!lauf) return;
    const l = lauf;
    const ziel = Math.max(1, Math.min(l.schritte.length, n));
    for (const e of (await tauriBrettApi.lesen(l.brett)).elemente) await tauriBrettApi.anhaengen(l.brett, { art: "brett_weg", wer: "ich", id: e.id });
    for (let i = 0; i < ziel; i++) await l.schritte[i].lege(i === ziel - 1, ziel);
    lauf = { ...l, n: ziel };
    melde();
  },
};
