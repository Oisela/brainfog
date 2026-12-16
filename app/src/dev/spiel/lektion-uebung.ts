import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import { ablauf, type Schritt } from "./ablauf";
import { A4, type Kachel, leeresBrett, legeMatrixRaster, legeRaster, legeRechnung, letzteRasterIds, type MatrixKachel, PAKET, VAULT } from "./kachel-arten";
import { kachelPopup } from "./KachelPopup";
import { VOLLKUGEL } from "./KachelStandard";
import type { AbfrageArt, StandardArt } from "./KachelStandard";

// DEV: a lesson and an exercise on Gauß's law (test package Elektrostatik) laid strictly in fixed
// Matrix-Rasters (`1×1`, `2×1`, `1×2`, `2×2` cells — zero free-floating single boxes!). Each step
// uncovers the next tile in its matrix and returns its ID so BrettFlaeche zooms smoothly onto it.

const o = { id: "", wer: "tutor" as const, x: 0, y: 0, b: 0, h: 0 };
const B = 52;
const std = (was: StandardArt, h = 36): Kachel => ({ spiel: { art: "standard", was }, b: B, h });
const info = (kind: string, titel: string, text: string, h = 24, knopf?: string, popup?: "einstieg" | "gehirn"): Kachel => ({
  spiel: { art: "info", kind, titel, text, knopf, popup },
  b: B,
  h,
});

const mAbfrage = (col: number, row: number, was: AbfrageArt, spanB = 1, spanH = 1): MatrixKachel => ({
  col,
  row,
  spanB,
  spanH,
  spiel: { art: "abfrage", was },
});
const mStd = (col: number, row: number, was: StandardArt, spanB = 1, spanH = 1): MatrixKachel => ({
  col,
  row,
  spanB,
  spanH,
  spiel: { art: "standard", was },
});
const mInfo = (
  col: number,
  row: number,
  kind: string,
  titel: string,
  text: string,
  opts?: { spanB?: number; spanH?: number; knopf?: string; popup?: "einstieg" | "gehirn" },
): MatrixKachel => ({
  col,
  row,
  spanB: opts?.spanB ?? 1,
  spanH: opts?.spanH ?? 1,
  spiel: { art: "info", kind, titel, text, knopf: opts?.knopf, popup: opts?.popup },
});

/**
 * Which way the dev lesson goes (Alessio 16. 12.): strict Matrix-Rasters (`1×1`, `1×2`, `2×2`),
 * Einstieg & Abschluss as focused Pop-ups that stay behind on the whiteboard as clickable copy tiles.
 */
export const LEKTION_WAHL = {
  anfang: ["Kurz-Check Pop-up → Kachel", "Vorhersage zuerst", "Tafel mit Alltagsbeispiel"],
  mitte: ["Tafel · Simulation · Rechnung (4×2 Matrix)", "Alle Abfrage-Karten (3×2 Matrix)", "Deine Zwischenfrage (2a)", "Falsch beantwortet: Frage statt Lösung"],
  ende: ["Feynman (2×2) + Gehirn-Pop-up", "Kurz-Check sitzt", "Kurz-Check sitzt nicht", "Direkt Gehirn-Pop-up"],
} as const;
export type LektionWahl = { anfang: number; mitte: number; ende: number };
export const lektionWahl: LektionWahl = { anfang: 0, mitte: 0, ende: 0 };

export async function legeLektionBrett(wahl: LektionWahl = lektionWahl) {
  Object.assign(lektionWahl, wahl);
  const { id } = await leeresBrett("Lektion Gauß (Dev)");
  const tafelEl = { ...o, art: "tafel", ziel: VAULT.tafel } as BrettLiegend;
  const simEl = { ...o, art: "applet", ziel: VAULT.applet } as BrettLiegend;

  // Shared matrix coordinates computed strictly from the real outer raster frames so nothing overlaps.
  let yReihe2 = 2;
  let yReihe3 = 2;
  let xRechtsReihe2 = 2;

  const w = lektionWahl;
  const einstiegKopie = (): MatrixKachel =>
    w.anfang === 0
      ? mInfo(0, 0, "Einstieg · Kopie", "Kurz-Check (Ergebnis)", `${kachelPopup.ergebnis()}\n\n- **Lücke (Erinnern):** Gauß-Formel\n- **Zuordnen:** $\\varepsilon_0, \\Phi, \\rho$\n- **MC:** Feld innen`, {
          knopf: "Kurz-Check nochmal öffnen",
          popup: "einstieg",
        })
      : w.anfang === 1
        ? mAbfrage(0, 0, "vorhersage")
        : mInfo(0, 0, "Tafel", "Luftballon", "Ein geriebener Ballon zieht Haare an, egal wie du ihn drehst. Das Feld hängt nur davon ab, **wie viel Ladung** drin ist. Genau das sagt Gauß.");

  // Raster 1 (2×1 Matrix): A = Einstieg (Pop-up copy tile), B = Tutor goal.
  const schrittEinstiegA: Schritt = {
    name: "Einstieg A: Kurz-Check (Pop-up → bleibt als 1×1-Kachel)",
    lege: async (_z, ziel) => {
      const r1 = await legeMatrixRaster(id, 2, 2, {
        name: "1 · Einstieg (2×1 Matrix)",
        farbe: "gelb",
        wer: "tutor",
        aufdecken: true,
        scharfBis: ziel >= 2 ? 2 : 1,
        kacheln: [
          einstiegKopie(),
          mInfo(1, 0, "Tutor", "Ziel der Lektion", "Heute: warum der Fluss nur von der Ladung **innen** abhängt. Alles liegt fest im Matrix-Raster (1×1, 1×2, 2×2) — kein freies Positionieren."),
        ],
      });
      yReihe2 = r1.unten;
      return r1.ids[0];
    },
  };
  const schrittEinstiegB: Schritt = {
    name: "Einstieg B: Ziel rechts im selben Raster",
    lege: async () => letzteRasterIds[1] ?? letzteRasterIds[0],
  };

  // Raster 2 (4×2 Matrix): Tafel (1×2) + Simulation (1×2) + Rechnung Vollkugel-ABC (2×2) in ONE matrix!
  let hauptIds: string[] = [];
  const schrittTafel: Schritt = {
    name: "Hauptteil A (1×2): Tafel (Fluss & Gauß)",
    lege: async (zuletzt, ziel) => {
      const r2 = await legeMatrixRaster(id, 2, yReihe2, {
        name: "2 · Hauptteil: Vollkugel mit Gauß (4×2 Matrix)",
        farbe: "blau",
        wer: "tutor",
        aufdecken: true,
        scharfBis: ziel >= 5 ? 3 : ziel >= 4 ? 2 : 1,
        kacheln: [
          { col: 0, row: 0, spanB: 1, spanH: 2, el: tafelEl },
          { col: 1, row: 0, spanB: 1, spanH: 2, el: simEl },
          { col: 2, row: 0, spanB: 2, spanH: 2, rechnung: { bsp: VOLLKUGEL, spielen: zuletzt && ziel >= 5 } },
        ],
      });
      hauptIds = r2.ids;
      xRechtsReihe2 = r2.rechts;
      yReihe3 = r2.unten;
      return hauptIds[0];
    },
  };
  const schrittSim: Schritt = {
    name: "Hauptteil B (1×2): Simulation (E konstant)",
    lege: async () => hauptIds[1] ?? hauptIds[0],
  };
  const schrittRechnung: Schritt = {
    name: "Hauptteil C (2×2): Rechnung Vollkugel-ABC in derselben Matrix",
    lege: async () => hauptIds[2] ?? hauptIds[0],
  };

  // Raster 3 (4×2 Matrix): ALL interactive query cards + 3D-Simulation + Anwendung cleanly side-by-side!
  const schrittAlleKarten: Schritt = {
    name: "3 · Alle Abfragen, 3D-Simulation & Anwendung (4×2 Matrix)",
    lege: async () => {
      const r3 = await legeMatrixRaster(id, 2, yReihe3, {
        name: "3 · Alle Abfragen, 3D-Simulation & Anwendung (4×2 Matrix)",
        farbe: "gelb",
        wer: "tutor",
        kacheln: [
          mAbfrage(0, 0, "vorhersage"),
          mAbfrage(1, 0, "luecke"),
          mAbfrage(2, 0, "fehler"),
          mStd(3, 0, "sim3d"),
          mAbfrage(0, 1, "reihenfolge"),
          mAbfrage(1, 1, "einsortieren"),
          mAbfrage(2, 1, "beschriften"),
          mStd(3, 1, "anwendung"),
        ],
      });
      xRechtsReihe2 = Math.max(xRechtsReihe2, r3.rechts);
      return r3.ids[0];
    },
  };

  const schrittFrage2a: Schritt = {
    name: "Zwischenfrage 2a (rechts daneben als 1×2-Matrix)",
    lege: async () => {
      const r = await legeMatrixRaster(id, xRechtsReihe2, yReihe2, {
        name: "2a · deine Zwischenfrage (1×2 Matrix)",
        farbe: "lila",
        wer: "ich",
        kacheln: [
          mInfo(0, 0, "Frage", "du", "Warum hängt der Fluss nicht vom Radius der Gaußfläche ab?"),
          mInfo(0, 1, "Tutor", "Antwort", "Die Fläche wächst mit $r^2$, das Feld fällt mit $1/r^2$: das Produkt bleibt gleich."),
        ],
      });
      return r.ids[0];
    },
  };
  const schrittFalsch: Schritt = {
    name: "Falsch beantwortet: Gegenfrage (rechts daneben als 1×2-Matrix)",
    lege: async () => {
      const r = await legeMatrixRaster(id, xRechtsReihe2, yReihe2, {
        name: "2b · Noch nicht (1×2 Matrix)",
        farbe: "rot",
        wer: "tutor",
        kacheln: [
          mAbfrage(0, 0, "vorhersage"),
          mInfo(0, 1, "Korrektur", "Frage zurück", "Du hast $1/r^2$ gewählt. Welche Ladung liegt **innerhalb** von $r$, wenn $r < R$? Schau in Zeile 4 der Rechnung.", { knopf: "Nochmal versuchen" }),
        ],
      });
      return r.ids[1];
    },
  };

  const mitte: Schritt[][] = [
    [schrittTafel, schrittSim, schrittRechnung, schrittAlleKarten],
    [schrittTafel, schrittSim, schrittRechnung, schrittAlleKarten],
    [schrittTafel, schrittSim, schrittRechnung, schrittFrage2a],
    [schrittTafel, schrittSim, schrittRechnung, schrittFalsch],
  ];

  // Raster 4 (3×2 Matrix): Feynman (2×2 with 3 guided questions + live transcript) + Brain-Summary copy tile (1×2)!
  const gehirnKopieKachel = (): MatrixKachel =>
    mInfo(
      2,
      0,
      "Abschluss · Gehirn",
      "Übersicht & Update",
      "- **Merkblatt:** $\\oint \\vec E\\cdot\\mathrm d\\vec A = Q_{ein}/\\varepsilon_0$\n- **Verstanden:** $E \\propto r$ innen ($r^3 / r^2$)\n- **Neu verknüpft:** Punktladung ↔ Vollkugel\n- **Wiederholung:** morgen & in 3 Tagen",
      { spanB: 1, spanH: 2, knopf: "Gehirn-Update öffnen", popup: "gehirn" },
    );

  const schrittFeynmanUndGehirn: Schritt = {
    name: "4 · Feynman (2×2) + Abschluss & Gehirn-Kopie (1×2)",
    lege: async () => {
      const r4 = await legeMatrixRaster(id, xRechtsReihe2, yReihe3, {
        name: "4 · Prüfen & Gehirn (3×2 Matrix)",
        farbe: "gruen",
        wer: "tutor",
        kacheln: [mAbfrage(0, 0, "feynman", 2, 2), gehirnKopieKachel()],
      });
      return r4.ids[0];
    },
  };

  const schrittGehirnPopup: Schritt = {
    name: "Gehirn-Abschluss (Pop-up mit Live-Update → bleibt als Kachel)",
    lege: async (zuletzt) => {
      if (zuletzt) kachelPopup.oeffne("gehirn");
      return letzteRasterIds.at(-1);
    },
  };

  const ende: Schritt[][] = [
    [schrittFeynmanUndGehirn, schrittGehirnPopup],
    [
      {
        name: "4 · Kurz-Check (sitzt) + Gehirn-Kopie",
        lege: async () => {
          const r4 = await legeMatrixRaster(id, xRechtsReihe2, yReihe3, {
            name: "4 · Kurz-Check & Gehirn (3×2 Matrix)",
            farbe: "gruen",
            wer: "tutor",
            kacheln: [mAbfrage(0, 0, "kurzcheck", 2, 2), gehirnKopieKachel()],
          });
          return r4.ids[0];
        },
      },
      schrittGehirnPopup,
    ],
    [
      {
        name: "4 · Sitzt nicht → kleinere Schritte",
        lege: async () => {
          const r4 = await legeMatrixRaster(id, xRechtsReihe2, yReihe3, {
            name: "4 · Kleinere Schritte (3×2 Matrix)",
            farbe: "orange",
            wer: "tutor",
            kacheln: [
              mInfo(0, 0, "Tutor", "kleinere Schritte", "Das sitzt noch nicht. Wir gehen die Rechnung Schritt für Schritt durch.", { spanB: 1, spanH: 2 }),
              mAbfrage(1, 0, "reihenfolge", 1, 2),
              gehirnKopieKachel(),
            ],
          });
          return r4.ids[1];
        },
      },
      schrittGehirnPopup,
    ],
    [
      {
        name: "4 · Direkt Abschluss & Gehirn-Kopie",
        lege: async () => {
          const r4 = await legeMatrixRaster(id, xRechtsReihe2, yReihe3, {
            name: "4 · Abschluss & Gehirn (2×2 Matrix)",
            farbe: "gruen",
            wer: "tutor",
            kacheln: [
              mInfo(0, 0, "Abschluss", "Zusammenfassung", "Der Fluss durch eine geschlossene Fläche ist $Q_{ein}/\\varepsilon_0$. Innen in der Vollkugel wächst $E$ linear mit $r$.", { spanB: 1, spanH: 2 }),
              { ...gehirnKopieKachel(), col: 1 },
            ],
          });
          return r4.ids[1];
        },
      },
      schrittGehirnPopup,
    ],
  ];

  const schritte = [schrittEinstiegA, schrittEinstiegB, ...mitte[w.mitte], ...ende[w.ende]];
  await ablauf.starte(id, "Lektion", schritte);
}

export type UebungSchreibModus = "app" | "papier";
export let uebungSchreibModus: UebungSchreibModus = "app";

export async function legeUebungBrett(modus: UebungSchreibModus = uebungSchreibModus) {
  uebungSchreibModus = modus;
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
  const loesungKachel: Kachel =
    modus === "app"
      ? { spiel: { art: "pruefblatt", uebung: true }, b: A4.b, h: 2 * A4.h }
      : { el: { ...o, art: "loesungsblatt", ziel: VAULT.loesungsblatt, aufgabe: "1" } as BrettLiegend, b: A4.b, h: 2 * A4.h };
  const loesungName = modus === "app" ? "Lösungsblatt · In der App schreiben (A4)" : "Lösungsblatt · Auf Papier / Extern (aufklappbar)";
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
          name: loesungName, farbe: "blau", wer: "ich", spalten: 1,
          kacheln: [loesungKachel],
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
