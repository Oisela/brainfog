import { describe, expect, it } from "vitest";
import { MAX_RUECKKEHR, nachNote, neueRunde, rundenTaste, waehle, wirkungSatz } from "./ablauf";
function karte(id, mc = false) {
    return {
        id,
        art: mc ? "mc" : "formel",
        frage: id,
        auftrag: "",
        antwort: "",
        gueltig_wenn: null,
        grenzfaelle: [],
        fallen: [],
        optionen: [],
        richtig: [],
        stichworte_zuerst: mc,
        ohne_optionen: false,
        thema_titel: null,
        quelle: null,
        luecke: null,
    };
}
function taste(key, mods = {}) {
    return { key, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods };
}
const lage = (phase, mehr = {}) => ({ phase, imTextfeld: false, aufBedienelement: false, ...mehr });
describe("Runde", () => {
    it("goes on with the form the core names for a card that failed", () => {
        const frei = { ...karte("A"), ohne_optionen: true };
        const mc = karte("A", true);
        const r = nachNote(neueRunde([frei, karte("B")]), 1, mc);
        expect(r.schlange).toEqual([karte("B"), mc]);
        expect(nachNote(r, 3).phase).toBe("stichworte");
        // A card that goes on as it is keeps its form.
        expect(nachNote(neueRunde([frei, karte("B")]), 1, null).schlange[1]).toBe(frei);
    });
    it("starts a quick card with the question and multiple choice with the own words", () => {
        expect(neueRunde([karte("a")]).phase).toBe("frage");
        expect(neueRunde([karte("a", true)]).phase).toBe("stichworte");
        const r = nachNote(neueRunde([karte("a"), karte("b", true)]), 3);
        expect(r.schlange.map((k) => k.id)).toEqual(["b"]);
        expect(r.phase).toBe("stichworte");
    });
    it("sends a failed card to the back, a limited number of times", () => {
        let r = neueRunde([karte("a"), karte("b")]);
        r = nachNote(r, 1);
        expect(r.schlange.map((k) => k.id)).toEqual(["b", "a"]);
        r = nachNote(r, 3);
        for (let i = 0; i < MAX_RUECKKEHR - 1; i++)
            r = nachNote(r, 1);
        expect(r.schlange.map((k) => k.id)).toEqual(["a"]);
        expect(nachNote(r, 1).schlange).toEqual([]);
    });
    it("does not bring back a hard or a good card", () => {
        expect(nachNote(neueRunde([karte("a")]), 2).schlange).toEqual([]);
        expect(nachNote(neueRunde([karte("a")]), 3).schlange).toEqual([]);
    });
    it("chooses one option or several", () => {
        expect(waehle([1], 2, false)).toEqual([2]);
        expect(waehle([1], 2, true)).toEqual([1, 2]);
        expect(waehle([1, 2], 1, true)).toEqual([2]);
    });
});
describe("rundenTaste", () => {
    it("turns a card with space and rates it with 1, 2 and 3", () => {
        expect(rundenTaste(taste(" "), lage("frage"))).toEqual({ art: "weiter" });
        expect(rundenTaste(taste("Enter"), lage("frage"))).toEqual({ art: "weiter" });
        expect(rundenTaste(taste("1"), lage("frage"))).toBeNull();
        expect(rundenTaste(taste("3"), lage("antwort"))).toEqual({ art: "note", note: 3 });
        expect(rundenTaste(taste("4"), lage("antwort"))).toBeNull();
        expect(rundenTaste(taste(" "), lage("antwort"))).toBeNull();
    });
    it("opens the card with E, but not while typing", () => {
        expect(rundenTaste(taste("e"), lage("frage"))).toEqual({ art: "bearbeiten" });
        expect(rundenTaste(taste("E", { shiftKey: true }), lage("antwort"))).toBeNull();
        expect(rundenTaste(taste("e"), lage("stichworte", { imTextfeld: true }))).toBeNull();
    });
    it("ends with Esc from anywhere, also while typing", () => {
        for (const phase of ["frage", "antwort", "stichworte", "optionen", "ergebnis"]) {
            expect(rundenTaste(taste("Escape"), lage(phase, { imTextfeld: true }))).toEqual({ art: "ende" });
        }
        expect(rundenTaste(taste("Escape", { shiftKey: true }), lage("frage"))).toBeNull();
    });
    it("leaves the text to the field and the keys of a button to the button", () => {
        expect(rundenTaste(taste(" "), lage("stichworte", { imTextfeld: true }))).toBeNull();
        expect(rundenTaste(taste("2"), lage("stichworte", { imTextfeld: true }))).toBeNull();
        expect(rundenTaste(taste(" "), lage("frage", { aufBedienelement: true }))).toBeNull();
        expect(rundenTaste(taste("w", { altKey: true }), lage("stichworte", { imTextfeld: true }))).toEqual({
            art: "weiss_nicht",
        });
    });
    it("picks options by number and checks with space", () => {
        expect(rundenTaste(taste("2"), lage("optionen"))).toEqual({ art: "option", nr: 1 });
        expect(rundenTaste(taste(" "), lage("optionen"))).toEqual({ art: "weiter" });
        expect(rundenTaste(taste(" "), lage("ergebnis"))).toEqual({ art: "weiter" });
    });
    it("ignores held keys and global shortcuts", () => {
        expect(rundenTaste(taste("3", { repeat: true }), lage("antwort"))).toBeNull();
        expect(rundenTaste(taste("1", { ctrlKey: true }), lage("antwort"))).toBeNull();
    });
});
describe("wirkungSatz", () => {
    it("speaks of the effect in plain time", () => {
        const satz = (haelt_tage) => wirkungSatz({ karten: 5, haelt_tage });
        expect(satz(0)).toBe("Das hält bis morgen.");
        expect(satz(1)).toBe("Das hält bis morgen.");
        expect(satz(4)).toBe("Das hält jetzt rund 4 Tage.");
        expect(satz(8)).toBe("Das hält jetzt rund eine Woche.");
        expect(satz(21)).toBe("Das hält jetzt rund 3 Wochen.");
        expect(satz(30)).toBe("Das hält jetzt rund einen Monat.");
        expect(satz(90)).toBe("Das hält jetzt rund 3 Monate.");
    });
});
