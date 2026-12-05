// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { abonniereStift, hatNeueStriche, leereStiftGesendet, meldeBrettStand, merkeStricheGesendet, neueStriche, stiftVorbereiten, } from "./stift-bild";
const brett = (elemente, id = "B1") => ({
    id,
    titel: "Whiteboard",
    elemente,
    fremde: [],
    verbindungen: [],
    schritte: [],
    gemeldet: [],
});
const ichStrich = (id, punkte) => ({
    art: "strich",
    id,
    wer: "ich",
    punkte,
});
const tutorStrich = (id, punkte) => ({
    art: "strich",
    id,
    wer: "tutor",
    punkte,
});
function attrappeCanvas() {
    const aufrufe = [];
    const ctx = {
        fillStyle: "",
        strokeStyle: "",
        lineWidth: 0,
        lineCap: "",
        lineJoin: "",
        fillRect: vi.fn((x, y, w, h) => aufrufe.push(`fillRect:${x},${y},${w},${h}:${ctx.fillStyle}`)),
        beginPath: vi.fn(() => aufrufe.push("beginPath")),
        moveTo: vi.fn((x, y) => aufrufe.push(`moveTo:${Math.round(x)},${Math.round(y)}`)),
        lineTo: vi.fn((x, y) => aufrufe.push(`lineTo:${Math.round(x)},${Math.round(y)}`)),
        stroke: vi.fn(() => aufrufe.push(`stroke:${ctx.strokeStyle}`)),
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ctx);
    vi.spyOn(HTMLCanvasElement.prototype, "toDataURL").mockReturnValue("data:image/png;base64,iVBORw0KGgo=");
    return { ctx, aufrufe };
}
describe("neueStriche (pure)", () => {
    it("keeps only his unsent strokes and computes bounding box and position without a tile", () => {
        const stand = brett([
            tutorStrich("T1", [[0, 0], [50, 50]]),
            ichStrich("S1", [[3, 5], [8, 6]]),
            ichStrich("S2", [[12, 7]]),
            ichStrich("ALT", [[20, 20], [30, 30]]),
        ]);
        const r = neueStriche(stand, new Set(["ALT"]));
        expect(r).not.toBeNull();
        expect(r.striche.map((s) => s.id)).toEqual(["S1", "S2"]);
        expect(r.rahmen).toEqual({ x: 3, y: 5, b: 9, h: 2 });
        expect(r.ort).toBe("Striche bei x 3–12, y 5–7");
    });
    it("names the tile whose box contains the middle of the strokes", () => {
        const kachel = {
            art: "graph",
            id: "G1",
            wer: "tutor",
            titel: "Elektrisches Feld E(r)",
            x: 2,
            y: 4,
            b: 20,
            h: 10,
            funktionen: [],
            x_achse: { von: 0, bis: 10 },
            y_achse: { von: 0, bis: 10 },
        };
        const stand = brett([kachel, ichStrich("S1", [[4, 6], [10, 8]])]);
        const r = neueStriche(stand);
        expect(r.ort).toBe("Striche bei x 4–10, y 6–8, auf der Kachel G1 (Elektrisches Feld E(…)");
    });
    it("prefers a tile inside a kasten over the outer kasten", () => {
        const kasten = { art: "kasten", id: "K1", wer: "tutor", titel: "Rahmen", x: 0, y: 0, b: 40, h: 30 };
        const tabelle = {
            art: "tabelle",
            id: "TB1",
            wer: "tutor",
            titel: "Werte",
            x: 5,
            y: 5,
            b: 15,
            h: 10,
            spalten: [],
            zeilen: [],
        };
        const stand = brett([kasten, tabelle, ichStrich("S1", [[6, 6], [14, 12]])]);
        expect(neueStriche(stand).ort).toContain("auf der Kachel TB1 (Werte)");
    });
    it("returns null when only tutor strokes or already sent strokes exist", () => {
        const stand = brett([tutorStrich("T1", [[1, 1], [2, 2]]), ichStrich("S1", [[3, 3], [4, 4]])]);
        expect(neueStriche(stand, new Set(["S1"]))).toBeNull();
        expect(neueStriche(brett([tutorStrich("T1", [[1, 1], [2, 2]])]))).toBeNull();
    });
});
describe("stiftBild store & canvas", () => {
    beforeEach(() => {
        leereStiftGesendet();
        meldeBrettStand(null);
    });
    afterEach(() => {
        leereStiftGesendet();
        meldeBrettStand(null);
        vi.restoreAllMocks();
    });
    it("draws white background, black strokes, margin, longest side <= 1200 px, and strips data: prefix", () => {
        const { aufrufe } = attrappeCanvas();
        const stand = brett([ichStrich("S1", [[0, 0], [200, 100]])]);
        meldeBrettStand(stand);
        expect(hatNeueStriche()).toBe(true);
        const vor = stiftVorbereiten();
        expect(vor).not.toBeNull();
        expect(vor.brettId).toBe("B1");
        expect(vor.ids).toEqual(["S1"]);
        expect(vor.daten.bild).toBe("iVBORw0KGgo=");
        expect(vor.daten.ort).toBe("Striche bei x 0–200, y 0–100");
        // Longest side capped at 1200 px, white background and black stroke.
        const rectCall = aufrufe.find((a) => a.startsWith("fillRect:"));
        const [, , w, h] = rectCall.split(":")[1].split(",").map(Number);
        expect(Math.max(w, h)).toBe(1200);
        expect(rectCall).toContain("#ffffff");
        expect(aufrufe.some((a) => a === "stroke:#000000")).toBe(true);
    });
    it("remembers sent strokes per board and notifies listeners", () => {
        attrappeCanvas();
        const hoerer = vi.fn();
        const weg = abonniereStift(hoerer);
        const stand = brett([ichStrich("S1", [[1, 1], [3, 3]])], "B1");
        meldeBrettStand(stand);
        expect(hatNeueStriche()).toBe(true);
        const vor = stiftVorbereiten();
        merkeStricheGesendet(vor.brettId, vor.ids);
        expect(hatNeueStriche()).toBe(false);
        expect(stiftVorbereiten()).toBeNull();
        // Another board with its own stroke is still new.
        meldeBrettStand(brett([ichStrich("S2", [[1, 1], [3, 3]])], "B2"));
        expect(hatNeueStriche()).toBe(true);
        expect(hoerer).toHaveBeenCalled();
        weg();
    });
});
