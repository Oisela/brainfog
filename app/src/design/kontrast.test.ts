import { describe, expect, it } from "vitest";
import * as fs from "node:fs";
import * as path from "node:path";
import { AKZENTE, aufAkzent, GRUND_DUNKEL, GRUND_HELL } from "../einstellungen/darstellung";

/**
 * WCAG-2.2-Kontrast-Test (UI-PRUEFE).
 * Liest tokens.css, berechnet relative Luminanz und Kontrastverhältnis
 * für alle Text/Fläche-Paare über alle 8 Gründe (3 Hell + 5 Dunkel) sowie
 * alle 64 Themen-Kombinationen (8 Gründe × 8 Akzente aus darstellung.ts).
 * Die Kachelfarben (brett/karten.tsx) und Formeln nutzen nur diese Text-Tokens,
 * darum gilt der Test auch für sie.
 * Bekannte Verstöße (Feldränder --rule) stehen in der Ausnahmeliste.
 */

function hexZuRgb(hex: string): [number, number, number] {
  const sauber = hex.replace("#", "").trim();
  const voll = sauber.length === 3
    ? sauber.split("").map((c) => c + c).join("")
    : sauber.slice(0, 6);
  const num = parseInt(voll, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function relativeLuminanz([r, g, b]: [number, number, number]): number {
  const norm = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return norm[0] * 0.2126 + norm[1] * 0.7152 + norm[2] * 0.0722;
}

function kontrastVerhaeltnis(c1: [number, number, number], c2: [number, number, number]): number {
  const l1 = relativeLuminanz(c1);
  const l2 = relativeLuminanz(c2);
  const heller = Math.max(l1, l2);
  const dunkler = Math.min(l1, l2);
  return (heller + 0.05) / (dunkler + 0.05);
}

function farbMischung(
  c1: [number, number, number],
  c2: [number, number, number],
  p: number,
): [number, number, number] {
  return [
    Math.round(c1[0] * p + c2[0] * (1 - p)),
    Math.round(c1[1] * p + c2[1] * (1 - p)),
    Math.round(c1[2] * p + c2[2] * (1 - p)),
  ];
}

function aufloesenZuRgb(wert: string, tokens: Record<string, string>, tiefe = 0): [number, number, number] {
  if (tiefe > 8) throw new Error(`Zyklische Token-Referenz: ${wert}`);
  const sauber = wert.trim();
  if (sauber.startsWith("#")) return hexZuRgb(sauber);
  const varMatch = sauber.match(/^var\((--[\w-]+)\)$/);
  if (varMatch) {
    const ziel = tokens[varMatch[1]];
    if (!ziel) throw new Error(`Unbekanntes Token: ${varMatch[1]}`);
    return aufloesenZuRgb(ziel, tokens, tiefe + 1);
  }
  const mixMatch = sauber.match(/^color-mix\(\s*in\s+srgb\s*,\s*([^,]+?)\s+(\d+(?:\.\d+)?)%\s*,\s*(.+?)\s*\)$/);
  if (mixMatch) {
    const c1 = aufloesenZuRgb(mixMatch[1], tokens, tiefe + 1);
    const p = parseFloat(mixMatch[2]) / 100;
    const c2 = aufloesenZuRgb(mixMatch[3], tokens, tiefe + 1);
    return farbMischung(c1, c2, p);
  }
  throw new Error(`Nicht aufloesbarer Farbwert: ${wert}`);
}

function parseTokenBlock(cssText: string, selectorPattern: RegExp): Record<string, string> {
  const match = cssText.match(selectorPattern);
  const tokens: Record<string, string> = {};
  if (!match) return tokens;
  const re = /(--[\w-]+):\s*([^;]+);/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(match[1])) !== null) {
    tokens[m[1]] = m[2].trim();
  }
  return tokens;
}

const GRUND_NAMEN = [
  ...GRUND_HELL.map((g) => `hell/${g.id}`),
  ...GRUND_DUNKEL.map((g) => `dunkel/${g.id}`),
];

function ladeFarbwelten(cssText: string): Record<string, Record<string, string>> {
  const hell = parseTokenBlock(cssText, /:root\s*\{([^}]+)\}/);
  const dunkel = { ...hell, ...parseTokenBlock(cssText, /:root\[data-theme="dunkel"\]\s*\{([^}]+)\}/) };
  const welten: Record<string, Record<string, string>> = {};
  for (const g of GRUND_HELL) {
    welten[`hell/${g.id}`] = g.id === "papier"
      ? hell
      : { ...hell, ...parseTokenBlock(cssText, new RegExp(`:root\\[data-theme="hell"\\]\\[data-grund-hell="${g.id}"\\]\\s*\\{([^}]+)\\}`)) };
  }
  for (const g of GRUND_DUNKEL) {
    welten[`dunkel/${g.id}`] = g.id === "graphit"
      ? dunkel
      : { ...dunkel, ...parseTokenBlock(cssText, new RegExp(`:root\\[data-theme="dunkel"\\]\\[data-grund-dunkel="${g.id}"\\]\\s*\\{([^}]+)\\}`)) };
  }
  return welten;
}

/**
 * Bekannte Verstöße gegen WCAG AA (Text 4,5 : 1, Feldränder 3,0 : 1).
 * Wird von der Folgeaufgabe UI-TOKENS-AUFRAEUMEN geleert.
 * Schlüsselformat: `${farbwelt} | ${flaeche} | ${text}`
 */
const BEKANNTE_VERSTOESSE = new Set<string>(
  // Every text token holds 4.5 : 1 on every surface; only the hairlines are light (floor checked below).
  GRUND_NAMEN.flatMap((welt) => [`${welt} | --paper | --rule`, `${welt} | --sheet | --rule`]),
);

it("das dunkle Schema setzt jede Farbe des hellen neu (nichts Helles scheint durch)", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "tokens.css"), "utf8");
  const hell = parseTokenBlock(css, /:root\s*\{([^}]+)\}/);
  const dunkel = parseTokenBlock(css, /:root\[data-theme="dunkel"\]\s*\{([^}]+)\}/);
  // The marks on a PDF page are the same in both schemes on purpose (the page stays white).
  const gleich = ["--pdf-marke", "--pdf-rahmen", "--pdf-text"];
  const farben = Object.entries(hell).filter(([k, v]) => v.startsWith("#") && !gleich.includes(k)).map(([k]) => k);
  expect(farben.filter((k) => !(k in dunkel))).toEqual([]);
});

it("kennt kein altes Aussehen mehr: keine Farbwelt, kein Papier-Schema, kein Kobalt (Testpunkt 27)", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "tokens.css"), "utf8");
  expect(css).not.toMatch(/data-farbwelt|data-papier/);
  for (const blau of ["#2b55a3", "#2e5bdb", "#1f4b96", "#8fb0ea", "#8eabff"]) expect(css).not.toContain(blau);
});

describe("WCAG-Kontrast-Test (tokens.css)", () => {
  const cssPfad = path.resolve(__dirname, "tokens.css");
  const css = fs.readFileSync(cssPfad, "utf8");
  const welten = ladeFarbwelten(css);

  const flaechen = ["--paper", "--sheet", "--faint"];
  const texte = [
    "--ink",
    "--muted",
    "--accent",
    "--due",
    "--ok",
    "--bad",
    "--st0",
    "--st1",
    "--st2",
    "--st3",
    "--status-offen",
    "--status-laeuft",
    "--status-geloest",
    "--status-hilfe",
    "--status-fehler",
    "--x1",
    "--x2",
    "--x3",
    "--x4",
    "--x5",
  ];

  it("lädt alle 8 Farbwelten (3 Hell- + 5 Dunkel-Gründe) vollständig aus tokens.css", () => {
    expect(Object.keys(welten)).toEqual([
      "hell/papier",
      "hell/weiss",
      "hell/warm",
      "dunkel/graphit",
      "dunkel/schwarz",
      "dunkel/nacht",
      "dunkel/warm",
      "dunkel/optik",
    ]);
    for (const [name, tokens] of Object.entries(welten)) {
      expect(tokens["--paper"], `${name} hat --paper`).toBeDefined();
      expect(tokens["--sheet"], `${name} hat --sheet`).toBeDefined();
      expect(tokens["--ink"], `${name} hat --ink`).toBeDefined();
      expect(tokens["--rule"], `${name} hat --rule`).toBeDefined();
    }
  });

  it("Text auf Flächen hält WCAG AA (4,5 : 1) oder steht in der Ausnahmeliste", () => {
    const neueVerstoesse: string[] = [];

    for (const [welt, tokens] of Object.entries(welten)) {
      for (const flaeche of flaechen) {
        for (const text of texte) {
          const cF = tokens[flaeche];
          const cT = tokens[text];
          if (!cF) {
            expect.fail(`Token ${flaeche} fehlt in Farbwelt ${welt}`);
          }
          if (!cT) {
            expect.fail(`Token ${text} fehlt in Farbwelt ${welt}`);
          }
          if (!cF.startsWith("#") || !cT.startsWith("#")) {
            console.warn(`[kontrast] Dynamisches Token in ${welt} übersprungen: ${flaeche}=${cF}, ${text}=${cT}`);
            continue;
          }

          const verhaeltnis = kontrastVerhaeltnis(hexZuRgb(cF), hexZuRgb(cT));
          const schluessel = `${welt} | ${flaeche} | ${text}`;

          if (verhaeltnis < 4.5) {
            if (!BEKANNTE_VERSTOESSE.has(schluessel)) {
              neueVerstoesse.push(`${schluessel}: ${verhaeltnis.toFixed(2)} : 1 (< 4.5)`);
            }
          }
        }
      }
    }

    expect(neueVerstoesse, "Neue Text-Kontrastverstöße gefunden!").toEqual([]);
  });

  it("Sonderpaare (--on-accent, --on3, --on-pause, aktueller Ort) halten WCAG AA (4,5 : 1)", () => {
    for (const [welt, tokens] of Object.entries(welten)) {
      // The current place in the sidebar: accent text on its soft ground.
      const ort = kontrastVerhaeltnis(aufloesenZuRgb(tokens["--accent-soft"], tokens), hexZuRgb(tokens["--accent"]));
      expect(ort, `${welt}: --accent auf --accent-soft`).toBeGreaterThanOrEqual(4.5);
      if (tokens["--accent"] && tokens["--on-accent"]) {
        const r = kontrastVerhaeltnis(hexZuRgb(tokens["--accent"]), hexZuRgb(tokens["--on-accent"]));
        expect(r, `${welt}: --on-accent auf --accent`).toBeGreaterThanOrEqual(4.5);
      }
      if (tokens["--st3"] && tokens["--on3"]) {
        const r = kontrastVerhaeltnis(hexZuRgb(tokens["--st3"]), hexZuRgb(tokens["--on3"]));
        expect(r, `${welt}: --on3 auf --st3`).toBeGreaterThanOrEqual(4.5);
      }
      if (tokens["--pause"] && tokens["--on-pause"]) {
        const r = kontrastVerhaeltnis(hexZuRgb(tokens["--pause"]), hexZuRgb(tokens["--on-pause"]));
        expect(r, `${welt}: --on-pause auf --pause`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("Bedeutungsfarben (0.8, A1: Aufgabe, Hilfe, Skript, Formel, Allein) halten WCAG AA (4,5 : 1) auf weichem Grund", () => {
    const semantik = [
      ["--farbe-aufgabe", "--x1", "--farbe-aufgabe-soft"],
      ["--farbe-hilfe", "--x3", "--farbe-hilfe-soft"],
      ["--farbe-skript", "--x5", "--farbe-skript-soft"],
      ["--farbe-formel", "--due", "--farbe-formel-soft"],
      ["--farbe-allein", "--ok", "--farbe-allein-soft"],
    ] as const;
    for (const [token, basis, soft] of semantik) {
      expect(css, `${token} in tokens.css`).toMatch(new RegExp(`${token}:\\s*var\\(${basis}\\);`));
      expect(css, `${soft} in tokens.css`).toMatch(new RegExp(`${soft}:\\s*color-mix\\(`));
    }
    const prozent = (name: string) => {
      const m = css.match(new RegExp(`${name}:\\s*color-mix\\([^;]*?(\\d+)%`));
      if (!m) throw new Error(`Kein color-mix-Anteil für ${name}`);
      return parseInt(m[1], 10) / 100;
    };
    for (const [welt, tokens] of Object.entries(welten)) {
      const sheet = hexZuRgb(tokens["--sheet"]);
      for (const [, basis, soft] of semantik) {
        const fg = hexZuRgb(tokens[basis]);
        const bg = farbMischung(fg, sheet, prozent(soft));
        expect(kontrastVerhaeltnis(bg, fg), `${welt}: ${basis} auf ${soft}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("Notiz-Marken (.notiz-marke) halten WCAG AA (4,5 : 1) in allen Farbwelten", () => {
    const notizenCss = fs.readFileSync(path.join(__dirname, "../notizen/notizen.css"), "utf8");
    function parseMarkeProzent(css: string, art: string): number {
      const block = css.match(new RegExp(`\\.notiz-marke\\[data-art="${art}"\\]\\s*\\{([^}]+)\\}`));
      if (!block) throw new Error(`Regel für .notiz-marke[data-art="${art}"] in notizen.css nicht gefunden`);
      const m = block[1].match(/background:\s*color-mix\([^;]*?(\d+)%/);
      if (!m) throw new Error(`Keine color-mix-Prozentangabe in notizen.css für ${art} gefunden`);
      return parseInt(m[1], 10) / 100;
    }

    const themaProzent = parseMarkeProzent(notizenCss, "thema");
    const knotenProzent = parseMarkeProzent(notizenCss, "knoten");

    for (const [welt, tokens] of Object.entries(welten)) {
      const ink = hexZuRgb(tokens["--ink"]);
      const sheet = hexZuRgb(tokens["--sheet"]);
      const due = hexZuRgb(tokens["--due"]);
      const ok = hexZuRgb(tokens["--ok"]);

      // thema: dynamisch aus notizen.css (.notiz-marke[data-art="thema"])
      const themaBg = farbMischung(due, sheet, themaProzent);
      const themaK = kontrastVerhaeltnis(themaBg, ink);
      expect(themaK, `${welt}: thema-marke Kontrast`).toBeGreaterThanOrEqual(4.5);

      // knoten: dynamisch aus notizen.css (.notiz-marke[data-art="knoten"])
      const knotenBg = farbMischung(ok, sheet, knotenProzent);
      const knotenK = kontrastVerhaeltnis(knotenBg, ink);
      expect(knotenK, `${welt}: knoten-marke Kontrast`).toBeGreaterThanOrEqual(4.5);

      // fach: accent-soft
      if (tokens["--accent-soft"]) {
        const fachBg = aufloesenZuRgb(tokens["--accent-soft"], tokens);
        const fachK = kontrastVerhaeltnis(fachBg, ink);
        expect(fachK, `${welt}: fach-marke Kontrast`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("Feldränder (--rule) auf Flächen halten WCAG 1.4.11 (3,0 : 1) oder stehen in der Ausnahmeliste", () => {
    const neueVerstoesse: string[] = [];

    for (const [welt, tokens] of Object.entries(welten)) {
      for (const flaeche of ["--paper", "--sheet"]) {
        const cF = tokens[flaeche];
        const cR = tokens["--rule"];
        if (!cF) {
          expect.fail(`Token ${flaeche} fehlt in Farbwelt ${welt}`);
        }
        if (!cR) {
          expect.fail(`Token --rule fehlt in Farbwelt ${welt}`);
        }
        if (!cF.startsWith("#") || !cR.startsWith("#")) {
          console.warn(`[kontrast] Dynamisches Token in ${welt} übersprungen: ${flaeche}=${cF}, --rule=${cR}`);
          continue;
        }

        const verhaeltnis = kontrastVerhaeltnis(hexZuRgb(cF), hexZuRgb(cR));
        const schluessel = `${welt} | ${flaeche} | --rule`;

        if (verhaeltnis < 3.0) {
          if (!BEKANNTE_VERSTOESSE.has(schluessel)) {
            neueVerstoesse.push(`${schluessel}: ${verhaeltnis.toFixed(2)} : 1 (< 3.0)`);
          }
        }
      }
    }

    expect(neueVerstoesse, "Neue Feldrand-Kontrastverstöße gefunden!").toEqual([]);
  });

  it("Haarlinien sind nicht schwächer als bisher in Graphit", () => {
    // Graphit hell hatte 1,33 : 1 auf --paper und 1,42 : 1 auf --sheet; das bleibt die Untergrenze
    // (hell/weiss tauscht Hell/Dunkel zwischen --paper #ffffff und --sheet #f5f6f7, daher min/max).
    for (const [welt, tokens] of Object.entries(welten)) {
      const aufPaper = kontrastVerhaeltnis(hexZuRgb(tokens["--paper"]), hexZuRgb(tokens["--rule"]));
      const aufSheet = kontrastVerhaeltnis(hexZuRgb(tokens["--sheet"]), hexZuRgb(tokens["--rule"]));
      expect(Math.min(aufPaper, aufSheet), `${welt} --rule min`).toBeGreaterThanOrEqual(1.33);
      expect(Math.max(aufPaper, aufSheet), `${welt} --rule max`).toBeGreaterThanOrEqual(1.42);
      // Controls (buttons, fields) carry the stronger line.
      const stark = kontrastVerhaeltnis(hexZuRgb(tokens["--sheet"]), hexZuRgb(tokens["--rule-stark"]));
      expect(stark, `${welt} --rule-stark`).toBeGreaterThan(aufSheet);
    }
  });

  it("Ausnahmeliste enthält keine veralteten Einträge (die bereits WCAG erfüllen)", () => {
    const ueberfluessig: string[] = [];

    for (const eintrag of BEKANNTE_VERSTOESSE) {
      const [welt, flaeche, element] = eintrag.split(" | ");
      const tokens = welten[welt];
      if (!tokens) continue;

      const cF = tokens[flaeche];
      const cE = tokens[element];
      if (!cF || !cE) {
        expect.fail(`Ausnahme bezieht sich auf fehlendes Token in ${welt}: ${!cF ? flaeche : element}`);
      }
      if (!cF.startsWith("#") || !cE.startsWith("#")) {
        console.warn(`[kontrast] Dynamisches Token in Ausnahme übersprungen: ${eintrag}`);
        continue;
      }

      const verhaeltnis = kontrastVerhaeltnis(hexZuRgb(cF), hexZuRgb(cE));
      const schwelle = element === "--rule" ? 3.0 : 4.5;

      if (verhaeltnis >= schwelle) {
        ueberfluessig.push(`${eintrag}: Kontrast ist jetzt ${verhaeltnis.toFixed(2)} : 1 (>= ${schwelle})`);
      }
    }

    expect(ueberfluessig, "Ausnahme(n) können aus BEKANNTE_VERSTOESSE entfernt werden!").toEqual([]);
  });

  it("--rule-stark hält WCAG 1.4.11 (3,0 : 1) gegen --paper, --sheet und --faint in allen 8 Grund-Presets", () => {
    expect(Object.keys(welten)).toHaveLength(8);
    for (const [name, tokens] of Object.entries(welten)) {
      const stark = aufloesenZuRgb(tokens["--rule-stark"], tokens);
      for (const flaeche of flaechen) {
        const v = kontrastVerhaeltnis(aufloesenZuRgb(tokens[flaeche], tokens), stark);
        expect(v, `${name}: --rule-stark auf ${flaeche}`).toBeGreaterThanOrEqual(3.0);
      }
    }
    const schwarz = welten["dunkel/schwarz"];
    expect(
      kontrastVerhaeltnis(hexZuRgb(schwarz["--sheet"]), hexZuRgb(schwarz["--rule"])),
      "dunkel/schwarz: --rule auf --sheet",
    ).toBeGreaterThanOrEqual(1.45);
  });

  it(".mk-h und .mk-av halten WCAG AA (4,5 : 1) in allen 8 Grund-Presets (auch über --faint-Hoverzeilen)", () => {
    const baseCss = fs.readFileSync(path.resolve(__dirname, "base.css"), "utf8");
    const block = baseCss.match(/\.mk-h,\s*\n?\.mk-av\s*\{([^}]+)\}/);
    expect(block, ".mk-h, .mk-av Regel in base.css").toBeTruthy();
    const bgMatch = block![1].match(/background:\s*([^;]+);/);
    expect(bgMatch, ".mk-h, .mk-av background").toBeTruthy();
    const bgWert = bgMatch![1].trim();
    expect(bgWert, ".mk-h, .mk-av mischt gegen --sheet statt transparent").toContain("var(--sheet)");

    for (const [name, tokens] of Object.entries(welten)) {
      const bg = aufloesenZuRgb(bgWert, tokens);
      const fg = aufloesenZuRgb(tokens["--st2"], tokens);
      expect(kontrastVerhaeltnis(bg, fg), `${name}: .mk-h/.mk-av`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it(".schalter-Aus-Zustand hält WCAG 1.4.11 (3,0 : 1) in allen 8 Grund-Presets", () => {
    const baseCss = fs.readFileSync(path.resolve(__dirname, "base.css"), "utf8");
    const bahn = baseCss.match(/\.schalter-bahn\s*\{([^}]+)\}/)?.[1] ?? "";
    const knopf = baseCss.match(/\.schalter-knopf\s*\{([^}]+)\}/)?.[1] ?? "";
    const bahnBgWert = bahn.match(/background:\s*([^;]+);/)?.[1]?.trim();
    const knopfBgWert = knopf.match(/background:\s*([^;]+);/)?.[1]?.trim();
    expect(bahnBgWert, ".schalter-bahn background").toBeTruthy();
    expect(knopfBgWert, ".schalter-knopf background").toBeTruthy();

    for (const [name, tokens] of Object.entries(welten)) {
      const bahnRgb = aufloesenZuRgb(bahnBgWert!, tokens);
      const knopfRgb = aufloesenZuRgb(knopfBgWert!, tokens);
      for (const flaeche of flaechen) {
        expect(
          kontrastVerhaeltnis(aufloesenZuRgb(tokens[flaeche], tokens), bahnRgb),
          `${name}: .schalter-bahn auf ${flaeche}`,
        ).toBeGreaterThanOrEqual(3.0);
      }
      expect(
        kontrastVerhaeltnis(bahnRgb, knopfRgb),
        `${name}: .schalter-knopf auf .schalter-bahn`,
      ).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("--accent-soft wird dynamisch über color-mix() berechnet und hält WCAG AA (4,5 : 1) in allen 8 Grund-Presets", () => {
    expect(welten["hell/papier"]["--accent-soft"]).toMatch(/^color-mix\(in srgb, var\(--accent\) \d+%, var\(--paper\)\)$/);
    expect(welten["dunkel/graphit"]["--accent-soft"]).toMatch(/^color-mix\(in srgb, var\(--accent\) \d+%, var\(--paper\)\)$/);
    for (const [name, tokens] of Object.entries(welten)) {
      const soft = aufloesenZuRgb(tokens["--accent-soft"], tokens);
      expect(kontrastVerhaeltnis(soft, hexZuRgb(tokens["--accent"])), `${name}: --accent auf --accent-soft`).toBeGreaterThanOrEqual(4.5);
      expect(kontrastVerhaeltnis(soft, hexZuRgb(tokens["--ink"])), `${name}: --ink auf --accent-soft`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('[data-theme="dunkel"]:not(:root) konsolidiert alle Dunkel-Tokens inkl. --farbe-*-soft', () => {
    expect(css).toMatch(/\[data-theme="dunkel"\]:not\(:root\),\s*\n:root\[data-theme="dunkel"\]\s*\{/);
    const softBlock = css.match(/\[data-theme="dunkel"\]:not\(:root\)\s*\{([^}]+)\}/);
    expect(softBlock, '--farbe-*-soft-Block für [data-theme="dunkel"]:not(:root)').toBeTruthy();
    for (const token of ["--farbe-aufgabe-soft", "--farbe-hilfe-soft", "--farbe-skript-soft", "--farbe-formel-soft", "--farbe-allein-soft"]) {
      expect(softBlock![1]).toContain(token);
    }
  });
});

describe("WCAG-AA-Matrix: alle 64 Themen-Kombinationen (8 Gründe × 8 Akzente)", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "tokens.css"), "utf8");
  const welten = ladeFarbwelten(css);
  const kombinationen = Object.entries(welten).flatMap(([welt, tokens]) =>
    AKZENTE.map((akzent) => ({ welt, tokens, akzent })),
  );

  it("deckt exakt 64 Kombinationen (8 Gründe × 8 Akzente) ab", () => {
    expect(Object.keys(welten)).toHaveLength(8);
    expect(AKZENTE).toHaveLength(8);
    expect(kombinationen).toHaveLength(64);
  });

  it.each(kombinationen)("$welt + $akzent.id hält WCAG AA (4,5 : 1) für --accent, --accent-soft und --on-accent", ({ welt, tokens, akzent }) => {
    const modus = welt.startsWith("dunkel/") ? "dunkel" : "hell";
    const accentHex = akzent[modus];
    // Matches wendeDarstellungAn() in einstellungen/darstellung.ts: salbei uses tokens.css (12 % / 20 %), other presets 14 % / 20 %.
    const accentSoft = akzent.id === "salbei"
      ? tokens["--accent-soft"]
      : `color-mix(in srgb, ${accentHex} ${modus === "dunkel" ? "20%" : "14%"}, var(--paper))`;
    const onAccent = aufAkzent(accentHex);

    if (akzent.id === "salbei") {
      expect(accentHex.toLowerCase(), `${welt}: salbei entspricht tokens.css --accent`).toBe(tokens["--accent"].toLowerCase());
      expect(onAccent.toLowerCase(), `${welt}: salbei entspricht tokens.css --on-accent`).toBe(tokens["--on-accent"].toLowerCase());
    }

    const kombiTokens = { ...tokens, "--accent": accentHex, "--accent-soft": accentSoft, "--on-accent": onAccent };
    const accentRgb = hexZuRgb(accentHex);
    const softRgb = aufloesenZuRgb(accentSoft, kombiTokens);

    for (const flaeche of ["--paper", "--sheet", "--faint"] as const) {
      expect(
        kontrastVerhaeltnis(hexZuRgb(tokens[flaeche]), accentRgb),
        `${welt} + ${akzent.id}: --accent auf ${flaeche}`,
      ).toBeGreaterThanOrEqual(4.5);
    }
    expect(
      kontrastVerhaeltnis(softRgb, accentRgb),
      `${welt} + ${akzent.id}: --accent auf --accent-soft`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      kontrastVerhaeltnis(softRgb, hexZuRgb(tokens["--ink"])),
      `${welt} + ${akzent.id}: --ink auf --accent-soft`,
    ).toBeGreaterThanOrEqual(4.5);
    expect(
      kontrastVerhaeltnis(accentRgb, hexZuRgb(onAccent)),
      `${welt} + ${akzent.id}: --on-accent auf --accent`,
    ).toBeGreaterThanOrEqual(4.5);
  });
});

describe("sanfte Kachelfarben (--sk-*, 0.8.20)", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "tokens.css"), "utf8");
  const welten = ladeFarbwelten(css);
  const namen = Object.keys(welten["hell/papier"]).filter((k) => k.startsWith("--sk-"));

  it("es gibt elf, in Hell und Dunkel je eigen gesetzt", () => {
    expect(namen).toHaveLength(11);
    const dunkel = parseTokenBlock(css, /:root\[data-theme="dunkel"\]\s*\{([^}]+)\}/);
    expect(namen.filter((k) => !(k in dunkel))).toEqual([]);
  });

  for (const welt of Object.keys(welten)) {
    it(`Schrift in jeder sanften Farbe hält 4,5 : 1 auf Papier, Blatt und Fläche (${welt})`, () => {
      for (const fl of ["--paper", "--sheet", "--faint"]) {
        for (const n of namen) {
          const v = kontrastVerhaeltnis(hexZuRgb(welten[welt][n]), hexZuRgb(welten[welt][fl]));
          expect(v, `${welt} ${n} auf ${fl}`).toBeGreaterThanOrEqual(4.5);
        }
      }
    });
  }

  it("die Farben unterscheiden sich (keine zwei gleich im selben Schema)", () => {
    for (const welt of ["hell/papier", "dunkel/graphit"]) {
      const werte = namen.map((n) => welten[welt][n].toLowerCase());
      expect(new Set(werte).size).toBe(werte.length);
    }
  });
});
