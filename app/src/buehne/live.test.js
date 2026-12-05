// @vitest-environment happy-dom
import { afterEach, describe, expect, it } from "vitest";
import { Bruecke } from "../applet/bruecke";
import { testFeder } from "../applet/test-applet";
import { anmelden, appletStand, passendesPreset, sichtbaresApplet } from "./live";
const iframe = { postMessage() { } };
const aufraeumen = [];
function rahmen(verdeckt = () => false) {
    const el = document.createElement("div");
    document.body.appendChild(el);
    const bruecke = new Bruecke(iframe);
    aufraeumen.push(anmelden(el, testFeder.meta, bruecke, verdeckt), () => el.remove());
    const sende = (n, quelle = iframe) => bruecke.annehmen(quelle, { protokoll: 1, ...n });
    return { el, sende };
}
describe("live values of the applet on screen (BUEHNE-8)", () => {
    afterEach(() => {
        for (const f of aufraeumen.splice(0))
            f();
    });
    it("reports slider values, measured values and the preset that is set", () => {
        expect(appletStand()).toBeNull();
        const { sende } = rahmen();
        expect(appletStand()).toEqual({ key: "test-feder", preset: null, werte: {}, messwerte: {}, t: null });
        sende({ typ: "stand", werte: { A: 0.1, D: 4, m: 4 } });
        sende({ typ: "wert", name: "T", wert: 6.28, nr: 1 });
        const s = appletStand();
        expect(s).toMatchObject({ preset: "masse-x4", werte: { A: 0.1, D: 4, m: 4 }, messwerte: { T: 6.28 } });
        expect(Date.parse(s.t)).not.toBeNaN();
        sende({ typ: "stand", werte: { A: 0.1, D: 4, m: 3 } });
        expect(appletStand().preset).toBeNull();
    });
    it("takes only names of meta.json and only messages of its own frame", () => {
        const { sende } = rahmen();
        sende({ typ: "stand", werte: { m: 2, fremd: 1, constructor: 5 } });
        sende({ typ: "wert", name: "toString", wert: 1 });
        sende({ typ: "stand", werte: { m: 9 } }, {});
        sende({ typ: "stand", werte: { m: "9" } });
        expect(appletStand()?.werte).toEqual({ m: 2 });
        expect(appletStand()?.messwerte).toEqual({});
    });
    it("leaves out measured values the learner cannot see", () => {
        let zu = true;
        const { sende } = rahmen(() => zu);
        sende({ typ: "wert", name: "T", wert: 6.28 });
        expect(appletStand().messwerte).toEqual({});
        zu = false;
        expect(appletStand().messwerte).toEqual({ T: 6.28 });
    });
    it("takes the newest frame on screen, not one under a hidden view or gone", () => {
        const unten = rahmen();
        unten.sende({ typ: "stand", werte: { m: 1 } });
        const oben = rahmen();
        oben.sende({ typ: "stand", werte: { m: 2 } });
        expect(appletStand().werte).toEqual({ m: 2 });
        const verdeckt = document.createElement("div");
        verdeckt.hidden = true;
        document.body.appendChild(verdeckt);
        verdeckt.appendChild(oben.el);
        expect(appletStand().werte).toEqual({ m: 1 });
        unten.el.remove();
        expect(appletStand()).toBeNull();
        aufraeumen.push(() => verdeckt.remove());
    });
    it("a preset matches only when all its values are set", () => {
        expect(passendesPreset(testFeder.meta, { A: 0.1, D: 4, m: 1 })).toBe("grundzustand");
        expect(passendesPreset(testFeder.meta, { A: 0.1, D: 4 })).toBeNull();
    });
});
describe("a tafel in the frame (BUEHNE-6)", () => {
    it("has a picture but no live values of an applet", () => {
        const el = document.createElement("div");
        document.body.appendChild(el);
        const ab = anmelden(el, testFeder.meta, new Bruecke(iframe), () => false, true);
        expect(sichtbaresApplet()?.tafel).toBe(true);
        expect(appletStand()).toBeNull();
        ab();
        el.remove();
    });
});
