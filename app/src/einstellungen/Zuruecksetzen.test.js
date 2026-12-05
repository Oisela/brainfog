import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { zuruecksetzenAufheben, zuruecksetzenAusfuehren, zuruecksetzenVorschau, zuruecksetzenVorschlaege, zuruecksetzenVorschlagLassen, } from "./befehle";
import { bereichText, LernstandZuruecksetzen, vorschauZeilen } from "./Zuruecksetzen";
vi.mock("../api", () => ({
    faecherUebersicht: vi.fn(async () => ({ faecher: [{ id: "F1", titel: "Optik" }] })),
}));
const eintrag = {
    id: "R1",
    t: "2026-12-02T10:00:00+01:00",
    fach: "F1",
    fach_titel: "Optik",
    bis: "2026-12-01T00:00:00+01:00",
    verlauf: false,
    karten: 2,
    aufgehoben: false,
};
vi.mock("./befehle", async (original) => ({
    ...(await original()),
    zuruecksetzenListe: vi.fn(async () => [eintrag]),
    zuruecksetzenVorschau: vi.fn(async () => ({ karten: 140, wiederholungen: 12, belege: 3 })),
    zuruecksetzenAusfuehren: vi.fn(async () => "R2"),
    zuruecksetzenAufheben: vi.fn(async () => undefined),
    zuruecksetzenVorschlaege: vi.fn(async () => []),
    zuruecksetzenVorschlagLassen: vi.fn(async () => undefined),
}));
function knopf(text) {
    return Array.from(document.querySelectorAll("button")).find((b) => b.textContent === text);
}
describe("Lernstand zurücksetzen", () => {
    it("names range and day", () => {
        expect(bereichText(null, null)).toBe("Alle Fächer, alles bis heute");
        expect(bereichText("Optik", "2026-12-01")).toBe("Optik, alles vor dem 1. 12. 2026");
        expect(vorschauZeilen({ karten: 1, wiederholungen: 12, belege: 0 }, true)).toEqual([
            "1 Karte wandert in den Papierkorb",
            "12 Wiederholungen zählen nicht mehr (die Wiederholung beginnt neu)",
            "Stufen und Belege im Gehirn zählen nicht mehr",
            "Verlauf und Lernzeit davor werden ausgeblendet",
        ]);
    });
    it("shows the numbers first, cancels without change, resets and undoes", async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const wurzel = document.createElement("div");
        document.body.appendChild(wurzel);
        const root = createRoot(wurzel);
        await act(async () => root.render(_jsx(LernstandZuruecksetzen, {})));
        expect(wurzel.textContent).toContain("Bleibt immer: Material, Lektionen, Tafeln, Themen, Plan und Fristen.");
        expect(wurzel.textContent).toContain("2. 12. 2026 · Optik, alles vor dem 1. 12. 2026");
        await act(async () => knopf("Zurücksetzen …").click());
        expect(zuruecksetzenVorschau).toHaveBeenCalledWith({ fach: null, vor: null, verlauf: false });
        expect(document.body.textContent).toContain("140 Karten wandern in den Papierkorb");
        expect(document.body.textContent).toContain("12 Wiederholungen zählen nicht mehr");
        await act(async () => knopf("Abbrechen").click());
        expect(document.querySelector("[role=dialog]")).toBeNull();
        expect(zuruecksetzenAusfuehren).not.toHaveBeenCalled();
        await act(async () => knopf("Zurücksetzen …").click());
        await act(async () => knopf("Zurücksetzen").click());
        expect(zuruecksetzenAusfuehren).toHaveBeenCalledWith({ fach: null, vor: null, verlauf: false }, null);
        await act(async () => knopf("Rückgängig").click());
        expect(zuruecksetzenAufheben).toHaveBeenCalledWith("R1");
        await act(async () => root.unmount());
        wurzel.remove();
    });
    it("shows a proposal of the tutor: Ansehen opens the numbers, Lassen takes it away", async () => {
        globalThis.IS_REACT_ACT_ENVIRONMENT = true;
        const vorschlag = {
            vorschlag: "V1",
            t: "2026-12-05T10:00:00+01:00",
            fach: "F1",
            fach_titel: "Optik",
            vor: "2026-12-01",
            verlauf: false,
            grund: "Die alten Karten passen nicht mehr.",
            quelle: "tutor",
        };
        vi.mocked(zuruecksetzenVorschlaege).mockResolvedValue([vorschlag]);
        vi.mocked(zuruecksetzenAusfuehren).mockClear();
        const wurzel = document.createElement("div");
        document.body.appendChild(wurzel);
        const root = createRoot(wurzel);
        await act(async () => root.render(_jsx(LernstandZuruecksetzen, {})));
        expect(wurzel.textContent).toContain("Vorschlag: Optik, alles vor dem 1. 12. 2026");
        expect(wurzel.textContent).toContain("„Die alten Karten passen nicht mehr.“");
        await act(async () => knopf("Ansehen …").click());
        const auswahl = { fach: "F1", vor: "2026-12-01", verlauf: false };
        expect(zuruecksetzenVorschau).toHaveBeenLastCalledWith(auswahl);
        expect(document.body.textContent).toContain("Optik, alles vor dem 1. 12. 2026:");
        await act(async () => knopf("Zurücksetzen").click());
        expect(zuruecksetzenAusfuehren).toHaveBeenCalledWith(auswahl, "V1");
        await act(async () => knopf("Lassen").click());
        expect(zuruecksetzenVorschlagLassen).toHaveBeenCalledWith("V1");
        await act(async () => root.unmount());
        wurzel.remove();
    });
});
