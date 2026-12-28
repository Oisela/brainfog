import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");

// D8: the reserved gutter keeps the content from jumping sideways when the scrollbar appears.
describe("scrollbar-gutter: stable auf den senkrechten Scrollflächen von Brett und Applet (D8)", () => {
  it.each([
    ["./flaeche.css", [".flaechen-datei", '.flaechen-suche [role="listbox"]', ".brett-web-vorschlaege"]],
    ["./uebung-kette.css", [".kette-rumpf"]],
    ["./kacheln/standard.css", [".kachel-popup-inhalt"]],
    // .kit-koerper scrolls only in the narrow frame (media query).
    ["../applet/kit/applet-kit.css", [".kit-regler", ".kit-text", ".kit-koerper"]],
  ])("%s", (datei, erwartet) => {
    const regeln = [...lies(datei).replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const scrollt = regeln.filter(([, , inhalt]) => /overflow-y:\s*(auto|scroll)/.test(inhalt));
    expect(scrollt.map(([, selektor]) => selektor.trim())).toEqual(erwartet);
    for (const [, selektor, inhalt] of scrollt) expect(inhalt, selektor).toMatch(/scrollbar-gutter:\s*stable;/);
  });
});
