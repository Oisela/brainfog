import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BEISPIEL } from "./beispiel";
import { BrettFlaeche } from "./BrettFlaeche";
import { werkzeug } from "./werkzeug";
// The right-click menu and groups (0.8.9, A6; docs/nachbau/obsidian-canvas.md, Teile 6 und 7).
const befehl = vi.hoisted(() => vi.fn(async (_befehl, _a) => null));
vi.mock("@tauri-apps/api/core", () => ({ invoke: befehl }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ readText: async () => "Aus der Ablage", readImage: async () => null }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;
const A = { art: "text", id: "A", text: "eins", wer: "ich", x: 10, y: 10 };
const B = { art: "text", id: "B", text: "zwei", wer: "ich", x: 100, y: 10 };
const G = { art: "gruppe", id: "G", titel: "Optik", x: 0, y: 0, b: 60, h: 40, wer: "ich" };
const STAND = { ...BEISPIEL, cortex: "T3", elemente: [A, B], verbindungen: [], schritte: [], fremde: [] };
// The test DOM has no layout: a tile measures its style's size (300 × 200 px without one) at its style's place.
const zahl = (n, k) => parseFloat(n.style[k]) || 0;
const masse = {
    offsetLeft: (n) => zahl(n, "left"),
    offsetTop: (n) => zahl(n, "top"),
    offsetWidth: (n) => zahl(n, "width") || 300,
    offsetHeight: (n) => zahl(n, "height") || 200,
};
const alt = Object.keys(masse).map((k) => [k, Object.getOwnPropertyDescriptor(HTMLElement.prototype, k)]);
describe("Rechtsklick auf die Fläche und Gruppen", () => {
    let box;
    let root;
    const aendern = vi.fn(async (_e) => STAND);
    const zeige = (stand) => act(async () => root.render(_jsx(BrettFlaeche, { stand: stand, aendern: aendern })));
    beforeEach(async () => {
        for (const [k, f] of Object.entries(masse))
            Object.defineProperty(HTMLElement.prototype, k, { configurable: true, get() { return f(this); } });
        aendern.mockClear();
        befehl.mockReset();
        befehl.mockImplementation(async () => null);
        werkzeug.leere();
        werkzeug.setze("schieben");
        box = document.createElement("div");
        document.body.appendChild(box);
        root = createRoot(box);
        await zeige(STAND);
    });
    afterEach(async () => {
        await act(async () => root.unmount());
        box.remove();
        for (const [k, d] of alt) {
            if (d)
                Object.defineProperty(HTMLElement.prototype, k, d);
            else
                delete HTMLElement.prototype[k];
        }
    });
    const raum = () => box.querySelector(".brett-raum");
    const stueck = (id) => box.querySelector(`[data-id="${id}"]`);
    const zoom = () => Number(/scale\(([^)]+)\)/.exec(box.querySelector(".brett-welt").style.transform)[1]);
    const rechts = (ziel) => act(async () => void ziel.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 60 })));
    const klick = (ziel, typ = "click") => act(async () => void ziel.dispatchEvent(new MouseEvent(typ, { bubbles: true })));
    const zeile = (name) => [...box.querySelectorAll(".flaechen-menue [role^='menuitem']")].find((z) => z.textContent === name);
    const taste = (key) => act(async () => void document.activeElement.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })));
    const zeiger = async (ziel, typ, x, y = 0, shiftKey = false) => {
        const treffer = vi.spyOn(document, "elementFromPoint").mockReturnValue(ziel);
        try {
            await act(async () => void ziel.dispatchEvent(new PointerEvent(typ, { bubbles: true, button: 0, buttons: 1, pointerId: 1, clientX: x, clientY: y, shiftKey })));
        }
        finally {
            treffer.mockRestore();
        }
    };
    it("opens three groups split by lines at the pointer, each row with a symbol, keys and Esc", async () => {
        await rechts(raum());
        const menue = box.querySelector(".flaechen-menue");
        expect(menue.style.left).toBe("50px");
        expect([...menue.querySelectorAll("[role=group]")].map((g) => g.getAttribute("aria-label"))).toEqual(["Hinzufügen", "Bearbeiten", "Ansicht"]);
        expect(menue.querySelectorAll("[role=separator]")).toHaveLength(2);
        const zeilen = [...menue.querySelectorAll("[role^='menuitem']")];
        expect(zeilen.map((z) => z.textContent)).toEqual([
            "Karte hinzufügen", "Notiz aus Cortex hinzufügen", "Medien aus Cortex hinzufügen", "Gruppe erstellen",
            "Rückgängig", "Einfügen", "Am Raster ausrichten", "An Objekten ausrichten", "Nur Leseansicht",
        ]);
        expect(zeilen.every((z) => z.querySelector("svg"))).toBe(true);
        expect(box.textContent).not.toContain("Webseite");
        // Nothing to take back yet: "Rückgängig" is skipped by the arrow keys.
        expect(zeile("Rückgängig").disabled).toBe(true);
        expect(document.activeElement).toBe(zeile("Karte hinzufügen"));
        await taste("ArrowUp");
        expect(document.activeElement).toBe(zeile("Nur Leseansicht"));
        await taste("ArrowDown");
        expect(document.activeElement).toBe(zeile("Karte hinzufügen"));
        await taste("Escape");
        expect(box.querySelector(".flaechen-menue")).toBeNull();
        await rechts(raum());
        await act(async () => void raum().dispatchEvent(new PointerEvent("pointerdown", { bubbles: true })));
        expect(box.querySelector(".flaechen-menue")).toBeNull();
    });
    it("lays a new card from the menu and by a double click on the plane (test point 6)", async () => {
        befehl.mockImplementation(async (b) => (b === "brett_karte_anlegen" ? { kachel: "NEU", datei: "DATEI" } : null));
        await rechts(raum());
        await klick(zeile("Karte hinzufügen"));
        expect(befehl).toHaveBeenCalledWith("brett_karte_anlegen", { id: STAND.id, x: expect.any(Number), y: expect.any(Number), von: undefined });
        await act(async () => werkzeug.zurueck(STAND.id, aendern));
        expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_weg", wer: "ich", id: "NEU" });
        befehl.mockClear();
        await klick(raum(), "dblclick");
        expect(befehl.mock.calls.map(([b]) => b)).toContain("brett_karte_anlegen");
        expect(box.querySelector(".brett-eigen")).toBeNull();
    });
    it("lays a note from the Cortex found by typing", async () => {
        const datei = (kennung, pfad, cortex = "T3") => ({ kennung, pfad, art: null, cortex, herkunft: null, da: true });
        befehl.mockImplementation(async (b) => b === "dateien_vaults" ? [{ id: "V", name: "Uni", pfad: "/uni" }]
            : b === "dateien_baum" ? { dateien: [datei("N1", "T3/Wellen.md"), datei("N2", "T3/Optik.md"), datei("P1", "T3/blatt3.pdf"), datei("X", "T4/Fremd.md", "T4")], ordner: [], cortex: [], verschieben: [] }
                : null);
        await rechts(raum());
        await klick(zeile("Notiz aus Cortex hinzufügen"));
        const feld = box.querySelector('.flaechen-menue input[aria-label="Notiz aus Cortex"]');
        const treffer = () => [...box.querySelectorAll("[role=option]")].map((t) => t.textContent);
        await vi.waitFor(() => expect(treffer()).toEqual(["Optik.md", "Wellen.md"]));
        await act(async () => {
            const setze = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
            setze.call(feld, "well");
            feld.dispatchEvent(new Event("input", { bubbles: true }));
        });
        expect(treffer()).toEqual(["Wellen.md"]);
        await klick(box.querySelector("[role=option]"));
        expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "notiz", ziel: "N1", b: 26, h: 14 }) });
    });
    it("offers PDFs and other whiteboards as media, never this one", async () => {
        befehl.mockImplementation(async (b) => b === "dateien_vaults" ? [{ id: "V", name: "Uni", pfad: "/uni" }]
            : b === "dateien_baum" ? { dateien: [{ kennung: "P1", pfad: "T3/blatt3.pdf", art: null, cortex: "T3", herkunft: null, da: true }, { kennung: "N1", pfad: "T3/Wellen.md", art: null, cortex: "T3", herkunft: null, da: true }], ordner: [], cortex: [], verschieben: [] }
                : b === "whiteboards_liste" ? [{ id: "W2", titel: "Optik Übersicht", cortex: "T3", zuletzt: "" }, { id: STAND.id, titel: "Dieses", cortex: "T3", zuletzt: "" }]
                    : null);
        await rechts(raum());
        await klick(zeile("Medien aus Cortex hinzufügen"));
        const treffer = () => [...box.querySelectorAll("[role=option]")];
        await vi.waitFor(() => expect(treffer().map((t) => t.textContent)).toEqual(["blatt3.pdf", "Optik Übersicht"]));
        await klick(treffer()[1]);
        expect(aendern).toHaveBeenLastCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "brett", ziel: "W2" }) });
        await rechts(raum());
        await klick(zeile("Medien aus Cortex hinzufügen"));
        await vi.waitFor(() => expect(treffer()).toHaveLength(2));
        await klick(treffer()[0]);
        expect(aendern).toHaveBeenLastCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "pdf", ziel: "P1" }) });
    });
    it("pastes the clipboard's text at the pointer", async () => {
        await rechts(raum());
        await klick(zeile("Einfügen"));
        await vi.waitFor(() => expect(aendern).toHaveBeenCalledExactlyOnceWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "text", text: "Aus der Ablage" }) }));
    });
    it("lays an empty group from the plane, and one around two chosen tiles from their menu (test point 8)", async () => {
        await rechts(raum());
        await klick(zeile("Gruppe erstellen"));
        expect(aendern).toHaveBeenLastCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "gruppe", titel: "Gruppe", b: 40, h: 30 }) });
        await zeiger(stueck("A"), "pointerdown", 10);
        await zeiger(stueck("A"), "pointerup", 10);
        await zeiger(stueck("B"), "pointerdown", 10, 0, true);
        await zeiger(stueck("B"), "pointerup", 10, 0, true);
        expect(box.querySelectorAll(".kachel-rahmen.gewaehlt")).toHaveLength(2);
        await rechts(stueck("B"));
        await klick(zeile("Gruppe erstellen"));
        // A at 100/100 and B at 1000/100, both 300 × 200 px: the frame holds both with room for its title.
        expect(aendern).toHaveBeenLastCalledWith({ art: "brett_lege", wer: "ich", element: expect.objectContaining({ art: "gruppe", x: 8, y: 6, b: 124, h: 26 }) });
    });
    // BR2 (feedback 5. 12.): Shift and a drag on the plane chooses every tile it touches; they move and go together.
    it("chooses tiles with a Shift rectangle, moves them together and removes them together", async () => {
        const C = { art: "text", id: "C", text: "drei", wer: "ich", x: 100, y: 100 };
        await zeige({ ...STAND, elemente: [A, B, C] });
        const k = zoom();
        // From world 50/50 to 1050/150: A (100/100) and B (1000/100) are touched, C (1000/1000) is not.
        const welt = (x, y) => [x * k, y * k];
        const kam = /translate\(([-\d.]+)px, ([-\d.]+)px\)/.exec(box.querySelector(".brett-welt").style.transform);
        const [ox, oy] = [Number(kam[1]), Number(kam[2])];
        const bild = (x, y) => [welt(x, y)[0] + ox, welt(x, y)[1] + oy];
        await zeiger(raum(), "pointerdown", ...bild(50, 50), true);
        await zeiger(raum(), "pointermove", ...bild(1050, 150), true);
        expect(box.querySelector(".brett-auswahl")).not.toBeNull();
        await zeiger(raum(), "pointerup", ...bild(1050, 150), true);
        expect(box.querySelector(".brett-auswahl")).toBeNull();
        expect(box.querySelectorAll(".kachel-rahmen.gewaehlt")).toHaveLength(2);
        expect(aendern).not.toHaveBeenCalled();
        // Dragging one of them takes the other along.
        await zeiger(stueck("A"), "pointerdown", 0);
        await zeiger(raum(), "pointermove", 100 * k);
        await zeiger(raum(), "pointerup", 100 * k);
        await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(2));
        expect(aendern.mock.calls.map((c) => c[0])).toEqual([
            { art: "brett_aendere", wer: "ich", id: "A", felder: { x: 20, y: 10 } },
            { art: "brett_aendere", wer: "ich", id: "B", felder: { x: 110, y: 10 } },
        ]);
        aendern.mockClear();
        await zeige({ ...STAND, elemente: [A, B, C] });
        await klick(box.querySelector('[aria-label="Kachel"] [aria-label="Entfernen"]'));
        await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(2));
        expect(aendern.mock.calls.map((c) => c[0])).toEqual([
            { art: "brett_weg", wer: "ich", id: "A" },
            { art: "brett_weg", wer: "ich", id: "B" },
        ]);
    });
    it("moves a group by its title with the tiles in it, and one Rückgängig takes all back (test point 8)", async () => {
        await zeige({ ...STAND, elemente: [G, A, B] });
        const k = zoom();
        const titel = stueck("G").querySelector(".brett-gruppe-titel");
        expect(titel.textContent).toBe("Optik");
        await zeiger(titel, "pointerdown", 0);
        await zeiger(raum(), "pointermove", 100 * k);
        await zeiger(raum(), "pointerup", 100 * k);
        await vi.waitFor(() => expect(aendern).toHaveBeenCalledTimes(2));
        expect(aendern.mock.calls.map((c) => c[0])).toEqual([
            { art: "brett_aendere", wer: "ich", id: "G", felder: { x: 10, y: 0 } },
            { art: "brett_aendere", wer: "ich", id: "A", felder: { x: 20, y: 10 } },
        ]);
        aendern.mockClear();
        await act(async () => werkzeug.zurueck(STAND.id, aendern));
        expect(aendern.mock.calls.map((c) => c[0].felder)).toEqual([{ x: 0, y: 0 }, { x: 10, y: 10 }]);
    });
    it("renames a group by a double click on its title, colors it and removes it without its tiles", async () => {
        await zeige({ ...STAND, elemente: [G, A] });
        await klick(stueck("G").querySelector(".brett-gruppe-titel"), "dblclick");
        const feld = box.querySelector('input[aria-label="Titel der Gruppe"]');
        expect(feld.value).toBe("Optik");
        feld.value = "Wellenoptik";
        await act(async () => void feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
        expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "G", felder: { titel: "Wellenoptik" } });
        const titel = stueck("G").querySelector(".brett-gruppe-titel");
        await zeiger(titel, "pointerdown", 0);
        await zeiger(titel, "pointerup", 0);
        await klick(box.querySelector('[aria-label="Kachel"] [aria-label="Farbe"]'));
        await klick(box.querySelector('[aria-label="Farbe der Kachel"] [aria-label="Grün"]'));
        expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "G", felder: { farbe: "gruen" } });
        await zeige({ ...STAND, elemente: [{ ...G, farbe: "gruen" }, A] });
        expect(stueck("G").classList.contains("gefaerbt")).toBe(true);
        await klick(box.querySelector('[aria-label="Kachel"] [aria-label="Entfernen"]'));
        expect(aendern).toHaveBeenLastCalledWith({ art: "brett_weg", wer: "ich", id: "G" });
    });
    it("snaps a moved tile to the grid when he switches it on", async () => {
        await rechts(raum());
        await klick(zeile("Am Raster ausrichten"));
        await rechts(raum());
        expect(zeile("Am Raster ausrichten").getAttribute("aria-checked")).toBe("true");
        await taste("Escape");
        const k = zoom();
        await zeiger(stueck("A"), "pointerdown", 0);
        await zeiger(raum(), "pointermove", 53 * k);
        await zeiger(raum(), "pointerup", 53 * k);
        // A lies at 100/100 px; 153 snaps to the dot at 160, 100 to 120.
        expect(aendern).toHaveBeenLastCalledWith({ art: "brett_aendere", wer: "ich", id: "A", felder: { x: 16, y: 12 } });
    });
    it("neither moves nor writes in the read-only view", async () => {
        await rechts(raum());
        await klick(zeile("Nur Leseansicht"));
        expect(box.textContent).toContain("Nur Leseansicht");
        await zeiger(stueck("A"), "pointerdown", 0);
        await zeiger(raum(), "pointermove", 200);
        await zeiger(raum(), "pointerup", 200);
        await klick(raum(), "dblclick");
        expect(aendern).not.toHaveBeenCalled();
        expect(befehl.mock.calls.map(([b]) => b)).not.toContain("brett_karte_anlegen");
        await rechts(raum());
        expect(zeile("Karte hinzufügen").disabled).toBe(true);
        await klick(zeile("Nur Leseansicht"));
        expect(box.textContent).not.toContain("Nur Leseansicht");
    });
});
