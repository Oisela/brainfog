import { Channel, invoke } from "@tauri-apps/api/core";
import { chat, meldeSprecher, type Sprecher } from "../brett/chat";
import { leseAppSprache, uebersetze, type AppSprache } from "../einstellungen/appSprache";
import { lies, schreib } from "../einstellungen/speicher";
import { freiSteuerung } from "../tutor/frei/steuerung";
import type { FreiErgebnis } from "../tutor/frei/api";
import { sendeAnTutor } from "../tutor/anfrage";
import { gemerkterHoerenWeg, gemerkteFachwoerter, gemerkteKetteStimmen } from "./api";

export type Gespraechsweg = "kette" | "gemini_live";
export const GESPRAECHSWEG_KEY = "lern.gespraechsweg";
export const gemerkterGespraechsweg = (): Gespraechsweg =>
  lies(GESPRAECHSWEG_KEY) === "gemini_live" ? "gemini_live" : "kette";
export const merkeGespraechsweg = (weg: Gespraechsweg): void => schreib(GESPRAECHSWEG_KEY, weg);
/** The way as the settings name it, so the live button says which voice comes. */
export const GESPRAECHSWEG_TITEL: Record<Gespraechsweg, string> = { kette: "Kette", gemini_live: "Gemini Live" };
export function gespraechswegTitel(weg: Gespraechsweg, sprache: AppSprache = leseAppSprache()): string {
  if (weg === "kette") return uebersetze(sprache, "Kette", "Chain");
  return "Gemini Live";
}

export const LIVE_REGELN_KEY = "lern.liveRegeln";
/** "Kurze Rückmeldung beim Nachdenken" (LF1): on unless he switched it off. */
export const QUITTUNG_KEY = "lern.liveQuittung";

/**
 * What the voice says when the answer keeps him waiting (LF1, der Nutzer 2. 12.: "er ist einfach
 * still"). Fixed in the code, not from the model, so it costs no turn and comes at once.
 */
export const QUITTUNGEN = ["Mhm, okay.", "Ja, Moment.", "Moment, ich schau kurz.", "Okay, ich bereite das vor."];
export const QUITTUNGEN_EN = ["Mhm, okay.", "One moment.", "Hold on, let me check.", "Okay, preparing that now."];
export function quittungenFuer(sprache: AppSprache = leseAppSprache()): string[] {
  return sprache === "en" ? QUITTUNGEN_EN : QUITTUNGEN;
}
/** Without a word from the tutor this long after his sentence ended, the voice acknowledges it (#1997: > 2.5 s). */
export const QUITTUNG_NACH_MS = 2600;

const FUELLLAUTE = new Set([
  "äh",
  "ähm",
  "öh",
  "öhm",
  "hm",
  "hmm",
  "mhm",
  "mmh",
  "nee",
  "ne",
  "nö",
  "ach",
  "oh",
  "uh",
  "uhm",
  "na",
  "so",
  "aha",
  "tja",
]);
const ABBRUCH_WOERTER = new Set(["stopp", "stop", "halt", "warte", "abbrechen"]);

/** Single short hesitation/filler ("Äh.", "Nee.", "Hm.") that must never abort a thinking tutor turn (#1997). */
export function istKurzerFuelllaut(text: string): boolean {
  const w = text
    .trim()
    .toLowerCase()
    .replace(/^[.,!?;:…„“"']+|[.,!?;:…„“"']+$/g, "");
  if (!w) return true;
  if (/\s/.test(w)) return false;
  return FUELLLAUTE.has(w);
}

function istAbbruchWort(text: string): boolean {
  const w = text
    .trim()
    .toLowerCase()
    .replace(/^[.,!?;:…„“"']+|[.,!?;:…„“"']+$/g, "");
  return ABBRUCH_WOERTER.has(w);
}

export const quittungAn = (): boolean => lies(QUITTUNG_KEY) !== "aus";
export const merkeQuittung = (an: boolean): void => schreib(QUITTUNG_KEY, an ? "an" : "aus");

/** How long a pause ends his turn (`Geduld` in lern-sprache/src/live.rs). */
export type Geduld = "ungeduldig" | "normal" | "geduldig";
/** How easily he interrupts the speaking tutor (`Unterbrechen` in lern-sprache/src/live.rs). */
export type Unterbrechen = "leicht" | "normal" | "schwer";

/** The settings of the live mode (`Regeln`); what is left out keeps its default. */
export interface LiveRegeln {
  geduld: Geduld;
  /** After these words at the end he waits longer ("weil", "aber", "und", "also"). */
  woerter: string[];
  /** Silence after which the live mode switches itself off (default 300). */
  aus_nach_s: number;
  unterbrechen: Unterbrechen;
  /** Plan B: when false, the microphone is ignored while the tutor speaks. */
  unterbrechen_erlaubt: boolean;
  /** Voice of Gemini Live, one of `GEMINI_STIMMEN`; left out: Google's default voice. */
  gemini_stimme?: string;
}

// Copy of `GEMINI_STIMMEN` in crates/lern-ki-http/src/gemini_live.rs; change both together. The shell ignores a name that is not in its list.
export const GEMINI_STIMMEN = [
  "Zephyr", "Puck", "Charon", "Kore", "Fenrir", "Leda", "Orus", "Aoede", "Callirrhoe", "Autonoe",
  "Enceladus", "Iapetus", "Umbriel", "Algieba", "Despina", "Erinome", "Algenib", "Rasalgethi",
  "Laomedeia", "Achernar", "Alnilam", "Schedar", "Gacrux", "Pulcherrima", "Achird",
  "Zubenelgenubi", "Vindemiatrix", "Sadachbia", "Sadaltager", "Sulafat",
] as const;

// Copy of `Regeln::default` in crates/lern-sprache/src/live.rs; change both together.
export const STANDARD_REGELN: LiveRegeln = {
  geduld: "normal",
  woerter: ["weil", "aber", "und", "also"],
  aus_nach_s: 300,
  unterbrechen: "normal",
  unterbrechen_erlaubt: true,
};

/** Stored live rules on this device, or `null` when missing or unreadable so the core keeps its defaults. */
export function gemerkteRegeln(): Partial<LiveRegeln> | null {
  const roh = lies(LIVE_REGELN_KEY);
  if (!roh) return null;
  try {
    const wert: unknown = JSON.parse(roh);
    if (!wert || typeof wert !== "object" || Array.isArray(wert)) return null;
    const obj = wert as Record<string, unknown>;
    const r: Partial<LiveRegeln> = {};
    if (obj.geduld === "ungeduldig" || obj.geduld === "normal" || obj.geduld === "geduldig") r.geduld = obj.geduld;
    if (Array.isArray(obj.woerter) && obj.woerter.every((w) => typeof w === "string")) r.woerter = obj.woerter;
    if (typeof obj.aus_nach_s === "number" && Number.isFinite(obj.aus_nach_s) && obj.aus_nach_s >= 1) {
      r.aus_nach_s = obj.aus_nach_s;
    }
    if (obj.unterbrechen === "leicht" || obj.unterbrechen === "normal" || obj.unterbrechen === "schwer") {
      r.unterbrechen = obj.unterbrechen;
    }
    if (typeof obj.unterbrechen_erlaubt === "boolean") {
      r.unterbrechen_erlaubt = obj.unterbrechen_erlaubt;
    }
    if (typeof obj.gemini_stimme === "string" && (GEMINI_STIMMEN as readonly string[]).includes(obj.gemini_stimme)) {
      r.gemini_stimme = obj.gemini_stimme;
    }
    return Object.keys(r).length > 0 ? r : null;
  } catch {
    return null;
  }
}

export function merkeRegeln(r: Partial<LiveRegeln>): void {
  schreib(LIVE_REGELN_KEY, JSON.stringify(r));
}

/** What the ear in the shell reports (`Meldung`). */
export type LiveMeldung =
  | { art: "beginnt"; ausloeser?: string; text?: string; pegel_db?: number }
  | { art: "teil"; text: string }
  | { art: "spricht"; text?: string }
  | { art: "gehoert"; text: string }
  | { art: "nichts" }
  | { art: "aus" }
  | { art: "hinweis"; text: string }
  | { art: "fehler"; text: string };

/** The shell. An interface, so the live mode can be tested against a fake. */
export interface LiveApi {
  start(regeln: Partial<LiveRegeln> | null, melde: (m: LiveMeldung) => void, gespraechsweg?: Gespraechsweg): Promise<void>;
  stopp(): Promise<void>;
  /**
   * Resolves once the sentence is heard to its end, or cut off. `seitMs`: how long ago his sentence
   * ended, so the shell logs the time to the first sound.
   */
  sprich(satz: string, seitMs?: number, istQuittung?: boolean): Promise<void>;
  still(): Promise<void>;
  /** Holds the voice where it is, or lets it go on from there (VP1). */
  pause?(an: boolean): Promise<void>;
  /** Has the shell make these sentences once and keep them, so they play without waiting. */
  vorbereiten?(saetze: string[]): Promise<void>;
  /** Pre-synthesizes one upcoming sentence while the previous sentence plays (0.8.14, LV1). */
  vorladen?(satz: string): Promise<void>;
}

export const tauriLiveApi: LiveApi = {
  start: (regeln, melde, gespraechsweg) => {
    const kanal = new Channel<LiveMeldung>();
    kanal.onmessage = melde;
    if (gespraechsweg === "gemini_live") {
      const turn = new Channel<Pick<FreiErgebnis, "karten" | "vorhaben">>();
      turn.onmessage = ({ karten, vorhaben }) => freiSteuerung.liveAntwort(karten, vorhaben);
      return invoke("gemini_live_start", { regeln, kanal, turn });
    }
    return invoke("live_start", { regeln, weg: gemerkterHoerenWeg(), fachwoerter: gemerkteFachwoerter(), kanal });
  },
  stopp: () => invoke("live_stopp"),
  // The chosen voices are read on every call, so a new choice counts at once (#1331).
  sprich: (satz, seitMs, istQuittung) => invoke("stimme_sprich", { satz, seitMs, istQuittung, stimmen: gemerkteKetteStimmen() }),
  still: () => invoke("stimme_still"),
  pause: (an) => invoke("stimme_pause", { an }),
  vorbereiten: (saetze) => invoke("stimme_vorbereiten", { saetze, stimmen: gemerkteKetteStimmen() }),
  vorladen: (satz) => invoke("stimme_vorladen", { satz, stimmen: gemerkteKetteStimmen() }),
};

/** Why it went off: the reasons of the log in 0.6.5 (button, silence) and a failure. */
export type LiveGrund = "knopf" | "stille" | "fehler";

export interface LiveZustand {
  an: boolean;
  grund: LiveGrund | null;
  /** Words understood so far while speaking (live transcript, e.g. ElevenLabs Scribe). */
  teil: string | null;
  /** Non-fatal German notice, e.g. falling back from Scribe to local recognition. */
  hinweis: string | null;
  /** One sentence about what failed. */
  fehler: string | null;
}

const AUS: LiveZustand = { an: false, grund: null, teil: null, hinweis: null, fehler: null };
const NIEMAND = "Der Tutor ist hier gerade nicht da.";
/**
 * Said when the silence switched it off (LW1, 4. 12.): without it he kept talking while the board
 * read on with the voice of "Vorlesen", and the next press brought back the set way as a surprise.
 */
export const AUS_NACH_STILLE = "Live-Modus aus: lange nichts gehört.";

/** Upper bound on queued follow-up text while a tutor turn is running so memory stays bounded. */
export const MAX_WARTENDE_FRAGE_ZEICHEN = 2_000;

/**
 * The voice as the `Sprecher` of the whiteboard (`meldeSprecher` in brett/chat.ts): a step waits
 * until its sentence is said, and a step cut off stops the voice. The sign shows "spricht" meanwhile.
 * An epoch counter ensures a stale settled promise never clears a newer speech turn's status.
 */
export function stimmeSprecher(api: LiveApi, danach: () => "hoert" | null): Sprecher {
  let epoche = 0;
  return (satz, ende) => {
    if (ende?.aborted) return Promise.resolve();
    const mein = ++epoche;
    const still = () => void api.still().catch(() => {});
    ende?.addEventListener("abort", still, { once: true });
    chat.setze({ stimme: "spricht" });
    return api.sprich(satz).finally(() => {
      ende?.removeEventListener("abort", still);
      if (mein === epoche && chat.zustand().stimme === "spricht") chat.setze({ stimme: danach() });
    });
  };
}

/**
 * The live mode (0.6.5): once on, he is heard all the time and the tutor's sentences are spoken.
 * When and whether he is done the shell decides by its rules; here he talks into the tutor like a
 * question in between (0.6): the board stops at once, the question goes to the tutor, and
 * `freiSteuerung.frage` lets the board go on after the answer. The buttons come with S5a.
 */
export function neuerLive(
  api: LiveApi = tauriLiveApi,
  senden: (text: string) => boolean = (text) => sendeAnTutor({ aktion: "weiter", text }),
  laeuft: () => boolean = () => freiSteuerung.laeuft(),
  abonniereZug: (f: () => void) => () => void = freiSteuerung.abonniere,
  hintergrund: () => string | null = () => freiSteuerung.zustand().hintergrund ?? null,
  abbrechen: () => void = () => freiSteuerung.abbrechen(),
) {
  let z = AUS;
  let chain = true;
  let lauf = 0;
  let sprechEpoche = 0;
  let laeuftFn = laeuft;
  let abonniereZugFn = abonniereZug;
  let hintergrundFn = hintergrund;
  /** The board was halted by us, so ours to let go when it was only noise. */
  let angehalten = false;
  /** True when `sendeTurn` handed our own pause to the tutor; `verwerfeTurn` takes it back if the turn never ran. */
  let uebergebenAngehalten = false;
  /** Queued substantive utterance while the previous turn is still finishing (#1997). */
  let wartendeFrage: string | null = null;
  let warLaeuft = false;
  let startHintergrund: string | null = null;
  let stimmeFehler: string | null = null;
  let verworfenFehler: string | null = null;
  let zugAbo: (() => void) | null = null;
  let chatAbo: (() => void) | null = null;
  const hoerer = new Set<() => void>();
  // When his last sentence ended: the shell logs the time to the acknowledgement and to the answer's first sound.
  let satzende: number | null = null;
  const seit = (satz: string) => {
    const ms = satzende === null ? undefined : Math.round(performance.now() - satzende);
    if (!QUITTUNGEN.includes(satz) && !QUITTUNGEN_EN.includes(satz)) satzende = null;
    return ms;
  };
  const stimme = stimmeSprecher(
    {
      ...api,
      sprich: (satz) => {
        const meinLauf = lauf;
        const istQuittung = QUITTUNGEN.includes(satz) || QUITTUNGEN_EN.includes(satz);
        const p = istQuittung
          ? api.sprich(satz, seit(satz), true)
          : api.sprich(satz, seit(satz));
        return p.then(
          () => {
            if (meinLauf !== lauf) return;
            const alt = stimmeFehler;
            stimmeFehler = null;
            const verw = istQuittung ? null : verworfenFehler;
            if (verw !== null) verworfenFehler = null;
            if ((alt !== null && z.fehler === alt) || (verw !== null && z.fehler === verw)) {
              setze({ fehler: null });
            }
          },
          (e) => {
            const text = String(e);
            if (meinLauf === lauf && z.an && text !== stimmeFehler) {
              stimmeFehler = text;
              setze({ fehler: text });
            }
            throw e;
          },
        );
      },
    },
    () => (z.an ? "hoert" : null),
  );
  let warte: ReturnType<typeof setTimeout> | null = null;
  let quittung: Promise<void> | null = null;
  let quittungAbbruch: AbortController | null = null;
  let zuletzt = -1;
  const keineQuittung = () => {
    if (warte !== null) clearTimeout(warte);
    warte = null;
  };
  /** Atomically cancels pending acknowledgement timer, active acknowledgement speech, and queued speech behind it. */
  const brichQuittungAb = () => {
    sprechEpoche++;
    keineQuittung();
    quittungAbbruch?.abort();
    quittungAbbruch = null;
    quittung = null;
  };
  function quittiere() {
    warte = null;
    if (!z.an || quittung !== null) return;
    const quittungen = quittungenFuer();
    // Never the same twice in a row.
    let i = Math.floor(Math.random() * (quittungen.length - (zuletzt < 0 ? 0 : 1)));
    if (zuletzt >= 0 && i >= zuletzt) i++;
    zuletzt = i;
    const ac = new AbortController();
    quittungAbbruch = ac;
    const q = stimme(quittungen[i], ac.signal)
      .catch(() => {})
      .finally(() => {
        if (quittung === q) quittung = null;
        if (quittungAbbruch === ac) quittungAbbruch = null;
      });
    quittung = q;
  }
  // The answer's first word ends the wait; one that comes during the acknowledgement plays right behind it,
  // unless a barge-in or stop advanced the epoch in the meantime.
  const sprecher: Sprecher = (satz, ende) => {
    const meinLauf = lauf;
    const meineEpoche = sprechEpoche;
    keineQuittung();
    if (ende?.aborted) return Promise.resolve();
    const los = () => {
      if (meinLauf !== lauf || meineEpoche !== sprechEpoche || !z.an || ende?.aborted) return Promise.resolve();
      return stimme(satz, ende);
    };
    return quittung ? quittung.then(los) : los();
  };

  function setze(neu: Partial<LiveZustand>) {
    z = { ...z, ...neu };
    for (const f of hoerer) f();
  }

  function loslassen() {
    if (angehalten) chat.setze({ angehalten: false });
    angehalten = false;
  }

  function sendeTurn(text: string) {
    if (senden(text)) {
      uebergebenAngehalten = angehalten;
      angehalten = false;
      warLaeuft = laeuftFn();
      startHintergrund = hintergrundFn();
      satzende = performance.now();
      keineQuittung();
      if (chain && quittungAn() && quittung === null) {
        warte = setTimeout(quittiere, QUITTUNG_NACH_MS);
      }
    } else {
      uebergebenAngehalten = false;
      warLaeuft = false;
      startHintergrund = null;
      loslassen();
      setze({ fehler: uebersetze(leseAppSprache(), NIEMAND, "The tutor is not available here right now.") });
    }
  }

  function leereWarteschlange() {
    const laeuftJetzt = laeuftFn();
    if (warLaeuft && !laeuftJetzt) {
      warLaeuft = false;
      const bg = hintergrundFn();
      // A turn handing off to a new BG2 background run is still working; keep the acknowledgement alive.
      if (bg === null || bg === startHintergrund) keineQuittung();
    } else if (laeuftJetzt) {
      warLaeuft = true;
    }
    if (!z.an || !wartendeFrage || laeuftJetzt || chat.zustand().stimme === "spricht") return;
    const text = wartendeFrage;
    wartendeFrage = null;
    sendeTurn(text);
  }

  function beende(grund: LiveGrund, fehler: string | null = null) {
    lauf++;
    const hatteQuittung = quittungAbbruch !== null;
    brichQuittungAb();
    wartendeFrage = null;
    warLaeuft = false;
    startHintergrund = null;
    stimmeFehler = null;
    verworfenFehler = null;
    uebergebenAngehalten = false;
    satzende = null;
    zugAbo?.();
    zugAbo = null;
    chatAbo?.();
    chatAbo = null;
    loslassen();
    meldeSprecher(null);
    chat.setze({ stimme: null });
    setze({ an: false, grund, teil: null, fehler });
    // Stop any running speech immediately (brichQuittungAb already called still() if quittung was active).
    if (!hatteQuittung) void api.still().catch(() => {});
  }

  function melde(m: LiveMeldung) {
    if (!z.an) return;
    switch (m.art) {
      case "beginnt":
        // Log-Beweis (#1997): a brief hesitation ("Äh." / "Nee.") while the tutor is thinking
        // must not cancel the turn or leave the UI stuck.
        if (laeuftFn() && m.text !== undefined && istKurzerFuelllaut(m.text)) {
          break;
        }
        brichQuittungAb();
        setze({ teil: null });
        chat.setze({ stimme: "nimmt_auf" });
        if (chat.zustand().spielt && !chat.zustand().angehalten) {
          chat.setze({ angehalten: true });
          angehalten = true;
        }
        break;
      case "teil":
        setze({ teil: m.text || null });
        break;
      case "spricht":
        chat.setze({ stimme: "spricht" });
        if (m.text !== undefined) setze({ teil: m.text || null });
        break;
      case "gehoert":
        // Only the ear of the chain reports a finished turn: Gemini Live fell back to it (0.8.15
        // bug: the answers stood there as text and were read only after the live mode was off).
        // ElevenLabs is not out for that, so it speaks; a failing voice leaves the text alone.
        if (!chain) {
          chain = true;
          meldeSprecher(sprecher);
        }
        setze({ teil: null });
        chat.setze({ stimme: "hoert" });
        if (laeuftFn()) {
          // Never abort a thinking tutor turn on a short filler/hesitation ("Äh.", "Nee.").
          if (istKurzerFuelllaut(m.text)) {
            loslassen();
            break;
          }
          if (istAbbruchWort(m.text)) {
            wartendeFrage = null;
            brichQuittungAb();
            void api.still().catch(() => {});
            loslassen();
            abbrechen();
            break;
          }
          // Lock while the previous turn is still finishing: queue (bounded) and flush once it settles.
          const vereint = wartendeFrage ? `${wartendeFrage} ${m.text}` : m.text;
          wartendeFrage =
            vereint.length > MAX_WARTENDE_FRAGE_ZEICHEN
              ? vereint.slice(vereint.length - MAX_WARTENDE_FRAGE_ZEICHEN).trimStart()
              : vereint;
          break;
        }
        sendeTurn(m.text);
        break;
      case "nichts":
        setze({ teil: null });
        chat.setze({ stimme: "hoert" });
        loslassen();
        break;
      case "hinweis":
        setze({ hinweis: m.text });
        break;
      case "aus":
        beende("stille");
        setze({ hinweis: uebersetze(leseAppSprache(), AUS_NACH_STILLE, "Live mode off: silence timeout.") });
        break;
      case "fehler":
        beende("fehler", m.text);
        break;
    }
  }

  return {
    zustand: (): LiveZustand => z,
    abonniere: (f: () => void) => {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },
    async ein(regeln: Partial<LiveRegeln> | null = null): Promise<void> {
      if (z.an) return;
      const mein = ++lauf;
      setze({ an: true, grund: null, teil: null, hinweis: null, fehler: null });
      zugAbo = abonniereZugFn(leereWarteschlange);
      chatAbo = chat.abonniere(leereWarteschlange);
      // In the live mode reading aloud is always on.
      const weg = gemerkterGespraechsweg();
      chain = weg === "kette";
      meldeSprecher(chain ? sprecher : null);
      chat.setze({ stimme: "hoert" });
      try {
        await api.start(
          regeln,
          (m) => {
            if (mein === lauf) melde(m);
          },
          weg,
        );
        // If aus() ran while api.start() was pending, close the backend stream unless a newer session is active.
        if (mein !== lauf || !z.an) {
          if (!z.an) await api.stopp().catch(() => {});
          return;
        }
        if (chain && quittungAn()) void api.vorbereiten?.(quittungenFuer()).catch(() => {});
      } catch (e) {
        if (mein === lauf) beende("fehler", String(e));
      }
    },
    vergissFehler(): void {
      if (z.fehler) setze({ fehler: null });
    },
    verwerfeTurn(fehler?: string): void {
      warLaeuft = false;
      startHintergrund = null;
      keineQuittung();
      satzende = null;
      if (uebergebenAngehalten) {
        chat.setze({ angehalten: false });
        uebergebenAngehalten = false;
      }
      loslassen();
      if (z.an && fehler) {
        verworfenFehler = fehler;
        setze({ fehler });
      }
    },
    /** Binds turn-busy tracking to the active conversation (free tutor or lesson) and speech chain. */
    binde(
      neuLaeuft: () => boolean,
      neuAbonniere: (f: () => void) => () => void,
      neuHintergrund?: () => string | null,
    ): void {
      laeuftFn = neuLaeuft;
      abonniereZugFn = neuAbonniere;
      hintergrundFn = neuHintergrund ?? (() => null);
      if (z.an) {
        zugAbo?.();
        zugAbo = abonniereZugFn(leereWarteschlange);
        leereWarteschlange();
      }
    },
    async aus(): Promise<void> {
      if (!z.an) return;
      beende("knopf");
      await api.stopp().catch(() => {});
    },
  };
}

export const liveModus = neuerLive();
