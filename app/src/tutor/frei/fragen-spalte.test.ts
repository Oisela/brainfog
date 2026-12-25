import { readFileSync } from "node:fs";
import { Window } from "happy-dom";
import { describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");
const css = ["../../design/tokens.css", "./hans-leiste.css", "../tutor-seite.css", "./fragen.css"].map(lies).join("\n");

// #2955: without a bound the bar grew out of the top of the column, which clips it.
describe("Fragen in der Tutor-Spalte", () => {
  it.each([
    [800, 560],
    [1280, 800],
    [1920, 1080],
  ])("bounds and scrolls the Feynman block at %i × %i and lets its questions wrap", (innerWidth, innerHeight) => {
    const win = new Window({ innerWidth, innerHeight });
    const s = win.document.createElement("style");
    s.textContent = css;
    win.document.head.appendChild(s);
    win.document.body.innerHTML =
      `<div class="shell"><main class="hauptbereich"><section class="tutor-whiteboard"></section></main>` +
      `<div class="hans-unten hans-seite"><section class="hans-leiste"><div class="hans-rechts">` +
      `<div class="frage-offen frage-feynman"><div class="frage-gespraech"></div>` +
      `<div class="frage-liste"><ul><li><span class="frage-zeichen">✓</span><span>Frage</span></li></ul></div></div>` +
      `</div></section></div></div>`;
    const q = (sel: string) => win.getComputedStyle(win.document.querySelector(sel)!);
    const block = q(".frage-feynman");
    expect(block.maxHeight).toBe("40dvh");
    expect(block.overflowY).toBe("auto");
    expect(block.scrollbarGutter).toBe("stable");
    expect(block.overflowWrap).toBe("anywhere");
    // One scroll area, not a second one inside it.
    expect(q(".frage-gespraech").overflowY).not.toBe("auto");
    expect(q(".frage-liste li > span:last-child").minWidth).toBe("0");
  });

  it("stacks talk and questions in a narrow column", () => {
    const schmal = lies("./fragen.css").split("@container hans-leiste (max-width: 460px)")[1];
    expect(schmal).toMatch(/\.frage-feynman\s*\{[^}]*flex-direction:\s*column/);
  });
});
