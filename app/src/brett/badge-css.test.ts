import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");

/** Parses `--name: Npx` declarations in a CSS block matching `selector`. */
function leseTokenPx(css: string, selector: RegExp): Map<string, number> {
  const werte = new Map<string, number>();
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!selector.test(sel.trim())) continue;
    for (const [, name, zahl] of body.matchAll(/(--[a-z0-9-]+)\s*:\s*([0-9]+(?:\.[0-9]+)?)px\s*;/gi)) {
      werte.set(name, Number(zahl));
    }
  }
  return werte;
}

/** Finds a property value on an exact CSS selector (last match wins, matching cascade order). */
function leseEigenschaft(css: string, selektor: string, eigenschaft: string): string | undefined {
  let treffer: string | undefined;
  const re = new RegExp(`(?:^|;)\\s*${eigenschaft}\\s*:\\s*([^;]+)`, "i");
  for (const [, sel, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (sel.trim() !== selektor) continue;
    const m = body.match(re);
    if (m) treffer = m[1].trim();
  }
  return treffer;
}

/** Evaluates simple px / var(--token) / calc(a * var(--t) + b * var(--u)) lengths. */
function werteAus(wert: string, tokens: Map<string, number>): number {
  const roh = wert.trim();
  if (/^[0-9]+(?:\.[0-9]+)?px$/.test(roh)) return Number.parseFloat(roh);
  const innen = roh.startsWith("calc(") && roh.endsWith(")") ? roh.slice(5, -1) : roh;
  const ersetzt = innen
    .replace(/var\((--[a-z0-9-]+)\)/gi, (_, name: string) => {
      const v = tokens.get(name);
      if (v === undefined) throw new Error(`Unbekanntes Token ${name} in "${wert}"`);
      return String(v);
    })
    .replace(/px/gi, "");
  if (!/^[0-9.+\-*/()\s]+$/.test(ersetzt)) throw new Error(`Nicht auswertbarer Längenausdruck: "${wert}" -> "${ersetzt}"`);
  return Function(`"use strict"; return (${ersetzt});`)() as number;
}

const tokensCss = lies("../design/tokens.css");
const standardCss = lies("./kacheln/standard.css");
const rahmenkarteCss = lies("./rahmenkarte.css");
const normalTokens = leseTokenPx(tokensCss, /^:root$/);
const kompaktTokens = new Map([...normalTokens, ...leseTokenPx(tokensCss, /^:root\[data-dichte="kompakt"\]$/)]);

describe("Matrix-Raster letter badge clearance (AT0885-BADGE-CSS, #3084)", () => {
  it.each([
    ["normal", normalTokens],
    ["kompakt", kompaktTokens],
  ])("keeps .brett-karte-hinweis left of .brett-buchstabe in %s density", (_dichte, tokens) => {
    const badgeWidth = werteAus(leseEigenschaft(standardCss, ".brett-buchstabe", "width")!, tokens);
    const badgeRight = werteAus(leseEigenschaft(standardCss, ".brett-buchstabe", "right")!, tokens);
    // BrettFlaeche.tsx places the overlay badge at `left: k.x + k.b - 22` (18 px badge + 4 px inset).
    const badgeLeftAbAussenrand = Math.max(badgeWidth + badgeRight, 22);

    const rahmenBorder = leseEigenschaft(rahmenkarteCss, '.brett-karte[data-lebt="1"]', "border");
    const borderPx = rahmenBorder ? werteAus(rahmenBorder.split(/\s+/)[0], tokens) : 0;

    const hinweisRight = leseEigenschaft(rahmenkarteCss, ".brett-karte-hinweis", "right");
    expect(hinweisRight).toBeDefined();
    expect(rahmenkarteCss).not.toMatch(/:has\(\s*>\s*\.brett-buchstabe\s*\)/);

    const hinweisRightAbAussenrand = borderPx + werteAus(hinweisRight!, tokens);
    // hinweis.right <= badge.left with at least 4 px (--s1) breathing room on a 1x1 matrix cell.
    expect(hinweisRightAbAussenrand).toBeGreaterThanOrEqual(badgeLeftAbAussenrand + tokens.get("--s1")!);
  });

  it.each([
    ["normal", normalTokens],
    ["kompakt", kompaktTokens],
  ])("keeps .brett-el > .kachel-std-fuss left of .brett-buchstabe in %s density", (_dichte, tokens) => {
    const badgeWidth = werteAus(leseEigenschaft(standardCss, ".brett-buchstabe", "width")!, tokens);
    const badgeRight = werteAus(leseEigenschaft(standardCss, ".brett-buchstabe", "right")!, tokens);
    const badgeLeftAbAussenrand = Math.max(badgeWidth + badgeRight, 22);

    const fussPaddingRight = leseEigenschaft(standardCss, ".brett-el > .kachel-std-fuss", "padding-right");
    expect(fussPaddingRight).toBeDefined();
    const borderPx = werteAus(leseEigenschaft(standardCss, ".brett-el.kachel-std", "border")!.split(/\s+/)[0], tokens);

    // Even without relying on .kachel-std's outer padding, padding-right clears the badge + gap.
    expect(borderPx + werteAus(fussPaddingRight!, tokens)).toBeGreaterThanOrEqual(
      badgeLeftAbAussenrand + tokens.get("--s1")!,
    );
  });
});
