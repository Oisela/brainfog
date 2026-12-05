import { jsx as _jsx } from "react/jsx-runtime";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderToString } from "react-dom/server";
import { Feld } from "./Spieler";
import { Steuerung } from "./steuerung";
import { spielerTaste } from "./tasten";
import { fakeKern, stand } from "./testdaten";
/** K6: the Haenger line "Kleiner machen · Parken · Pause". The rules live in the core. */
const kein = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false };
const kontext = {
    phase: "schritt",
    imTextfeld: false,
    aufBedienelement: false,
    papier: false,
    pause: false,
    haengerZeile: false,
};
const VIER_MIN = 240_000;
async function fertig() {
    for (let i = 0; i < 10; i++)
        await Promise.resolve();
}
function kontextAus(st, mehr = {}) {
    return {
        ...kontext,
        phase: st.ansicht.phase,
        papier: st.papier,
        pause: st.pause,
        haengerZeile: st.hilfe === "haenger_zeile",
        ...mehr,
    };
}
function drueck(s, key, mehr = {}, k = {}) {
    const st = s.zustand().stand;
    const t = spielerTaste({ key, ...kein, ...mehr }, kontextAus(st, k));
    return t ? s.taste(t) : false;
}
function arten(aufrufe) {
    return aufrufe.map((a) => a.aktion.art);
}
function wahlen(aufrufe) {
    return aufrufe.filter((a) => a.aktion.art === "haenger_wahl").map((a) => a.aktion);
}
function feldHtml(s) {
    const st = s.zustand().stand;
    return renderToString(_jsx(Feld, { steuerung: s, stand: st, aktuell: s.aktuell(), auswahl: [], setAuswahl: () => { }, onZurueck: () => { } }));
}
let jetzt = 0;
beforeEach(() => {
    vi.useFakeTimers();
    jetzt = 0;
});
afterEach(() => vi.useRealTimers());
/**
 * A fake that reads time and keys like the core: the line after 4 focused minutes or two Esc,
 * gone after a choice or dismissing, a break halts everything. Only the wiring is under test.
 */
function haengerKern() {
    let fokusSeit = null;
    let imFeld = 0;
    let esc = 0;
    let zeile = false;
    let pause = false;
    function antworte(a, t, vorher) {
        const gezaehlt = imFeld + (fokusSeit !== null && !pause ? t - fokusSeit : 0);
        switch (a.art) {
            case "denkfeld":
                imFeld = gezaehlt;
                fokusSeit = a.fokus ? t : null;
                break;
            case "ueberspringen":
                esc += 1;
                break;
            case "haenger_wahl":
            case "haenger_weg":
                if (a.art === "haenger_wahl" || zeile) {
                    imFeld = 0;
                    fokusSeit = fokusSeit === null ? null : t;
                    esc = 0;
                    zeile = false;
                }
                if (a.art === "haenger_wahl" && a.wahl === "pause")
                    pause = true;
                break;
            case "pause_ende":
                pause = false;
                if (fokusSeit !== null)
                    fokusSeit = t;
                break;
        }
        const jetztImFeld = a.art === "denkfeld" || a.art.startsWith("haenger") ? imFeld : gezaehlt;
        zeile = !pause && (zeile || esc >= 2 || jetztImFeld >= VIER_MIN);
        const naechste = pause || zeile || fokusSeit === null ? null : VIER_MIN - jetztImFeld;
        return { ...vorher, pause, hilfe: zeile ? "haenger_zeile" : "nichts", naechste_uhr_ms: naechste };
    }
    return antworte;
}
async function gestartet() {
    const kern = fakeKern(stand(), haengerKern());
    const s = new Steuerung(kern.api, () => jetzt);
    await s.starte("x", null);
    return { s, kern };
}
/** Line visible after two Esc; the calls up to there are dropped. */
async function mitZeile() {
    const g = await gestartet();
    drueck(g.s, "Escape");
    drueck(g.s, "Escape");
    await fertig();
    expect(g.s.zustand().stand?.hilfe).toBe("haenger_zeile");
    g.kern.aufrufe.length = 0;
    return g;
}
describe("Haenger line appears", () => {
    it("after 4 min of focused thinking, not a millisecond earlier", async () => {
        const { s, kern } = await gestartet();
        await s.tu({ art: "denkfeld", fokus: true });
        jetzt = VIER_MIN - 1;
        vi.advanceTimersByTime(VIER_MIN - 1);
        await fertig();
        expect(arten(kern.aufrufe)).toEqual(["denkfeld"]);
        expect(feldHtml(s)).not.toContain("Kleiner machen");
        jetzt = VIER_MIN;
        vi.advanceTimersByTime(1);
        await fertig();
        expect(arten(kern.aufrufe)).toEqual(["denkfeld", "uhr"]);
        const html = feldHtml(s);
        expect(html).toContain("Kleiner machen");
        expect(html).toContain("Parken");
        expect(html).toContain("Pause");
    });
    it("after Esc twice", async () => {
        const { s, kern } = await gestartet();
        expect(drueck(s, "Escape")).toBe(true);
        await fertig();
        expect(feldHtml(s)).not.toContain("Kleiner machen");
        expect(drueck(s, "Escape")).toBe(true);
        await fertig();
        expect(arten(kern.aufrufe)).toEqual(["ueberspringen", "ueberspringen"]);
        expect(feldHtml(s)).toContain("Kleiner machen");
    });
    it("never together with the glowing H", async () => {
        const { s } = await mitZeile();
        const html = feldHtml(s);
        expect(html).toContain("Kleiner machen");
        expect(html).not.toContain("leuchtet");
        // And the other way round: a glowing H shows no line.
        const h = new Steuerung(fakeKern(stand({ hilfe: "h_leuchten" }), (_a, _t, v) => v).api, () => jetzt);
        await h.starte("x", null);
        const htmlH = feldHtml(h);
        expect(htmlH).toContain("leuchtet");
        expect(htmlH).not.toContain("Kleiner machen");
    });
    it("without a next hint, with „Kleiner machen“ greyed out", async () => {
        const kleiner = /<button[^>]*disabled=""[^>]*>Kleiner machen/;
        for (const moeglich of [true, false]) {
            const s = new Steuerung(fakeKern(stand({ hilfe: "haenger_zeile", kleiner_moeglich: moeglich }), (_a, _t, v) => v).api, () => jetzt);
            await s.starte("x", null);
            const html = feldHtml(s);
            expect(kleiner.test(html)).toBe(!moeglich);
            expect(html).not.toMatch(/disabled=""[^>]*>Parken/);
            expect(html).not.toMatch(/disabled=""[^>]*>Pause/);
        }
    });
});
describe("Haenger line choices", () => {
    const FAELLE = [
        ["1", { art: "haenger_wahl", wahl: "kleiner_machen" }],
        ["2", { art: "haenger_wahl", wahl: "parken" }],
        ["3", { art: "haenger_wahl", wahl: "pause" }],
    ];
    for (const [taste, aktion] of FAELLE) {
        it(`Alt+${taste} sends exactly one choice, also from the thinking field`, async () => {
            const { s, kern } = await mitZeile();
            expect(drueck(s, taste, { altKey: true }, { imTextfeld: true })).toBe(true);
            // A held key and a second press after the line is gone send nothing more.
            drueck(s, taste, { altKey: true, repeat: true });
            await fertig();
            drueck(s, taste, { altKey: true });
            await fertig();
            expect(wahlen(kern.aufrufe)).toEqual([aktion]);
            expect(arten(kern.aufrufe)).toEqual(["haenger_wahl"]);
            expect(s.zustand().stand?.hilfe).toBe("nichts");
        });
    }
    it("two quick presses before the core answers send one choice", async () => {
        const { s, kern } = await mitZeile();
        expect(drueck(s, "2", { altKey: true })).toBe(true);
        expect(drueck(s, "2", { altKey: true })).toBe(true);
        expect(s.haenger({ art: "haenger_wahl", wahl: "pause" })).toBe(true);
        await fertig();
        expect(wahlen(kern.aufrufe)).toEqual([{ art: "haenger_wahl", wahl: "parken" }]);
    });
    it("digits without Alt stay with the step (options, bets) while the line shows", async () => {
        const { s, kern } = await mitZeile();
        drueck(s, "1");
        await fertig();
        expect(wahlen(kern.aufrufe)).toEqual([]);
    });
    it("without a visible line Alt+digit does nothing", async () => {
        const { s, kern } = await gestartet();
        expect(drueck(s, "1", { altKey: true })).toBe(false);
        await fertig();
        expect(kern.aufrufe).toEqual([]);
    });
    it("Esc dismisses the line without a choice and without leaving the step", async () => {
        const { s, kern } = await mitZeile();
        expect(drueck(s, "Escape")).toBe(true);
        await fertig();
        expect(arten(kern.aufrufe)).toEqual(["haenger_weg"]);
        expect(wahlen(kern.aufrufe)).toEqual([]);
        expect(feldHtml(s)).not.toContain("Kleiner machen");
        // The next Esc leaves the step again, as always.
        drueck(s, "Escape");
        await fertig();
        expect(arten(kern.aufrufe)).toEqual(["haenger_weg", "ueberspringen"]);
    });
    it("Pause shows the break until Esc, the clock stands", async () => {
        const { s, kern } = await mitZeile();
        drueck(s, "3", { altKey: true });
        await fertig();
        expect(s.zustand().stand?.pause).toBe(true);
        const html = feldHtml(s);
        expect(html).toContain("Pause");
        expect(html).toContain("Die Uhr steht");
        expect(html).not.toContain("Kleiner machen");
        jetzt = 3_600_000;
        vi.advanceTimersByTime(3_600_000);
        await fertig();
        expect(arten(kern.aufrufe)).toEqual(["haenger_wahl"]);
        expect(drueck(s, "Escape")).toBe(true);
        await fertig();
        expect(arten(kern.aufrufe)).toEqual(["haenger_wahl", "pause_ende"]);
        expect(s.zustand().stand?.pause).toBe(false);
        expect(wahlen(kern.aufrufe)).toHaveLength(1);
    });
});
