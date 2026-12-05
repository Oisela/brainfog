import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import UpdateBereich from "../update/UpdateBereich";
import { UpdateKnopf } from "../update/UpdateHinweis";
import { useVault } from "../vault";
import { Zeile } from "./Zeile";
import { autoSyncAn, autoSyncSetzen, backupJetzt, backupStatus, syncJetzt, syncStatus, } from "./befehle";
import { backupMeldungen, backupNeuText, fehlerText, syncErgebnisText, syncMeldung, } from "./meldungen";
export function useLaden(lies) {
    const [stand, setStand] = useState({ art: "laedt" });
    const [runde, setRunde] = useState(0);
    useEffect(() => {
        let aktiv = true;
        lies().then((wert) => aktiv && setStand({ art: "da", wert }), (e) => aktiv && setStand({ art: "fehler", text: fehlerText(e) }));
        return () => {
            aktiv = false;
        };
    }, [lies, runde]);
    return [stand, useCallback(() => setRunde((n) => n + 1), [])];
}
function Meldungen({ zeilen }) {
    return (_jsx("ul", { className: "meldungen", children: zeilen.map((m) => (_jsx("li", { className: m.warnung ? "status status-hilfe" : undefined, children: m.text }, m.text))) }));
}
/** Backup state from data; also used by the tests. */
export function BackupAnzeige({ s, jetzt }) {
    return (_jsxs(_Fragment, { children: [_jsx(Meldungen, { zeilen: backupMeldungen(s, jetzt) }), _jsxs("p", { className: "klein gedaempft", children: ["Ordner: ", _jsx("span", { className: "mono", children: s.ordner })] })] }));
}
/** Sync state from data; also used by the tests. */
export function SyncAnzeige({ s }) {
    const m = syncMeldung(s);
    return _jsx(Meldungen, { zeilen: [m] });
}
/** A button that runs one command and shows its result below; the state is read again afterwards. */
function Aktion({ titel, laeuftTitel, disabled, aus, danach, }) {
    const [laeuft, setLaeuft] = useState(false);
    const [ergebnis, setErgebnis] = useState(null);
    async function los() {
        setLaeuft(true);
        setErgebnis(null);
        try {
            const m = await aus();
            setErgebnis({ text: m.text, fehler: m.warnung });
        }
        catch (e) {
            setErgebnis({ text: fehlerText(e), fehler: true });
        }
        finally {
            setLaeuft(false);
            danach();
        }
    }
    return (_jsxs("div", { className: "aktion", children: [_jsx("button", { type: "button", disabled: disabled || laeuft, onClick: () => void los(), children: laeuft ? laeuftTitel : titel }), _jsx("p", { className: ergebnis?.fehler ? "klein fehler" : "klein erfolg", "aria-live": "polite", children: ergebnis?.text ?? "" })] }));
}
export function Zustand({ stand, kind }) {
    if (stand.art === "laedt")
        return _jsx("p", { className: "gedaempft", children: "Wird gelesen \u2026" });
    if (stand.art === "fehler")
        return _jsx("p", { className: "fehler", children: stand.text });
    return _jsx(_Fragment, { children: kind(stand.wert) });
}
export function BackupAbschnitt() {
    const [stand, neu] = useLaden(backupStatus);
    return (_jsxs("section", { "aria-labelledby": "h-backup", children: [_jsx("h2", { id: "h-backup", children: _jsx(Hilfe, { name: "Backup", text: "Beim \u00D6ffnen sichert die App den Vault einmal am Tag als Git-Bundle au\u00DFerhalb des Vaults. \u00C4ltere Backups r\u00E4umt sie selbst auf.", children: "Backup" }) }), _jsx(Zustand, { stand: stand, kind: (s) => _jsx(BackupAnzeige, { s: s, jetzt: new Date() }) }), _jsx(Aktion, { titel: "Jetzt sichern", laeuftTitel: "Sichert \u2026", aus: async () => {
                    const res = await backupJetzt();
                    window.dispatchEvent(new Event("lern-backup"));
                    return { text: backupNeuText(res), warnung: false };
                }, danach: neu })] }));
}
export function SyncAbschnitt() {
    const [stand, neu] = useLaden(syncStatus);
    const kann = stand.art === "da" && syncMeldung(stand.wert).kannSyncen;
    return (_jsxs("section", { "aria-labelledby": "h-sync", children: [_jsx("h2", { id: "h-sync", children: _jsx(Hilfe, { name: "Sync", text: "Abgleichen committet deine \u00C4nderungen, holt die vom anderen Ger\u00E4t und l\u00E4dt hoch. Bei einem Konflikt l\u00E4dt sie nichts hoch.", children: "Sync" }) }), _jsx(Zustand, { stand: stand, kind: (s) => _jsx(SyncAnzeige, { s: s }) }), stand.art === "da" && stand.wert.git && stand.wert.remote && _jsx(AutoSyncSchalter, {}), _jsx(Aktion, { titel: "Jetzt abgleichen", laeuftTitel: "Gleicht ab \u2026", disabled: !kann, aus: async () => syncErgebnisText(await syncJetzt()), danach: neu })] }));
}
/**
 * The switch of the automatic sync, for this device only (`.lern/sync.json`). Test instances and
 * the copy of the live mode stay off whatever it says; the sign in the sidebar tells why.
 */
function AutoSyncSchalter() {
    const [an, neu] = useLaden(autoSyncAn);
    const [laeuft, setLaeuft] = useState(false);
    const [fehler, setFehler] = useState(null);
    if (an.art === "laedt")
        return null;
    if (an.art === "fehler")
        return _jsx("p", { className: "klein fehler", children: an.text });
    async function wechsel(wert) {
        setLaeuft(true);
        setFehler(null);
        try {
            await autoSyncSetzen(wert);
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
        finally {
            setLaeuft(false);
            neu();
        }
    }
    return (_jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx(Hilfe, { name: "Automatisch synchronisieren", text: "Gleicht von selbst ab: beim \u00D6ffnen des Vaults, eine Minute nach einer \u00C4nderung, alle f\u00FCnf Minuten und beim Schlie\u00DFen. Bei einem Konflikt h\u00E4lt er an, bis du ihn gel\u00F6st und von Hand abgeglichen hast. Gilt nur f\u00FCr dieses Ger\u00E4t.", children: _jsx("span", { className: "einstellung-name", children: "Automatisch synchronisieren" }) }), fehler && _jsx("p", { className: "klein fehler", children: fehler })] }), _jsx("div", { className: "einstellung-wert", children: _jsx(Schalter, { an: an.wert, disabled: laeuft, onWechsel: (w) => void wechsel(w), children: "Automatisch" }) })] }));
}
export function UpdateAbschnitt() {
    return (_jsxs("section", { id: "e-update", tabIndex: -1, "aria-labelledby": "h-update", children: [_jsx("h2", { id: "h-update", children: _jsx(Hilfe, { name: "Update", text: "Nach Updates suchen und installieren, vorige Version der App oder einen fr\u00FCheren Stand des Vaults wiederherstellen.", children: "Update" }) }), _jsx(UpdateKnopf, {}), _jsx(UpdateBereich, {})] }));
}
export function SeiteDaten() {
    const { vault, wechsle, fehler } = useVault();
    return (_jsxs(_Fragment, { children: [_jsxs("section", { id: "e-vault", "aria-labelledby": "h-vault", children: [_jsx("h2", { id: "h-vault", children: "Lern-Vault (alt)" }), _jsx("p", { className: "klein gedaempft", children: "Lektionen, Karten und Fortschritt. Mit 0.6 ziehen diese Inhalte in die Cortex-Ordner deiner Vaults (Einstellungen \u203A Dateien)." }), _jsx(Zeile, { name: "Vault-Ordner", hilfe: "Alles, was du lernst, liegt in diesem Ordner.", children: _jsx("button", { onClick: wechsle, children: "Anderen Vault \u00F6ffnen" }) }), _jsx("p", { className: "mono pfad", children: vault.root }), fehler && _jsx("p", { className: "fehler klein", children: fehler })] }), _jsx(BackupAbschnitt, {}), _jsx(SyncAbschnitt, {}), _jsx(UpdateAbschnitt, {})] }));
}
