// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_LAYOUT,
  istStandardLayout,
  LAYOUT_GRENZEN,
  LAYOUT_KEY,
  liesLatexLayout,
  loescheLatexLayout,
  schreibLatexLayout,
  tauschePanels,
  verschiebePanel,
} from "./panelLayout";

describe("panelLayout", () => {
  beforeEach(() => localStorage.clear());
  afterEach(() => localStorage.clear());

  it("returns default layout when nothing or invalid data is stored", () => {
    expect(liesLatexLayout()).toEqual(DEFAULT_LAYOUT);

    localStorage.setItem(LAYOUT_KEY, "{kaputt");
    expect(liesLatexLayout()).toEqual(DEFAULT_LAYOUT);

    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ reihenfolge: ["pdf", "pdf"], splitProzent: 999, gliederungBreite: 5, konsoleHoehe: -10 }));
    const l = liesLatexLayout();
    expect(l.reihenfolge).toEqual(DEFAULT_LAYOUT.reihenfolge);
    expect(l.splitProzent).toBe(LAYOUT_GRENZEN.splitMax);
    expect(l.gliederungBreite).toBe(LAYOUT_GRENZEN.gliederungMin);
    expect(l.konsoleHoehe).toBe(LAYOUT_GRENZEN.konsoleMin);
  });

  it("persists and resets valid layout state and never hides both editor and pdf", () => {
    const custom = {
      reihenfolge: ["pdf", "editor", "gliederung"] as const,
      gliederungBreite: 280,
      splitProzent: 62,
      konsoleHoehe: 180,
      gliederungMinimiert: true,
      minimiert: ["editor"] as const,
    };
    schreibLatexLayout({ ...custom, reihenfolge: [...custom.reihenfolge], minimiert: [...custom.minimiert] });
    expect(liesLatexLayout()).toEqual(custom);
    expect(istStandardLayout(liesLatexLayout())).toBe(false);

    // If stored data claims both editor and pdf are minimized, restore editor so content never disappears.
    localStorage.setItem(LAYOUT_KEY, JSON.stringify({ ...custom, minimiert: ["editor", "pdf"] }));
    expect(liesLatexLayout().minimiert).toEqual(["pdf"]);

    loescheLatexLayout();
    expect(liesLatexLayout()).toEqual(DEFAULT_LAYOUT);
    expect(istStandardLayout(DEFAULT_LAYOUT)).toBe(true);
  });

  it("moves panels across visible neighbors and swaps on drag-and-drop", () => {
    expect(verschiebePanel(["gliederung", "editor", "pdf"], "pdf", -1)).toEqual(["gliederung", "pdf", "editor"]);
    expect(verschiebePanel(["gliederung", "editor", "pdf"], "gliederung", -1)).toEqual(["gliederung", "editor", "pdf"]);
    // When gliederung is hidden, moving editor left is a no-op; moving pdf left swaps with editor.
    expect(verschiebePanel(["gliederung", "editor", "pdf"], "editor", -1, ["editor", "pdf"])).toEqual(["gliederung", "editor", "pdf"]);
    expect(verschiebePanel(["gliederung", "editor", "pdf"], "pdf", -1, ["editor", "pdf"])).toEqual(["gliederung", "pdf", "editor"]);
    expect(tauschePanels(["gliederung", "editor", "pdf"], "gliederung", "pdf")).toEqual(["pdf", "editor", "gliederung"]);
    expect(tauschePanels(["gliederung", "editor", "pdf"], "editor", "editor")).toEqual(["gliederung", "editor", "pdf"]);
  });
});
