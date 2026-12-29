// @vitest-environment happy-dom
import { describe, expect, it } from "vitest";
import {
  AKZENTE,
  aktuelleAnimationen,
  aufAkzent,
  aufgeloestesThema,
  GRUND_DUNKEL,
  GRUND_HELL,
  hexZuRgb,
  kontrastFarbe,
  kontrastVerhaeltnis,
  ladeDarstellung,
  LESEABSTAND_MAX,
  LESEABSTAND_MIN,
  leseAbstandCss,
  LESETEXT_MAX,
  LESETEXT_MIN,
  OPTIK_THEMA,
  parseDarstellung,
  speichereDarstellung,
  STANDARD,
  wendeDarstellungAn,
  wenigerBewegung,
  ZEILENBREITE_MAX,
  ZEILENBREITE_MIN,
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
      JSON.stringify({
        thema: "dunkel",
        schrift: "atkinson",
        lesetext: 40,
        leseabstand: 50,
        zeilenbreite: 150,
        appletBreite: 1.73,
        lesemodus: true,
      }),
    );
    expect(d.thema).toBe("dunkel");
    expect(d.schrift).toBe("atkinson");
    expect(d.lesetext).toBe(LESETEXT_MAX);
    expect(d.lesetext).toBe(35);
    expect(parseDarstellung('{"lesetext":32}').lesetext).toBe(32);
    expect(d.leseabstand).toBe(LESEABSTAND_MAX);
    expect(d.zeilenbreite).toBe(ZEILENBREITE_MAX);
    expect(d.appletBreite).toBe(1.7);
    expect(d.lesemodus).toBe(true);
    expect(parseDarstellung('{"lesetext":"8"}').lesetext).toBe(LESETEXT_MIN);
    expect(parseDarstellung('{"leseabstand":-4}').leseabstand).toBe(LESEABSTAND_MIN);
    expect(parseDarstellung('{"leseabstand":"7.4"}').leseabstand).toBe(7);
    expect(parseDarstellung('{"leseabstand":"abc"}').leseabstand).toBe(STANDARD.leseabstand);
    expect(parseDarstellung('{"zeilenbreite":20}').zeilenbreite).toBe(ZEILENBREITE_MIN);
    expect(parseDarstellung('{"zeilenbreite":"72.4"}').zeilenbreite).toBe(72);
    expect(parseDarstellung('{"zeilenbreite":null}').zeilenbreite).toBe(STANDARD.zeilenbreite);
  });

  it("keeps reading defaults unchanged and scales letter and word spacing together (0.9, FL3A)", () => {
    expect(STANDARD.lesetext).toBe(16);
    expect(STANDARD.leseabstand).toBe(0);
    expect(STANDARD.zeilenbreite).toBe(68);
    expect(leseAbstandCss(0)).toEqual({ zeichen: "normal", wort: "normal" });
    expect(leseAbstandCss(-5)).toEqual({ zeichen: "normal", wort: "normal" });
    expect(leseAbstandCss(7)).toEqual({ zeichen: "0.07em", wort: "0.14em" });
    expect(leseAbstandCss(14)).toEqual({ zeichen: "0.14em", wort: "0.28em" });
    expect(leseAbstandCss(40)).toEqual({ zeichen: "0.14em", wort: "0.28em" });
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
  it("persists reading slider settings in localStorage and resets only those sliders", () => {
    localStorage.clear();
    const angepasst = {
      ...STANDARD,
      thema: "dunkel" as const,
      schrift: "atkinson" as const,
      lesetext: 22,
      leseabstand: 10,
      zeilenbreite: 58,
    };
    speichereDarstellung(angepasst);
    const geladen = ladeDarstellung();
    expect(geladen.lesetext).toBe(22);
    expect(geladen.leseabstand).toBe(10);
    expect(geladen.zeilenbreite).toBe(58);
    const el = document.createElement("div");
    wendeDarstellungAn(geladen, el);
    expect(el.style.getPropertyValue("--lesetext")).toBe("22px");
    expect(el.style.getPropertyValue("--lese-zeichenabstand")).toBe("0.10em");
    expect(el.style.getPropertyValue("--lese-wortabstand")).toBe("0.20em");
    expect(el.style.getPropertyValue("--zeile-max")).toBe("58ch");

    const zurueck = {
      ...geladen,
      lesetext: STANDARD.lesetext,
      leseabstand: STANDARD.leseabstand,
      zeilenbreite: STANDARD.zeilenbreite,
    };
    speichereDarstellung(zurueck);
    wendeDarstellungAn(ladeDarstellung(), el);
    expect(el.dataset.theme).toBe("dunkel");
    expect(el.dataset.schrift).toBe("atkinson");
    expect(el.style.getPropertyValue("--lesetext")).toBe("16px");
    expect(el.style.getPropertyValue("--lese-zeichenabstand")).toBe("normal");
    expect(el.style.getPropertyValue("--lese-wortabstand")).toBe("normal");
    expect(el.style.getPropertyValue("--zeile-max")).toBe("68ch");
    localStorage.clear();
    wendeDarstellungAn(STANDARD, document.createElement("div"));
  });

  it("puts every choice on the root element", () => {
    const el = document.createElement("div");
    wendeDarstellungAn(
      { ...STANDARD, thema: "dunkel", lesemodus: true, leiste: "rechts", breite: "breit", appletBreite: 2, leseabstand: 8, zeilenbreite: 56 },
      el,
    );
    expect(el.dataset.theme).toBe("dunkel");
    expect(el.dataset.breite).toBe("breit");
    expect(el.dataset.lesemodus).toBe("an");
    expect(el.dataset.leiste).toBe("rechts");
    expect(el.style.getPropertyValue("--applet-anteil")).toBe("2fr");
    expect(el.style.getPropertyValue("--lese-zeichenabstand")).toBe("0.08em");
    expect(el.style.getPropertyValue("--lese-wortabstand")).toBe("0.16em");
    expect(el.style.getPropertyValue("--zeile-max")).toBe("56ch");
    wendeDarstellungAn({ ...STANDARD, thema: "hell" }, el);
    expect(el.dataset.lesemodus).toBeUndefined();
    expect(el.dataset.farbwelt).toBeUndefined();
    expect(el.dataset.papier).toBeUndefined();
    expect(el.style.getPropertyValue("--lese-zeichenabstand")).toBe("normal");
    expect(el.style.getPropertyValue("--lese-wortabstand")).toBe("normal");
    expect(el.style.getPropertyValue("--zeile-max")).toBe("68ch");
  });

  it("keeps --zeile-max monotonic at 68 ch when reading mode is on (0.9, FL3A)", () => {
    const el = document.createElement("div");
    for (const breite of [66, 67, 68, 69]) {
      wendeDarstellungAn({ ...STANDARD, lesemodus: true, zeilenbreite: breite }, el);
      expect(el.dataset.lesemodus).toBe("an");
      expect(el.style.getPropertyValue("--zeile-max")).toBe(`${breite}ch`);
    }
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

  it("picks the higher-contrast WCAG foreground on mid-luminance accents (Karte 3212)", () => {
    for (const hex of ["#e08230", "#6495ed", "#34a853", "#a084ca"]) {
      const fg = aufAkzent(hex);
      expect(fg).toBe("#16181a");
      const rgb = hexZuRgb(hex)!;
      expect(kontrastVerhaeltnis(rgb, hexZuRgb(fg)!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("AKZENTE × GRUND_* Kontrastmatrix (Karte 3212)", () => {
  const mischeSrgb = (a: string, anteilA: number, b: string): [number, number, number] => {
    const ra = hexZuRgb(a)!;
    const rb = hexZuRgb(b)!;
    return [
      Math.round(ra[0] * anteilA + rb[0] * (1 - anteilA)),
      Math.round(ra[1] * anteilA + rb[1] * (1 - anteilA)),
      Math.round(ra[2] * anteilA + rb[2] * (1 - anteilA)),
    ];
  };

  it("keeps >= 4.5:1 for all 8 AKZENTE on all 8 GRUND_* presets and --accent-soft", () => {
    for (const a of AKZENTE) {
      const hellRgb = hexZuRgb(a.hell)!;
      expect(kontrastVerhaeltnis(hellRgb, hexZuRgb(aufAkzent(a.hell))!)).toBeGreaterThanOrEqual(4.5);
      for (const g of GRUND_HELL) {
        expect(kontrastVerhaeltnis(hellRgb, hexZuRgb(g.farbe)!), `${a.id} on ${g.id} paper`).toBeGreaterThanOrEqual(4.5);
        expect(kontrastVerhaeltnis(hellRgb, hexZuRgb(g.flaeche)!), `${a.id} on ${g.id} sheet`).toBeGreaterThanOrEqual(4.5);
        expect(kontrastVerhaeltnis(hellRgb, mischeSrgb(a.hell, 0.14, g.farbe)), `${a.id} on ${g.id} accent-soft`).toBeGreaterThanOrEqual(4.5);
      }

      const dunkelRgb = hexZuRgb(a.dunkel)!;
      expect(kontrastVerhaeltnis(dunkelRgb, hexZuRgb(aufAkzent(a.dunkel))!)).toBeGreaterThanOrEqual(4.5);
      for (const g of GRUND_DUNKEL) {
        expect(kontrastVerhaeltnis(dunkelRgb, hexZuRgb(g.farbe)!), `${a.id} on ${g.id} paper`).toBeGreaterThanOrEqual(4.5);
        expect(kontrastVerhaeltnis(dunkelRgb, hexZuRgb(g.flaeche)!), `${a.id} on ${g.id} sheet`).toBeGreaterThanOrEqual(4.5);
        expect(kontrastVerhaeltnis(dunkelRgb, mischeSrgb(a.dunkel, 0.2, g.farbe)), `${a.id} on ${g.id} accent-soft`).toBeGreaterThanOrEqual(4.5);
      }
    }

    const bernstein = AKZENTE.find((a) => a.id === "bernstein")!;
    expect(bernstein.hell).toBe("#815113");
    expect(kontrastVerhaeltnis(hexZuRgb(bernstein.hell)!, [255, 255, 255])).toBeGreaterThanOrEqual(6.5);
  });

  it("provides ink and rule tokens on every GRUND_HELL and GRUND_DUNKEL preset", () => {
    for (const g of [...GRUND_HELL, ...GRUND_DUNKEL]) {
      expect(hexZuRgb(g.ink)).not.toBeNull();
      expect(hexZuRgb(g.rule)).not.toBeNull();
      expect(kontrastVerhaeltnis(hexZuRgb(g.ink)!, hexZuRgb(g.farbe)!)).toBeGreaterThanOrEqual(4.5);
      expect(kontrastVerhaeltnis(hexZuRgb(g.ink)!, hexZuRgb(g.flaeche)!)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

describe("kontrastFarbe", () => {
  it("adjusts custom subject hex colors to at least WCAG AA (4.5:1) on light and dark paper (#1759)", () => {
    const kontrast = (a: string, b: string) => kontrastVerhaeltnis(hexZuRgb(a)!, hexZuRgb(b)!);
    // Light paper (#f2f3f3): #3a6ea5 already passes (>= 4.5), #4f8a5b is darkened until >= 4.5.
    expect(kontrastFarbe("#3a6ea5", "#f2f3f3")).toBe("#3a6ea5");
    expect(kontrast(kontrastFarbe("#3a6ea5", "#f2f3f3"), "#f2f3f3")).toBeGreaterThanOrEqual(4.5);
    const hellGruen = kontrastFarbe("#4f8a5b", "#f2f3f3");
    expect(hellGruen).not.toBe("#4f8a5b");
    expect(kontrast(hellGruen, "#f2f3f3")).toBeGreaterThanOrEqual(4.5);

    // Dark paper (#16181a / #141618): both #3a6ea5 and #4f8a5b are lightened to >= 4.5.
    for (const papier of ["#16181a", "#141618"]) {
      for (const farbe of ["#3a6ea5", "#4f8a5b"]) {
        const angepasst = kontrastFarbe(farbe, papier);
        expect(angepasst).not.toBe(farbe);
        expect(kontrast(angepasst, papier)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("guards extreme custom accent hex colors in wendeDarstellungAn (Karte 3212)", () => {
    const el = document.createElement("div");
    try {
      // Extreme light color on light paper -> darkened to >= 4.5:1
      wendeDarstellungAn({ ...STANDARD, thema: "hell", grundHell: "papier", akzentHell: "#ffff00" }, el);
      const hellAngepasst = el.style.getPropertyValue("--accent");
      expect(hellAngepasst).not.toBe("#ffff00");
      expect(kontrastVerhaeltnis(hexZuRgb(hellAngepasst)!, hexZuRgb("#f2f3f3")!)).toBeGreaterThanOrEqual(4.5);
      expect(el.style.getPropertyValue("--on-accent")).toBe(aufAkzent(hellAngepasst));

      // Extreme dark color on dark paper -> lightened to >= 4.5:1
      wendeDarstellungAn({ ...STANDARD, thema: "dunkel", grundDunkel: "graphit", akzentDunkel: "#101010" }, el);
      const dunkelAngepasst = el.style.getPropertyValue("--accent");
      expect(dunkelAngepasst).not.toBe("#101010");
      expect(kontrastVerhaeltnis(hexZuRgb(dunkelAngepasst)!, hexZuRgb("#16181a")!)).toBeGreaterThanOrEqual(4.5);
      expect(el.style.getPropertyValue("--on-accent")).toBe(aufAkzent(dunkelAngepasst));
    } finally {
      wendeDarstellungAn(STANDARD, document.createElement("div"));
    }
  });
});
