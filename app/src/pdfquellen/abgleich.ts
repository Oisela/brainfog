import { pdfLesen, pdfTextAblegen, pdfTextOffen } from "../api";
import { pdfTexte } from "../ansichten/pdf-laden";
import { leseAppSprache, pl, uebersetze } from "../einstellungen/appSprache";

// The text of the PDFs in the folders of this device, for `suche` and `lies` over the bridge
// (`lern_core::pdftext`). pdf.js reads it here, one PDF after the other in the background, since
// the core has no PDF reader of its own. The core says what is missing; what was read once
// stays until the file changes.

export interface AbgleichStand {
  laeuft: boolean;
  fertig: number;
  gesamt: number;
  fehler: string | null;
}

export interface AbgleichApi {
  offen(): Promise<string[]>;
  lies(quelle: string): Promise<{ seite: number; text: string }[]>;
  ablegen(quelle: string, seiten: { seite: number; text: string }[]): Promise<void>;
}

const tauriApi: AbgleichApi = {
  offen: pdfTextOffen,
  lies: async (quelle) => pdfTexte(await pdfLesen(quelle)),
  ablegen: pdfTextAblegen,
};

/** A short breath between two PDFs, so learning in the app stays smooth. */
const PAUSE_MS = 200;

let stand: AbgleichStand = { laeuft: false, fertig: 0, gesamt: 0, fehler: null };
const hoerer = new Set<() => void>();
let runde = 0;
// Asked again while a run went on (a folder was added): one more run afterwards.
let nochmal = false;
let pauseTimer: ReturnType<typeof setTimeout> | null = null;
let pauseLoeser: (() => void) | null = null;

function loesePause() {
  if (pauseTimer !== null) {
    clearTimeout(pauseTimer);
    pauseTimer = null;
  }
  if (pauseLoeser) {
    const r = pauseLoeser;
    pauseLoeser = null;
    r();
  }
}

function setze(neu: Partial<AbgleichStand>) {
  stand = { ...stand, ...neu };
  hoerer.forEach((h) => h());
}

export const textAbgleich = {
  stand: () => stand,
  abonniere(h: () => void): () => void {
    hoerer.add(h);
    return () => hoerer.delete(h);
  },
  /** Reads what is missing. A call while one runs adds one more run after it; `stoppe` ends it. */
  async starte(api: AbgleichApi = tauriApi): Promise<void> {
    if (stand.laeuft) {
      nochmal = true;
      return;
    }
    nochmal = false;
    const meine = ++runde;
    setze({ laeuft: true, fertig: 0, gesamt: 0, fehler: null });
    try {
      const offen = await api.offen();
      if (meine !== runde) return;
      setze({ gesamt: offen.length });
      const gescheitert: string[] = [];
      let fertig = 0;
      for (const quelle of offen) {
        if (meine !== runde) return;
        let seiten: { seite: number; text: string }[] = [];
        try {
          seiten = await api.lies(quelle);
        } catch {
          // A broken PDF is kept without text, so it is not tried again until it changes.
        }
        if (meine !== runde) return;
        await api.ablegen(quelle, seiten).catch((e) => gescheitert.push(String(e)));
        if (meine !== runde) return;
        setze({ fertig: ++fertig });
        await new Promise<void>((r) => {
          pauseLoeser = r;
          pauseTimer = setTimeout(() => {
            pauseTimer = null;
            pauseLoeser = null;
            r();
          }, PAUSE_MS);
        });
      }
      if (meine !== runde) return;
      const n = gescheitert.length;
      if (n > 0) {
        const sprache = leseAppSprache();
        setze({
          fehler: uebersetze(
            sprache,
            `${n} ${pl(sprache, n, "PDF konnte", "PDFs konnten", "PDF could", "PDFs could")} nicht abgelegt werden: ${gescheitert[0]}`,
            `${n} ${pl(sprache, n, "PDF", "PDFs", "PDF", "PDFs")} could not be stored: ${gescheitert[0]}`,
          ),
        });
      }
    } catch (e) {
      if (meine === runde) setze({ fehler: String(e) });
    } finally {
      if (meine === runde) {
        setze({ laeuft: false });
        if (nochmal) void textAbgleich.starte(api);
      }
    }
  },
  stoppe(): void {
    runde++;
    nochmal = false;
    loesePause();
    setze({ laeuft: false });
  },
};
