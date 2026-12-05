import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { KartenListe } from "../ansichten/KartenListe";
import { artText, faelligHeute } from "../ansichten/karten-liste";
import { useNavigation } from "../layout/navigation";
import { Markdown } from "../markdown/Markdown";
import { tauriFreiApi } from "../tutor/frei/api";
import { wiederholenFach } from "../wiederholen/api";
import { tauriKartenSeiteApi, } from "./fachApi";
// "Karten" (0.8.20, S5; docs/entwurf/v0.8.20/semesterplan/index.html, "Karten"): what is due
// today, the cards he marked to improve with the tutor's new versions, and the list behind three
// buttons. Sorting and the check of a new version are the core's (F3); the tutor only formulates.
const SORTIERT = [
    { wert: "faellig", text: "fällig zuerst" },
    { wert: "thema", text: "nach Thema" },
    { wert: "wackelig", text: "wackelig zuerst" },
    { wert: "neueste", text: "neueste zuerst" },
];
const AUF_EINMAL = [15, 30, 0];
/** Today as the list compares it, `YYYY-MM-DD` in local time. */
export function heuteIso(jetzt = new Date()) {
    const zwei = (n) => String(n).padStart(2, "0");
    return `${jetzt.getFullYear()}-${zwei(jetzt.getMonth() + 1)}-${zwei(jetzt.getDate())}`;
}
function Verbessern({ v, vorschlag, onEntscheiden, }) {
    const geaendert = vorschlag ? v.vorher.felder.filter((f) => vorschlag.felder[f.name] !== undefined && vorschlag.felder[f.name] !== f.wert) : [];
    return (_jsxs("li", { className: "verbessern", "data-testid": "zum-verbessern", children: [_jsxs("span", { className: "verbessern-kopf", children: [_jsx(Markdown, { text: v.karte.frage }), _jsxs("span", { className: "klein gedaempft", children: ["\u201E", v.grund, "\u201C"] })] }), vorschlag &&
                (geaendert.length === 0 ? (_jsx("p", { className: "klein gedaempft", children: "Der Tutor \u00E4ndert an dieser Karte nichts." })) : (geaendert.map((f) => (_jsxs("div", { className: "verbessern-feld", children: [_jsx("span", { className: "klein gedaempft", children: f.titel }), _jsx("div", { className: "verbessern-vorher", "aria-label": `${f.titel} vorher`, children: _jsx(Markdown, { text: f.wert }) }), _jsx("div", { className: "verbessern-nachher", "aria-label": `${f.titel} nachher`, children: _jsx(Markdown, { text: vorschlag.felder[f.name] }) })] }, f.name))))), vorschlag?.fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: vorschlag.fehler })), v.vorher.gesperrt && _jsx("p", { className: "klein gedaempft", children: v.vorher.gesperrt }), _jsxs("p", { className: "zeile", children: [vorschlag && !vorschlag.fehler && geaendert.length > 0 && (_jsx("button", { className: "primaer", onClick: () => onEntscheiden(v, vorschlag.felder), children: "\u00DCbernehmen" })), _jsx("button", { onClick: () => onEntscheiden(v, null), children: "Lassen" })] })] }));
}
export function FachKarten({ fachId, alle, onGeaendert, api = tauriKartenSeiteApi, frei = tauriFreiApi, }) {
    const { geheZu } = useNavigation();
    const [nach, setNach] = useState("faellig");
    const [art, setArt] = useState("");
    const [stueck, setStueck] = useState(15);
    const [zeilen, setZeilen] = useState(null);
    const [verbessern, setVerbessern] = useState(null);
    const [vorschlaege, setVorschlaege] = useState([]);
    const [denkt, setDenkt] = useState(false);
    const [fehler, setFehler] = useState(null);
    const heute = heuteIso();
    useEffect(() => {
        let lebt = true;
        api.geordnet(fachId, nach, art || null).then((z) => lebt && setZeilen(z), (e) => lebt && setFehler(String(e)));
        return () => {
            lebt = false;
        };
    }, [api, fachId, nach, art, alle]);
    useEffect(() => {
        let lebt = true;
        api.zumVerbessern(fachId).then((v) => lebt && setVerbessern(v), (e) => lebt && setFehler(String(e)));
        return () => {
            lebt = false;
        };
    }, [api, fachId, alle]);
    async function alleVerbessern() {
        if (!verbessern?.auftrag || denkt)
            return;
        setDenkt(true);
        setFehler(null);
        try {
            const r = await frei.frage(verbessern.auftrag, { ansicht: "karten", fach: fachId, blatt: null }, () => { });
            setVorschlaege(await api.vorschlaegeLesen(fachId, r.text));
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setDenkt(false);
        }
    }
    async function entscheiden(v, felder) {
        try {
            await api.entscheiden(v.karte.id, v.vorher.stand, felder);
            setVorschlaege((l) => l.filter((x) => x.karte !== v.karte.id));
            setFehler(null);
            onGeaendert();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const faellig = faelligHeute(alle, heute);
    const arten = [...new Set(alle.map((z) => z.art))].filter((a) => a !== "fallen");
    // "nur Ansatz" (Testpunkt 25): the core keeps the cards that ask for the approach, the variants.
    if (arten.includes("variante"))
        arten.push("ansatz");
    const markiert = verbessern?.karten ?? [];
    return (_jsxs("div", { role: "tabpanel", "aria-label": "Karten", className: "stapel fach-karten", children: [_jsx("p", { className: "zeile", children: faellig > 0 ? (_jsxs(_Fragment, { children: [_jsx("button", { className: "primaer", "data-testid": "karten-faellig", onClick: () => {
                                wiederholenFach.setze(fachId);
                                geheZu("wiederholen");
                            }, children: faellig === 1 ? "1 Karte fällig" : `${faellig} fällig` }), _jsx("span", { className: "klein gedaempft", children: "Nur aus diesem Cortex" })] })) : (_jsx("span", { className: "gedaempft", children: "Heute ist keine Karte f\u00E4llig." })) }), markiert.length > 0 && (_jsxs("section", { className: "vorschlag stapel", "aria-labelledby": `verbessern-${fachId}`, children: [_jsxs("h3", { id: `verbessern-${fachId}`, children: [markiert.length === 1 ? "1 Karte zum Verbessern" : `${markiert.length} Karten zum Verbessern`, " ", _jsx("span", { className: "klein gedaempft", children: "\u00B7 von dir beim Lernen markiert" })] }), _jsx("ul", { className: "liste-schlicht", children: markiert.map((v) => (_jsx(Verbessern, { v: v, vorschlag: vorschlaege.find((x) => x.karte === v.karte.id), onEntscheiden: (a, b) => void entscheiden(a, b) }, v.karte.id))) }), verbessern?.auftrag && (_jsx("p", { children: _jsx("button", { onClick: () => void alleVerbessern(), disabled: denkt, children: denkt ? "Der Tutor schreibt …" : "Alle verbessern" }) }))] })), fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), _jsxs("p", { className: "zeile karten-knoepfe", children: [_jsxs("label", { children: [_jsx("span", { className: "klein gedaempft", children: "Sortiert" }), " ", _jsx("select", { "aria-label": "Sortiert", value: nach, onChange: (e) => setNach(e.target.value), children: SORTIERT.map((s) => (_jsx("option", { value: s.wert, children: s.text }, s.wert))) })] }), _jsxs("label", { children: [_jsx("span", { className: "klein gedaempft", children: "Zeigen" }), " ", _jsxs("select", { "aria-label": "Zeigen", value: art, onChange: (e) => setArt(e.target.value), children: [_jsx("option", { value: "", children: "alle Arten" }), arten.map((a) => (_jsxs("option", { value: a, children: ["nur ", artText(a)] }, a)))] })] }), _jsxs("label", { children: [_jsx("span", { className: "klein gedaempft", children: "Auf einmal" }), " ", _jsx("select", { "aria-label": "Auf einmal", value: stueck, onChange: (e) => setStueck(Number(e.target.value)), children: AUF_EINMAL.map((n) => (_jsx("option", { value: n, children: n === 0 ? "alle" : n }, n))) })] })] }), zeilen && (_jsx(KartenListe, { zeilen: zeilen, onGeaendert: onGeaendert, stueck: stueck || Number.MAX_SAFE_INTEGER, heute: heute }, stueck))] }));
}
