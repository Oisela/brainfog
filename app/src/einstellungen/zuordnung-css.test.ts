import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const lies = (datei: string) => readFileSync(fileURLToPath(new URL(datei, import.meta.url)), "utf8");
const ohneKommentare = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");

function regel(css: string, selektor: string): string {
  const esc = selektor.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const m = new RegExp(`${esc}\\s*\\{([^}]*)\\}`).exec(css);
  return m?.[1] ?? "";
}

describe("Zuordnung settings CSS (FB3033, #3033)", () => {
  it("is imported from FallbackEinstellung so Verbindungen always loads the rules", () => {
    const tsx = lies("./FallbackEinstellung.tsx");
    expect(tsx).toMatch(/import\s+["']\.\/zuordnung\.css["'];/);
  });

  it("aligns Zuordnung rows on a symmetric grid with consistent select width and height", () => {
    const css = ohneKommentare(lies("./zuordnung.css"));

    const zeile = regel(css, 'section[data-testid="zuordnung"] > .einstellung');
    expect(zeile).toMatch(/\bdisplay:\s*grid;/);
    expect(zeile).toMatch(/\bgrid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*20rem\);/);
    expect(zeile).toMatch(/\bgap:\s*var\(--s2\)\s+var\(--s4\);/);

    const knoepfe = regel(css, 'section[data-testid="zuordnung"] > .einstellung > .einstellung-wert > .zeile-knoepfe');
    expect(knoepfe).toMatch(/\bdisplay:\s*flex;/);
    expect(knoepfe).toMatch(/\bflex-direction:\s*column-reverse;/);
    expect(knoepfe).toMatch(/\bwidth:\s*100%;/);
    expect(knoepfe).toMatch(/\bmin-width:\s*0;/);
    expect(knoepfe).toMatch(/\bgap:\s*var\(--s1\);/);

    const select = regel(css, 'section[data-testid="zuordnung"] select');
    expect(select).toMatch(/\bwidth:\s*100%;/);
    expect(select).toMatch(/\bmin-width:\s*0;/);
    expect(select).toMatch(/\bmax-width:\s*100%;/);
    expect(select).toMatch(/\bmin-height:\s*var\(--knopf-h\);/);
    expect(select).toMatch(/\bborder-radius:\s*var\(--r-sm\);/);
    expect(select).toMatch(/\btext-overflow:\s*ellipsis;/);
  });

  it("gives the Modellwahl matrix full row width and clean alignment without crowding GespeichertMarke", () => {
    const css = ohneKommentare(lies("./zuordnung.css"));

    const modellZeile = regel(css, 'section[data-testid="zuordnung"] > .einstellung:has(> .einstellung-wert > .modellwahl)');
    expect(modellZeile).toMatch(/\bgrid-template-columns:\s*minmax\(0,\s*1fr\);/);

    const modellWert = regel(css, 'section[data-testid="zuordnung"] > .einstellung > .einstellung-wert:has(> .modellwahl)');
    expect(modellWert).toMatch(/\bflex-direction:\s*column;/);
    expect(modellWert).toMatch(/\bgap:\s*var\(--s1\);/);
    expect(modellWert).toMatch(/\bwidth:\s*100%;/);

    const matrix = regel(css, 'section[data-testid="zuordnung"] .modellwahl');
    expect(matrix).toMatch(/\bwidth:\s*100%;/);
    expect(matrix).toMatch(/\bmin-width:\s*0;/);
    expect(matrix).toMatch(/\bgrid-template-columns:\s*minmax\(6\.5rem,\s*auto\)\s+minmax\(0,\s*1fr\)\s+minmax\(7rem,\s*10rem\);/);
  });

  it("stacks cleanly at narrow widths and uses only design tokens", () => {
    const css = ohneKommentare(lies("./zuordnung.css"));
    expect(css).toMatch(/@media\s*\(max-width:\s*640px\)/);

    // D1–D6: no raw colors, raw px spacing/font-size, z-index, !important, transition: all, or fixed layout.
    expect(css).not.toMatch(/#([0-9a-fA-F]{3,8})\b/);
    expect(css).not.toMatch(/\brgba?\(/);
    expect(css).not.toMatch(/(margin|padding|gap|inset)(-\w+)?:\s*[^;]*\b[0-9]+(\.[0-9]+)?px/);
    expect(css).not.toMatch(/(font-size|font):\s*[^;]*\b[0-9]+(\.[0-9]+)?px/);
    expect(css).not.toMatch(/!important/);
    expect(css).not.toMatch(/\btransition:\s*all\b/);
    expect(css).not.toMatch(/\bposition:\s*fixed\b/);
  });
});
