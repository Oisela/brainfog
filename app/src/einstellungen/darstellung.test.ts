// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  aktuelleAnimationen,
  aufAkzent,
  aufgeloestesThema,
  ladeDarstellung,
  OPTIK_THEMA,
  parseDarstellung,
  STANDARD,
  wendeDarstellungAn,
  wenigerBewegung,
} from "./darstellung";

describe("parseDarstellung", () => {
  it("falls back to the defaults for missing or broken data", () => {
    expect(parseDarstellung(null)).toEqual(STANDARD);
    expect(parseDarstellung("{kaputt")).toEqual(STANDARD);
    expect(parseDarstellung("[1,2]")).toEqual(STANDARD);
    expect(parseDarstellung('{"schrift":"lila","dichte":3}')).toEqual(STANDARD);
  });

  it("keeps valid choices and clamps numbers", () => {
    const d = parseDarstellung(
      JSON.stringify({ thema: "dunkel", schrift: "atkinson", lesetext: 40, appletBreite: 1.73, lesemodus: true }),
    );
    expect(d.thema).toBe("dunkel");
    expect(d.schrift).toBe("atkinson");
    expect(d.lesetext).toBe(24);
    expect(d.appletBreite).toBe(1.7);
    expect(d.lesemodus).toBe(true);
    expect(parseDarstellung('{"lesetext":"8"}').lesetext).toBe(12);
  });

  it("knows one look only: an old colour world is dropped, the old scheme Papier becomes light (0.8.20, A1)", () => {
    expect(STANDARD.thema).toBe("hell");
    expect(STANDARD.schrift).toBe("sans");
    const alt = parseDarstellung('{"farbwelt":"graphit","thema":"papier"}');
    expect(alt.thema).toBe("hell");
    expect("farbwelt" in alt).toBe(false);
    expect(parseDarstellung(null, { thema: "papier" }).thema).toBe("hell");
  });

  it("moves by default; less movement is the app's own switch, and the old setting carries over", () => {
    expect(STANDARD.wenigerBewegung).toBe(false);
    expect(parseDarstellung('{"wenigerBewegung":true}').wenigerBewegung).toBe(true);
    expect(parseDarstellung('{"animationen":"aus"}').wenigerBewegung).toBe(true);
    expect(parseDarstellung('{"animationen":"dezent"}').wenigerBewegung).toBe(true);
    expect(parseDarstellung('{"animationen":"an"}').wenigerBewegung).toBe(false);
    // The newer field wins over the older one.
    expect(parseDarstellung('{"animationen":"aus","wenigerBewegung":false}').wenigerBewegung).toBe(false);
  });

  it("fills the window unless a narrower page width was chosen", () => {
    expect(STANDARD.breite).toBe("voll");
    expect(parseDarstellung('{"breite":"mittel"}').breite).toBe("mittel");
    expect(parseDarstellung('{"breite":"riesig"}').breite).toBe("voll");
  });

  it("takes over the older single settings once", () => {
    const d = parseDarstellung(null, { thema: "hell", lesetext: "18" });
    expect(d.thema).toBe("hell");
    expect(d.lesetext).toBe(18);
    expect(parseDarstellung('{"thema":"dunkel"}', { thema: "hell" }).thema).toBe("dunkel");
  });
});

describe("Optik theme", () => {
  it("survives a reload and puts the optics green and dark sheet on the root", () => {
    const d = parseDarstellung(JSON.stringify({ ...STANDARD, ...OPTIK_THEMA, thema: "dunkel" }));
    expect(d.grundDunkel).toBe("optik");
    expect(d.akzentDunkel).toBe("optik");
    const wurzel = document.createElement("div");
    wendeDarstellungAn(d, wurzel);
    expect(wurzel.dataset.grundDunkel).toBe("optik");
    expect(wurzel.style.getPropertyValue("--accent")).toBe("#9fd0ad");
  });
});

describe("aufgeloestesThema", () => {
  it("follows the system only for System", () => {
    expect(aufgeloestesThema("system", true)).toBe("dunkel");
    expect(aufgeloestesThema("system", false)).toBe("hell");
    expect(aufgeloestesThema("hell", true)).toBe("hell");
  });
});

describe("ladeDarstellung", () => {
  it("starts light without a stored choice, but a stored choice always wins", () => {
    localStorage.clear();
    expect(ladeDarstellung().thema).toBe("hell");
    for (const thema of ["system", "hell", "dunkel"] as const) {
      localStorage.clear();
      localStorage.setItem("lern.darstellung", JSON.stringify({ thema }));
      expect(ladeDarstellung().thema).toBe(thema);
      localStorage.clear();
      localStorage.setItem("lern.thema", thema);
      expect(ladeDarstellung().thema).toBe(thema);
    }
    localStorage.clear();
  });
});

describe("wendeDarstellungAn", () => {
  it("puts every choice on the root element", () => {
    const el = document.createElement("div");
    wendeDarstellungAn({ ...STANDARD, thema: "dunkel", lesemodus: true, leiste: "rechts", breite: "breit", appletBreite: 2 }, el);
    expect(el.dataset.theme).toBe("dunkel");
    expect(el.dataset.breite).toBe("breit");
    expect(el.dataset.lesemodus).toBe("an");
    expect(el.dataset.leiste).toBe("rechts");
    expect(el.style.getPropertyValue("--applet-anteil")).toBe("2fr");
    wendeDarstellungAn({ ...STANDARD, thema: "hell" }, el);
    expect(el.dataset.lesemodus).toBeUndefined();
    expect(el.dataset.farbwelt).toBeUndefined();
    expect(el.dataset.papier).toBeUndefined();
  });

  it("decides about movement by the switch alone, whatever the system asks for", () => {
    // His desktop has animations off, so every browser reports prefers-reduced-motion.
    const vorher = window.matchMedia;
    window.matchMedia = ((q: string) => ({ matches: q.includes("reduced-motion") })) as unknown as typeof window.matchMedia;
    try {
      const el = document.createElement("div");
      wendeDarstellungAn(STANDARD, el);
      expect(el.dataset.anim).toBe("an");
      expect(wenigerBewegung()).toBe(false);
      expect(aktuelleAnimationen()).toBe("an");
      wendeDarstellungAn({ ...STANDARD, wenigerBewegung: true }, el);
      expect(el.dataset.anim).toBe("aus");
      expect(wenigerBewegung()).toBe(true);
      expect(aktuelleAnimationen()).toBe("aus");
    } finally {
      window.matchMedia = vorher;
      wendeDarstellungAn(STANDARD, document.createElement("div"));
    }
  });
});

describe("aufAkzent", () => {
  it("picks dark ink on bright accents and white on dark accents (#1737)", () => {
    expect(aufAkzent("#ffee00")).toBe("#16181a");
    expect(aufAkzent("#ffffff")).toBe("#16181a");
    expect(aufAkzent("#102a5c")).toBe("#ffffff");
    expect(aufAkzent("#000000")).toBe("#ffffff");
  });
});
