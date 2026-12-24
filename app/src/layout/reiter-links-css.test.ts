import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("reiter-links.css", () => {
  it("keeps the Eingang fields clear of the collapsed left rail tab (AT0871-EINGANG-GRIFF)", () => {
    expect(readFileSync("src/layout/reiter-links.css", "utf8")).toMatch(
      /\.shell:has\(>\s*\.reiter-links\.reiter-zu\)\s+\.ansicht\.eingang\s*\{[^}]*padding-left:\s*max\(var\(--seite-rand\),\s*calc\(var\(--reiter-klapp-breite\)\s*\+\s*var\(--s2\)\)\);/,
    );
  });
});
