import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";
const lies = (pfad) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const feedbackCss = lies("../feedback/feedback.css");
const spracheCss = lies("../sprache/sprache.css");
const tutorCss = lies("../tutor/tutor.css");
const updateBereichCss = lies("../update/UpdateBereich.css");
const vorschlaegeCss = lies("../notizen/vorschlaege.css");
const layoutCss = lies("./layout.css");
const buehneCss = lies("../buehne/buehne.css");
/** The declarations of the first rule whose selector is exactly `selektor`. */
function regel(css, selektor) {
    const escaped = selektor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const treffer = new RegExp(`(?:^|\\n)${escaped}\\s*\\{([^}]*)\\}`).exec(css);
    if (!treffer)
        throw new Error(`no rule ${selektor}`);
    return treffer[1];
}
// Feedback 01M6JTB1, 01M6EBHJ, 01M6EBKP, 01M6EBJY: what floats in the bottom right corner covered the
// tutor bar. One reserve on the right decides for all of them, so a new element cannot forget it.
describe("bottom right corner", () => {
    it("defines the reserve once from the right sidebar and the open tutor bar", () => {
        expect(regel(layoutCss, ":root")).toContain("--ecke-rechts: calc(var(--rechts-frei, 0px) + var(--ecke-frei, 0px) + var(--s4));");
    });
    it.each([
        [".feedback", feedbackCss],
        [".feedback-symbol", feedbackCss],
        [".start-hinweis", updateBereichCss],
        [".vorschlaege-panel", vorschlaegeCss],
        [".buehne-hinweis", buehneCss],
    ])("%s keeps clear of the reserve", (selektor, css) => {
        const deklarationen = regel(css, selektor);
        expect(deklarationen).toMatch(/right: (calc\()?var\(--ecke-rechts\)/);
        // Shifted left, it may only be as wide as what is left of the reserve, or its left edge is cut off.
        const breite = /(?:^|\n)\s*width: ([^;]*);/.exec(deklarationen)?.[1];
        if (breite?.includes("vw") || breite?.includes("%"))
            expect(breite).toContain("var(--ecke-rechts) - var(--s4)");
    });
    it("the suggestions panel of a note ends above the update notice in the same corner (D11)", () => {
        // The notice is one line high; the panel keeps that line and a gap free.
        expect(regel(vorschlaegeCss, ".vorschlaege-panel")).toContain("bottom: calc(var(--s4) + var(--lh-xs) + var(--s2));");
    });
    it("the stage note moves clear of the suggestions panel without overflowing at 800px (D11)", () => {
        const dekl = regel(buehneCss, ":root:has(.vorschlaege-panel) .buehne-hinweis");
        expect(dekl).toContain("--vorschlaege-breite:");
        expect(dekl).toContain("right: calc(");
        expect(dekl).toContain("max-width:");
        function berechnePx(ausdruck, vw = 800) {
            const code = ausdruck
                .replace(/100vw/g, `${vw}px`)
                .replace(/min\(/g, "Math.min(")
                .replace(/max\(/g, "Math.max(")
                .replace(/calc\(/g, "(")
                .replace(/px/g, "");
            return Function(`"use strict"; return (${code})`)();
        }
        function ermittleWerte(rechtsFreiPx) {
            const win = new Window({ innerWidth: 800, innerHeight: 600 });
            const doc = win.document;
            const style = doc.createElement("style");
            style.textContent = `
        :root {
          --s2: 8px; --s3: 12px; --s4: 16px; --s6: 24px; --s8: 32px;
          --knopf-h: 36px; --z-schwebend: 50; --sheet: #fff; --rule: #ccc;
          --ink: #000; --r-sm: 4px; --leiste-breit: 260px; --leiste-schmal: 56px;
          ${rechtsFreiPx ? `--rechts-frei: ${rechtsFreiPx}px;` : ""}
        }
        ${layoutCss}
        ${buehneCss}
      `;
            doc.head.appendChild(style);
            doc.body.innerHTML = '<div class="vorschlaege-panel"></div><div class="buehne-hinweis"><span>Hinweis</span></div>';
            const hinweis = doc.querySelector(".buehne-hinweis");
            const cs = win.getComputedStyle(hinweis);
            const right = berechnePx(cs.right, 800);
            const maxWidth = berechnePx(cs.maxWidth, 800);
            return { right, maxWidth };
        }
        // Ohne rechte Spalte (--rechts-frei = 0)
        const ohne = ermittleWerte(0);
        expect(ohne.right + ohne.maxWidth).toBeLessThanOrEqual(800);
        expect(ohne.maxWidth).toBeGreaterThanOrEqual(200);
        // Mit rechter Spalte (--rechts-frei = 260)
        const mit = ermittleWerte(260);
        expect(mit.right + mit.maxWidth).toBeLessThanOrEqual(800);
        expect(mit.maxWidth).toBeGreaterThanOrEqual(200);
    });
    it("the thought bar stays inside the free width", () => {
        expect(regel(spracheCss, ".gedanke-leiste")).toContain("var(--ecke-rechts)");
    });
    it("the reserve of the tutor bars is set once in tutor.css, narrow windows included", () => {
        expect(tutorCss).toContain(":root:has(.tutor-leiste:not([hidden]))");
        expect(tutorCss).toContain("--ecke-frei: var(--tutor-breite, 340px);");
        expect(layoutCss).not.toContain("--ecke-frei:");
        expect(feedbackCss).not.toContain("--tutor-breite");
        expect(tutorCss).not.toMatch(/\.tutor-leiste \{[^}]*360px/);
    });
    it("reserves the corner only for an open tutor bar beside a lesson", () => {
        function eckeFrei(html) {
            const window = new Window();
            const doc = window.document;
            const style = doc.createElement("style");
            style.textContent = tutorCss;
            doc.head.appendChild(style);
            doc.body.innerHTML = html;
            return window.getComputedStyle(doc.documentElement).getPropertyValue("--ecke-frei");
        }
        // In lesson: .tutor-leiste sets 340px reserve
        expect(eckeFrei('<aside class="tutor-leiste"></aside>')).toBe("340px");
        // Closed / hidden: no reserve
        expect(eckeFrei('<aside class="tutor-leiste" hidden></aside>')).toBe("");
        expect(eckeFrei("")).toBe("");
    });
});
