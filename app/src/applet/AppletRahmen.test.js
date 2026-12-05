import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
// A shown tafel takes the focus once and hands Esc and Alt+T back to the app (WHITEBOARD-1, point 8).
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AppletRahmen, BEREIT_FRIST_MS, PULS_FRIST_MS } from "./AppletRahmen";
import { imVerstecktenRahmen } from "./selbsttest";
import { acquireWebglSlot, WEBGL_LIMIT } from "./webgl";
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const tafel = {
    meta: { key: "01JC8Z5Q6V3T9X0M2K4N7R8S1A", titel: "T", version: 1, protokoll: 1, parameter: {}, presets: {}, messgroessen: {} },
    codeUrl: "",
    html: "<p>x</p>",
    daten: null,
};
describe("AppletRahmen mit einer Tafel", () => {
    let ziel;
    let root;
    let tasten;
    const merke = (e) => void tasten.push(e);
    // happy-dom loads no iframe page: a stand-in window the bridge can post to and accept from.
    const rahmenFenster = { postMessage() { } };
    const echt = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, "contentWindow");
    beforeEach(async () => {
        Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", { configurable: true, get: () => rahmenFenster });
        tasten = [];
        window.addEventListener("keydown", merke);
        ziel = document.createElement("div");
        document.body.appendChild(ziel);
        root = createRoot(ziel);
        await act(async () => root.render(_jsx(AppletRahmen, { applet: tafel, farbschema: "hell" })));
    });
    afterEach(() => {
        if (echt)
            Object.defineProperty(HTMLIFrameElement.prototype, "contentWindow", echt);
        else
            delete HTMLIFrameElement.prototype.contentWindow;
        window.removeEventListener("keydown", merke);
        act(() => root.unmount());
        ziel.remove();
    });
    const iframe = () => ziel.querySelector("iframe");
    const vomRahmen = (data) => act(() => {
        window.dispatchEvent(new MessageEvent("message", { origin: "null", source: rahmenFenster, data: { protokoll: 1, ...data } }));
    });
    const bereit = () => vomRahmen({ typ: "bereit", key: tafel.meta.key, version: 1, parameter: [], presets: [], messgroessen: [] });
    it("limits permissions across mounted frames and returns them when the frames close", () => {
        const tiles = Array.from({ length: WEBGL_LIMIT + 2 }, (_, index) => (_jsx(AppletRahmen, { applet: tafel, farbschema: "hell" }, index)));
        for (let round = 0; round < 3; round++) {
            act(() => root.render(tiles));
            const frames = [...ziel.querySelectorAll("iframe")];
            expect(frames).toHaveLength(tiles.length);
            const permits = frames.filter((frame) => JSON.parse(decodeURIComponent(new URL(frame.src).hash.slice(1))).webgl);
            expect(permits).toHaveLength(WEBGL_LIMIT);
            act(() => root.render(null));
            expect(ziel.querySelector("iframe")).toBeNull();
        }
    });
    it("shares the same WebGL limit with the applet self-test and frees its slot on failure", async () => {
        const occupied = Array.from({ length: WEBGL_LIMIT - 2 }, acquireWebglSlot);
        try {
            const result = imVerstecktenRahmen(tafel, async () => { throw new Error("test"); });
            const frame = document.querySelector('iframe[aria-hidden="true"]');
            const permit = JSON.parse(decodeURIComponent(new URL(frame.src).hash.slice(1))).webgl;
            const extra = acquireWebglSlot();
            extra?.();
            frame.dispatchEvent(new Event("load"));
            await expect(result).rejects.toThrow("test");
            expect(permit).toBe(true);
            expect(extra).toBeNull();
            expect(frame.isConnected).toBe(false);
            const available = Array.from({ length: 2 }, acquireWebglSlot);
            available.forEach((release) => release?.());
            expect(available.filter(Boolean)).toHaveLength(1);
        }
        finally {
            occupied.forEach((release) => release?.());
        }
    });
    it("nimmt beim ersten bereit den Fokus, beim wiederholten (Farbschema) nicht", () => {
        bereit();
        expect(document.activeElement).toBe(iframe());
        iframe().blur();
        bereit();
        expect(document.activeElement).not.toBe(iframe());
    });
    it("gibt Esc und Alt+T als Taste in der App weiter, sonst nichts", () => {
        vomRahmen({ typ: "taste", taste: "Escape" });
        vomRahmen({ typ: "taste", taste: "Alt+T" });
        vomRahmen({ typ: "taste", taste: "Enter" });
        expect(tasten.map((e) => [e.key, e.altKey])).toEqual([
            ["Escape", false],
            ["t", true],
        ]);
        // From inside the frame, so the window's Esc closes the side the tafel is in.
        expect(ziel.contains(tasten[0].target)).toBe(true);
    });
    it("nimmt keine Taste von einem fremden Fenster an", () => {
        act(() => {
            window.dispatchEvent(new MessageEvent("message", { origin: "null", source: window, data: { protokoll: 1, typ: "taste", taste: "Escape" } }));
        });
        expect(tasten).toHaveLength(0);
    });
    it("wiederholt init nach load bis bereit kommt und zeigt sonst den Fehler sichtbar (0.7, Z5-A)", async () => {
        vi.useFakeTimers();
        const post = vi.spyOn(rahmenFenster, "postMessage");
        try {
            await act(async () => root.render(_jsx(AppletRahmen, { applet: { ...tafel, meta: { ...tafel.meta, key: "T3" } }, farbschema: "hell" })));
            act(() => {
                iframe().dispatchEvent(new Event("load"));
            });
            const erste = post.mock.calls.length;
            expect(erste).toBeGreaterThanOrEqual(1);
            // A late script listener that missed the first init gets a retry before timeout.
            act(() => {
                vi.advanceTimersByTime(600);
            });
            expect(post.mock.calls.length).toBeGreaterThan(erste);
            bereit();
            const nachBereit = post.mock.calls.length;
            act(() => {
                vi.advanceTimersByTime(1000);
            });
            expect(post.mock.calls.length).toBe(nachBereit);
            expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-zustand")).toBe("bereit");
        }
        finally {
            post.mockRestore();
            vi.useRealTimers();
        }
    });
    it("meldet nach Fristablauf data-zustand=fehlt mit Hinweistext für Tafeln", async () => {
        vi.useFakeTimers();
        try {
            await act(async () => root.render(_jsx(AppletRahmen, { applet: { ...tafel, meta: { ...tafel.meta, key: "T2" } }, farbschema: "hell" })));
            act(() => {
                vi.advanceTimersByTime(BEREIT_FRIST_MS + 10);
            });
            expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-zustand")).toBe("fehlt");
            expect(ziel.querySelector(".applet-rahmen-hinweis")?.textContent).toContain("antwortet nicht");
        }
        finally {
            vi.useRealTimers();
        }
    });
    // Test point 8 (0.8.9, H2): a tile that stops pulsing is taken out; the app goes on.
    it("nimmt eine Erklärkachel heraus, deren Puls ausbleibt, und startet sie auf Wunsch neu", async () => {
        vi.useFakeTimers();
        try {
            await act(async () => root.render(_jsx(AppletRahmen, { applet: { ...tafel, geruest: true }, farbschema: "hell" })));
            bereit();
            const rahmen = () => ziel.querySelector(".applet-rahmen");
            for (let i = 0; i < 10; i++) {
                vomRahmen({ typ: "puls" });
                act(() => void vi.advanceTimersByTime(500));
            }
            expect(rahmen().getAttribute("data-zustand")).toBe("bereit");
            act(() => void vi.advanceTimersByTime(PULS_FRIST_MS + 600));
            expect(rahmen().getAttribute("data-zustand")).toBe("angehalten");
            expect(ziel.querySelector("iframe")).toBeNull();
            expect(rahmen().textContent).toContain("Diese Kachel rechnet zu lange und ist angehalten");
            const knopf = [...ziel.querySelectorAll("button")].find((b) => b.textContent === "Neu starten");
            act(() => knopf.click());
            expect(ziel.querySelector("iframe")).not.toBeNull();
            expect(rahmen().getAttribute("data-zustand")).toBe("laedt");
            // The restarted tile gets a fresh bridge: its bereit is heard again.
            bereit();
            expect(rahmen().getAttribute("data-zustand")).toBe("bereit");
        }
        finally {
            vi.useRealTimers();
        }
    });
    it("lässt eine Kachel angehalten, die vor bereit hängt, statt sie nach der Frist neu einzuhängen", async () => {
        vi.useFakeTimers();
        try {
            const keinApplet = vi.fn();
            await act(async () => root.render(_jsx(AppletRahmen, { applet: { ...tafel, meta: { ...tafel.meta, key: "T5" }, geruest: true }, farbschema: "hell", onKeinApplet: keinApplet })));
            vomRahmen({ typ: "puls" });
            act(() => void vi.advanceTimersByTime(BEREIT_FRIST_MS + 10));
            expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-zustand")).toBe("angehalten");
            expect(ziel.querySelector("iframe")).toBeNull();
            expect(keinApplet).not.toHaveBeenCalled();
        }
        finally {
            vi.useRealTimers();
        }
    });
    it("wacht nicht über eine Tafel, die nie pulst", async () => {
        vi.useFakeTimers();
        try {
            await act(async () => root.render(_jsx(AppletRahmen, { applet: { ...tafel, meta: { ...tafel.meta, key: "T4" } }, farbschema: "hell" })));
            bereit();
            act(() => void vi.advanceTimersByTime(PULS_FRIST_MS * 3));
            expect(ziel.querySelector(".applet-rahmen")?.getAttribute("data-zustand")).toBe("bereit");
        }
        finally {
            vi.useRealTimers();
        }
    });
    it("sagt dem bereiten Rahmen, ob die Kachel zu sehen ist (AP1)", async () => {
        let melde = () => { };
        const trenne = vi.fn();
        vi.stubGlobal("IntersectionObserver", class {
            constructor(cb) {
                melde = cb;
            }
            observe() { }
            disconnect = trenne;
        });
        const post = vi.spyOn(rahmenFenster, "postMessage");
        try {
            await act(async () => root.render(_jsx(AppletRahmen, { applet: { ...tafel, meta: { ...tafel.meta, key: "T6" } }, farbschema: "hell" })));
            bereit();
            act(() => melde([{ isIntersecting: false }]));
            act(() => melde([{ isIntersecting: true }]));
            const sichtbar = post.mock.calls.map(([n]) => n).filter((n) => n.typ === "sichtbar");
            expect(sichtbar.map((n) => n.aktiv)).toEqual([false, true]);
            act(() => root.render(_jsx("p", {})));
            expect(trenne).toHaveBeenCalled();
        }
        finally {
            post.mockRestore();
            vi.unstubAllGlobals();
        }
    });
});
