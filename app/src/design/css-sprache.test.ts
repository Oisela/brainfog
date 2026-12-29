import { globSync, readFileSync } from "node:fs";
import { expect, it } from "vitest";

const DATEIEN = globSync("src/**/*.css").map((pfad) => [pfad, readFileSync(pfad, "utf8")] as const);

it("no CSS selector depends on a translated aria-label (EN-14)", () => {
  expect(DATEIEN.length).toBeGreaterThan(0);
  expect(DATEIEN.filter(([, css]) => /\[aria-label\s*[~|^$*]?=/.test(css)).map(([pfad]) => pfad)).toEqual([]);
});

it("every word shown through CSS content has an English counterpart (EN-14)", () => {
  for (const [pfad, css] of DATEIEN) {
    for (const [, selektor] of css.matchAll(/^([^{}\n]+?) \{\n\s*content: "[^"]*[A-Za-zÄÖÜäöüß]{2}[^"]*"/gm)) {
      if (selektor.startsWith(':root[lang="en"]')) continue;
      expect(css, `${pfad}: ${selektor}`).toContain(`:root[lang="en"] ${selektor} {\n  content: "`);
    }
  }
});
