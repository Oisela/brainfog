import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { BrettVerbindung } from "../../../typen/BrettVerbindung";

// Test data until B3 connects the core: the computed state of the example board in
// docs/format/bretter.md (docs/beispiel/vault/bretter/01M75B3740M9S346Q3D25VT4F5-brewster-winkel/),
// plus a `tafel` and an `applet` card in the last step (B5). The tafel ID is fixed, the test vault's
// tafeln get new IDs each time: without a tafel of this ID the card shows "Tafel fehlt".
export const PROBE_TAFEL = "01M75B3F00PR0BE0TAFE000001";
export const BEISPIEL: BrettStand = {
  elemente: [
    { art: "text", groesse: "gross", id: "01M75B3838V37E3S3E28JT97KB", schritt: 1, text: "Brewster-Winkel", wer: "tutor", x: 4, y: 2 },
    { art: "kasten", b: 70, h: 40, id: "01M75B392G6CQ643DZVMXXQKFB", schritt: 1, titel: "Reflexion an Glas", wer: "tutor", x: 2, y: 10 },
    { art: "formel", farbe: "accent", formel: "$\\tan\\theta_B = \\frac{n_2}{n_1}$", id: "01M75B3A1RF5KZNWJ47TAN9ZT2", schritt: 2, wer: "tutor", x: 6, y: 30 },
    { art: "zeile", formel: "$\\theta_B = \\arctan \\frac{\\htmlClass{t-n}{n_2}}{n_1}$", id: "01M75B3B104MNPZX45HY43KWJR", rechnung: "brewster", schritt: 3, wer: "tutor", x: 80, y: 16 },
    { art: "pfeil", id: "01M75B3CZGAWSH8VHTPRE95B9E", nach: [78, 20], schritt: 3, text: "auflösen", von: [52, 20], wer: "tutor" },
    { art: "zeile", formel: "$\\theta_B = \\arctan \\htmlClass{t-n}{1{,}5} \\approx 56{,}3^\\circ$", id: "01M75B3C08P1XPA7Z3DJ8FSSZ5", rechnung: "brewster", schritt: 4, warum: "$n_1 = 1$", wer: "tutor", x: 80, y: 24 },
    { art: "tafel", b: 64, h: 40, id: "01M75B3F2N5W6Y8ZB3KD7Q1TAF", schritt: 4, wer: "tutor", x: 2, y: 56, ziel: PROBE_TAFEL },
    { art: "applet", b: 64, h: 44, id: "01M75B3F2N5W6Y8ZB3KD7Q1APP", schritt: 4, wer: "tutor", x: 72, y: 56, ziel: "test-feder" },
  ],
  fremde: [],
  gemeldet: [],
  id: "01M75B3740M9S346Q3D25VT4F5",
  schritte: [
    { nr: 1, satz: "Wann ist reflektiertes Licht ganz polarisiert?" },
    { nr: 2, satz: "Stehen reflektierter und gebrochener Strahl senkrecht, fehlt der p-Anteil." },
    { nr: 3, satz: "Nach dem Winkel aufgelöst." },
    { nr: 4, satz: "Für Glas mit $n_2 = 1{,}5$ an Luft." },
  ],
  titel: "Brewster-Winkel",
  verbindungen: [
    { id: "01M75B3DYRE0ZBGJ09TQM83XSS", nach: "01M75B392G6CQ643DZVMXXQKFB", text: "gilt für diesen Fall", von: "01M75B3C08P1XPA7Z3DJ8FSSZ5", wer: "tutor" },
  ],
};

const FORMELN = [
  "$E = mc^2$",
  "$\\int_0^\\infty e^{-x^2}\\,dx = \\frac{\\sqrt{\\pi}}{2}$",
  "$\\nabla \\times \\vec B = \\mu_0 \\vec j + \\mu_0\\varepsilon_0 \\frac{\\partial \\vec E}{\\partial t}$",
  "$n_1 \\sin\\alpha = n_2 \\sin\\beta$",
  "$\\sum_{k=1}^{n} k = \\frac{n(n+1)}{2}$",
];

/**
 * The load test board of B2: `zellen` cells of three elements each (300 for 100 cells), a box, a
 * formula and in turn a text, a line, an arrow or a sketch, one step per row of ten cells, and a
 * connection every fifth cell.
 */
export function grossesBrett(zellen = 100): BrettStand {
  const elemente: BrettLiegend[] = [];
  const verbindungen: BrettVerbindung[] = [];
  for (let i = 0; i < zellen; i++) {
    const x = (i % 10) * 60, y = Math.floor(i / 10) * 36, schritt = Math.floor(i / 10) + 1;
    const lege = (id: string, e: Partial<BrettLiegend>) =>
      elemente.push({ ...e, id: `${id}${i}`, wer: "tutor", schritt } as BrettLiegend);
    lege("k", { art: "kasten", x, y, b: 54, h: 32, titel: `Feld ${i + 1}` });
    lege("f", { art: "formel", x: x + 3, y: y + 6, formel: FORMELN[i % FORMELN.length] });
    if (i % 4 === 0) lege("e", { art: "text", x: x + 3, y: y + 20, b: 48, text: `Zelle ${i + 1}: kurzer Text mit $x_${i % 10}$ darin.` });
    if (i % 4 === 1) lege("e", { art: "zeile", x: x + 3, y: y + 22, rechnung: `r${i}`, formel: "$\\htmlClass{t-a}{a} = b + c$", warum: "Def." });
    if (i % 4 === 2) lege("e", { art: "pfad", x: x + 20, y: y + 18, b: 12, h: 10, d: "M 0 100 C 30 0, 70 0, 100 100" });
    if (i % 4 === 3) lege("e", { art: "pfeil", von: [x + 8, y + 26], nach: [x + 46, y + 26], text: "weiter" });
    if (i % 5 === 0 && i > 0) verbindungen.push({ id: `v${i}`, von: `f${i}`, nach: `f${i - 1}`, wer: "tutor" });
  }
  const schritte = [...new Set(elemente.map((e) => e.schritt!))].map((nr) => ({ nr }));
  return { id: `gross-${zellen}`, titel: `${elemente.length} Elemente`, elemente, fremde: [], verbindungen, schritte, gemeldet: [] };
}

/** The stages of the series of the board probe (TE4): how many elements the board has. */
export const PROBE_STUFEN = [50, 200, 500] as const;

/** A probe board of about `n` elements: `grossesBrett` makes three of them per cell. */
export function brettMit(n: number): BrettStand {
  return grossesBrett(Math.ceil(n / 3));
}
