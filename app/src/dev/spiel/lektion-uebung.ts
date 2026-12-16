import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { neueId, tauriBrettApi } from "../../brett/api";
import { ablauf, type Schritt } from "./ablauf";
import { A4, type Kachel, leeresBrett, legeRaster, legeRechnung, PAKET, VAULT } from "./kachel-arten";
import { vollkugel } from "./KachelStandard";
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
const NEBEN = { formel: "$Q_{ein} = Q\\,\\dfrac{r^3}{R^3}$", zeilen: vollkugel };

export async function legeLektionBrett() {
  const { id } = await leeresBrett("Lektion Gauß (Dev)");
  let y = 2;
  const raster = async (name: string, farbe: "blau" | "gelb" | "gruen" | "lila" | "orange", kacheln: Kachel[], spalten = 3, wer: "tutor" | "ich" = "tutor", x = 2) => {
    const unten = await legeRaster(id, x, y, { name, farbe, wer, spalten, kacheln });
    if (x === 2) y = unten;
  };
  let abschnitt1 = 0;
  const lektion: Schritt[] = [
    { name: "Kurz-Check Vorwissen", lege: async () => (y = 2, raster("1 · Was weißt du schon?", "gelb", [abfrage("luecke"), abfrage("zuordnen"), std("mc", 40)])) },
    {
      name: "Tutor sagt, Kacheln kommen",
      lege: async (zuletzt) => {
        await raster("2 · Tutor", "blau", [info("Tutor", "sagt", "Heute: warum der Fluss nur von der Ladung **innen** abhängt. Erst die Tafel, dann probierst du es selbst aus.", 18)], 1);
        if (zuletzt) await raster("3 · Abschnitt 1: Fluss und Gauß", "blau", [std("laedt"), std("laedt"), std("laedt")]);
      },
    },
    {
      name: "Abschnitt 1: Tafel, Vorhersage, Simulation",
      lege: async () => {
        abschnitt1 = y;
        await raster("3 · Abschnitt 1: Fluss und Gauß", "blau", [
          { el: { ...o, art: "tafel", ziel: VAULT.tafel } as BrettLiegend, b: B, h: 46 },
          abfrage("vorhersage", 46),
          { el: { ...o, art: "applet", ziel: VAULT.applet } as BrettLiegend, b: B, h: 66 },
        ]);
      },
    },
    {
      name: "Rechnung (Engine) und Formel",
      lege: async () => {
        y = await legeRechnung(id, 2, y, "Vollkugel innen", NEBEN);
        await raster("4 · Formel fürs Merkblatt", "blau", [std("formel", 30)], 1);
      },
    },
    {
      name: "Deine Zwischenfrage 2a",
      lege: async () => {
        const merk = y;
        y = abschnitt1;
        await raster("2a · deine Frage", "lila", [info("Frage", "du", "Warum hängt der Fluss nicht vom Radius der Gaußfläche ab?", 18), info("Tutor", "Antwort", "Die Fläche wächst mit $r^2$, das Feld fällt mit $1/r^2$: das Produkt bleibt gleich.", 22)], 1, "ich", 2 + 3 * (B + 4) + 16);
        y = merk;
      },
    },
    {
      name: "Abschnitt 2",
      lege: async () =>
        raster("6 · Abschnitt 2: Kugelschale", "blau", [
          info("Tafel", "Schale", "Sitzt die Ladung nur auf der Schale, ist innen **keine** Ladung eingeschlossen: $E = 0$ für $r < R$.", 30),
          { el: { ...o, art: "ausschnitt", quelle: `${PAKET}/skript.pdf`, seite: 1, bereich: { x: 0.12, y: 0.53, b: 0.76, h: 0.19 }, text: "Skriptum, Seite 1" } as BrettLiegend, b: B, h: 30 },
        ], 2),
    },
    { name: "Feynman", lege: async () => raster("7 · In eigenen Worten", "gelb", [abfrage("feynman", 40)], 1) },
    { name: "Kurz-Check", lege: async () => raster("8 · Kurz-Check", "gelb", [abfrage("kurzcheck")], 1) },
    {
      name: "Abschluss",
      lege: async () =>
        raster("9 · Abschluss", "gruen", [
          info("Abschluss", "Zusammenfassung", "Der Fluss durch eine geschlossene Fläche ist $Q_{ein}/\\varepsilon_0$. Innen in der Vollkugel wächst $E$ mit $r$, in der Schale ist es null.", 30),
          info("Merkblatt", "neu drauf", "$\\oint \\vec E\\cdot\\mathrm d\\vec A = Q_{ein}/\\varepsilon_0$\n\n$E_{innen} = \\dfrac{Q r}{4\\pi\\varepsilon_0 R^3}$", 30),
          info("Cortex", "gelernt", "**sitzt:** Gaußfläche wählen\n\n**hakt:** $\\varepsilon_0$ vergessen (Feynman)", 30),
        ]),
    },
  ];
    await ablauf.starte(id, "Lektion", lektion);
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
    { name: "Schritt zeigen", lege: async () => void (randY = await legeRechnung(id, randX, randY, "Aufgabe 1a", NEBEN)) },
    { name: "Teilaufgabe fertig: a ✓ im Blatt-Stand", lege: async () => undefined },
    {
      name: "Abschluss",
      lege: async () =>
        rand("Abschluss", "gruen", [info("Abschluss", "Blatt 1", "**Aufgabe 1a: 3 / 4 Punkte.**\n\nHakte: eingeschlossene Ladung innen. Kommt morgen als Lücke wieder.", 26, "Weiter mit 1b")]),
    },
  ];
  await ablauf.starte(id, "Übung", uebung);
}
