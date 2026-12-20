import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = () => readFileSync("src/wiederholen/wiederholen.css", "utf8");

/** Extracts the body of the first `@container` block matching a `max-width` query. */
function containerBlock(inhalt: string): { breite: number; koerper: string } | null {
  const m = /@container\s*\(max-width:\s*(\d+)px\)\s*\{/.exec(inhalt);
  if (!m || m.index === undefined) return null;
  const oeffnet = inhalt.indexOf("{", m.index);
  let tiefe = 0;
  for (let i = oeffnet; i < inhalt.length; i++) {
    if (inhalt[i] === "{") tiefe++;
    else if (inhalt[i] === "}") {
      tiefe--;
      if (tiefe === 0) return { breite: Number(m[1]), koerper: inhalt.slice(oeffnet + 1, i) };
    }
  }
  return null;
}

describe("Wiederholen CSS in narrow columns (AT2526)", () => {
  it("makes .wiederholen an inline-size container so narrow layouts react to the column width", () => {
    const text = css();
    const regel = /\.wiederholen\s*\{([^}]*)\}/.exec(text)?.[1] ?? "";
    expect(regel).toMatch(/\bcontainer-type:\s*inline-size;/);
  });

  it("stacks the three grade buttons via @container instead of viewport @media while keeping desktop columns", () => {
    const text = css();
    const gruppe = /\.wiederholen-knoepfe\[role="group"\]\s*\{([^}]*)\}/.exec(text)?.[1] ?? "";
    expect(gruppe).toMatch(/\bdisplay:\s*inline-grid;/);
    expect(gruppe).toMatch(/\bgrid-auto-flow:\s*column;/);
    expect(gruppe).toMatch(/\bgrid-auto-columns:\s*1fr;/);

    expect(text).not.toMatch(/@media\s*\(max-width:\s*560px\)/);

    const block = containerBlock(text);
    expect(block).not.toBeNull();
    // Must cover ~490 px columns (800x720 + Tutor) and the ~570 px minimum for 3 equal buttons + padding,
    // without triggering at desktop widths (1280x860 + Tutor ~680 px).
    expect(block!.breite).toBeGreaterThanOrEqual(560);
    expect(block!.breite).toBeLessThanOrEqual(620);
    expect(block!.koerper).toMatch(/\.wiederholen-knoepfe\[role="group"\]\s*\{[^}]*\bgrid-auto-flow:\s*row;/s);
  });

  it("wraps .wiederholen-kopf and .wiederholen-kopf-knoepfe cleanly so Esc never clips on the right", () => {
    const text = css();
    const kopf = /\.wiederholen-kopf\s*\{([^}]*)\}/.exec(text)?.[1] ?? "";
    expect(kopf).toMatch(/\bflex-wrap:\s*wrap;/);
    expect(kopf).toMatch(/\bgap:\s*var\(--s\d+\)(\s+var\(--s\d+\))?;/);

    const etikett = /\.wiederholen-kopf\s*>\s*\.etikett\s*\{([^}]*)\}/.exec(text)?.[1] ?? "";
    expect(etikett).toMatch(/\bmin-width:\s*0;/);

    const knoepfe = /\.wiederholen-kopf-knoepfe\s*\{([^}]*)\}/.exec(text)?.[1] ?? "";
    expect(knoepfe).toMatch(/\bflex-wrap:\s*wrap;/);
    expect(knoepfe).toMatch(/\bmax-width:\s*100%;/);
  });
});
