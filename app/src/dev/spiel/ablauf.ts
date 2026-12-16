import { tauriBrettApi } from "../../brett/api";
import { KACHEL_FAHREN } from "../../brett/geometrie";

// DEV: a lesson or exercise board played step by step from the dev strip ("◀ 3/9 ▶"). Each step
// lays what it adds; going to step n clears the board and lays steps 1..n again, so back works too.
// `zuletzt` tells a step whether it is the newest, for what only shows while it is fresh (loading veil);
// `ziel` lets an early step draw a state a later step changes (the sheet's progress).

export type Schritt = { name: string; lege: (zuletzt: boolean, ziel: number) => Promise<string | string[] | void> };
type Lauf = { brett: string; titel: string; schritte: Schritt[]; n: number };

let lauf: Lauf | null = null;
let rundeZaehler = 0;
let fahrTimer: number[] = [];
const hoerer = new Set<() => void>();
const melde = () => {
  for (const h of hoerer) h();
};

/** Glides & zooms BrettFlaeche onto the active tile(s) and sets the target for "Zum Tutor". */
export function fahreAufKachel(id: string | string[] | null | undefined) {
  for (const t of fahrTimer) window.clearTimeout(t);
  fahrTimer = [];
  if (!id || (Array.isArray(id) && id.length === 0) || typeof document === "undefined") return;
  const senden = () => document.dispatchEvent(new CustomEvent(KACHEL_FAHREN, { detail: id }));
  fahrTimer = [window.setTimeout(senden, 180), window.setTimeout(senden, 520)];
}

// When he finishes a Kurz-Check ("Fertig"), advance the running lesson automatically (Alessio 16. 12.).
if (typeof window !== "undefined") {
  window.addEventListener("brainfog:kurzcheck-fertig", () => {
    if (!lauf || lauf.n >= lauf.schritte.length) return;
    const naechster = lauf.n + 1;
    window.setTimeout(() => void ablauf.gehe(naechster), 420);
  });
}

export const ablauf = {
  abonniere(h: () => void) {
    hoerer.add(h);
    return () => void hoerer.delete(h);
  },
  jetzt: () => lauf,
  async starte(brett: string, titel: string, schritte: Schritt[], startSchritt = 1) {
    lauf = { brett, titel, schritte, n: 0 };
    await ablauf.gehe(startSchritt);
  },
  async gehe(n: number) {
    if (!lauf) return;
    const meineRunde = ++rundeZaehler;
    const l = lauf;
    const ziel = Math.max(1, Math.min(l.schritte.length, n));
    for (const e of (await tauriBrettApi.lesen(l.brett)).elemente) {
      if (meineRunde !== rundeZaehler) return;
      await tauriBrettApi.anhaengen(l.brett, { art: "brett_weg", wer: "ich", id: e.id });
    }
    let fokusId: string | string[] | undefined;
    for (let i = 0; i < ziel; i++) {
      if (meineRunde !== rundeZaehler) return;
      const id = await l.schritte[i].lege(i === ziel - 1, ziel);
      if (i === ziel - 1 && id) fokusId = id;
    }
    if (meineRunde !== rundeZaehler) return;
    lauf = { ...l, n: ziel };
    melde();
    fahreAufKachel(fokusId);
  },
};
