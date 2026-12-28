import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const ohneKommentare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

function regel(css: string, selektor: string): string {
  const esc = selektor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const alle = [...css.matchAll(new RegExp(`${esc}\\s*\\{([^}]*)\\}`, "g"))];
  return alle.map((m) => m[1]).join("\n");
}

describe("Whiteboard & Tutor-Kopf Symmetrie (FB2988, #2988)", () => {
  const tokensCss = lies("../design/tokens.css");
  const brettCss = ohneKommentare(lies("./brett.css"));
  const tutorSeiteCss = ohneKommentare(lies("../tutor/tutor-seite.css"));

  it("keeps all four edges of the board focus ring unmasked inside .tutor-whiteboard", () => {
    expect(regel(brettCss, ".tutor-whiteboard .brett-raum:focus-visible")).toMatch(/\boutline-color:\s*transparent;/);
    const rahmen = regel(brettCss, ".tutor-whiteboard .brett:has(> .brett-raum:focus-visible)");
    expect(rahmen).toMatch(/\boutline:\s*2px solid var\(--accent\);/);
    expect(rahmen).toMatch(/\boutline-offset:\s*-2px;/);
    // Avoid literal `outline: none` so scripts/ui-pruefe.sh stays clean.
    expect(brettCss).not.toMatch(/\boutline:\s*(none|0)\b/);
  });

  it("matches .brett-unten horizontal edges to .wb-kopf (--s4) and aligns standalone stylus bar padding with .brett-steuerung", () => {
    const unten = regel(tutorSeiteCss, ".tutor-whiteboard .brett-unten");
    expect(unten).toMatch(/\bleft:\s*var\(--s4\);/);
    expect(unten).toMatch(/\bright:\s*var\(--s4\);/);

    const stift = regel(brettCss, ".brett-stift-leiste");
    expect(stift).toMatch(/\bpadding:\s*var\(--s1\);/);
    expect(stift).toMatch(/\bgap:\s*var\(--s1\);/);
  });

  it("gives .wb-kopf its own inline-size container so narrow PDF/Zettel layouts drop cortex/slash and zoom percentage", () => {
    expect(tutorSeiteCss).toMatch(/\.tutor-whiteboard\s*>\s*\.wb-kopf[^{]*\{[^}]*\bcontainer:\s*wb-kopf\s*\/\s*inline-size;/);
    const containerBlock = tutorSeiteCss.match(/@container\s+wb-kopf\s*\(max-width:\s*520px\)\s*\{([\s\S]*?)\n\}/);
    expect(containerBlock).not.toBeNull();
    expect(containerBlock![1]).toMatch(/\.wb-kopf-cortex,\s*\.wb-kopf-schraeg\s*\{[^}]*display:\s*none;/);
    expect(containerBlock![1]).toMatch(/\.wb-kopf-ansicht\s+\.brett-zoom\s*\{[^}]*display:\s*none;/);
  });

  it("keeps header pills symmetric in padding and makes the single-icon tidy button square", () => {
    expect(regel(tutorSeiteCss, ".wb-kopf-rechts > .wb-kopf-aufraeumen")).toMatch(/\bpadding:\s*var\(--s-fein\);/);
    expect(regel(tutorSeiteCss, ".wb-kopf-rechts > .wb-kopf-ansicht")).toMatch(/\bpadding:\s*var\(--s-fein\)\s+var\(--s1\);/);
    expect(regel(tutorSeiteCss, ".wb-kopf > .wb-werkzeuge")).toMatch(/\bpadding:\s*var\(--s-fein\)\s+var\(--s1\);/);
    expect(tutorSeiteCss.match(/row-gap:\s*var\(--s2\);/g)?.length ?? 0).toBeGreaterThanOrEqual(3);

    // Computed-style check in happy-dom (hell & dunkel).
    for (const theme of ["hell", "dunkel"] as const) {
      const win = new Window({ innerWidth: 1280, innerHeight: 720 });
      win.document.documentElement.setAttribute("data-theme", theme);
      const s = win.document.createElement("style");
      s.textContent = `${tokensCss}\n${brettCss}\n${tutorSeiteCss}`;
      win.document.head.appendChild(s);
      win.document.body.innerHTML =
        `<section class="tutor-whiteboard"><div class="brett"><div class="brett-raum"></div><div class="brett-unten"><div class="brett-stift-leiste"></div></div></div>` +
        `<div class="wb-kopf"><div class="wb-kopf-teil"></div><div class="wb-werkzeuge"></div>` +
        `<div class="wb-kopf-rechts"><div class="brett-stift-leiste"></div><div class="wb-kopf-teil wb-kopf-aufraeumen"></div><div class="wb-kopf-teil wb-kopf-ansicht"></div></div></div></section>`;
      const cs = (sel: string) => win.getComputedStyle(win.document.querySelector(sel)!);
      expect(cs(".wb-kopf-aufraeumen").paddingLeft).toBe("2px");
      expect(cs(".wb-kopf-aufraeumen").paddingRight).toBe("2px");
      expect(cs(".wb-kopf-ansicht").paddingLeft).toBe("4px");
      expect(cs(".wb-kopf-ansicht").paddingRight).toBe("4px");
      expect(cs(".wb-werkzeuge").paddingLeft).toBe("4px");
      expect(cs(".wb-werkzeuge").paddingRight).toBe("4px");
      expect(cs(".brett-unten").left).toBe("16px");
      expect(cs(".brett-unten").right).toBe("16px");
      expect(cs(".brett-unten .brett-stift-leiste").paddingTop).toBe("4px");
      expect(cs(".brett-unten .brett-stift-leiste").paddingBottom).toBe("4px");
    }
  });

  it("replaces the hardcoded 20px bottom radius on expanded floating .hans-leiste with var(--r-md)", () => {
    const sel = ".shell:not(:has(> .hans-unten.hans-seite)):has(.tutor-whiteboard) .hans-unten:has(> .hans-karte:not(.hans-start)) .hans-leiste";
    expect(regel(tutorSeiteCss, sel)).toMatch(/\bborder-radius:\s*0\s+0\s+var\(--r-md\)\s+var\(--r-md\);/);
    expect(tutorSeiteCss).not.toMatch(/20px\s+20px/);
  });
});
