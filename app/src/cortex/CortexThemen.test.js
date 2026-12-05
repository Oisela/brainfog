import { jsx as _jsx } from "react/jsx-runtime";
// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { hilfsmittelSetzen } from "../api";
import { behaltensratenSetzen, grenzeTagSetzen, wichtigkeitSetzen } from "./befehle";
import { LernzeitJeTag, StufenZahlen } from "./CortexEinstellungen";
import { CortexThemen } from "./CortexThemen";
// A tiny vault in memory: what the commands write, the next read returns.
const vault = vi.hoisted(() => ({
    stufen: { linsen: "muss", prismen: "behalten" },
    raten: { muss: 0.95, behalten: 0.9, nicht_vergessen: 0.8 },
}));
vi.mock("./befehle", async (original) => ({
    ...(await original()),
    cortexThemen: vi.fn(async () => ({
        themen: [
            { thema: "linsen", titel: "Linsen", wichtigkeit: vault.stufen.linsen, gewaehlt: null, pruefungen: 3, anfang: true },
            { thema: "prismen", titel: "Prismen", wichtigkeit: vault.stufen.prismen, gewaehlt: "nutzer", pruefungen: 0, anfang: false },
        ],
        bereit: { muss: 1, bereit: 0, gesehen: 1, tage_bis: 12 },
        raten: { ...vault.raten },
    })),
    wichtigkeitSetzen: vi.fn(async (thema, wert) => {
        vault.stufen[thema] = wert;
    }),
    behaltensratenLesen: vi.fn(async () => ({ ...vault.raten })),
    behaltensratenSetzen: vi.fn(async (r) => {
        vault.raten = r;
    }),
    grenzeJeTagLesen: vi.fn(async () => [null, null, null, null, null, null, 0]),
    grenzeTagSetzen: vi.fn(async () => undefined),
}));
vi.mock("../api", async (original) => ({
    ...(await original()),
    hilfsmittelSetzen: vi.fn(async () => undefined),
}));
const fach = { id: "optik", titel: "Optik", angaben: { prof: null, hilfsmittel: { modus: "keine", text: "Taschenrechner" }, termine: [] } };
async function zeige(el) {
    globalThis.IS_REACT_ACT_ENVIRONMENT = true;
    const wurzel = document.createElement("div");
    document.body.appendChild(wurzel);
    const root = createRoot(wurzel);
    await act(async () => root.render(el));
    return {
        wurzel,
        weg: async () => {
            await act(async () => root.unmount());
            wurzel.remove();
        },
    };
}
async function tippe(feld, text) {
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(feld, text);
        feld.dispatchEvent(new Event("input", { bubbles: true }));
    });
}
describe("Cortex: Themen", () => {
    it("shows each topic's importance and a click changes it for good (Testpunkte 1, 2)", async () => {
        const { wurzel, weg } = await zeige(_jsx(CortexThemen, { fach: fach, onGeaendert: () => { } }));
        const zeile = (id) => wurzel.querySelector(`tr[data-thema="${id}"]`);
        expect(zeile("linsen").textContent).toContain("muss ich wirklich können");
        expect(zeile("linsen").textContent).toContain("Vorschlag");
        expect(zeile("linsen").textContent).toContain("3×");
        expect(zeile("linsen").querySelector(".cortex-kette .geschafft").getAttribute("aria-label")).toBe("Ansatz allein gefunden");
        expect([...zeile("linsen").querySelectorAll(".cortex-kette > span")].map((s) => s.textContent)).toEqual(["Σ", "➤", "⟳"]);
        expect(zeile("linsen").querySelectorAll(".cortex-kette .offen")).toHaveLength(2);
        expect(zeile("prismen").textContent).toContain("einfach behalten");
        expect(zeile("prismen").textContent).toContain("nur Karten");
        expect(wurzel.querySelector('[data-testid="cortex-bereit"]').textContent).toBe("0 von 1 wichtigen Themen sitzen.");
        expect(wurzel.textContent).toContain("Prüfung in 12 Tagen");
        await act(async () => zeile("prismen").querySelector("button").click());
        expect(wichtigkeitSetzen).toHaveBeenCalledWith("prismen", "nicht_vergessen");
        expect(zeile("prismen").textContent).toContain("nicht ganz vergessen");
        expect(zeile("prismen").textContent).toContain("selten");
        await weg();
        // Opened again, it still stands so.
        const wieder = await zeige(_jsx(CortexThemen, { fach: fach, onGeaendert: () => { } }));
        expect(wieder.wurzel.querySelector('tr[data-thema="prismen"]').textContent).toContain("nicht ganz vergessen");
        await wieder.weg();
    });
    it("switches the formula sheet at the subject and keeps its words (Testpunkt 5)", async () => {
        const geaendert = vi.fn();
        const { wurzel, weg } = await zeige(_jsx(CortexThemen, { fach: fach, onGeaendert: geaendert }));
        const schalter = wurzel.querySelector('[role="switch"]');
        expect(schalter.getAttribute("aria-checked")).toBe("false");
        await act(async () => schalter.click());
        expect(hilfsmittelSetzen).toHaveBeenCalledWith("optik", "eigene", "Taschenrechner");
        expect(geaendert).toHaveBeenCalled();
        await weg();
    });
    it("a given sheet switched off and on again stays given", async () => {
        const mit = (modus) => ({ ...fach, angaben: { ...fach.angaben, hilfsmittel: { modus, text: null } } });
        // The parent reloads the subject after each switch.
        function Fach() {
            const [f, setF] = useState(mit("gestellt"));
            return _jsx(CortexThemen, { fach: f, onGeaendert: () => setF((alt) => mit(alt.angaben.hilfsmittel.modus === "keine" ? "gestellt" : "keine")) });
        }
        const e = await zeige(_jsx(Fach, {}));
        const schalter = () => e.wurzel.querySelector('[role="switch"]');
        await act(async () => schalter().click());
        expect(hilfsmittelSetzen).toHaveBeenLastCalledWith("optik", "keine", null);
        expect(schalter().getAttribute("aria-checked")).toBe("false");
        await act(async () => schalter().click());
        expect(hilfsmittelSetzen).toHaveBeenLastCalledWith("optik", "gestellt", null);
        await e.weg();
    });
    it("a rate set in the settings shows in the list (Testpunkt 13)", async () => {
        const e = await zeige(_jsx(StufenZahlen, {}));
        const feld = e.wurzel.querySelector("#rate-behalten");
        expect(feld.value).toBe("0,90");
        await tippe(feld, "0,85");
        await act(async () => e.wurzel.querySelector('button[type="submit"]').click());
        expect(behaltensratenSetzen).toHaveBeenCalledWith({ muss: 0.95, behalten: 0.85, nicht_vergessen: 0.8 });
        expect(e.wurzel.textContent).toContain("Gespeichert.");
        // The range is the core's: its refusal shows as it comes.
        vi.mocked(behaltensratenSetzen).mockRejectedValueOnce("Jede Zahl liegt zwischen 0,70 und 0,99.");
        await tippe(feld, "0,5");
        await act(async () => e.wurzel.querySelector('button[type="submit"]').click());
        expect(behaltensratenSetzen).toHaveBeenLastCalledWith({ muss: 0.95, behalten: 0.5, nicht_vergessen: 0.8 });
        expect(e.wurzel.textContent).toContain("zwischen 0,70 und 0,99");
        await e.weg();
        const liste = await zeige(_jsx(CortexThemen, { fach: fach, onGeaendert: () => { } }));
        expect(liste.wurzel.querySelector(".cortex-legende").textContent).toContain("einfach behalten 0,85");
        await liste.weg();
    });
    it("saves the learning time of one weekday on leaving its field", async () => {
        const { wurzel, weg } = await zeige(_jsx(LernzeitJeTag, {}));
        const montag = wurzel.querySelector('input[aria-label="Lernzeit am Montag in Minuten"]');
        const sonntag = wurzel.querySelector('input[aria-label="Lernzeit am Sonntag in Minuten"]');
        expect([montag.value, sonntag.value]).toEqual(["", "0"]);
        await tippe(montag, "30");
        await act(async () => {
            montag.focus();
            montag.blur();
        });
        expect(grenzeTagSetzen).toHaveBeenCalledWith(0, 30);
        expect(wurzel.textContent).toContain("Montag gespeichert.");
        vi.mocked(grenzeTagSetzen).mockClear();
        await tippe(sonntag, "x");
        await act(async () => {
            sonntag.focus();
            sonntag.blur();
        });
        expect(grenzeTagSetzen).not.toHaveBeenCalled();
        expect(wurzel.textContent).toContain("0 ist ein freier Tag");
        await weg();
    });
});
