import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from "react";
import { istAnhangPfad } from "../bild/bild";
import { fensterSchliesst, notizOeffnen, offenesSchreiben } from "../ansichten/notiz-offen";
import { notizSpeicher } from "../ansichten/notiz-speicher";
import { NameFeld } from "../notizen/NotizBaum";
import { Zeichen } from "../notizen/Zeichen";
import { meldeOffeneDatei } from "../tutor/frei/api";
import { artWort } from "./ArtZeichen";
import { DATEIEN_GEAENDERT } from "./api";
const SeitenEditor = lazy(() => import("../notizen/SeitenEditor"));
const nameVon = (pfad) => pfad.slice(pfad.lastIndexOf("/") + 1);
const stammVon = (pfad) => nameVon(pfad).replace(/\.md$/i, "");
/** Turns the vault's files into link targets; duplicate names carry their relative path. */
export function dateiVerweisZiele(dateien) {
    const anzahl = new Map();
    for (const d of dateien) {
        const k = stammVon(d.pfad).toLowerCase();
        anzahl.set(k, (anzahl.get(k) ?? 0) + 1);
    }
    return dateien.map((d) => {
        const titel = stammVon(d.pfad);
        const link = (anzahl.get(titel.toLowerCase()) ?? 0) > 1 ? d.pfad.replace(/\.md$/i, "") : titel;
        return { id: d.kennung, link, art: d.art ? artWort(d.art) : "", titel, aussage: null, fach: null, thema: null };
    });
}
const WORT = {
    ruhe: "Gespeichert",
    gespeichert: "Gespeichert",
    ungespeichert: "Nicht gespeichert",
    speichert: "Speichert …",
    fehler: "Nicht gespeichert",
};
/** Loads an `anhang/…` image from the Datei-Vault by looking up its vault-relative path. */
export function bildLaderFuerVault(api, vault, dateien) {
    return async (pfad) => {
        if (!istAnhangPfad(pfad))
            throw new Error(`Kein Anhang-Bild: ${pfad}`);
        const norm = pfad.toLowerCase();
        const gefunden = dateien.find((d) => d.da && d.pfad === pfad) ??
            dateien.find((d) => d.da && d.pfad.toLowerCase() === norm);
        if (!gefunden)
            throw new Error(`Bild nicht im Vault: ${pfad}`);
        return api.lesen(vault, gefunden.kennung);
    };
}
/**
 * A plain Markdown file of a Datei-Vault in the notes' editor. The text is saved as it stands:
 * a file without a header stays without one (`lern_core::dateien::text_schreiben`). A `[[link]]`
 * goes to `onLink`, which says whether it led anywhere; below the text the files that link here.
 * If the file changed outside the app, saving stops and asks which text stays; with nobody left
 * to answer (another file clicked, the window closing) the typed text goes into a copy beside it.
 * A click on the name above renames the file (`onUmbenennen` gets the name without `.md`).
 */
export function MdDatei({ api, vault, datei, dateien = [], onLink, onOeffne, onUmbenennen, kopf, kachel, }) {
    const [text, setText] = useState(null);
    const [fehler, setFehler] = useState(null);
    const [zustand, setZustand] = useState("ruhe");
    const kachelRef = useRef(kachel);
    kachelRef.current = kachel;
    const speicher = useRef(null);
    const griff = useRef(null);
    const [hinweis, setHinweis] = useState(null);
    const [zurueck, setZurueck] = useState([]);
    const [benennt, setBenennt] = useState(false);
    /** The text another program wrote while own changes were open; the user decides. */
    const [konflikt, setKonflikt] = useState(null);
    /** The text last read or written: the core refuses a write if the disk holds something else. */
    const bekannt = useRef("");
    // A rename keeps the ID and this component: the conflict copy must land beside the file's place of now.
    const pfad = useRef(datei.pfad);
    pfad.current = datei.pfad;
    const ziele = useMemo(() => dateiVerweisZiele(dateien), [dateien]);
    const bildLader = useMemo(() => bildLaderFuerVault(api, vault, dateien), [api, vault, dateien]);
    useEffect(() => {
        if (kachelRef.current)
            return;
        meldeOffeneDatei(datei.kennung);
        return () => meldeOffeneDatei(null);
    }, [datei.kennung]);
    useEffect(() => {
        if (kachelRef.current)
            return;
        let lebt = true;
        // Links back are a help beside the text: if they cannot be read, the text still opens.
        api.rueckverweise(vault, datei.kennung).then((d) => lebt && setZurueck(d), () => lebt && setZurueck([]));
        return () => {
            lebt = false;
        };
    }, [api, vault, datei.kennung]);
    function folge(link) {
        setHinweis(null);
        onLink(link).then((ok) => ok || setHinweis(`„${link}“ gibt es in diesem Vault nicht.`), (e) => setHinweis(String(e)));
    }
    useEffect(() => {
        let lebt = true;
        let schliesse = () => { };
        const schluessel = `datei:${datei.kennung}`;
        offenesSchreiben(schluessel).then(() => api.textLesen(vault, datei.kennung)).then((t) => {
            if (!lebt)
                return;
            bekannt.current = t;
            const schreibe = async (neu) => {
                try {
                    const karte = kachelRef.current;
                    if (karte)
                        await karte.speichern(bekannt.current, neu);
                    else
                        await api.textSchreiben(vault, datei.kennung, bekannt.current, neu);
                    bekannt.current = neu;
                    return;
                }
                catch (e) {
                    const aussen = await api.textLesen(vault, datei.kennung).catch(() => null);
                    if (kachelRef.current && aussen === neu) {
                        bekannt.current = neu;
                        return;
                    }
                    if (lebt && !fensterSchliesst()) {
                        // Unreadable or unchanged: not a change from outside, the plain error tells more.
                        if (aussen === null || aussen === bekannt.current)
                            throw e;
                        setKonflikt(aussen);
                        throw "Die Datei wurde außerhalb der App geändert.";
                    }
                    // Nobody is left to decide: the text goes into a file of its own instead of getting lost.
                    const zeit = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
                    const kopie = await api.notizAnlegen(vault, pfad.current.replace(/(\.md)?$/i, ` (Konfliktkopie ${zeit}).md`));
                    await api.textSchreiben(vault, kopie, "", neu);
                    window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
                }
            };
            speicher.current = notizSpeicher(schreibe, {
                anfang: t,
                onZustand: (z, f) => {
                    if (!lebt)
                        return;
                    setZustand(z);
                    setFehler(f ?? null);
                },
            });
            // Closing the window tears nothing down: registered, the last words are still written.
            schliesse = notizOeffnen(schluessel, speicher.current);
            setText(t);
        }, (e) => lebt && setFehler(String(e)));
        return () => {
            lebt = false;
            // Leaving the file must not lose what was typed during the pause.
            schliesse();
        };
    }, [api, vault, datei.kennung]);
    useEffect(() => {
        if (kachel?.bearbeitet === false)
            void speicher.current?.sofort();
    }, [kachel?.bearbeitet]);
    function eigeneFassung() {
        if (konflikt === null)
            return;
        bekannt.current = konflikt;
        setKonflikt(null);
        void speicher.current?.sofort();
    }
    /** Through the editor, so that Ctrl+Z brings the own text back. */
    function andereFassung() {
        if (konflikt === null)
            return;
        bekannt.current = konflikt;
        griff.current?.setzeText(konflikt);
        setKonflikt(null);
    }
    const name = nameVon(datei.pfad);
    const stamm = name.replace(/\.md$/i, "");
    return (_jsxs("article", { className: "explorer-md", "aria-label": name, children: [!kachel && (_jsxs("header", { className: "explorer-md-kopf", children: [benennt ? (_jsx(NameFeld, { bezeichnung: "Name der Datei", anfang: stamm, onAbbruch: () => setBenennt(false), onFertig: (n) => {
                            setBenennt(false);
                            if (n && n !== stamm)
                                onUmbenennen?.(n);
                        } })) : (_jsx("h2", { className: "explorer-md-name", children: _jsx("button", { type: "button", title: "Umbenennen", onClick: () => setBenennt(true), children: stamm }) })), text !== null && (_jsx("span", { className: zustand === "fehler" ? "klein fehler" : "klein gedaempft", role: "status", children: WORT[zustand] })), kopf] })), konflikt !== null ? (_jsxs("div", { className: "notiz-konflikt", role: "alert", "data-testid": "md-konflikt", children: [_jsx("p", { className: "klein", children: "Die Datei hat sich au\u00DFerhalb der App ge\u00E4ndert, etwa in Obsidian oder durch einen Sync. Es wurde nichts \u00FCberschrieben." }), _jsx("button", { onClick: eigeneFassung, children: "Meine Fassung behalten" }), _jsx("button", { onClick: andereFassung, children: "Andere Fassung laden" })] })) : (fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler }))), hinweis && (_jsx("p", { className: "klein fehler", role: "status", children: hinweis })), text !== null && (_jsx(Suspense, { fallback: null, children: _jsx(SeitenEditor, { anfang: text, eigeneId: datei.kennung, bereich: name, ziele: () => ziele, zieleStand: ziele, onLink: folge, bildLader: bildLader, onAendern: (t) => speicher.current?.aendern(t), onSpeichern: () => void speicher.current?.sofort(), bearbeitet: kachel?.bearbeitet, griff: griff }) })), !kachel && text !== null && (_jsxs("section", { className: "notiz-info-abschnitt explorer-md-zurueck", "aria-label": "Verlinkt von", children: [_jsx("h2", { children: "Verlinkt von" }), zurueck.length === 0 ? (_jsx("p", { className: "klein gedaempft", children: "Keine R\u00FCckverweise" })) : (_jsx("ul", { className: "notiz-info-links", children: zurueck.map((d) => (_jsx("li", { children: _jsxs("button", { type: "button", className: "notiz-info-link-knopf", "data-testid": "md-rueckverweis", onClick: () => onOeffne?.(d), children: [_jsx(Zeichen, { name: "notiz", groesse: 18 }), _jsx("span", { children: nameVon(d.pfad) })] }) }, d.kennung))) }))] }))] }));
}
