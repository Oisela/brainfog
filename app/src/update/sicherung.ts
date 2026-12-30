import { invoke } from "@tauri-apps/api/core";
import { leseAppSprache, uebersetze } from "../einstellungen/appSprache";

// Mirrors `UpdateSicherung` in src-tauri/src/lib.rs.
export interface UpdateSicherung {
  tag: string;
  pfad: string;
  ohne_stand: string | null;
}

/**
 * Tag `vor-update-<version>` plus a verified bundle in the app's data folder (S2). A snapshot
 * without the uncommitted changes rejects like a failed one, so the user is asked before the
 * download; tag and bundle exist then.
 */
export async function updateSichern(version: string): Promise<UpdateSicherung> {
  const s = await invoke<UpdateSicherung>("update_sichern", { version });
  if (s.ohne_stand) {
    return Promise.reject(
      uebersetze(
        leseAppSprache(),
        `Nicht committete Änderungen fehlen in der Sicherung: ${s.ohne_stand}`,
        `Uncommitted changes are missing from the backup: ${s.ohne_stand}`,
      ),
    );
  }
  return s;
}
