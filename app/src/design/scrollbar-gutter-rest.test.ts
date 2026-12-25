import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");

// D8: the reserved gutter keeps the content from jumping sideways when the scrollbar appears.
describe("scrollbar-gutter auf den senkrechten Scrollflächen von Lernen, Neu, Dateien, Notizen und Fragen (D8)", () => {
  it.each([
    ["../lernen/lernen.css", []],
    ["../neu/neu.css", []],
    // The context menu is as wide as its entries and grows by the scrollbar; a gutter would only be an empty strip.
    ["../explorer/explorer.css", [".explorer-kontext"]],
    ["../notizen/notizen.css", []],
    ["../tutor/frei/fragen.css", []],
  ])("%s", (datei, ohne) => {
    const regeln = [...lies(datei).replace(/\/\*[\s\S]*?\*\//g, "").matchAll(/([^{}]+)\{([^{}]*)\}/g)];
    const scrollt = regeln.filter(([, , inhalt]) => /overflow-y:\s*(auto|scroll)/.test(inhalt));
    expect(scrollt.length).toBeGreaterThan(0);
    const nichtStabil = scrollt.filter(([, , inhalt]) => !/scrollbar-gutter:\s*stable;/.test(inhalt));
    expect(nichtStabil.map(([, selektor]) => selektor.trim())).toEqual(ohne);
  });
});
