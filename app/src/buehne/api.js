import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
/** The shell's event with a new command of the stage, see `buehne::EREIGNIS` in the shell. */
export const BUEHNE_EREIGNIS = "buehne";
export const tauriBuehnenApi = {
    bei: (bei) => listen(BUEHNE_EREIGNIS, (e) => bei(e.payload)),
    melde: (zustand) => invoke("buehne_zustand", { zustand }),
    heute: () => invoke("buehne_heute"),
    linkOeffnen: (url) => invoke("buehne_link_oeffnen", { url }),
};
