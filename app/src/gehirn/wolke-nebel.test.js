import { describe, expect, it } from "vitest";
import { knoten } from "./testdaten";
import { baueWolke } from "./wolke-kraefte";
import { maleNebel, rgbVon } from "./wolke-nebel";
const FARBEN = ["#2b55a3", "#2e6b61"];
/** A canvas that records its stamps; the stamps are there already, so no document is needed. */
function nebel() {
    const stempel = FARBEN.map((f) => [f, { name: f }]);
    const bilder = [];
    const c = {
        globalAlpha: 1,
        globalCompositeOperation: "",
        setTransform: () => { },
        clearRect: () => { },
        drawImage: (b) => bilder.push({ name: b.name, alpha: c.globalAlpha, art: c.globalCompositeOperation }),
    };
    const leinwand = { width: 0, height: 0 };
    const n = { leinwand, c: c, stempel: new Map(stempel) };
    return { n, bilder };
}
describe("the areas behind the cloud", () => {
    it("reads the colors of the tokens", () => {
        expect(rgbVon("#2b55a3")).toBe("43,85,163");
        expect(rgbVon(" #abc ")).toBe("170,187,204");
        expect(rgbVon("rot")).toBe("128,128,128");
    });
    it("paints small, one stamp per node in the color of its area", () => {
        const { n, bilder } = nebel();
        const w = baueWolke([knoten("a"), knoten("b"), knoten("c")], [], undefined, (k) => (k.id === "a" ? 0 : k.id === "b" ? 1 : -1));
        w.punkte.forEach((p) => {
            p.x = 100;
            p.y = 100;
        });
        maleNebel(n, w, { dx: 0, dy: 0, k: 1 }, FARBEN, 600, 300);
        expect(n.leinwand.width).toBe(100);
        expect(n.leinwand.height).toBe(50);
        expect(bilder.map((b) => b.name)).toEqual(FARBEN);
        expect(bilder[0].art).toBe("lighter");
    });
    it("gives each node less the more there are, so a dense place does not burn out", () => {
        const stark = (anzahl) => {
            const { n, bilder } = nebel();
            const ks = Array.from({ length: anzahl }, (_, i) => knoten(`k${i}`));
            const w = baueWolke(ks, [], undefined, () => 0);
            w.punkte.forEach((p) => {
                p.x = 50;
                p.y = 50;
            });
            maleNebel(n, w, { dx: 0, dy: 0, k: 1 }, FARBEN, 300, 300);
            return bilder[0].alpha;
        };
        expect(stark(400)).toBeLessThan(stark(20));
    });
    it("leaves out what is far outside", () => {
        const { n, bilder } = nebel();
        const w = baueWolke([knoten("a"), knoten("b"), knoten("c")], [], undefined, () => 0);
        w.punkte.forEach((p) => {
            p.x = 100;
            p.y = 100;
        });
        w.punkte[1].x = 90000;
        maleNebel(n, w, { dx: 0, dy: 0, k: 1 }, FARBEN, 600, 300);
        expect(bilder).toHaveLength(2);
    });
});
