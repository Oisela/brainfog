import { invoke } from "@tauri-apps/api/core";
/**
 * Tag `vor-update-<version>` plus a verified bundle in the app's data folder (S2). A snapshot
 * without the uncommitted changes rejects like a failed one, so the user is asked before the
 * download; tag and bundle exist then.
 */
export async function updateSichern(version) {
    const s = await invoke("update_sichern", { version });
    if (s.ohne_stand) {
        return Promise.reject(`Nicht committete Änderungen fehlen in der Sicherung: ${s.ohne_stand}`);
    }
    return s;
}
