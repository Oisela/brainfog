import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// From the app folder: under happy-dom `?raw` gives CSS empty (as in Shell.test.tsx).
const css = (pfad: string) => readFileSync(pfad, "utf8");

describe("Home CSS (NA1)", () => {
  it("lets deadlines and exams take only what they need when stacked in a narrow window", () => {
    const home = css("src/tag/home.css");
    const breit = home.indexOf('.home-rechts > .home-karte[data-testid="home-fristen"] {');
    const schmal = home.search(/@media \(max-width: 860px\) \{\s*\.home-rechts > \.home-karte:is\(\[data-testid="home-fristen"\][^{]*\{\s*flex: none;/);
    expect(breit).toBeGreaterThan(-1);
    // After the fixed width, so it wins in the narrow window.
    expect(schmal).toBeGreaterThan(breit);
  });

  it("keeps the card of a point in one block", () => {
    expect(css("src/tag/lichterkette.css").match(/^\S*\.lk-karte \{/gm)).toEqual([".lk-karte {"]);
  });
});
