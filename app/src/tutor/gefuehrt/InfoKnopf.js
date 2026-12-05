import { jsx as _jsx } from "react/jsx-runtime";
import { Hilfe } from "../../design/Hilfe";
/** A quiet "i" that says what something means, for those who ask; no tour. */
export function InfoKnopf({ name, text }) {
    return _jsx(Hilfe, { name: name, frage: `Was heißt „${name}“?`, text: text });
}
