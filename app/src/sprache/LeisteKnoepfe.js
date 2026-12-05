import { jsx as _jsx, jsxs as _jsxs, Fragment as _Fragment } from "react/jsx-runtime";
import { useEffect, useSyncExternalStore } from "react";
import { SymbolBild } from "../design/SymbolBild";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { sprachAufnahme } from "./aufnahme";
import { SpracheFehler, useAufnahme } from "./DiktatKnopf";
import { neueLeiste } from "./leiste";
import { GESPRAECHSWEG_TITEL, gemerkterGespraechsweg, liveModus, tauriLiveApi } from "./live";
import { Meldung } from "./meldung";
import "./sprache.css";
import { MikrofonPegel } from "./MikrofonPegel";
export const leiste = neueLeiste({ api: tauriLiveApi, live: liveModus, aufnahme: sprachAufnahme, steuerung: freiSteuerung });
const useLive = () => useSyncExternalStore(liveModus.abonniere, liveModus.zustand, liveModus.zustand);
/** Left of the field, after dictation: the live mode (design v0.6.5 `leiste/`, only a symbol). */
export function LiveKnopf({ bereit }) {
    const live = useLive();
    const diktat = useAufnahme(sprachAufnahme).phase !== "ruhe";
    useEffect(() => leiste.zeige(), []);
    const weg = gemerkterGespraechsweg();
    const name = live.an ? "Live-Modus beenden" : `Live-Modus (${GESPRAECHSWEG_TITEL[weg]}): er hört immer zu`;
    return (_jsxs(_Fragment, { children: [_jsxs("button", { type: "button", className: "tutor-symbol live-knopf", "aria-label": name, title: name, "aria-pressed": live.an, disabled: !live.an && (diktat || (!bereit && weg === "kette")), onMouseDown: (e) => e.preventDefault(), onClick: () => void leiste.schalteLive(), children: [_jsx(SymbolBild, { name: "live" }), live.an && _jsx("span", { className: "live-punkt", "aria-hidden": "true", "data-testid": "live-punkt" })] }), _jsxs(Meldung, { children: [live.an && _jsx(MikrofonPegel, {}), live.teil && (_jsx("span", { className: "klein gedaempft diktat-vorschau", role: "status", "data-testid": "live-vorschau", children: live.teil })), live.hinweis && (_jsx("span", { className: "klein gedaempft", role: "status", "data-testid": "live-hinweis", children: live.hinweis })), live.fehler && _jsx(SpracheFehler, { text: live.fehler, onSchliessen: () => liveModus.vergissFehler() })] })] }));
}
/** Right of the field, before pause: reading aloud on or off; in the live mode always on. */
export function VorlesenKnopf() {
    const live = useLive();
    const z = useSyncExternalStore(leiste.abonniere, leiste.zustand, leiste.zustand);
    const an = z.vorlesen || live.an;
    const name = live.an ? "Vorlesen: im Live-Modus immer an" : an ? "Vorlesen aus" : "Vorlesen an";
    return (_jsxs(_Fragment, { children: [_jsx("button", { type: "button", className: "tutor-symbol", "aria-label": name, title: name, "aria-pressed": an, disabled: live.an, onMouseDown: (e) => e.preventDefault(), onClick: () => leiste.schalteVorlesen(), children: _jsx(SymbolBild, { name: an ? "vorlesen" : "vorlesen_aus" }) }), _jsx(Meldung, { children: z.fehler && _jsx(SpracheFehler, { text: z.fehler, onSchliessen: () => leiste.vergissFehler() }) })] }));
}
