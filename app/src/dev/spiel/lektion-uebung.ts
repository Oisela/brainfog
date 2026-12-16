import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { neueId, tauriBrettApi } from "../../brett/api";
import { ablauf, type Schritt } from "./ablauf";
import { A4, type Kachel, leeresBrett, legeRaster, legeRechnung, PAKET, VAULT } from "./kachel-arten";
import { VOLLKUGEL } from "./KachelStandard";
import type { AbfrageArt, StandardArt } from "./KachelStandard";

// DEV: a lesson and an exercise on Gauß's law (test package Elektrostatik) as real whiteboards, laid
// step by step as they would grow with the tutor; "◀ n/m ▶" in the dev strip walks through them.
// All tiles follow the tile standard: one frame, the tile fills its place, the same buttons.

const o = { id: "", wer: "tutor" as const, x: 0, y: 0, b: 0, h: 0 };
const B = 52;
const abfrage = (was: AbfrageArt, h = 36): Kachel => ({ spiel: { art: "abfrage", was }, b: B, h });
const std = (was: StandardArt, h = 36): Kachel => ({ spiel: { art: "standard", was }, b: B, h });
const info = (kind: string, titel: string, text: string, h = 24, knopf?: string): Kachel => ({ spiel: { art: "info", kind, titel, text, knopf }, b: B, h });

// The side formula the calculation takes the enclosed charge from (the pointer carries it over).

/**
 * Which way the dev lesson goes (Alessio 16. 12.): every typical course can be played, start, middle
 * and end freely combined. Each step brings one new thing.
 */
export const LEKTION_WAHL = {
  anfang: ["Kurz-Check Vorwissen", "Vorhersage zuerst", "Tafel mit Alltagsbeispiel"],
  mitte: ["Simulation, dann Rechnung", "Rechnung, dann Simulation", "Deine Zwischenfrage (2a)", "Falsch beantwortet: Frage statt Lösung"],
  ende: ["Feynman", "Kurz-Check sitzt", "Kurz-Check sitzt nicht", "Gehirn-Abschluss"],
} as const;
export type LektionWahl = { anfang: number; mitte: number; ende: number };
export const lektionWahl: LektionWahl = { anfang: 0, mitte: 0, ende: 0 };

export async function legeLektionBrett(wahl: LektionWahl = lektionWahl) {
  Object.assign(lektionWahl, wahl);
  const { id } = await leeresBrett("Lektion Gauß (Dev)");
  let y = 2;
  let nr = 0;
  // Every raster of the lesson uncovers: letters A, B, C, and what is not on yet waits blurred.
  const raster = async (name: string, farbe: "blau" | "gelb" | "gruen" | "lila" | "orange" | "rot", kacheln: Kachel[], spalten = 1, wer: "tutor" | "ich" = "tutor", x = 2) => {
    const unten = await legeRaster(id, x, y, { name: `${++nr} · ${name}`, farbe, wer, spalten, kacheln, aufdecken: true });
    if (x === 2) y = unten;
  };
  const tafel = { el: { ...o, art: "tafel", ziel: VAULT.tafel } as BrettLiegend, b: B, h: 46 };
  const simulation = { el: { ...o, art: "applet", ziel: VAULT.applet } as BrettLiegend, b: B, h: 66 };
  let nebenY = 0;
  const rechnung: Schritt = {
    name: "Rechnung (Engine)",
    lege: async (zuletzt) => {
      nebenY = y;
      ++nr;
      y = await legeRechnung(id, 2, y, VOLLKUGEL, zuletzt);
    },
  };
  const sim: Schritt = { name: "Simulation", lege: () => raster("Simulation: Feld der Vollkugel", "blau", [simulation]) };

  const anfang: Schritt[][] = [
    [{ name: "Kurz-Check Vorwissen", lege: () => raster("Was weißt du schon?", "gelb", [abfrage("kurzcheck", 48)]) }],
    [{ name: "Vorhersage zuerst", lege: () => raster("Was glaubst du?", "gelb", [abfrage("vorhersage", 46)]) }],
    [
      {
        name: "Tafel mit Alltagsbeispiel",
        lege: () =>
          raster("Aus dem Alltag", "blau", [
            info("Tafel", "Luftballon", "Ein geriebener Ballon zieht Haare an, egal wie du ihn drehst. Das Feld hängt nur davon ab, **wie viel Ladung** drin ist. Genau das sagt Gauß.", 26),
          ]),
      },
    ],
  ];
  const tutor: Schritt = {
    name: "Tutor sagt, worum es geht",
    lege: () => raster("Tutor", "blau", [info("Tutor", "sagt", "Heute: warum der Fluss nur von der Ladung **innen** abhängt. Erst die Tafel, dann probierst du es selbst aus.", 18)]),
  };
  const tafelSchritt: Schritt = { name: "Tafel", lege: () => raster("Tafel: Fluss und Gauß", "blau", [tafel]) };
  const frage2a: Schritt = {
    name: "Deine Zwischenfrage 2a",
    lege: async () => {
      const merk = y;
      y = nebenY;
      await raster("2a · deine Frage", "lila", [info("Frage", "du", "Warum hängt der Fluss nicht vom Radius der Gaußfläche ab?", 18), info("Tutor", "Antwort", "Die Fläche wächst mit $r^2$, das Feld fällt mit $1/r^2$: das Produkt bleibt gleich.", 22)], 1, "ich", 2 + 60);
      y = merk;
    },
  };
  const mitte: Schritt[][] = [
    [tafelSchritt, sim, rechnung],
    [tafelSchritt, rechnung, { ...sim, name: "Simulation zum Nachprüfen" }],
    [tafelSchritt, sim, rechnung, frage2a],
    [
      tafelSchritt,
      sim,
      rechnung,
      { name: "Frage dazu", lege: () => raster("Kannst du es?", "gelb", [abfrage("vorhersage", 46)]) },
      {
        name: "Falsch: Frage statt Lösung",
        lege: () =>
          raster("Noch nicht", "rot", [info("Korrektur", "Frage zurück", "Du hast $1/r^2$ gewählt. Welche Ladung liegt **innerhalb** von $r$, wenn $r < R$? Schau in Zeile 4 der Rechnung.", 22, "Nochmal versuchen")]),
      },
    ],
  ];
  const abschluss: Schritt = {
    name: "Abschluss",
    lege: () =>
      raster("Abschluss", "gruen", [info("Abschluss", "Zusammenfassung", "Der Fluss durch eine geschlossene Fläche ist $Q_{ein}/\\varepsilon_0$. Innen in der Vollkugel wächst $E$ linear mit $r$.", 24)]),
  };
  // What goes into memory (Alessio 16. 12.): by heart onto the sheet, only understood, newly linked, when again.
  const gehirn: Schritt = {
    name: "Gehirn-Abschluss",
    lege: () =>
      raster(
        "Was bleibt im Gehirn",
        "gruen",
        [
          info("Auswendig", "aufs Merkblatt", "$\\oint \\vec E\\cdot\\mathrm d\\vec A = Q_{ein}/\\varepsilon_0$", 22, "Aufs Merkblatt"),
          info("Verstehen", "nicht auswendig", "Warum $E$ innen linear wächst: Ladung $\\propto r^3$, Fläche $\\propto r^2$. Herleiten können reicht.", 22),
          info("Neu verknüpft", "im Gehirn", "Gauß → Feld der Vollkugel\n\nKugelfläche → Gaußfläche", 22),
          info("Wiederholung", "geplant", "Morgen: 1 Karte (Gauß).\n\nIn 3 Tagen: Vollkugel nachrechnen.", 22),
        ],
        2,
      ),
  };
  const ende: Schritt[][] = [
    [{ name: "Feynman", lege: () => raster("In eigenen Worten", "gelb", [abfrage("feynman", 40)]) }, abschluss, gehirn],
    [{ name: "Kurz-Check: sitzt", lege: () => raster("Kurz-Check", "gelb", [abfrage("kurzcheck", 48)]) }, abschluss, gehirn],
    [
      { name: "Kurz-Check: sitzt nicht", lege: () => raster("Kurz-Check", "gelb", [abfrage("kurzcheck", 48)]) },
      {
        name: "Kleinere Schritte",
        lege: () => raster("Kleiner", "orange", [info("Tutor", "kleinere Schritte", "Das sitzt noch nicht. Wir gehen die Rechnung in kleinen Schritten durch: erst nur die Gaußfläche.", 18), abfrage("reihenfolge", 40)]),
      },
      gehirn,
    ],
    [gehirn],
  ];
  const w = lektionWahl;
  const schritte = [...anfang[w.anfang], tutor, ...mitte[w.mitte], ...ende[w.ende]];
  // Going to a step lays steps 1..n anew: numbering and place start over with the first.
  const erster = schritte[0];
  schritte[0] = { ...erster, lege: (z, ziel) => ((y = 2), (nr = 0), erster.lege(z, ziel)) };
  await ablauf.starte(id, "Lektion", schritte);
}

export async function legeUebungBrett() {
  const { id } = await leeresBrett("Übung Blatt 1 (Dev)");
  // The same layout as the exam: sheet pages · answer sheet · tutor's margin; the lesson's theory to
  // the left of them, since the whiteboard has room in every direction.
  const spalte = A4.b + 12;
  const randX = 2 + 2 * spalte;
  let randY = 24;
  const theorieB = 2 * B + 4;
  const rand = async (name: string, farbe: "blau" | "gelb" | "gruen" | "rot", kacheln: Kachel[]) => {
    randY = await legeRaster(id, randX, randY, { name, farbe, wer: "tutor", spalten: 1, kacheln });
  };
  const stand = (text: string) => legeRaster(id, 2, 2, { name: "Blatt-Stand", farbe: "gruen", wer: "tutor", spalten: 1, kacheln: [{ spiel: { art: "info", kind: "Blatt 1", titel: "Stand", text }, b: 2 * spalte - 12, h: 14 }] });
  const uebung: Schritt[] = [
    {
      name: "Aufgabe, Lösungsblatt, Rand",
      lege: async (_z, ziel) => {
        randY = 24;
        // The progress line changes at step 5; drawn once, so it never lies twice on the board.
        await stand(ziel >= 5 ? "Aufgabe 1: **a ✓** · b … · c …" : "Aufgabe 1: a … · b … · c …");
        await legeRaster(id, -(theorieB + 16), 24, {
          name: "Lektion · Theorie zum Blatt", farbe: "lila", wer: "tutor", spalten: 2,
          kacheln: [
            { el: { ...o, art: "tafel", ziel: VAULT.tafel } as BrettLiegend, b: B, h: 46 },
            { el: { ...o, art: "applet", ziel: VAULT.applet } as BrettLiegend, b: B, h: 66 },
            std("formel", 30),
            info("Merkblatt", "Gauß", "$\\oint \\vec E\\cdot\\mathrm d\\vec A = Q_{ein}/\\varepsilon_0$", 30),
          ],
        });
        await legeRaster(id, 2, 24, { name: "Blatt 1 · Seiten", farbe: "orange", wer: "tutor", spalten: 1, kacheln: [{ el: { ...o, art: "ausschnitt", quelle: `${PAKET}/blatt-1.pdf`, seite: 1, bereich: { x: 0, y: 0, b: 1, h: 1 }, text: "Blatt 1, Seite 1" } as BrettLiegend, ...A4 }] });
        // The running task framed on its page, as in the exam (position from the PDF's own text).
        await tauriBrettApi.anhaengen(id, { art: "brett_lege", wer: "tutor", element: { art: "kasten", id: neueId(), farbe: "rot", titel: "Aufgabe 1 · jetzt", x: 2 + 4 + Math.round(0.1 * A4.b), y: 24 + 8 + Math.round(0.14 * A4.h), b: Math.round(0.8 * A4.b), h: Math.round(0.16 * A4.h) } as BrettLiegend });
        await legeRaster(id, 2 + spalte, 24, {
          name: "Lösungsblatt", farbe: "blau", wer: "ich", spalten: 1,
          kacheln: [{ el: { ...o, art: "loesungsblatt", ziel: VAULT.loesungsblatt, aufgabe: "1" } as BrettLiegend, b: A4.b, h: 2 * A4.h }],
        });
        await rand("Rand · Tutor", "blau", [info("Tutor", "Hilfe an", "Schreib links. Hilfe gibt es an der Aufgabe, Stufe für Stufe.", 16)]);
      },
    },
    {
      name: "Hilfestufen",
      lege: async () =>
        rand("Hilfe zu Aufgabe 1a", "gelb", [
          { el: { ...o, art: "ausschnitt", quelle: `${PAKET}/skript.pdf`, seite: 1, bereich: { x: 0.12, y: 0.53, b: 0.76, h: 0.19 }, text: "1 · Skriptum-Stelle" } as BrettLiegend, b: B, h: 28 },
          { el: { ...o, art: "tafel", ziel: VAULT.tafel } as BrettLiegend, b: B, h: 46 },
          info("Leitfrage", "2 · Hilfe", "Welche Fläche hat überall denselben Abstand zur Mitte?", 18, "Noch ein Hinweis"),
          info("Erster Schritt", "3 · Hilfe", "Nimm eine Kugel vom Radius $r$ als Gaußfläche.", 18),
        ]),
    },
    {
      name: "Korrigieren lassen",
      lege: async () =>
        rand("Korrektur", "rot", [
          info("Korrektur", "Zeile 2", "✗ Welche Ladung liegt **innerhalb** deiner Fläche, wenn $r < R$? Nicht die ganze $Q$.", 22, "Schritt zeigen"),
          info("Korrektur", "Zeilen 1, 3", "✓ Gaußfläche und Symmetrie stimmen.", 14),
        ]),
    },
    { name: "Schritt zeigen", lege: async (zuletzt) => void (randY = await legeRechnung(id, randX, randY, { ...VOLLKUGEL, titel: "Aufgabe 1a" }, zuletzt)) },
    { name: "Teilaufgabe fertig: a ✓ im Blatt-Stand", lege: async () => undefined },
    {
      name: "Abschluss",
      lege: async () =>
        rand("Abschluss", "gruen", [info("Abschluss", "Blatt 1", "**Aufgabe 1a: 3 / 4 Punkte.**\n\nHakte: eingeschlossene Ladung innen. Kommt morgen als Lücke wieder.", 26, "Weiter mit 1b")]),
    },
  ];
  await ablauf.starte(id, "Übung", uebung);
}
