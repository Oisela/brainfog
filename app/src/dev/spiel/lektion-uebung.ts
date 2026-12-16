import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { ablauf, type Schritt } from "./ablauf";
import { A4, type Kachel, leeresBrett, legeRaster, legeRechnung, letzteRasterIds, PAKET, VAULT } from "./kachel-arten";
import { VOLLKUGEL } from "./KachelStandard";
import type { AbfrageArt, StandardArt } from "./KachelStandard";

// DEV: a lesson and an exercise on Gauß's law (test package Elektrostatik) as real multi-column
// whiteboard rasters (not a vertical top-to-bottom list!). Each step uncovers the next tile in its
// raster and returns its ID so BrettFlaeche zooms smoothly onto it and "Zum Tutor" finds it.

const o = { id: "", wer: "tutor" as const, x: 0, y: 0, b: 0, h: 0 };
const B = 52;
const abfrage = (was: AbfrageArt, h = 36): Kachel => ({ spiel: { art: "abfrage", was }, b: B, h });
const std = (was: StandardArt, h = 36): Kachel => ({ spiel: { art: "standard", was }, b: B, h });
const info = (kind: string, titel: string, text: string, h = 24, knopf?: string): Kachel => ({ spiel: { art: "info", kind, titel, text, knopf }, b: B, h });

/**
 * Which way the dev lesson goes (Alessio 16. 12.): every typical course can be played, start, middle
 * and end freely combined. Multi-column rasters side by side, uncovering one tile at a time.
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
  const tafelKachel: Kachel = { el: { ...o, art: "tafel", ziel: VAULT.tafel } as BrettLiegend, b: B, h: 66 };
  const simKachel: Kachel = { el: { ...o, art: "applet", ziel: VAULT.applet } as BrettLiegend, b: B, h: 66 };
  const tutorZielKachel = info(
    "Tutor",
    "Ziel der Lektion",
    "Heute: warum der Fluss nur von der Ladung **innen** abhängt. Erst Tafel & Simulation nebeneinander im Raster, dann rechnen wir gemeinsam.",
    48,
  );
  const anfangKachel: Kachel[] = [
    abfrage("kurzcheck", 48),
    abfrage("vorhersage", 48),
    info("Tafel", "Luftballon", "Ein geriebener Ballon zieht Haare an, egal wie du ihn drehst. Das Feld hängt nur davon ab, **wie viel Ladung** drin ist. Genau das sagt Gauß.", 48),
  ];

  // Shared vertical coordinates computed from the real raster heights so nothing ever overlaps.
  let yHaupt = 2;
  let yAbschluss = 2;
  // Width of a 2-column raster (2 * 52 + gap 4 + frame padding 8 = 116) + gap 10 = 126.
  const X_RECHNUNG = 2 + 2 * B + 22;
  const X_SEITE = X_RECHNUNG + 62;

  const w = lektionWahl;
  const einstiegName = ["Kurz-Check Vorwissen", "Vorhersage zuerst", "Alltagsbeispiel"][w.anfang];

  // Row 1 (2-column raster): A = Start query/hook, B = Tutor goal (side by side!).
  const schrittEinstiegA: Schritt = {
    name: `Einstieg A: ${einstiegName}`,
    lege: async (_z, ziel) => {
      yHaupt = await legeRaster(id, 2, 2, {
        name: "1 · Einstieg",
        farbe: "gelb",
        wer: "tutor",
        spalten: 2,
        aufdecken: true,
        scharfBis: ziel >= 2 ? 2 : 1,
        kacheln: [anfangKachel[w.anfang], tutorZielKachel],
      });
      return letzteRasterIds[0];
    },
  };
  const schrittEinstiegB: Schritt = {
    name: "Einstieg B: Tutor nennt das Ziel",
    lege: async () => letzteRasterIds[1],
  };

  // Row 2 (multi-column raster): A = Tafel, B = Simulation (side by side in one 2-col raster),
  // and C = Rechnung (engine) directly beside them on the same row!
  const hauptKacheln = w.mitte === 1 ? [tafelKachel] : [tafelKachel, simKachel];
  const schrittTafel: Schritt = {
    name: "Hauptteil A: Tafel (Fluss & Gauß)",
    lege: async (_z, ziel) => {
      const scharf = w.mitte === 1 ? 1 : ziel >= 4 ? 2 : 1;
      yAbschluss = await legeRaster(id, 2, yHaupt, {
        name: "2 · Hauptteil: Vollkugel mit Gauß",
        farbe: "blau",
        wer: "tutor",
        spalten: 2,
        aufdecken: true,
        scharfBis: scharf,
        kacheln: hauptKacheln,
      });
      return letzteRasterIds[0];
    },
  };
  const schrittSim: Schritt = {
    name: "Hauptteil B: Simulation (E konstant)",
    lege: async () => letzteRasterIds[1] ?? letzteRasterIds[0],
  };
  const schrittSimNachher: Schritt = {
    name: "Simulation zum Nachprüfen",
    lege: async () => {
      const unten = await legeRaster(id, X_SEITE, yHaupt, {
        name: "2b · Simulation",
        farbe: "blau",
        wer: "tutor",
        spalten: 1,
        kacheln: [simKachel],
      });
      yAbschluss = Math.max(yAbschluss, unten);
      return letzteRasterIds[0];
    },
  };
  const schrittRechnung: Schritt = {
    name: "Hauptteil C: Rechnung Vollkugel (Mathe-Engine)",
    lege: async (zuletzt) => {
      const unten = await legeRechnung(id, X_RECHNUNG, yHaupt, VOLLKUGEL, zuletzt);
      yAbschluss = Math.max(yAbschluss, unten);
      return letzteRasterIds[0];
    },
  };
  const schrittFrage2a: Schritt = {
    name: "Zwischenfrage 2a (rechts daneben)",
    lege: async () => {
      const unten = await legeRaster(id, X_SEITE, yHaupt, {
        name: "2a · deine Zwischenfrage",
        farbe: "lila",
        wer: "ich",
        spalten: 1,
        kacheln: [
          info("Frage", "du", "Warum hängt der Fluss nicht vom Radius der Gaußfläche ab?", 20),
          info("Tutor", "Antwort", "Die Fläche wächst mit $r^2$, das Feld fällt mit $1/r^2$: das Produkt bleibt gleich.", 24),
        ],
      });
      yAbschluss = Math.max(yAbschluss, unten);
      return letzteRasterIds[0];
    },
  };
  const schrittFalsch: Schritt = {
    name: "Falsch beantwortet: Gegenfrage statt Lösung",
    lege: async () => {
      const unten = await legeRaster(id, X_SEITE, yHaupt, {
        name: "2b · Noch nicht",
        farbe: "rot",
        wer: "tutor",
        spalten: 1,
        kacheln: [
          abfrage("vorhersage", 44),
          info("Korrektur", "Frage zurück", "Du hast $1/r^2$ gewählt. Welche Ladung liegt **innerhalb** von $r$, wenn $r < R$? Schau in Zeile 4 der Rechnung.", 24, "Nochmal versuchen"),
        ],
      });
      yAbschluss = Math.max(yAbschluss, unten);
      return letzteRasterIds[1];
    },
  };

  const mitte: Schritt[][] = [
    [schrittTafel, schrittSim, schrittRechnung],
    [schrittTafel, schrittRechnung, schrittSimNachher],
    [schrittTafel, schrittSim, schrittRechnung, schrittFrage2a],
    [schrittTafel, schrittSim, schrittRechnung, schrittFalsch],
  ];

  // Row 3 (multi-column rasters): Check + Summary side by side, and Brain summary (2×2 grid) beside/below.
  const abschlussKachel = info(
    "Abschluss",
    "Zusammenfassung",
    "Der Fluss durch eine geschlossene Fläche ist $Q_{ein}/\\varepsilon_0$. Innen in der Vollkugel wächst $E$ linear mit $r$.",
    40,
  );
  const gehirnRaster: Schritt = {
    name: "Gehirn-Abschluss",
    lege: async () => {
      await legeRaster(id, X_RECHNUNG, yAbschluss, {
        name: "4 · Was bleibt im Gehirn",
        farbe: "gruen",
        wer: "tutor",
        spalten: 2,
        kacheln: [
          info("Auswendig", "aufs Merkblatt", "$\\oint \\vec E\\cdot\\mathrm d\\vec A = Q_{ein}/\\varepsilon_0$", 22, "Aufs Merkblatt"),
          info("Verstehen", "nicht auswendig", "Warum $E$ innen linear wächst: Ladung $\\propto r^3$, Fläche $\\propto r^2$. Herleiten können reicht.", 22),
          info("Neu verknüpft", "im Gehirn", "Gauß → Feld der Vollkugel\n\nKugelfläche → Gaußfläche", 22),
          info("Wiederholung", "geplant", "Morgen: 1 Karte (Gauß).\n\nIn 3 Tagen: Vollkugel nachrechnen.", 22),
        ],
      });
      return letzteRasterIds[0];
    },
  };
  const ende: Schritt[][] = [
    [
      {
        name: "Prüfen: Feynman + Zusammenfassung",
        lege: async () => {
          await legeRaster(id, 2, yAbschluss, {
            name: "3 · In eigenen Worten",
            farbe: "gelb",
            wer: "tutor",
            spalten: 2,
            kacheln: [abfrage("feynman", 40), abschlussKachel],
          });
          return letzteRasterIds[0];
        },
      },
      gehirnRaster,
    ],
    [
      {
        name: "Prüfen: Kurz-Check sitzt",
        lege: async () => {
          await legeRaster(id, 2, yAbschluss, {
            name: "3 · Kurz-Check (sitzt)",
            farbe: "gelb",
            wer: "tutor",
            spalten: 2,
            kacheln: [abfrage("kurzcheck", 48), abschlussKachel],
          });
          return letzteRasterIds[0];
        },
      },
      gehirnRaster,
    ],
    [
      {
        name: "Prüfen: Kurz-Check sitzt nicht → kleiner",
        lege: async () => {
          await legeRaster(id, 2, yAbschluss, {
            name: "3 · Kleinere Schritte",
            farbe: "orange",
            wer: "tutor",
            spalten: 2,
            kacheln: [
              info("Tutor", "kleinere Schritte", "Das sitzt noch nicht. Wir gehen die Rechnung in kleinen Schritten durch: erst nur die Gaußfläche.", 40),
              abfrage("reihenfolge", 40),
            ],
          });
          return letzteRasterIds[1];
        },
      },
      gehirnRaster,
    ],
    [gehirnRaster],
  ];

  const schritte = [schrittEinstiegA, schrittEinstiegB, ...mitte[w.mitte], ...ende[w.ende]];
  await ablauf.starte(id, "Lektion", schritte);
}

export async function legeUebungBrett() {
  const { id } = await leeresBrett("Übung Blatt 1 (Dev)");
  // The same layout as the exam: sheet pages · answer sheet · tutor's margin; the lesson's theory to
  // the left of them, since the whiteboard has room in every direction.
  const spalte = A4.b + 14;
  const randX = 2 + 2 * spalte;
  let randY = 24;
  const theorieB = 2 * B + 4;
  const rand = async (name: string, farbe: "blau" | "gelb" | "gruen" | "rot", kacheln: Kachel[]) => {
    randY = await legeRaster(id, randX, randY, { name, farbe, wer: "tutor", spalten: 1, kacheln });
  };
  // Width matches Blatt 1 + gap + Lösungsblatt cleanly; height stays slim for a single progress line.
  const standB = 2 * A4.b + 14;
  const stand = (text: string) =>
    legeRaster(id, 2, 2, {
      name: "Blatt-Stand",
      farbe: "gruen",
      wer: "tutor",
      spalten: 1,
      kacheln: [{ spiel: { art: "info", kind: "Blatt 1", titel: "Stand", text }, b: standB, h: 10 }],
    });
  const uebung: Schritt[] = [
    {
      name: "Aufgabe, Lösungsblatt, Rand",
      lege: async (_z, ziel) => {
        // Use the actual bottom y returned by legeRaster so Blatt-Stand never overlaps the row below.
        const startY = await stand(ziel >= 5 ? "Aufgabe 1: **a ✓** · b … · c …" : "Aufgabe 1: a … · b … · c …");
        randY = startY;
        await legeRaster(id, -(theorieB + 18), startY, {
          name: "Lektion · Theorie zum Blatt", farbe: "lila", wer: "tutor", spalten: 2,
          kacheln: [
            { el: { ...o, art: "tafel", ziel: VAULT.tafel } as BrettLiegend, b: B, h: 46 },
            { el: { ...o, art: "applet", ziel: VAULT.applet } as BrettLiegend, b: B, h: 66 },
            std("formel", 30),
            info("Merkblatt", "Gauß", "$\\oint \\vec E\\cdot\\mathrm d\\vec A = Q_{ein}/\\varepsilon_0$", 30),
          ],
        });
        await legeRaster(id, 2, startY, { name: "Blatt 1 · Seiten", farbe: "orange", wer: "tutor", spalten: 1, kacheln: [{ el: { ...o, art: "ausschnitt", quelle: `${PAKET}/blatt-1.pdf`, seite: 1, bereich: { x: 0, y: 0, b: 1, h: 1 }, text: "Blatt 1, Seite 1" } as BrettLiegend, ...A4 }] });
        await legeRaster(id, 2 + spalte, startY, {
          name: "Lösungsblatt", farbe: "blau", wer: "ich", spalten: 1,
          kacheln: [{ el: { ...o, art: "loesungsblatt", ziel: VAULT.loesungsblatt, aufgabe: "1" } as BrettLiegend, b: A4.b, h: 2 * A4.h }],
        });
        await rand("Rand · Tutor", "blau", [info("Tutor", "Hilfe an", "Schreib links. Hilfe gibt es an der Aufgabe, Stufe für Stufe.", 16)]);
        return letzteRasterIds[0];
      },
    },
    {
      name: "Hilfestufen",
      lege: async () => {
        await rand("Hilfe zu Aufgabe 1a", "gelb", [
          { el: { ...o, art: "ausschnitt", quelle: `${PAKET}/skript.pdf`, seite: 1, bereich: { x: 0.12, y: 0.53, b: 0.76, h: 0.19 }, text: "1 · Skriptum-Stelle" } as BrettLiegend, b: B, h: 28 },
          { el: { ...o, art: "tafel", ziel: VAULT.tafel } as BrettLiegend, b: B, h: 46 },
          info("Leitfrage", "2 · Hilfe", "Welche Fläche hat überall denselben Abstand zur Mitte?", 18, "Noch ein Hinweis"),
          info("Erster Schritt", "3 · Hilfe", "Nimm eine Kugel vom Radius $r$ als Gaußfläche.", 18),
        ]);
        return letzteRasterIds[0];
      },
    },
    {
      name: "Korrigieren lassen",
      lege: async () => {
        await rand("Korrektur", "rot", [
          info("Korrektur", "Zeile 2", "✗ Welche Ladung liegt **innerhalb** deiner Fläche, wenn $r < R$? Nicht die ganze $Q$.", 22, "Schritt zeigen"),
          info("Korrektur", "Zeilen 1, 3", "✓ Gaußfläche und Symmetrie stimmen.", 14),
        ]);
        return letzteRasterIds[0];
      },
    },
    {
      name: "Schritt zeigen",
      lege: async (zuletzt) => {
        randY = await legeRechnung(id, randX, randY, { ...VOLLKUGEL, titel: "Aufgabe 1a" }, zuletzt);
        return letzteRasterIds[0];
      },
    },
    { name: "Teilaufgabe fertig: a ✓ im Blatt-Stand", lege: async () => undefined },
    {
      name: "Abschluss",
      lege: async () => {
        await rand("Abschluss", "gruen", [info("Abschluss", "Blatt 1", "**Aufgabe 1a: 3 / 4 Punkte.**\n\nHakte: eingeschlossene Ladung innen. Kommt morgen als Lücke wieder.", 26, "Weiter mit 1b")]);
        return letzteRasterIds[0];
      },
    },
  ];
  await ablauf.starte(id, "Übung", uebung);
}
