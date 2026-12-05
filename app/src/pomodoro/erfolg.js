import { invoke } from "@tauri-apps/api/core";
export function pausenErfolg(seitMs) {
    return invoke("pausen_erfolg", { seitMs });
}
