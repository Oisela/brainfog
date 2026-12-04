import { invoke } from "@tauri-apps/api/core";
import { altpruefungen, anschauen, blaetter, faecherUebersicht, leseplan, type Uebersicht } from "../api";
import type { BuehnenBefehl } from "../buehne/api";
import { tauriLernApi } from "../lernen/api";
import type { FachDaten, Ziel } from "./regal";

/** What the Ablage reads, all of it existing core commands; tests pass their own. */
export interface AblageApi {
  uebersicht(): Promise<Uebersicht>;
  /** The things of one subject; a part that fails stays empty and says why in `fehler`. */
  fach(fachId: string): Promise<FachDaten & { fehler: string[] }>;
  /** The command for "Im Tutor öffnen", checked by the shell like `zeige_*` (`buehne::ablage_befehl`). */
  befehl(z: Ziel): Promise<BuehnenBefehl>;
}

async function oder<T>(p: Promise<T>, leer: T, fehler: string[]): Promise<T> {
  try {
    return await p;
  } catch (e) {
    fehler.push(String(e));
    return leer;
  }
}

export const tauriAblageApi: AblageApi = {
  uebersicht: faecherUebersicht,
  async fach(fachId) {
    const fehler: string[] = [];
    const [alle, a, plan, b, alt] = await Promise.all([
      oder(tauriLernApi.lektionen(), [], fehler),
      oder(anschauen(fachId), [], fehler),
      oder(leseplan(fachId), null, fehler),
      oder(blaetter(fachId), [], fehler),
      oder(altpruefungen(fachId).then((x) => x.pruefungen), [], fehler),
    ]);
    return { lektionen: alle.filter((l) => l.fach === fachId), anschauen: a, plan, blaetter: b, pruefungen: alt, fehler };
  },
  befehl: (z) => invoke<BuehnenBefehl>("ablage_befehl", { art: z.art, ziel: z.ziel, titel: z.titel }),
};
