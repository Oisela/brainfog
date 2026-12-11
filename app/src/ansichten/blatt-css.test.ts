// @vitest-environment happy-dom
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";

describe("Blatt-Segment-Buttons Kontrast (#1708)", () => {
  afterEach(() => {
    document.documentElement.removeAttribute("data-theme");
    document.head.innerHTML = "";
    document.body.innerHTML = "";
  });

  it("hebt den aktiven Segment-Button im Hell- und Dunkelmodus klar mit --accent / --on-accent von inaktiven ab", () => {
    const stil = document.createElement("style");
    stil.textContent = ["src/design/tokens.css", "src/design/base.css", "src/ansichten/blatt.css"]
      .map((f) => readFileSync(f, "utf8"))
      .join("\n");
    document.head.appendChild(stil);
    document.body.innerHTML = `<span class="teil-stand">
      <button class="segment" aria-pressed="true">Alleine</button>
      <button class="segment" aria-pressed="false">Mit Hilfe</button>
    </span>`;
    const aktiv = document.querySelector<HTMLButtonElement>('[aria-pressed="true"]')!;
    const inaktiv = document.querySelector<HTMLButtonElement>('[aria-pressed="false"]')!;

    for (const theme of ["hell", "dunkel"] as const) {
      document.documentElement.setAttribute("data-theme", theme);
      const sAktiv = getComputedStyle(aktiv);
      const sInaktiv = getComputedStyle(inaktiv);
      expect(sAktiv.backgroundColor, theme).toBe(theme === "hell" ? "#4a5d4e" : "#a7c0ab");
      expect(sAktiv.color, theme).toBe(theme === "hell" ? "#ffffff" : "#16181a");
      expect(sAktiv.fontWeight, theme).toBe("600");
      expect(sInaktiv.backgroundColor, theme).not.toBe(sAktiv.backgroundColor);
    }
  });
});
