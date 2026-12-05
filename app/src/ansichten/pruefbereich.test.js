import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as api from "../api";
import { Altpruefungen } from "./Altpruefungen";
import { Aufgaben } from "./Aufgaben";
import { ausblickZahlen, einordnungText, kiStandText, kostenText, miniText } from "./pruefungen-darstellung";
vi.mock("../api", async (original) => ({
    ...(await original()),
    altpruefungen: vi.fn(),
    probeListe: vi.fn(async () => []),
    pruefbereich: vi.fn(),
    kiProbeStand: vi.fn(),
    kiProbeErzeugen: vi.fn(),
    kiProbeBestaetigen: vi.fn(async () => "nutzer"),
    miniStarten: vi.fn(),
    miniAntworten: vi.fn(),
    miniBeenden: vi.fn(),
}));
const leererMini = { frei: [], warten: [], zuletzt: null };
const ausblick = {
    unsicher: true,
    hinweis: "Nur 2 Prüfungen: Das ist ein Hinweis, keine Vorhersage.",
    pruefungen: 2,
    uebungen: 0,
    ohne_thema: 1,
    themen: [
        { thema: "T1", titel: "Fermigas", einordnung: "kam", pruefungen: 2, punkte: 13.33, uebungen: 0, zuletzt: null },
        { thema: "T2", titel: "Phononen", einordnung: "nie", pruefungen: 0, punkte: 0, uebungen: 0, zuletzt: null },
    ],
};
const echt = {
    id: "P1",
    titel: "Altprüfung 2023",
    datum: "2023-01-12",
    art: "pruefung",
    dauer_min: 90,
    max: 100,
    unberuehrt: false,
    teilaufgaben: [{ nr: "1", punkte: 100, typ: null, familie: null, hauptknoten: null, themen: ["T1"] }],
};
const ki = {
    id: "P2",
    titel: "KI-Probeprüfung 1",
    datum: null,
    art: "ki_probe",
    dauer_min: 90,
    max: 90,
    unberuehrt: false,
    teilaufgaben: [{ nr: "1", punkte: 90, typ: null, familie: null, hauptknoten: null, themen: ["T1"] }],
    ki: "ungeprueft",
};
const heatmap = { familien: [], kapitel: [], ohne_familie_punkte: 0, ohne_familie_teilaufgaben: 0 };
function daten(pruefungen) {
    return { pruefungen, heatmap, vorschlag: null, kaputt: [] };
}
const bereit = {
    bereit: true,
    key_da: true,
    grund: null,
    kosten_usd: 0.42,
    plan: {
        dauer_min: 90,
        max: 90,
        themen: [{ thema: "T1", titel: "Fermigas", punkte: 90, grund: "kam in 2 von 2 Prüfungen" }],
    },
};
const ohneKey = { ...bereit, bereit: false, key_da: false, grund: "Ohne API-Schlüssel bleibt der Tutor still." };
async function zeige(el) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(el));
    await act(async () => { });
    await act(async () => { });
    return wurzel;
}
const knopf = (w, text) => [...w.querySelectorAll("button")].find((b) => b.textContent?.includes(text));
async function klick(w, text) {
    await act(async () => knopf(w, text).click());
    await act(async () => { });
}
function bereite(p, stand, mini = leererMini, a = ausblick) {
    vi.mocked(api.altpruefungen).mockResolvedValue(daten(p));
    vi.mocked(api.pruefbereich).mockResolvedValue({ ausblick: a, plan: bereit.plan, mini });
    if (stand)
        vi.mocked(api.kiProbeStand).mockResolvedValue(stand);
    else
        vi.mocked(api.kiProbeStand).mockRejectedValue(new Error("nope"));
}
beforeEach(() => vi.clearAllMocks());
describe("Prüfungsbereich", () => {
    it("says the outlook is uncertain and shows no percentages", async () => {
        bereite([echt], ohneKey);
        const w = await zeige(_jsx(Altpruefungen, { fachId: "F", onProbe: () => { }, version: 0 }));
        expect(w.textContent).toContain("Was kommen könnte");
        expect(w.textContent).toContain("keine Vorhersage");
        const zeile = w.querySelector(".ausblick-tabelle tbody tr");
        expect(zeile.getAttribute("title")).toBe("in 2 von 2 Prüfungen, etwa 13 Punkte");
        expect(zeile.querySelector('[role="img"]')?.getAttribute("aria-label")).toBe("Kam vor");
        expect(zeile.textContent).toContain("2/2");
        expect(w.textContent).toContain("Bisher nicht gefragt, kann trotzdem kommen: Phononen");
        expect(w.textContent).toContain("Eine Teilaufgabe nennt kein Thema");
        expect(w.textContent).not.toContain("%");
    });
    it("shows no outlook without material", async () => {
        bereite([], ohneKey, leererMini, null);
        const w = await zeige(_jsx(Altpruefungen, { fachId: "F", onProbe: () => { }, version: 0 }));
        expect(w.textContent).not.toContain("Was kommen könnte");
    });
    it("offers to generate only with a key, and names the cost before anything is paid", async () => {
        bereite([echt], ohneKey);
        const ohne = await zeige(_jsx(Altpruefungen, { fachId: "F", onProbe: () => { }, version: 0 }));
        expect(knopf(ohne, "Probeprüfung erzeugen")).toBeUndefined();
        bereite([echt], bereit);
        vi.mocked(api.kiProbeErzeugen).mockResolvedValue({ pruefung: "P2", titel: "KI-Probeprüfung 1", kosten_usd: 0.3, warnungen: [] });
        const w = await zeige(_jsx(Altpruefungen, { fachId: "F", onProbe: () => { }, version: 0 }));
        await klick(w, "Probeprüfung erzeugen");
        expect(w.textContent).toContain("höchstens 0,42 $");
        expect(w.textContent).toContain("kam in 2 von 2 Prüfungen");
        expect(api.kiProbeErzeugen).not.toHaveBeenCalled();
        await klick(w, "Jetzt erzeugen");
        expect(api.kiProbeErzeugen).toHaveBeenCalledTimes(1);
        expect(w.textContent).toContain("bleibt ungeprüft");
    });
    it("says when the budget does not reach, without a button", async () => {
        bereite([echt], { ...bereit, bereit: false, grund: "Das KI-Budget reicht für diese Prüfung nicht." });
        const w = await zeige(_jsx(Altpruefungen, { fachId: "F", onProbe: () => { }, version: 0 }));
        expect(knopf(w, "Probeprüfung erzeugen")).toBeUndefined();
        expect(w.textContent).toContain("reicht für diese Prüfung nicht");
    });
    it("keeps generated exams apart, marked, and open to confirmation", async () => {
        bereite([echt, ki], null);
        const start = vi.fn();
        const w = await zeige(_jsx(Altpruefungen, { fachId: "F", onProbe: start, version: 0 }));
        const block = w.querySelector(".ki-proben");
        expect(block.textContent).toContain("KI-Probeprüfung 1");
        expect(block.textContent).toContain("ungeprüft");
        expect(block.textContent).not.toContain("Altprüfung 2023");
        await klick(w, "Stimmt, als geprüft markieren");
        expect(api.kiProbeBestaetigen).toHaveBeenCalledWith("P2");
        await act(async () => block.querySelector("button:not(.hilfe-zeichen)").click());
        expect(start.mock.calls[0][0].pruefung.id).toBe("P2");
    });
    it("leaves generated exams out of the tasks", async () => {
        const fach = { id: "F", titel: "E4", themen: [] };
        const w = await zeige(_jsx(Aufgaben, { fach: fach, daten: daten([echt, ki]), blaetter: [], blattOffen: null, onBlattOffen: () => { }, onBlattGeaendert: () => { }, uebungen: [], gemischt: [], onLektion: () => { } }));
        expect(w.textContent).toContain("Altprüfung 2023");
        expect(w.textContent).not.toContain("KI-Probeprüfung");
    });
    it("runs a mini-test from the free topics and shows what waits for stage A", async () => {
        const mini = {
            frei: [{ thema: "T1", titel: "Fermigas", fragen: 3 }],
            warten: [{ thema: "T2", titel: "Phononen", fragen: 2 }],
            zuletzt: null,
        };
        bereite([], null, mini, null);
        vi.mocked(api.miniStarten).mockResolvedValue({
            sitzung: "S",
            fragen: [
                {
                    karte: "K1",
                    frage: "Was gilt?",
                    optionen: [
                        { index: 1, text: "richtig" },
                        { index: 0, text: "falsch" },
                    ],
                    mehrfach: false,
                    thema_titel: "Fermigas",
                },
            ],
        });
        vi.mocked(api.miniAntworten).mockResolvedValue({ richtig: true, richtige: [1], erklaerung: "Weil." });
        vi.mocked(api.miniBeenden).mockResolvedValue({ fragen: 1, richtig: 1, am: "2026-10-31", haken: [] });
        const w = await zeige(_jsx(Altpruefungen, { fachId: "F", onProbe: () => { }, version: 0 }));
        expect(w.textContent).toContain("Noch nicht: Phononen");
        await klick(w, "Mini-Test starten");
        expect(api.miniStarten).toHaveBeenCalledWith("F", null);
        expect(knopf(w, "Prüfen").disabled).toBe(true);
        await klick(w, "richtig");
        await klick(w, "Prüfen");
        expect(api.miniAntworten).toHaveBeenCalledWith("S", "K1", [1], false);
        expect(w.textContent).toContain("Weil.");
        const miniOptionen = [...w.querySelectorAll("button.mini-option")];
        expect(miniOptionen[0].classList.contains("richtig")).toBe(true);
        expect(miniOptionen[0].getAttribute("aria-pressed")).toBe("true");
        expect(miniOptionen[0].querySelector(".mini-option-symbol")?.textContent).toBe("✓");
        expect(miniOptionen[1].classList.contains("richtig")).toBe(false);
        expect(miniOptionen[1].classList.contains("falsch")).toBe(false);
        expect(miniOptionen[1].querySelector(".mini-option-symbol")).toBeNull();
        const badges = [...w.querySelectorAll(".mini-optionen .status")].map((s) => s.textContent);
        expect(badges).toEqual(["richtig"]);
        await klick(w, "Auswertung");
        expect(api.miniBeenden).toHaveBeenCalledWith("S");
        expect(w.textContent).toContain("1 von 1 richtig");
    });
    it("marks mini-test options with ✓/✗ and distinguishes unchosen correct options", async () => {
        const mini = {
            frei: [{ thema: "T1", titel: "Fermigas", fragen: 1 }],
            warten: [],
            zuletzt: null,
        };
        bereite([], null, mini, null);
        vi.mocked(api.miniStarten).mockResolvedValue({
            sitzung: "S2",
            fragen: [
                {
                    karte: "K2",
                    frage: "Was gilt?",
                    optionen: [
                        { index: 0, text: "A (richtig)" },
                        { index: 1, text: "B (richtig)" },
                        { index: 2, text: "C (falsch)" },
                    ],
                    mehrfach: true,
                    thema_titel: "Fermigas",
                },
            ],
        });
        vi.mocked(api.miniAntworten).mockResolvedValue({ richtig: false, richtige: [0, 1], erklaerung: "Erklärung" });
        const w = await zeige(_jsx(Altpruefungen, { fachId: "F", onProbe: () => { }, version: 0 }));
        await klick(w, "Mini-Test starten");
        await klick(w, "A (richtig)");
        await klick(w, "C (falsch)");
        await klick(w, "Prüfen");
        const optionen = [...w.querySelectorAll("button.mini-option")];
        // Option 0: chosen, right
        expect(optionen[0].classList.contains("richtig")).toBe(true);
        expect(optionen[0].getAttribute("aria-pressed")).toBe("true");
        expect(optionen[0].querySelector(".mini-option-symbol")?.textContent).toBe("✓");
        // Option 1: unchosen, right
        expect(optionen[1].classList.contains("richtig")).toBe(true);
        expect(optionen[1].getAttribute("aria-pressed")).toBe("false");
        expect(optionen[1].querySelector(".mini-option-symbol")?.textContent).toBe("✓");
        // Option 2: chosen, false
        expect(optionen[2].classList.contains("falsch")).toBe(true);
        expect(optionen[2].getAttribute("aria-pressed")).toBe("true");
        expect(optionen[2].querySelector(".mini-option-symbol")?.textContent).toBe("✗");
        const badges = [...w.querySelectorAll(".mini-optionen .status")].map((s) => s.textContent);
        expect(badges).toEqual(["richtig", "richtig, nicht gewählt", "falsch gewählt"]);
    });
    it("offers no mini-test while nothing is free", async () => {
        const mini = { frei: [], warten: [{ thema: "T2", titel: "Phononen", fragen: 2 }], zuletzt: null };
        bereite([], null, mini, null);
        const w = await zeige(_jsx(Altpruefungen, { fachId: "F", onProbe: () => { }, version: 0 }));
        expect(knopf(w, "Mini-Test starten")).toBeUndefined();
        expect(w.textContent).toContain("nur zu einem bekannten Thema");
    });
});
describe("Texte", () => {
    it("words only, rounded points", () => {
        expect(einordnungText("oft")).toBe("Kam oft");
        expect(einordnungText("nur_uebung")).toBe("Nur in Übungen");
        const t = { thema: "T", titel: "X", einordnung: "kam", pruefungen: 1, punkte: 3.33, uebungen: 2, zuletzt: null };
        expect(ausblickZahlen(t, 1)).toBe("in 1 von 1 Prüfung, etwa 3 Punkte, 2 Übungen");
        expect(ausblickZahlen({ ...t, pruefungen: 0, uebungen: 0 }, 1)).toBe("");
    });
    it("names the state of a generated exam", () => {
        expect(kiStandText({ ki: "ungeprueft" })).toContain("ungeprüft");
        expect(kiStandText({ ki: "geprueft", ki_bestaetigt: "rechnung" })).toContain("durchgerechnet");
        expect(kiStandText({ ki: "geprueft", ki_bestaetigt: "nutzer" })).toContain("durchgesehen");
    });
    it("formats cost and result", () => {
        expect(kostenText(0.4)).toBe("höchstens 0,40 $");
        expect(miniText({ richtig: 7, fragen: 10 })).toBe("7 von 10 richtig");
    });
});
