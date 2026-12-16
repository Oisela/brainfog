import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { neueId } from "../../brett/api";
import { A4, type Kachel, leeresBrett, legeRaster, PAKET, paketDateien } from "./kachel-arten";
import { spielKacheln } from "./SpielKacheln";

// DEV: repeating and an exam run as real whiteboards in the test vault, with the test packages.
// Flash card, clock and evaluation have no tile kind yet: they play in empty places (SpielKacheln).

const o = { id: "", wer: "tutor" as const, x: 0, y: 0, b: 0, h: 0 };
const PLATZ = { b: 52, h: 36 };

const karte = (vorne: string, hinten: string): Kachel => ({ spiel: { art: "karte", vorne, hinten }, ...PLATZ, titel: "Karte · Tutor · fällig" });
const mc = (text: string, optionen: [string, string][], titel: string): Kachel => ({
  el: { ...o, art: "frage", text, optionen: optionen.map(([t, e]) => ({ text: t, erklaerung: e })), richtig: [0] } as BrettLiegend,
  ...PLATZ,
  titel,
});

export async function legeWiederholenBrett(): Promise<string> {
  const { id } = await leeresBrett("Wiederholen (Dev)");
  const y = await legeRaster(id, 2, 2, {
    name: "Heute fällig · noch 12 heute",
    farbe: "gelb",
    wer: "tutor",
    spalten: 3,
    kacheln: [
      karte("Wie lautet das Gaußsche Gesetz in Integralform?", "$\\oint_{\\partial V}\\vec E\\cdot d\\vec A = Q_{ein}/\\varepsilon_0$"),
      karte("Wie hängt $E$ in einer homogen geladenen Kugel von $r$ ab?", "innen $E\\propto r$, außen $E\\propto 1/r^2$"),
      karte("Wirkungsgrad des Carnot-Zyklus?", "$\\eta = 1 - T_k/T_w$, nur die Temperaturen der Bäder zählen"),
    ],
  });
  // Mixed on purpose, with look-alikes (coefficient vs. Parseval), the answer only after one's own try.
  const y2 = await legeRaster(id, 2, y, {
    name: "Gemischt aus dem Gedächtnis",
    farbe: "blau",
    wer: "tutor",
    spalten: 2,
    kacheln: [
      mc(
        "Welche Formel gibt den Fourier-Koeffizienten $b_n$?",
        [
          ["$\\frac1\\pi\\int_{-\\pi}^{\\pi} f(t)\\sin nt\\,dt$", "Richtig: Projektion auf $\\sin nt$."],
          ["$\\frac1\\pi\\int_{-\\pi}^{\\pi} |f(t)|^2 dt$", "Das ist die linke Seite von Parseval, kein Koeffizient."],
          ["$\\frac1\\pi\\int_{-\\pi}^{\\pi} f(t)\\cos nt\\,dt$", "Das ist $a_n$."],
        ],
        "Multiple Choice · Fourier",
      ),
      mc(
        "Wo ist das Feld einer homogen geladenen Kugel am größten?",
        [
          ["an der Oberfläche $r=R$", "Richtig: innen steigt es, außen fällt es."],
          ["im Mittelpunkt", "Dort ist $E=0$."],
          ["weit weg", "Dort fällt es wie $1/r^2$."],
        ],
        "Multiple Choice · Elektrostatik",
      ),
    ],
  });
  // A calculation sets its own height: its own raster, so no row stretches it.
  await legeRaster(id, 2, y2, { name: "Selbst rechnen", farbe: "blau", wer: "tutor", spalten: 1, kacheln: [
      {
        el: {
          ...o,
          art: "rechnung",
          titel: "Selbst rechnen: Carnot",
          zeilen: [
            { links: "$\\eta$", zeichen: "=", rechts: "$1-\\dfrac{300\\,\\mathrm K}{600\\,\\mathrm K}$", warum: "erst selbst, dann aufdecken" },
            { links: "$\\eta$", zeichen: "=", rechts: "$0{,}5$" },
          ],
        } as BrettLiegend,
        b: PLATZ.b, h: 22,
        titel: "Rechnung · Carnot",
      },
  ] });
  return id;
}

/** Sheet of the exam's Aufgabe 1 in the test vault. */
const BLATT = "01M9YX5G0192429663YPFMXAE7";

/** The exam's tasks: where each stands on the sheet, its points, what the evaluation says, its solution. */
const AUFGABEN = [
  {
    nr: "1", punkte: "10", bereich: { x: 0.12, y: 0.145, b: 0.78, h: 0.06 },
    ergebnis: "8 / 10", fehlte: "Potential innen fehlt: $\\varphi$ ist dort konstant, nicht 0.",
    loesung: { ...o, art: "loesungsblatt", ziel: BLATT, aufgabe: "1" } as BrettLiegend, hoch: true,
    markierung: "Hier fehlt $1/\\varepsilon_0$: der Fluss ist $Q/\\varepsilon_0$, nicht $Q$.",
  },
  {
    nr: "2", punkte: "8", bereich: { x: 0.12, y: 0.215, b: 0.78, h: 0.075 },
    ergebnis: "4 / 8", fehlte: "Zwei Kondensatoren in Reihe übersehen.",
    loesung: {
      ...o, art: "rechnung", titel: "Lösung Aufgabe 2",
      zeilen: [
        { links: "$C_1$", zeichen: "=", rechts: "$\\dfrac{\\varepsilon_0\\varepsilon_r A}{d/2}$", warum: "Hälfte mit Dielektrikum" },
        { links: "$C_2$", zeichen: "=", rechts: "$\\dfrac{\\varepsilon_0 A}{d/2}$", warum: "Hälfte Luft" },
        { links: "$C$", zeichen: "=", rechts: "$\\dfrac{2\\varepsilon_0 A}{d}\\,\\dfrac{\\varepsilon_r}{1+\\varepsilon_r}$", warum: "in Reihe" },
      ],
    } as BrettLiegend, hoch: false,
    markierung: "Hier sind die zwei Hälften parallel gerechnet: sie liegen in Reihe.",
  },
  {
    nr: "3", punkte: "7", bereich: { x: 0.12, y: 0.3, b: 0.78, h: 0.06 },
    ergebnis: "7 / 7", fehlte: "Alles da.",
    loesung: {
      ...o, art: "rechnung", titel: "Lösung Aufgabe 3",
      zeilen: [
        { links: "$\\varphi$", zeichen: "=", rechts: "$\\dfrac{q}{4\\pi\\varepsilon_0}\\Big(\\dfrac{1}{r_+}-\\dfrac{1}{r_-}\\Big)$", warum: "zwei Punktladungen" },
        { links: "$\\varphi$", zeichen: "\\approx", rechts: "$\\dfrac{p\\cos\\theta}{4\\pi\\varepsilon_0 r^2}$", warum: "$r\\gg a$" },
      ],
    } as BrettLiegend, hoch: false,
    markierung: "Gut: die Näherung $r_\\pm \\approx r \\mp \\tfrac a2\\cos\\theta$ stimmt.",
  },
];

/**
 * The exam as one block per task, one under the other: the task cut from the sheet, a free place
 * for the pen below it, and the task's own buttons (solution after a try, correction). Clock, whole
 * sheet and hand-in sit in the board's head; after hand-in each bar shows its evaluation.
 */
export async function legePruefungBrett(): Promise<string> {
  const { id } = await leeresBrett("Probeprüfung (Dev)");
  const datei = await paketDateien();
  const quelle = `${PAKET}/probeklausur.pdf`;
  const rechts = 2 + A4.b + 8;
  let y = 2;
  for (const a of AUFGABEN) {
    const schreibplatz = neueId();
    const oben = y;
    y = await legeRaster(id, 2, y, {
      name: `Aufgabe ${a.nr} · ${a.punkte} Punkte`,
      farbe: "rot",
      wer: "tutor",
      spalten: 1,
      kacheln: [
        { el: { ...o, art: "ausschnitt", quelle, seite: 1, bereich: a.bereich, text: `Aufgabe ${a.nr}` } as BrettLiegend, b: A4.b, h: 18 },
        { el: { ...o, id: schreibplatz, wer: "ich", art: "kasten", titel: "Dein Platz · schreib mit dem Stift" } as BrettLiegend, b: A4.b, h: 60 },
        { spiel: { art: "pruefaufgabe", brett: id, schreibplatz, punkte: a.ergebnis, fehlte: a.fehlte,
          loesung: { ...a.loesung, x: rechts, y: oben + 8, b: A4.b, ...(a.hoch ? { h: 2 * A4.h } : {}) } as BrettLiegend,
          markierung: { ...o, art: "text", text: a.markierung, x: rechts, y: oben + 36, b: A4.b } as BrettLiegend }, b: A4.b, h: 10 },
      ],
    });
  }
  const pdf = datei("probeklausur.pdf");
  if (pdf) spielKacheln.pruefung({ brett: id, minuten: 90, blatt: { ...o, art: "pdf", ziel: pdf, seite: 1, x: rechts + A4.b + 8, y: 2, ...A4 } as BrettLiegend });
  return id;
}

