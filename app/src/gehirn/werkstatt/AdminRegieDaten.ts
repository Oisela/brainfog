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
