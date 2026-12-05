import { jsx as _jsx } from "react/jsx-runtime";
import { useSyncExternalStore } from "react";
import { fuelle } from "../design/steckplatz";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { LiveKnopf, VorlesenKnopf } from "./LeisteKnoepfe";
// The buttons live in a file of their own: the column of a lesson shows them without filling the slots.
function LiveInDerLeiste() {
    const bereit = useSyncExternalStore(freiSteuerung.abonniere, () => !!freiSteuerung.zustand().stand?.bereit);
    return _jsx(LiveKnopf, { bereit: bereit });
}
fuelle("links", LiveInDerLeiste);
fuelle("rechts", VorlesenKnopf);
