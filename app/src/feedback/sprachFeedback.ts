import { invoke } from "@tauri-apps/api/core";
import type { FeedbackSprache } from "../../../typen/FeedbackSprache";
import type { FeedbackZeitstueck } from "../../../typen/FeedbackZeitstueck";
import { feedbackSenden, type FeedbackAnhang } from "../api";
import { chat } from "../brett/chat";
import { loesche, lies, schreib } from "../einstellungen/speicher";
import { mitDebug, sammleDebug } from "./debug";
import { beobachteFehler } from "./konsole";
import { beobachteOrt, leseKontext, type FeedbackKontext } from "./kontext";
import { beschriftungFuer, FEEDBACK_UI, selektorFuer } from "./markierung";
import { nimmBildschirm, ohnePrefix } from "./screenshot";

/**
 * Voice feedback (SF1): one button, the learner uses the app and talks freely, one button again.
 * The app only keeps the raw transcript plus a trace with timestamps (view changes, clicks, tutor
 * voice, console errors) and saves both as one feedback. No AI here (decision of 4. 12.): the lead
 * splits it into points when fetching.
 */

/** Every minute the shell hands over the audio so far and writes it down while recording goes on. */
export const SCHNITT_MS = 60_000;
/** Longest recording; then the app stops and saves by itself. */
export const MAX_MS = 30 * 60_000;
/** The last state, kept on this device after every cut: a crash costs at most the running minute. */
export const ENTWURF_KEY = "lern.sprachFeedbackEntwurf";
/** How long "gespeichert" or an error stays next to the feedback button. */
const MELDUNG_MS = 6000;

export interface SprachFeedbackApi {
  start(): Promise<void>;
  /** The words since the last cut; the recording goes on. */
  schnitt(): Promise<string>;
  /** Ends the recording and returns the words since the last cut. */
  stopp(): Promise<string>;
  abbruch(): Promise<void>;
}

export const tauriSprachFeedbackApi: SprachFeedbackApi = {
  start: () => invoke("sprachfeedback_start"),
  schnitt: () => invoke<string>("sprachfeedback_schnitt"),
  stopp: () => invoke<string>("sprachfeedback_stopp"),
  abbruch: () => invoke("sprachfeedback_abbruch"),
};

export interface SprachFeedbackTeile {
  api: SprachFeedbackApi;
  jetzt: () => number;
  /** Starts the trace sources; each event comes as one line. Returns how to stop them. */
  beobachte: (melde: (zeile: string) => void) => () => void;
  /** Saves the finished recording; `gerettet` for a draft left by a crash. */
  sende: (aufnahme: FeedbackSprache, gerettet: boolean) => Promise<void>;
  entwurf: { lies(): string | null; schreib(wert: string): void; loesche(): void };
}

export type SprachPhase = "ruhe" | "startet" | "laeuft" | "speichert";

export interface SprachFeedbackZustand {
  phase: SprachPhase;
  /** Start in ms (from `jetzt`) while recording. */
  seit: number | null;
  /** One sentence after the end: saved, or why not. */
  meldung: { art: "ok" | "fehler"; text: string } | null;
}

const RUHE: SprachFeedbackZustand = { phase: "ruhe", seit: null, meldung: null };

/** `mm:ss`, like the timestamps in the file. */
export function mmss(sek: number): string {
  const s = Math.max(0, Math.floor(sek));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

export function neuesSprachFeedback(teile: SprachFeedbackTeile) {
  const { api, jetzt, beobachte, sende, entwurf } = teile;
  let z = RUHE;
  const hoerer = new Set<() => void>();
  let stuecke: FeedbackZeitstueck[] = [];
  let spur: FeedbackZeitstueck[] = [];
  let offen: Promise<void>[] = [];
  let letzterSchnitt = 0;
  let lauf = 0;
  let rettet = false;
  let schnittUhr: ReturnType<typeof setInterval> | undefined;
  let endUhr: ReturnType<typeof setTimeout> | undefined;
  let meldungUhr: ReturnType<typeof setTimeout> | undefined;
  let abmelden: (() => void) | null = null;

  function setze(neu: Partial<SprachFeedbackZustand>) {
    z = { ...z, ...neu };
    hoerer.forEach((h) => h());
  }

  function melde(art: "ok" | "fehler", text: string) {
    clearTimeout(meldungUhr);
    setze({ ...RUHE, meldung: { art, text } });
    meldungUhr = setTimeout(() => setze({ meldung: null }), MELDUNG_MS);
  }

  const sekunde = () => (z.seit === null ? 0 : Math.floor((jetzt() - z.seit) / 1000));

  function stand(): FeedbackSprache {
    const transkript = [...stuecke].sort((a, b) => a.sek - b.sek);
    return { dauer_sek: sekunde(), transkript, spur: [...spur] };
  }

  function merke(sek: number, text: string) {
    if (text.trim()) stuecke.push({ sek, text: text.trim() });
    entwurf.schreib(JSON.stringify(stand()));
  }

  function schneide() {
    const dieserLauf = lauf;
    const sek = letzterSchnitt;
    const jetztSek = sekunde();
    letzterSchnitt = jetztSek;
    offen.push(
      api.schnitt().then(
        (text) => {
          if (dieserLauf !== lauf) return;
          merke(sek, text);
        },
        (e) => {
          if (dieserLauf !== lauf) return;
          spur.push({ sek: jetztSek, text: `Transkript fehlt ab ${mmss(sek)}: ${String(e)}` });
        },
      ),
    );
  }

  function aufraeumen() {
    clearInterval(schnittUhr);
    clearTimeout(endUhr);
    abmelden?.();
    abmelden = null;
  }

  async function starte() {
    if (z.phase !== "ruhe") return;
    clearTimeout(meldungUhr);
    setze({ phase: "startet", meldung: null });
    try {
      await api.start();
    } catch (e) {
      melde("fehler", String(e));
      return;
    }
    lauf += 1;
    stuecke = [];
    spur = [];
    offen = [];
    letzterSchnitt = 0;
    setze({ phase: "laeuft", seit: jetzt() });
    abmelden = beobachte((zeile) => spur.push({ sek: sekunde(), text: zeile }));
    schnittUhr = setInterval(schneide, SCHNITT_MS);
    endUhr = setTimeout(() => {
      spur.push({ sek: sekunde(), text: "Nach 30 Minuten von selbst gestoppt" });
      void stoppe();
    }, MAX_MS);
  }

  let abbruchLaeuft = false;

  async function stoppe() {
    if (z.phase !== "laeuft" || abbruchLaeuft) return;
    aufraeumen();
    const sek = letzterSchnitt;
    const ende = sekunde();
    setze({ phase: "speichert" });
    try {
      merke(sek, await api.stopp());
    } catch (e) {
      spur.push({ sek: ende, text: `Transkript fehlt ab ${mmss(sek)}: ${String(e)}` });
    }
    await Promise.all(offen);
    spur.push({ sek: ende, text: "Stopp" });
    const aufnahme = { ...stand(), dauer_sek: ende };
    if (aufnahme.transkript.length === 0) {
      entwurf.loesche();
      melde("fehler", "Nichts verstanden. Ist das Sprachmodell geladen und das Mikrofon an?");
      return;
    }
    try {
      await sende(aufnahme, false);
      entwurf.loesche();
      melde("ok", "Sprach-Feedback gespeichert.");
    } catch (e) {
      // The draft stays: the next start of the app saves it.
      melde("fehler", `Nicht gespeichert: ${String(e)}`);
    }
  }

  async function breche() {
    if (z.phase !== "laeuft" || abbruchLaeuft) return;
    abbruchLaeuft = true;
    lauf += 1;
    aufraeumen();
    try {
      await api.abbruch().catch(() => {});
      stuecke = [];
      spur = [];
      offen = [];
      entwurf.loesche();
      setze(RUHE);
    } finally {
      abbruchLaeuft = false;
    }
  }

  /** A draft left by a crash is saved as it is, once a vault is open. */
  async function rette() {
    if (z.phase !== "ruhe" || rettet) return;
    const roh = entwurf.lies();
    if (!roh) return;
    let alt: FeedbackSprache;
    try {
      alt = JSON.parse(roh) as FeedbackSprache;
    } catch {
      // A broken draft is no feedback; it must not come back on every start.
      entwurf.loesche();
      return;
    }
    if (!Array.isArray(alt.transkript) || alt.transkript.length === 0) {
      entwurf.loesche();
      return;
    }
    rettet = true;
    try {
      await sende(alt, true);
      entwurf.loesche();
    } catch {
      // Saving failed transiently: keep the draft for the next attempt.
    } finally {
      rettet = false;
    }
  }

  return {
    zustand: () => z,
    abonniere(h: () => void) {
      hoerer.add(h);
      return () => {
        hoerer.delete(h);
      };
    },
    starte,
    stoppe,
    breche,
    rette,
  };
}

/** Elements whose own label names the action; a click elsewhere keeps only its selector. */
const KLICKBAR =
  "button, a, summary, label, select, input, textarea, [role='button'], [role='tab'], [role='menuitem'], [role='option'], [role='checkbox'], [role='switch'], [role='radio']";
const EDITIERBAR = "input, textarea, select, [contenteditable]:not([contenteditable='false'])";

/**
 * One trace line for a click: selector and visible label, never typed text. In a field only its
 * label or placeholder counts; outside clickable things no label at all, because a plain block
 * can show what the learner wrote before.
 */
export function klickZeile(start: Element): string | null {
  if (start.closest(`[${FEEDBACK_UI}]`)) return null;
  const editierbar = start.closest(EDITIERBAR);
  const el = editierbar ?? start.closest(KLICKBAR) ?? start;
  let beschriftung: string | null = null;
  if (editierbar) {
    const t = el.getAttribute("aria-label") ?? el.getAttribute("title") ?? el.getAttribute("placeholder");
    beschriftung = t?.trim() ? t.trim().slice(0, 80) : null;
  } else if (el !== start || start.matches(KLICKBAR)) {
    beschriftung = beschriftungFuer(el);
  }
  return `Klick: ${selektorFuer(el)}${beschriftung ? ` „${beschriftung}“` : ""}`;
}

export function ortZeile(k: FeedbackKontext): string {
  const teile = [`Ansicht: ${k.ansicht || "unbekannt"}`];
  if (k.lektion) teile.push(`Lektion: ${k.lektion}`);
  if (k.schritt) teile.push(`Schritt: ${k.schritt}`);
  return teile.join(", ");
}

/** The trace sources of the real app: place, clicks, tutor voice, console errors. */
export function beobachteApp(melde: (zeile: string) => void): () => void {
  melde(`Start, ${ortZeile(leseKontext())}`);
  const onKlick = (e: MouseEvent) => {
    if (!(e.target instanceof Element)) return;
    const zeile = klickZeile(e.target);
    if (zeile) melde(zeile);
  };
  document.addEventListener("click", onKlick, true);
  let sprach = chat.zustand().stimme === "spricht";
  if (sprach) melde("Tutor spricht");
  const ohneChat = chat.abonniere(() => {
    const jetzt = chat.zustand().stimme === "spricht";
    if (jetzt !== sprach) melde(jetzt ? "Tutor spricht" : "Tutor still");
    sprach = jetzt;
  });
  const ohneOrt = beobachteOrt((k) => melde(ortZeile(k)));
  const ohneFehler = beobachteFehler((zeile) => melde(`Fehler: ${zeile}`));
  return () => {
    document.removeEventListener("click", onKlick, true);
    ohneChat();
    ohneOrt();
    ohneFehler();
  };
}

/** Saves like the dialog does: context, debug section and a screenshot of the moment of stopping. */
export async function sendeSprachFeedback(aufnahme: FeedbackSprache, gerettet: boolean): Promise<void> {
  const info = sammleDebug();
  const anhang: FeedbackAnhang = { markierungen: [], sprache: aufnahme };
  if (!gerettet) {
    try {
      const b = await nimmBildschirm();
      anhang.screenshot = ohnePrefix(b.dataUrl);
      if (b.hinweis) anhang.screenshot_hinweis = b.hinweis;
    } catch (e) {
      anhang.screenshot_hinweis = `Kein Screenshot: ${e instanceof Error ? e.message : "nicht aufgenommen"}.`;
    }
  }
  const kopf = gerettet
    ? `Sprach-Feedback, ${mmss(aufnahme.dauer_sek)} min, nach einem Absturz gerettet.`
    : `Sprach-Feedback, ${mmss(aufnahme.dauer_sek)} min.`;
  await feedbackSenden(
    mitDebug(kopf, info),
    false,
    { ...leseKontext(), fenster: info.fenster, darstellung: info.darstellung || null },
    anhang,
  );
}

export const sprachFeedback = neuesSprachFeedback({
  api: tauriSprachFeedbackApi,
  jetzt: () => Date.now(),
  beobachte: beobachteApp,
  sende: sendeSprachFeedback,
  entwurf: {
    lies: () => lies(ENTWURF_KEY),
    schreib: (wert) => schreib(ENTWURF_KEY, wert),
    loesche: () => loesche(ENTWURF_KEY),
  },
});
