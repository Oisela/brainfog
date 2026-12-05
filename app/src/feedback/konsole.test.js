import { beforeEach, describe, expect, it, vi } from "vitest";
import { KONSOLE_MAX, ZEILE_MAX, fangeKonsolenfehler, formatiere, leseFehler, merkeFehler, mitKonsolenfehlern, setzeFehlerZurueck, vergissFehler, } from "./konsole";
beforeEach(setzeFehlerZurueck);
const MITTAG = new Date(2026, 9, 29, 12, 3, 4);
describe("merkeFehler", () => {
    it("keeps only the newest errors, oldest first", () => {
        for (let i = 0; i < KONSOLE_MAX + 3; i++)
            merkeFehler(`Fehler ${i}`, MITTAG);
        const f = leseFehler();
        expect(f).toHaveLength(KONSOLE_MAX);
        expect(f[0]).toBe(`12:03:04 Fehler 3`);
        expect(f[KONSOLE_MAX - 1]).toBe(`12:03:04 Fehler ${KONSOLE_MAX + 2}`);
    });
    it("cuts long errors and puts them on one line", () => {
        merkeFehler("a\nb\r\nc", MITTAG);
        merkeFehler("x".repeat(ZEILE_MAX * 2), MITTAG);
        const [kurz, lang] = leseFehler();
        expect(kurz).toBe("12:03:04 a ⏎ b ⏎ c");
        expect(Array.from(lang).length).toBeLessThanOrEqual(ZEILE_MAX + 10);
        expect(lang.endsWith("…")).toBe(true);
    });
    it("hands out a copy", () => {
        merkeFehler("eins", MITTAG);
        leseFehler().push("zwei");
        expect(leseFehler()).toHaveLength(1);
    });
});
describe("vergissFehler", () => {
    it("sends an error only with the first feedback, keeps newer ones", () => {
        merkeFehler("alt", MITTAG);
        const erstes = mitKonsolenfehlern("Erstes.", leseFehler());
        vergissFehler(leseFehler());
        merkeFehler("neu", MITTAG);
        const zweites = mitKonsolenfehlern("Zweites.", leseFehler());
        expect(erstes).toContain("alt");
        expect(zweites).not.toContain("alt");
        expect(zweites).toContain("neu");
    });
});
describe("formatiere", () => {
    it("names errors by type and message", () => {
        expect(formatiere([new TypeError("x is undefined")])).toBe("TypeError: x is undefined");
        expect(formatiere(["Laden fehlgeschlagen:", 404, { pfad: "a" }])).toBe('Laden fehlgeschlagen: 404 {"pfad":"a"}');
    });
    it("survives values that cannot be serialized", () => {
        const ring = {};
        ring.selbst = ring;
        expect(formatiere([ring])).toBe("[object Object]");
    });
});
describe("mitKonsolenfehlern", () => {
    it("leaves the text alone without errors", () => {
        expect(mitKonsolenfehlern("Der Knopf fehlt.", [])).toBe("Der Knopf fehlt.");
    });
    it("appends the errors as their own section after the learner's text", () => {
        const t = mitKonsolenfehlern("Der Knopf fehlt.\n", ["12:03:04 TypeError: x"]);
        expect(t).toBe("Der Knopf fehlt.\n\n## Konsolenfehler\n\n- `12:03:04 TypeError: x`\n");
        // The title of the feedback file comes from the first line; it must stay the learner's.
        expect(t.split("\n")[0]).toBe("Der Knopf fehlt.");
    });
    it("keeps backticks in an error from breaking the code span", () => {
        expect(mitKonsolenfehlern("A", ["`x` fehlt"])).toContain("- `` `x` fehlt ``");
    });
});
describe("fangeKonsolenfehler", () => {
    function fakeFenster() {
        const lauscher = new Map();
        const konsole = { error: vi.fn() };
        const fenster = {
            console: konsole,
            addEventListener: (typ, f) => void lauscher.set(typ, f),
            removeEventListener: (typ) => void lauscher.delete(typ),
        };
        // Plain objects stand in for ErrorEvent and PromiseRejectionEvent (no DOM in node).
        const feuere = (typ, e) => lauscher.get(typ)?.(e);
        return { fenster, konsole, lauscher, feuere };
    }
    it("records console.error, uncaught errors and rejections, and can be undone", () => {
        const { fenster, konsole, lauscher, feuere } = fakeFenster();
        const original = konsole.error;
        const weg = fangeKonsolenfehler(fenster, () => MITTAG);
        fenster.console.error("Applet:", new Error("kaputt"));
        expect(original).toHaveBeenCalledWith("Applet:", expect.any(Error));
        feuere("error", { error: new RangeError("zu groß"), message: "Uncaught RangeError: zu groß" });
        feuere("unhandledrejection", { reason: "Vault fehlt" });
        feuere("error", { error: null, message: "Script error." });
        expect(leseFehler()).toEqual([
            "12:03:04 Applet: Error: kaputt",
            "12:03:04 RangeError: zu groß",
            "12:03:04 Unbehandelt: Vault fehlt",
            "12:03:04 Script error.",
        ]);
        weg();
        expect(fenster.console.error).toBe(original);
        expect(lauscher.size).toBe(0);
    });
    it("installs only once", () => {
        const { fenster } = fakeFenster();
        const weg = fangeKonsolenfehler(fenster, () => MITTAG);
        const zweites = fangeKonsolenfehler(fenster, () => MITTAG);
        fenster.console.error("einmal");
        expect(leseFehler()).toEqual(["12:03:04 einmal"]);
        zweites();
        weg();
    });
});
