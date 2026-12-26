import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = (pfad: string) => readFileSync(pfad, "utf8");

/** Extracts the body of the first `@media (max-width: 860px)` block that styles `.einstellungen-index`. */
function schmalerIndexBlock(inhalt: string): string {
  const start = inhalt.search(/@media\s*\(max-width:\s*860px\)\s*\{/);
  if (start < 0) return "";
  const oeffnet = inhalt.indexOf("{", start);
  let tiefe = 0;
  for (let i = oeffnet; i < inhalt.length; i++) {
    if (inhalt[i] === "{") tiefe++;
    else if (inhalt[i] === "}") {
      tiefe--;
      if (tiefe === 0) return inhalt.slice(oeffnet + 1, i);
    }
  }
  return "";
}

describe("Einstellungen CSS at narrow widths (AT2518)", () => {
  it("gives .einstellungen-symbol-huelle an explicit width so WebKit flex tabs never clip single-word labels", () => {
    const einstellungen = css("src/ansichten/einstellungen.css");
    const huelle = /\.einstellungen-symbol-huelle\s*\{([^}]*)\}/.exec(einstellungen)?.[1] ?? "";
    expect(huelle).toMatch(/\bflex:\s*0\s+0\s+28px;/);
    expect(huelle).toMatch(/\bwidth:\s*28px;/);
    expect(huelle).toMatch(/\bheight:\s*28px;/);
  });

  it("hides group headings and flattens tab wrappers below 860 px without touching desktop layout", () => {
    const einstellungen = css("src/ansichten/einstellungen.css");
    const desktopGruppe = /\.einstellungen-gruppe-titel\s*\{([^}]*)\}/.exec(einstellungen)?.[1] ?? "";
    expect(desktopGruppe).toMatch(/\bdisplay:\s*block;/);

    const schmal = schmalerIndexBlock(einstellungen);
    expect(schmal).toMatch(/\.einstellungen-reiter-eintrag\s*\{[^}]*\bdisplay:\s*contents;/);
    expect(schmal).toMatch(/\.einstellungen-gruppe-titel\s*\{[^}]*\bdisplay:\s*none;/);
    expect(schmal).toMatch(/\.einstellungen-index\s+\[role="tab"\]\s*\{[^}]*\bwidth:\s*auto;/);
    expect(schmal).toMatch(/\.einstellungen-index\s+\[role="tab"\]\s*\{[^}]*\bwhite-space:\s*nowrap;/);
  });

  it("keeps Settings content clear of the collapsed left rail tab using design tokens", () => {
    const reiter = css("src/layout/reiter-links.css");
    expect(reiter).toMatch(
      /\.shell:has\(>\s*\.reiter-links\.reiter-zu\)\s+\.ansicht\.einstellungen\s*\{[^}]*padding-left:\s*max\(var\(--seite-rand\),\s*calc\(var\(--reiter-klapp-breite\)\s*\+\s*var\(--s2\)\)\);/,
    );
  });

  it("puts the switch track at the right edge of a settings row, so all tracks of a card line up", () => {
    const einstellungen = css("src/ansichten/einstellungen.css");
    const regel = /\.einstellung-wert \.schalter,\s*\.einstellung > \.schalter\s*\{([^}]*)\}/.exec(einstellungen)?.[1] ?? "";
    expect(regel).toMatch(/\bflex-direction:\s*row-reverse;/);
    expect(regel).toMatch(/\bmargin-left:\s*auto;/);
    // No inset on that side: the track ends where buttons and selects of the other rows end.
    expect(regel).toMatch(/\bpadding-right:\s*0;/);
    expect(regel).toMatch(/\bborder-right-width:\s*0;/);

    // Everywhere else the track stays in front of its label.
    const basis = /^\.schalter\s*\{([^}]*)\}/m.exec(css("src/design/base.css"))?.[1] ?? "";
    expect(basis).toMatch(/\bdisplay:\s*inline-flex;/);
    expect(basis).not.toMatch(/flex-direction/);
  });
});
