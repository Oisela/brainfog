import type { NotizSeite } from "../../../typen/NotizSeite";
import { leseKontext } from "../feedback/kontext";
import { gedankeSammeln } from "./api";
import { sprachAufnahme, type Aufnahme } from "./aufnahme";

/** Who the recording belongs to while a thought is spoken. */
export const GEDANKE = "gedanke";

export type GedankeMeldung = { art: "gesammelt"; id: string; titel: string } | { art: "fehler"; text: string };

export interface GedankeZustand {
  meldung: GedankeMeldung | null;
  /** Counts the stored thoughts, so a list on screen knows when to read again. */
  gesammelt: number;
}

export interface Gedanken {
  zustand: () => GedankeZustand;
  abonniere: (f: () => void) => () => void;
  umschalten: () => void;
  verwirf: () => void;
  vergissMeldung: () => void;
}

type Sammeln = (text: string, lektion: string | null) => Promise<NotizSeite>;

/**
 * Speak, and the words land in the notes. The lesson is taken when speaking begins: that is what
 * the thought is about, even if the learner has moved on when the text is ready.
 */
export function neueGedanken(
  aufnahme: Aufnahme = sprachAufnahme,
  sammeln: Sammeln = gedankeSammeln,
  lektion: () => string | null = () => leseKontext().lektion,
): Gedanken {
  let z: GedankeZustand = { meldung: null, gesammelt: 0 };
  let sammelLauf = 0;
  const hoerer = new Set<() => void>();
  function setze(neu: Partial<GedankeZustand>) {
    z = { ...z, ...neu };
    for (const f of hoerer) f();
  }

  async function ablegen(text: string, wo: string | null) {
    const mein = ++sammelLauf;
    try {
      const n = await sammeln(text, wo);
      if (mein !== sammelLauf) return;
      setze({ meldung: { art: "gesammelt", id: n.id, titel: n.titel }, gesammelt: z.gesammelt + 1 });
    } catch (e) {
      if (mein !== sammelLauf) return;
      // No file: the words are shown, so they can still be copied.
      setze({ meldung: { art: "fehler", text: `${String(e)} Dein Text: ${text}` } });
    }
  }

  return {
    zustand: () => z,
    abonniere: (f) => {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },
    umschalten: () => {
      setze({ meldung: null });
      const wo = lektion();
      void aufnahme.umschalte(GEDANKE, (text) => void ablegen(text, wo));
    },
    verwirf: () => aufnahme.breche(GEDANKE),
    vergissMeldung: () => setze({ meldung: null }),
  };
}

export const gedanken = neueGedanken();
