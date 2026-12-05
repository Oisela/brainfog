import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import * as api from "../api";
import { Probepruefung } from "./Probepruefung";
const auswertung = {
    probe: "PR1",
    pruefung: "P1",
    max: 10,
    erwartet: 5,
    erreicht: 0,
    differenz: null,
    minuten: 1,
    pause_min: 0,
    ueberzogen_min: 0,
    minuten_pro_punkt: null,
    soll_minuten_pro_punkt: null,
    teilaufgaben: [{ nr: "1", max: 10, erreicht: null, erwartet: null, familie: null, fehler: null, notiz: null }],
    offen: ["1"],
    vollstaendig: false,
    pro_familie: [],
    fehler: {},
    ignoriert: [],
    note: null,
};
const stand = {
    bereit: true,
    key_da: true,
    grund: null,
    kosten_usd: 0.04,
    hat_aufgabe: true,
    hat_loesung: true,
    prof: "Prof. Muster",
    antwort: null,
};
const vorschlag = {
    id: "V1",
    nr: "1",
    punkte: 7.5,
    max: 10,
    ungewiss: true,
    begrenzt: false,
    begruendung: "Der Ansatz stimmt, das Ende fehlt.",
    fehler: "mathe",
    modell: "claude-opus-5-5",
    t: "",
};
vi.mock("../api", async (original) => ({
    ...(await original()),
    probeUhr: vi.fn(async () => ({ gerechnet_s: 60, pausiert_s: 0, limit_s: 600, rest_s: 540, ueberzogen_s: 0, laeuft: false, abgegeben: true })),
    probeAuswertung: vi.fn(async () => auswertung),
    probeAufgaben: vi.fn(async () => []),
    probeKorrigieren: vi.fn(async () => undefined),
    pdfStand: vi.fn(async () => null),
    korrekturKeyDa: vi.fn(async () => true),
    korrekturVorschlaege: vi.fn(async () => []),
    korrekturStand: vi.fn(async () => stand),
    korrekturVorschlagHolen: vi.fn(async () => ({ vorschlag, kosten_usd: 0.03, warnungen: [] })),
}));
async function zeige() {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(_jsx(Probepruefung, { ziel: { art: "weiter", probe: "PR1", titel: "Klausur" }, onEnde: () => { } })));
    await act(async () => vi.waitFor(() => expect(wurzel.textContent).toContain("Selbstkorrektur")));
    return wurzel;
}
function knopf(w, text) {
    return Array.from(w.querySelectorAll("button")).find((b) => b.textContent?.includes(text));
}
async function aufklappen(w) {
    const d = w.querySelector(".korrektur-tutor");
    await act(async () => {
        d.open = true;
        d.dispatchEvent(new Event("toggle"));
    });
    await act(async () => vi.waitFor(() => expect(api.korrekturStand).toHaveBeenCalled(), { timeout: 1000 }));
    await act(async () => vi.waitFor(() => expect(knopf(w, "Vorschlag holen")?.disabled).toBe(false)));
}
describe("the tutor in the correction", () => {
    it("does not appear without a key, the own correction stays as it was", async () => {
        vi.mocked(api.korrekturKeyDa).mockResolvedValueOnce(false);
        const w = await zeige();
        expect(w.querySelector(".korrektur-tutor")).toBeNull();
        expect(w.textContent).toContain("Enter speichert");
    });
    it("shows the cost first and takes nothing over without the learner", async () => {
        const w = await zeige();
        await act(async () => vi.waitFor(() => expect(w.querySelector(".korrektur-tutor")).not.toBeNull()));
        await aufklappen(w);
        expect(w.textContent).toContain("Kostet höchstens 0.04 $");
        expect(w.textContent).toContain("Prof. Muster");
        expect(api.korrekturVorschlagHolen).not.toHaveBeenCalled();
        await act(async () => knopf(w, "Vorschlag holen").click());
        expect(api.korrekturVorschlagHolen).toHaveBeenCalledWith("PR1", "1", "", null);
        expect(w.textContent).toContain("Ungewiss, vielleicht 7,5 von 10 Punkten");
        expect(w.textContent).toContain("Die Entscheidung bleibt bei dir");
        expect(api.probeKorrigieren).not.toHaveBeenCalled();
        await act(async () => knopf(w, "ins Feld übernehmen").click());
        const feld = w.querySelector('input[aria-label="Punkte für Teilaufgabe 1"]');
        expect(feld.value).toBe("7,5");
        expect(w.textContent).toContain("Vom Tutor übernommen");
        expect(api.probeKorrigieren).not.toHaveBeenCalled();
        await act(async () => {
            feld.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
        });
        expect(api.probeKorrigieren).toHaveBeenCalledWith("PR1", "1", 7.5, "mathe", null, "V1");
    });
});
