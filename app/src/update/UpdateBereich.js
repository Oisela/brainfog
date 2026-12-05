import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { linkOeffnen } from "../link/oeffnen";
import { detectPlatform } from "./release";
import { backupWiederherstellen, backupsListe, istAelter, useStartBericht, vorigeUrl, } from "./sicherheit";
import { updateSichern } from "./sicherung";
import { useReleases } from "./useUpdateCheck";
import "./UpdateBereich.css";
/**
 * The way back after an update (S2): reinstall the previous version, or put an earlier state
 * of the vault back. Standalone, so it can sit on the settings page "Über" and inside the hint
 * after a failed start check. Nothing happens without a second, explicit click.
 */
export default function UpdateBereich({ mitStaenden = true, onSeiteDaten, } = {}) {
    const bericht = useStartBericht();
    return (_jsxs("div", { className: "update-bereich", "data-testid": "update-bereich", children: [_jsx(VorigeVersion, { bericht: bericht }), mitStaenden ? (_jsx(VaultStaende, {})) : onSeiteDaten ? (_jsxs("div", { className: "ub-teil", children: [_jsx("h3", { children: "Vault-Stand wiederherstellen" }), _jsx("p", { className: "ub-leise", children: "Fr\u00FChere St\u00E4nde und Backups deines Vaults kannst du unter Daten wiederherstellen." }), _jsx("button", { type: "button", onClick: onSeiteDaten, children: "Zu den Vault-St\u00E4nden unter Daten \u2026" })] })) : null] }));
}
function VorigeVersion({ bericht }) {
    const releases = useReleases();
    const [frage, setFrage] = useState(false);
    const [laeuft, setLaeuft] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [fertig, setFertig] = useState(null);
    const vorige = bericht?.vorige;
    if (!bericht || !vorige || !istAelter(vorige.version, bericht.version)) {
        return (_jsxs("div", { className: "ub-teil", children: [_jsx("h3", { children: "Vorige Version" }), _jsx("p", { className: "ub-leise", children: "Noch keine bekannt. Die App merkt sich ab dem ersten Start nach einem Update, welche Version davor lief." })] }));
    }
    const url = vorigeUrl(vorige.version, releases, detectPlatform(navigator.userAgent));
    const los = async () => {
        // Second click after a failed snapshot goes on without it: installing does not touch the vault.
        if (fehler === null) {
            setLaeuft("Sichere den Vault …");
            try {
                await updateSichern(vorige.version);
            }
            catch (e) {
                setFehler(String(e));
                setLaeuft(null);
                return;
            }
        }
        setLaeuft(`Installiere v${vorige.version} …`);
        try {
            // Signed like a normal update; on success the app restarts and this never returns.
            await invoke("zurueck_zu", { version: vorige.version });
        }
        catch (e) {
            setFertig(String(e));
            if (url)
                linkOeffnen(url).catch((l) => setFertig(`${String(e)} ${l.message}`));
            setFrage(false);
        }
        finally {
            setLaeuft(null);
        }
    };
    return (_jsxs("div", { className: "ub-teil", children: [_jsx("h3", { children: "Vorige Version" }), _jsxs("p", { children: ["Vor ", _jsxs("span", { className: "mono", children: ["v", bericht.version] }), " lief ", _jsxs("span", { className: "mono", children: ["v", vorige.version] }), _jsxs("span", { className: "ub-leise", children: [" (bis ", datum(vorige.bis), ")"] }), "."] }), bericht.schema_sprung && (_jsx("p", { className: "ub-leise", children: "Das Datenformat hat sich ge\u00E4ndert: Unten den Stand \u201Evor Update\u201C einspielen, statt einfach zu installieren." })), !frage && (_jsx("button", { type: "button", onClick: () => {
                    setFehler(null);
                    setFrage(true);
                }, disabled: !url, children: "Vorige Version wiederherstellen \u2026" })), !url && _jsx("p", { className: "ub-leise", children: "F\u00FCr diese Version gibt es keinen Download-Link." }), frage && (_jsxs("div", { className: "ub-frage", role: "group", "aria-label": "Vorige Version wiederherstellen", children: [_jsx("p", { children: "Das passiert:" }), _jsxs("ol", { children: [_jsx("li", { children: "Dein Vault wird zuerst gesichert (Stand \u201Evor Update\u201C, mit Tag)." }), _jsxs("li", { children: ["Die App l\u00E4dt ", _jsxs("span", { className: "mono", children: ["v", vorige.version] }), ", pr\u00FCft die Signatur, installiert sie anstelle von ", _jsxs("span", { className: "mono", children: ["v", bericht.version] }), " und startet neu. Dein Vault und deine Einstellungen bleiben."] }), _jsx("li", { children: "Klappt das nicht, \u00F6ffnet sich der Download im Browser." })] }), bericht.schema_sprung ? (_jsxs("p", { className: "ub-leise", children: ["Mit ", _jsxs("span", { className: "mono", children: ["v", bericht.version] }), " hat sich das Datenformat ge\u00E4ndert. Spiel vor dem Zur\u00FCckgehen unten den Stand \u201Evor Update\u201C ein, statt einfach zu installieren: Die \u00E4ltere Version kann neuere Daten sonst nicht lesen."] })) : (_jsxs("p", { className: "ub-leise", children: ["Hat ", _jsxs("span", { className: "mono", children: ["v", bericht.version] }), " deinen Vault ver\u00E4ndert, spiel vorher unten den Stand \u201Evor Update\u201C zur\u00FCck: Die \u00E4ltere Version kennt diese Funktion vielleicht noch nicht."] })), fehler && _jsxs("p", { className: "fehler", children: ["Sicherung unvollst\u00E4ndig: ", fehler] }), _jsxs("div", { className: "ub-knoepfe", children: [_jsx("button", { type: "button", className: "primaer", disabled: laeuft !== null, onClick: () => void los(), children: laeuft ??
                                    (fehler === null ? `Ja, zurück zu v${vorige.version}` : `Trotzdem zurück zu v${vorige.version}`) }), _jsx("button", { type: "button", disabled: laeuft !== null, onClick: () => setFrage(false), children: "Abbrechen" })] })] })), fertig && (_jsxs("p", { className: "ub-leise", role: "status", children: ["Installieren ging nicht (", fertig, "). Der Download ist im Browser ge\u00F6ffnet; nach der Installation die App neu starten."] }))] }));
}
const ART = {
    taeglich: "Tägliches Backup",
    vor_update: "Vor dem Update",
    vor_wiederherstellen: "Vor einer Wiederherstellung",
};
function artText(w) {
    return w.art === "vor_update" && w.version ? `Vor dem Update auf v${w.version}` : ART[w.art];
}
const SICHTBAR = 3;
function VaultStaende() {
    const [liste, setListe] = useState(null);
    const [ladeFehler, setLadeFehler] = useState(null);
    const [alle, setAlle] = useState(false);
    const [gewaehlt, setGewaehlt] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    const [fehler, setFehler] = useState(null);
    const [erfolg, setErfolg] = useState(null);
    const laden = useCallback(() => {
        backupsListe()
            .then((l) => {
            setListe(l);
            setLadeFehler(null);
        })
            .catch((e) => setLadeFehler(String(e)));
    }, []);
    useEffect(laden, [laden]);
    useEffect(() => {
        window.addEventListener("lern-backup", laden);
        return () => window.removeEventListener("lern-backup", laden);
    }, [laden]);
    const wiederherstellen = async (w) => {
        setLaeuft(true);
        setFehler(null);
        try {
            const r = await backupWiederherstellen(w.pfad);
            const text = r.commit === null
                ? "Wiederhergestellt: Es wurden nur noch nicht gesicherte Änderungen verworfen (sie liegen im neuen Backup „Vor einer Wiederherstellung“)."
                : "Wiederhergestellt. Der Stand davor liegt als Backup „Vor einer Wiederherstellung“ in der Liste.";
            setErfolg(r.hinweis ? `${text} ${r.hinweis}` : text);
            setGewaehlt(null);
            laden();
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setLaeuft(false);
        }
    };
    const sichtbar = liste && !alle ? liste.slice(0, SICHTBAR) : liste;
    return (_jsxs("div", { className: "ub-teil", children: [_jsx("h3", { children: "Vault-Stand wiederherstellen" }), _jsx("p", { className: "ub-leise", children: "Backups vor jedem Update und einmal am Tag. Wiederherstellen macht einen neuen Commit, die Geschichte bleibt." }), ladeFehler && _jsxs("p", { className: "fehler", children: ["Backups nicht lesbar: ", ladeFehler] }), liste && liste.length === 0 && _jsx("p", { className: "ub-leise", children: "Noch keine Backups." }), erfolg && (_jsxs("div", { className: "ub-erfolg", role: "status", children: [_jsx("p", { children: erfolg }), _jsx("button", { type: "button", onClick: () => location.reload(), children: "Ansicht neu laden" })] })), sichtbar && sichtbar.length > 0 && (_jsx("ul", { className: "ub-liste", children: sichtbar.map((w) => (_jsxs("li", { children: [_jsxs("div", { className: "ub-zeile", children: [_jsxs("div", { className: "ub-zeile-info", children: [_jsx("strong", { children: w.zeit ? zeitpunkt(w.zeit) : datum(w.datum) }), _jsxs("span", { className: "ub-leise", children: [" \u00B7 ", artText(w), " \u00B7 ", groesse(w.groesse)] })] }), gewaehlt !== w.pfad && (_jsx("button", { type: "button", disabled: laeuft, onClick: () => {
                                        setGewaehlt(w.pfad);
                                        setFehler(null);
                                        setErfolg(null);
                                    }, children: "Diesen Stand wiederherstellen \u2026" }))] }), gewaehlt === w.pfad && (_jsxs("div", { className: "ub-frage", role: "group", "aria-label": "Stand wiederherstellen", children: [_jsxs("p", { children: ["Dein Vault bekommt den Stand vom ", _jsx("strong", { children: w.zeit ? zeitpunkt(w.zeit) : datum(w.datum) }), "."] }), _jsxs("ul", { children: [_jsx("li", { children: "Vorher wird der jetzige Stand gesichert, auch was noch nicht synchronisiert ist. Du kannst also zur\u00FCck." }), _jsx("li", { children: "Deine Lernspuren (Sitzungen, Fortschritt, Reviews, Journal, Ausgaben) bleiben erhalten. Alles andere, was du seitdem ge\u00E4ndert hast, ist danach nur noch in diesem neuen Backup." }), _jsx("li", { children: "Eine laufende Lektion endet. Der n\u00E4chste Sync l\u00E4dt den wiederhergestellten Stand hoch." })] }), fehler && _jsx("p", { className: "fehler", children: fehler }), _jsxs("div", { className: "ub-knoepfe", children: [_jsx("button", { type: "button", className: "primaer", disabled: laeuft, onClick: () => void wiederherstellen(w), children: laeuft ? "Stelle wieder her …" : "Ja, diesen Stand wiederherstellen" }), _jsx("button", { type: "button", disabled: laeuft, onClick: () => setGewaehlt(null), children: "Abbrechen" })] })] }))] }, w.pfad))) })), liste && liste.length > SICHTBAR && (_jsx("button", { type: "button", className: "ub-link", onClick: () => setAlle((a) => !a), children: alle ? "Weniger zeigen" : `Alle ${liste.length} zeigen` }))] }));
}
function datum(iso) {
    const d = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
    return Number.isNaN(d.getTime())
        ? iso
        : d.toLocaleDateString("de-AT", { day: "numeric", month: "numeric", year: "numeric" });
}
function zeitpunkt(iso) {
    const d = new Date(iso);
    return Number.isNaN(d.getTime())
        ? iso
        : d.toLocaleString("de-AT", { day: "numeric", month: "numeric", year: "numeric", hour: "2-digit", minute: "2-digit" });
}
function groesse(bytes) {
    return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
