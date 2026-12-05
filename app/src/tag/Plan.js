import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useCallback, useEffect, useState } from "react";
import { hilfsmittelText } from "../ansichten/pruefungen-darstellung";
import { tauriFreiApi } from "../tutor/frei/api";
import { PlanTutor, tage, zahl } from "./PlanTutor";
import { tauriPlanApi } from "./planApi";
import { fachVon, restText } from "./teile";
import "./plan.css";
// Home, the tab behind "Geplant" (4. 12.): why the plan is as it is. Per subject the exam,
// the examiner and how much of the plan it takes; then what the plan rests on, his rules, what was
// left out, and his learning days in the calendar. The weeks themselves stand on "Geplant" (Home.tsx).
// The tutor's proposals with before and after stay here. The core computes every number.
export const KURZ = ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"];
const MONATE = ["Jänner", "Februar", "März", "April", "Mai", "Juni", "Juli", "August", "September", "Oktober", "November", "Dezember"];
const TAG_MS = 86_400_000;
/** Local date of an ISO day `JJJJ-MM-TT`. */
export function datum(iso) {
    const [j, m, t] = iso.split("-").map(Number);
    return new Date(j, m - 1, t);
}
export function iso(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
export const plus = (d, tage) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + tage);
/** "Diese Woche", "Nächste Woche", "In 3 Wochen", "Vor 2 Wochen" for the week from `ab`. */
export function wochenName(ab, heute) {
    const h = datum(heute);
    const montag = plus(h, -((h.getDay() + 6) % 7));
    const n = Math.round((datum(ab).getTime() - montag.getTime()) / (7 * TAG_MS));
    if (n === 0)
        return "Diese Woche";
    if (n === 1)
        return "Nächste Woche";
    if (n === -1)
        return "Letzte Woche";
    return n > 1 ? `In ${n} Wochen` : `Vor ${-n} Wochen`;
}
/** Half, travel and free days of a week in one line; days the week does not list are free. */
export function besondereTage(w) {
    const gruppen = { halb: [], reise: [], frei: [] };
    for (let i = 0; i < 7; i++) {
        const d = plus(datum(w.ab), i);
        const art = w.tage[iso(d)] ?? "frei";
        if (art !== "ganz")
            gruppen[art].push(`${KURZ[d.getDay()]} ${d.getDate()}.`);
    }
    return [
        ["halb", "halb"],
        ["reise", "Reisetag"],
        ["frei", "frei"],
    ]
        .filter(([k]) => gruppen[k].length > 0)
        .map(([k, wort]) => `${wort}: ${gruppen[k].join(", ")}`)
        .join(" · ");
}
function FachName({ faecher, id }) {
    const f = fachVon(faecher, id);
    return (_jsx("b", { className: "tag-fach", style: f ? { color: f.farbe } : undefined, children: f?.name ?? "Fach" }));
}
export function PlanSeite({ faecher, fristen, bereit = {}, api = tauriPlanApi, frei = tauriFreiApi, }) {
    const [seite, setSeite] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [tutor, setTutor] = useState(false);
    const [meldung, setMeldung] = useState(null);
    const laden = useCallback(async () => {
        try {
            setSeite(await api.seite());
            setFehler(null);
        }
        catch (e) {
            setFehler(String(e));
        }
    }, [api]);
    useEffect(() => {
        void laden();
    }, [laden]);
    if (fehler)
        return _jsxs("p", { className: "fehler", children: ["Der Plan konnte nicht gelesen werden: ", fehler] });
    if (!seite)
        return _jsx("p", { className: "gedaempft", children: "Der Plan wird gelesen \u2026" });
    if (tutor) {
        return (_jsx(PlanTutor, { seite: seite, faecher: faecher, api: api, frei: frei, onNeu: laden, onZurueck: (m) => {
                setTutor(false);
                setMeldung(m);
            } }));
    }
    async function rest(art) {
        try {
            await api.restVorschlagen(art);
            await laden();
            setTutor(true);
        }
        catch (e) {
            setMeldung(String(e));
        }
    }
    const plan = seite.plan;
    const vorschlag = seite.vorschlaege.length > 0;
    const offen = seite.rest;
    const zumTutor = (_jsx("button", { type: "button", onClick: () => setTutor(true), children: plan ? "Mit dem Tutor ändern" : "Mit dem Tutor planen" }));
    return (_jsxs("div", { className: "plan", children: [meldung && (_jsx("p", { className: "klein gedaempft", role: "status", children: meldung })), vorschlag && (_jsxs("p", { className: "plan-wartet rahmen rahmen-akzent", children: [_jsx("span", { children: "Ein Vorschlag wartet auf dich." }), _jsx("button", { type: "button", className: "primaer", onClick: () => setTutor(true), children: "Ansehen" })] })), offen && (_jsxs("div", { className: "plan-rest", children: [_jsxs("p", { children: ["Offen am Ende der Woche:", " ", offen.faecher.map((f, i) => (_jsxs("span", { children: [i > 0 && ", ", _jsx(FachName, { faecher: faecher, id: f.fach }), " ", restText(f.offen_lerntage)] }, f.fach)))] }), _jsxs("p", { className: "plan-rest-knoepfe", children: [offen.verschieben != null && (_jsx("button", { type: "button", className: !vorschlag && offen.empfehlung === "verschieben" ? "primaer" : undefined, onClick: () => void rest("verschieben"), children: "In die n\u00E4chste Woche verschieben" })), offen.streichen?.nachher != null && (_jsx("button", { type: "button", className: !vorschlag && offen.empfehlung === "streichen" ? "primaer" : undefined, onClick: () => void rest("streichen"), children: "Nach deiner Streichreihenfolge weglassen" })), _jsx("span", { className: "klein gedaempft", children: "Ohne deinen Klick f\u00E4llt nichts weg." })] })] })), !plan ? (_jsxs(_Fragment, { children: [_jsx("p", { className: "gedaempft", children: "Noch kein Plan. Schreib ihn mit dem Tutor oder mit Claude \u00FCber die Br\u00FCcke." }), _jsx("p", { children: zumTutor })] })) : (_jsxs("div", { className: "plan-zwei", children: [_jsx(Warum, { seite: seite, faecher: faecher, bereit: bereit, zumTutor: zumTutor }), _jsxs("aside", { className: "plan-seite-rechts", "aria-label": "Deine Lerntage", children: [_jsx("h2", { children: "Deine Lerntage" }), _jsx(Kalender, { seite: seite, fristen: fristen })] })] }))] }));
}
/** One small month grid per month the plan touches: free and half days, deadlines and exams. */
function Kalender({ seite, fristen }) {
    const wochen = seite.plan.wochen;
    if (wochen.length === 0)
        return null;
    const erster = datum(wochen[0].ab);
    const letzter = plus(datum(wochen[wochen.length - 1].ab), 6);
    const monate = [];
    for (let m = new Date(erster.getFullYear(), erster.getMonth(), 1); m <= letzter; m = new Date(m.getFullYear(), m.getMonth() + 1, 1)) {
        monate.push(m);
    }
    const wocheVon = (tag) => wochen.find((w) => tag >= w.ab && tag <= iso(plus(datum(w.ab), 6)));
    return (_jsxs("div", { className: "plan-kalender", children: [monate.map((m) => {
                const tageImMonat = new Date(m.getFullYear(), m.getMonth() + 1, 0).getDate();
                const leer = (m.getDay() + 6) % 7;
                return (_jsxs("div", { className: "plan-monat", children: [_jsx("b", { children: MONATE[m.getMonth()] }), _jsxs("div", { className: "plan-tage-gitter", children: [["Mo", "Di", "Mi", "Do", "Fr", "Sa", "So"].map((t) => (_jsx("span", { className: "plan-wt", children: t }, t))), Array.from({ length: leer }, (_, i) => (_jsx("span", {}, `l${i}`))), Array.from({ length: tageImMonat }, (_, i) => {
                                    const d = new Date(m.getFullYear(), m.getMonth(), i + 1);
                                    const tag = iso(d);
                                    const w = wocheVon(tag);
                                    // Outside the plan's weeks the plan says nothing about the day.
                                    const art = w ? (w.tage[tag] ?? "frei") : "ganz";
                                    const fr = fristen.filter((f) => f.tag === tag);
                                    const ms = (seite.plan.meilensteine ?? []).filter((x) => x.tag === tag);
                                    const pruefung = fr.some((f) => f.art === "termin");
                                    const klassen = [
                                        art !== "ganz" && art,
                                        fr.some((f) => f.art !== "termin") || ms.length > 0 ? "frist" : null,
                                        pruefung && "pruefung",
                                        tag === seite.tag && "heute",
                                    ].filter(Boolean);
                                    const was = [
                                        art === "halb" ? "halber Lerntag" : art === "frei" ? "frei" : art === "reise" ? "Reisetag" : null,
                                        ...fr.map((f) => (f.art === "termin" ? `${f.fach_titel ?? ""} ${f.titel}`.trim() : f.titel)),
                                        ...ms.map((x) => `${x.titel}${x.bedingung ? `: ${x.bedingung}` : ""}`),
                                    ].filter(Boolean);
                                    return (_jsx("span", { className: klassen.join(" "), "aria-label": `${d.getDate()}. ${d.getMonth() + 1}.${was.length ? `: ${was.join(", ")}` : ""}`, title: was.join(", ") || undefined, children: i + 1 }, tag));
                                })] })] }, iso(m)));
            }), _jsxs("p", { className: "klein gedaempft plan-legende", children: [_jsx("i", { className: "frei" }), " frei ", _jsx("i", { className: "halb" }), " halber Tag ", _jsx("i", { className: "frist" }), " Frist ", _jsx("i", { className: "pruefung" }), " Pr\u00FCfung"] })] }));
}
/** Why the plan is as it is: per subject what it aims at, then what it rests on and his rules. */
function Warum({ seite, faecher, bereit, zumTutor, }) {
    const plan = seite.plan;
    const a = seite.auslastung;
    const h = plan.hintergrund ?? {};
    const pausiert = seite.fortschritt?.pausierte_faecher ?? [];
    const reserve = a ? (a.zu_viel > 0 ? `${tage(a.zu_viel)} zu viel` : a.puffer > 0 ? `${tage(a.puffer)} Puffer` : "kein Puffer") : null;
    const jeFach = [...(a?.je_fach ?? [])].sort((x, y) => (fachVon(faecher, x.fach)?.rang ?? 999) - (fachVon(faecher, y.fach)?.rang ?? 999));
    const regeln = [
        ...(plan.meilensteine ?? []).map((m) => `${m.titel} am ${datum(m.tag).getDate()}. ${datum(m.tag).getMonth() + 1}.${m.bedingung ? `: ${m.bedingung}` : ""}`),
        ...(h.regeln ?? []),
        ...((plan.streichen ?? []).length > 0 ? [`Wenn es eng wird, fällt in dieser Reihenfolge weg: ${plan.streichen.map((s) => s.text).join(", ")}`] : []),
    ];
    const weg = [...(h.nicht_im_plan ?? [])];
    return (_jsxs("div", { className: "plan-warum", children: [_jsxs("div", { className: "plan-warum-kopf", children: [_jsx("h2", { children: plan.titel }), zumTutor] }), _jsx("div", { className: "plan-faecher", children: jeFach.map((f) => {
                    const zeile = faecher.find((x) => x.id === f.fach);
                    const info = fachVon(faecher, f.fach);
                    const b = bereit[f.fach];
                    const erlaubt = hilfsmittelText(zeile?.angaben?.hilfsmittel);
                    return (_jsxs("section", { className: "plan-fach tinte-rand", style: info ? { "--strich-farbe": info.farbe } : undefined, children: [_jsxs("h3", { children: [_jsx(FachName, { faecher: faecher, id: f.fach }), " ", _jsx("span", { className: "gedaempft", children: zeile?.titel })] }), _jsxs("dl", { className: "plan-fach-angaben klein", children: [zeile?.termin && (_jsxs("div", { children: [_jsx("dt", { children: "Pr\u00FCfung" }), _jsxs("dd", { children: [datum(zeile.termin).getDate(), ". ", datum(zeile.termin).getMonth() + 1, ". ", datum(zeile.termin).getFullYear(), zeile.tage_bis != null && zeile.tage_bis >= 0 ? ` · in ${zeile.tage_bis} Tagen` : ""] })] })), zeile?.angaben?.prof && (_jsxs("div", { children: [_jsx("dt", { children: "Pr\u00FCfer" }), _jsx("dd", { children: zeile.angaben.prof })] })), erlaubt && (_jsxs("div", { children: [_jsx("dt", { children: "Erlaubt" }), _jsx("dd", { children: erlaubt })] })), _jsxs("div", { children: [_jsx("dt", { children: "Im Plan" }), _jsxs("dd", { children: [f.posten, " Posten \u00B7 ", zahl(f.lerntage), " ", f.lerntage === 1 ? "Lerntag" : "Lerntage"] })] }), b && b.muss > 0 && (_jsxs("div", { children: [_jsx("dt", { children: "Stand" }), _jsxs("dd", { children: [b.bereit, " von ", b.muss, " Themen allein gekonnt"] })] }))] })] }, f.fach));
                }) }), _jsxs("div", { className: "plan-gruende", children: [_jsxs("section", { children: [_jsx("h3", { children: "Worauf er beruht" }), _jsxs("ul", { className: "home-liste", children: [a && (_jsxs("li", { children: [zahl(a.verfuegbar), " Lerntage, ", zahl(a.verplant), " verplant: ", reserve, "."] })), (h.beruht_auf ?? []).map((t) => (_jsx("li", { children: t }, t)))] })] }), _jsxs("section", { children: [_jsx("h3", { children: "Deine Regeln" }), _jsxs("ul", { className: "home-liste", children: [regeln.map((t) => (_jsx("li", { children: t }, t))), regeln.length === 0 && _jsx("li", { className: "gedaempft", children: "Keine Regeln eingetragen." })] })] }), _jsxs("section", { children: [_jsx("h3", { children: "Bewusst weggelassen" }), _jsxs("ul", { className: "home-liste", children: [weg.map((t) => (_jsx("li", { children: t }, t))), pausiert.map((id) => (_jsx("li", { children: _jsxs("span", { children: [_jsx(FachName, { faecher: faecher, id: id }), " pausiert"] }) }, id))), weg.length === 0 && pausiert.length === 0 && _jsx("li", { className: "gedaempft", children: "Nichts." })] })] })] })] }));
}
