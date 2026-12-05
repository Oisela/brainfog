import { jsx as _jsx } from "react/jsx-runtime";
import { describe, expect, it } from "vitest";
import { renderToString } from "react-dom/server";
import { Feld, SchrittBlock } from "./Spieler";
import { Steuerung } from "./steuerung";
import { spielerTaste } from "./tasten";
import { fakeKern, schritt, stand } from "./testdaten";
/** Error types: „Woran lag's?“ and the highlighted mandatory check. The rules live in the core. */
const kein = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
const kontext = {
    phase: "schritt",
    imTextfeld: false,
    aufBedienelement: false,
    papier: false,
    pause: false,
    haengerZeile: false,
};
async function fertig() {
    for (let i = 0; i < 10; i++)
        await Promise.resolve();
}
function feldHtml(s) {
    const st = s.zustand().stand;
    return renderToString(_jsx(Feld, { steuerung: s, stand: st, aktuell: s.aktuell(), auswahl: [], setAuswahl: () => { }, onZurueck: () => { } }));
}
/** A solved step after a wrong answer of unknown type: the question shows. */
const mitFrage = stand({}, [
    schritt({ tor: "offen", versuch_moeglich: false, ergebnis: "richtig", geloest: true, woran_frage: true }),
]);
/** Answers like the core: a type or Esc ends the question, a type brings its sentence. */
function woranKern() {
    return fakeKern(mitFrage, (a, _t, vorher) => {
        const s = vorher.ansicht.schritte[0];
        if (a.art === "fehlertyp_weg")
            return stand({}, [{ ...s, woran_frage: false }]);
        if (a.art === "fehlertyp") {
            if (!s.woran_frage)
                throw "Gerade gibt es keinen Fehler zu benennen.";
            return stand({}, [{ ...s, woran_frage: false, fehler_satz: "Wieder Faktor/Vorzeichen – prüf beim nächsten Mal V." }]);
        }
        if (a.art === "ueberspringen")
            return stand({ ansicht: { ...vorher.ansicht, phase: "kernaussage" } });
        return vorher;
    });
}
describe("„Woran lag's?“", () => {
    it("shows the error types and a way to skip", async () => {
        const kern = woranKern();
        const s = new Steuerung(kern.api, () => 0);
        await s.starte("L", null);
        const html = feldHtml(s);
        expect(html).toContain("Woran lag&#x27;s?");
        for (const typ of ["modell", "gueltigkeit", "konzept", "faktor", "einheit", "mathe", "lesen", "zeit"]) {
            expect(html).toContain(`data-typ="${typ}"`);
        }
        expect(html).toContain("Faktor/Vorzeichen");
        expect(html).toContain('data-testid="woran-weg"');
    });
    it("is not there without the flag from the core", async () => {
        const s = new Steuerung(fakeKern(stand(), () => stand()).api, () => 0);
        await s.starte("L", null);
        expect(feldHtml(s)).not.toContain("woran-frage");
    });
    it("Esc drops the question first, without leaving the step", async () => {
        const kern = woranKern();
        const s = new Steuerung(kern.api, () => 0);
        await s.starte("L", null);
        const t = spielerTaste({ key: "Escape", ...kein }, { ...kontext, woranFrage: true });
        expect(t).toEqual({ art: "woran_weg" });
        expect(s.taste(t)).toBe(true);
        await fertig();
        expect(kern.aufrufe.map((a) => a.aktion)).toEqual([{ art: "fehlertyp_weg" }]);
        expect(s.aktuell()?.woran_frage).toBe(false);
        expect(feldHtml(s)).not.toContain("woran-frage");
        // The next Esc leaves the step as always.
        const weiter = spielerTaste({ key: "Escape", ...kein }, { ...kontext, woranFrage: false });
        expect(weiter).toEqual({ art: "ueberspringen" });
    });
    it("the Haenger line still goes first on Esc", () => {
        const t = spielerTaste({ key: "Escape", ...kein }, { ...kontext, haengerZeile: true, woranFrage: true });
        expect(t).toEqual({ art: "haenger_weg" });
    });
    it("Esc without a question on screen is not swallowed", async () => {
        const s = new Steuerung(fakeKern(stand(), () => stand()).api, () => 0);
        await s.starte("L", null);
        expect(s.taste({ art: "woran_weg" })).toBe(false);
    });
    it("one click names the type and shows the sentence", async () => {
        const kern = woranKern();
        const s = new Steuerung(kern.api, () => 0);
        await s.starte("L", null);
        await s.tu({ art: "fehlertyp", typ: "faktor" });
        expect(kern.aufrufe.map((a) => a.aktion)).toEqual([{ art: "fehlertyp", typ: "faktor" }]);
        const html = feldHtml(s);
        expect(html).not.toContain("woran-frage");
        expect(html).toContain('data-testid="fehler-satz"');
        expect(html).toContain("Wieder Faktor/Vorzeichen – prüf beim nächsten Mal V.");
    });
});
describe("mandatory check", () => {
    it("is highlighted and explains itself once", () => {
        const html = renderToString(_jsx(SchrittBlock, { s: schritt({
                checks: [
                    { buchstabe: "E", text: "Sekunden?", pflicht: false },
                    { buchstabe: "V", text: "Vorzeichen?", pflicht: true },
                ],
            }), aktuell: true, onErklaerung: () => { } }));
        expect(html).toMatch(/<li class="pflicht" data-pflicht="">.*Vorzeichen/);
        expect(html).toContain("Pflicht</span>");
        expect(html).toContain("bis er dreimal sauber war");
        // The other check stays plain.
        expect(html).toMatch(/<li><span class="schritt-check-name">Einheit<\/span>/);
    });
    it("no highlight without a mandatory check", () => {
        const html = renderToString(_jsx(SchrittBlock, { s: schritt({ checks: [{ buchstabe: "E", text: "Sekunden?", pflicht: false }] }), aktuell: true, onErklaerung: () => { } }));
        expect(html).not.toContain("pflicht");
    });
});
