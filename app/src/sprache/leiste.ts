import { ansichtStand } from "../layout/ansichtStand";
import { chat, meldeSprecher, spricht, type Sprecher } from "../brett/chat";
import { lies, schreib } from "../einstellungen/speicher";
import { trenneWerkzeuge } from "../tutor/TutorAntwort";
import type { Aufnahme } from "./aufnahme";
import { gemerkteRegeln, stimmeSprecher, type LiveApi, type neuerLive } from "./live";

export const VORLESEN_KEY = "lern.vorlesen";

export interface LeisteZustand {
  /** "Vorlesen" as he set it; in the live mode it is on whatever this says. */
  vorlesen: boolean;
  /** One sentence when the voice failed. */
  fehler: string | null;
  /** The voice holds where it is until he goes on (VP1). */
  pausiert: boolean;
  /** The active conversation (free tutor or lesson) is currently answering a question. */
  verarbeitet: boolean;
}

interface Teile {
  api: LiveApi;
  live: ReturnType<typeof neuerLive>;
  aufnahme: Aufnahme;
  steuerung: Gespraech;
}

/** A talk with the tutor as far as the bar reads it: the free tutor or the column of a lesson. */
export interface Gespraech {
  /** `live`: the answer so far while it streams. */
  zustand: () => { frage: string | null; live?: string | null; stand: { verlauf: { antwort: string }[] } | null };
  abonniere: (f: () => void) => () => void;
}

/**
 * An answer as speakable text: no tool lines, no Markdown marks. While it streams (`laeuft`) a
 * tool line may stand there half written; it is left out like a whole one.
 */
// shortcut: a formula `$…$` in a plain answer is read as it stands; strip it once he hears it.
const sprechbar = (antwort: string, laeuft = false) =>
  trenneWerkzeuge(laeuft ? antwort.replace(/(^|\n)\*Werkzeug[^\n]*$/, "$1") : antwort).text.replace(/[*#`_]/g, "");

/**
 * The finished sentences of a text and what is left (LF1): each goes to the voice as soon as it
 * stands, so the first word comes before the answer is done. A sentence ends at `.`, `!`, `?` or
 * `…` before a space, or at a line break. A word of up to two letters before the point ("z.",
 * "B.", "1.", "ca.") does not end one, nor a longer abbreviation of [`ABKUERZUNG`], nor a mark
 * inside a formula `$…$` or `$$…$$` (#2343), and neither does a piece shorter than [`KURZ`]: each
 * call costs the voice a fresh start. A decision needs only the text up to the mark and the space
 * after it, so a stream cut anywhere gives the same sentences as the whole answer.
 */
export function saetze(text: string): { fertig: string[]; rest: string } {
  const fertig: string[] = [];
  let start = 0;
  for (const m of text.matchAll(/[.!?…]+(?=\s)|\n+/g)) {
    const ende = m.index + m[0].length;
    const bis = text.slice(start, m.index + 1);
    if (m[0][0] === "." && (/(^|[\s(„"])\S{1,3}$/.test(bis) || ABKUERZUNG.test(bis))) continue;
    if ((bis.match(/\$\$|\$/g)?.length ?? 0) % 2) continue;
    const satz = text.slice(start, ende).trim();
    if (satz.length < KURZ) continue;
    fertig.push(satz);
    start = ende;
  }
  return { fertig, rest: text.slice(start).trim() };
}
const KURZ = 12;
/** Abbreviations of three letters and more; shorter ones the rule of two letters catches. */
const ABKUERZUNG = /(^|[\s(„"])(Abb|Aufg|Bsp|bspw|bzgl|bzw|etc|evtl|exkl|ggf|inkl|insb|Kap|Prof|resp|Tab|usw|vgl)\.$/i;

/**
 * The voice buttons of the tutor bar (0.6.5, S5a): "Vorlesen" on or off, remembered over a restart,
 * and the live mode beside dictation. Dictation and the live mode share the one microphone, so
 * dictation switches the live mode off. A step of the whiteboard is spoken through `spricht`; an
 * answer without a block has no step, so it is read here once the round is over.
 */
export function neueLeiste({ api, live, aufnahme, steuerung: start }: Teile) {
  let z: LeisteZustand = {
    vorlesen: lies(VORLESEN_KEY) === "an",
    fehler: null,
    pausiert: false,
    verarbeitet: start.zustand().frage !== null,
  };
  const hoerer = new Set<() => void>();
  const bereitschaft = new Set<() => void>();
  const meldeBereitschaft = () => {
    for (const f of bereitschaft) f();
  };
  const stimme = stimmeSprecher(api, () => null);
  // Each sentence asks the voice anew (test 29. 11.: the keychain failed on every one), so a failure
  // is said once per cause; it comes again only after the voice worked or "Vorlesen" was switched on.
  let gesagt: string | null = null;
  const sprecher: Sprecher = (satz, ende) =>
    stimme(satz, ende).then(
      () => {
        gesagt = null;
        if (z.fehler) setze({ fehler: null });
      },
      (e) => {
        const text = String(e);
        if (text !== gesagt) {
          gesagt = text;
          setze({ fehler: text });
        }
        throw e;
      },
    );

  function setze(neu: Partial<LeisteZustand>) {
    z = { ...z, ...neu };
    for (const f of hoerer) f();
  }

  // The live mode signs its own voice on and off; outside it "Vorlesen" decides.
  const melde = () => {
    if (!live.zustand().an) meldeSprecher(z.vorlesen ? sprecher : null);
  };
  melde();
  live.abonniere(melde);

  aufnahme.abonniere(() => {
    const hoert = aufnahme.zustand().phase === "hoert";
    if (hoert && live.zustand().an) void live.aus();
    if (hoert) chat.setze({ stimme: "nimmt_auf" });
    else if (chat.zustand().stimme === "nimmt_auf" && !live.zustand().an) chat.setze({ stimme: null });
  });

  // The round in flight: how long the talk was, which block played before, whether a new one came,
  // how many sentences of the answer were handed to the voice, and the one still being said.
  type Runde = {
    frage: string;
    laenge: number;
    block: string | null;
    neu: boolean;
    gesagt: number;
    lesen: AbortController | null;
    kette: Promise<void> | null;
    vorgeladen: Set<string>;
    /** Queued sentences that have not started yet, in order. */
    offen: string[];
    /** The turn began on the page Tutor: it is held back while he is on another page (SL2). */
    amBrett: boolean;
  };
  let runde: Runde | null = null;
  let lesen: AbortController | null = null;
  let aktuelleKette: Promise<void> | null = null;
  let angehalten = chat.zustand().angehalten;
  chat.abonniere(() => {
    const c = chat.zustand();
    if (runde && c.spielt && c.spielt.block !== runde.block) runde.neu = true;
    // Only the press of "Anhalten" or learner speaking into the tutor: drop remaining sentences.
    if ((c.angehalten && !angehalten) || c.stimme === "nimmt_auf") lesen?.abort();
    angehalten = c.angehalten;
    // A pause ends with the voice: a stopped or cut off sentence leaves nothing to go on with.
    if (z.pausiert && c.stimme !== "spricht") setze({ pausiert: false });
  });
  /** Sentences one after another; a new block of the board or "Anhalten" drops what is left. */
  function sage(r: Runde, liste: string[]) {
    for (const satz of liste) {
      const signal = (r.lesen ??= lesen = new AbortController()).signal;
      // Only the sentence right behind the playing one is pre-synthesized: every pre-synthesis
      // is paid for, and a dropped one would be paid for twice.
      const vorladen = (n: string) => {
        if (r.neu || signal.aborted || r.vorgeladen.has(n)) return;
        r.vorgeladen.add(n);
        void api.vorladen?.(n).catch(() => {});
      };
      if (r.kette) {
        r.offen.push(satz);
        if (r.offen.length === 1) vorladen(satz);
      }
      const los = (): Promise<void> => {
        if (r.neu || signal.aborted) return Promise.resolve();
        if (r.offen[0] === satz) r.offen.shift();
        if (r.offen[0]) vorladen(r.offen[0]);
        // Failures are already reported by `sprecher` in `z.fehler`; never freeze the chain.
        try {
          return Promise.resolve(spricht(satz, signal)).catch(() => {});
        } catch {
          return Promise.resolve();
        }
      };
      const p = r.kette ? r.kette.then(los, los) : los();
      r.kette = p;
      aktuelleKette = p;
      void p.finally(() => {
        if (r.kette === p) r.kette = null;
        if (aktuelleKette === p) {
          aktuelleKette = null;
          meldeBereitschaft();
        }
      });
    }
  }
  const vorlesen = () => z.vorlesen || live.zustand().an;
  /** Every turn of the board waits, not only the first: nothing is said while he is away. */
  const abseits = (r: Runde) => r.amBrett && !ansichtStand.beiTutor();
  let steuerung = start;
  const aktualisiereVerarbeitet = (s: Gespraech) => {
    const verarbeitet = s.zustand().frage !== null;
    if (z.verarbeitet !== verarbeitet) setze({ verarbeitet });
  };
  const beobachte = () => {
    const s = steuerung.zustand();
    const verlauf = s.stand?.verlauf ?? [];
    if (s.frage !== null && (!runde || runde.frage !== s.frage)) {
      lesen?.abort();
      const block = chat.zustand().spielt?.block ?? null;
      runde = {
        frage: s.frage,
        laenge: verlauf.length,
        block,
        neu: false,
        gesagt: 0,
        lesen: null,
        kette: null,
        vorgeladen: new Set(),
        offen: [],
        amBrett: ansichtStand.beiTutor(),
      };
    }
    const r = runde;
    if (r) {
      if (s.frage !== null) {
        if (s.live && !r.neu && vorlesen() && !abseits(r)) {
          const neu = saetze(sprechbar(s.live, true)).fertig.slice(r.gesagt);
          r.gesagt += neu.length;
          sage(r, neu);
        }
      } else {
        runde = null;
        const text = verlauf.length > r.laenge ? sprechbar(verlauf.at(-1)!.antwort) : "";
        if (text && !r.neu && vorlesen() && !abseits(r)) {
          const { fertig, rest } = saetze(text);
          sage(r, [...fertig.slice(r.gesagt), ...(rest ? [rest] : [])]);
        }
      }
    }
    aktualisiereVerarbeitet(steuerung);
    meldeBereitschaft();
  };
  let ab = steuerung.abonniere(beobachte);
  const wechsle = (s: Gespraech) => {
    ab();
    runde = null;
    steuerung = s;
    ab = s.abonniere(beobachte);
    aktualisiereVerarbeitet(s);
    meldeBereitschaft();
  };
  live.binde(
    () => steuerung.zustand().frage !== null || aktuelleKette !== null,
    (f) => {
      bereitschaft.add(f);
      return () => bereitschaft.delete(f);
    },
  );
  let knoepfe = 0;

  return {
    zustand: (): LeisteZustand => z,
    abonniere: (f: () => void) => {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },
    schalteVorlesen(): void {
      const an = !z.vorlesen;
      schreib(VORLESEN_KEY, an ? "an" : "aus");
      if (an) gesagt = null;
      setze({ vorlesen: an, fehler: null });
      melde();
      if (!an && !live.zustand().an) {
        lesen?.abort();
        void api.still().catch(() => {});
      }
    },
    /** Holds the voice read aloud where it is, or goes on from the same word (VP1). */
    pausiere(): void {
      const an = !z.pausiert;
      setze({ pausiert: an });
      void api.pause?.(an).catch(() => {});
    },
    /** Stops an answer read aloud (Dateien, 0.8.13): without a board there is nothing to go on with. */
    schweige(): void {
      lesen?.abort();
      void api.still().catch(() => {});
    },
    vergissFehler(): void {
      if (z.fehler) setze({ fehler: null });
    },
    /** The talk that gets what he says now (the column of a lesson); gives back how to return. */
    nimm(s: Gespraech): () => void {
      const vorher = steuerung;
      wechsle(s);
      return () => wechsle(vorher);
    },
    /** A live button is on screen; gives back its leaving. Without any, live mode could not be turned off. */
    zeige(): () => void {
      knoepfe++;
      return () => {
        knoepfe--;
        // Later: a bar that takes over shows its button only after the other one left.
        setTimeout(() => {
          if (!knoepfe && live.zustand().an) void live.aus();
        });
      };
    },
    async schalteLive(): Promise<void> {
      if (live.zustand().an) return live.aus();
      if (aufnahme.zustand().phase !== "ruhe") return;
      await live.ein(gemerkteRegeln());
    },
  };
}
