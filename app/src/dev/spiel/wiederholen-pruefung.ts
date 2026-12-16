import type { BrettLiegend } from "../../../../typen/BrettLiegend";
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

export async function legePruefungBrett(): Promise<string> {
  const { id } = await leeresBrett("Probeprüfung (Dev)");
  const datei = await paketDateien();
  let y = await legeRaster(id, 2, 2, {
    name: "Probeklausur Elektrostatik · 90 min",
    farbe: "rot",
    wer: "tutor",
    spalten: 1,
    kacheln: [{ spiel: { art: "uhr", minuten: 90, brett: id }, b: 2 * A4.b + 4, h: 18, titel: "Uhr · Tutor" }],
  });
  const pdf = datei("probeklausur.pdf");
  y = await legeRaster(id, 2, y, {
    name: "Angabe und Lösung",
    farbe: "orange",
    wer: "tutor",
    spalten: 2,
    kacheln: [
      ...(pdf ? [{ el: { ...o, art: "pdf", ziel: pdf, seite: 1 } as BrettLiegend, ...A4, titel: "PDF · Tutor" }] : []),
      {
        el: {
          ...o,
          art: "loesungsblatt",
          ziel: BLATT,
          aufgabe: "1",
          ausschnitte: [{ quelle: `${PAKET}/probeklausur.pdf`, seite: 1, bereich: { x: 0.12, y: 0.13, b: 0.78, h: 0.08 } }],
        } as BrettLiegend,
        b: A4.b,
        h: 2 * A4.h,
        titel: "Lösungsblatt · du",
      },
    ],
  });
  // After hand-in: one evaluation tile per task, each opens its task as an exercise.
  spielKacheln.abgabe = (brett) => {
    if (brett !== id) return;
    const a = (aufgabe: string, punkte: string, fehlte: string): Kachel => ({ spiel: { art: "auswertung", aufgabe, punkte, fehlte, uebung: id }, ...PLATZ, titel: "Auswertung · Tutor" });
    void legeRaster(id, 2, y, {
      name: "Auswertung",
      farbe: "gruen",
      wer: "tutor",
      spalten: 3,
      kacheln: [
        a("Aufgabe 1", "8 / 10", "Potential innen fehlt: $\\varphi$ ist dort konstant, nicht 0."),
        a("Aufgabe 2", "4 / 8", "Zwei Kondensatoren in Reihe übersehen."),
        a("Aufgabe 3", "7 / 7", "Alles da."),
      ],
    });
  };
  return id;
}

/** Sheet of the exam's Aufgabe 1 in the test vault. */
const BLATT = "01M9YX5G0192429663YPFMXAE7";
