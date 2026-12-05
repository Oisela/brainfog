import { leseKontext } from "../feedback/kontext";
import { gedankeSammeln } from "./api";
import { sprachAufnahme } from "./aufnahme";
/** Who the recording belongs to while a thought is spoken. */
export const GEDANKE = "gedanke";
/**
 * Speak, and the words land in the notes. The lesson is taken when speaking begins: that is what
 * the thought is about, even if the learner has moved on when the text is ready.
 */
export function neueGedanken(aufnahme = sprachAufnahme, sammeln = gedankeSammeln, lektion = () => leseKontext().lektion) {
    let z = { meldung: null, gesammelt: 0 };
    const hoerer = new Set();
    function setze(neu) {
        z = { ...z, ...neu };
        for (const f of hoerer)
            f();
    }
    async function ablegen(text, wo) {
        try {
            const n = await sammeln(text, wo);
            setze({ meldung: { art: "gesammelt", id: n.id, titel: n.titel }, gesammelt: z.gesammelt + 1 });
        }
        catch (e) {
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
