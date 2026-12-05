import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useMemo, useRef, useState } from "react";
import { BildKontext } from "../bild/BildDialog";
import { Markdown } from "../markdown/Markdown";
import { meldeOffeneDatei } from "../tutor/frei/api";
import { bildLaderFuerVault } from "./MdDatei";
const nameVon = (pfad) => pfad.slice(pfad.lastIndexOf("/") + 1);
/**
 * Read-only view of a lesson file in the Explorer (`datei.art === "lektion"`, 0.6 N5):
 * title above, prepared Markdown below (without YAML frontmatter, solutions or checked boxes).
 * Falls back to the plain editor if the file has no valid lesson header, never when kept back
 * for an exam.
 */
export function LektionDatei({ api, vault, datei, dateien = [], onFehltKopf, }) {
    const [inhalt, setInhalt] = useState(null);
    const [fehler, setFehler] = useState(null);
    const bildLader = useMemo(() => bildLaderFuerVault(api, vault, dateien), [api, vault, dateien]);
    const fehltKopfRef = useRef(onFehltKopf);
    fehltKopfRef.current = onFehltKopf;
    useEffect(() => {
        meldeOffeneDatei(datei.kennung);
        return () => meldeOffeneDatei(null);
    }, [datei.kennung]);
    useEffect(() => {
        let lebt = true;
        setInhalt(null);
        setFehler(null);
        api.lektion(vault, datei.kennung).then((res) => lebt && setInhalt(res), (e) => {
            if (!lebt)
                return;
            const msg = String(e);
            if (msg.includes("Lektions-Kopf")) {
                fehltKopfRef.current();
                return;
            }
            setFehler(msg);
        });
        return () => {
            lebt = false;
        };
    }, [api, vault, datei.kennung]);
    const stamm = nameVon(datei.pfad).replace(/\.md$/i, "");
    return (_jsxs("article", { className: "explorer-md", "aria-label": inhalt?.titel ?? stamm, children: [_jsx("header", { className: "explorer-md-kopf", children: _jsx("h2", { className: "explorer-md-name", children: inhalt?.titel ?? stamm }) }), fehler && (_jsx("p", { className: "fehler", role: "alert", children: fehler })), inhalt && (_jsx(BildKontext.Provider, { value: bildLader, children: _jsx(Markdown, { text: inhalt.text }) }))] }));
}
