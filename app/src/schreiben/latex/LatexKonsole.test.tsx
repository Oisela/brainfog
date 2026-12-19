// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LogMeldung } from "./api";
import { LatexKonsole } from "./LatexKonsole";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let el: HTMLDivElement;
let root: Root;
beforeEach(() => {
  el = document.createElement("div");
  document.body.append(el);
  root = createRoot(el);
});
afterEach(() => {
  act(() => root.unmount());
  el.remove();
});

const MELDUNGEN: LogMeldung[] = [
  { schwere: "fehler", datei: "main.tex", zeile: 12, text: "Missing } inserted." },
  { schwere: "warnung", datei: "main.tex", zeile: 3, text: "Overfull \\hbox" },
  { schwere: "warnung", datei: null, zeile: null, text: "Label(s) may have changed." },
];

function knopf(text: string) {
  return [...el.querySelectorAll("button")].find((b) => b.textContent?.includes(text)) as HTMLButtonElement | undefined;
}

describe("LatexKonsole", () => {
  it("counts errors and warnings in the badge and toggles", async () => {
    const umschalten = vi.fn();
    await act(async () => root.render(<LatexKonsole meldungen={MELDUNGEN} offen={false} onUmschalten={umschalten} onSpringe={() => {}} onTutor={() => {}} />));
    const badge = knopf("1 Fehler")!;
    expect(badge.textContent).toBe("1 Fehler · 2 Warnungen");
    expect(badge.getAttribute("aria-expanded")).toBe("false");
    expect(el.querySelector("li")).toBeNull();
    await act(async () => badge.click());
    expect(umschalten).toHaveBeenCalled();
  });

  it("jumps to the exact line and asks the tutor only for errors", async () => {
    const springe = vi.fn();
    const tutor = vi.fn();
    await act(async () => root.render(<LatexKonsole meldungen={MELDUNGEN} offen onUmschalten={() => {}} onSpringe={springe} onTutor={tutor} rohLog="! Missing } inserted." />));
    expect(el.querySelectorAll("li")).toHaveLength(3);
    await act(async () => knopf("Zeile 12")!.click());
    expect(springe).toHaveBeenCalledWith(MELDUNGEN[0]);
    const fragen = [...el.querySelectorAll("button")].filter((b) => b.textContent === "Fehler an Tutor fragen");
    expect(fragen).toHaveLength(1);
    await act(async () => fragen[0].click());
    expect(tutor).toHaveBeenCalledWith(MELDUNGEN[0]);
    // A message without a line has nothing to jump to.
    expect(knopf("Label(s) may have changed.")).toBeUndefined();
    expect(el.textContent).toContain("Rohes Log");
  });

  it("says when the build left nothing to report", async () => {
    await act(async () => root.render(<LatexKonsole meldungen={[]} offen onUmschalten={() => {}} onSpringe={() => {}} onTutor={() => {}} />));
    expect(knopf("0 Fehler")!.textContent).toBe("0 Fehler · 0 Warnungen");
    expect(el.textContent).toContain("Keine Meldungen");
  });

  it("shows undefined control sequence with clickable jump and tutor button", async () => {
    const springe = vi.fn();
    const tutor = vi.fn();
    const fehler: LogMeldung = { schwere: "fehler", datei: "broken.tex", zeile: 5, text: "Undefined control sequence." };
    await act(async () => root.render(<LatexKonsole meldungen={[fehler]} offen onUmschalten={() => {}} onSpringe={springe} onTutor={tutor} />));
    expect(knopf("1 Fehler")!.textContent).toBe("1 Fehler · 0 Warnungen");
    await act(async () => knopf("broken.tex, Zeile 5: Undefined control sequence.")!.click());
    expect(springe).toHaveBeenCalledWith(fehler);
    await act(async () => knopf("Fehler an Tutor fragen")!.click());
    expect(tutor).toHaveBeenCalledWith(fehler);
  });

  it("keeps the tutor button unwrapped and lets the error message wrap cleanly", async () => {
    const stil = document.createElement("style");
    stil.textContent = ["../../design/tokens.css", "../../design/base.css", "./latex.css"]
      .map((p) => readFileSync(new URL(p, import.meta.url), "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    try {
      const fehler: LogMeldung = { schwere: "fehler", datei: "broken.tex", zeile: 4, text: "Undefined control sequence." };
      await act(async () => root.render(<LatexKonsole meldungen={[fehler]} offen onUmschalten={() => {}} onSpringe={() => {}} onTutor={() => {}} />));
      const zeile = el.querySelector<HTMLElement>(".latex-fehler li")!;
      const textBtn = zeile.querySelector<HTMLElement>(".verweis")!;
      const tutorBtn = zeile.querySelector<HTMLElement>(".latex-fehler-btn")!;
      expect(getComputedStyle(zeile).flexWrap).toBe("wrap");
      expect(getComputedStyle(textBtn).minWidth).toMatch(/^0(px)?$/);
      expect(getComputedStyle(tutorBtn).whiteSpace).toBe("nowrap");
      expect(getComputedStyle(tutorBtn).flexShrink).toBe("0");
    } finally {
      stil.remove();
    }
  });
});
