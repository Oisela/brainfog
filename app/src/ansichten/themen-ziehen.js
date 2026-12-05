import { useEffect, useRef, useState } from "react";
/** The drop place under the pointer: a chapter tab, a row (upper or lower half), or the list. */
export function abwurfBei(el, y, kapitelJetzt) {
    const reiter = el?.closest("[data-reiter]")?.dataset.reiter;
    if (reiter)
        return { kapitel: reiter, vor: null };
    const zeile = el?.closest("[data-thema]");
    if (zeile) {
        const r = zeile.getBoundingClientRect();
        const ziel = y > r.top + r.height / 2 ? zeile.nextElementSibling : zeile;
        return { kapitel: kapitelJetzt, vor: ziel?.dataset.thema ?? null };
    }
    return el?.closest(".themen-liste") ? { kapitel: kapitelJetzt, vor: null } : null;
}
/**
 * Dragging a topic by its handle. Esc cancels; `onAbwurf` runs only when the pointer is released
 * over a place. The handle captures the pointer, so leaving it on the way loses nothing.
 */
export function useThemenZiehen(kapitelJetzt, onAbwurf) {
    const [zieht, setZieht] = useState(null);
    const [abwurf, setAbwurf] = useState(null);
    const stand = useRef(null);
    function ende() {
        stand.current = null;
        setZieht(null);
        setAbwurf(null);
    }
    useEffect(() => {
        if (!zieht)
            return;
        function onTaste(e) {
            if (e.key !== "Escape")
                return;
            e.preventDefault();
            e.stopPropagation();
            ende();
        }
        window.addEventListener("keydown", onTaste, true);
        return () => window.removeEventListener("keydown", onTaste, true);
    }, [zieht]);
    const griff = (thema) => ({
        onPointerDown(e) {
            if (e.button !== 0)
                return;
            e.preventDefault();
            e.currentTarget.setPointerCapture?.(e.pointerId);
            stand.current = { thema, abwurf: null };
            setZieht(thema);
        },
        onPointerMove(e) {
            if (!stand.current)
                return;
            const a = abwurfBei(document.elementFromPoint(e.clientX, e.clientY), e.clientY, kapitelJetzt);
            stand.current.abwurf = a;
            setAbwurf(a);
        },
        onPointerUp() {
            const s = stand.current;
            ende();
            if (s?.abwurf)
                onAbwurf(s.thema, s.abwurf);
        },
        onPointerCancel: ende,
    });
    return { griff, zieht, abwurf };
}
