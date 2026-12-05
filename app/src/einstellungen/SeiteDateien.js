import { jsx as _jsx, Fragment as _Fragment, jsxs as _jsxs } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { open } from "@tauri-apps/plugin-dialog";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { DATEIEN_GEAENDERT } from "../explorer/api";
import { ARTEN } from "../explorer/abgleich";
import { textAbgleich } from "../pdfquellen/abgleich";
import { PdfOrdner } from "../pdfquellen/PdfOrdner";
import { einstellungenDateienApi, SCHALTER, } from "./dateien";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
import { fehlerText } from "./meldungen";
import { Zeile } from "./Zeile";
const geaendert = () => window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
/**
 * Settings › Dateien: the Datei-Vaults, the four switches of each folder and "Ordner einordnen
 * lassen". The PDF folders went into the vaults; their text reading is shown below.
 */
export function SeiteDateien({ api = einstellungenDateienApi }) {
    const [vaults, setVaults] = useState(null);
    const [fehler, setFehler] = useState(null);
    // Removing goes from the shared log, so on every device: that takes a second click, as in the first start.
    const [frage, setFrage] = useState(null);
    const laden = useCallback(() => api.vaults().then(setVaults, (e) => setFehler(fehlerText(e))), [api]);
    useEffect(() => void laden(), [laden]);
    async function machen(f) {
        setFehler(null);
        try {
            await f();
            geaendert();
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
        finally {
            await laden();
        }
    }
    async function hinzufuegen() {
        const pfad = await open({ directory: true, title: "Ordner als Vault wählen" });
        if (typeof pfad === "string")
            await machen(async () => {
                const e = await api.einrichten(pfad);
                await api.einlesen(e.id);
                void textAbgleich.starte();
            });
    }
    return (_jsxs(_Fragment, { children: [_jsxs("section", { id: "e-vaults", "aria-labelledby": "h-vaults", children: [_jsx("h2", { id: "h-vaults", children: _jsx(Hilfe, { name: "Vaults", text: "Ordner, in denen die App arbeitet, z. B. dein Uni-Ordner in Google Drive. Die Dateien bleiben, wo sie sind. Entfernen l\u00F6scht nichts, weder Dateien noch was die App \u00FCber sie wei\u00DF.", children: "Vaults" }) }), _jsx(Zeile, { name: "Ordner", hilfe: "Jeder gew\u00E4hlte Ordner mit allen Unterordnern.", children: _jsx("button", { onClick: () => void hinzufuegen(), children: "Ordner hinzuf\u00FCgen" }) }), vaults?.length === 0 && _jsx("p", { className: "gedaempft klein", children: "Noch kein Vault gew\u00E4hlt." }), vaults && vaults.length > 0 && (_jsx("ul", { className: "pdf-ordner-liste", children: vaults.map((v) => (_jsxs("li", { children: [_jsx("b", { children: v.name }), " ", _jsx("span", { className: "mono pfad", children: v.pfad ?? "auf diesem Gerät nicht eingerichtet" }), " ", frage === v.id ? (_jsxs(_Fragment, { children: [_jsx("span", { className: "klein", children: "Es wird nichts gel\u00F6scht, weder Dateien noch was die App \u00FCber sie wei\u00DF." }), " ", _jsx("button", { onClick: () => {
                                                setFrage(null);
                                                void machen(() => api.entfernen(v.id));
                                            }, children: "Auf allen Ger\u00E4ten entfernen" }), " ", _jsx("button", { onClick: () => setFrage(null), children: "Behalten" })] })) : (_jsx("button", { "aria-label": `${v.name} entfernen`, onClick: () => setFrage(v.id), children: "Entfernen" }))] }, v.id))) })), fehler && _jsx("p", { className: "fehler klein", children: fehler }), _jsx(DriveBefehl, { api: api })] }), vaults
                ?.filter((v) => v.pfad)
                .map((v) => (_jsx(VaultOrdner, { vault: v, api: api }, v.id))), _jsx(PdfOrdner, {})] }));
}
/** The command that syncs Google Drive before the memory; stored when the field is left. */
function DriveBefehl({ api }) {
    const [text, setText] = useState(null);
    const [fehler, setFehler] = useState(null);
    const { melde } = useGespeichert();
    useEffect(() => {
        api.driveBefehl().then((b) => setText(b.join(" ")), (e) => setFehler(fehlerText(e)));
    }, [api]);
    async function speichere() {
        if (text === null)
            return;
        setFehler(null);
        try {
            // shortcut: split at spaces, so an argument cannot contain one; upgrade if a real command needs it.
            await api.driveBefehlSetzen(text.split(/\s+/).filter(Boolean));
            melde("drive-befehl");
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
    }
    return (_jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: _jsx(Hilfe, { name: "Abgleich mit Google Drive", text: "Ein Klick auf das Abgleich-Symbol startet zuerst diesen Befehl, damit z. B. Google Drive neue Dateien auf den Rechner holt, z. B. systemctl --user start rclone-gdrive-bisync.service. Danach liest die App deine Vaults neu ein; ist das Feld leer, liest sie nur ein.", children: _jsx("label", { htmlFor: "drive-befehl", children: "Abgleich mit Google Drive" }) }) }), _jsx("span", { className: "einstellung-beschreibung", children: "Der Befehl, den das Abgleich-Symbol zuerst startet: Programm und Argumente, ohne Shell. Leer: kein Drive-Schritt." }), fehler && _jsx("span", { className: "fehler klein", children: fehler })] }), _jsxs("div", { className: "einstellung-wert drive-befehl-wert", children: [_jsx("input", { id: "drive-befehl", className: "mono", autoComplete: "off", spellCheck: false, value: text ?? "", disabled: text === null, onChange: (e) => setText(e.target.value), onBlur: () => void speichere() }), _jsx(GespeichertMarke, { zeile: "drive-befehl" })] })] }));
}
/** The folders of one vault on the left, what holds for the chosen one on the right. */
function VaultOrdner({ vault, api }) {
    const [baum, setBaum] = useState(null);
    const [gewaehlt, setGewaehlt] = useState(null);
    const [fehler, setFehler] = useState(null);
    const laden = useCallback(() => api.baum(vault.id).then(setBaum, (e) => setFehler(fehlerText(e))), [api, vault.id]);
    useEffect(() => void laden(), [laden]);
    const h = `h-ordner-${vault.id}`;
    // Without a chosen folder the page showed bare names, and the switches seemed gone (Befund 3/17).
    const wahl = gewaehlt ?? baum?.ordner[0] ?? null;
    return (_jsxs("section", { "aria-labelledby": h, children: [_jsxs("h2", { id: h, children: ["Ordner in ", vault.name] }), baum && baum.ordner.length > 0 && _jsx("p", { className: "klein gedaempft", children: "Klick auf einen Ordner: rechts steht, was dort gilt." }), fehler && _jsx("p", { className: "fehler klein", children: fehler }), baum && (_jsxs("div", { className: "dateien-ordner", children: [_jsx("ul", { className: "dateien-ordner-liste", "aria-label": `Ordner in ${vault.name}`, children: baum.ordner.map((o) => (_jsxs("li", { style: { paddingLeft: `${o.split("/").length - 1}em` }, children: [_jsx("button", { type: "button", className: o === wahl ? "verweis gewaehlt" : "verweis", "aria-current": o === wahl, onClick: () => setGewaehlt(o), children: o.split("/").pop() }), baum.cortex.includes(o) && _jsx("span", { className: "gedaempft klein", children: " Cortex" })] }, o))) }), wahl !== null && _jsx(OrdnerFeld, { vault: vault.id, ordner: wahl, api: api, danach: () => void laden() }, wahl)] }))] }));
}
function OrdnerFeld({ vault, ordner, api, danach, }) {
    const [s, setS] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    const laden = useCallback(() => api.schalter(vault, ordner).then(setS, (e) => setFehler(fehlerText(e))), [api, vault, ordner]);
    useEffect(() => void laden(), [laden]);
    const oben = !ordner.includes("/");
    async function wechsel(schalter, an) {
        setLaeuft(true);
        setFehler(null);
        try {
            await api.schalterSetzen(vault, ordner, schalter, an);
            geaendert();
            danach();
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
        finally {
            setLaeuft(false);
            await laden();
        }
    }
    return (_jsxs("div", { className: "dateien-ordner-feld", children: [_jsx("h3", { children: ordner }), _jsx("p", { className: "klein gedaempft", children: "Was hier gilt. Alles l\u00E4sst sich jederzeit zur\u00FCckstellen, es geht nichts verloren." }), s &&
                SCHALTER.filter((x) => oben || x.schalter !== "cortex").map((x) => (_jsxs("div", { className: "einstellung", children: [_jsxs("div", { className: "einstellung-text", children: [_jsx("span", { className: "einstellung-name", children: x.titel }), _jsx("span", { className: "einstellung-beschreibung", children: x.text })] }), _jsx("div", { className: "einstellung-wert", children: _jsx(Schalter, { an: s[x.schalter], disabled: laeuft, onWechsel: (an) => void wechsel(x.schalter, an), children: _jsx("span", { className: "visuell-verborgen", children: x.titel }) }) })] }, x.schalter))), fehler && _jsx("p", { className: "fehler klein", children: fehler }), _jsx(Einordnen, { vault: vault, ordner: ordner, api: api })] }));
}
/** "Ordner einordnen lassen": Claude proposes, nothing is filed before the user's yes per file. */
export function Einordnen({ vault, ordner, api }) {
    const [zeilen, setZeilen] = useState(null);
    const [mehr, setMehr] = useState(0);
    const [laeuft, setLaeuft] = useState(false);
    const [fehler, setFehler] = useState(null);
    const [erledigt, setErledigt] = useState(0);
    async function vorschlagen() {
        setLaeuft(true);
        setFehler(null);
        try {
            const e = await api.einordnenVorschlagen(vault, ordner);
            setZeilen(e.vorschlaege.map((v) => ({ ...v, vorher: { art: v.art, herkunft: v.herkunft ?? "" } })));
            setMehr(e.mehr);
            setErledigt(0);
        }
        catch (e) {
            setFehler(fehlerText(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    function aendere(kennung, teil) {
        setZeilen((z) => z?.map((x) => (x.kennung === kennung ? { ...x, ...teil } : x)) ?? null);
    }
    async function ja(liste) {
        setFehler(null);
        for (const z of liste) {
            const herkunft = (z.herkunft ?? "").trim();
            try {
                await api.einordnenBestaetigen(vault, z.kennung, z.art, herkunft || null, z.art !== z.vorher.art || herkunft !== z.vorher.herkunft);
                setZeilen((alt) => alt?.filter((x) => x.kennung !== z.kennung) ?? null);
                setErledigt((n) => n + 1);
            }
            catch (e) {
                setFehler(`${z.pfad}: ${fehlerText(e)}`);
                break;
            }
        }
        geaendert();
    }
    return (_jsxs("div", { className: "einordnen", children: [_jsx(Zeile, { name: "Ordner einordnen lassen", hilfe: "Claude sieht nur die Namen der Dateien dieses Ordners und schl\u00E4gt vor, was jede ist und von wem. Eingetragen wird erst, was du best\u00E4tigst.", children: _jsx("button", { type: "button", disabled: laeuft, onClick: () => void vorschlagen(), children: laeuft ? "Claude ordnet ein …" : "Ordner einordnen lassen" }) }), fehler && _jsx("p", { className: "fehler klein", children: fehler }), erledigt > 0 && _jsxs("p", { className: "klein erfolg", children: [erledigt, " eingetragen."] }), zeilen && zeilen.length > 0 && (_jsxs(_Fragment, { children: [_jsxs("table", { className: "einordnen-liste", children: [_jsx("thead", { children: _jsxs("tr", { children: [_jsx("th", { children: "Datei" }), _jsx("th", { children: "Art" }), _jsx("th", { children: "Herkunft" }), _jsx("th", {})] }) }), _jsx("tbody", { children: zeilen.map((z) => (_jsxs("tr", { children: [_jsx("td", { className: "mono", children: z.pfad.slice(ordner.length + 1) }), _jsx("td", { children: _jsx("select", { "aria-label": `Art von ${z.pfad}`, value: z.art, onChange: (e) => aendere(z.kennung, { art: e.target.value }), children: Object.entries(ARTEN).map(([id, name]) => (_jsx("option", { value: id, children: name }, id))) }) }), _jsx("td", { children: _jsx("input", { "aria-label": `Herkunft von ${z.pfad}`, value: z.herkunft ?? "", maxLength: 120, onChange: (e) => aendere(z.kennung, { herkunft: e.target.value }) }) }), _jsx("td", { children: _jsx("button", { type: "button", "aria-label": `${z.pfad} bestätigen`, onClick: () => void ja([z]), children: "Ja" }) })] }, z.kennung))) })] }), _jsx("button", { type: "button", onClick: () => void ja(zeilen), children: "Alle best\u00E4tigen" })] })), zeilen?.length === 0 && erledigt === 0 && _jsx("p", { className: "klein gedaempft", children: "Keine Vorschl\u00E4ge." }), mehr > 0 && _jsxs("p", { className: "klein gedaempft", children: [mehr, " weitere Dateien kommen beim n\u00E4chsten Mal dran."] })] }));
}
