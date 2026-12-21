import type { PlanStand } from "../../../typen/PlanStand";
import type { Quelle } from "./api";

export interface UebungLiveBlickWunsch {
  brett: string;
  aufgabe: string | null;
  titel: string | null;
  seite?: number | null;
}

export interface UebungLiveBlickKontext extends UebungLiveBlickWunsch {
  quelle: Quelle;
}

export interface DirektBlattHost {
  starten: (wunsch: UebungLiveBlickWunsch, initialFrameUrl: string) => Promise<boolean>;
  frame: (pngUrl: string) => Promise<void>;
  stoppen: () => Promise<void>;
}

type HostHandler = (wunsch: UebungLiveBlickWunsch) => void;

let vorgemerkt: UebungLiveBlickWunsch | null = null;
let aktiv: UebungLiveBlickKontext | null = null;
let aktivBlattId: string | null = null;
let host: HostHandler | null = null;
let direktHost: DirektBlattHost | null = null;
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
    a.quelle === b.quelle &&
    (a.seite ?? null) === (b.seite ?? null));

const baueKontext = (basis: UebungLiveBlickWunsch, quelle: Quelle): UebungLiveBlickKontext => {
  const out: UebungLiveBlickKontext = {
    brett: basis.brett,
    aufgabe: basis.aufgabe,
    titel: basis.titel,
    quelle,
  };
  if (basis.seite != null) out.seite = basis.seite;
  return out;
};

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
 * Small reactive bridge connecting a running exercise whiteboard or embedded writing sheet to the
 * existing `LiveBlickAnschluss` host without duplicating Live-Blick state or changing `HansLeiste.tsx`.
 */
export const uebungLiveBlick = {
  stand: (): UebungLiveBlickKontext | null => aktiv,

  aktivesBlatt: (): string | null => aktivBlattId,

  abonniere(l: () => void): () => void {
    lauscher.add(l);
    return () => {
      lauscher.delete(l);
    };
  },

  registriereHost(h: HostHandler, direkt?: DirektBlattHost): () => void {
    host = h;
    direktHost = direkt ?? null;
    return () => {
      if (host !== h) return;
      host = null;
      direktHost = null;
      vorgemerkt = null;
      const geaendert = aktiv !== null || aktivBlattId !== null;
      aktiv = null;
      aktivBlattId = null;
      if (geaendert) melde();
    };
  },

  /** Opens Live-Blick for `wunsch`; returns `false` when no main-window Live-Blick host is mounted. */
  oeffne(wunsch: UebungLiveBlickWunsch): boolean {
    if (!host) return false;
    vorgemerkt = wunsch;
    host(wunsch);
    return true;
  },

  /**
   * 1-click coupling for the embedded writing sheet: starts Live-Blick directly with source `"blatt"`
   * (skipping the external window picker) and sends the initial page snapshot.
   */
  async starteBlatt(
    blattId: string,
    wunsch: UebungLiveBlickWunsch,
    initialFrameUrl: string,
  ): Promise<boolean> {
    const ziel = direktHost;
    if (!ziel) return false;
    vorgemerkt = wunsch;
    const ok = await ziel.starten(wunsch, initialFrameUrl);
    if (!ok || direktHost !== ziel) {
      if (vorgemerkt === wunsch) vorgemerkt = null;
      return false;
    }
    const neu = baueKontext(wunsch, "blatt");
    const geaendert = aktivBlattId !== blattId || !gleichKontext(aktiv, neu);
    aktiv = neu;
    aktivBlattId = blattId;
    if (geaendert) melde();
    return true;
  },

  /** Pushes a new snapshot from the currently coupled embedded writing sheet. */
  async sendeBlattFrame(blattId: string, pngUrl: string): Promise<void> {
    if (!direktHost || aktivBlattId !== blattId) return;
    await direktHost.frame(pngUrl);
  },

  /** Updates page number (and optional task metadata) for the currently coupled writing sheet. */
  aktualisiereBlattSeite(
    blattId: string,
    seite: number,
    aufgabe?: string | null,
    titel?: string | null,
  ): void {
    if (!aktiv || aktivBlattId !== blattId) return;
    const neu = baueKontext(
      {
        brett: aktiv.brett,
        aufgabe: aufgabe === undefined ? aktiv.aufgabe : aufgabe,
        titel: titel === undefined ? aktiv.titel : titel,
        seite,
      },
      aktiv.quelle,
    );
    if (!gleichKontext(aktiv, neu)) {
      aktiv = neu;
      melde();
    }
  },

  /** Stops the embedded writing-sheet Live-Blick session when this sheet is the active source. */
  async beendeBlatt(blattId: string): Promise<void> {
    if (aktivBlattId !== blattId) return;
    aktivBlattId = null;
    if (direktHost) {
      await direktHost.stoppen();
    } else {
      aktiv = null;
      melde();
    }
  },

  /** Promotes a pending exercise request (or updates an already bound exercise) once a source is active. */
  bindeQuelle(quelle: Quelle): void {
    const basis = vorgemerkt ?? aktiv;
    vorgemerkt = null;
    if (!basis) {
      if (quelle !== "blatt" && aktivBlattId !== null) {
        aktivBlattId = null;
        melde();
      }
      return;
    }
    const neu = baueKontext(basis, quelle);
    const blattWeg = quelle !== "blatt" && aktivBlattId !== null;
    if (blattWeg) aktivBlattId = null;
    if (!gleichKontext(aktiv, neu) || blattWeg) {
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
    const neu = baueKontext({ ...aktiv, aufgabe, titel }, aktiv.quelle);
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
    aktivBlattId = null;
    melde();
  },

  /** Clears the exercise binding when Live-Blick stops. */
  leere(): void {
    vorgemerkt = null;
    if (aktiv === null && aktivBlattId === null) return;
    aktiv = null;
    aktivBlattId = null;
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
