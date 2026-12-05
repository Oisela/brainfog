import type { SitzungsWirkung } from "../../../typen/SitzungsWirkung";
import { gemerkteRegeln, liveModus, tauriLiveApi, type LiveApi, type LiveMeldung } from "../sprache/live";
import { invoke } from "@tauri-apps/api/core";
import { wirkungSatz } from "./ablauf";

/** Mirrors `StimmeKarte` and `StimmeRunde` in lern_core::karten::stimme (not exported by ts-rs). */
export interface StimmeKarte {
  id: string;
  thema_titel: string | null;
  frage: string;
  auftrag: string;
  antwort: string;
}
export interface StimmeRunde {
  sitzung: string | null;
  karte: StimmeKarte | null;
  uebrig: number;
  am_bildschirm: number;
  wirkung: SitzungsWirkung | null;
}

/** The core's side of a round by voice; the same rules and the same review as on the screen. */
export interface KartenStimmeApi {
  naechste(sitzung: string | null, beenden: boolean): Promise<StimmeRunde>;
  bewerten(sitzung: string, karte: string, note: number): Promise<void>;
}

export const tauriKartenStimmeApi: KartenStimmeApi = {
  naechste: (sitzung, beenden) => invoke<StimmeRunde>("karten_stimme_naechste", { sitzung, beenden }),
  bewerten: (sitzung, karte, note) => invoke<void>("karten_stimme_bewerten", { sitzung, karte, note }),
};

/**
 * What he says after the answer: the grade by word. Code, not the model (code before AI): the
 * four words of the buttons on the screen, and "stopp" to end. A word it cannot read is `null`.
 */
export function noteAusWort(text: string): 1 | 2 | 3 | 4 | "ende" | null {
  const t = ` ${text.toLowerCase().replace(/[.,!?;:]/g, " ").replace(/\s+/g, " ")} `;
  const hat = (...w: string[]) => w.some((x) => t.includes(` ${x} `) || t.includes(` ${x}`));
  if (hat("stopp", "stop", "ende", "schluss", "aufhören", "beenden", "fertig")) return "ende";
  // "Not easy" is a hard one, "not good" is a miss: the negation turns the word round.
  if (hat("nicht leicht", "nicht einfach", "nicht sicher")) return 2;
  if (hat("nicht gut", "nicht richtig")) return 1;
  if (hat("nochmal", "noch mal", "wiederholen", "falsch", "nicht gewusst", "wusste ich nicht", "keine ahnung")) return 1;
  if (hat("schwer", "mühsam", "mit mühe", "knapp", "unsicher", "nicht ganz")) return 2;
  if (hat("leicht", "einfach", "locker", "sicher")) return 4;
  if (hat("gut", "richtig", "gewusst", "stimmt", "sofort")) return 3;
  return null;
}

export type KartenStimmePhase = "aus" | "startet" | "frage" | "hoert" | "note";

export interface KartenStimmeZustand {
  an: boolean;
  phase: KartenStimmePhase;
  /** The card now said (its question), for the page. */
  frage: string | null;
  /** What was heard of him so far while he speaks. */
  teil: string | null;
  /** The last sentence about the round: its effect, or why it stopped. */
  hinweis: string | null;
  fehler: string | null;
  gemacht: number;
}

const AUS: KartenStimmeZustand = { an: false, phase: "aus", frage: null, teil: null, hinweis: null, fehler: null, gemacht: 0 };
const NOTE_FRAGE = "Wie war es? Nochmal, schwer, gut oder leicht?";
/** Unread grade words in a row before the round ends instead of asking for ever. */
const MAX_UNVERSTANDEN = 3;

/**
 * Cards by voice in the app (idea „Karten freihändig mit Stimme“): the voice says the question,
 * he answers aloud, the voice says the card's answer and he grades himself with a word, then the
 * review is written like a press on the screen. What counts and which card comes next the core
 * decides (`karten::stimme`); here is only the talk. The tutor's live mode is off meanwhile, so
 * only one ear is open.
 */
export function neueKartenStimme(
  api: KartenStimmeApi = tauriKartenStimmeApi,
  ohr: LiveApi = tauriLiveApi,
  tutorLive: { aus(): Promise<void> } = liveModus,
) {
  let z = AUS;
  const hoerer = new Set<() => void>();
  let lauf = 0;
  let wartend: ((text: string | null) => void) | null = null;

  function setze(neu: Partial<KartenStimmeZustand>) {
    z = { ...z, ...neu };
    for (const f of hoerer) f();
  }

  /** A sentence heard from him is for the one who waits; without one it is noise or the echo. */
  function melde(m: LiveMeldung) {
    if (!z.an) return;
    switch (m.art) {
      case "beginnt":
        // He starts talking while the voice speaks: it stops, so he can answer at once.
        if (!wartend) void ohr.still().catch(() => {});
        break;
      case "teil":
        if (wartend) setze({ teil: m.text || null });
        break;
      case "gehoert":
        setze({ teil: null });
        if (wartend) {
          const w = wartend;
          wartend = null;
          w(m.text);
        }
        break;
      case "aus":
        setze({ hinweis: "Karten mit Stimme aus: lange nichts gehört." });
        freigeben();
        break;
      case "fehler":
        setze({ fehler: m.text });
        freigeben();
        break;
    }
  }

  function freigeben() {
    lauf++;
    wartend?.(null);
    wartend = null;
  }

  const hoere = () => new Promise<string | null>((fertig) => (wartend = fertig));

  async function runde(mein: number) {
    const gilt = () => lauf === mein && z.an;
    let sitzung: string | null = null;
    let gemacht = 0;
    let grund: string | null = null;
    try {
      await tutorLive.aus();
      await ohr.start(gemerkteRegeln(), melde, "kette");
      while (gilt()) {
        const r = await api.naechste(sitzung, false);
        sitzung = r.sitzung ?? sitzung;
        if (!r.karte) {
          grund = gemacht === 0 ? "Keine Karte, die sich sprechen lässt." : null;
          break;
        }
        const k = r.karte;
        setze({ phase: "frage", frage: k.frage, teil: null });
        await ohr.sprich([k.frage, k.auftrag].filter(Boolean).join(" ")).catch(() => {});
        if (!gilt()) break;
        setze({ phase: "hoert" });
        const antwort = await hoere();
        if (!gilt() || antwort === null) break;
        if (noteAusWort(antwort) === "ende") break;
        setze({ phase: "note" });
        await ohr.sprich(`Die Karte sagt: ${k.antwort} ${NOTE_FRAGE}`).catch(() => {});
        let note: 1 | 2 | 3 | 4 | "ende" | null = null;
        for (let i = 0; i < MAX_UNVERSTANDEN && gilt(); i++) {
          const wort = await hoere();
          if (!gilt() || wort === null) break;
          note = noteAusWort(wort);
          if (note !== null) break;
          await ohr.sprich("Das habe ich nicht verstanden. Nochmal, schwer, gut oder leicht?").catch(() => {});
        }
        if (!gilt() || note === null || note === "ende") break;
        await api.bewerten(sitzung as string, k.id, note);
        gemacht++;
        setze({ gemacht });
      }
    } catch (e) {
      setze({ fehler: String(e) });
    }
    // Close the round whatever ended it: the time and the effect belong to what was graded.
    let satz = grund;
    if (sitzung) {
      try {
        const ende = await api.naechste(sitzung, true);
        if (ende.wirkung) satz = wirkungSatz(ende.wirkung);
      } catch (e) {
        setze({ fehler: String(e) });
      }
    }
    await ohr.stopp().catch(() => {});
    await ohr.still().catch(() => {});
    if (lauf === mein || z.an) setze({ an: false, phase: "aus", frage: null, teil: null, hinweis: satz ?? z.hinweis });
  }

  return {
    zustand: (): KartenStimmeZustand => z,
    abonniere: (f: () => void) => {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },
    /** Starts the round, or ends the one that runs; resolves when it is over. */
    async schalte(): Promise<void> {
      if (z.an) {
        // Ending by button: the loop sees it at its next step and closes the round.
        const w = wartend;
        wartend = null;
        setze({ an: false });
        w?.(null);
        await ohr.still().catch(() => {});
        return;
      }
      lauf++;
      z = { ...AUS, an: true, phase: "startet" };
      for (const f of hoerer) f();
      await runde(lauf);
    },
    vergissFehler(): void {
      if (z.fehler) setze({ fehler: null });
    },
  };
}

export const kartenStimme = neueKartenStimme();
