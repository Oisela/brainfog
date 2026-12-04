import { invoke } from "@tauri-apps/api/core";
import type { EingangStand } from "../../../typen/EingangStand";
import type { KnotenVorschlag } from "../../../typen/KnotenVorschlag";
import type { Uebernommen } from "../../../typen/Uebernommen";
import type { VorschlagBezug } from "../../../typen/VorschlagBezug";

export type { EingangStand, KnotenVorschlag, Uebernommen, VorschlagBezug };

/** What the view needs from the core; tests pass their own. */
export interface EingangApi {
  stand(): Promise<EingangStand>;
  bestaetigen(id: string, stand: string, aussage: string, text: string, ohneOffene: boolean): Promise<Uebernommen>;
  zuruecknehmen(id: string, stand: string): Promise<void>;
  ablehnen(id: string, stand: string): Promise<void>;
  zurueckholen(id: string): Promise<void>;
}

export const tauriEingangApi: EingangApi = {
  stand: () => invoke<EingangStand>("eingang_stand"),
  bestaetigen: (id, stand, aussage, text, ohneOffene) =>
    invoke<Uebernommen>("knoten_bestaetigen", { id, stand, aussage, text, ohneOffene }),
  zuruecknehmen: (id, stand) => invoke("knoten_zuruecknehmen", { id, stand }),
  ablehnen: (id, stand) => invoke("knoten_ablehnen", { id, stand }),
  zurueckholen: (id) => invoke("knoten_zurueckholen", { id }),
};
