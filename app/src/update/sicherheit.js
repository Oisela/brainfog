import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { isReleaseUrl, downloadUrl } from "./release";
import { compareVersions, parseVersion } from "./version";
// One check per window: the start check reads every lesson, and every mount (settings, the
// hint, leaving focus mode) should see the same answer.
let bericht = null;
const hoerer = new Set();
/** The check at this start (S2). `null` if it could not run; never rejects. */
export function startBericht() {
    bericht ??= invoke("update_start").catch(() => null);
    return bericht;
}
/** Hides the finding for good; the next start takes today's errors as the baseline. */
export async function befundQuittieren() {
    await invoke("update_befund_quittieren");
    const alt = await startBericht();
    const neu = alt ? { ...alt, befund: null } : null;
    bericht = Promise.resolve(neu);
    for (const h of hoerer)
        h(neu);
}
export function useStartBericht() {
    const [b, setB] = useState(null);
    useEffect(() => {
        let lebt = true;
        void startBericht().then((x) => {
            if (lebt)
                setB(x);
        });
        hoerer.add(setB);
        return () => {
            lebt = false;
            hoerer.delete(setB);
        };
    }, []);
    return b;
}
export function backupsListe() {
    return invoke("backups_liste");
}
/** Only paths from {@link backupsListe} are accepted on the Rust side. */
export function backupWiederherstellen(pfad) {
    return invoke("backup_wiederherstellen", { pfad });
}
// Once per window, like the start check: every later call gets the same answer.
let startMarke = null;
/**
 * Tells the shell this version reached the UI (#1316): two starts without it and the app goes
 * back to the version before. Resolves with that automatic way back if it is not shown yet.
 */
export function startOk() {
    startMarke ??= invoke("start_ok").catch(() => null);
    return startMarke;
}
/** The way back was reported; it is not shown again. */
export function rueckfallQuittieren() {
    return invoke("rueckfall_quittieren");
}
/** Test helper: forget the start check. */
export function resetStartBericht() {
    bericht = null;
    startMarke = null;
    hoerer.clear();
}
/**
 * Where the installer of `version` can be downloaded: the matching installer from the release
 * list, else the release page built from the version. `null` for anything that is no plain
 * version or would leave this project's releases.
 */
export function vorigeUrl(version, releases, platform) {
    const v = parseVersion(version);
    if (!v)
        return null;
    const release = releases.find((r) => compareVersions(r.version, version) === 0);
    const url = release
        ? downloadUrl(release, platform)
        : // Not among the newest releases: an old one, and those are in the old repo (kept as archive).
            `https://github.com/Oisela/lernplattform-releases/releases/tag/v${version.trim().replace(/^[vV]/, "")}`;
    return isReleaseUrl(url) ? url : null;
}
/** "Vorige Version" only makes sense for an older version (not after going back already). */
export function istAelter(vorige, aktuell) {
    const c = compareVersions(vorige, aktuell);
    return c !== null && c < 0;
}
