import type { LernApi } from "./api";
import type { Aktion, SchrittAnsicht, Stand } from "./typen";

/**
 * States in the shape the core sends, modeled on the synthetic example lesson
 * (`docs/beispiel/vault`, "Federpendel (Beispiel)"). Test data only, no real lessons.
 */
export function schritt(teil: Partial<SchrittAnsicht> = {}): SchrittAnsicht {
  return {
    id: "s-ansatz",
    titel: "Bewegungsgleichung",
    erklaerung: "Die Feder zieht mit $F = -Dx$ zurück.",
    erklaerung_verfuegbar: false,
    frage: { text: "Für welches $\\omega$ löst $x(t) = A\\cos(\\omega t)$ die Gleichung?", art: "ausdruck", optionen: [] },
    tor: "zu",
    versuch_moeglich: true,
    ergebnis: null,
    meldung: null,
    rueckfrage: null,
    vergleich_offen: false,
    geloest: false,
    hinweise: [],
    hinweis_stufen: 3,
    hinweis_verfuegbar: false,
    loesung: null,
    loesung_verfuegbar: false,
    checks: [],
    wette: null,
    bilder: [],
    woran_frage: false,
    fehler_satz: null,
    ...teil,
  };
}

export function stand(teil: Partial<Stand> = {}, schritte: SchrittAnsicht[] = [schritt()]): Stand {
  return {
    sitzung: "01M61J0000000000000000000A",
    lektion: "01M61H2CRWABBTQCJQ6750P1X2",
    titel: "Federpendel (Beispiel)",
    applet: "test-feder",
    ansicht: {
      phase: "schritt",
      stufe: "C",
      einleitung: "Ein Körper hängt an einer Feder und schwingt.",
      einleitung_bilder: [],
      applet: "ganz",
      schritte,
      weiter_moeglich: false,
      wette_aktiv: false,
      eigene_kernaussage: null,
      kernaussage: null,
    },
    nachrichten: [],
    hilfe: "nichts",
    papier: false,
    pause: false,
    kleiner_moeglich: true,
    naechste_uhr_ms: null,
    wette_nr: null,
    ...teil,
  };
}

export interface FakeKern {
  api: LernApi;
  aufrufe: { aktion: Aktion; t: number }[];
}

/**
 * A stand-in for the core: `antworte` decides the next state (or throws the core's refusal
 * text). The rules under test stay in the Rust tests; this only checks the wiring.
 */
export function fakeKern(start: Stand, antworte: (a: Aktion, t: number, vorher: Stand) => Stand): FakeKern {
  let aktuell = start;
  const aufrufe: { aktion: Aktion; t: number }[] = [];
  const api: LernApi = {
    lektionen: async () => [],
    start: async () => aktuell,
    stand: async () => aktuell,
    applet: async () => null,
    codeUrl: (p) => p,
    aktion: async (aktion, t) => {
      aufrufe.push({ aktion, t });
      aktuell = antworte(aktion, t, aktuell);
      return aktuell;
    },
  };
  return { api, aufrufe };
}
