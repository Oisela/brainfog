import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SchrittBlock, Spieler } from "../lernen/Spieler";
import { Steuerung } from "../lernen/steuerung";
import { fakeKern, schritt, stand } from "../lernen/testdaten";
import { Markdown } from "../markdown/Markdown";
import { BildKontext } from "./BildDialog";
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" stroke="currentColor"><rect width="4" height="4"/></svg>';
function fakeLader(dateien) {
    return vi.fn(async (pfad) => {
        const inhalt = dateien[pfad];
        if (inhalt === undefined)
            throw new Error("Bild `" + pfad + "`: die Datei gibt es im Vault nicht");
        return new TextEncoder().encode(inhalt).buffer;
    });
}
let aufraeumen = null;
afterEach(() => {
    aufraeumen?.();
    aufraeumen = null;
});
async function zeige(el, lader) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(_jsx(BildKontext.Provider, { value: lader, children: el })));
    // Let the loader's promise settle and React re-render.
    await act(async () => {
        for (let i = 0; i < 5; i++)
            await Promise.resolve();
    });
    aufraeumen = () => {
        act(() => root.unmount());
        wurzel.remove();
    };
    return wurzel;
}
function taste(key) {
    const e = new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
    act(() => {
        document.body.dispatchEvent(e);
    });
    return e;
}
describe("images in a step", () => {
    it("shows the image with its caption, at most the column wide", async () => {
        const lader = fakeLader({ "anhang/gitter.svg": SVG });
        const w = await zeige(_jsx(SchrittBlock, { s: schritt({ bilder: [{ pfad: "anhang/gitter.svg", text: "Gitter + Basis = **Kristall**." }] }), aktuell: true, onErklaerung: () => { } }), lader);
        expect(lader).toHaveBeenCalledWith("anhang/gitter.svg");
        const img = w.querySelector("figure.abbildung img");
        expect(img.getAttribute("src")).toMatch(/^data:image\/svg\+xml;charset=utf-8,/);
        expect(img.className).toBe("abbildung-bild bild-svg");
        expect(img.alt).toBe("Gitter + Basis = **Kristall**.");
        expect(w.querySelector("figcaption strong")?.textContent).toBe("Kristall");
        // Below the explanation, above the question.
        const teile = [...w.querySelector("article").children].map((c) => c.tagName);
        expect(teile.indexOf("FIGURE")).toBeGreaterThan(1);
        expect(teile.indexOf("FIGURE")).toBeLessThan(teile.length - 1);
    });
    it("gives raster images the class for a light ground", async () => {
        const w = await zeige(_jsx(SchrittBlock, { s: schritt({ bilder: [{ pfad: "anhang/foto.png", text: null }] }), aktuell: true, onErklaerung: () => { } }), fakeLader({ "anhang/foto.png": "PNG" }));
        const img = w.querySelector("img");
        expect(img.className).toContain("bild-raster");
        expect(img.getAttribute("src")).toMatch(/^data:image\/png;base64,/);
        expect(img.alt).toBe("foto.png");
        expect(w.querySelector("figcaption")).toBeNull();
    });
    it("covered on this level: a quiet line, no file name, no caption, nothing loaded", async () => {
        const lader = fakeLader({});
        const w = await zeige(_jsx(SchrittBlock, { s: schritt({ bilder: [{ pfad: null, text: null }] }), aktuell: true, onErklaerung: () => { } }), lader);
        expect(w.querySelector("[data-testid=bild-verdeckt]")?.textContent).toContain("Skizziere es zuerst selbst");
        expect(w.querySelector("img")).toBeNull();
        expect(lader).not.toHaveBeenCalled();
    });
    it("a missing file shows its name instead of breaking the step", async () => {
        const w = await zeige(_jsx(SchrittBlock, { s: schritt({ bilder: [{ pfad: "anhang/e4/bz.svg", text: "Erste Brillouin-Zone." }] }), aktuell: true, onErklaerung: () => { } }), fakeLader({}));
        expect(w.querySelector("[data-testid=bild-fehlt]")?.textContent).toBe("Bild fehlt: bz.svg");
        expect(w.querySelector("figcaption")?.textContent).toContain("Erste Brillouin-Zone.");
        expect(w.querySelector("h2")?.textContent).toBe("Bewegungsgleichung");
    });
    it("enlarges on click and Esc closes only the image, not the step", async () => {
        const w = await zeige(_jsx(SchrittBlock, { s: schritt({ bilder: [{ pfad: "anhang/gitter.svg", text: "Gitter" }] }), aktuell: true, onErklaerung: () => { } }), fakeLader({ "anhang/gitter.svg": SVG }));
        const spieler = vi.fn((e) => e.defaultPrevented);
        window.addEventListener("keydown", spieler);
        try {
            act(() => w.querySelector(".abbildung-knopf").click());
            const dialog = document.querySelector(".bild-dialog");
            expect(dialog?.getAttribute("role")).toBe("dialog");
            expect(dialog?.querySelector("img")?.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
            expect(document.activeElement?.className).toBe("bild-dialog-zu");
            taste("Escape");
            expect(document.querySelector(".bild-dialog")).toBeNull();
            // The player's handler must not see this Esc as „Später“.
            expect(spieler.mock.results.every((r) => r.value === true)).toBe(true);
            // Without the dialog, Esc reaches the player again.
            spieler.mockClear();
            taste("Escape");
            expect(spieler.mock.results.map((r) => r.value)).toEqual([false]);
            // A click anywhere on the enlarged image closes it as well.
            act(() => w.querySelector(".abbildung-knopf").click());
            act(() => document.querySelector(".bild-dialog").click());
            expect(document.querySelector(".bild-dialog")).toBeNull();
        }
        finally {
            window.removeEventListener("keydown", spieler);
        }
    });
});
describe("Markdown images in the text", () => {
    it("are filled in place, and a missing one says so", async () => {
        const w = await zeige(_jsx(Markdown, { text: "Sieh ![Gitter](anhang/gitter.svg) und ![Zone](anhang/fehlt.png)." }), fakeLader({ "anhang/gitter.svg": SVG }));
        const plaetze = w.querySelectorAll(".anhang-bild");
        expect(plaetze).toHaveLength(2);
        const img = plaetze[0].querySelector("img");
        expect(img.alt).toBe("Gitter");
        expect(img.getAttribute("src")).toMatch(/^data:image\/svg\+xml/);
        expect(plaetze[1].classList.contains("fehlt")).toBe(true);
        expect(plaetze[1].textContent).toBe("Bild fehlt: fehlt.png");
        act(() => img.click());
        expect(document.querySelector(".bild-dialog img")?.getAttribute("alt")).toBe("Gitter");
        taste("Escape");
        expect(document.querySelector(".bild-dialog")).toBeNull();
    });
});
describe("images of the introduction", () => {
    it("stand below the introduction text before the first step, on every level", async () => {
        for (const stufe of ["C", "A"]) {
            const st = stand();
            st.applet = null;
            st.ansicht = {
                ...st.ansicht,
                phase: "einleitung",
                stufe,
                applet: null,
                schritte: [],
                weiter_moeglich: true,
                einleitung_bilder: [{ pfad: "anhang/schachbrett.svg", text: "Das Schachbrett." }],
            };
            const steuerung = new Steuerung(fakeKern(st, (_a, _t, v) => v).api, () => 0);
            await steuerung.starte("01M61H2CRWABBTQCJQ6750P1X2", stufe);
            const w = await zeige(_jsx(Spieler, { steuerung: steuerung, applet: { art: "fehlt" }, onZurueck: () => { } }), fakeLader({ "anhang/schachbrett.svg": SVG }));
            const spalte = w.querySelector(".spieler-schritte");
            const figur = spalte.querySelector("figure.abbildung");
            expect(figur.querySelector("img")?.getAttribute("src"), stufe).toMatch(/^data:image\/svg\+xml/);
            expect(figur.querySelector("figcaption")?.textContent).toContain("Das Schachbrett.");
            // Right after the introduction text.
            expect(figur.previousElementSibling?.textContent).toContain("Ein Körper hängt an einer Feder");
            aufraeumen?.();
            aufraeumen = null;
        }
    });
});
