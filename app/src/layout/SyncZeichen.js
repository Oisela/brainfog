import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
import { useEffect, useState } from "react";
import { autoSyncStand, beiAutoSync } from "../api";
import { zeichenFuer } from "./syncZeichenText";
/** Quiet line at the foot of the sidebar: where the automatic sync stands. */
export function SyncZeichen({ schmal }) {
    const [stand, setStand] = useState(null);
    // Re-renders the "heute 08:12" of the last sync after midnight; once a minute is plenty.
    const [jetzt, setJetzt] = useState(() => new Date());
    useEffect(() => {
        let lebt = true;
        let aufhoeren = null;
        // Listen first, then ask: a state that comes in between is not lost.
        beiAutoSync((s) => lebt && setStand(s)).then((stop) => (lebt ? (aufhoeren = stop) : stop()), () => { });
        autoSyncStand().then((s) => lebt && s && setStand((alt) => alt ?? s), () => { });
        const uhr = window.setInterval(() => setJetzt(new Date()), 60_000);
        return () => {
            lebt = false;
            aufhoeren?.();
            window.clearInterval(uhr);
        };
    }, []);
    const z = zeichenFuer(stand, jetzt);
    if (!z)
        return null;
    return (_jsxs("p", { className: `sync-zeichen ${z.art}`, role: "status", "aria-label": schmal ? z.text : undefined, title: schmal ? `${z.text}. ${z.titel}` : z.titel, "data-testid": "sync-zeichen", children: [_jsx("span", { className: "sync-punkt", "aria-hidden": "true" }), !schmal && _jsx("span", { className: "sync-text", children: z.text })] }));
}
