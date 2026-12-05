import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { chatgptAbmelden, chatgptAnmelden, chatgptStand } from "../api";
import { Zeile } from "../einstellungen/Zeile";
const AB = { angemeldet: false, email: null };
/** Sign-in and sign-out for the ChatGPT subscription ("Sign in with ChatGPT"). */
export function ChatGptAnmeldung() {
    const [stand, setStand] = useState(null);
    const [laeuft, setLaeuft] = useState(false);
    const [fehler, setFehler] = useState(null);
    useEffect(() => {
        let aktiv = true;
        chatgptStand().then((s) => aktiv && setStand(s), (e) => {
            if (aktiv) {
                setStand(AB);
                setFehler(String(e));
            }
        });
        return () => {
            aktiv = false;
        };
    }, []);
    async function anmelden() {
        setLaeuft(true);
        setFehler(null);
        try {
            setStand(await chatgptAnmelden());
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    async function abmelden() {
        setLaeuft(true);
        setFehler(null);
        try {
            await chatgptAbmelden();
            setStand(AB);
        }
        catch (e) {
            setFehler(String(e));
        }
        finally {
            setLaeuft(false);
        }
    }
    return (_jsxs("section", { id: "e-chatgpt-abo", "aria-labelledby": "h-chatgpt-abo", children: [_jsx("h2", { id: "h-chatgpt-abo", children: "ChatGPT-Abo" }), _jsx(Zeile, { name: "Anmeldung", hilfe: "\u00DCber \u201ESign in with ChatGPT\u201C im Browser. Gilt f\u00FCr alle ChatGPT-Abo-Verbindungen auf diesem Ger\u00E4t.", children: stand === null ? (_jsx("span", { className: "gedaempft klein", children: "Stand wird gepr\u00FCft \u2026" })) : (_jsxs("span", { className: "zeile-knoepfe", children: [stand.angemeldet === true && (_jsx("span", { className: "status status-geloest", children: stand.email ? `Angemeldet als ${stand.email}` : "Angemeldet" })), stand.angemeldet === null && _jsx("span", { className: "gedaempft klein", children: "Anmeldung ungepr\u00FCft" }), stand.angemeldet !== true && (_jsx("button", { type: "button", disabled: laeuft, onClick: () => void anmelden(), children: "Mit ChatGPT anmelden" })), stand.angemeldet !== false && (_jsx("button", { type: "button", disabled: laeuft, onClick: () => void abmelden(), children: "Abmelden" })), laeuft && stand.angemeldet === false && _jsx("span", { className: "gedaempft klein", children: "Anmeldung im Browser \u2026" })] })) }), fehler && (_jsx("p", { className: "fehler klein", role: "alert", children: fehler }))] }));
}
