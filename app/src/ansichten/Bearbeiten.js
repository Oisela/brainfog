import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
/**
 * An inline field: Enter or leaving the field saves, Esc goes back to the old value. A short
 * flash says it was saved; an error stays visible until the next try.
 */
export function Bearbeitfeld({ wert, onSpeichern, art = "text", name, className, platzhalter, autoFokus, onEnde, }) {
    const [text, setText] = useState(wert);
    const [zustand, setZustand] = useState("ruhe");
    const [fehler, setFehler] = useState(null);
    useEffect(() => setText(wert), [wert]);
    async function speichere() {
        if (zustand === "speichert")
            return;
        if (text.trim() === wert.trim()) {
            if (!fehler)
                onEnde?.();
            return;
        }
        setZustand("speichert");
        try {
            await onSpeichern(text.trim());
            setFehler(null);
            setZustand("gespeichert");
            onEnde?.();
        }
        catch (e) {
            setFehler(String(e));
            setZustand("ruhe");
        }
    }
    return (_jsxs("span", { className: `bearbeitfeld ${className ?? ""}`, children: [_jsx("input", { type: art, value: text, "aria-label": name, "aria-invalid": fehler ? true : undefined, placeholder: platzhalter, autoFocus: autoFokus, className: zustand === "gespeichert" ? "bestaetigt" : undefined, onChange: (e) => {
                    setText(e.target.value);
                    setZustand("ruhe");
                }, onBlur: () => void speichere(), onKeyDown: (e) => {
                    if (e.key === "Enter") {
                        e.preventDefault();
                        void speichere();
                    }
                    else if (e.key === "Escape") {
                        e.preventDefault();
                        setText(wert);
                        setFehler(null);
                        onEnde?.();
                    }
                } }), zustand === "gespeichert" && (_jsx("span", { className: "klein erfolg", role: "status", children: "Gespeichert" })), fehler && (_jsx("span", { className: "klein fehler", role: "alert", children: fehler }))] }));
}
