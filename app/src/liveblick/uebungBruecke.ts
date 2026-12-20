import type { PlanStand } from "../../../typen/PlanStand";
import type { Quelle } from "./api";

export interface UebungLiveBlickWunsch {
  brett: string;
  aufgabe: string | null;
  titel: string | null;
}

export interface UebungLiveBlickKontext extends UebungLiveBlickWunsch {
  quelle: Quelle;
}

type HostHandler = (wunsch: UebungLiveBlickWunsch) => void;

let vorgemerkt: UebungLiveBlickWunsch | null = null;
let aktiv: UebungLiveBlickKontext | null = null;
let host: HostHandler | null = null;
const lauscher = new Set<() => void>();

const melde = () => {
  for (const l of lauscher) l();
};

const gleichKontext = (a: UebungLiveBlickKontext | null, b: UebungLiveBlickKontext | null) =>
  a === b ||
  (!!a &&
    !!b &&
    a.brett === b.brett &&
    a.aufgabe === b.aufgabe &&
    a.titel === b.titel &&
    a.quelle === b.quelle);

/** Extracts active task number and title (plus active part title if present) from a running exercise plan. */
export function uebungAufgabeAusPlan(
  s: PlanStand | null,
): { aufgabe: string | null; titel: string | null } | null {
  if (s?.ablauf !== "uebung" || s.fertig) return null;
  const i = s.schritte.findIndex((p) => p.stand === "aktuell");
  if (i < 0) return null;
  const schritt = s.schritte[i];
  const m = schritt.titel.match(/(\d+)(?:\.(\d+))?/);
  const nach = m?.[2] ? Number(m[2]) : 0;
  const aufgabe = !m ? String(i + 1) : nach > 0 ? String(nach) : String(Number(m[1]));
  const teil = schritt.teile?.find((t) => t.stand === "aktuell")?.titel?.trim();
  const haupt = schritt.titel.trim();
  const titel = teil ? (haupt ? `${haupt} · ${teil}` : teil) : haupt || null;
  return { aufgabe, titel };
}

/**
 * Small reactive bridge connecting a running exercise whiteboard to the existing `LiveBlickAnschluss`
 * host without duplicating Live-Blick state or changing `HansLeiste.tsx`.
 */
export const uebungLiveBlick = {
  stand: (): UebungLiveBlickKontext | null => aktiv,

  abonniere(l: () => void): () => void {
    lauscher.add(l);
    return () => {
      lauscher.delete(l);
    };
  },

  registriereHost(h: HostHandler): () => void {
    host = h;
    return () => {
      if (host !== h) return;
      host = null;
      vorgemerkt = null;
      if (aktiv !== null) {
        aktiv = null;
        melde();
      }
    };
  },

  /** Opens Live-Blick for `wunsch`; returns `false` when no main-window Live-Blick host is mounted. */
  oeffne(wunsch: UebungLiveBlickWunsch): boolean {
    if (!host) return false;
    vorgemerkt = wunsch;
    host(wunsch);
    return true;
  },

  /** Promotes a pending exercise request (or updates an already bound exercise) once a source is active. */
  bindeQuelle(quelle: Quelle): void {
    const basis = vorgemerkt ?? aktiv;
    vorgemerkt = null;
    if (!basis) return;
    const neu: UebungLiveBlickKontext = { ...basis, quelle };
    if (!gleichKontext(aktiv, neu)) {
      aktiv = neu;
      melde();
    }
  },

  /** Drops a pending request when `QuelleWahlDialog` closes without starting a source. */
  verwerfeVorgemerkt(): void {
    vorgemerkt = null;
  },

  /** Keeps task number and title aligned as the learner advances within the same exercise board. */
  aktualisiereUebung(brett: string, aufgabe: string | null, titel: string | null): void {
    if (!aktiv || aktiv.brett !== brett) return;
    const neu: UebungLiveBlickKontext = { ...aktiv, aufgabe, titel };
    if (!gleichKontext(aktiv, neu)) {
      aktiv = neu;
      melde();
    }
  },

  /** Detaches the exercise context for `brett` without stopping the user's Live-Blick session. */
  loeseUebung(brett: string): void {
    if (vorgemerkt?.brett === brett) vorgemerkt = null;
    if (aktiv?.brett !== brett) return;
    aktiv = null;
    melde();
  },

  /** Clears the exercise binding when Live-Blick stops. */
  leere(): void {
    vorgemerkt = null;
    if (aktiv === null) return;
    aktiv = null;
    melde();
  },
};

/** Attaches `uebung_liveblick` only while active on the matching Tutor exercise board; else returns `kontext` unchanged. */
export function mitUebungLiveBlick<
  T extends {
    ansicht: string;
    brett?: { id: string } | null;
    uebung_liveblick?: UebungLiveBlickKontext | null;
  },
>(kontext: T): T {
  if (
    !aktiv ||
    kontext.ansicht !== "tutor" ||
    kontext.uebung_liveblick !== undefined ||
    kontext.brett?.id !== aktiv.brett
  ) {
    return kontext;
  }
  return { ...kontext, uebung_liveblick: aktiv };
}
