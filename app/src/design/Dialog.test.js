import { jsx as _jsx, jsxs as _jsxs } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dialog, obersterDialog } from "./Dialog";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
describe("Dialog", () => {
    let box;
    let root;
    beforeEach(() => {
        box = document.createElement("div");
        document.body.appendChild(box);
        root = createRoot(box);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        box.remove();
    });
    async function zeige(ui) {
        await act(async () => root.render(ui));
    }
    function taste(taste, init = {}) {
        const e = new KeyboardEvent("keydown", { key: taste, bubbles: true, cancelable: true, ...init });
        window.dispatchEvent(e);
        return e;
    }
    it("renders with role='dialog', aria-modal='true', and aria-label", async () => {
        await zeige(_jsx(Dialog, { label: "Bildvorschau", schleier: false, children: _jsx("p", { children: "Bild" }) }));
        const dialog = box.querySelector('[role="dialog"]');
        expect(dialog.getAttribute("aria-modal")).toBe("true");
        expect(dialog.getAttribute("aria-label")).toBe("Bildvorschau");
    });
    it("focuses the first focusable element automatically", async () => {
        await zeige(_jsxs(Dialog, { label: "Fokus-Test", children: [_jsx("button", { type: "button", className: "erster", children: "Erster" }), _jsx("button", { type: "button", className: "zweiter", children: "Zweiter" })] }));
        expect(document.activeElement?.className).toBe("erster");
    });
    it("respects fokusAuf and does not steal focus on re-render", async () => {
        function App({ zaehler }) {
            const feldRef = useRef(null);
            return (_jsxs(Dialog, { label: "Fokus-Test", fokusAuf: feldRef, fallbackFokus: () => document.body, children: [_jsxs("button", { type: "button", className: "erster", children: ["Erster ", zaehler] }), _jsx("input", { ref: feldRef, className: "feld" })] }));
        }
        await zeige(_jsx(App, { zaehler: 1 }));
        expect(document.activeElement?.className).toBe("feld");
        const erster = box.querySelector(".erster");
        erster.focus();
        expect(document.activeElement).toBe(erster);
        await zeige(_jsx(App, { zaehler: 2 }));
        expect(document.activeElement).toBe(erster);
    });
    it("traps focus with Tab and Shift+Tab and skips hidden elements", async () => {
        await zeige(_jsxs(Dialog, { label: "Falle", children: [_jsx("button", { type: "button", className: "k1", children: "Eins" }), _jsx("button", { type: "button", hidden: true, className: "versteckt-attr", children: "Weg 1" }), _jsx("div", { hidden: true, children: _jsx("button", { type: "button", className: "versteckt-eltern", children: "Weg 2" }) }), _jsx("button", { type: "button", style: { display: "none" }, className: "versteckt-css", children: "Weg 3" }), _jsx("button", { type: "button", className: "k2", children: "Zwei" })] }));
        const k1 = box.querySelector(".k1");
        const k2 = box.querySelector(".k2");
        k2.focus();
        expect(document.activeElement).toBe(k2);
        // Tab on last wraps to first
        const tabEv = taste("Tab");
        expect(tabEv.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(k1);
        // Shift+Tab on first wraps to last
        const shiftTabEv = taste("Tab", { shiftKey: true });
        expect(shiftTabEv.defaultPrevented).toBe(true);
        expect(document.activeElement).toBe(k2);
    });
    it("closes on Escape and stops event propagation", async () => {
        const onSchliessen = vi.fn();
        const untere = vi.fn();
        window.addEventListener("keydown", untere);
        try {
            await zeige(_jsx(Dialog, { label: "Esc-Test", onSchliessen: onSchliessen, children: _jsx("button", { type: "button", children: "Knopf" }) }));
            const ev = taste("Escape");
            expect(onSchliessen).toHaveBeenCalledTimes(1);
            expect(ev.defaultPrevented).toBe(true);
            // Background listeners on window must not see this Esc
            expect(untere).not.toHaveBeenCalled();
        }
        finally {
            window.removeEventListener("keydown", untere);
        }
    });
    it("ignores Escape when defaultPrevented is already set (e.g. dictation cancel)", async () => {
        const onSchliessen = vi.fn();
        const diktatStopp = (e) => {
            if (e.key === "Escape")
                e.preventDefault();
        };
        window.addEventListener("keydown", diktatStopp, true);
        try {
            await zeige(_jsx(Dialog, { label: "Diktat-Test", onSchliessen: onSchliessen, children: _jsx("button", { type: "button", children: "Knopf" }) }));
            const ev = taste("Escape");
            expect(ev.defaultPrevented).toBe(true);
            expect(onSchliessen).not.toHaveBeenCalled();
        }
        finally {
            window.removeEventListener("keydown", diktatStopp, true);
        }
    });
    it("does not close on Escape if schliessenBeiEsc is false or predicate returns false", async () => {
        const onSchliessen = vi.fn();
        await zeige(_jsx(Dialog, { label: "Sperre", onSchliessen: onSchliessen, schliessenBeiEsc: false, children: _jsx("p", { children: "Bleibt offen" }) }));
        taste("Escape");
        expect(onSchliessen).not.toHaveBeenCalled();
    });
    it("lets only the topmost dialog handle Escape and Tab when stacked", async () => {
        const schliesseUnten = vi.fn();
        const schliesseOben = vi.fn();
        function StapelApp() {
            const [obenOffen, setObenOffen] = useState(true);
            return (_jsxs("div", { children: [_jsxs(Dialog, { label: "Unten", onSchliessen: schliesseUnten, children: [_jsx("button", { type: "button", className: "unten-1", children: "U1" }), _jsx("button", { type: "button", className: "unten-2", children: "U2" })] }), obenOffen && (_jsxs(Dialog, { label: "Oben", onSchliessen: () => {
                            schliesseOben();
                            setObenOffen(false);
                        }, children: [_jsx("button", { type: "button", className: "oben-1", children: "O1" }), _jsx("button", { type: "button", className: "oben-2", children: "O2" })] }))] }));
        }
        await zeige(_jsx(StapelApp, {}));
        const dialogs = box.querySelectorAll('[role="dialog"]');
        expect(obersterDialog()).toBe(dialogs[1]);
        const o1 = box.querySelector(".oben-1");
        const o2 = box.querySelector(".oben-2");
        expect(document.activeElement).toBe(o1);
        o2.focus();
        taste("Tab");
        expect(document.activeElement).toBe(o1);
        await act(async () => {
            taste("Escape");
        });
        expect(schliesseOben).toHaveBeenCalledTimes(1);
        expect(schliesseUnten).not.toHaveBeenCalled();
        expect(obersterDialog()).toBe(dialogs[0]);
        // Now the bottom dialog is on top and handles Escape
        await act(async () => {
            taste("Escape");
        });
        expect(schliesseUnten).toHaveBeenCalledTimes(1);
    });
    it("restores focus to previously active element on close/unmount", async () => {
        const ausloeser = document.createElement("button");
        ausloeser.className = "ausloeser";
        document.body.appendChild(ausloeser);
        ausloeser.focus();
        expect(document.activeElement).toBe(ausloeser);
        function TestApp() {
            const [offen, setOffen] = useState(true);
            return (_jsx("div", { children: offen && (_jsx(Dialog, { label: "Weg", onSchliessen: () => setOffen(false), children: _jsx("button", { type: "button", className: "drinnen", children: "Innen" }) })) }));
        }
        await zeige(_jsx(TestApp, {}));
        expect(document.activeElement?.className).toBe("drinnen");
        await act(async () => {
            taste("Escape");
        });
        expect(document.activeElement).toBe(ausloeser);
        ausloeser.remove();
    });
    it("restores focus to opener even when a child has autoFocus", async () => {
        const ausloeser = document.createElement("button");
        ausloeser.className = "ausloeser-af";
        document.body.appendChild(ausloeser);
        ausloeser.focus();
        expect(document.activeElement).toBe(ausloeser);
        function TestApp() {
            const [offen, setOffen] = useState(true);
            return (_jsx("div", { children: offen && (_jsx(Dialog, { label: "Autofocus", onSchliessen: () => setOffen(false), children: _jsx("input", { autoFocus: true, className: "drinnen-af" }) })) }));
        }
        await zeige(_jsx(TestApp, {}));
        expect(document.activeElement?.className).toBe("drinnen-af");
        await act(async () => {
            taste("Escape");
        });
        expect(document.activeElement).toBe(ausloeser);
        ausloeser.remove();
    });
    it("falls back to fallbackFokus if opener element was detached", async () => {
        const ausloeser = document.createElement("button");
        document.body.appendChild(ausloeser);
        ausloeser.focus();
        const fallback = document.createElement("button");
        fallback.className = "fallback-ziel";
        document.body.appendChild(fallback);
        function TestApp() {
            const [offen, setOffen] = useState(true);
            return (_jsx("div", { children: offen && (_jsx(Dialog, { label: "Fallback", onSchliessen: () => setOffen(false), fallbackFokus: () => fallback, children: _jsx("button", { type: "button", className: "drinnen", children: "Innen" }) })) }));
        }
        await zeige(_jsx(TestApp, {}));
        ausloeser.remove(); // Opener detached
        await act(async () => {
            taste("Escape");
        });
        expect(document.activeElement).toBe(fallback);
        fallback.remove();
    });
    it("closes on backdrop mousedown, but not on clicks inside dialog", async () => {
        const onSchliessen = vi.fn();
        await zeige(_jsx(Dialog, { label: "Klick-Test", onSchliessen: onSchliessen, children: _jsx("button", { type: "button", className: "innen-knopf", children: "Innen" }) }));
        const schleier = box.querySelector(".dialog-schleier");
        const dialog = box.querySelector(".dialog");
        // Clicking inside dialog must not trigger close
        dialog.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        expect(onSchliessen).not.toHaveBeenCalled();
        // Clicking the backdrop triggers close
        schleier.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
        expect(onSchliessen).toHaveBeenCalledTimes(1);
    });
    it("renders into document.body when portal is true", async () => {
        await zeige(_jsx(Dialog, { portal: true, label: "Portal-Test", children: _jsx("p", { children: "Im Body" }) }));
        expect(box.querySelector(".dialog")).toBeNull();
        const imBody = document.body.querySelector(".dialog");
        expect(imBody).not.toBeNull();
        expect(imBody?.textContent).toContain("Im Body");
    });
    it("stops all keys from bleeding through when fangTasten is true", async () => {
        const hintergrundTaste = vi.fn();
        window.addEventListener("keydown", hintergrundTaste);
        try {
            await zeige(_jsx(Dialog, { label: "Fang-Test", fangTasten: true, children: _jsx("button", { type: "button", children: "Knopf" }) }));
            taste("b");
            taste("Enter");
            taste(" ");
            expect(hintergrundTaste).not.toHaveBeenCalled();
        }
        finally {
            window.removeEventListener("keydown", hintergrundTaste);
        }
    });
    it("ignores keys when inside a hidden container", async () => {
        const onSchliessen = vi.fn();
        await zeige(_jsx("div", { hidden: true, children: _jsx(Dialog, { label: "Versteckt", onSchliessen: onSchliessen, children: _jsx("button", { type: "button", children: "Innen" }) }) }));
        const esc = taste("Escape");
        expect(onSchliessen).not.toHaveBeenCalled();
        expect(esc.defaultPrevented).toBe(false);
        const tab = taste("Tab");
        expect(tab.defaultPrevented).toBe(false);
    });
});
