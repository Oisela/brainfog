import type { LernApi } from "../lernen/api";
import type { Aktion, Stand } from "../lernen/typen";
import { setzeKontext, type FeedbackKontext } from "./kontext";

/**
 * Lesson, step and level as feedback should name them. Outside the step phase there is no
 * step; once the core is back at `bereit` there is no lesson either.
 */
export function kontextAusStand(stand: Stand): Pick<FeedbackKontext, "lektion" | "schritt" | "stufe"> {
  const a = stand.ansicht;
  if (a.phase === "bereit") return { lektion: null, schritt: null, stufe: null };
  const schritt = a.phase === "schritt" ? (a.schritte[a.schritte.length - 1]?.id ?? null) : null;
  return { lektion: stand.lektion, schritt, stufe: a.stufe };
}

/**
 * What the learner entered with this action, as a person would read it; `undefined` for
 * actions that are no input (clock, typing, navigation). `vorher` is the state the action
 * was sent in: it tells an option bet from a number bet.
 */
export function eingabeAus(aktion: Aktion, vorher: Stand | null): string | undefined {
  switch (aktion.art) {
    case "versuch":
      return aktion.text;
    case "ende":
      return aktion.kernaussage;
    case "auswahl":
      // Options are shown counting from 1 (keys 1, 2, …), so the feedback counts the same way.
      return `Auswahl ${aktion.wahl.map((i) => i + 1).join(", ")}`;
    case "wetten": {
      const schritte = vorher?.ansicht.schritte ?? [];
      const optionen = schritte[schritte.length - 1]?.wette?.optionen.length ?? 0;
      return optionen > 0 && typeof aktion.wahl === "number"
        ? `Wette: Option ${aktion.wahl + 1}`
        : `Wette: ${aktion.wahl}`;
    }
    default:
      return undefined;
  }
}

// Where the last input was made, kept here and not read back from the global context: the
// shell clears that on every view change, and the player is built anew when its view comes
// back. Module level, since only one lesson runs at a time.
let ort: { lektion: string | null; schritt: string | null } = { lektion: null, schritt: null };
let eingabe: string | null = null;

function merkeEingabe(text: string | null): void {
  eingabe = text;
  setzeKontext({ letzte_eingabe: text });
}

/**
 * Wraps the lesson API so every lesson that runs through it fills the feedback context
 * (`kontext.ts`): the player only has to be built on the wrapped API, it does not know about
 * feedback. Results and refusals of the core pass through unchanged.
 */
export function mitFeedbackKontext(api: LernApi): LernApi {
  let letzter: Stand | null = null;

  function uebernimm(stand: Stand | null): void {
    if (!stand) return;
    const neu = kontextAusStand(stand);
    // An answer belongs to its step: in a new step (or lesson) it would mislead. Back in the
    // same step (after a view change) it is restored.
    if (neu.lektion !== ort.lektion || neu.schritt !== ort.schritt) eingabe = null;
    ort = { lektion: neu.lektion, schritt: neu.schritt };
    setzeKontext({ ...neu, letzte_eingabe: eingabe });
    letzter = stand;
  }

  return {
    // Forwarded one by one, not spread: an API built as a class keeps its methods.
    lektionen: () => api.lektionen(),
    applet: (key) => api.applet(key),
    codeUrl: (pfad) => api.codeUrl(pfad),
    async start(lektion, stufe, t) {
      const stand = await api.start(lektion, stufe, t);
      uebernimm(stand);
      // A fresh start has no input yet, also when it is the same lesson again. Cleared only
      // now: a refused start leaves the running lesson as it was.
      merkeEingabe(null);
      return stand;
    },
    async aktion(aktion, t) {
      // Set before the call: a refused input is exactly what the learner may write about.
      const text = eingabeAus(aktion, letzter);
      if (text !== undefined) merkeEingabe(text);
      const stand = await api.aktion(aktion, t);
      uebernimm(stand);
      return stand;
    },
    async stand(t) {
      const stand = await api.stand(t);
      uebernimm(stand);
      return stand;
    },
  };
}
