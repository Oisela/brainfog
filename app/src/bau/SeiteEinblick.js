import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { leseFehler } from "../feedback/konsole";
import { useAppVersion, versionText } from "../update/appVersion";
import { backupStatus, einblickStand, syncStatus } from "../einstellungen/befehle";
import { aktionText } from "../einstellungen/mcp";
import { zeitpunktText } from "../einstellungen/meldungen";
import { BackupAnzeige, SyncAnzeige, useLaden, Zustand } from "../einstellungen/SeiteDaten";
// "Einblick": what ran and what stands, nothing to press. Everything comes from what the vault
// and the app hold anyway; keys and addresses are not part of it.
const OBJEKTE = {
    fach: "Fächer",
    thema: "Themen",
    pruefung: "Prüfungen",
    knoten: "Knoten",
    notiz: "Notizen",
    quelle: "Quellen",
    lektion: "Lektionen",
    karte: "Karten",
};
const LOGS = {
    sitzungen: "Sitzungen",
    reviews: "Wiederholungen",
    fortschritt: "Fortschritt",
    journal: "Journal",
    bruecke: "Brücke",
    ausgaben: "KI-Aufrufe",
};
const ZWECK = {
    tutor: "Tutor",
    gefuehrt: "Geführter Tutor",
    probe: "Probeprüfung",
};
export function usdText(usd) {
    return `${usd.toFixed(2).replace(".", ",")} $`;
}
/**
 * An error can quote what it failed on. Addresses and keys stay off this page, whatever a message
 * brings along: a calendar address, say, can hold a token.
 */
export function bereinige(text) {
    return text
        .replace(/\b[a-z][a-z0-9+.-]*:\/\/\S+/gi, "[Adresse]")
        .replace(/\bsk-[A-Za-z0-9_-]{8,}/g, "[Schlüssel]");
}
function Zahl({ name, wert }) {
    return (_jsxs(_Fragment, { children: [_jsx("dt", { children: name }), _jsx("dd", { children: wert })] }));
}
/** The page from data; also used by the tests. */
export function EinblickAnzeige({ e, version, konsole, jetzt, }) {
    const ki = e.ki;
    const fehler = [...e.fehler.map((f) => `${f.ort}: ${f.text}`), ...konsole].map(bereinige);
    return (_jsxs(_Fragment, { children: [_jsxs("section", { id: "e-einblick-programm", "aria-labelledby": "h-einblick-programm", children: [_jsx("h2", { id: "h-einblick-programm", children: "Programm" }), _jsxs("dl", { className: "einblick-zahlen", children: [_jsx(Zahl, { name: "Version", wert: version ? versionText(version) : "unbekannt" }), _jsx(Zahl, { name: "Ger\u00E4t", wert: e.geraet ?? "nicht gesetzt" })] }), _jsx("p", { className: "mono pfad", "data-testid": "einblick-vault", children: e.vault })] }), _jsxs("section", { id: "e-einblick-objekte", "aria-labelledby": "h-einblick-objekte", children: [_jsx("h2", { id: "h-einblick-objekte", children: "Im Vault" }), _jsx("dl", { className: "einblick-zahlen", "data-testid": "einblick-objekte", children: e.objekte.map((o) => (_jsx(Zahl, { name: OBJEKTE[o.typ] ?? o.typ, wert: o.anzahl }, o.typ))) }), _jsx("h3", { children: "Logs" }), _jsx("ul", { className: "einblick-liste", "aria-label": "Logs", children: e.logs.map((l) => (_jsxs("li", { children: [_jsx("span", { children: LOGS[l.ordner] ?? l.ordner }), _jsx("span", { className: "klein gedaempft", children: l.ereignisse === 0 ? "noch nichts" : `${l.ereignisse} Einträge, zuletzt ${zeitpunktText(l.zuletzt ?? "", jetzt)}` })] }, l.ordner))) })] }), _jsxs("section", { id: "e-einblick-bruecke", "aria-labelledby": "h-einblick-bruecke", children: [_jsx("h2", { id: "h-einblick-bruecke", children: "Br\u00FCcke" }), _jsxs("p", { "data-testid": "einblick-bruecke", children: [e.bruecke.schreiben ? "KIs dürfen schreiben." : "KIs dürfen nur lesen.", " ", e.bruecke.aktionen === 0 ? "Bisher hat keine etwas geschrieben." : `${e.bruecke.aktionen} Schreibaktionen bisher.`] }), e.bruecke.letzte.length > 0 && (_jsx("ul", { className: "einblick-liste", "aria-label": "Letzte Schreibaktionen", children: e.bruecke.letzte.map((s, i) => (_jsxs("li", { children: [_jsx("span", { className: "mono", children: s.pfad }), _jsx("span", { className: "klein gedaempft", children: `${aktionText(s.aktion)}, ${zeitpunktText(s.t, jetzt)}${s.client ? `, ${s.client}` : ""}` })] }, `${s.t}-${i}`))) }))] }), _jsxs("section", { id: "e-einblick-ki", "aria-labelledby": "h-einblick-ki", children: [_jsx("h2", { id: "h-einblick-ki", children: "KI-Aufrufe" }), ki.aufrufe === 0 ? (_jsx("p", { className: "gedaempft", children: "Noch keine." })) : (_jsxs(_Fragment, { children: [_jsxs("p", { "data-testid": "einblick-ki", children: [`${ki.aufrufe} Aufrufe, zusammen ${usdText(ki.ausgegeben_usd)}`, ki.budget_usd === null
                                        ? "."
                                        : ki.zeitraum
                                            ? ` · Budget ${usdText(ki.budget_usd)} pro ${ki.zeitraum === "woche" ? "Woche" : "Monat"}.`
                                            : ` von ${usdText(ki.budget_usd)} Budget.`] }), _jsx("ul", { className: "einblick-liste", "aria-label": "Kosten nach Zweck", children: ki.posten.map((p) => (_jsxs("li", { children: [_jsx("span", { children: ZWECK[p.zweck] ?? p.zweck }), _jsx("span", { className: "klein gedaempft", children: `${p.aufrufe}-mal, ${usdText(p.kosten_usd)}, ${p.modell}` })] }, `${p.zweck}-${p.modell}`))) }), _jsx("h3", { children: "Zuletzt" }), _jsx("ul", { className: "einblick-liste", "aria-label": "Letzte KI-Aufrufe", children: ki.letzte.map((a, i) => (_jsxs("li", { children: [_jsx("span", { children: ZWECK[a.zweck] ?? a.zweck }), _jsx("span", { className: "klein gedaempft", children: `${zeitpunktText(a.t, jetzt)}, ${usdText(a.kosten_usd)}${a.offen ? ", ohne Abschluss" : ""}` })] }, `${a.t}-${i}`))) })] }))] }), _jsxs("section", { id: "e-einblick-fehler", "aria-labelledby": "h-einblick-fehler", children: [_jsx("h2", { id: "h-einblick-fehler", children: "Fehler" }), fehler.length === 0 ? (_jsx("p", { className: "gedaempft", children: "Nichts aufgefallen." })) : (_jsx("ul", { className: "einblick-liste", "aria-label": "Fehler", "data-testid": "einblick-fehler", children: fehler.map((f) => (_jsx("li", { className: "mono klein", children: f }, f))) })), e.fehler_weitere > 0 && _jsx("p", { className: "klein gedaempft", children: `Und ${e.fehler_weitere} weitere.` })] })] }));
}
export function SeiteEinblick() {
    const [stand] = useLaden(einblickStand);
    const [sync] = useLaden(syncStatus);
    const [backup] = useLaden(backupStatus);
    const version = useAppVersion();
    const jetzt = new Date();
    return (_jsxs(_Fragment, { children: [_jsxs("section", { id: "e-einblick-sync", "aria-labelledby": "h-einblick-sync", children: [_jsx("h2", { id: "h-einblick-sync", children: "Sync" }), _jsx(Zustand, { stand: sync, kind: (s) => _jsx(SyncAnzeige, { s: s }) }), stand.art === "da" && (_jsx("p", { className: "klein gedaempft", "data-testid": "einblick-sync-zuletzt", children: stand.wert.sync_zuletzt
                            ? `Zuletzt mit dem Server gesprochen: ${zeitpunktText(stand.wert.sync_zuletzt, jetzt)}.`
                            : "Dieses Gerät hat noch nicht abgeglichen." }))] }), _jsxs("section", { id: "e-einblick-backup", "aria-labelledby": "h-einblick-backup", children: [_jsx("h2", { id: "h-einblick-backup", children: "Backups" }), _jsx(Zustand, { stand: backup, kind: (s) => _jsx(BackupAnzeige, { s: s, jetzt: jetzt }) })] }), _jsx(Zustand, { stand: stand, kind: (e) => _jsx(EinblickAnzeige, { e: e, version: version, konsole: leseFehler(), jetzt: jetzt }) })] }));
}
