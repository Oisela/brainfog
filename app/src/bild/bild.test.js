import { describe, expect, it } from "vitest";
import { renderMarkdown } from "../markdown/render";
import { grossGroesse } from "./BildDialog";
import { alsDataUrl, dateiname, istAnhangPfad, istSvg, mimeVon, svgInFarbe, svgMitViewBox } from "./bild";
const bytes = (s) => new TextEncoder().encode(s).buffer;
describe("image paths", () => {
    it("accepts the same paths as the core", () => {
        for (const p of ["anhang/gitter.svg", "anhang/e4/bz.PNG", "anhang/a.jpeg", "anhang/a.webp"]) {
            expect(istAnhangPfad(p), p).toBe(true);
        }
        for (const p of [
            "",
            "anhang",
            "a.png",
            "bilder/a.png",
            "/anhang/a.png",
            "anhang/../vault.json",
            "anhang/./a.png",
            "anhang//a.png",
            "anhang\\a.png",
            "anhang/mein bild.png",
            "anhang/a.gif",
            "https://example.org/anhang/a.png",
            "C:/anhang/a.png",
        ]) {
            expect(istAnhangPfad(p), p).toBe(false);
        }
    });
    it("knows types and names", () => {
        expect(mimeVon("anhang/a.JPG")).toBe("image/jpeg");
        expect(mimeVon("anhang/a.svg")).toBe("image/svg+xml");
        expect(mimeVon("anhang/a.gif")).toBeNull();
        expect(istSvg("anhang/a.SVG")).toBe(true);
        expect(dateiname("anhang/e4/bz.svg")).toBe("bz.svg");
    });
});
describe("data URLs", () => {
    it("writes the theme's ink into currentColor of an SVG", () => {
        const svg = '<svg stroke="currentColor"><text fill="currentcolor">m</text><rect stroke="#c0392b"/></svg>';
        expect(svgInFarbe(svg, "#e5e6e3")).toBe('<svg stroke="#e5e6e3"><text fill="#e5e6e3">m</text><rect stroke="#c0392b"/></svg>');
        // Without a known ink the SVG stays as it is.
        expect(svgInFarbe(svg, "")).toBe(svg);
        const url = alsDataUrl(bytes(svg), "anhang/a.svg", "#e5e6e3");
        expect(url.startsWith("data:image/svg+xml;charset=utf-8,")).toBe(true);
        const inhalt = decodeURIComponent(url.slice(url.indexOf(",") + 1));
        expect(inhalt).not.toMatch(/currentcolor/i);
        expect(inhalt).toContain("#c0392b");
    });
    it("encodes raster images as base64", () => {
        const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 255]).buffer;
        expect(alsDataUrl(png, "anhang/a.png", "#fff")).toBe("data:image/png;base64,iVBORwD/");
        expect(alsDataUrl(png, "anhang/a.jpg", "")).toMatch(/^data:image\/jpeg;base64,/);
    });
    it("keeps large images in one piece", () => {
        const gross = new Uint8Array(100_000).fill(65).buffer;
        const url = alsDataUrl(gross, "anhang/a.webp", "");
        expect(atob(url.slice(url.indexOf(",") + 1)).length).toBe(100_000);
    });
});
describe("Markdown images", () => {
    it("turn into a placeholder only for paths under anhang/", () => {
        const html = renderMarkdown("Sieh ![Gitter mit Basis](anhang/gitter.svg) an.");
        expect(html).toContain('<span class="anhang-bild" data-anhang="anhang/gitter.svg" data-alt="Gitter mit Basis">');
        expect(html).not.toContain("<img");
    });
    it("never load web or outside paths", () => {
        for (const ziel of ["https://example.org/a.png", "../geheim.png", "anhang/a.gif"]) {
            const html = renderMarkdown(`![x](${ziel})`);
            expect(html, ziel).not.toContain("anhang-bild");
            expect(html, ziel).not.toContain("<img");
        }
    });
    it("escapes the alt text", () => {
        const html = renderMarkdown('![a" onerror="x](anhang/a.png)');
        expect(html).not.toContain('" onerror="');
    });
});
describe("enlarged view", () => {
    it("gives an SVG with fixed size a viewBox, so it can scale", () => {
        expect(svgMitViewBox('<?xml version="1.0"?><svg xmlns="x" width="420" height="300px" stroke-width="2"><g/></svg>')).toBe('<?xml version="1.0"?><svg viewBox="0 0 420 300" xmlns="x" width="420" height="300px" stroke-width="2"><g/></svg>');
        const mitViewBox = '<svg viewBox="0 0 10 5" width="420" height="210"/>';
        expect(svgMitViewBox(mitViewBox)).toBe(mitViewBox);
        // Relative sizes say nothing about the drawing's coordinates; leave them alone.
        expect(svgMitViewBox('<svg width="100%" height="100%"/>')).toBe('<svg width="100%" height="100%"/>');
        const url = alsDataUrl(new TextEncoder().encode('<svg width="4" height="2"/>').buffer, "anhang/a.svg", "");
        expect(decodeURIComponent(url)).toContain('viewBox="0 0 4 2"');
    });
    it("fills the window with a raster image but at most doubles it", () => {
        // Small image: twice its size, not more.
        expect(grossGroesse("bild-raster", 200, 100, 1600, 1000)).toEqual({ breite: 400, hoehe: 200 });
        // Large image: limited by the window (92 % wide, 86 % high), aspect ratio kept.
        expect(grossGroesse("bild-raster", 2000, 1000, 1000, 1000)).toEqual({ breite: 920, hoehe: 460 });
        expect(grossGroesse("bild-raster", 1000, 2000, 1000, 1000)).toEqual({ breite: 430, hoehe: 860 });
        // SVGs are sized by CSS; unknown sizes stay as they are.
        expect(grossGroesse("bild-svg", 420, 300, 1600, 1000)).toBeNull();
        expect(grossGroesse("bild-raster", 0, 0, 1600, 1000)).toBeNull();
    });
});
