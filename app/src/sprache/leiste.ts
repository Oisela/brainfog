import { listen } from "@tauri-apps/api/event";
import { ansichtStand } from "../layout/ansichtStand";
import { chat, meldeSprecher, spricht, type Sprecher } from "../brett/chat";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { trenneWerkzeuge } from "../tutor/TutorAntwort";
import type { Aufnahme } from "./aufnahme";
import { gemerkteRegeln, stimmeSprecher, type LiveApi, type neuerLive } from "./live";

export const VORLESEN_KEY = "lern.vorlesen";
export const AUSGABE_GETRENNT_EREIGNIS = "ausgabe-getrennt";
export const AUSGABE_GETRENNT = "Audio-Ausgabe getrennt — Sprachausgabe gestoppt.";
export function ausgabeGetrenntText(sprache: AppSprache = leseAppSprache()): string {
  return uebersetze(sprache, AUSGABE_GETRENNT, "Audio output disconnected — speech output stopped.");
}

export interface LeisteZustand {
  /** "Vorlesen" as he set it; in the live mode it is on whatever this says. */
  vorlesen: boolean;
  /** One sentence when the voice failed. */
  fehler: string | null;
  /** Calm non-error notice (e.g. output device disconnected). */
  hinweis: string | null;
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
  zustand: () => {
    frage: string | null;
    live?: string | null;
    hintergrund?: string | null;
    zugId?: number;
    bgFertig?: number;
    stand: { verlauf: { antwort: string }[] } | null;
  };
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

/** Maximum queued TTS sentences waiting behind the active sentence so long answers never grow unboundedly. */
export const MAX_TTS_WARTESCHLANGE = 32;
/** Maximum remembered prefetched sentence keys per round. */
export const MAX_VORGELADEN = 64;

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
    hinweis: null,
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
  const liveAbo = live.abonniere(melde);

  const aufnahmeAbo = aufnahme.abonniere(() => {
    const hoert = aufnahme.zustand().phase === "hoert";
    if (hoert && live.zustand().an) void live.aus();
    if (hoert) chat.setze({ stimme: "nimmt_auf" });
    else if (chat.zustand().stimme === "nimmt_auf" && !live.zustand().an) chat.setze({ stimme: null });
  });

  // The round in flight: how long the talk was, which block played before, whether a new one came,
  // how many sentences of the answer were handed to the voice, and the one still being said.
  type Runde = {
    frage: string;
    zugId: number | undefined;
    laenge: number;
    block: string | null;
    neu: boolean;
    abgebrochen: boolean;
    gesagt: number;
    lesen: AbortController | null;
    kette: Promise<void> | null;
    vorgeladen: Set<string>;
    /** Queued sentences that have not started yet, in order (bounded by MAX_TTS_WARTESCHLANGE). */
    offen: string[];
    /** The turn began on the page Tutor: it is held back while he is on another page (SL2). */
    amBrett: boolean;
  };
  let runde: Runde | null = null;
  let laufendeRunde: Runde | null = null;
  let lesen: AbortController | null = null;
  let aktuelleKette: Promise<void> | null = null;
  let sprachEpoche = 0;
  let angehalten = chat.zustand().angehalten;

  function brichRundeAb(r: Runde | null) {
    if (!r) return;
    if (r.lesen !== null || r.kette !== null || r.offen.length > 0) {
      r.abgebrochen = true;
    }
    r.lesen?.abort();
    r.lesen = null;
    r.offen.length = 0;
    r.vorgeladen.clear();
    r.kette = null;
  }

  function brichLesenAb() {
    sprachEpoche++;
    lesen?.abort();
    lesen = null;
    brichRundeAb(runde);
    if (laufendeRunde !== runde) brichRundeAb(laufendeRunde);
    laufendeRunde = null;
    if (aktuelleKette !== null) {
      aktuelleKette = null;
      meldeBereitschaft();
    }
  }

  const chatAbo = chat.abonniere(() => {
    const c = chat.zustand();
    if (runde && c.spielt && c.spielt.block !== runde.block) runde.neu = true;
    // Only the press of "Anhalten" or learner speaking into the tutor: drop remaining sentences atomically.
    if ((c.angehalten && !angehalten) || c.stimme === "nimmt_auf") brichLesenAb();
    angehalten = c.angehalten;
    // A pause ends with the voice: a stopped or cut off sentence leaves nothing to go on with.
    if (z.pausiert && c.stimme !== "spricht") setze({ pausiert: false });
  });

  // Only the sentence right behind the playing one is pre-synthesized: every pre-synthesis
  // is paid for, and a dropped one would be paid for twice.
  function vorladenFuer(r: Runde, signal: AbortSignal, satz: string) {
    if (r.neu || r.abgebrochen || signal.aborted || r.vorgeladen.has(satz)) return;
    if (r.vorgeladen.size >= MAX_VORGELADEN) r.vorgeladen.clear();
    r.vorgeladen.add(satz);
    void api.vorladen?.(satz).catch(() => {});
  }

  /** Sentences one after another with a bounded queue; a new block, "Anhalten" or barge-in drops what is left. */
  function sage(r: Runde, liste: string[]) {
    if (liste.length === 0 || r.neu || r.abgebrochen) return;
    const controller = (r.lesen ??= lesen = new AbortController());
    const signal = controller.signal;
    if (signal.aborted) return;

    // Allow +1 slot when idle because the pump synchronously shifts the first sentence right below.
    const cap = r.kette ? MAX_TTS_WARTESCHLANGE : MAX_TTS_WARTESCHLANGE + 1;
    const frei = Math.max(0, cap - r.offen.length);
    if (frei > 0) {
      const vorher = r.offen.length;
      r.offen.push(...liste.slice(0, frei));
      if (r.kette && vorher === 0 && r.offen[0]) {
        vorladenFuer(r, signal, r.offen[0]);
      }
    }

    if (r.kette || r.offen.length === 0) return;

    const meineEpoche = sprachEpoche;
    laufendeRunde = r;
    const p = (async () => {
      while (r.offen.length > 0) {
        if (meineEpoche !== sprachEpoche || r.neu || r.abgebrochen || signal.aborted) break;
        const satz = r.offen.shift()!;
        if (r.offen[0]) vorladenFuer(r, signal, r.offen[0]);
        // Failures are already reported by `sprecher` in `z.fehler`; never freeze the chain.
        try {
          await Promise.resolve(spricht(satz, signal)).catch(() => {});
        } catch {
          // Ignore synchronous throw from custom test doubles.
        }
      }
    })().finally(() => {
      r.vorgeladen.clear();
      if (r.kette === p) r.kette = null;
      if (laufendeRunde === r && (aktuelleKette === p || aktuelleKette === null)) {
        laufendeRunde = null;
      }
      if (aktuelleKette === p) {
        aktuelleKette = null;
        meldeBereitschaft();
      }
    });
    r.kette = p;
    aktuelleKette = p;
  }
  const vorlesen = () => z.vorlesen || live.zustand().an;
  /** Every turn of the board waits, not only the first: nothing is said while he is away. */
  const abseits = (r: Runde) => r.amBrett && !ansichtStand.beiTutor();
  let steuerung = start;
  let bekanntBgFertig = start.zustand().bgFertig ?? 0;
  const aktualisiereVerarbeitet = (s: Gespraech) => {
    const verarbeitet = s.zustand().frage !== null;
    if (z.verarbeitet !== verarbeitet) setze({ verarbeitet });
  };
  const beobachte = () => {
    const s = steuerung.zustand();
    const verlauf = s.stand?.verlauf ?? [];
    const neueRunde =
      s.frage !== null &&
      (!runde || (s.zugId !== undefined ? runde.zugId !== s.zugId : runde.frage !== s.frage));
    if (neueRunde) {
      brichLesenAb();
      const block = chat.zustand().spielt?.block ?? null;
      runde = {
        frage: s.frage!,
        zugId: s.zugId,
        laenge: verlauf.length,
        block,
        neu: false,
        abgebrochen: false,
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
        if (s.live && !r.neu && !r.abgebrochen && vorlesen() && !abseits(r)) {
          const neu = saetze(sprechbar(s.live, true)).fertig.slice(r.gesagt);
          r.gesagt += neu.length;
          sage(r, neu);
        }
      } else {
        runde = null;
        const text = verlauf.length > r.laenge ? sprechbar(verlauf.at(-1)!.antwort) : "";
        if (text && !r.neu && !r.abgebrochen && vorlesen() && !abseits(r)) {
          const { fertig, rest } = saetze(text);
          sage(r, [...fertig.slice(r.gesagt), ...(rest ? [rest] : [])]);
        }
      }
    }
    const bgFertig = s.bgFertig ?? 0;
    if (bgFertig > bekanntBgFertig) {
      bekanntBgFertig = bgFertig;
      const text = !runde && verlauf.length > 0 ? sprechbar(verlauf.at(-1)!.antwort) : "";
      if (text && vorlesen()) {
        const { fertig, rest } = saetze(text);
        const liste = [...fertig, ...(rest ? [rest] : [])];
        const ziel: Runde =
          laufendeRunde && !laufendeRunde.neu && !laufendeRunde.abgebrochen
            ? laufendeRunde
            : {
                frage: "",
                zugId: undefined,
                laenge: verlauf.length,
                block: chat.zustand().spielt?.block ?? null,
                neu: false,
                abgebrochen: false,
                gesagt: 0,
                lesen: null,
                kette: null,
                vorgeladen: new Set(),
                offen: [],
                amBrett: ansichtStand.beiTutor(),
              };
        sage(ziel, liste);
      }
    }
    aktualisiereVerarbeitet(steuerung);
    meldeBereitschaft();
  };
  let ab = steuerung.abonniere(beobachte);
  const wechsle = (s: Gespraech) => {
    ab();
    brichLesenAb();
    runde = null;
    steuerung = s;
    bekanntBgFertig = s.zustand().bgFertig ?? 0;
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
    () => steuerung.zustand().hintergrund ?? null,
  );
  let knoepfe = 0;
  let ausUhr: ReturnType<typeof setTimeout> | null = null;

  /** Fail-safe stop when an audio output disconnects so speech never falls through to built-in speakers. */
  function ausgabeGetrennt(): void {
    const liveAn = live.zustand().an;
    const ttsAktiv = z.vorlesen || aktuelleKette !== null || chat.zustand().stimme === "spricht";
    if (!liveAn && !ttsAktiv) return;
    if (z.vorlesen) schreib(VORLESEN_KEY, "aus");
    brichLesenAb();
    gesagt = null;
    setze({ vorlesen: false, pausiert: false, fehler: null, hinweis: ausgabeGetrenntText() });
    melde();
    void api.still().catch(() => {});
    if (liveAn) void live.aus();
  }
  let ausgabeWeg = false;
  let ausgabeUnlisten: (() => void) | undefined;
  try {
    void Promise.resolve(listen<void>(AUSGABE_GETRENNT_EREIGNIS, () => ausgabeGetrennt()))
      .then((fn) => {
        if (typeof fn !== "function") return;
        if (ausgabeWeg) fn();
        else ausgabeUnlisten = fn;
      })
      .catch(() => {});
  } catch {
    // Tests may partially mock `@tauri-apps/api/event` without exporting `listen`.
  }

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
      setze({ vorlesen: an, fehler: null, ...(an ? { hinweis: null } : {}) });
      melde();
      if (!an && !live.zustand().an) {
        brichLesenAb();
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
      brichLesenAb();
      void api.still().catch(() => {});
    },
    ausgabeGetrennt,
    vergissFehler(): void {
      if (z.fehler) setze({ fehler: null });
    },
    vergissHinweis(): void {
      if (z.hinweis) setze({ hinweis: null });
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
      if (ausUhr !== null) {
        clearTimeout(ausUhr);
        ausUhr = null;
      }
      let weg = false;
      return () => {
        if (weg) return;
        weg = true;
        knoepfe = Math.max(0, knoepfe - 1);
        // Later: a bar that takes over shows its button only after the other one left.
        if (ausUhr !== null) clearTimeout(ausUhr);
        ausUhr = setTimeout(() => {
          ausUhr = null;
          if (!knoepfe && live.zustand().an) void live.aus();
        });
      };
    },
    async schalteLive(): Promise<void> {
      if (live.zustand().an) return live.aus();
      if (aufnahme.zustand().phase !== "ruhe") return;
      if (z.hinweis) setze({ hinweis: null });
      await live.ein(gemerkteRegeln());
    },
    /** Releases all store subscriptions, pending timers, and queued TTS sentences. */
    zerstoere(): void {
      if (ausUhr !== null) {
        clearTimeout(ausUhr);
        ausUhr = null;
      }
      brichLesenAb();
      runde = null;
      ausgabeWeg = true;
      ausgabeUnlisten?.();
      liveAbo();
      aufnahmeAbo();
      chatAbo();
      ab();
      hoerer.clear();
      bereitschaft.clear();
    },
  };
}
