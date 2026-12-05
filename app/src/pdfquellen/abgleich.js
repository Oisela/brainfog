import { pdfLesen, pdfTextAblegen, pdfTextOffen } from "../api";
import { pdfTexte } from "../ansichten/pdf-laden";
const tauriApi = {
    offen: pdfTextOffen,
    lies: async (quelle) => pdfTexte(await pdfLesen(quelle)),
    ablegen: pdfTextAblegen,
};
/** A short breath between two PDFs, so learning in the app stays smooth. */
const PAUSE_MS = 200;
let stand = { laeuft: false, fertig: 0, gesamt: 0, fehler: null };
const hoerer = new Set();
let runde = 0;
// Asked again while a run went on (a folder was added): one more run afterwards.
let nochmal = false;
function setze(neu) {
    stand = { ...stand, ...neu };
    hoerer.forEach((h) => h());
}
export const textAbgleich = {
    stand: () => stand,
    abonniere(h) {
        hoerer.add(h);
        return () => hoerer.delete(h);
    },
    /** Reads what is missing. A call while one runs adds one more run after it; `stoppe` ends it. */
    async starte(api = tauriApi) {
        if (stand.laeuft) {
            nochmal = true;
            return;
        }
        nochmal = false;
        const meine = ++runde;
        setze({ laeuft: true, fertig: 0, gesamt: 0, fehler: null });
        try {
            const offen = await api.offen();
            setze({ gesamt: offen.length });
            const gescheitert = [];
            for (const quelle of offen) {
                if (meine !== runde)
                    return;
                let seiten = [];
                try {
                    seiten = await api.lies(quelle);
                }
                catch {
                    // A broken PDF is kept without text, so it is not tried again until it changes.
                }
                await api.ablegen(quelle, seiten).catch((e) => gescheitert.push(String(e)));
                setze({ fertig: stand.fertig + 1 });
                await new Promise((r) => setTimeout(r, PAUSE_MS));
            }
            const n = gescheitert.length;
            if (n > 0)
                setze({ fehler: `${n} ${n === 1 ? "PDF konnte" : "PDFs konnten"} nicht abgelegt werden: ${gescheitert[0]}` });
        }
        catch (e) {
            setze({ fehler: String(e) });
        }
        finally {
            if (meine === runde) {
                setze({ laeuft: false });
                if (nochmal)
                    void textAbgleich.starte(api);
            }
        }
    },
    stoppe() {
        runde++;
        nochmal = false;
        setze({ laeuft: false });
    },
};
