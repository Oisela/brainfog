import { Fragment as _Fragment, jsx as _jsx } from "react/jsx-runtime";
import { createContext, useContext } from "react";
import { createPortal } from "react-dom";
const Platz = createContext(null);
/** A bar gives its notices a place of their own (test 29. 11.: in the row they moved the buttons). */
export const MeldungsPlatz = Platz.Provider;
/** What the voice says about itself: in the bar's place when there is one, else beside the button. */
export function Meldung({ children }) {
    const platz = useContext(Platz);
    return platz ? createPortal(children, platz) : _jsx(_Fragment, { children: children });
}
