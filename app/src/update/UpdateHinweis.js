import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useState } from "react";
import { relaunch } from "@tauri-apps/plugin-process";
import { check } from "@tauri-apps/plugin-updater";
import { linkOeffnen } from "../link/oeffnen";
import RueckfallHinweis from "./RueckfallHinweis";
import StartHinweis from "./StartHinweis";
import { updateSichern } from "./sicherung";
import { useUpdateCheck } from "./useUpdateCheck";
import "./update.css";
/**
 * The button sits in the header's status area (4. 12.); this
 * mounts only the start check. Nothing is downloaded or installed before the click. The click
 * first saves the vault (tag plus bundle, uncommitted changes included, S2), then loads the
 * signed update, installs it and restarts the app. If saving fails, the reason is shown and a
 * second click updates anyway: the update itself does not touch the vault, so a missing
 * snapshot must not lock the user on an old version. If the update cannot be installed in place
 * (no signed artifact for this build, an app started outside its installer), the download page
 * opens instead, as before.
 */
export default function UpdateHinweis() {
    // The start check after an update (S2) rides along here, since this is mounted for every view.
    return (_jsxs(_Fragment, { children: [_jsx(RueckfallHinweis, {}), _jsx(StartHinweis, {})] }));
}
/** Installs the signed update in place and restarts. `false`: the feed offers nothing for this app. */
async function installieren() {
    // 30s timeout is plenty for the small manifest check.
    const update = await check({ timeout: 30_000 });
    if (!update)
        return false;
    // 900s (15 min) timeout for downloading the bundle (~100 MB AppImage) on slow links.
    await update.downloadAndInstall(undefined, { timeout: 900_000 });
    // Windows exits for the installer before this line; Linux and macOS restart here.
    await relaunch();
    return true;
}
/** Prepends a short German translation to an update error, analogous to the way back. */
export function fehlerUebersetzen(e) {
    const text = e instanceof Error ? e.message : String(e);
    const lower = text.toLowerCase();
    let prefix = "Update fehlgeschlagen";
    if (lower.includes("timeout") || lower.includes("timed out") || lower.includes("zeitüberschreitung")) {
        prefix = "Zeitüberschreitung";
    }
    else if (lower.includes("signature") || lower.includes("minisign") || lower.includes("signatur")) {
        prefix = "Signatur passt nicht";
    }
    else if (lower.includes("connect") || lower.includes("network") || lower.includes("verbindung")) {
        prefix = "Keine Verbindung";
    }
    else if (lower.includes("not found") || lower.includes("nicht gefunden")) {
        prefix = "Release nicht gefunden";
    }
    else if (lower.includes("permission") || lower.includes("berechtigung") || lower.includes("denied")) {
        prefix = "Berechtigung verweigert";
    }
    if (text.startsWith(prefix))
        return text;
    return `${prefix}: ${text}`;
}
/** `beschriftung` replaces "Update verfügbar: v…" while nothing runs (Bau › Neuerungen). */
export function UpdateKnopf({ beschriftung } = {}) {
    const update = useUpdateCheck();
    const [schritt, setSchritt] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [ladeFehler, setLadeFehler] = useState(null);
    const [linkFehler, setLinkFehler] = useState(null);
    if (!update)
        return null;
    const oeffnen = () => {
        setLinkFehler(null);
        linkOeffnen(update.url).catch((e) => setLinkFehler(e.message));
    };
    const klick = async () => {
        if (ladeFehler !== null) {
            oeffnen();
            return;
        }
        if (fehler === null) {
            setSchritt("sichern");
            try {
                await updateSichern(update.version);
            }
            catch (e) {
                setFehler(String(e));
                setSchritt(null);
                return;
            }
        }
        setSchritt("laden");
        try {
            if (!(await installieren()))
                oeffnen();
        }
        catch (e) {
            setLadeFehler(fehlerUebersetzen(e));
        }
        finally {
            setSchritt(null);
        }
    };
    const titel = ladeFehler !== null
        ? `Update ließ sich nicht installieren: ${ladeFehler}`
        : fehler !== null
            ? `Sicherung unvollständig: ${fehler}`
            : "Sichert zuerst den Vault, dann lädt und installiert es das Update und startet die App neu";
    const text = linkFehler ??
        (schritt === "sichern"
            ? "Sichere den Vault …"
            : schritt === "laden"
                ? `Lade v${update.version} …`
                : ladeFehler !== null
                    ? `Update ging nicht – Download-Seite öffnen`
                    : fehler !== null
                        ? `Sicherung unvollständig – trotzdem zu v${update.version}`
                        : (beschriftung ?? `Update verfügbar: v${update.version}`));
    return (_jsx("button", { type: "button", className: "update-hinweis", disabled: schritt !== null, title: titel, onClick: () => void klick(), children: text }));
}
