// @vitest-environment happy-dom
import { describe, expect, it, vi } from "vitest";
import * as htmlToImage from "html-to-image";
import { FEEDBACK_UI } from "./markierung";
import { BREITE_MAX, SCROLL_ATTR, base64Bytes, lageSchluessel, merkeScroll, nimmBildschirm, nimmMit, ohnePrefix, skalaFuer, wendeScrollAn, zeichneMarkierungen, } from "./screenshot";
describe("what the screenshot leaves out", () => {
    it("skips every element of the feedback UI (dialog, round button, marking layer)", () => {
        document.body.innerHTML = `<main><p>Lektion</p></main><button class="feedback-symbol" ${FEEDBACK_UI}></button>`;
        expect(nimmMit(document.querySelector("main"))).toBe(true);
        expect(nimmMit(document.querySelector("p").firstChild)).toBe(true);
        expect(nimmMit(document.querySelector(".feedback-symbol"))).toBe(false);
    });
});
describe("size", () => {
    it("is sharp on HiDPI screens but never wider than 1600 px", () => {
        expect(skalaFuer(1280, 1)).toBe(1);
        expect(skalaFuer(1280, 1.5)).toBe(BREITE_MAX / 1280);
        expect(skalaFuer(800, 1.5)).toBe(1.5);
        expect(skalaFuer(2560, 1)).toBe(0.5);
        expect(skalaFuer(1000, 0.5)).toBe(1);
    });
    it("counts the bytes of a base64 data URL and strips the prefix", () => {
        expect(base64Bytes("data:image/png;base64,QUJD")).toBe(3);
        expect(base64Bytes("data:image/png;base64,QUI=")).toBe(2);
        expect(base64Bytes("data:image/png;base64,QQ==")).toBe(1);
        expect(ohnePrefix("data:image/png;base64,QQ==")).toBe("QQ==");
    });
});
describe("scroll position", () => {
    it("notes scrolled elements and removes the note again", () => {
        document.body.innerHTML = `<main id="m"><div>a</div></main>`;
        const main = document.getElementById("m");
        Object.defineProperty(main, "scrollTop", { value: 120, configurable: true });
        const zurueck = merkeScroll(document.body);
        expect(main.getAttribute(SCROLL_ATTR)).toBe("0 120");
        zurueck();
        expect(main.hasAttribute(SCROLL_ATTR)).toBe(false);
    });
    it("moves the children of a scrolled element in the cloned SVG", () => {
        const svg = `<svg xmlns="http://www.w3.org/2000/svg"><foreignObject><div xmlns="http://www.w3.org/1999/xhtml">` +
            `<main ${SCROLL_ATTR}="0 120" style="overflow: auto;"><div style="color: red">a</div><p>b</p></main>` +
            `</div></foreignObject></svg>`;
        const neu = wendeScrollAn(svg);
        expect(neu).not.toContain(SCROLL_ATTR);
        expect(neu).toContain("color: red;translate: 0px -120px;");
        expect(neu).toMatch(/<p[^>]*style="translate: 0px -120px;"/);
        expect(wendeScrollAn("<svg/>")).toBe("<svg/>");
    });
});
function aufzeichnen() {
    const aufrufe = [];
    return {
        aufrufe,
        lineWidth: 1,
        strokeStyle: "",
        fillStyle: "",
        font: "",
        textAlign: "start",
        textBaseline: "alphabetic",
        strokeRect: (x, y, w, h) => aufrufe.push(`rect ${x} ${y} ${w} ${h}`),
        beginPath: () => { },
        arc: (x, y, r) => aufrufe.push(`pin ${x} ${y} ${r}`),
        fill: () => { },
        stroke: () => { },
        fillText: (t, x, y) => aufrufe.push(`text ${t} ${x} ${y}`),
    };
}
describe("drawing marks", () => {
    const m = (nr, x, y, b, h) => ({
        nr,
        text: "",
        rahmen: { x, y, b, h },
    });
    it("draws a frame and a numbered pin per mark, in PNG pixels", () => {
        const ctx = aufzeichnen();
        zeichneMarkierungen(ctx, [m(1, 100, 50, 40, 20), m(2, 300, 200, 0, 0)], 1.25, 1600, 1000);
        // Frame twice (white halo, red line), scaled by 1.25.
        expect(ctx.aufrufe.filter((a) => a === "rect 125 62.5 50 25")).toHaveLength(2);
        expect(ctx.aufrufe).toContain("pin 125 62.5 14");
        expect(ctx.aufrufe).toContain("text 1 125 63.5");
        // A point without size gets only its pin.
        expect(ctx.aufrufe.filter((a) => a.startsWith("rect"))).toHaveLength(2);
        expect(ctx.aufrufe).toContain("pin 375 250 14");
        expect(ctx.aufrufe).toContain("text 2 375 251");
    });
    it("keeps pins inside the picture", () => {
        const ctx = aufzeichnen();
        zeichneMarkierungen(ctx, [m(1, -20, -5, 10, 10), m(2, 2000, 900, 10, 10)], 1, 800, 600);
        expect(ctx.aufrufe).toContain("pin 11 11 11");
        expect(ctx.aufrufe).toContain("pin 789 589 11");
    });
});
describe("lageSchluessel", () => {
    const k = { ansicht: "lernen", lektion: "L1", schritt: "s2" };
    it("changes with the view, the step and any scroll position", () => {
        document.body.innerHTML = `<main id="m"><div>a</div></main>`;
        const vorher = lageSchluessel(k);
        expect(lageSchluessel(k)).toBe(vorher);
        expect(lageSchluessel({ ...k, schritt: "s3" })).not.toBe(vorher);
        expect(lageSchluessel({ ...k, ansicht: "heute" })).not.toBe(vorher);
        Object.defineProperty(document.getElementById("m"), "scrollTop", { value: 40, configurable: true });
        expect(lageSchluessel(k)).not.toBe(vorher);
    });
});
describe("nimmBildschirm", () => {
    it("yields to let the UI paint first and uses skipFonts: true", async () => {
        let yieldsTurn = false;
        setTimeout(() => {
            yieldsTurn = true;
        }, 0);
        const mockSvg = "data:image/svg+xml;charset=utf-8,%3Csvg%20xmlns%3D%22http%3A%2F%2Fwww.w3.org%2F2000%2Fsvg%22%2F%3E";
        let capturedOptions;
        const toSvgSpy = vi.spyOn(htmlToImage, "toSvg").mockImplementation(async (_node, options) => {
            capturedOptions = options;
            return mockSvg;
        });
        // Provide decode on HTMLImageElement in happy-dom if not present
        if (!Image.prototype.decode) {
            Image.prototype.decode = async () => { };
        }
        const doc = document.implementation.createHTMLDocument();
        doc.body.innerHTML = "<div>Inhalt</div>";
        Object.defineProperty(doc.documentElement, "clientWidth", { value: 800 });
        Object.defineProperty(doc.documentElement, "clientHeight", { value: 600 });
        const promise = nimmBildschirm(doc);
        // Before yielding, the screenshot promise hasn't executed heavy capture
        expect(capturedOptions).toBeUndefined();
        // Canvas on global document (alsBild uses global document)
        const origGlobalCreate = document.createElement.bind(document);
        document.createElement = ((tag, options) => {
            const el = origGlobalCreate(tag, options);
            if (tag === "canvas") {
                el.getContext = (() => ({
                    drawImage: () => { },
                }));
                el.toDataURL = () => "data:image/png;base64,QUJD";
            }
            return el;
        });
        try {
            const result = await promise;
            expect(yieldsTurn).toBe(true);
            expect(capturedOptions?.skipFonts).toBe(true);
            expect(result.dataUrl).toBe("data:image/png;base64,QUJD");
        }
        finally {
            document.createElement = origGlobalCreate;
            toSvgSpy.mockRestore();
        }
    });
});
