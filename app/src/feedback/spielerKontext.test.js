import { beforeEach, describe, expect, it } from "vitest";
import { Steuerung } from "../lernen/steuerung";
import { fakeKern, schritt, stand } from "../lernen/testdaten";
import { leseKontext, loescheLektionKontext, setzeKontext, setzeKontextZurueck } from "./kontext";
import { eingabeAus, kontextAusStand, mitFeedbackKontext } from "./spielerKontext";
beforeEach(() => {
    setzeKontextZurueck();
    setzeKontext({ ansicht: "lernen" });
});
const LEKTION = "01M61H2CRWABBTQCJQ6750P1X2";
function mitPhase(phase, teil = {}) {
    const s = stand();
    return { ...s, ansicht: { ...s.ansicht, phase, ...teil } };
}
describe("kontextAusStand", () => {
    it("takes lesson, current step and level of a running step", () => {
        const s = stand({}, [schritt({ id: "s-eins" }), schritt({ id: "s-zwei" })]);
        expect(kontextAusStand(s)).toEqual({ lektion: LEKTION, schritt: "s-zwei", stufe: "C" });
    });
    it("has no step outside the step phase", () => {
        expect(kontextAusStand(mitPhase("einleitung")).schritt).toBeNull();
        expect(kontextAusStand(mitPhase("kernaussage")).schritt).toBeNull();
        expect(kontextAusStand(mitPhase("beendet")).lektion).toBe(LEKTION);
    });
    it("clears the lesson once the core is back at `bereit`", () => {
        expect(kontextAusStand(mitPhase("bereit"))).toEqual({ lektion: null, schritt: null, stufe: null });
    });
});
describe("eingabeAus", () => {
    const offen = stand({}, [schritt({ wette: { frage: "?", optionen: ["a", "b"], stand: { stand: "offen" } } })]);
    const zahlWette = stand({}, [schritt({ wette: { frage: "?", optionen: [], stand: { stand: "offen" } } })]);
    it("keeps what the learner typed or chose", () => {
        expect(eingabeAus({ art: "versuch", text: "omega = sqrt(D/m)" }, null)).toBe("omega = sqrt(D/m)");
        expect(eingabeAus({ art: "ende", kernaussage: "Die Feder bestimmt den Takt." }, null)).toBe("Die Feder bestimmt den Takt.");
        // Options are shown counting from 1 (the keys 1, 2, …), so the feedback does too.
        expect(eingabeAus({ art: "auswahl", wahl: [0, 2] }, null)).toBe("Auswahl 1, 3");
        expect(eingabeAus({ art: "wetten", wahl: 1 }, offen)).toBe("Wette: Option 2");
        expect(eingabeAus({ art: "wetten", wahl: "1,5 s" }, zahlWette)).toBe("Wette: 1,5 s");
    });
    it("ignores actions that are not an input", () => {
        const keine = [
            { art: "weiter" },
            { art: "hinweis" },
            { art: "eingabe" },
            { art: "uhr" },
            { art: "denkfeld", fokus: true },
        ];
        for (const a of keine)
            expect(eingabeAus(a, null)).toBeUndefined();
    });
});
describe("mitFeedbackKontext", () => {
    it("fills the context while a lesson is played", async () => {
        const zwei = stand({}, [schritt({ id: "s-ansatz" }), schritt({ id: "s-zwei" })]);
        const kern = fakeKern(stand(), (a, _t, vorher) => (a.art === "weiter" ? zwei : vorher));
        const s = new Steuerung(mitFeedbackKontext(kern.api), () => 0);
        await s.starte(LEKTION, "C");
        expect(leseKontext()).toEqual({
            ansicht: "lernen",
            lektion: LEKTION,
            schritt: "s-ansatz",
            stufe: "C",
            letzte_eingabe: null,
        });
        await s.tu({ art: "versuch", text: "2,5 m/s" });
        expect(leseKontext().letzte_eingabe).toBe("2,5 m/s");
        // Typing and the clock are no input; the last answer stays.
        await s.tu({ art: "eingabe" });
        expect(leseKontext().letzte_eingabe).toBe("2,5 m/s");
        // A new step: the answer of the old one would mislead.
        await s.tu({ art: "weiter" });
        expect(leseKontext().schritt).toBe("s-zwei");
        expect(leseKontext().letzte_eingabe).toBeNull();
        s.beende();
    });
    it("keeps the input even if the core refuses it", async () => {
        const kern = fakeKern(stand(), () => {
            throw "Gerade nicht möglich.";
        });
        const s = new Steuerung(mitFeedbackKontext(kern.api), () => 0);
        await s.starte(LEKTION, "C");
        await s.tu({ art: "versuch", text: "x = ?" });
        expect(leseKontext().letzte_eingabe).toBe("x = ?");
        s.beende();
    });
    it("picks up a running lesson when the view comes back", async () => {
        const kern = fakeKern(stand({}, [schritt({ id: "s-weiter" })]), (_a, _t, v) => v);
        const s = new Steuerung(mitFeedbackKontext(kern.api), () => 0);
        await s.fortsetzen();
        expect(leseKontext().lektion).toBe(LEKTION);
        expect(leseKontext().schritt).toBe("s-weiter");
        s.beende();
    });
    it("restores the last input after a view change back to the same step", async () => {
        const kern = fakeKern(stand({}, [schritt({ id: "s-bleibt" })]), (_a, _t, v) => v);
        const s = new Steuerung(mitFeedbackKontext(kern.api), () => 0);
        await s.starte(LEKTION, "C");
        await s.tu({ art: "versuch", text: "v = 3 m/s" });
        s.beende();
        // The shell clears the lesson fields on a view change; the player is built anew.
        loescheLektionKontext();
        const zurueck = new Steuerung(mitFeedbackKontext(kern.api), () => 0);
        await zurueck.fortsetzen();
        expect(leseKontext().schritt).toBe("s-bleibt");
        expect(leseKontext().letzte_eingabe).toBe("v = 3 m/s");
        zurueck.beende();
    });
    it("forwards everything else unchanged", async () => {
        const kern = fakeKern(stand(), (_a, _t, v) => v);
        const api = mitFeedbackKontext(kern.api);
        expect(api.codeUrl("a/b.js")).toBe("a/b.js");
        expect(await api.lektionen()).toEqual([]);
        expect(await api.applet("x")).toBeNull();
    });
});
