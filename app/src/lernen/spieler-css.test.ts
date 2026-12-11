// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

// happy-dom has no layout, so this checks the rule the player's bottom space comes from (TESTWEG-7).
describe("bottom space of the lesson player", () => {
  afterEach(() => {
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    // happy-dom keeps the root's computed style across tests until the root itself changes.
    document.documentElement.removeAttribute("class");
  });

  function platz(kopfzeile: boolean) {
    const stil = document.createElement("style");
    // From the app folder: under happy-dom `?raw` gives CSS empty.
    stil.textContent = ["src/design/tokens.css", "src/feedback/feedback.css", "src/lernen/lernen.css"].map((f) => readFileSync(f, "utf8")).join("\n");
    document.head.appendChild(stil);
    document.documentElement.className = kopfzeile ? "mit-kopf" : "ohne-kopf";
    document.body.innerHTML = `<div class="shell">${kopfzeile ? '<header class="kopfzeile"></header>' : ""}
      <main class="hauptbereich"><div class="spieler drei"></div></main>
      <button class="feedback-symbol"></button>
    </div>`;
    return getComputedStyle(document.querySelector(".spieler")!).paddingBottom;
  }

  it("keeps no room for the round feedback button while the header hides it", () => {
    expect(platz(true)).toBe("32px");
  });

  it("keeps room for the round button where it shows (focus mode, no header)", () => {
    expect(platz(false)).not.toBe("32px");
  });

  it("takes its bottom padding from that room in every layout", () => {
    const css = readFileSync("src/lernen/lernen.css", "utf8");
    expect(css).not.toContain("var(--feedback-symbol-unten)");
    expect(css.match(/var\(--feedback-symbol-platz\)/g)).toHaveLength(3);
  });

  it("lets the outer container scroll without clipping steps or applet when stacked (< 1000 px)", () => {
    const css = readFileSync("src/lernen/lernen.css", "utf8");
    const block999 = css.match(/@container\s*\(max-width:\s*999px\)\s*\{([\s\S]*?)\n\}/)?.[1] ?? "";
    expect(block999).toMatch(/height:\s*auto;/);
    expect(block999).toMatch(/\.spieler-schritte,\s*\.spieler-applet\s*\{\s*overflow:\s*visible;/s);
    expect(block999).toMatch(/\.spieler-feld\s*\{[^}]*position:\s*sticky;/s);
    expect(block999).toMatch(/iframe\s*\{[^}]*min-height:\s*440px;/s);
  });

  it("reserves right padding on .spieler-schritte so text and KaTeX clear the scrollbar (#1719)", () => {
    const css = readFileSync("src/lernen/lernen.css", "utf8");
    expect(css).toMatch(/\.spieler-schritte\s*\{[^}]*padding-right:\s*var\(--s3\);/s);
  });
});
