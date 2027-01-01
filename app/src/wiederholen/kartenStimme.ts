import type { SitzungsWirkung } from "../../../typen/SitzungsWirkung";
import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";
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

/** Mirrors `Wort` in lern_core::karten::stimme: what he said after the card's answer. */
export type Wort = { art: "note"; note: 1 | 2 | 3 | 4 } | { art: "ende" } | { art: "unklar" };

/** The core's side of a round by voice; the same rules and the same review as on the screen. */
export interface KartenStimmeApi {
  /** The rules of the core read the said word (grade, stop or unclear); the model does not. */
  wort(text: string, alsAntwort?: boolean): Promise<Wort>;
  naechste(sitzung: string | null, beenden: boolean): Promise<StimmeRunde>;
  bewerten(sitzung: string, karte: string, note: number): Promise<void>;
}

export const tauriKartenStimmeApi: KartenStimmeApi = {
  wort: (text, alsAntwort) => invoke<Wort>("karten_stimme_wort", { text, alsAntwort }),
  naechste: (sitzung, beenden) => invoke<StimmeRunde>("karten_stimme_naechste", { sitzung, beenden }),
  bewerten: (sitzung, karte, note) => invoke<void>("karten_stimme_bewerten", { sitzung, karte, note }),
};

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
const noteFrage = () =>
  uebersetze(
    leseAppSprache(),
    "Wie war es? Nochmal, schwer, gut oder leicht?",
    "How was it? Again, hard, good, or easy?",
  );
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
  let aktLauf: Promise<void> | null = null;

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
        setze({
          hinweis: uebersetze(
            leseAppSprache(),
            "Karten mit Stimme aus: lange nichts gehört.",
            "Voice cards off: nothing heard for a while.",
          ),
        });
        freigeben();
        break;
      case "fehler":
        setze({ fehler: m.text });
        freigeben();
        break;
    }
  }

  function freigeben() {
    const w = wartend;
    wartend = null;
    setze({ an: false });
    w?.(null);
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
          grund =
            gemacht === 0
              ? uebersetze(
                  leseAppSprache(),
                  "Keine Karte, die sich sprechen lässt.",
                  "No card suitable for voice mode.",
                )
              : null;
          break;
        }
        const k = r.karte;
        setze({ phase: "frage", frage: k.frage, teil: null });
        await ohr.sprich([k.frage, k.auftrag].filter(Boolean).join(" ")).catch(() => {});
        if (!gilt()) break;
        setze({ phase: "hoert" });
        const antwort = await hoere();
        if (!gilt() || antwort === null) break;
        if ((await api.wort(antwort, true)).art === "ende") break;
        setze({ phase: "note" });
        await ohr
          .sprich(
            uebersetze(
              leseAppSprache(),
              `Die Karte sagt: ${k.antwort} ${noteFrage()}`,
              `The card says: ${k.antwort} ${noteFrage()}`,
            ),
          )
          .catch(() => {});
        let note: 1 | 2 | 3 | 4 | null = null;
        let ende = false;
        for (let i = 0; i < MAX_UNVERSTANDEN && gilt(); i++) {
          const gesagt = await hoere();
          if (!gilt() || gesagt === null) break;
          const w = await api.wort(gesagt);
          if (w.art === "note") note = w.note;
          if (w.art === "ende") ende = true;
          if (note !== null || ende) break;
          await ohr
            .sprich(
              uebersetze(
                leseAppSprache(),
                "Das habe ich nicht verstanden. Nochmal, schwer, gut oder leicht?",
                "I didn't catch that. Again, hard, good, or easy?",
              ),
            )
            .catch(() => {});
        }
        if (!gilt() || note === null || ende || sitzung === null) break;
        await api.bewerten(sitzung, k.id, note);
        gemacht++;
        setze({ gemacht });
      }
    } catch (e) {
      if (lauf === mein) setze({ fehler: String(e) });
    }
    // Close the round whatever ended it: the time and the effect belong to what was graded.
    let satz = grund;
    if (sitzung) {
      try {
        const ende = await api.naechste(sitzung, true);
        if (ende.wirkung) satz = wirkungSatz(ende.wirkung);
      } catch (e) {
        if (lauf === mein) setze({ fehler: String(e) });
      }
    }
    if (lauf === mein) {
      await ohr.stopp().catch(() => {});
      await ohr.still().catch(() => {});
      if (lauf === mein) setze({ an: false, phase: "aus", frage: null, teil: null, hinweis: satz ?? z.hinweis });
    }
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
        freigeben();
        await ohr.still().catch(() => {});
        return;
      }
      if (aktLauf) await aktLauf;
      if (z.an) return;
      lauf++;
      z = { ...AUS, an: true, phase: "startet" };
      for (const f of hoerer) f();
      const p = runde(lauf);
      aktLauf = p;
      try {
        await p;
      } finally {
        if (aktLauf === p) aktLauf = null;
      }
    },
    vergissFehler(): void {
      if (z.fehler) setze({ fehler: null });
    },
  };
}

export const kartenStimme = neueKartenStimme();
