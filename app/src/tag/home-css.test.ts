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

  it("centres the chain vertically and anchors the legend button to the bottom right of the pane (NO5b)", () => {
    const home = css("src/tag/home.css");
    const lk = css("src/tag/lichterkette.css");
    // Both wrapper and chain section grow to fill the upper pane so centering and bottom-right (i) span the whole field.
    expect(home).toMatch(/\.home-wochen \{[^}]*flex: 1 0 auto;/);
    expect(home).toMatch(/\.home-woche-kette \{[^}]*position: relative;[^}]*flex: 1 0 auto;[^}]*justify-content: center;/);
    // Greeting balance only applies when the greeting is present (week view), never pushing the year view to the top.
    expect(home).toMatch(/\.home-woche-kette:has\(> \.home-gruss\) \{[^}]*justify-content: flex-start;/);
    expect(home).toMatch(/\.home-woche-kette:has\(> \.home-gruss\)::after \{[^}]*flex: 1 1 0;/);
    // The figure does not trap absolute positioning; (i) sits in the bottom-right corner of the pane.
    expect(home).toMatch(/\.home-woche-kette \.lichterkette \{[^}]*position: static;/);
    expect(home).toMatch(/\.home-woche-kette \.lk-info \{[^}]*right: var\(--s3\);[^}]*bottom: var\(--s3\);/);
    expect(lk).toMatch(/\.lk-flaeche \{[^}]*margin: 0 auto;/);
  });

  it("keeps Home sub-tabs in a single non-wrapping row at narrow widths (#1698)", () => {
    const heute = css("src/ansichten/heute.css");
    const regel = (selektor: RegExp, prop: RegExp) => {
      let wert: string | undefined;
      for (const m of heute.matchAll(selektor)) {
        const treffer = m[1].match(prop);
        if (treffer) wert = treffer[1].trim();
      }
      return wert;
    };
    // Verify the final cascaded properties (an earlier .heute-kopf block must not win with column).
    expect(regel(/(?:^|\})\s*\.heute-kopf\s*\{([^}]*)\}/gm, /display:\s*([^;]+);/)).toBe("flex");
    expect(regel(/(?:^|\})\s*\.heute-kopf\s*\{([^}]*)\}/gm, /flex-direction:\s*([^;]+);/)).toBe("row");
    expect(regel(/(?:^|\})\s*\.heute-kopf\s*\{([^}]*)\}/gm, /flex-wrap:\s*([^;]+);/)).toBe("wrap");
    expect(regel(/\.heute-kopf-zeile\s*\{([^}]*)\}/g, /order:\s*([^;]+);/)).toBe("1");
    expect(regel(/\.heute-kopf-zeile\s*\{([^}]*)\}/g, /flex:\s*([^;]+);/)).toBe("0 1 auto");
    // #2716: tabs push date, week picker and buttons to the right edge together.
    expect(heute).toMatch(/\.heute-kopf > \.home-reiter \{[^}]*margin-right: auto;/);
    expect(heute).toMatch(
      /\.heute-kopf\s*>\s*\.home-reiter\s*\{[^}]*flex:\s*0 0 auto;[^}]*flex-wrap:\s*nowrap;[^}]*white-space:\s*nowrap;[^}]*overflow-x:\s*auto;\s*overflow-y:\s*hidden;/,
    );
    expect(heute).toMatch(/\.heute-kopf\s*>\s*\.home-reiter\s*>\s*button\s*\{\s*margin-bottom:\s*0;/);
    expect(heute).toMatch(/\.home-kw-zeile\s*\{[^}]*white-space:\s*nowrap;/);
  });

  it("gives PlanTutor the same padding as Plan and keeps collapsed rail clear (#1756)", () => {
    const heute = css("src/ansichten/heute.css");
    const reiter = css("src/layout/reiter-links.css");
    expect(heute).toMatch(/\.ansicht\.heute\s*>\s*\.plan,\s*\.ansicht\.heute\s*>\s*\.plan-tutor,\s*\.ansicht\.heute\s*>\s*p\s*\{[^}]*padding:\s*var\(--s5\)\s+var\(--s6\);/);
    expect(reiter).toMatch(/\.shell:has\(>\s*\.reiter-links\.reiter-zu\)\s*\.ansicht\.heute\s*>\s*:is\(\.plan,\s*\.plan-tutor\)\s*\{[^}]*padding-left:\s*calc\(var\(--reiter-klapp-breite\)\s*\+\s*var\(--s2\)\);/);
  });

  it("isolates .timer-feld with design z-index and opaque background above scrollbars (#1756)", () => {
    const pausen = css("src/pomodoro/pausen.css");
    expect(pausen).toMatch(/\.timer-feld\s*\{[^}]*z-index:\s*var\(--z-schwebend\);[^}]*isolation:\s*isolate;[^}]*background:\s*var\(--sheet\);/s);
  });

  it("styles .home-reiter tabs standalone in heute.css without waiting for lazy faecher.css (#2766)", () => {
    const heute = css("src/ansichten/heute.css");
    expect(heute).toMatch(/\.home-reiter\s*\{[^}]*display:\s*flex;[^}]*gap:\s*var\(--s4\);/s);
    expect(heute).toMatch(
      /\.home-reiter\s*>\s*button\s*\{[^}]*border:\s*0;[^}]*border-bottom:\s*2px solid transparent;[^}]*background:\s*none;/s,
    );
    expect(heute).toMatch(/\.home-reiter\s*>\s*button\[aria-selected="true"\]\s*\{[^}]*border-bottom-color:\s*var\(--accent\);/s);
  });
});
