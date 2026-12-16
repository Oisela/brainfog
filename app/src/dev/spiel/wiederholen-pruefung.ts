import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { neueId, tauriBrettApi } from "../../brett/api";
import { pruefung } from "./Pruefung";
import { A4, type Kachel, leeresBrett, legeRaster, PAKET, paketDateien } from "./kachel-arten";

const api = tauriBrettApi;

// DEV: repeating and an exam run as real whiteboards in the test vault, with the test packages.
// Flash card, clock and evaluation have no tile kind yet: they play in empty places (SpielKacheln).

const o = { id: "", wer: "tutor" as const, x: 0, y: 0, b: 0, h: 0 };
const PLATZ = { b: 52, h: 36 };

const karte = (vorne: string, hinten: string): Kachel => ({ spiel: { art: "karte", vorne, hinten }, ...PLATZ, titel: "Karte · Tutor · fällig" });
// The same multiple choice tile everywhere: the tutor's data, the app's fixed parts.
const mc = (frage: string, optionen: [string, string][], titel: string): Kachel => ({
  spiel: { art: "mc", titel, d: { frage, antworten: optionen.map(([text, warum]) => ({ text, warum })), richtig: 0 } },
  b: PLATZ.b,
  h: 44,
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
          ["$\\frac1\\pi\\int_{-\\pi}^{\\pi} f(t)\\sin nt\\,dt$", "Projektion von $f$ auf $\\sin nt$, normiert mit $1/\\pi$."],
          ["$\\frac1\\pi\\int_{-\\pi}^{\\pi} |f(t)|^2 dt$", "Das ist die linke Seite von Parseval, kein Koeffizient."],
          ["$\\frac1\\pi\\int_{-\\pi}^{\\pi} f(t)\\cos nt\\,dt$", "Das ist $a_n$."],
        ],
        "Multiple Choice · Fourier",
      ),
      mc(
        "Wo ist das Feld einer homogen geladenen Kugel am größten?",
        [
          ["an der Oberfläche $r=R$", "Innen steigt $E$ mit $r$, außen fällt es mit $1/r^2$: der Gipfel liegt bei $r=R$."],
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

/** His one-page cheat sheet for the subject: a board of its own, an A4 frame with his formulas. */
async function legeMerkblatt(): Promise<string> {
  const api = tauriBrettApi;
  const titel = "Merkblatt Elektrostatik (Dev)";
  const id = (await api.liste()).find((k) => k.titel === titel)?.id ?? (await api.anlegen(titel)).id;
  for (const e of (await api.lesen(id)).elemente) await api.anhaengen(id, { art: "brett_weg", wer: "ich", id: e.id });
  await api.anhaengen(id, { art: "brett_lege", wer: "ich", element: { art: "gruppe", id: neueId(), farbe: "gruen", titel: "Merkblatt · eine A4-Seite", x: 0, y: 0, ...A4 } });
  const formeln = ["$\\oint \\vec E\\cdot \\mathrm d\\vec A = Q_{ein}/\\varepsilon_0$", "$E_{\\text{Kugel außen}} = \\dfrac{Q}{4\\pi\\varepsilon_0 r^2}$", "$C = \\varepsilon_0 A/d,\\; W = \\tfrac12 CU^2$"];
  for (const [i, text] of formeln.entries())
    await api.anhaengen(id, { art: "brett_lege", wer: "ich", element: { art: "formel", id: neueId(), formel: text, x: 6, y: 10 + i * 16 } as unknown as BrettLiegend });
  return id;
}

/**
 * The exam as in the sketch Alessio said yes to (16. 12.): the whole exam sheet left as a real PDF
 * tile with the current task framed, the A4 answer sheet in the middle (two pages: room to write),
 * the tutor's margin right. Aids (formula sheet, his cheat sheet) come on the left from the head.
 */
export async function legePruefungBrett(): Promise<string> {
  const merkblatt = await legeMerkblatt();
  const { id } = await leeresBrett("Probeprüfung (Dev)");
  const datei = await paketDateien();
  const seitenZahl = 2;
  // The exam sheet as single A4 pages in a row, at the scale of the answer sheet beside it.
  const seite = A4.b + 4;
  const blattB = seitenZahl * seite - 4;
  const spalte = 12;
  await api.anhaengen(id, { art: "brett_lege", wer: "tutor", element: { art: "gruppe", id: neueId(), farbe: "rot", titel: "Prüfungsblatt · Tutor", x: 0, y: 0, b: blattB + 4, h: A4.h + 12 } });
  const xBlatt = 2 + blattB + spalte;
  await legeRaster(id, xBlatt, 2, { name: "Lösungsblatt · A4, wächst um Seiten", farbe: "blau", wer: "ich", spalten: 1, kacheln: [{ spiel: { art: "pruefblatt" }, b: A4.b, h: 2 * A4.h }] });
  await legeRaster(id, xBlatt + A4.b + spalte, 2, { name: "Rand", farbe: "gelb", wer: "tutor", spalten: 1, kacheln: [{ spiel: { art: "pruefrand" }, b: 80, h: A4.h }] });
  const links = -(A4.b + 12);
  const y = 10;
  // Where task 1 stands on page 1 (from the PDF's own text positions), framed while it runs.
  const aufgabe1 = { x: 0.1, y: 0.15, b: 0.8, h: 0.23 };
  await pruefung.setze({
    brett: id,
    minuten: 90,
    blatt: id,
    // Right of the tutor's margin (80 wide), where the solution is played when he asks for it.
    loesung: { x: xBlatt + A4.b + spalte + 80 + 16, y: 12 },
    hilfsmittel: [
      { ...o, art: "pdf", ziel: datei("formelsammlung.pdf"), seite: 1, x: links, y, ...A4 } as BrettLiegend,
      { ...o, wer: "ich", art: "brett", ziel: merkblatt, x: links, y: y + A4.h + 8, ...A4 } as BrettLiegend,
    ],
    ansicht: {
      seiten: [
        ...Array.from({ length: seitenZahl }, (_, i) => ({ ...o, art: "ausschnitt", quelle: `${PAKET}/probeklausur.pdf`, seite: i + 1, bereich: { x: 0, y: 0, b: 1, h: 1 }, text: `Probeklausur, Seite ${i + 1}`, x: 2 + i * seite, y, ...A4 }) as BrettLiegend),
        { ...o, art: "kasten", farbe: "rot", titel: "Aufgabe 1 · jetzt", x: 2 + Math.round(aufgabe1.x * A4.b), y: y + Math.round(aufgabe1.y * A4.h), b: Math.round(aufgabe1.b * A4.b), h: Math.round(aufgabe1.h * A4.h) } as BrettLiegend,
      ],
      scrollen: [{ ...o, art: "pdf", ziel: datei("probeklausur.pdf"), seite: 1, markiere: "Aufgabe 1 (10 Punkte): Kugelschale", x: 2, y, ...A4 } as BrettLiegend],
    },
  });
  return id;
}
