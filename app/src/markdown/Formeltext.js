import { jsx as _jsx, Fragment as _Fragment } from "react/jsx-runtime";
import "katex/dist/katex.min.css";
import { formelTeile, renderFormel } from "./render";
/** One line with `$…$` as formulas, for titles and names. Everything else stays plain text. */
export function Formeltext({ text }) {
    return (_jsx(_Fragment, { children: formelTeile(text).map((t, i) => t.formel ? (
        // renderFormel escapes what it does not understand, as in reading text.
        _jsx("span", { dangerouslySetInnerHTML: { __html: renderFormel(t.wert, false) } }, i)) : (t.wert)) }));
}
