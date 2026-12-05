import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { Abdeckung } from "./Abdeckung";
const LINSEN = { id: "T1", titel: "Linsen" };
const PFAD = { id: "L1", titel: "Linsengleichung" };
const DATEN = {
    fach: "F1",
    leseplan: true,
    pruefungen: 1,
    abschnitte: [
        { nr: "1", titel: "Dünne Linsen", quelle: null, seiten: null, themen: [LINSEN], lernpfade: [PFAD] },
        { nr: "2", titel: "Prismen", quelle: null, seiten: null, themen: [], lernpfade: [] },
    ],
    teilaufgaben: [
        {
            pruefung: "P1",
            pruefung_titel: "März 2025",
            nr: "2b",
            titel: "Fernrohr",
            punkte: 6,
            uebung: false,
            themen: [LINSEN],
            lernpfade: [],
        },
        {
            pruefung: "U1",
            pruefung_titel: "Blatt 1",
            nr: "1",
            titel: "Lupe",
            punkte: 2,
            uebung: true,
            themen: [LINSEN],
            lernpfade: [PFAD],
        },
        {
            pruefung: "U1",
            pruefung_titel: "Blatt 1",
            nr: "2",
            titel: "Okular",
            punkte: 3,
            uebung: true,
            themen: [],
            lernpfade: [],
        },
    ],
    nur_lernpfad: [{ id: "L2", titel: "Geschichte" }],
};
let root = null;
let wurzel;
beforeAll(() => {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(async () => {
    await act(async () => root?.unmount());
    root = null;
    wurzel?.remove();
});
async function zeige(daten) {
    wurzel = document.createElement("div");
    document.body.append(wurzel);
    root = createRoot(wurzel);
    const lies = vi.fn(async () => daten);
    await act(async () => root.render(_jsx(Abdeckung, { fachId: "F1", lies: lies })));
    expect(lies).toHaveBeenCalledWith("F1");
    return wurzel.textContent ?? "";
}
describe("Abdeckung", () => {
    it("lists what the paths miss and what stands only in them", async () => {
        const text = await zeige(DATEN);
        expect(text).toContain("Skript: 1 von 2 Abschnitten abgedeckt.");
        expect(text).toContain("Altprüfungen: 0 von 1 Teilaufgaben abgedeckt.");
        expect(text).toContain("Übungen: 1 von 2 Teilaufgaben abgedeckt.");
        expect(text).toContain("Skript 2: Prismen (ohne Thema)");
        expect(text).toContain("März 2025, 2b: Fernrohr (Linsen)");
        expect(text).toContain("Übung: Blatt 1, 2: Okular (ohne Thema)");
        expect(text).not.toContain("Dünne Linsen");
        expect(text).not.toContain("Lupe");
        expect(text).toContain("Geschichte");
    });
    it("says when there is nothing to compare", async () => {
        const text = await zeige({ ...DATEN, leseplan: false, pruefungen: 0, abschnitte: [], teilaufgaben: [] });
        expect(text).toContain("nichts zu vergleichen");
    });
});
