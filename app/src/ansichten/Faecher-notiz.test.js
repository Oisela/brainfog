import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { FachAnsicht } from "./Faecher";
const api = vi.hoisted(() => ({ geladen: [] }));
vi.mock("../api", async (original) => ({
    ...(await original()),
    appletsListe: vi.fn(async () => []),
    altpruefungen: vi.fn(async () => ({ pruefungen: [], heatmap: null, vorschlag: null, kaputt: [] })),
    notizLaden: vi.fn(async (id) => {
        api.geladen.push(id);
        return { text: `Notiz zu ${id}`, stand: "s1", weitere: 0 };
    }),
    notizSchreiben: vi.fn(async () => ({ art: "ok", stand: "s2" })),
}));
const leer = { c: 0, h: 0, a_vorlaeufig: 0, a: 0, offen: 1 };
const fach = {
    id: "F-1",
    titel: "Mechanik",
    kurz: null,
    datum: null,
    tage_bis: null,
    themen: [
        { id: "T-A", titel: "Federn", kapitel: 1, kapitel_titel: "Schwingungen", nr: "1", verteilung: leer, stufe: null },
        { id: "T-B", titel: "Pendel", kapitel: 1, kapitel_titel: "Schwingungen", nr: "2", verteilung: leer, stufe: null },
    ],
};
describe("note of a topic in the subject", () => {
    it("opens under the topic row, one at a time", async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const wurzel = document.createElement("div");
        document.body.appendChild(wurzel);
        const root = createRoot(wurzel);
        await act(async () => root.render(_jsx(FachAnsicht, { fach: fach, index: 0, start: { fach: "F-1", reiter: "stufen" }, onZurueck: () => { }, onLernpfad: () => { }, onProbe: () => { }, version: 0 })));
        const notizKnopf = (id) => wurzel.querySelector(`[data-thema="${id}"] button.notiz-knopf`);
        expect(wurzel.querySelector(".thema-notiz")).toBeNull();
        await act(async () => notizKnopf("T-A").click());
        expect(notizKnopf("T-A").getAttribute("aria-expanded")).toBe("true");
        expect(wurzel.querySelector('[data-thema="T-A"] .thema-notiz')?.textContent).toContain("Notiz zu T-A");
        await act(async () => notizKnopf("T-B").click());
        expect(wurzel.querySelectorAll(".thema-notiz")).toHaveLength(1);
        expect(wurzel.querySelector('[data-thema="T-B"] .thema-notiz')).not.toBeNull();
        expect(api.geladen).toEqual(["T-A", "T-B"]);
        await act(async () => notizKnopf("T-B").click());
        expect(wurzel.querySelector(".thema-notiz")).toBeNull();
        await act(async () => root.unmount());
        wurzel.remove();
    });
});
