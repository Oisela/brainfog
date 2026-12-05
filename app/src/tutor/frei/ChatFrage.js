import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useRef, useState, useSyncExternalStore } from "react";
import { protokolliere, tauriBrettApi, useVerlauf } from "../../brett/api";
import { falscheAntworten, offeneFrage } from "../../brett/block";
import { chat } from "../../brett/chat";
import { Text } from "../../brett/karten";
import { abonniereDran, planDran } from "../../brett/lektion";
/** The letter of each answer, as in the design (`rahmen.js::MC`); a question has 2–5 answers. */
const BUCHSTABEN = "ABCDE";
const spielt = () => chat.zustand().spielt !== null;
/**
 * Multiple-choice question from the whiteboard log, shown inline inside the tutor bar. A wrong answer
 * to a check question (0.7, A4) keeps it here without telling anything: the board rings where to look
 * (`nachsehen.platz.tsx`), and only the right answer (in a plan: not for a check question) or "Weiter" goes to the tutor. "Weiter" is the
 * one beside the field (`BrettAbspielen`), the question has none of its own (design). The wrong tries
 * come from the log, so they hold after a board switch or a restart. A check question waits until
 * the block before it is played, as in the design; a plan he proposes since takes its place.
 */
export function ChatFrage({ frage, onBeantwortet, onFehler }) {
    const [laeuft, setLaeuft] = useState(false);
    const gelesen = useVerlauf(frage.brett);
    // What the answer itself read is newer than the watch's last read, until the shell's "wb" comes.
    const [frisch, setFrisch] = useState([]);
    const daneben = [...new Set([...falscheAntworten(gelesen, frage.frage), ...falscheAntworten(frisch, frage.frage)])];
    const wartet = useSyncExternalStore(chat.abonniere, spielt) && frage.form === "kontrollfrage";
    // One thing in the tutor window (test Z2, Z-E3): his proposal is newer than the question.
    const vorschlag = useSyncExternalStore(abonniereDran, () => planDran(frage.brett) === "vorschlag");
    const wurzel = useRef(null);
    const waehle = async (gewaehlt) => {
        if (laeuft || daneben.includes(gewaehlt))
            return;
        setLaeuft(true);
        try {
            await protokolliere({ art: "wb_frage_beantwortet", brett: frage.brett, frage: frage.frage, gewaehlt });
            const verlauf = await tauriBrettApi.verlauf(frage.brett);
            const ereignis = [...verlauf]
                .reverse()
                .find((e) => e.art === "wb_frage_beantwortet" && e.frage === frage.frage && e.gewaehlt === gewaehlt);
            const richtig = ereignis?.richtig === true;
            if (!richtig && offeneFrage(verlauf)?.frage === frage.frage) {
                setFrisch(verlauf);
                return;
            }
            const option = frage.optionen[gewaehlt];
            chat.setze({ frage: null });
            onBeantwortet(option?.text ?? "", richtig, option?.erklaerung);
        }
        catch (f) {
            onFehler(String(f));
        }
        finally {
            setLaeuft(false);
        }
    };
    const beiTaste = (e) => {
        if (laeuft)
            return;
        const idx = e.key.length === 1 ? BUCHSTABEN.indexOf(e.key.toUpperCase()) : -1;
        if (idx >= 0 && !e.metaKey && !e.ctrlKey && !e.altKey) {
            if (idx < frage.optionen.length) {
                e.preventDefault();
                void waehle(idx);
            }
            return;
        }
        const richtung = e.key === "ArrowDown" || e.key === "ArrowRight" ? 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? -1 : 0;
        if (!richtung)
            return;
        const knoepfe = [...(wurzel.current?.querySelectorAll("button") ?? [])];
        if (!knoepfe.length)
            return;
        e.preventDefault();
        const jetzt = knoepfe.indexOf(document.activeElement);
        const naechster = jetzt < 0 ? (richtung > 0 ? 0 : knoepfe.length - 1) : (jetzt + richtung + knoepfe.length) % knoepfe.length;
        knoepfe[naechster]?.focus();
    };
    if (wartet || vorschlag)
        return null;
    return (_jsxs("div", { ref: wurzel, className: "chat-frage", "data-testid": "chat-frage", role: "group", "aria-label": frage.form === "kontrollfrage" ? "Kontrollfrage" : "Zwischenfrage", tabIndex: -1, onKeyDown: beiTaste, children: [frage.form === "kontrollfrage" && (_jsxs("p", { className: "chat-frage-kopf", children: [_jsx("span", { children: "Kontrollfrage" }), daneben.length > 0 && _jsxs("span", { children: [daneben.length, ". Versuch"] })] })), _jsx("p", { className: "chat-frage-text", children: _jsx(Text, { text: frage.text }) }), _jsx("div", { className: "chat-frage-optionen", children: frage.optionen.map((o, i) => (_jsxs("button", { type: "button", className: daneben.includes(i) ? "chat-frage-knopf falsch" : "chat-frage-knopf", disabled: laeuft || daneben.includes(i), onClick: () => void waehle(i), children: [_jsx("span", { className: "chat-frage-nr", children: BUCHSTABEN[i] }), " ", _jsx("span", { className: "chat-frage-antwort", children: _jsx(Text, { text: o.text }) }), daneben.includes(i) && _jsx("span", { className: "chat-frage-falsch", children: "\u2717" })] }, i))) }), daneben.length > 0 && (_jsx("p", { className: "chat-frage-hinweis", "aria-live": "polite", children: "Nicht ganz. Schau auf die markierte Stelle." }))] }));
}
