import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";
import type { BrettVerbindung } from "../../../../typen/BrettVerbindung";
import { KACHEL_ARTEN, plaetze } from "./raster";
import { START_ELEMENTE } from "./raster-stand";

// Played boards for the overview, planning and LaTeX sketch (DEV only). Nothing reads the vault.

const stand = (id: string, titel: string, elemente: BrettLiegend[], verbindungen: BrettVerbindung[] = []): BrettStand => ({
  id,
  titel,
  elemente,
  verbindungen,
  fremde: [],
  gemeldet: [],
  schritte: [],
});

/** Small boards drawn as previews inside a box (the lesson boards of T4). */
export const MINIS: Record<string, BrettStand> = {
  "k-st1": stand("m1", "Stunde 1", START_ELEMENTE.filter((e) => e.id.startsWith("g-theorie") || ["f-snellius", "mc-brewster", "r-brewster"].includes(e.id))),
  "k-st2": stand("m2", "Stunde 2", START_ELEMENTE.filter((e) => ["g-uebung", "t-aufgabe", "s-hand", "t-hand", "p-skript"].includes(e.id))),
  "k-st3": stand("m3", "Stunde 3", [
    { art: "gruppe", id: "g", wer: "tutor", farbe: "lila", titel: "Interferenz", x: 0, y: 0, b: 80, h: 40 },
    { art: "formel", id: "f", wer: "tutor", formel: "$\\Delta s = m\\lambda$", x: 4, y: 6 },
    { art: "kasten", id: "k", wer: "tutor", titel: "Doppelspalt", x: 40, y: 6, b: 34, h: 26 },
  ]),
  "k-st4": stand("m4", "Probeprüfung", [
    { art: "kasten", id: "a", wer: "tutor", titel: "Aufgabe 1", x: 0, y: 0, b: 40, h: 20, farbe: "rot" },
    { art: "kasten", id: "b", wer: "tutor", titel: "Aufgabe 2", x: 44, y: 0, b: 40, h: 20 },
    { art: "kasten", id: "c", wer: "tutor", titel: "Aufgabe 3", x: 0, y: 24, b: 84, h: 20 },
  ]),
};
MINIS["k-t4"] = stand("m5", "T4 Optik", [
  { art: "kasten", id: "1", wer: "tutor", titel: "Stunde 1", x: 0, y: 0, b: 30, h: 20 },
  { art: "kasten", id: "2", wer: "tutor", titel: "Stunde 2", x: 34, y: 0, b: 30, h: 20, farbe: "rot" },
  { art: "kasten", id: "3", wer: "tutor", titel: "Stunde 3", x: 68, y: 0, b: 30, h: 20 },
  { art: "kasten", id: "4", wer: "tutor", titel: "Probeprüfung", x: 0, y: 24, b: 98, h: 16 },
]);

const verb = (id: string, von: string, nach: string, text?: string): BrettVerbindung => ({ id, von, nach, text, wer: "ich" }) as BrettVerbindung;

/** Overview of one subject: every lesson board as a preview, marked, connected, written on. */
export const UEBERSICHT = stand(
  "01SPIEL000000000UEBERSICHT",
  "Übersicht T4 Optik",
  [
    { art: "gruppe", id: "g-t4", wer: "tutor", farbe: "blau", titel: "T4 Optik · alle Lernstunden", x: 2, y: 2, b: 146, h: 86 },
    { art: "kasten", id: "k-st1", wer: "tutor", titel: "Stunde 1 · Brechung", x: 6, y: 8, b: 44, h: 32 },
    { art: "kasten", id: "k-st2", wer: "tutor", farbe: "rot", titel: "Stunde 2 · Aufgabe 3 (unsicher)", x: 56, y: 8, b: 44, h: 32 },
    { art: "kasten", id: "k-st3", wer: "tutor", titel: "Stunde 3 · Interferenz", x: 106, y: 8, b: 38, h: 32 },
    { art: "kasten", id: "k-st4", wer: "tutor", farbe: "orange", titel: "Probeprüfung Optik", x: 30, y: 48, b: 60, h: 34 },
    { art: "text", id: "t-ich1", wer: "ich", text: "Brewster nochmal! Prüfung 12. 1.", x: 96, y: 52 },
    { art: "strich", id: "s-kreis", wer: "ich", punkte: [[93, 49], [128, 48], [136, 54], [128, 59], [93, 59], [90, 54], [93, 49]] },
  ],
  [verb("v1", "k-st1", "k-st2", "baut auf"), verb("v2", "k-st2", "k-st4", "fehlt noch"), verb("v3", "k-st3", "k-st4")],
);

/** The big plan: what comes in which order, each part a box, some with a preview of their board. */
export const PLANUNG = stand(
  "01SPIEL00000000000PLANUNG1",
  "Planung Winter",
  [
    { art: "gruppe", id: "p-jetzt", wer: "ich", farbe: "blau", titel: "Jetzt · 3 Prüfungen", x: 2, y: 2, b: 56, h: 92 },
    { art: "kasten", id: "k-t4", wer: "ich", titel: "T4 Optik (Übersicht)", x: 6, y: 8, b: 48, h: 30 },
    { art: "kasten", id: "p-ueb", wer: "ich", titel: "Übungsblatt 7 + 8", x: 6, y: 42, b: 48, h: 14 },
    { art: "kasten", id: "p-mech", wer: "ich", farbe: "rot", titel: "Probeprüfung Mechanik", x: 6, y: 60, b: 48, h: 14 },
    { art: "text", id: "p-d1", wer: "ich", text: "12. 1. · 19. 1. · 26. 1.", x: 6, y: 80 },
    { art: "gruppe", id: "p-lab", wer: "ich", farbe: "gruen", titel: "Dann · Laborprotokolle", x: 64, y: 2, b: 44, h: 60 },
    { art: "kasten", id: "p-lab1", wer: "ich", titel: "Protokoll 1 · Interferometer", x: 68, y: 8, b: 36, h: 14 },
    { art: "kasten", id: "p-lab2", wer: "ich", titel: "Protokoll 2", x: 68, y: 26, b: 36, h: 14 },
    { art: "gruppe", id: "p-pr4", wer: "ich", farbe: "orange", titel: "Prüfung 4", x: 64, y: 68, b: 44, h: 26 },
    { art: "gruppe", id: "p-ba", wer: "ich", farbe: "lila", titel: "Bachelorarbeit (2–3 Monate)", x: 114, y: 2, b: 44, h: 92 },
    { art: "kasten", id: "p-rech", wer: "ich", titel: "Recherche", x: 118, y: 8, b: 36, h: 14 },
    { art: "kasten", id: "p-schreib", wer: "ich", titel: "Schreiben (LaTeX)", x: 118, y: 26, b: 36, h: 14 },
  ],
  [verb("pv1", "p-jetzt", "p-lab"), verb("pv2", "p-lab", "p-pr4"), verb("pv3", "p-pr4", "p-ba"), verb("pv4", "p-lab1", "p-schreib", "Vorlage")],
);

/** A lab report planned on the whiteboard; its LaTeX project lies on it as a card. */
export const PROTOKOLL = stand(
  "01SPIEL0000000000PROTOKOLL",
  "Laborprotokoll 1",
  [
    { art: "gruppe", id: "l-plan", wer: "ich", farbe: "gruen", titel: "Protokoll 1 · Michelson-Interferometer", x: 2, y: 2, b: 96, h: 70 },
    { art: "text", id: "l-1", wer: "ich", text: "1 Ziel: λ des Lasers aus Streifenzahl", x: 6, y: 8 },
    { art: "text", id: "l-2", wer: "ich", text: "2 Aufbau (Skizze) → Strahlteiler, 2 Spiegel", x: 6, y: 14 },
    { art: "text", id: "l-3", wer: "ich", text: "3 Messung: 50 Streifen bei Δd = 15,8 µm", x: 6, y: 20 },
    { art: "formel", id: "l-f", wer: "tutor", formel: "$\\lambda = \\frac{2\\,\\Delta d}{N}$", x: 6, y: 28 },
    { art: "strich", id: "l-s1", wer: "ich", punkte: [[12, 46], [52, 46]] },
    { art: "strich", id: "l-s2", wer: "ich", punkte: [[32, 38], [32, 62]] },
    { art: "strich", id: "l-s3", wer: "ich", punkte: [[28, 42], [36, 50]] },
    { art: "text", id: "l-4", wer: "ich", text: "Laser → Teiler → Spiegel", x: 56, y: 44 },
    { art: "kasten", id: "l-tex", wer: "ich", titel: "LaTeX-Projekt", x: 104, y: 2, b: 40, h: 54 },
  ],
);

export const PROTOKOLL_QUELLE = String.raw`\documentclass{article}
\title{Michelson-Interferometer}
\begin{document}
\maketitle

\section{Ziel}
Wir bestimmen die Wellenlänge des Lasers aus der Zahl der Streifen.

\section{Aufbau}
Ein Strahlteiler schickt das Licht zu zwei Spiegeln.

\section{Auswertung}
Bei $N = 50$ Streifen und $\Delta d = 15{,}8\,\mu\mathrm{m}$ gilt
\begin{equation}
  \lambda = \frac{2\,\Delta d}{N} = 632\,\mathrm{nm}.
\end{equation}

\end{document}
`;

/** shortcut: a few LaTeX commands to Markdown so the sketch shows a page; the real one shows the compiled PDF. */
export function alsSeite(tex: string): string {
  const titel = /\\title\{([^}]*)\}/.exec(tex)?.[1] ?? "";
  const rumpf = tex.split("\\begin{document}")[1]?.split("\\end{document}")[0] ?? tex;
  return (
    `# ${titel}\n\n` +
    rumpf
      .replace(/\\maketitle/g, "")
      .replace(/\\section\{([^}]*)\}/g, "## $1")
      .replace(/\\subsection\{([^}]*)\}/g, "### $1")
      .replace(/\\begin\{equation\}([\s\S]*?)\\end\{equation\}/g, (_, f: string) => `$$${f.trim()}$$`)
      .trim()
  );
}

const LISTE = Object.values(KACHEL_ARTEN);
const ARTEN_PLAETZE = plaetze(2, 2, 4, LISTE);

/** Every tile kind once, at its start size, with where its buttons sit: the list the tutor and the app share. */
export const ARTEN = stand(
  "01SPIEL0000000000000ARTEN1",
  "Kachel-Arten",
  [
    { art: "gruppe", id: "a-raster", wer: "tutor", farbe: "blau", titel: "Kachel-Arten · feste Anfangsgröße · fester Knopf-Ort", ...ARTEN_PLAETZE.rahmen },
    ...LISTE.flatMap((a, i): BrettLiegend[] => {
      const z = ARTEN_PLAETZE.zellen[i];
      return [
        { art: "kasten", id: `a-${i}`, wer: "tutor", titel: `${a.name} · ${a.b}×${a.h}`, x: z.x, y: z.y, b: a.b, h: a.h },
        { art: "text", id: `a-${i}-t`, wer: "tutor", text: `${a.was}\nKnöpfe: ${a.knoepfe}`, b: a.b - 4, x: z.x + 2, y: z.y + 5 },
      ];
    }),
  ],
);
