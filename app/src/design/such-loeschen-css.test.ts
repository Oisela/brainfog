import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// WebKitGTK keeps drawing its own clear icon with `appearance: none`; only `display: none` removes it.
describe("Natives Löschen-Symbol der Suchfelder (#2820)", () => {
  it("ist in jeder CSS-Regel mit display: none ausgeblendet", () => {
    const regeln = readdirSync("src", { recursive: true, encoding: "utf8" })
      .filter((f) => f.endsWith(".css"))
      .flatMap((f) =>
        [...readFileSync(`src/${f}`, "utf8").matchAll(/::-webkit-search-cancel-button[^{}]*\{([^}]*)\}/g)].map(
          (m) => ({ f, rumpf: m[1] }),
        ),
      );
    expect(regeln.length).toBeGreaterThan(0);
    expect(regeln.filter((r) => !/(^|[;\s])display:\s*none\s*(!important\s*)?(;|$)/.test(r.rumpf)).map((r) => r.f)).toEqual([]);
  });
});
