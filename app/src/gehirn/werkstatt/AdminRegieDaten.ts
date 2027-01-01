import type { AppSprache } from "../../einstellungen/appSprache";

export type AdminAbBereich = "kacheln" | "regie" | "minilektion";

export type RegieSzeneArt =
  | "lektion-ruhig"
  | "lektion-voll"
  | "taktung-2er"
  | "taktung-4er"
  | "tafel-mc-brewster"
  | "hilfe-impuls"
  | "loesung-1a"
  | "loesung-1b-transfer"
  | "g5-merksatz";

export interface RegieSchritt {
  wann: string;
  wo: "Lektion links" | "Tafel rechts" | "Tutor-Chat" | "Gehirn (G5)";
  tutorSagt: string;
  kachelAktion: string;
  vorlageKey?: string;
  thema?: "residuum" | "brewster";
  szene?: RegieSzeneArt;
}

export interface AdminRegieVariante {
  id: string;
  label: string;
  titel: string;
  leitsatz: string;
  schritte: readonly RegieSchritt[];
  merkmale: readonly string[];
}

export interface AdminRegieFall {
  key: string;
  bereich: "regie" | "minilektion";
  titel: string;
  aufgabe: string;
  kriterium: string;
  varianten: readonly [AdminRegieVariante, AdminRegieVariante];
}

export const ADMIN_REGIE_FAELLE: readonly AdminRegieFall[] = [
  {
    key: "regie-kachel-vs-tafel",
    bereich: "regie",
    titel: "Wann Lektion (links) vs. temporäre Tafel (rechts)?",
    aufgabe: "Lege fest, welche Inhalte dauerhaft in der Lektion links landen und was der Tutor temporär rechts auf der Tafel klärt.",
    kriterium: "Lektion links bleibt ruhig & geordnet; Nachfragen/MC/Skizzen verstopfen nicht die Hauptspalte.",
    varianten: [
      {
        id: "regie-kt-a",
        label: "Variante A (Streng getrennt · ruhig)",
        titel: "Lektion = Kern · Tafel = Nachfrage & Skizze",
        leitsatz: "Links stehen nur bleibende Erklärkacheln. Jede Rückfrage, MC-Prüfung & Nebenrechnung öffnet rechts auf der Tafel.",
        schritte: [
          {
            wann: "Start Spalte 1",
            wo: "Lektion links",
            tutorSagt: "„Schau dir Kachel 1.2 an und zieh $\\theta_1$, bis der $p$-Strahl verschwindet.“",
            kachelAktion: "Feste Kachel `geometrie-schnitt` ($\\theta_B = 56{,}3^\\circ$) in Spalte 1",
            szene: "lektion-ruhig",
          },
          {
            wann: "Nutzer hakt / fragt nach",
            wo: "Tafel rechts",
            tutorSagt: "„Kurz auf der Tafel rechts: Welcher Winkel liegt zwischen reflektiertem und gebrochenem Strahl?“",
            kachelAktion: "Temporäre MC-Nachfrage-Kachel auf Tafel (nicht in Lektion)",
            szene: "tafel-mc-brewster",
          },
          {
            wann: "Skizze hilfreich?",
            wo: "Tafel rechts",
            tutorSagt: "„Wenn du die Skizze behalten willst, schieb sie mit `↓ In Lektion` nach links.“",
            kachelAktion: "Nutzer entscheidet aktiv über Übernahme",
          },
          {
            wann: "Spalte 5 abgeschlossen",
            wo: "Gehirn (G5)",
            tutorSagt: "„Sitzt! Ich verknüpfe $\\tan(\\theta_B) = \\frac{n_2}{n_1}$ jetzt in deinem G5-Gehirn.“",
            kachelAktion: "G5-Synapse + Übersichts-Whiteboard",
            szene: "g5-merksatz",
          },
        ],
        merkmale: [
          "Lektion bleibt wie ein sauberes Skriptum zum Nachschlagen",
          "MC & spontane Skizzen verschwinden nach Klärung wieder",
          "Klare Rollen für Links (bleibt) vs. Rechts (temporär)",
        ],
      },
      {
        id: "regie-kt-b",
        label: "Variante B (Alles chronologisch links)",
        titel: "Jede Frage & Skizze direkt als Kachel in die Lektion",
        leitsatz: "Auch Nachfragen, MC-Checks und spontane Zwischenskizzen hängen sich sofort unten an die Lektion links an.",
        schritte: [
          {
            wann: "Start Spalte 1",
            wo: "Lektion links",
            tutorSagt: "„Hier ist Kachel 1.2 — ich stelle dir direkt darunter eine Kontrollfrage zu $R_p = 0$.“",
            kachelAktion: "Erklärkachel + MC-Kachel direkt darunter links",
            szene: "lektion-voll",
          },
          {
            wann: "Nutzer fragt nach",
            wo: "Lektion links",
            tutorSagt: "„Ich hänge dir die Nebenrechnung als Kachel 1.3b direkt in die Spalte.“",
            kachelAktion: "Neue Zwischenkachel wächst in der Hauptspalte",
          },
          {
            wann: "Zwischendurch",
            wo: "Tutor-Chat",
            tutorSagt: "„Die Tafel rechts bleibt leer, außer wir öffnen ein PDF.“",
            kachelAktion: "Kein Tafel-Wechsel im Lektions-Modus",
          },
          {
            wann: "Abschluss",
            wo: "Gehirn (G5)",
            tutorSagt: "„Alle 9 Kacheln werden in die Mindmap übernommen.“",
            kachelAktion: "Vollständiges Protokoll inkl. aller Zwischenfragen",
          },
        ],
        merkmale: [
          "Nur ein Ort (links) — kein Blickwechsel zur Tafel",
          "Gefahr: Lektion wird bei vielen Rückfragen lang & unruhig",
          "Späteres Wiederholen muss über alte MC-Checks scrollen",
        ],
      },
    ],
  },
  {
    key: "regie-wann-nachfragen",
    bereich: "regie",
    titel: "Wann stoppt der Tutor & fragt nach (Taktung)?",
    aufgabe: "Bestimme die goldene G1-Taktung: Wie oft unterbricht der Tutor mit einer kurzen aktiven Prüfung?",
    kriterium: "Kein passives Durchklicken, aber auch kein ständiges Unterbrechen im Flow.",
    varianten: [
      {
        id: "regie-wn-a",
        label: "Variante A (Mikro-Checks nach je 2 Kacheln)",
        titel: "Aktiv alle 2 Kacheln + sofortige Korrektur",
        leitsatz: "Maximal 2 Erklärkacheln ohne eigene Aktivität — dann 1 knackige 10-Sekunden-Nachfrage auf der Tafel.",
        schritte: [
          {
            wann: "Kachel 1 & 2",
            wo: "Lektion links",
            tutorSagt: "„Probier erst die $90^\\circ$-Bedingung am Regler $\\theta_1$ aus — ich sage noch nicht die Formel.“",
            kachelAktion: "Interaktive Entdeckung (Regler / Einkreisen)",
            szene: "taktung-2er",
          },
          {
            wann: "Nach Kachel 2",
            wo: "Tafel rechts",
            tutorSagt: "„Bevor wir $\\tan(\\theta_B) = \\frac{n_2}{n_1}$ herleiten: Ein schneller Check auf der Tafel.“",
            kachelAktion: "1 MC- oder Fehler-Finden-Kachel (Rot/Grün)",
            szene: "tafel-mc-brewster",
          },
          {
            wann: "Bei Fehler",
            wo: "Tafel rechts",
            tutorSagt: "„Kein Problem — schau genau auf den Dipol-Pfeil $\\vec{p}$, ich kreise ihn ein.“",
            kachelAktion: "Tutor-Maus zeigt & klärt gezielt die eine Lücke",
          },
        ],
        merkmale: [
          "Verhindert Illusion of Competence schon früh",
          "Jeder Check dauert unter 15 Sekunden",
          "Passt direkt zu Sweller & aktivem Abruf",
        ],
      },
      {
        id: "regie-wn-b",
        label: "Variante B (Flow zuerst · Check am Spalten-Ende)",
        titel: "Ganzes Kapitel am Stück · dann 3er-Check",
        leitsatz: "Der Tutor erklärt zuerst alle 4 Kacheln einer Spalte im Zusammenhang und prüft danach gebündelt.",
        schritte: [
          {
            wann: "Kachel 1–4",
            wo: "Lektion links",
            tutorSagt: "„Wir gehen erst die ganze Spalte 1 ($n_1, n_2, \\theta_B, R_p$) sauber durch, damit du das Gesamtbild siehst.“",
            kachelAktion: "Alle 4 Kacheln ohne Unterbrechung",
            szene: "taktung-4er",
          },
          {
            wann: "Ende Spalte 1",
            wo: "Tafel rechts",
            tutorSagt: "„Jetzt 3 kurze Fragen am Stück — oder erklär mir $R_p(\\theta_B)=0$ im Feynman-Modus.“",
            kachelAktion: "Gebündelter Spalten-Check (MC oder Feynman)",
            szene: "tafel-mc-brewster",
          },
          {
            wann: "Danach",
            wo: "Gehirn (G5)",
            tutorSagt: "„Spalte 1 sitzt — weiter nach rechts zu Spalte 2.“",
            kachelAktion: "Spalten-Punkt wird grün",
            szene: "g5-merksatz",
          },
        ],
        merkmale: [
          "Ruhiger Lesefluss ohne Unterbrechungen",
          "Ideal für bereits vertraute Themen (hohes Vorwissen)",
          "Bei neuen Themen Risiko, dass Lücken erst spät auffallen",
        ],
      },
    ],
  },
  {
    key: "minilektion-brewster",
    bereich: "minilektion",
    titel: "Minilektion · Brewster-Winkel (kompletter 3-Schritt-Ablauf)",
    aufgabe: "Trainiere eine komplette 3-Kachel-Minilektion inklusive Tutor-Ansage, Kachelreihenfolge und Abschluss.",
    kriterium: "Verständnis vor Formel (oder umgekehrt), klare Rolle jedes Satzes des Tutors.",
    varianten: [
      {
        id: "mini-br-a",
        label: "Variante A (Phänomen → Tafel-Check → Herleitung)",
        titel: "Entdeckend: Erst sehen, dann prüfen, dann herleiten",
        leitsatz: "Der Nutzer erlebt den 90°-Effekt zuerst am Regler, erklärt das Warum auf der Tafel und leitet dann in 3 Zeilen ab.",
        schritte: [
          {
            wann: "Schritt 1 (30 s)",
            wo: "Lektion links",
            tutorSagt: "„Zieh $\\theta_1$ langsam hoch. Achte darauf, wann $R_p = 0\\,\\%$ erreicht — merk dir den Winkel zwischen den Strahlen!“",
            kachelAktion: "Kachel 1: `geometrie-schnitt` (interaktiv)",
            vorlageKey: "geometrie-schnitt",
          },
          {
            wann: "Schritt 2 (20 s)",
            wo: "Tafel rechts",
            tutorSagt: "„Zwischen Reflex und gebrochenem Strahl liegen jetzt genau $90^\\circ$. Warum verschwindet dabei nur der $p$-Anteil? Tipp kurz rechts auf der Tafel.“",
            kachelAktion: "Tafel-MC ‚Warum fällt $R_p$ auf $0\\,\\%$?‘ (Rot/Grün)",
            szene: "tafel-mc-brewster",
          },
          {
            wann: "Schritt 3 (40 s)",
            wo: "Lektion links",
            tutorSagt: "„Jetzt setzen wir deine $90^\\circ$-Beobachtung in Snellius ein — in 4 Schritten steht $\\tan(\\theta_B) = \\frac{n_2}{n_1}$.“",
            kachelAktion: "Kachel 2: `herleitung-fluss` → danach G5-Merken",
            vorlageKey: "herleitung-fluss",
            thema: "brewster",
          },
        ],
        merkmale: [
          "Hoher Aha-Effekt: Formel entsteht aus eigener Beobachtung",
          "Tutor spricht max. 2 Sätze pro Schritt",
          "Tafel übernimmt sauber die Zwischenabfrage",
        ],
      },
      {
        id: "mini-br-b",
        label: "Variante B (Zielformel → Beispiel → Simulation)",
        titel: "Prüfungsorientiert: Erst Formel-Anker, dann Test",
        leitsatz: "Startet sofort mit der Zielformel tan(θ_B) = n₂/n₁, rechnet Luft→Glas vor und lässt danach am Regler prüfen.",
        schritte: [
          {
            wann: "Schritt 1 (25 s)",
            wo: "Lektion links",
            tutorSagt: "„Ziel für die Prüfung ist $\\tan(\\theta_B) = \\frac{n_2}{n_1}$. Sieh dir die 4 Umformungsschritte aus Snellius an.“",
            kachelAktion: "Kachel 1: `herleitung-fluss`",
            vorlageKey: "herleitung-fluss",
            thema: "brewster",
          },
          {
            wann: "Schritt 2 (30 s)",
            wo: "Lektion links",
            tutorSagt: "„Setz Glas $n_2 = 1{,}50$ ein: $\\arctan(1{,}50) \\approx 56{,}3^\\circ$ — prüf das sofort im Strahlengang.“",
            kachelAktion: "Kachel 2: `geometrie-schnitt`",
            vorlageKey: "geometrie-schnitt",
          },
          {
            wann: "Schritt 3 (25 s)",
            wo: "Tafel rechts",
            tutorSagt: "„Zum Abschluss: Bring die 4 Schritte ohne Formelblatt in die richtige Ordnung.“",
            kachelAktion: "Tafel-Check `abfrage-sortieren` → G5-Merken",
            vorlageKey: "abfrage-sortieren",
          },
        ],
        merkmale: [
          "Extrem schnell vor einer Klausur (Zeitdruck-Modus)",
          "Zielformel sofort als Anker im Kopf",
          "Weniger intuitiv bei komplett neuem Stoff",
        ],
      },
    ],
  },
  {
    key: "minilektion-uebung-hilfe",
    bereich: "minilektion",
    titel: "Minilektion · Übung mit G1-Hilfeleiter & Lösungskachel",
    aufgabe: "Trainiere, wie der Tutor eine Übungsaufgabe begleitet, ohne die Lösung zu früh zu verraten.",
    kriterium: "Nutzer rechnet erst selbst; Lösungskachel erscheint erst nach eigenem Ansatz oder bewusstem Aufdecken.",
    varianten: [
      {
        id: "mini-ueb-a",
        label: "Variante A (G1-Strikt: Ansatz → Impuls → Lösungskachel)",
        titel: "Erst eigener Ansatz, Hilfe nur auf Abruf",
        leitsatz: "Tutor zeigt bei Bedarf 1 kurze Theorie-Kachel zur Lücke, lässt dann links selbst ansetzen und gibt rechts nur den nächsten Impuls.",
        schritte: [
          {
            wann: "Vor Aufgabe 1a",
            wo: "Lektion links",
            tutorSagt: "„Snellius sitzt bei dir schon — nur die $90^\\circ$-Bedingung frischen wir kurz auf, dann rechnest du los.“",
            kachelAktion: "Kurz-Theorie (nur 1 Lücken-Kachel)",
            vorlageKey: "geometrie-schnitt",
          },
          {
            wann: "Nutzer stockt",
            wo: "Tutor-Chat",
            tutorSagt: "„Hilfe 1 (Impuls): Welche Gleichung verknüpft $\\theta_B$ und $\\theta_t$ direkt beim Brewster-Winkel?“",
            kachelAktion: "Noch KEINE Lösungskachel — nur gestufter Denkanstoß",
            szene: "hilfe-impuls",
          },
          {
            wann: "Ansatz steht / Aufdecken",
            wo: "Tafel rechts",
            tutorSagt: "„Sauber! Hier ist die vollständige Lösungskachel $\\theta_B = \\arctan(1{,}52) \\approx 56{,}7^\\circ$ zum Abgleich.“",
            kachelAktion: "Lösungskachel auf Tafel + G5-Update im Gehirn",
            szene: "loesung-1a",
          },
        ],
        merkmale: [
          "Schützt den Lerneffekt (kein passives Abschreiben)",
          "Lösungskachel hat eine klare, sinnvolle Rolle am Ende",
          "Spiegelt den echten G1-Gold-Kern 1:1",
        ],
      },
      {
        id: "mini-ueb-b",
        label: "Variante B (Musterlösung zuerst · Transfer auf 1b)",
        titel: "Worked Example bei 1a, dann selbst bei 1b",
        leitsatz: "Aufgabe 1a wird als kommentierte Lösungskachel Schritt für Schritt gezeigt; Aufgabe 1b rechnet der Nutzer allein.",
        schritte: [
          {
            wann: "Aufgabe 1a",
            wo: "Tafel rechts",
            tutorSagt: "„Ich zeige dir 1a ($n_1=1{,}00 \\to n_2=1{,}52$) einmal komplett als Musterlösung — markier jeden unklaren Schritt.“",
            kachelAktion: "Lösungskachel sofort Schritt 1→2→3",
            szene: "loesung-1a",
          },
          {
            wann: "Aufgabe 1b",
            wo: "Lektion links",
            tutorSagt: "„Jetzt bist du dran: Rückweg Glas ($1{,}52$) $\\to$ Luft ($1{,}00$). Welches Verhältnis steht jetzt im Tangens?“",
            kachelAktion: "Eigenes Ansatzfeld + Transfer-Check 1b",
            szene: "loesung-1b-transfer",
          },
          {
            wann: "Abschluss",
            wo: "Gehirn (G5)",
            tutorSagt: "„Transfer bei 1b geglückt: $\\tan(\\theta_B') = \\frac{1{,}00}{1{,}52}$, also $\\theta_B' \\approx 33{,}3^\\circ$. Das sitzt im G5-Stand.“",
            kachelAktion: "G5-Wachstum im Gehirn",
            szene: "g5-merksatz",
          },
        ],
        merkmale: [
          "Stark bei absoluten Einsteigern (Worked-Example-Effekt)",
          "Niedrigere Einstiegshürde bei schweren Übungsblättern",
          "Bei leichtem Stoff verschenkt 1a eine eigene Übung",
        ],
      },
    ],
  },
];

type RegieVarianteEn = {
  label: string;
  titel: string;
  leitsatz: string;
  merkmale: readonly string[];
  schritte: readonly { wann: string; tutorSagt: string; kachelAktion: string }[];
};

type RegieFallEn = {
  titel: string;
  aufgabe: string;
  kriterium: string;
  varianten: readonly [RegieVarianteEn, RegieVarianteEn];
};

const ADMIN_REGIE_FAELLE_EN: Record<string, RegieFallEn> = {
  "regie-kachel-vs-tafel": {
    titel: "When Lesson (left) vs. temporary Board (right)?",
    aufgabe: "Decide which content stays permanently in the lesson on the left and what the tutor clarifies temporarily on the right board.",
    kriterium: "Left lesson stays calm & structured; follow-ups, MCQs, and sketches don't clutter the main column.",
    varianten: [
      {
        label: "Variant A (Strictly separated · calm)",
        titel: "Lesson = Core · Board = Follow-up & Sketch",
        leitsatz: "Only permanent explainer tiles stay on the left. Every follow-up, MCQ check & scratch calculation opens on the right board.",
        schritte: [
          {
            wann: "Start column 1",
            tutorSagt: "“Look at tile 1.2 and drag $\\theta_1$ until the $p$-ray disappears.”",
            kachelAktion: "Fixed tile `geometrie-schnitt` ($\\theta_B = 56.3^\\circ$) in column 1",
          },
          {
            wann: "User hesitates / asks",
            tutorSagt: "“Quick check on the right board: what angle lies between the reflected and refracted ray?”",
            kachelAktion: "Temporary MCQ follow-up tile on board (not in lesson)",
          },
          {
            wann: "Sketch helpful?",
            tutorSagt: "“If you want to keep the sketch, move it left with `↓ Into lesson`.”",
            kachelAktion: "User actively decides whether to keep it",
          },
          {
            wann: "Column 5 done",
            tutorSagt: "“Solid! I'm linking $\\tan(\\theta_B) = \\frac{n_2}{n_1}$ into your G5 brain now.”",
            kachelAktion: "G5 synapse + overview whiteboard",
          },
        ],
        merkmale: [
          "Lesson stays like clean reference notes",
          "MCQs & spontaneous sketches disappear once resolved",
          "Clear roles for Left (permanent) vs. Right (temporary)",
        ],
      },
      {
        label: "Variant B (Everything chronological on left)",
        titel: "Every question & sketch straight into the lesson",
        leitsatz: "Follow-ups, MCQ checks, and spontaneous scratch sketches are appended directly to the bottom of the left lesson.",
        schritte: [
          {
            wann: "Start column 1",
            tutorSagt: "“Here is tile 1.2 — I'm placing a quick check on $R_p = 0$ right underneath.”",
            kachelAktion: "Explainer tile + MCQ tile right underneath on the left",
          },
          {
            wann: "User asks follow-up",
            tutorSagt: "“I'll append the scratch calculation as tile 1.3b directly in the column.”",
            kachelAktion: "New intermediate tile grows inside the main column",
          },
          {
            wann: "In between",
            tutorSagt: "“The right board stays empty unless we open a PDF.”",
            kachelAktion: "No board switch in lesson mode",
          },
          {
            wann: "Completion",
            tutorSagt: "“All 9 tiles are carried into the mind map.”",
            kachelAktion: "Full log including all intermediate questions",
          },
        ],
        merkmale: [
          "Single place (left) — no gaze shift to the board",
          "Risk: lesson grows long & noisy with many follow-ups",
          "Later review has to scroll past old MCQ checks",
        ],
      },
    ],
  },
  "regie-wann-nachfragen": {
    titel: "When does the tutor pause & ask (pacing)?",
    aufgabe: "Set the golden G1 pacing: how often does the tutor interrupt with a short active check?",
    kriterium: "No passive clicking through, yet no constant breaking of flow either.",
    varianten: [
      {
        label: "Variant A (Micro-checks every 2 tiles)",
        titel: "Active every 2 tiles + immediate correction",
        leitsatz: "At most 2 explainer tiles without activity — then 1 crisp 10-second check on the board.",
        schritte: [
          {
            wann: "Tiles 1 & 2",
            tutorSagt: "“Try the $90^\\circ$ condition on the $\\theta_1$ slider first — I won't give the formula yet.”",
            kachelAktion: "Interactive discovery (slider / circling)",
          },
          {
            wann: "After tile 2",
            tutorSagt: "“Before we derive $\\tan(\\theta_B) = \\frac{n_2}{n_1}$: one quick check on the board.”",
            kachelAktion: "1 MCQ or spot-the-error tile (Red/Green)",
          },
          {
            wann: "On mistake",
            tutorSagt: "“No problem — look closely at the dipole arrow $\\vec{p}$, I'm circling it.”",
            kachelAktion: "Tutor pointer highlights & clears the exact gap",
          },
        ],
        merkmale: [
          "Prevents illusion of competence early",
          "Every check takes under 15 seconds",
          "Aligns directly with Sweller & active recall",
        ],
      },
      {
        label: "Variant B (Flow first · check at column end)",
        titel: "Whole chapter in one go · then 3-question check",
        leitsatz: "The tutor first explains all 4 tiles of a column together and checks them in one batch afterwards.",
        schritte: [
          {
            wann: "Tiles 1–4",
            tutorSagt: "“Let's go cleanly through all of column 1 ($n_1, n_2, \\theta_B, R_p$) first so you see the big picture.”",
            kachelAktion: "All 4 tiles without interruption",
          },
          {
            wann: "End of column 1",
            tutorSagt: "“Now 3 quick questions in a row — or explain $R_p(\\theta_B)=0$ to me in Feynman mode.”",
            kachelAktion: "Bundled column check (MCQ or Feynman)",
          },
          {
            wann: "Afterwards",
            tutorSagt: "“Column 1 is solid — on to column 2.”",
            kachelAktion: "Column dot turns green",
          },
        ],
        merkmale: [
          "Smooth reading flow without interruptions",
          "Ideal for familiar topics (high prior knowledge)",
          "For new material, gaps may surface late",
        ],
      },
    ],
  },
  "minilektion-brewster": {
    titel: "Mini-lesson · Brewster's angle (full 3-step flow)",
    aufgabe: "Train a full 3-tile mini-lesson including tutor prompt, tile order, and wrap-up.",
    kriterium: "Understanding before formula (or vice versa), clear role for every tutor sentence.",
    varianten: [
      {
        label: "Variant A (Phenomenon → Board check → Derivation)",
        titel: "Discovery: See first, then check, then derive",
        leitsatz: "User experiences the 90° effect on the slider first, explains why on the board, then derives it in 3 lines.",
        schritte: [
          {
            wann: "Step 1 (30 s)",
            tutorSagt: "“Slowly drag $\\theta_1$ up. Watch when $R_p = 0\\,\\%$ — note the angle between the rays!”",
            kachelAktion: "Tile 1: `geometrie-schnitt` (interactive)",
          },
          {
            wann: "Step 2 (20 s)",
            tutorSagt: "“Reflected and refracted rays are now at $90^\\circ$. Why does only the $p$-component vanish? Tap on the board.”",
            kachelAktion: "Board MCQ ‘Why does $R_p$ drop to $0\\,\\%$?’ (Red/Green)",
          },
          {
            wann: "Step 3 (40 s)",
            tutorSagt: "“Now plug your $90^\\circ$ observation into Snell's law — in 4 steps you get $\\tan(\\theta_B) = \\frac{n_2}{n_1}$.”",
            kachelAktion: "Tile 2: `herleitung-fluss` → then G5 save",
          },
        ],
        merkmale: [
          "Strong aha moment: formula grows from own observation",
          "Tutor speaks at most 2 sentences per step",
          "Board cleanly handles the intermediate check",
        ],
      },
      {
        label: "Variant B (Target formula → Example → Simulation)",
        titel: "Exam-focused: Formula anchor first, then test",
        leitsatz: "Starts immediately with tan(θ_B) = n₂/n₁, works air→glass, then verifies on the slider.",
        schritte: [
          {
            wann: "Step 1 (25 s)",
            tutorSagt: "“Exam target is $\\tan(\\theta_B) = \\frac{n_2}{n_1}$. Look at the 4 algebraic steps from Snell's law.”",
            kachelAktion: "Tile 1: `herleitung-fluss`",
          },
          {
            wann: "Step 2 (30 s)",
            tutorSagt: "“Plug in glass $n_2 = 1.50$: $\\arctan(1.50) \\approx 56.3^\\circ$ — verify right away in the ray diagram.”",
            kachelAktion: "Tile 2: `geometrie-schnitt`",
          },
          {
            wann: "Step 3 (25 s)",
            tutorSagt: "“To wrap up: put the 4 steps in order without a formula sheet.”",
            kachelAktion: "Board check `abfrage-sortieren` → G5 save",
          },
        ],
        merkmale: [
          "Very fast before an exam (time-pressure mode)",
          "Target formula anchored in memory right away",
          "Less intuitive for brand-new topics",
        ],
      },
    ],
  },
  "minilektion-uebung-hilfe": {
    titel: "Mini-lesson · Exercise with G1 Hint Ladder & Solution Tile",
    aufgabe: "Train how the tutor guides an exercise without giving away the solution too early.",
    kriterium: "User tries first; solution tile appears only after own attempt or explicit reveal.",
    varianten: [
      {
        label: "Variant A (G1-Strict: Attempt → Impulse → Solution Tile)",
        titel: "Own attempt first, hints only on demand",
        leitsatz: "Tutor shows 1 short theory tile for a gap if needed, lets user start on the left, and gives only the next nudge on the right.",
        schritte: [
          {
            wann: "Before task 1a",
            tutorSagt: "“You already know Snell's law — we'll briefly refresh the $90^\\circ$ condition, then you start.”",
            kachelAktion: "Short theory (just 1 gap tile)",
          },
          {
            wann: "User gets stuck",
            tutorSagt: "“Hint 1 (nudge): Which equation directly links $\\theta_B$ and $\\theta_t$ at Brewster's angle?”",
            kachelAktion: "Still NO solution tile — only a staged nudge",
          },
          {
            wann: "Attempt ready / reveal",
            tutorSagt: "“Clean! Here is the full solution tile $\\theta_B = \\arctan(1.52) \\approx 56.7^\\circ$ to compare.”",
            kachelAktion: "Solution tile on board + G5 update in brain",
          },
        ],
        merkmale: [
          "Protects learning effect (no passive copying)",
          "Solution tile has a clear, meaningful role at the end",
          "Mirrors the real G1 Gold Core 1:1",
        ],
      },
      {
        label: "Variant B (Worked example first · transfer to 1b)",
        titel: "Worked example on 1a, then solo on 1b",
        leitsatz: "Task 1a is shown step by step as an annotated solution tile; user solves task 1b solo.",
        schritte: [
          {
            wann: "Task 1a",
            tutorSagt: "“I'll walk through 1a ($n_1=1.00 \\to n_2=1.52$) as a worked example — flag any unclear step.”",
            kachelAktion: "Solution tile immediately step 1→2→3",
          },
          {
            wann: "Task 1b",
            tutorSagt: "“Your turn: reverse path glass ($1.52$) $\\to$ air ($1.00$). What ratio goes into the tangent now?”",
            kachelAktion: "Own attempt field + transfer check 1b",
          },
          {
            wann: "Completion",
            tutorSagt: "“Transfer on 1b succeeded: $\\tan(\\theta_B') = \\frac{1.00}{1.52}$, so $\\theta_B' \\approx 33.3^\\circ$. Saved in G5.”",
            kachelAktion: "G5 growth in brain",
          },
        ],
        merkmale: [
          "Strong for absolute beginners (worked-example effect)",
          "Lower entry barrier on tough problem sets",
          "On easy material, 1a gives away a practice chance",
        ],
      },
    ],
  },
};

export function lokalisiereAdminRegieFall(fall: AdminRegieFall, sprache: AppSprache): AdminRegieFall {
  if (sprache !== "en") return fall;
  const en = ADMIN_REGIE_FAELLE_EN[fall.key];
  if (!en) return fall;
  return {
    ...fall,
    titel: en.titel,
    aufgabe: en.aufgabe,
    kriterium: en.kriterium,
    varianten: [
      {
        ...fall.varianten[0],
        label: en.varianten[0].label,
        titel: en.varianten[0].titel,
        leitsatz: en.varianten[0].leitsatz,
        merkmale: en.varianten[0].merkmale,
        schritte: fall.varianten[0].schritte.map((s, i) => ({ ...s, ...(en.varianten[0].schritte[i] ?? {}) })),
      },
      {
        ...fall.varianten[1],
        label: en.varianten[1].label,
        titel: en.varianten[1].titel,
        leitsatz: en.varianten[1].leitsatz,
        merkmale: en.varianten[1].merkmale,
        schritte: fall.varianten[1].schritte.map((s, i) => ({ ...s, ...(en.varianten[1].schritte[i] ?? {}) })),
      },
    ],
  };
}
