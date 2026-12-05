import { convertFileSrc, invoke } from "@tauri-apps/api/core";
import type { Voraussetzung } from "../../../typen/Voraussetzung";
import type { Aktion, AppletDaten, LektionKurz, Stand, Stufe, Tiefe, TiefeVorschlag } from "./typen";

/**
 * The lesson commands of the shell (`app/src-tauri/src/lib.rs`). Kept as an interface so the
 * player can be tested against a fake. `t` is a monotonic time in ms (`performance.now()`):
 * the core owns no clock.
 */
export interface LernApi {
  lektionen(): Promise<LektionKurz[]>;
  start(lektion: string, stufe: Stufe | null, t: number, tiefe?: Tiefe): Promise<Stand>;
  /** What the plan suggests for the depth of the hour; optional so fakes need not know it. */
  tiefeVorschlag?(): Promise<TiefeVorschlag | null>;
  aktion(aktion: Aktion, t: number): Promise<Stand>;
  /** The running lesson, e.g. after coming back to "Lernen". */
  stand(t: number): Promise<Stand | null>;
  applet(key: string): Promise<AppletDaten | null>;
  /** Prerequisites of a lesson that do not sit yet; optional so fakes need not know it. */
  voraussetzungen?(lektion: string): Promise<Voraussetzung[]>;
  /** URL the applet frame can load `applet.js` from. */
  codeUrl(pfad: string): string;
}

export const tauriLernApi: LernApi = {
  lektionen: () => invoke<LektionKurz[]>("lektionen"),
  start: (lektion, stufe, t, tiefe) => invoke<Stand>("lektion_start", { lektion, stufe, tiefe: tiefe ?? null, t }),
  tiefeVorschlag: () => invoke<TiefeVorschlag | null>("tiefe_vorschlag"),
  aktion: (aktion, t) => invoke<Stand>("lektion_aktion", { aktion, t }),
  stand: (t) => invoke<Stand | null>("lektion_stand", { t }),
  applet: (key) => invoke<AppletDaten | null>("applet_quelle", { key }),
  voraussetzungen: (lektion) => invoke<Voraussetzung[]>("lektion_voraussetzungen", { lektion }),
  codeUrl: (pfad) => convertFileSrc(pfad),
};
