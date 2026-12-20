import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const syncCss = () => readFileSync("src/sync/sync.css", "utf8");

function regelBlock(css: string, selektor: RegExp): string {
  const m = selektor.exec(css);
  return m?.[1] ?? "";
}

describe("Sync dialog CSS sizing and overflow protection (FB2528, FB2529)", () => {
  it("sizes .dialog.sync-dialog generously above base .dialog 560 px cap without breaking .sync-dialog-breit", () => {
    const css = syncCss();
    const dialog = regelBlock(css, /\.dialog\.sync-dialog\s*\{([^}]*)\}/);
    expect(dialog).toMatch(/\bwidth:\s*min\(720px,\s*calc\(100vw\s*-\s*2\s*\*\s*var\(--s4\)\)\);/);
    expect(dialog).toMatch(/\bmax-width:\s*calc\(100vw\s*-\s*2\s*\*\s*var\(--s4\)\);/);
    expect(dialog).toMatch(/\bpadding:\s*var\(--s5\);/);

    const stapel = regelBlock(css, /\.sync-dialog\s+\.stapel\s*>\s*\*\s*\+\s*\*\s*\{([^}]*)\}/);
    expect(stapel).toMatch(/\bmargin-top:\s*var\(--s3\);/);

    const breit = regelBlock(css, /\.dialog\.sync-dialog-breit\s*\{([^}]*)\}/);
    expect(breit).toMatch(/\bwidth:\s*min\(880px,\s*calc\(100vw\s*-\s*2\s*\*\s*var\(--s4\)\)\);/);
  });

  it("gives target-choice tiles and hint boxes roomier token padding while keeping wrap protection", () => {
    const css = syncCss();
    const liste = regelBlock(css, /\.sync-ziel-liste\s*\{([^}]*)\}/);
    expect(liste).toMatch(/\bgrid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(100%,\s*220px\),\s*1fr\)\);/);
    expect(liste).toMatch(/\bmin-width:\s*0;/);

    const knopf = regelBlock(css, /\.sync-ziel-knopf\s*\{([^}]*)\}/);
    expect(knopf).toMatch(/\bgap:\s*var\(--s2\);/);
    expect(knopf).toMatch(/\bpadding:\s*var\(--s4\);/);
    expect(knopf).toMatch(/\bwidth:\s*100%;/);
    expect(knopf).toMatch(/\bmin-width:\s*0;/);
    expect(knopf).toMatch(/\bwhite-space:\s*normal;/);
    expect(knopf).toMatch(/\boverflow-wrap:\s*anywhere;/);

    const hinweis = regelBlock(css, /\.sync-hinweis\s*\{([^}]*)\}/);
    expect(hinweis).toMatch(/\bpadding:\s*var\(--s3\)\s+var\(--s4\);/);
    expect(hinweis).toMatch(/\bmin-width:\s*0;/);
    expect(hinweis).toMatch(/\boverflow-wrap:\s*anywhere;/);

    const hochspezifisch = regelBlock(css, /\.dialog\.sync-dialog\s+\.sync-ziel-knopf\s*\{([^}]*)\}/);
    expect(hochspezifisch).toMatch(/\bwhite-space:\s*normal;/);
  });

  it("prevents overflow of long URLs, keys, inputs, switches, and error messages in all wizard steps", () => {
    const css = syncCss();
    const raster = regelBlock(css, /\.sync-raster\s*\{([^}]*)\}/);
    expect(raster).toMatch(/\bgrid-template-columns:\s*repeat\(auto-fit,\s*minmax\(min\(100%,\s*220px\),\s*1fr\)\);/);
    expect(raster).toMatch(/\bmin-width:\s*0;/);

    const input = regelBlock(css, /\.sync-feld\s*>\s*input\s*\{([^}]*)\}/);
    expect(input).toMatch(/\bwidth:\s*100%;/);
    expect(input).toMatch(/\bmin-width:\s*0;/);

    const schluesselMono = regelBlock(css, /\.sync-schluessel-box\s*>\s*\.mono\s*\{([^}]*)\}/);
    expect(schluesselMono).toMatch(/\bmin-width:\s*0;/);
    expect(schluesselMono).toMatch(/\boverflow-wrap:\s*anywhere;/);

    const info = regelBlock(css, /\.sync-info-liste\s*\{([^}]*)\}/);
    expect(info).toMatch(/minmax\(0,\s*1fr\)/);

    const text = regelBlock(css, /\.sync-dialog\s+p,\s*\.sync-dialog\s+h2\s*\{([^}]*)\}/);
    expect(text).toMatch(/\bmin-width:\s*0;/);
    expect(text).toMatch(/\boverflow-wrap:\s*anywhere;/);

    const schalter = regelBlock(css, /\.sync-dialog\s+\.schalter\s*\{([^}]*)\}/);
    expect(schalter).toMatch(/\bwhite-space:\s*normal;/);
    expect(schalter).toMatch(/\bmax-width:\s*100%;/);
  });
});
