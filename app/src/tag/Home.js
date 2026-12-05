import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useRef, useState } from "react";
import { todoAnlegen } from "../api";
import { countdowns, parseTodoEingabe, todoBisText, vorschlaegeText } from "../ansichten/heute-karten";
import { Balken } from "../design/Tinte";
import { useNavigation } from "../layout/navigation";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import { tauriTagApi } from "./api";
import { besondereTage, datum, iso, KURZ, plus, wochenName } from "./Plan";
import { zahl } from "./PlanTutor";
import { tauriPlanApi } from "./planApi";
import { fachVon, restText, wochenText } from "./teile";
import "./home.css";
// Home, tab "Geplant" (4. 12.): the weeks count more than the day.
// Left: this week and the weeks after it, per subject every single posten (sheet 2.1, chapter 3 ...);
// what he picked for today is only marked in it. Right: the deadline calendar and the exams.
const MONATE = ["Jänner", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
function isoTag(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function datumAusIso(iso) {
    const [j, m, t] = iso.split("-").map(Number);
    return new Date(j, m - 1, t);
}
/** "heute", "morgen", "in 3 Tagen"; overdue calmly as "seit gestern", "seit 3 Tagen". */
export function inTagen(tage) {
    if (tage < 0)
        return tage === -1 ? "seit gestern" : `seit ${-tage} Tagen`;
    if (tage === 0)
        return "heute";
    if (tage === 1)
        return "morgen";
    return `in ${tage} Tagen`;
}
/** Opens what a point leads to; `false` when there is nothing to open (a to-do, free text). */
export function oeffneZiel(nav, p) {
    const z = p.ziel;
    const fach = p.fach;
    if (z.art === "todo")
        return false;
    if (z.pruefung && fach) {
        nav.oeffneFach({ fach, reiter: "aufgaben", blatt: z.pruefung, ...(z.nr ? { nr: z.nr } : {}) });
        return true;
    }
    if (z.art === "posten" && z.thema) {
        nav.lernpfad({ thema: z.thema, titel: p.titel, ...(z.lektion ? { lektion: z.lektion } : {}) });
        return true;
    }
    // shortcut: a posten on a PDF page opens its subject, not the page; upgrade when Home can show PDFs.
    if (fach) {
        nav.oeffneFach({ fach });
        return true;
    }
    return false;
}
function FachMarke({ faecher, id, ersatz }) {
    const fach = fachVon(faecher, id);
    const name = fach?.name ?? ersatz;
    if (!name)
        return null;
    return (_jsx("b", { className: "tag-fach", style: fach ? { color: fach.farbe } : undefined, children: name }));
}
/** Single-month scrollable calendar (buttons + mouse wheel shift one month); clicking a date reveals its deadlines. */
function FristenKalender({ lerntag, alleFristen, auswahlTag, onWaehle, }) {
    const start = datumAusIso(lerntag);
    const [versatz, setVersatz] = useState(0);
    const radSperre = useRef(0);
    const rahmenRef = useRef(null);
    // Jump calendar month when a date in another month is selected (e.g. via "Nächste:" or "+ Frist").
    useEffect(() => {
        if (!auswahlTag)
            return;
        const ziel = datumAusIso(auswahlTag);
        const diff = (ziel.getFullYear() - start.getFullYear()) * 12 + (ziel.getMonth() - start.getMonth());
        setVersatz(Math.max(-6, Math.min(24, diff)));
    }, [auswahlTag, lerntag]);
    const monat = new Date(start.getFullYear(), start.getMonth() + versatz, 1);
    const tageImMonat = new Date(monat.getFullYear(), monat.getMonth() + 1, 0).getDate();
    const leer = (monat.getDay() + 6) % 7;
    const jeTag = new Map();
    for (const f of alleFristen) {
        const l = jeTag.get(f.tag);
        if (l)
            l.push(f);
        else
            jeTag.set(f.tag, [f]);
    }
    function schiebe(delta) {
        setVersatz((v) => Math.max(-6, Math.min(24, v + delta)));
    }
    // Non-passive wheel listener so scrolling over the calendar shifts months without scrolling the page.
    useEffect(() => {
        const el = rahmenRef.current;
        if (!el)
            return;
        function beiRad(e) {
            const richtung = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            if (Math.abs(richtung) < 8)
                return;
            e.preventDefault();
            const jetzt = Date.now();
            if (jetzt - radSperre.current < 180)
                return;
            radSperre.current = jetzt;
            schiebe(richtung > 0 ? 1 : -1);
        }
        el.addEventListener("wheel", beiRad, { passive: false });
        return () => el.removeEventListener("wheel", beiRad);
    }, []);
    return (_jsxs("div", { ref: rahmenRef, className: "home-kalender-einzel", "aria-label": "Fristen-Kalender", children: [_jsxs("div", { className: "home-monat-kopf", children: [_jsxs("strong", { className: "home-monat-titel", children: [MONATE[monat.getMonth()], " ", monat.getFullYear()] }), _jsxs("div", { className: "home-monat-nav", children: [versatz !== 0 && (_jsx("button", { type: "button", className: "verweis klein", onClick: () => setVersatz(0), children: "Heute" })), _jsx("button", { type: "button", className: "home-monat-pfeil", "aria-label": "Vorheriger Monat", title: "Vorheriger Monat", onClick: () => schiebe(-1), children: "\u2039" }), _jsx("button", { type: "button", className: "home-monat-pfeil", "aria-label": "N\u00E4chster Monat", title: "N\u00E4chster Monat", onClick: () => schiebe(1), children: "\u203A" })] })] }), _jsxs("div", { className: "home-kal-gitter", children: [["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((wt) => (_jsx("span", { className: "home-kal-wt", children: wt }, wt))), Array.from({ length: leer }, (_, i) => (_jsx("span", {}, `l${i}`))), Array.from({ length: tageImMonat }, (_, i) => {
                        const d = new Date(monat.getFullYear(), monat.getMonth(), i + 1);
                        const tag = isoTag(d);
                        const treffer = jeTag.get(tag) ?? [];
                        const hatPruefung = treffer.some((f) => f.art === "termin");
                        const hatFrist = treffer.some((f) => f.art !== "termin");
                        const istHeute = tag === lerntag;
                        const istGewaehlt = tag === auswahlTag;
                        const titel = treffer.map((f) => (f.fach_titel ? `${f.fach_titel}: ${f.titel}` : f.titel)).join(" · ");
                        const klassen = [
                            "home-kal-tag",
                            hatFrist && "hat-frist",
                            hatPruefung && "hat-pruefung",
                            istHeute && "ist-heute",
                            istGewaehlt && "ist-gewaehlt",
                        ]
                            .filter(Boolean)
                            .join(" ");
                        return treffer.length > 0 ? (_jsxs("button", { type: "button", className: klassen, title: titel, "aria-pressed": istGewaehlt, "aria-label": `${d.getDate()}. ${d.getMonth() + 1}.: ${titel}`, onClick: () => onWaehle(istGewaehlt ? null : tag), children: [_jsx("span", { children: i + 1 }), _jsx("i", { className: "home-kal-punkt", "aria-hidden": "true" })] }, tag)) : (_jsx("span", { className: klassen, children: i + 1 }, tag));
                    })] })] }));
}
/** One subject in one week: its days, and every posten to tick or to open. */
function FachZelle({ f, woche, seite, faecher, heuteIds, jetzt, onAbhaken, onOeffne, }) {
    const fs = seite.fortschritt?.wochen.find((x) => x.ab === woche)?.faecher.find((x) => x.fach === f.fach);
    const info = fachVon(faecher, f.fach);
    const name = info?.name ?? "Fach";
    const posten = (f.posten ?? []).map((p) => {
        const ps = fs?.posten.find((x) => x.id === p.id);
        return { id: p.id, titel: seite.titel[p.id] ?? p.text ?? "Posten", fertig: Boolean(ps?.stand === "allein" || ps?.abgehakt) };
    });
    // Open first, done below: what is left to do is what he looks for.
    posten.sort((a, b) => Number(a.fertig) - Number(b.fertig));
    const erledigt = posten.filter((x) => x.fertig).length;
    const soll = fs?.soll_lerntage ?? f.lerntage;
    return (_jsxs("div", { className: "home-fach tinte-rand", style: info ? { "--strich-farbe": info.farbe } : undefined, children: [_jsxs("div", { className: "home-fach-kopf", children: [_jsx("b", { className: "tag-fach", style: info ? { color: info.farbe } : undefined, children: name }), _jsxs("span", { className: "klein gedaempft", children: [zahl(soll), " ", soll === 1 ? "Lerntag" : "Lerntage"] }), posten.length > 0 && (_jsxs("span", { className: "home-fach-zahl klein gedaempft", children: [erledigt, " von ", posten.length, " erledigt"] }))] }), jetzt && posten.length > 0 && _jsx(Balken, { anteil: erledigt / posten.length, farbe: info?.farbe, name: `${name} diese Woche` }), posten.length > 0 ? (_jsx("ul", { className: "home-liste home-posten", children: posten.map((p) => (_jsxs("li", { className: p.fertig ? "fertig" : undefined, children: [_jsx("input", { type: "checkbox", "aria-label": `${p.titel} abhaken`, checked: p.fertig, disabled: p.fertig, onChange: () => onAbhaken(p.id) }), _jsx("button", { type: "button", className: "verweis", onClick: () => onOeffne(p.id), children: p.titel }), heuteIds.has(p.id) && !p.fertig && _jsx("span", { className: "home-heute-marke klein", children: "heute" })] }, p.id))) })) : (_jsx("p", { className: "klein gedaempft", children: "Zeit eingeplant, noch nichts Einzelnes." }))] }));
}
/** One week of the plan: what is fixed in it, then the subjects side by side, always in the same columns. */
function WocheBlock({ w, seite, faecher, spalten, fristen, heuteIds, kopf, onAbhaken, onOeffne, onPlan, }) {
    const bis = iso(plus(datum(w.ab), 6));
    const imWoche = (tag) => tag >= w.ab && tag <= bis;
    const jetzt = imWoche(seite.tag);
    const lerntage = Object.values(w.tage).reduce((s, a) => s + (a === "ganz" ? 1 : a === "halb" ? 0.5 : 0), 0);
    const wann = (tag) => `${KURZ[datum(tag).getDay()]} ${datum(tag).getDate()}.`;
    const fest = [
        ...fristen.filter((f) => imWoche(f.tag)).map((f) => ({ tag: f.tag, text: f.titel, fach: f.fach, ersatz: f.fach_titel, pruefung: f.art === "termin" })),
        ...(seite.plan?.meilensteine ?? [])
            .filter((m) => imWoche(m.tag))
            .map((m) => ({ tag: m.tag, text: `${m.titel}${m.bedingung ? `: ${m.bedingung}` : ""}`, fach: null, ersatz: null, pruefung: false })),
    ].sort((a, b) => a.tag.localeCompare(b.tag));
    const besonders = besondereTage(w);
    const rest = seite.rest?.woche === w.ab ? seite.rest : null;
    const name = w.titel ?? wochenName(w.ab, seite.tag);
    return (_jsxs("section", { className: `home-woche${jetzt ? " home-woche-jetzt rahmen" : ""}`, "data-woche": w.ab, "aria-label": name, children: [_jsxs("header", { className: "home-woche-kopf", children: [_jsx("h2", { children: name }), _jsxs("span", { className: "klein gedaempft", children: [wochenText(w.ab), " \u00B7 ", zahl(lerntage), " ", lerntage === 1 ? "Lerntag" : "Lerntage", besonders ? ` · ${besonders}` : ""] }), kopf] }), fest.length > 0 && (_jsx("ul", { className: "home-fest klein", children: fest.map((t) => (_jsxs("li", { className: t.pruefung ? "pruefung" : undefined, children: [_jsx("b", { children: wann(t.tag) }), " ", _jsx(FachMarke, { faecher: faecher, id: t.fach, ersatz: t.ersatz }), t.text] }, `${t.tag}${t.text}`))) })), w.faecher.length > 0 ? (_jsx("div", { className: "home-faecher", style: { "--spalten": spalten.length }, children: spalten.map((id) => {
                    const f = w.faecher.find((x) => x.fach === id);
                    return f ? (_jsx(FachZelle, { f: f, woche: w.ab, seite: seite, faecher: faecher, heuteIds: heuteIds, jetzt: jetzt, onAbhaken: onAbhaken, onOeffne: onOeffne }, id)) : (
                    // Keeps the subject's column, so a subject stands in the same place in every week.
                    _jsx("div", { className: "home-fach-leer", "aria-hidden": "true" }, id));
                }) })) : (_jsx("p", { className: "klein gedaempft", children: "F\u00FCr diese Woche ist noch nichts geplant." })), rest && (_jsxs("p", { className: "home-rest-zeile klein", children: ["Offen am Ende der Woche:", " ", rest.faecher.map((f, i) => (_jsxs("span", { children: [i > 0 && ", ", _jsx(FachMarke, { faecher: faecher, id: f.fach }), restText(f.offen_lerntage)] }, f.fach))), ".", " ", _jsx("button", { type: "button", className: "verweis", onClick: onPlan, children: "Im Plan kl\u00E4ren" })] }))] }));
}
export function HomeHeute({ heute, faecher, bereit, karten, vorschlaege, onGeaendert, onPlan, api = tauriTagApi, plan = tauriPlanApi, }) {
    const nav = useNavigation();
    const [seite, setSeite] = useState(null);
    const [planFehler, setPlanFehler] = useState(null);
    const [weiter, setWeiter] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [fristTag, setFristTag] = useState(null);
    useEffect(() => {
        let aktuell = true;
        plan.seite().then((s) => {
            if (!aktuell)
                return;
            setSeite(s);
            setPlanFehler(null);
        }, (e) => aktuell && setPlanFehler(String(e)));
        api.ziel(null).then((z) => aktuell && setWeiter(z), () => aktuell && setWeiter(null));
        return () => {
            aktuell = false;
        };
    }, [api, plan, heute]);
    async function abhaken(id) {
        setFehler(null);
        try {
            await api.punktAbhaken(id);
            await onGeaendert();
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    async function oeffnePunkt(id) {
        setFehler(null);
        try {
            const ziel = await api.ziel(id);
            if (ziel)
                oeffneZiel(nav, ziel);
        }
        catch (e) {
            setFehler(String(e));
        }
    }
    const wochen = seite?.plan?.wochen ?? [];
    const endeVon = (w) => iso(plus(datum(w.ab), 6));
    const kommend = seite ? wochen.filter((w) => endeVon(w) >= seite.tag) : [];
    const frueher = seite ? wochen.filter((w) => endeVon(w) < seite.tag) : [];
    const pausiert = seite?.fortschritt?.pausierte_faecher ?? [];
    // Every subject of the plan gets one column, in the order of the Cortex overview.
    const spalten = [...new Set(wochen.flatMap((w) => w.faecher.map((f) => f.fach)))]
        .filter((id) => !pausiert.includes(id))
        .sort((a, b) => (fachVon(faecher, a)?.rang ?? 999) - (fachVon(faecher, b)?.rang ?? 999));
    const imPlan = new Set(wochen.flatMap((w) => w.faecher.flatMap((f) => (f.posten ?? []).map((p) => p.id))));
    const heuteIds = new Set(heute.dein_tag.map((p) => p.id));
    // What he picked for today outside the plan (a to-do, a sheet): the weeks cannot mark it.
    const ausserdem = heute.dein_tag.filter((p) => !imPlan.has(p.id));
    const weiterKnopf = weiter && weiter.ziel.art !== "todo" && (_jsxs("span", { className: "home-weiter", children: [_jsx("span", { className: "klein gedaempft", children: weiter.titel }), _jsx("button", { type: "button", className: "primaer", onClick: () => oeffneZiel(nav, weiter), children: "Weiter" })] }));
    const wocheBlock = (w, i) => (_jsx(WocheBlock, { w: w, seite: seite, faecher: faecher, spalten: spalten, fristen: heute.fristen, heuteIds: heuteIds, kopf: i === 0 ? weiterKnopf : undefined, onAbhaken: (id) => void abhaken(id), onOeffne: (id) => void oeffnePunkt(id), onPlan: onPlan }, w.ab));
    const fristen = heute.fristen.filter((f) => f.art !== "termin");
    const naechsteFrist = fristen.find((f) => f.tage >= 0) ?? fristen[0] ?? null;
    const gewaehlteFristen = fristTag ? heute.fristen.filter((f) => f.tag === fristTag) : [];
    const pruefungen = countdowns(faecher);
    const eingang = vorschlaegeText(vorschlaege);
    return (_jsxs("div", { className: "home-aufbau", children: [_jsxs("div", { className: "home-gitter", children: [_jsxs("div", { className: "home-links", "data-testid": "home-tag", children: [fehler && (_jsx("p", { className: "klein fehler", role: "alert", children: fehler })), ausserdem.length > 0 && (_jsxs("section", { className: "home-ausserdem", "aria-label": "Heute au\u00DFerdem", children: [_jsx("span", { className: "klein gedaempft", children: "Heute au\u00DFerdem" }), _jsx("ul", { className: "home-liste", children: ausserdem.map((p) => (_jsxs("li", { className: p.erledigt ? "fertig" : undefined, children: [_jsx("input", { type: "checkbox", "aria-label": `${p.titel} abhaken`, checked: p.erledigt, disabled: p.erledigt || !p.abhakbar, onChange: () => void abhaken(p.id) }), _jsxs("button", { type: "button", className: "verweis", onClick: () => void oeffnePunkt(p.id), children: [_jsx(FachMarke, { faecher: faecher, id: p.fach, ersatz: p.fach_titel }), p.titel] })] }, p.id))) })] })), planFehler ? (_jsxs("p", { className: "fehler", role: "alert", children: ["Der Plan konnte nicht gelesen werden: ", planFehler] })) : !seite ? (_jsx("p", { className: "gedaempft", children: "Der Plan wird gelesen \u2026" })) : !seite.plan ? (_jsxs("section", { className: "home-woche", "data-testid": "home-woche", children: [_jsx("h2", { children: "Noch nichts geplant" }), _jsx("p", { className: "gedaempft", children: "Hier stehen deine Wochen, sobald es einen Plan gibt: je Fach die einzelnen Aufgaben und Kapitel." }), _jsxs("p", { className: "home-ohne-plan", children: [_jsx("button", { type: "button", className: weiterKnopf ? undefined : "primaer", onClick: onPlan, children: "Plan schreiben" }), weiterKnopf] })] })) : (_jsxs("div", { className: "home-wochen", "data-testid": "home-woche", children: [kommend.length > 0 ? kommend.map(wocheBlock) : _jsx("p", { className: "gedaempft", children: "Der Plan ist zu Ende: keine Woche mehr vor dir." }), frueher.length > 0 && (_jsxs("details", { className: "home-frueher", children: [_jsxs("summary", { className: "klein gedaempft", children: ["Fr\u00FChere Wochen (", frueher.length, ")"] }), [...frueher].reverse().map((w) => wocheBlock(w, -1))] }))] }))] }), _jsxs("div", { className: "home-rechts", children: [_jsxs("section", { className: "home-karte", "data-testid": "home-fristen", "aria-labelledby": "home-fristen-h", children: [_jsxs("div", { className: "home-karte-kopf", children: [_jsx("h2", { id: "home-fristen-h", children: "Fristen" }), _jsx("small", { className: "klein gedaempft", children: "scrollen oder bl\u00E4ttern" })] }), _jsx(FristenKalender, { lerntag: heute.lerntag, alleFristen: heute.fristen, auswahlTag: fristTag, onWaehle: setFristTag }), fristTag && gewaehlteFristen.length > 0 ? (_jsxs("div", { className: "home-frist-detail", "data-testid": "frist-detail", children: [_jsxs("div", { className: "home-frist-detail-kopf", children: [_jsxs("strong", { className: "klein", children: [todoBisText(fristTag), " \u00B7 ", inTagen(gewaehlteFristen[0].tage)] }), _jsx("button", { type: "button", className: "verweis klein", onClick: () => setFristTag(null), children: "\u00D7" })] }), _jsx("ul", { className: "home-liste", children: gewaehlteFristen.map((f, i) => {
                                                    const text = (_jsxs(_Fragment, { children: [_jsx(FachMarke, { faecher: faecher, id: f.fach, ersatz: f.fach_titel }), f.titel, f.gesamt ? ` · ${f.fertig ?? 0} von ${f.gesamt} Aufgaben fertig` : ""] }));
                                                    return (_jsx("li", { children: f.abhakbar && f.id ? (_jsxs("label", { children: [_jsx("input", { type: "checkbox", checked: false, onChange: () => void abhaken(f.id) }), _jsx("span", { children: text })] })) : f.art === "blatt" && f.id && f.fach ? (_jsx("button", { type: "button", className: "verweis", onClick: () => nav.oeffneFach({ fach: f.fach, reiter: "aufgaben", blatt: f.id }), children: text })) : (_jsx("span", { children: text })) }, f.id ?? `${f.tag}-${i}`));
                                                }) })] })) : naechsteFrist ? (_jsxs("button", { type: "button", className: "home-frist-naechste", onClick: () => setFristTag(naechsteFrist.tag), children: [_jsx("span", { className: "klein gedaempft", children: "N\u00E4chste:" }), _jsxs("span", { children: [_jsx(FachMarke, { faecher: faecher, id: naechsteFrist.fach, ersatz: naechsteFrist.fach_titel }), naechsteFrist.titel] }), _jsxs("span", { className: "home-wann klein gedaempft", children: [_jsx("b", { children: todoBisText(naechsteFrist.tag) }), " \u00B7 ", inTagen(naechsteFrist.tage)] })] })) : (_jsx("p", { className: "klein gedaempft", children: "Keine Fristen eingetragen." })), _jsx(FristNeu, { faecher: faecher, lerntag: heute.lerntag, onAngelegt: async (bis) => {
                                            await onGeaendert();
                                            if (bis)
                                                setFristTag(bis);
                                        } })] }), _jsxs("section", { className: "home-karte", "data-testid": "home-pruefungen", "aria-labelledby": "home-pruefungen-h", children: [_jsx("div", { className: "home-karte-kopf", children: _jsx("h2", { id: "home-pruefungen-h", children: "Pr\u00FCfungen" }) }), pruefungen.length > 0 ? (_jsx("ul", { className: "home-liste home-pruefungen", children: pruefungen.map(({ fach: f }) => {
                                            const b = bereit[f.id];
                                            const name = fachVon(faecher, f.id);
                                            return (_jsxs("li", { children: [_jsxs("button", { type: "button", className: "verweis", onClick: () => nav.oeffneFach({ fach: f.id }), children: [_jsx("b", { style: { color: name.farbe }, children: name.name }), " \u00B7 ", todoBisText(f.termin)] }), _jsx("span", { className: "klein gedaempft", children: inTagen(f.tage_bis) }), b && b.muss > 0 && (_jsxs("span", { className: "home-bereit", children: [_jsx(Balken, { anteil: b.bereit / b.muss, farbe: name.farbe, name: `${name.name} allein gekonnt` }), _jsxs("span", { className: "klein gedaempft", children: [b.bereit, " von ", b.muss, " Themen allein gekonnt"] })] }))] }, f.id));
                                        }) })) : (_jsx("p", { className: "klein gedaempft", children: "Keine Pr\u00FCfung eingetragen." }))] })] })] }), _jsxs("p", { className: "klein gedaempft home-tiefer", children: ["Eine Ebene tiefer:", " ", _jsx("button", { type: "button", className: "verweis", onClick: () => nav.geheZu("eingang"), children: eingang ?? "Eingang" }), " · ", _jsx("button", { type: "button", className: "verweis", onClick: () => nav.geheZu("wiederholen"), children: karten > 0 ? `${karten} Karten für heute` : "Karten" })] })] }));
}
/** "+ Frist": a deadline needs its day; the subject is optional (preset in the tab "Prüfung"). */
export function FristNeu({ faecher, lerntag, onAngelegt, fachVorgabe = "", }) {
    const [offen, setOffen] = useState(false);
    const [eingabe, setEingabe] = useState("");
    const [fach, setFach] = useState(fachVorgabe);
    const [hinweis, setHinweis] = useState(null);
    const [speichert, setSpeichert] = useState(false);
    const feldRef = useRef(null);
    if (!offen) {
        return (_jsx("p", { className: "klein gedaempft home-frist-neu", children: _jsx("button", { type: "button", className: "verweis", onClick: () => setOffen(true), children: "+ Frist" }) }));
    }
    async function absenden(e) {
        e.preventDefault();
        const { text, bis } = parseTodoEingabe(eingabe, lerntag);
        if (!text)
            return;
        if (!bis) {
            setHinweis("Sag noch, bis wann, z. B. „Blatt 10 abgeben bis 12. 1.“");
            return;
        }
        setSpeichert(true);
        setHinweis(null);
        try {
            await todoAnlegen(text, bis, fach || null);
            setEingabe("");
            await onAngelegt(bis);
        }
        catch (err) {
            setHinweis(String(err));
        }
        finally {
            setSpeichert(false);
        }
    }
    return (_jsxs("form", { className: "home-frist-form", onSubmit: (e) => void absenden(e), children: [_jsx("input", { ref: feldRef, "data-testid": "frist-eingabe", "aria-label": "Neue Frist", placeholder: "Blatt 10 abgeben bis 12. 1.", value: eingabe, onChange: (e) => setEingabe(e.target.value), disabled: speichert }), _jsxs("select", { "data-testid": "frist-fach", "aria-label": "Fach der Frist", value: fach, onChange: (e) => setFach(e.target.value), children: [_jsx("option", { value: "", children: "ohne Fach" }), faecher.map((f) => (_jsx("option", { value: f.id, children: f.kurz ?? f.titel }, f.id)))] }), _jsx(FeldDiktat, { feld: feldRef, wert: eingabe, onWert: setEingabe, deaktiviert: speichert }), _jsx("button", { type: "submit", disabled: speichert || !eingabe.trim(), children: "Anlegen" }), hinweis && (_jsx("p", { className: "klein gedaempft", role: "status", children: hinweis }))] }));
}
