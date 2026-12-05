import { jsx as _jsx } from "react/jsx-runtime";
import { forwardRef, useEffect, useImperativeHandle, useRef, } from "react";
import { createPortal } from "react-dom";
const FOKUS_SELEKTOR = [
    "a[href]",
    "area[href]",
    "input:not([disabled]):not([type='hidden'])",
    "select:not([disabled])",
    "textarea:not([disabled])",
    "button:not([disabled])",
    "iframe",
    "object",
    "embed",
    "[tabindex]:not([tabindex='-1'])",
    "[contenteditable]:not([contenteditable='false'])",
].join(", ");
const stapel = [];
/** Topmost open dialog element, or null if no dialog is open. */
export function obersterDialog() {
    return stapel[stapel.length - 1] ?? null;
}
function focusableElements(container) {
    return Array.from(container.querySelectorAll(FOKUS_SELEKTOR)).filter((el) => {
        if (el.closest("[hidden], [aria-hidden='true']"))
            return false;
        const style = window.getComputedStyle(el);
        return style.display !== "none" && style.visibility !== "hidden";
    });
}
/**
 * Standard modal dialog component (REGELN.md, D14, D16):
 * - Traps Tab navigation inside the topmost open dialog
 * - Intercepts Esc in the capture phase to close without triggering background shortcuts
 * - Returns focus to the opener (or fallback) on close/unmount
 * - Provides role="dialog", aria-modal="true", and aria-label / aria-labelledby
 */
export const Dialog = forwardRef(function Dialog({ onSchliessen, label, schliessenBeiEsc = true, schleier = true, schleierKlasse, fokusAuf, fallbackFokus, fangTasten = false, portal = false, versteckt = false, className, role = "dialog", children, ...rest }, ref) {
    const aktivBeimRendern = typeof document !== "undefined" ? document.activeElement : null;
    const ausloeserRef = useRef(aktivBeimRendern instanceof HTMLElement && aktivBeimRendern !== document.body
        ? aktivBeimRendern
        : null);
    const dialogRef = useRef(null);
    useImperativeHandle(ref, () => dialogRef.current);
    const schliessenRef = useRef(onSchliessen);
    schliessenRef.current = onSchliessen;
    const fokusAufRef = useRef(fokusAuf);
    fokusAufRef.current = fokusAuf;
    const fallbackFokusRef = useRef(fallbackFokus);
    fallbackFokusRef.current = fallbackFokus;
    const schliessenBeiEscRef = useRef(schliessenBeiEsc);
    schliessenBeiEscRef.current = schliessenBeiEsc;
    useEffect(() => {
        const container = dialogRef.current;
        if (!container)
            return;
        stapel.push(container);
        // React's autoFocus sets no attribute, it focuses on mount: a field that asked for it keeps the focus.
        const drin = container.contains(document.activeElement) ? document.activeElement : null;
        const ziel = fokusAufRef.current?.current ??
            drin ??
            container.querySelector("[autofocus]") ??
            focusableElements(container)[0] ??
            container;
        ziel?.focus();
        return () => {
            const idx = stapel.lastIndexOf(container);
            if (idx !== -1)
                stapel.splice(idx, 1);
            const vorher = ausloeserRef.current;
            if (vorher && vorher.isConnected && !container.contains(vorher) && typeof vorher.focus === "function") {
                vorher.focus();
            }
            else if (fallbackFokusRef.current) {
                const fb = fallbackFokusRef.current();
                if (fb && fb.isConnected && typeof fb.focus === "function") {
                    fb.focus();
                }
            }
        };
    }, []);
    // Window key listener: capture phase prevents background handlers from consuming Esc or keys.
    useEffect(() => {
        function onKey(e) {
            const container = dialogRef.current;
            if (!container || e.defaultPrevented || stapel[stapel.length - 1] !== container)
                return;
            if (container.closest("[hidden]"))
                return;
            if (fangTasten) {
                const insideInteractive = container.contains(e.target) &&
                    (e.target.tagName === "BUTTON" ||
                        e.target.tagName === "INPUT" ||
                        e.target.tagName === "TEXTAREA" ||
                        e.target.tagName === "A");
                const aufKnopf = insideInteractive && (e.key === "Enter" || e.key === " ");
                e.stopPropagation();
                if (aufKnopf)
                    return;
                e.preventDefault();
            }
            if (e.key === "Escape") {
                const esc = schliessenBeiEscRef.current;
                const darfSchliessen = typeof esc === "function" ? esc(e) : esc !== false;
                if (!darfSchliessen)
                    return;
                e.preventDefault();
                e.stopPropagation();
                schliessenRef.current?.();
            }
            else if (e.key === "Tab") {
                const focusables = focusableElements(container);
                if (focusables.length === 0) {
                    e.preventDefault();
                    container.focus();
                    return;
                }
                const first = focusables[0];
                const last = focusables[focusables.length - 1];
                const active = document.activeElement;
                if (e.shiftKey) {
                    if (active === first || !container.contains(active)) {
                        e.preventDefault();
                        last.focus();
                    }
                }
                else {
                    if (active === last || !container.contains(active)) {
                        e.preventDefault();
                        first.focus();
                    }
                }
            }
        }
        window.addEventListener("keydown", onKey, true);
        return () => window.removeEventListener("keydown", onKey, true);
    }, [fangTasten]);
    const dialogElement = (_jsx("div", { ref: dialogRef, role: role, "aria-modal": "true", "aria-label": label, className: schleier ? (className ? `dialog ${className}` : "dialog") : className, tabIndex: -1, hidden: !schleier && versteckt, ...rest, children: children }));
    const view = schleier ? (_jsx("div", { className: schleierKlasse ? `dialog-schleier ${schleierKlasse}` : "dialog-schleier", "data-testid": "dialog-schleier", hidden: versteckt, onMouseDown: (e) => {
            if (e.target === e.currentTarget) {
                schliessenRef.current?.();
            }
        }, children: dialogElement })) : (dialogElement);
    return portal ? createPortal(view, document.body) : view;
});
