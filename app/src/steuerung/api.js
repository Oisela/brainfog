import { invoke } from "@tauri-apps/api/core";
/** Where it stumbles and what comes next, for one subject or for everything. */
export function steuerungLage(fach) {
    return invoke("steuerung_lage", { fach });
}
/** The same for one mock exam: only what its parts found. */
export function steuerungProbe(probe) {
    return invoke("steuerung_probe", { probe });
}
/** The start of a lesson (`stunde::start`): where to go on, what is next and the ways to it. */
export function stundeStart(fach) {
    return invoke("stunde_start", { fach });
}
