import { lesezeit } from "./block";
import { pauseNachStimme, tempo } from "./tempo";
import type { BrettOption } from "../../../typen/BrettOption";

export type ChatFrageDaten = {
  brett: string;
  frage: string;
  text: string;
  optionen: BrettOption[];
  kachel?: string;
  /** From the log (`offeneFrage`): `kontrollfrage`, `einstieg` (K7) …; none for a plain question. */
  form?: string;
};

export type SeitenastDaten = {
  brett: string;
  plan?: string | null;
  punkt?: number | null;
  zeile?: number | null;
  /** Number of paused blocks waiting on restStack (0 for abspiel or single paused block). */
  tiefe?: number;
  /** 1-click resume callback registered by BrettAbspielen or abspiel. */
  zurueck: () => void;
};

export type ChatStand = {
  satz: string | null;
  frage: ChatFrageDaten | null;
  angehalten: boolean;
  /** The block that plays right now and the tile of its step; `null` once it waits or nothing plays. */
  spielt: { brett: string; block: string; kachel: string } | null;
  /**
   * "Weiter" of the block on the whiteboard (0.7, G3): the tutor bar shows it beside its field and
   * calls `los`. `frei` once the block is played and no round runs; `null` without a block.
   */
  weiter: { frei: boolean; titel: string; los: (vonTaste?: boolean) => void; lauf?: boolean } | null;
  /**
   * He stopped the lesson (LA1): the block in front of him stands still and the next one is not asked
   * for until "Weiter". Without it a block that ends without a question goes on by itself.
   */
  halt?: boolean;
  /** Prior-knowledge step is open at the start of a lesson: suppresses the competing "Weiter" button. */
  vorwissenOffen?: boolean;
  /** Active side-question branch (Karte 3352): pauses a block or prepared tile and offers 1-click return. */
  seitenast?: SeitenastDaten | null;
  /** What the voice does right now (0.6.5, set by the voice): the sign of the tutor bar shows it first. */
  stimme: "spricht" | "hoert" | "nimmt_auf" | null;
};

let aktuell: ChatStand = { satz: null, frage: null, angehalten: false, spielt: null, weiter: null, seitenast: null, stimme: null };
const hoerer = new Set<() => void>();

function selbeFrage(a: ChatFrageDaten | null, b: ChatFrageDaten | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.brett === b.brett &&
    a.frage === b.frage &&
    a.text === b.text &&
    a.kachel === b.kachel &&
    a.optionen.length === b.optionen.length &&
    a.optionen.every((o, i) => o.text === b.optionen[i].text && o.erklaerung === b.optionen[i].erklaerung)
  );
}

/** Shared state between the playing whiteboard and the tutor bar: current sentence, open question, paused flag. */
export const chat = {
  zustand: (): ChatStand => aktuell,
  abonniere(fn: () => void): () => void {
    hoerer.add(fn);
    return () => {
      hoerer.delete(fn);
    };
  },
  setze(teil: Partial<ChatStand>): void {
    const neu: ChatStand = {
      satz: teil.satz !== undefined ? teil.satz : aktuell.satz,
      frage: teil.frage !== undefined ? (selbeFrage(teil.frage, aktuell.frage) ? aktuell.frage : teil.frage) : aktuell.frage,
      angehalten: teil.angehalten !== undefined ? teil.angehalten : aktuell.angehalten,
      spielt: teil.spielt !== undefined ? teil.spielt : aktuell.spielt,
      weiter: teil.weiter !== undefined ? teil.weiter : aktuell.weiter,
      stimme: teil.stimme !== undefined ? teil.stimme : aktuell.stimme,
      halt: teil.halt !== undefined ? teil.halt : aktuell.halt,
      vorwissenOffen: teil.vorwissenOffen !== undefined ? teil.vorwissenOffen : aktuell.vorwissenOffen,
      seitenast: teil.seitenast !== undefined ? teil.seitenast : aktuell.seitenast,
    };
    const s = neu.spielt, a = aktuell.spielt;
    if (s && a && s.brett === a.brett && s.block === a.block && s.kachel === a.kachel) neu.spielt = a;
    const w = neu.weiter, v = aktuell.weiter;
    if (w && v && w.frei === v.frei && w.titel === v.titel && w.los === v.los && w.lauf === v.lauf) neu.weiter = v;
    const sa = neu.seitenast, sb = aktuell.seitenast;
    if (sa && sb && sa.brett === sb.brett && sa.plan === sb.plan && sa.punkt === sb.punkt && sa.zeile === sb.zeile && sa.tiefe === sb.tiefe && sa.zurueck === sb.zurueck) {
      neu.seitenast = sb;
    }
    if ((Object.keys(neu) as (keyof ChatStand)[]).every((k) => neu[k] === aktuell[k])) return;
    aktuell = neu;
    for (const fn of hoerer) fn();
  },
};

/** Speaks one sentence and resolves once it is said; `ende` cuts it off (pause, next step, board closed). */
export type Sprecher = (satz: string, ende?: AbortSignal) => Promise<void>;
let sprecher: Sprecher | null = null;

/** The voice signs on here (0.6.5, S2) and off again with `null`. */
export function meldeSprecher(s: Sprecher | null): void {
  sprecher = s;
}

/**
 * The agreement "gesprochen" (0.7, G3): resolves when the sentence of a step is said, and the
 * whiteboard waits for that before its next step. Without a voice, or when the voice fails, it is
 * the time the sentence takes to read (`lesezeit`, by the tempo). Never rejects; cut off by `ende`
 * it resolves right away and cleans up its timer and listener. With a voice the next step comes a
 * pause after the sentence (`pauseNachStimme`).
 */
export function spricht(satz: string | undefined, ende?: AbortSignal): Promise<void> {
  const warte = (ms: number) =>
    new Promise<void>((fertig) => {
      if (ende?.aborted) return fertig();
      const ab = () => {
        clearTimeout(t);
        fertig();
      };
      const t = setTimeout(() => {
        ende?.removeEventListener("abort", ab);
        fertig();
      }, ms);
      ende?.addEventListener("abort", ab, { once: true });
    });
  const gelesen = () => warte(lesezeit(satz, tempo.wert()));
  // With the voice the pause before the next step is the tempo's too, not only the reading time.
  const pause = () => warte(pauseNachStimme(tempo.wert()));
  if (ende?.aborted) return Promise.resolve();
  return sprecher && satz ? sprecher(satz, ende).then(pause, gelesen) : gelesen();
}
