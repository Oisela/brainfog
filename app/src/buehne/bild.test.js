// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Bruecke } from "../applet/bruecke";
import { antworte, appletBild, aufMass, buehnenBild } from "./bild";
import { meldePdf } from "./zustand";
function applet() {
    const gesendet = [];
    const iframe = { postMessage: (n) => void gesendet.push(n) };
    const bruecke = new Bruecke(iframe);
    const antwort = (felder, quelle = iframe) => bruecke.annehmen(quelle, { protokoll: 1, typ: "bild", ...felder });
    return { bruecke, gesendet, antwort };
}
describe("picture of the stage (BUEHNE-8)", () => {
    afterEach(() => vi.useRealTimers());
    it("keeps the long edge within 1568 px and never enlarges", () => {
        expect(aufMass(3136, 1000)).toEqual([1568, 500]);
        expect(aufMass(1000, 4000)).toEqual([392, 1568]);
        expect(aufMass(800, 600)).toEqual([800, 600]);
    });
    it("asks the applet and takes only its answer to this request", async () => {
        const { bruecke, gesendet, antwort } = applet();
        const bild = appletBild(bruecke);
        const nr = gesendet[0].nr;
        expect(gesendet).toEqual([{ protokoll: 1, typ: "bild", nr }]);
        antwort({ nr: nr + 1, png: "data:image/png;base64,ALT" });
        antwort({ nr, png: "data:image/png;base64,FREMD" }, {});
        antwort({ nr, png: "data:text/html;base64,PGgxPg" });
        antwort({ nr, png: "data:image/png;base64,iVBOR" });
        expect(await bild).toBe("data:image/png;base64,iVBOR");
    });
    it("gives up when the applet does not answer", async () => {
        vi.useFakeTimers();
        const { bruecke } = applet();
        const bild = appletBild(bruecke, 3000);
        vi.advanceTimersByTime(3000);
        expect(await bild).toBeNull();
    });
    it("hands the picture to the shell with the state it was drawn in, or nothing", async () => {
        const abgelegt = [];
        const api = {
            bei: async () => () => { },
            ablegen: async (...a) => void abgelegt.push(a),
        };
        await antworte(api, { id: "01ANFRAGE" }, async () => "data:image/png;base64,iVBOR");
        expect(abgelegt).toHaveLength(1);
        expect(abgelegt[0][0]).toBe("01ANFRAGE");
        expect(abgelegt[0][1]).toBe("iVBOR");
        expect(abgelegt[0][2]).toHaveProperty("applet");
        // The state of the moment of the request, not of a view opened while the applet drew.
        await antworte(api, { id: "01DANACH" }, async () => {
            meldePdf({ datei: "danach.pdf", seite: 1 });
            return "data:image/png;base64,iVBOR";
        });
        meldePdf(null);
        expect(abgelegt[1][2].pdf).toBeNull();
        abgelegt.pop();
        await antworte(api, { id: "01LEER" }, async () => null);
        await antworte(api, { id: "01KAPUTT" }, async () => {
            throw new Error("tainted");
        });
        await antworte(api, { id: "01LEERE-LEINWAND" }, async () => "data:,");
        expect(abgelegt).toHaveLength(1);
    });
});
describe("picture of a PDF page (BUEHNE-8)", () => {
    const proto = HTMLCanvasElement.prototype;
    const vorher = { getContext: proto.getContext, toDataURL: proto.toDataURL };
    afterEach(() => {
        Object.assign(proto, vorher);
        document.body.innerHTML = "";
    });
    it("draws the page on screen within 1568 px, not one under a hidden view", async () => {
        const gemalt = [];
        proto.getContext = () => ({ fillRect() { }, drawImage: (q) => void gemalt.push(q.id) });
        proto.toDataURL = function () {
            return `data:image/png;base64,${this.width}x${this.height}`;
        };
        document.body.innerHTML =
            '<section class="pdf-fenster"><canvas id="oben"></canvas></section>' +
                '<div hidden><section class="pdf-fenster"><canvas id="unten"></canvas></section></div>';
        for (const c of document.querySelectorAll("canvas"))
            [c.width, c.height] = [3136, 1000];
        expect(await buehnenBild()).toBe("data:image/png;base64,1568x500");
        expect(gemalt).toEqual(["oben"]);
        document.getElementById("oben").remove();
        expect(await buehnenBild()).toBeNull();
    });
    it("draws the side it is asked for when the window shows two (BUEHNE-10)", async () => {
        const gemalt = [];
        proto.getContext = () => ({ fillRect() { }, drawImage: (q) => void gemalt.push(q.id) });
        proto.toDataURL = () => "data:image/png;base64,x";
        document.body.innerHTML =
            '<div class="buehne buehne-links"><section class="pdf-fenster"><canvas id="links"></canvas></section></div>' +
                '<div class="buehne"><section class="pdf-fenster"><canvas id="rechts"></canvas></section></div>';
        for (const c of document.querySelectorAll("canvas"))
            [c.width, c.height] = [100, 100];
        await buehnenBild(true);
        await buehnenBild();
        expect(gemalt).toEqual(["links", "rechts"]);
    });
    it("draws the highlight and the frame the tutor points at onto the page (BUEHNE-9)", async () => {
        const gemalt = [];
        proto.getContext = () => ({
            fillRect: (x, y, b, h) => void gemalt.push(`fill ${x} ${y} ${b} ${h}`),
            strokeRect: (x, y, b, h) => void gemalt.push(`rahmen ${x} ${y} ${b} ${h}`),
            drawImage() { },
        });
        proto.toDataURL = () => "data:image/png;base64,x";
        document.body.innerHTML =
            '<section class="pdf-fenster"><div class="pdf-blatt"><canvas></canvas>' +
                '<div class="pdf-marke" style="left: 10%; top: 50%; width: 20%; height: 5%"></div>' +
                '<div class="pdf-marke pdf-rahmen" style="left: 0%; top: 0%; width: 50%; height: 25%"></div></div></section>';
        const c = document.querySelector("canvas");
        [c.width, c.height] = [1000, 1400];
        expect(await buehnenBild()).toBe("data:image/png;base64,x");
        // First the white page, then the marks in pixels of the picture.
        expect(gemalt).toEqual(["fill 0 0 1000 1400", "fill 100 700 200 70", "rahmen 0 0 500 350"]);
    });
});
