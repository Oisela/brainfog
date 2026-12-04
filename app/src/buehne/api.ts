import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { Befehl as BuehnenBefehl } from "../../../typen/BuehnenBefehl";
import type { Gesendet as BuehnenGesendet } from "../../../typen/BuehnenGesendet";
import type { Spalte as BuehnenSpalte } from "../../../typen/BuehnenSpalte";
import type { Zustand as BuehnenZustand } from "../../../typen/BuehnenZustand";

export type { BuehnenBefehl, BuehnenGesendet, BuehnenSpalte, BuehnenZustand };

/** The shell's event with a new command of the stage, see `buehne::EREIGNIS` in the shell. */
export const BUEHNE_EREIGNIS = "buehne";

export interface BuehnenApi {
  /** Calls `bei` with every new command and its side. The promise gives the function that stops listening. */
  bei(bei: (b: BuehnenGesendet) => void): Promise<() => void>;
  /** Where the app is, for `wo_bin_ich`. */
  melde(z: BuehnenZustand): Promise<void>;
  /** Today's commands, oldest first, for the history of the tutor window after a restart. */
  heute(): Promise<BuehnenGesendet[]>;
  /** Opens a web link in the browser, after the learner said yes; the shell checks it again. */
  linkOeffnen(url: string): Promise<void>;
}

export const tauriBuehnenApi: BuehnenApi = {
  bei: (bei) => listen<BuehnenGesendet>(BUEHNE_EREIGNIS, (e) => bei(e.payload)),
  melde: (zustand) => invoke<void>("buehne_zustand", { zustand }),
  heute: () => invoke<BuehnenGesendet[]>("buehne_heute"),
  linkOeffnen: (url) => invoke<void>("buehne_link_oeffnen", { url }),
};
