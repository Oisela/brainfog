import { leseAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { geruestAlsText } from "./vorlagenGeruest";

export type Ebene = "gold" | "modus" | "fach" | "persoenlich" | "modell";
export type Modus = "alle" | "lektion" | "uebung" | "vorlesung" | "zwischenfrage";
export type BausteinTyp = "regel" | "denkschritt" | "beispiel_gut" | "beispiel_schlecht";
export type ModellId =
  | "alle"
  | "claude"
  | "claude-sonnet"
  | "claude-opus"
  | "gemini"
  | "gemini-flash"
  | "gemini-pro"
  | "gpt";
export type TiefeWahl = "auto" | "knapp" | "standard" | "ausfuehrlich";
export type SkriptumWahl = "auto" | "unter" | "genau" | "ueber";
export type RedemengeWahl = "knapp" | "normal" | "ausfuehrlich";
export type FuehrungsGrad = "worked_example" | "fading" | "kompakt";

export interface GedaechtnisInfo {
  id: "G1" | "G2" | "G3" | "G4" | "G5" | "G6";
  name: string;
  kurz: string;
  /** Plain-German everyday summary: what exact behavior or knowledge lives here? */
  alltagKurz: string;
  /** Where the user or admin trains, edits, or inspects this memory. */
  woTrainieren: string;
  ort: string;
  updateVerhalten: "app_release" | "vault_bleibt" | "logs_gerechnet";
  cxBezug: string;
  beschreibung: string;
  beispielEintraege: string[];
  budgetHinweis: string;
}

export interface ZugriffsZeile {
  akteur: string;
  rolle: string;
  G1: string;
  G2: string;
  G3: string;
  G4: string;
  G5: string;
  G6: string;
}

export interface DeltaBaustein {
  id: string;
  ebene: Ebene;
  modus: Modus;
  fach: string | null;
  modell: ModellId;
  typ: BausteinTyp;
  titel: string;
  text: string;
  hilfreich: number;
  geschadet: number;
  aktiv: boolean;
  quelle: string;
  forschung?: string;
  erstellt: string;
}

export const VORLAGE_GRUPPEN = [
  "Funktionen & Änderung",
  "Raum, Felder & Vektoren",
  "Wellen, Phase & Komplexes",
  "Geometrie & Strahlen",
  "Herleitung & Struktur",
  "Energie & Zustände",
  "3D & Simulation",
  "Abfrage & Überprüfen",
] as const;

export interface VorlageGrundtyp {
  key: string;
  titel: string;
  gruppe: (typeof VORLAGE_GRUPPEN)[number];
  /** Wachsende Untertypen innerhalb dieses Grundtyps (z. B. Bloch-Kugel, Poincaré-Kugel) */
  untertypen?: readonly string[];
  skizze: string;
  wann: string;
  stichwoerter: string[];
  kopplung: string;
  reglerMax: number;
  prinzipien: string[];
  probeQuote: number;
  feedbackGut: number;
  adminKalibriert: boolean;
  beispielAuftrag: string;
}

export interface CortexThemaStand {
  id: string;
  fachId: string;
  fachName: string;
  titel: string;
  pruefungsrelevanz: "hoch" | "mittel" | "niedrig";
  altpruefungenText: string;
  hauptskript: string;
  pruefer: string;
  hilfsmittel: string;
  langzeit: {
    sitzt: string[];
    nachfragen: string[];
    fehlt: string[];
    wasWirkt: string;
    wirktKacheln: string[];
  };
  kurzzeit7Tage: {
    letzteEinheit: string;
    geradeGeuebt: string[];
    nachgeprueftSitzt: string[];
    nachgeprueftFehlt: string[];
    beobachtet: string[];
  };
  haenger: { text: string; vorlageKey: string; anzahl: number }[];
  ursache: string | null;
  kuerzenStreichen: string[];
}

export interface DiffVorschlag {
  id: string;
  aktion: "neu" | "schaerfen" | "zaehler" | "zusammenlegen";
  zielEbene: Ebene;
  zielFach: string | null;
  zielModus: Modus;
  zielModell: ModellId;
  quelle: string;
  reflectorGedanke: string;
  altText: string | null;
  neuTitel: string;
  neuText: string;
  zielBausteinId?: string;
  budgetEffekt: string;
  status: "offen" | "uebernommen" | "verworfen";
  zeit: string;
}

export interface ReflectorEintrag {
  id: string;
  zeit: string;
  ausloeser: string;
  phase: "Reflector" | "Curator";
  gedanke: string;
  ergebnis: string;
  aktion: "neu" | "schaerfen" | "zaehler" | "abgeloest" | "verworfen";
  rueckgaengigMoeglich: boolean;
}

export interface AbVariante {
  id: string;
  label: string;
  titel: string;
  skizze: string;
  formel: string;
  reglerHinweis: string;
  merkmale: string[];
  sprecherSatz?: string;
  schrittLabels?: string[];
  istSchlechtBeispiel?: boolean;
}

export type VerstaendnisStatus = "geloest" | "teilweise" | "nicht_geloest";

export interface AbLueckeTag {
  readonly id: string;
  readonly de: string;
  readonly en: string;
}

export const AB_LUECKEN_TAGS: readonly AbLueckeTag[] = [
  { id: "rechenbruecke_fehlt", de: "Rechenbrücke fehlt", en: "Calculation bridge missing" },
  { id: "symbol_ungenutzt", de: "Symbol ungenutzt", en: "Unused symbol" },
  { id: "zu_viel_text", de: "Zu viel Text", en: "Too much text" },
  { id: "grafik_unklar", de: "Grafik unklar", en: "Graphic unclear" },
];

export type AbTestArt = "kachel" | "hinweis" | "tempo";
export type HinweisUrteil = "hilft_selbst" | "zu_vage" | "spoiler";
export type TempoUrteil = "genau_richtig" | "zu_einfach" | "zu_steil" | "rechenbruecke_fehlt";
export type MiniTestUrteil = HinweisUrteil | TempoUrteil;

export interface MiniTestFall {
  readonly id: string;
  readonly fach: string;
  readonly aufgabe: string;
  readonly tutorText: string;
}

export interface AbAdminFall {
  id: string;
  vorlageKey: string;
  titel: string;
  aufgabe: string;
  prueffrage: string;
  kriterium: string;
  runden: AbVariante[][];
}

export interface AbIndividuellFall {
  id: string;
  thema: string;
  fach: string;
  ausloeser: string;
  frage: string;
  prueffrage: string;
  regelBeiA: { titel: string; text: string; modus: Modus; fach: string | null };
  regelBeiB: { titel: string; text: string; modus: Modus; fach: string | null };
  runden: [AbVariante, AbVariante][];
}

export const GEDAECHTNISSE: readonly GedaechtnisInfo[] = [
  {
    id: "G1",
    name: "Haupt-Brain / Gold-Kern (Regie: Wann · Wo · Wie)",
    kurz: "Ablauf-Regeln & Didaktik für alle",
    alltagKurz:
      "Hier steht, WANN, WO und WIE der Tutor handelt: z. B. erst deinen Ansatz fordern statt vorrechnen, wann etwas in die Lektion links vs. auf die temporäre Tafel rechts gehört, wann er nachfragt und wie die 5-Fragen-Denkschleife läuft.",
    woTrainieren: "Tutor-Werkstatt → Admin-Verständnistest → „Wann / Wo / Wie (G1-Regie)“ & „Minilektionen (G1+G2)“ sowie Playbook (Gold-Kern).",
    ort: "App-Code (crates/lern-core/src/skills/)",
    updateVerhalten: "app_release",
    cxBezug: "CX3 Schicht 1 (HAUPT_BRAIN_MODULE)",
    beschreibung:
      "Zentrale Lern- und Regie-Regeln („Eigener Versuch zuerst“, Hilfeleiter, Lektion links vs. Tafel rechts), die 5-Fragen-Denkschleife vor jedem Block (Pedagogical CoT) und die Grund-Werkzeugverträge. Nie vom laufenden Tutor überschreibbar.",
    beispielEintraege: [
      "Regie: Erst Ansatz fordern, Hilfeleiter 1→3, Lösung erst nach eigenem Versuch",
      "Ort: Lektion links = bleibender Kern · Tafel rechts = temporäre Nachfrage / MC / Skizze",
      "5-Fragen-Check: Diagnose → Cortex-Stufe → Darstellung → Mini-Zug → Aktivierungs-Frage",
    ],
    budgetHinweis: "Fest im App-Release (~950 Token komprimiert je Lage)",
  },
  {
    id: "G2",
    name: "Vorlagen-Katalog (Tafeln: Simulation, Mathe & Checks)",
    kurz: "25+ Grundmuster (Bild, Formel, Herleitung, Abfrage)",
    alltagKurz:
      "Hier steckt, WIE einzelne Tafeln/Kacheln aufgebaut sind — sowohl interaktive Simulationen, gekoppelte Formel+Graph-Tafeln (Formel links ↔ Kurve rechts), reine Mathe-Herleitungen (Term-Übergänge) als auch aktive Abfragen.",
    woTrainieren: "Tutor-Werkstatt → Admin-Verständnistest → „Einzel-Kacheln (G2)“ & Vorlagen-Katalog.",
    ort: "App-Code + bewährte Vault-Kacheln",
    updateVerhalten: "app_release",
    cxBezug: "Erweitert erklaer/vorlagen.rs (Top-3-Router statt alle im Prompt)",
    beschreibung:
      "Statt alle HTML-Vorlagen in den Prompt zu kippen (~30 KB), wählt der Rust-Kern deterministisch die Top 3 nach Stichwort, Kategorie und Erfolgsquote. Pro Kachel trägt 1 klares Muster 1 Gedanken (z. B. erst Funktion+Formel gekoppelt, dann nächste Kachel Herleitung).",
    beispielEintraege: [
      "Funktion + Formel gekoppelt (f(x) ↔ Parameter-Regler ↔ Kurve in einer Kachel)",
      "Herleitung-Fluss (reine Mathematik: Zielformel oben + Term-Farbbrücken + Warum-Spalte)",
      "Strahlengang / 3D-Bloch-Kugel (Simulation + Direktbeschriftung) & Abfragen (Sortieren, Fehler finden)",
    ],
    budgetHinweis: "Katalog-Index ~350 Token · 1 geladene Vorlage ~1.100 Token",
  },
  {
    id: "G3",
    name: "Globales Nutzer-Gedächtnis (Dein persönlicher Stil)",
    kurz: "Wie DU persönlich am besten verstehst (alle Fächer)",
    alltagKurz:
      "Hier steht NUR, wie DU persönlich am schnellsten verstehst (über alle Fächer hinweg) — z. B. „bei mir erst konkretes Beispiel, dann allgemeine Formel“ oder „max. 2 Regler“. Bleibt bei App-Updates in deinem Vault erhalten.",
    woTrainieren: "Tutor-Werkstatt → Persönlicher Verständnistest · automatisch über Reflector/Curator (+ 1-Klick-Undo) · Playbook (Persönlich).",
    ort: "Vault: erfahrungen/*.jsonl (global) + profil/",
    updateVerhalten: "vault_bleibt",
    cxBezug: "CX3 Schicht 2 global (max. 15 aktive Regeln)",
    beschreibung:
      "Fachübergreifende Delta-Bausteine zu deinem Lernstil (aus persönlichem Verständnistest & Feedback). 80 % modellübergreifend; max. 3–5 winzige Bausteine für echte Modell-Eigenheiten (z. B. Gemini kürzer, Claude Schritte bündeln).",
    beispielEintraege: [
      "Erst Intuition + Skizze, dann formale Herleitung",
      "Max. 2 Regler pro Kachel, immer Vorhersage vor dem Schieben",
      "[Modell: Gemini] Kachel-Sätze unter 140 Zeichen halten",
    ],
    budgetHinweis: "Max. 15 aktive Bausteine (~420 Token), 1-Klick-Reset",
  },
  {
    id: "G4",
    name: "Fach-/Cortex-Gedächtnis (1 konkretes Fach)",
    kurz: "Skriptum-Notation, Prüfer, Hilfsmittel, Altprüfungen",
    alltagKurz:
      "Alles, was NUR für ein einzelnes Fach gilt (z. B. Optik oder Analysis III): welches Skript die Notation vorgibt, was in Altprüfungen drankam, welche Hilfsmittel erlaubt sind und fachspezifische Stolpersteine.",
    woTrainieren: "Cortex-Seite (Onboarding & Fach-Einstellungen) · Playbook (Fach-Cortex) · automatisch nach Fach-Feedback.",
    ort: "Vault: cortexe/*.md, lernregeln/*.jsonl, erfahrungen/ (pro Cortex)",
    updateVerhalten: "vault_bleibt",
    cxBezug: "CX1 (lernregeln/ + Onboarding) & CX3 (Pro-Cortex-Erfahrungen)",
    beschreibung:
      "Alles, was nur für ein konkretes Fach zählt: Hauptskriptum-Notation, Prüfer, Hilfsmittel, gewichtete Altprüfungen, dauerhafte Fach-Lernregeln und fachspezifische Erfahrungen.",
    beispielEintraege: [
      "Optik: Winkel immer im Bogenmaß (π), Strahlen und Normale farblich trennen",
      "Analysis III: Analysis3-Skript.pdf ist Notation-Anker; Polstellen immer einzeichnen",
      "T3 / QM: Ohne Formelsammlung → Kernformeln abfragen, Dirac-Notation",
    ],
    budgetHinweis: "Max. 15 Bausteine je Cortex (~380 Token nur fürs aktive Fach)",
  },
  {
    id: "G5",
    name: "Dynamischer Themen-Stand (Was du kannst & wo es hakt)",
    kurz: "Langzeit + 7-Tage-Kurzzeit + Hänger (live berechnet)",
    alltagKurz:
      "Dein aktueller Wissensstand je Thema: Was sitzt schon sicher (darf der Tutor kürzen/streichen!), was hast du in den letzten 7 Tagen geübt und wo hattest du Hänger. Wird live aus deinen Sitzungen & Messen-Checks berechnet.",
    woTrainieren: "Automatisch durch Messen (MC & Feynman), Lektionen & Übungen — einsehbar im 3D-Gehirn & Live-Assembler.",
    ort: "Berechnet aus sitzungen/*.jsonl (nie doppelt gespeichert)",
    updateVerhalten: "logs_gerechnet",
    cxBezug: "CX2 cortex_frage(thema) + KW8/KW9/KW13",
    beschreibung:
      "Schnelle Abfrage je Thema: Was sitzt langfristig, was wurde in den letzten 7 Tagen geübt oder in vb_messung nachgeprüft, wo gab es Hänger + Ursachen, und was darf gekürzt/gestrichen werden.",
    beispielEintraege: [
      "Führungs-Grad automatisch aus Stand (Worked Example / Fading / Kompakt)",
      "Kürzen/Streichen: Snellius sitzt → direkt zum Brewster-Winkel",
      "Hänger (3×): Residuensatz-Vorzeichen bei negativer Orientierung",
    ],
    budgetHinweis: "Kompakter Zettel < 2 KB (~450 Token) je aktivem Thema",
  },
  {
    id: "G6",
    name: "Pflege- & Trainings-Log (Verlauf & 1-Klick-Undo)",
    kurz: "Reflector, Curator, Diffs & Verständnis-Test-Verlauf (0 Chat-Token)",
    alltagKurz:
      "Das reine Protokoll im Hintergrund: Welche Änderungen Reflector & Curator vorgeschlagen oder angewendet haben, deine Verständnis-Test-Entscheidungen und 1-Klick-Rückgängig. Verbraucht 0 Token im Tutor-Gespräch!",
    woTrainieren: "Gehirn → Curator & Rückfragen (Alltag) · Tutor-Werkstatt → Curator-Test.",
    ort: "Vault: Append-Only-Logs (pflege/ & training/)",
    updateVerhalten: "vault_bleibt",
    cxBezug: "Neu (ACE-Schleife + Verständnis-Test)",
    beschreibung:
      "Macht das Lernen des Tutors transparent und rückgängig machbar: jeder Lauf des Hintergrund-Reflectors, jeder Diff-Vorschlag, jede Verständnis-Test-Entscheidung mit Confidence-Wert und jeder Reset-Punkt.",
    beispielEintraege: [
      "Curator-Diff #14: +1 Regel in Optik aus 2× Kachel-Feedback",
      "Admin-Verständnistest: Vorlage ‚komplexe-ebene‘ nach Runde 2 (92 % Confidence) kalibriert",
      "Snapshot v4 gespeichert (1-Klick-Reset)",
    ],
    budgetHinweis: "Geht NICHT in den Tutor-Prompt (0 Token im Gespräch!)",
  },
];

export const ZUGRIFFS_MATRIX: readonly ZugriffsZeile[] = [
  {
    akteur: "Laufender Tutor",
    rolle: "Generator (Gespräch / Übung)",
    G1: "Lesen (Briefing)",
    G2: "Top 3 anfragen",
    G3: "Lesen (gefiltert)",
    G4: "Lesen (nur aktives Fach)",
    G5: "cortex_frage(thema)",
    G6: "Nur Feedback anhängen",
  },
  {
    akteur: "Vorbereitungs-Tutor",
    rolle: "Generator (Lektion / Kacheln)",
    G1: "Lesen (Briefing)",
    G2: "Top 3 + 1 Vorlage laden",
    G3: "Lesen (gefiltert)",
    G4: "Lesen (voll fürs Fach)",
    G5: "Lesen (alle Plan-Themen)",
    G6: "Probe-Befunde loggen",
  },
  {
    akteur: "Reflector & Curator",
    rolle: "Hintergrund-KI (wie Baumodell)",
    G1: "Lesen (Kern-Schutz)",
    G2: "Erfolgsquote lesen",
    G3: "Delta-Diff vorschlagen",
    G4: "Delta-Diff vorschlagen",
    G5: "Logs & Hänger lesen",
    G6: "Protokoll + Diff schreiben",
  },
  {
    akteur: "Nutzer (du im Alltag)",
    rolle: "Steuerung & Persönlicher Verständnistest",
    G1: "Lesen",
    G2: "Galerie & Favoriten",
    G3: "Editieren / Diff / Reset",
    G4: "Editieren / Diff / Reset",
    G5: "Einsehen & prüfen",
    G6: "Diff annehmen / Rollback",
  },
  {
    akteur: "Admin (Entwicklermodus)",
    rolle: "Standard-Verständnistest & App-Update",
    G1: "Editieren (Repo)",
    G2: "Admin-Verständnistest → Standard",
    G3: "Im Test-Vault testen",
    G4: "Im Test-Vault testen",
    G5: "Simulieren",
    G6: "Export für Release",
  },
];

export const FAECHER_THEMEN: readonly CortexThemaStand[] = [
  {
    id: "optik-brewster",
    fachId: "optik",
    fachName: "Optik",
    titel: "Brewster-Winkel & Polarisation durch Reflexion",
    pruefungsrelevanz: "hoch",
    altpruefungenText: "kam in 4 von 5 Altprüfungen vor (meist Herleitung + Skizze)",
    hauptskript: "Optik-Skript.pdf (S. 41–48)",
    pruefer: "Prof. Lindner",
    hilfsmittel: "Taschenrechner, keine Formelsammlung",
    langzeit: {
      sitzt: ["Snellius-Brechungsgesetz", "Transversalität von EM-Wellen"],
      nachfragen: ["Fresnel-Gleichungen (p- vs. s-Polarisation)", "Dipol-Abstrahlcharakteristik"],
      fehlt: ["Phasensprung bei Reflexion am optisch dichteren Medium"],
      wasWirkt: "Strahlengang-Skizze mit 90°-Winkel zwischen reflektiertem und gebrochenem Strahl",
      wirktKacheln: ["Kachel #12: Polarisations-Dipol (Optik, 4. 12.)", "Kachel #08: Strahlengang Grenzfläche"],
    },
    kurzzeit7Tage: {
      letzteEinheit: "vor 2 Tagen (Optik Blatt 9, Aufgabe 1b)",
      geradeGeuebt: ["Brewster-Bedingung tan(θ_B) = n₂/n₁"],
      nachgeprueftSitzt: ["Snellius-Anwendung"],
      nachgeprueftFehlt: ["Warum verschwindet nur die p-Komponente?"],
      beobachtet: ["Verwechselt p- und s-Ebene, wenn Einfallsebene nicht markiert ist."],
    },
    haenger: [
      { text: "p- vs. s-Polarisation an Grenzfläche verwechselt", vorlageKey: "geometrie-schnitt", anzahl: 2 },
      { text: "Vorzeichen / Phasensprung bei n₁ < n₂ unklar", vorlageKey: "herleitung-fluss", anzahl: 3 },
    ],
    ursache: "Voraussetzung ‚Dipol strahlt nicht entlang seiner Schwingungsachse‘ war nur als Text da, nie als Bild.",
    kuerzenStreichen: ["Snellius-Herleitung überspringen (sitzt langfristig + vor 2 Tagen bestätigt)"],
  },
  {
    id: "ana3-residuensatz",
    fachId: "analysis-3",
    fachName: "Analysis III",
    titel: "Kurvenintegrale, Polstellen & Residuensatz",
    pruefungsrelevanz: "hoch",
    altpruefungenText: "kam in 5 von 5 Altprüfungen vor (Pflichtaufgabe)",
    hauptskript: "Analysis3-Skript.pdf (S. 9–26)",
    pruefer: "Prof. Brandt",
    hilfsmittel: "1 A4 Cheat Sheet (beidseitig)",
    langzeit: {
      sitzt: ["Cauchy-Riemann-Gleichungen", "Parameterdarstellung von Kurven"],
      nachfragen: ["Laurent-Reihe um isolierte Singularitäten"],
      fehlt: ["Residuensatz bei Polen höherer Ordnung", "Jordan-Lemma-Abschätzung"],
      wasWirkt: "Komplexe Ebene mit farbiger Kontur + markierten Polstellen drinnen vs. draußen",
      wirktKacheln: ["Kachel #19: Kontur um z₀ = i (Analysis III, 6. 12.)"],
    },
    kurzzeit7Tage: {
      letzteEinheit: "gestern (Kapitel 1.6–1.8 Lektion)",
      geradeGeuebt: ["Cauchy-Integralsatz für einfach zusammenhängende Gebiete"],
      nachgeprueftSitzt: ["Holomorphie-Test"],
      nachgeprueftFehlt: ["Polordnung direkt aus Nenner ablesen"],
      beobachtet: ["Bei negativer Orientierung fehlt oft das Minuszeichen im 2πi-Faktor."],
    },
    haenger: [
      { text: "Herleitung von Pol 2. Ordnung zu schnell abgespult", vorlageKey: "herleitung-fluss", anzahl: 3 },
      { text: "Kontur-Orientierung im Halbkreis übersehen", vorlageKey: "komplexe-ebene", anzahl: 2 },
    ],
    ursache: "Umlaufsinn war in der Skizze ohne Pfeilspitze eingezeichnet.",
    kuerzenStreichen: ["Definition komplexe Differenzierbarkeit kurz halten (sitzt)"],
  },
  {
    id: "qm-potentialtopf",
    fachId: "qm",
    fachName: "Theoretische Physik III (QM)",
    titel: "Unendlicher & endlicher Potentialtopf, Tunneleffekt",
    pruefungsrelevanz: "mittel",
    altpruefungenText: "kam in 3 von 6 Altprüfungen vor (Rechen- + Verständnisfrage)",
    hauptskript: "QM-Skript.pdf (S. 34–52)",
    pruefer: "Prof. Weber",
    hilfsmittel: "Keine Hilfsmittel erlaubt",
    langzeit: {
      sitzt: ["Stationäre Schrödinger-Gleichung", "Unendlicher Topf E_n ∝ n²", "Normierung"],
      nachfragen: ["Stetigkeitsbedingungen an der Potentialstufe (ψ und ψ')"],
      fehlt: ["Exponentieller Abfall κ im verbotenen Bereich"],
      wasWirkt: "Potentialtopf V(x) mit live eingeblendeten Niveaus E_n und Krümmung von ψ(x)",
      wirktKacheln: ["Kachel #24: Krümmung ↔ E − V(x)"],
    },
    kurzzeit7Tage: {
      letzteEinheit: "vor 5 Tagen (T3 Blatt 4)",
      geradeGeuebt: ["Randbedingungen ψ(0) = ψ(L) = 0"],
      nachgeprueftSitzt: ["Knotenzahl des n-ten Zustands"],
      nachgeprueftFehlt: [],
      beobachtet: ["Kommt mit kompaktem Tempo gut klar, solange die 4 Randgleichungen sauber nummeriert sind."],
    },
    haenger: [],
    ursache: null,
    kuerzenStreichen: [
      "Unendlicher Topf nur 1 Erinnerungs-Satz (sitzt komplett)",
      "Normierungsintegral nicht vorrechnen",
    ],
  },
];

export const BEISPIEL_WUENSCHE: Record<string, string> = {
  "optik-brewster": "Erkläre den Brewster-Winkel an der Grenzfläche mit Polarisation und Herleitung von tan(θ_B)",
  "ana3-residuensatz": "Zeige mir den Residuensatz am Pol 2. Ordnung mit Konturintegral in der komplexen Ebene",
  "qm-potentialtopf": "Vergleiche unendlichen und endlichen Potentialtopf mit Wellenfunktion ψ(x) und Tunneleffekt",
};

export const INITIAL_BAUSTEINE: DeltaBaustein[] = [
  {
    id: "g-cot-5",
    ebene: "gold",
    modus: "alle",
    fach: null,
    modell: "alle",
    typ: "denkschritt",
    titel: "5-Fragen-Denkschleife vor jedem Block",
    text: "Vor dem Zeichnen still klären: (1) Welcher eine Gedanke/Fehlvorstellung fehlt? (2) Cortex-Führungsgrad? (3) Welche zwei Darstellungen koppeln? (4) Ein geschlossener Mini-Zug (Cognitive Load)? (5) Welche konstruktive Frage?",
    hilfreich: 18,
    geschadet: 0,
    aktiv: true,
    quelle: "App-Kern (Gold-Standard)",
    forschung: "Macina 2025 (MathTutorBench) · Maurya 2025 (MRBench)",
    erstellt: "Standard",
  },
  {
    id: "g-versuch",
    ebene: "gold",
    modus: "uebung",
    fach: null,
    modell: "alle",
    typ: "regel",
    titel: "Eigener Versuch zuerst & Hilfeleiter",
    text: "Keine Lösung vor einem eigenen Versuch oder „Weiß ich nicht“. Hilfe immer gestuft (Anstoß → Hinweis → Teilschritt → Lösung), außer bei explizitem Wort „Zeitdruck“.",
    hilfreich: 24,
    geschadet: 0,
    aktiv: true,
    quelle: "App-Kern (Gold-Standard)",
    forschung: "Bastani 2025 (PNAS) · Kestin 2025 (Harvard Scientific Reports)",
    erstellt: "Standard",
  },
  {
    id: "g-spatial",
    ebene: "gold",
    modus: "alle",
    fach: null,
    modell: "alle",
    typ: "regel",
    titel: "Spatial & Temporal Contiguity",
    text: "Beschriftungen und Formelsymbole direkt an Kurve/Pfeil setzen, nie in eine getrennte Legende. Gesprochener Satz und `zeige`-Markierung laufen synchron; Vergangenes bleibt stehen.",
    hilfreich: 15,
    geschadet: 0,
    aktiv: true,
    quelle: "App-Kern (Gold-Standard)",
    forschung: "Mayer (CTML) · Tversky · Sweller (Transient Information)",
    erstellt: "Standard",
  },
  {
    id: "m-lektion-vorhersage",
    ebene: "modus",
    modus: "lektion",
    fach: null,
    modell: "alle",
    typ: "beispiel_gut",
    titel: "Vorhersage vor dem Regler (ICAP Konstruktiv)",
    text: "GUT: Erst fragen „Was passiert mit der Bildweite, wenn g Richtung f wandert?“ (`halt: true`), dann den Regler freigeben. SCHLECHT: Regler zeigen und sofort selbst die Lösung ansagen.",
    hilfreich: 9,
    geschadet: 0,
    aktiv: true,
    quelle: "Admin-Verständnistest Runde 3",
    forschung: "Chi 2009 (ICAP) · PhET Implicit Scaffolding",
    erstellt: "08.12.",
  },
  {
    id: "m-vorlesung-marker",
    ebene: "modus",
    modus: "vorlesung",
    fach: null,
    modell: "alle",
    typ: "denkschritt",
    titel: "Vorlesungs-Marker sauber abarbeiten",
    text: "Ablauf: `vorlesung_stand` → Startkachel unverändert → nur die 2 Minuten um den offenen Marker lesen → Erklärung in die große Abschnittskachel → Kontrollfrage → erst nach OK mit `marker_erledigen` abhaken.",
    hilfreich: 6,
    geschadet: 0,
    aktiv: true,
    quelle: "Gold-Spur Vorlesung",
    forschung: "VanLehn 2011 (Step-Based ITS)",
    erstellt: "07.12.",
  },
  {
    id: "f-optik-bogenmass",
    ebene: "fach",
    modus: "alle",
    fach: "optik",
    modell: "alle",
    typ: "regel",
    titel: "Optik: Bogenmaß & Einfallsebene farbig",
    text: "Winkel und Phasen immer als Vielfache von π (Bogenmaß), nie nur Grad. Bei Grenzflächen Einfallslot gestrichelt grau, einfallenden/reflektierten Strahl in Akzentfarbe, p-/s-Polarisation als Pfeil vs. Punkt-Kreis.",
    hilfreich: 7,
    geschadet: 0,
    aktiv: true,
    quelle: "CX1 Cortex-Lernregel (Optik)",
    erstellt: "06.12.",
  },
  {
    id: "f-ana3-polstellen",
    ebene: "fach",
    modus: "alle",
    fach: "analysis-3",
    modell: "alle",
    typ: "regel",
    titel: "Analysis III: Umlaufsinn & Polstellen-Kreuz",
    text: "In der komplexen Ebene jede Polstelle als deutliches × mit Ordnung markieren, Kontur immer mit klarem Richtungspfeil (positiv = gegen Uhrzeiger) und Innengebiet leicht schattieren.",
    hilfreich: 5,
    geschadet: 0,
    aktiv: true,
    quelle: "Curator-Diff #11 (Analysis III)",
    erstellt: "09.12.",
  },
  {
    id: "f-qm-dirac",
    ebene: "fach",
    modus: "alle",
    fach: "qm",
    modell: "alle",
    typ: "regel",
    titel: "QM: Krümmung mit Energie-Potential koppeln",
    text: "Bei Wellenfunktionen ψ(x) immer V(x) und Energieniveau E gemeinsam im selben Diagramm zeichnen, klassisch verbotene Zonen markieren und Notation wie im T3-Skript (Dirac-Kets |n⟩).",
    hilfreich: 4,
    geschadet: 0,
    aktiv: true,
    quelle: "CX1 Cortex-Lernregel (QM)",
    erstellt: "08.12.",
  },
  {
    id: "p-grosse-kachel",
    ebene: "persoenlich",
    modus: "lektion",
    fach: null,
    modell: "alle",
    typ: "regel",
    titel: "Ein ganzer Abschnitt pro Kachel, erst Bild dann Formel",
    text: "Lieber eine ruhige, vollständige Kachel für den Abschnitt statt 4 zerstückelte Mini-Schritte. Immer zuerst die visuelle Intuition/Skizze, danach erst die kompakte Formel daneben.",
    hilfreich: 11,
    geschadet: 1,
    aktiv: true,
    quelle: "Persönlicher Verständnistest + Feedback 06.12.",
    forschung: "Ainsworth (DeFT: Constraint-Funktion)",
    erstellt: "06.12.",
  },
  {
    id: "p-max-regler",
    ebene: "persoenlich",
    modus: "alle",
    fach: null,
    modell: "alle",
    typ: "regel",
    titel: "Höchstens 2 Regler, klare Einheiten",
    text: "Nicht mehr als 2 Regler gleichzeitig in einer Kachel. Jeder Regler trägt Symbol, kurzen Namen und Einheit — sonst lenkt es vom Kern ab.",
    hilfreich: 6,
    geschadet: 0,
    aktiv: true,
    quelle: "Kachel-Feedback-Knopf",
    forschung: "PhET (Productive Constraints)",
    erstellt: "08.12.",
  },
  {
    id: "p-herleitung-ziel",
    ebene: "persoenlich",
    modus: "alle",
    fach: null,
    modell: "alle",
    typ: "beispiel_gut",
    titel: "Herleitungen: Zielformel oben als Anker",
    text: "Bei mehrstufigen Umformungen zuerst das Ziel in einer Zeile oben zeigen („Wohin wir wollen“), dann max. 4 Hauptschritte mit kurzem „Warum“ rechts daneben.",
    hilfreich: 4,
    geschadet: 0,
    aktiv: true,
    quelle: "Persönlicher Verständnistest",
    erstellt: "09.12.",
  },
  {
    id: "mod-gemini-kurz",
    ebene: "modell",
    modus: "alle",
    fach: null,
    modell: "gemini",
    typ: "regel",
    titel: "[Gemini] Kachel-Texte knapper fassen",
    text: "Gemini neigt zu ausführlichen Nebensätzen in Kacheln: Sätze im Drehbuch strikt unter 150 Zeichen halten und Formeln nicht doppelt im Fließtext wiederholen.",
    hilfreich: 3,
    geschadet: 0,
    aktiv: true,
    quelle: "Reflector-Analyse (Modell-Zusatz)",
    erstellt: "09.12.",
  },
  {
    id: "mod-claude-buendeln",
    ebene: "modell",
    modus: "lektion",
    fach: null,
    modell: "claude",
    typ: "regel",
    titel: "[Claude] Kleinschritte bündeln",
    text: "Claude zerlegt manchmal einfache Umformungen in zu viele Einzelschritte: triviale Algebra-Schritte in einem Schritt zusammenfassen, wenn das Thema auf „Fading“ oder „Kompakt“ steht.",
    hilfreich: 5,
    geschadet: 0,
    aktiv: true,
    quelle: "Reflector-Analyse (Modell-Zusatz)",
    erstellt: "09.12.",
  },
];

export const VORLAGEN_KATALOG: readonly VorlageGrundtyp[] = [
  {
    key: "funktion-regler",
    titel: "Funktion mit Reglern",
    gruppe: "Funktionen & Änderung",
    skizze: "funktion",
    wann: "Abhängigkeiten, Skalierung, Parameter-Einfluss auf Kurven f(x)",
    stichwoerter: [
      "funktion",
      "graph",
      "parameter",
      "skalierung",
      "kurve",
      "amplitude",
      "frequenz",
      "grenzfall",
      "thermodynamik",
      "isotherm",
      "adiabat",
      "zustandsgleichung",
      "wirkungsgrad",
      "entropie",
      "enthalpie",
    ],
    kopplung: "Kurve f(x) ↔ Formel mit hervorgehobenem Parameter ↔ 1–2 Regler",
    reglerMax: 2,
    prinzipien: ["Spatial Contiguity", "DeFT: Complementarity", "PhET: 1–2 Regler"],
    probeQuote: 96,
    feedbackGut: 91,
    adminKalibriert: true,
    beispielAuftrag: "Zeig mir, wie sich Amplitude und Dämpfung einer gedämpften Schwingung auswirken.",
  },
  {
    key: "ableitung-integral",
    titel: "Ableitung & Integral gekoppelt",
    gruppe: "Funktionen & Änderung",
    skizze: "integral",
    wann: "Tangente/Steigung oder orientierte Fläche unter einer Kurve visuell koppeln",
    stichwoerter: [
      "integral",
      "ableitung",
      "flaeche",
      "tangente",
      "steigung",
      "stammfunktion",
      "hauptsatz",
      "grenzen",
      "kurvenintegral",
      "wegintegral",
      "linienintegral",
      "analysis",
      "gradient",
      "carnot",
      "kreisprozess",
      "isotherm",
      "adiabat",
      "thermodynamik",
    ],
    kopplung: "Obere Kurve f(x) + Fläche/Tangente ↔ untere Integralfunktion F(x) oder f'(x)",
    reglerMax: 2,
    prinzipien: ["DeFT: Construction", "Temporal Contiguity"],
    probeQuote: 92,
    feedbackGut: 88,
    adminKalibriert: true,
    beispielAuftrag: "Erkläre den Hauptsatz der Differential- und Integralrechnung mit bewegter Obergrenze.",
  },
  {
    key: "verteilung-grenzwert",
    titel: "Verteilung & Grenzwert",
    gruppe: "Funktionen & Änderung",
    skizze: "verteilung",
    wann: "Wahrscheinlichkeitsdichten, Statistik, Konvergenz von Reihen oder N → ∞",
    stichwoerter: [
      "verteilung",
      "gauss",
      "dichte",
      "wahrscheinlichkeit",
      "reihe",
      "konvergenz",
      "grenzwert",
      "statistik",
      "boltzmann",
      "entropie",
      "thermodynamik",
      "zustandssumme",
      "waerme",
    ],
    kopplung: "Diskrete Balken / Partialsumme ↔ glatte Grenzkurve + N-Regler",
    reglerMax: 2,
    prinzipien: ["Congruence", "Productive Constraints"],
    probeQuote: 89,
    feedbackGut: 84,
    adminKalibriert: false,
    beispielAuftrag: "Zeig, wie sich die Binomialverteilung für große N der Gauß-Glocke annähert.",
  },
  {
    key: "vektoren-ebene",
    titel: "Vektoren & Zerlegung (2D)",
    gruppe: "Raum, Felder & Vektoren",
    skizze: "vektoren",
    wann: "Kräftezerlegung, Vektoraddition, Projektion, Skalar- und Kreuzprodukt",
    stichwoerter: [
      "vektor",
      "kraft",
      "komponenten",
      "projektion",
      "parallelogramm",
      "winkel",
      "addition",
      "ebene",
      "skalarprodukt",
      "orthogonal",
      "orthonormal",
      "norm",
      "hilbertraum",
      "vektorraum",
      "basis",
    ],
    kopplung: "Vektorpfeile + Projektionslinien ↔ Komponentengleichung",
    reglerMax: 2,
    prinzipien: ["Spatial Contiguity", "Signaling"],
    probeQuote: 95,
    feedbackGut: 90,
    adminKalibriert: true,
    beispielAuftrag: "Zerlege das E-Feld in p- und s-Komponenten relativ zur Einfallsebene.",
  },
  {
    key: "feldlinien-2d",
    titel: "Feldlinien & Äquipotentiale",
    gruppe: "Raum, Felder & Vektoren",
    skizze: "feldlinien",
    wann: "Elektrische/magnetische Felder, Dipol, Quellen/Senken, Divergenz/Rotation",
    stichwoerter: [
      "feld",
      "feldlinien",
      "vektorfeld",
      "ladung",
      "dipol",
      "potential",
      "divergenz",
      "rotation",
      "gradient",
      "stokes",
      "coulomb",
      "gauss",
      "kurvenintegral",
      "wegintegral",
      "linienintegral",
      "vektoranalysis",
      "maxwell",
    ],
    kopplung: "Feldlinien + Ladungs-Regler ↔ Feldformel & Kraft auf Probeladung",
    reglerMax: 2,
    prinzipien: ["PhET: Unsichtbare Modelle sichtbar", "Productive Constraints"],
    probeQuote: 91,
    feedbackGut: 89,
    adminKalibriert: true,
    beispielAuftrag: "Vergleiche Punktladung und Dipol — wo fällt das Feld schneller ab?",
  },
  {
    key: "3d-feld",
    titel: "3D-Raum & Flussfläche",
    gruppe: "Raum, Felder & Vektoren",
    skizze: "dreid",
    wann: "Drehbare 3D-Geometrie: Gauß-Zylinder, Kugel, Kreuzprodukt, Drehimpuls",
    stichwoerter: ["3d", "raum", "zylinder", "kugel", "fluss", "gauss", "oberflaeche", "drehen", "kreuzprodukt"],
    kopplung: "Drehbare 3D-Szene + Normalenvektor ↔ Flussintegral-Formel",
    reglerMax: 1,
    prinzipien: ["Apprehension", "Max. 1 Regler wegen 3D-Last"],
    probeQuote: 84,
    feedbackGut: 86,
    adminKalibriert: false,
    beispielAuftrag: "Zeige den Gauß-Zylinder um eine lange Linienladung und warum Deckel/Boden 0 liefern.",
  },
  {
    key: "koordinaten-element",
    titel: "Koordinaten- & Volumenelement",
    gruppe: "Raum, Felder & Vektoren",
    skizze: "koordinaten",
    wann: "Zylinder-/Kugelkoordinaten, Jakobideterminante, dV = r² sin(θ) dr dθ dφ",
    stichwoerter: ["koordinaten", "volumenelement", "flaechenelement", "kugelkoordinaten", "zylinderkoordinaten", "jacobi", "dv", "da"],
    kopplung: "Hervorgehobenes Würfelchen dV mit Kantenlängen ↔ Produktformel",
    reglerMax: 2,
    prinzipien: ["Spatial Contiguity", "DeFT: Constraint"],
    probeQuote: 88,
    feedbackGut: 92,
    adminKalibriert: false,
    beispielAuftrag: "Leite geometrisch her, woher der Faktor r² sin(θ) im Kugel-Volumenelement kommt.",
  },
  {
    key: "welle-phase",
    titel: "Welle, Phase & Überlagerung",
    gruppe: "Wellen, Phase & Komplexes",
    skizze: "welle",
    wann: "Interferenz, Gangunterschied, stehende Wellen, Gruppengeschwindigkeit",
    stichwoerter: ["welle", "phase", "interferenz", "ueberlagerung", "gangunterschied", "optik", "kohaerenz", "stehend"],
    kopplung: "Zwei Einzelwellen + Summenwelle ↔ Phasen-Regler Δφ in Vielfachen von π",
    reglerMax: 2,
    prinzipien: ["Transient Info vermeiden: Schritt-Stopp", "Bogenmaß π"],
    probeQuote: 94,
    feedbackGut: 93,
    adminKalibriert: true,
    beispielAuftrag: "Zeige konstruktive und destruktive Interferenz zweier Teilwellen mit Phasen-Regler.",
  },
  {
    key: "phasor-komplex",
    titel: "Phasor ↔ Zeitverlauf gekoppelt",
    gruppe: "Wellen, Phase & Komplexes",
    skizze: "phasor",
    wann: "Komplexe Darstellung z = r·e^(iφ), Zeigeraddition ↔ reale Schwingung",
    stichwoerter: ["phasor", "zeiger", "komplex", "euler", "polar", "wechselstrom", "amplitude", "winkel"],
    kopplung: "Links rotierender Zeiger ↔ rechts Projektion auf Cosinus-Welle",
    reglerMax: 2,
    prinzipien: ["DeFT: Complementarity", "Temporal Contiguity"],
    probeQuote: 93,
    feedbackGut: 90,
    adminKalibriert: true,
    beispielAuftrag: "Kopple den Zeiger e^(iωt) direkt mit seinem Realteil cos(ωt).",
  },
  {
    key: "komplexe-ebene",
    titel: "Komplexe Ebene & Konturintegral",
    gruppe: "Wellen, Phase & Komplexes",
    skizze: "komplex",
    wann: "Polstellen, Residuensatz, Integrationswege, konforme Abbildungen",
    stichwoerter: [
      "komplex",
      "polstelle",
      "residuum",
      "residuensatz",
      "kontur",
      "konturintegral",
      "kurvenintegral",
      "wegintegral",
      "linienintegral",
      "cauchy",
      "laurent",
      "analysis",
    ],
    kopplung: "ℂ-Ebene mit Kontur, Umlaufsinn & Polstellen-× ↔ Residuen-Summe 2πi Σ Res",
    reglerMax: 1,
    prinzipien: ["Signaling (Innen vs. Außen)", "Spatial Contiguity"],
    probeQuote: 90,
    feedbackGut: 94,
    adminKalibriert: true,
    beispielAuftrag: "Visualisiere das Halbkreis-Konturintegral mit zwei Polstellen (eine innen, eine außen).",
  },
  {
    key: "strahlengang",
    titel: "Strahlengang & Optik-System",
    gruppe: "Geometrie & Strahlen",
    skizze: "strahl",
    wann: "Linsen, Spiegel, Brennpunkte, Abbildungsgleichung, Fernrohr/Mikroskop",
    stichwoerter: [
      "strahl",
      "linse",
      "optik",
      "brennpunkt",
      "brennweite",
      "bildweite",
      "abbildungsgleichung",
      "optische abbildung",
      "reelles bild",
      "virtuelles bild",
      "spiegel",
      "gegenstandsweite",
    ],
    kopplung: "Optische Achse + 3 Hauptstrahlen + g-Regler ↔ 1/f = 1/g + 1/b",
    reglerMax: 2,
    prinzipien: ["PhET: Live-Feedback", "Spatial Contiguity"],
    probeQuote: 97,
    feedbackGut: 95,
    adminKalibriert: true,
    beispielAuftrag: "Zeige den Übergang von reellem zu virtuellem Bild an einer Sammellinse.",
  },
  {
    key: "geometrie-schnitt",
    titel: "Grenzfläche & Winkel-Skizze",
    gruppe: "Geometrie & Strahlen",
    skizze: "grenzflaeche",
    wann: "Snellius, Brewster-Winkel, Totalreflexion, Randbedingungen an einer Fläche",
    stichwoerter: ["grenzflaeche", "brewster", "polarisation", "reflexion", "brechung", "snellius", "winkel", "totalreflexion", "optik"],
    kopplung: "Medien n₁/n₂ + Einfallslot + Polarisations-Symbole ↔ Winkel-Regler θ₁",
    reglerMax: 2,
    prinzipien: ["Signaling (90°-Marker)", "DeFT: Constraint"],
    probeQuote: 91,
    feedbackGut: 87,
    adminKalibriert: false,
    beispielAuftrag: "Erkläre den Brewster-Winkel: Wann stehen reflektierter und gebrochener Strahl senkrecht?",
  },
  {
    key: "herleitung-fluss",
    titel: "Herleitung mit Term-Übergängen",
    gruppe: "Herleitung & Struktur",
    skizze: "herleitung",
    wann: "Mehrstufige Gleichungsumformungen, Beweise, Zielformel-Anker",
    stichwoerter: ["herleitung", "beweis", "umformung", "gleichung", "schritt", "ansatz", "einsetzen", "residuensatz", "formel"],
    kopplung: "Zielformel oben + 3–5 Schritte mit farbigen Term-Marken ↔ „Warum“-Spalte rechts",
    reglerMax: 0,
    prinzipien: ["Worked Example + Fading", "Signaling (Term-Farben)"],
    probeQuote: 86,
    feedbackGut: 82,
    adminKalibriert: false,
    beispielAuftrag: "Leite die Brewster-Bedingung tan(θ_B) = n₂/n₁ aus Snellius und θ_B + θ_t = π/2 her.",
  },
  {
    key: "vergleich-zwei-faelle",
    titel: "2-Spalten-Vergleich / Grenzfälle",
    gruppe: "Herleitung & Struktur",
    skizze: "vergleich",
    wann: "Gegenüberstellung zweier Konzepte (z. B. p vs. s, klassisch vs. quanten, offen vs. geschlossen)",
    stichwoerter: ["vergleich", "unterschied", "gegenueberstellung", "grenzfall", "fallunterscheidung", "vs", "polarisation", "klassisch"],
    kopplung: "Links Fall A ↔ Rechts Fall B mit identischer Zeilenstruktur + Kern-Unterschied",
    reglerMax: 0,
    prinzipien: ["Coherence", "Apprehension (Symmetrie)"],
    probeQuote: 95,
    feedbackGut: 91,
    adminKalibriert: true,
    beispielAuftrag: "Stelle s-Polarisation und p-Polarisation an einer dielektrischen Grenzfläche gegenüber.",
  },
  {
    key: "prozess-system",
    titel: "Prozess-, Block- & Kausalbild",
    gruppe: "Herleitung & Struktur",
    skizze: "prozess",
    wann: "Methoden-Entscheidungsbaum, Regelkreis, Experimentaufbau, Ursache → Wirkung",
    stichwoerter: [
      "prozess",
      "ablauf",
      "entscheidung",
      "methode",
      "aufbau",
      "experiment",
      "system",
      "kette",
      "ursache",
      "carnot",
      "kreisprozess",
      "thermodynamik",
      "entropie",
      "enthalpie",
      "isotherm",
      "adiabat",
      "waermepumpe",
      "wirkungsgrad",
    ],
    kopplung: "3–5 nummerierte Blöcke mit Kausalketten ↔ Merksatz / Entscheidungspunkt",
    reglerMax: 0,
    prinzipien: ["Segmenting", "Congruence"],
    probeQuote: 94,
    feedbackGut: 85,
    adminKalibriert: false,
    beispielAuftrag: "Zeige den Entscheidungsbaum: Welches Integrationsverfahren nehme ich bei komplexen Integralen?",
  },
  {
    key: "potential-niveaus",
    titel: "Potentialtopf & Energieniveaus",
    gruppe: "Energie & Zustände",
    skizze: "potential",
    wann: "Quantenmechanik V(x), Eigenzustände ψ_n(x), Tunneleffekt, Bandstruktur",
    stichwoerter: [
      "potential",
      "quanten",
      "qm",
      "schroedinger",
      "wellenfunktion",
      "tunnel",
      "energie",
      "niveau",
      "topf",
      "zustand",
      "eigenzustand",
      "eigenwert",
      "fock",
      "leiteroperator",
      "aufsteiger",
      "absteiger",
      "kommutator",
      "hamilton",
      "oszillator",
      "dirac",
    ],
    kopplung: "Potentialverlauf V(x) + Niveau E_n + ψ_n(x) überlagert ↔ Regler für Breite/Tiefe",
    reglerMax: 2,
    prinzipien: ["PhET: Expertenmodell sichtbar", "Spatial Contiguity"],
    probeQuote: 92,
    feedbackGut: 93,
    adminKalibriert: true,
    beispielAuftrag: "Zeige den Unterschied zwischen unendlichem und endlichem Potentialtopf inkl. Eindringtiefe.",
  },
  {
    key: "matrix-abbildung",
    titel: "Matrix-Abbildung & Eigenvektoren",
    gruppe: "Energie & Zustände",
    untertypen: ["2×2-Scherung & Streckung", "Drehmatrix & Orthogonalität", "SVD-Zerlegung"],
    skizze: "matrix",
    wann: "Lineare Abbildungen, Eigenwerte, Basistransformation, Determinante als Fläche",
    stichwoerter: [
      "matrix",
      "matrizen",
      "eigenwert",
      "eigenvektor",
      "eigenzustand",
      "eigenbasis",
      "linear",
      "transformation",
      "basis",
      "determinante",
      "operator",
      "leiteroperator",
      "kommutator",
      "hamilton",
      "fock",
      "hilbertraum",
      "skalarprodukt",
      "orthogonal",
      "orthonormal",
      "hermitesch",
      "unitaer",
      "vektorraum",
    ],
    kopplung: "Verformtes 2D-Gitter + invariante Eigenrichtungen ↔ 2×2-Matrix & λ₁, λ₂",
    reglerMax: 2,
    prinzipien: ["DeFT: Complementarity", "Congruence"],
    probeQuote: 90,
    feedbackGut: 89,
    adminKalibriert: false,
    beispielAuftrag: "Zeige geometrisch, warum Eigenvektoren ihre Richtung unter A·v = λ·v behalten.",
  },
  {
    key: "bloch-poincare-3d",
    titel: "3D Bloch- & Poincaré-Kugel",
    gruppe: "3D & Simulation",
    untertypen: ["Bloch-Kugel (Qubit / Spin-½)", "Poincaré-Kugel (Polarisation / Stokes)", "Riemann-Kugel"],
    skizze: "bloch",
    wann: "Zweizustandssysteme in 3D: Qubit-Superposition, Spin-Präzession, Polarisationszustände (H/V/D/R/L)",
    stichwoerter: ["bloch", "poincare", "kugel", "qubit", "spin", "stokes", "polarisation", "3d", "phase", "superposition"],
    kopplung: "Drehbare 3D-Kugel + θ/φ-Regler ↔ Live-Zustand |ψ⟩ bzw. Stokes-Vektor (S₁, S₂, S₃)",
    reglerMax: 2,
    prinzipien: ["PhET: 3D-Expertenmodell", "Spatial Contiguity"],
    probeQuote: 93,
    feedbackGut: 94,
    adminKalibriert: false,
    beispielAuftrag: "Visualisiere |ψ⟩ = cos(θ/2)|0⟩ + e^{iφ}sin(θ/2)|1⟩ auf der 3D Bloch-Kugel und schalte auf die Poincaré-Kugel um.",
  },
  {
    key: "abfrage-sortieren",
    titel: "Abfrage · Schritte sortieren (Parsons)",
    gruppe: "Abfrage & Überprüfen",
    untertypen: ["Herleitungs-Schritte ordnen", "Kausalkette sortieren", "Algorithmus-Blöcke ordnen"],
    skizze: "abfrage-sortieren",
    wann: "Überprüfen von Beweis-, Rechen- oder Prozess-Reihenfolgen ohne passives Auswendiglernen",
    stichwoerter: ["abfrage", "sortieren", "reihenfolge", "parsons", "schritte", "pruefen", "kausal"],
    kopplung: "4 gemischte Schritte mit ↑/↓-Tasten ↔ sofortiges Rot/Grün-Feedback pro Position",
    reglerMax: 0,
    prinzipien: ["Retrieval Practice", "ICAP Konstruktiv"],
    probeQuote: 96,
    feedbackGut: 92,
    adminKalibriert: false,
    beispielAuftrag: "Lass den Nutzer die 4 Herleitungsschritte des Brewster-Winkels in die richtige Reihenfolge sortieren.",
  },
  {
    key: "abfrage-regler-abgleich",
    titel: "Abfrage · Wellen-/Regler-Abgleich",
    gruppe: "Abfrage & Überprüfen",
    untertypen: ["Wellen-Überlagerung treffen", "Phasenverschiebung abgleichen", "Funktionsfit per Regler"],
    skizze: "abfrage-abgleich",
    wann: "Aktives Abprüfen physikalischer Intuition: Parameter so einstellen, dass das System das Zielverhalten trifft",
    stichwoerter: ["abfrage", "regler", "abgleich", "ueberlagerung", "welle", "frequenz", "phase", "zielkurve"],
    kopplung: "Gestrichelte Zielkurve + 2 Regler ↔ Live-Übereinstimmung in % + Prüf-Check",
    reglerMax: 2,
    prinzipien: ["PhET: Ziel-Herausforderung", "Immediate Feedback"],
    probeQuote: 95,
    feedbackGut: 95,
    adminKalibriert: false,
    beispielAuftrag: "Stelle Amplitude und Phase Δφ so ein, dass deine Welle die vorgegebene Überlagerungskurve trifft.",
  },
  {
    key: "abfrage-fehler-finden",
    titel: "Abfrage · Fehler in Herleitung finden",
    gruppe: "Abfrage & Überprüfen",
    untertypen: ["Vorzeichenfehler finden", "Einheiten-Check", "Grenzfall-Widerspruch erkennen"],
    skizze: "abfrage-fehler",
    wann: "Fehlkonzepte direkt aufdecken: 1 gezielt eingebauter Fehler in einer kurzen Rechnung muss angetippt werden",
    stichwoerter: ["abfrage", "fehler", "bug", "herleitung", "vorzeichen", "fehlkonzept", "pruefen"],
    kopplung: "4 anklickbare Rechenzeilen ↔ sofortiges Rot/Grün-Urteil + Begründung",
    reglerMax: 0,
    prinzipien: ["Error-Based Learning", "Self-Explanation"],
    probeQuote: 97,
    feedbackGut: 93,
    adminKalibriert: false,
    beispielAuftrag: "Finde den versteckten Vorzeichenfehler in der 4-schrittigen Brewster-Herleitung.",
  },
  {
    key: "experiment-aufbau",
    titel: "Experiment & Detektor-Aufbau",
    gruppe: "Geometrie & Strahlen",
    untertypen: ["Mach-Zehnder-Interferometer", "Hanbury-Brown-Twiss (Koinzidenz)", "Michelson-Interferometer"],
    skizze: "experiment",
    wann: "Interferometer, Hanbury-Brown-Twiss, Strahlteiler, Koinzidenz & Detektor-Klicks",
    stichwoerter: [
      "experiment",
      "detektor",
      "interferometer",
      "mach",
      "zehnder",
      "michelson",
      "strahlteiler",
      "koinzidenz",
      "hbt",
      "hanbury",
      "klick",
      "messaufbau",
      "photon",
      "zaehlrate",
    ],
    kopplung: "Quelle + Strahlteiler + Detektoren D₁/D₂ ↔ Koinzidenz-Klickrate & Phasen-Regler",
    reglerMax: 2,
    prinzipien: ["Spatial Contiguity", "PhET: Aufbau ↔ Messung koppeln"],
    probeQuote: 90,
    feedbackGut: 88,
    adminKalibriert: false,
    beispielAuftrag: "Zeige an einem Strahlteiler mit zwei Detektoren (HBT), warum Einzelphotonen keine Koinzidenz-Klicks erzeugen.",
  },
  {
    key: "operator-kommutator",
    titel: "Operatoren & Zustandsleiter",
    gruppe: "Energie & Zustände",
    untertypen: ["Harmonischer Oszillator (a, a†)", "Normalordnung & Kommutator", "Fock-Zustandsleiter |n⟩"],
    skizze: "operator",
    wann: "Quantenmechanik: Normalordnung, Leiteroperatoren, Kommutator [a, a†] = 1, Fock-Zustände |n⟩ → |n±1⟩",
    stichwoerter: [
      "operator",
      "kommutator",
      "normalordnung",
      "leiteroperator",
      "aufsteiger",
      "absteiger",
      "fock",
      "erzeuger",
      "vernichter",
      "zustandsleiter",
      "dirac",
      "besetzungszahl",
      "quantenoptik",
    ],
    kopplung: "Zustandsleiter |0⟩, |1⟩, |2⟩, … mit a†/a-Sprungpfeilen ↔ Normierungsfaktor √(n+1) & [a, a†] = 1",
    reglerMax: 1,
    prinzipien: ["DeFT: Complementarity", "Signaling (Sprungpfeile)"],
    probeQuote: 91,
    feedbackGut: 90,
    adminKalibriert: false,
    beispielAuftrag: "Zeige die Wirkung von a und a† auf den Fock-Zustand |n⟩ und warum a·a† − a†·a = 1 gilt.",
  },
  {
    key: "phasendiagramm-thermo",
    titel: "pV-/TS-Diagramm & Kreisprozess",
    gruppe: "Energie & Zustände",
    untertypen: ["Carnot-Kreisprozess (pV & TS)", "Isotherm / Adiabat / Isobar / Isochor", "Wärmepumpe & Wirkungsgrad"],
    skizze: "thermo",
    wann: "Thermodynamik: pV-/TS-Diagramm, Kreisprozess, Zustandsänderungen, Arbeit- & Wärme-Fläche",
    stichwoerter: [
      "pv",
      "ts",
      "phasendiagramm",
      "kreisprozess",
      "carnot",
      "isotherm",
      "adiabat",
      "isobar",
      "isochor",
      "thermodynamik",
      "arbeit",
      "waerme",
      "entropie",
      "wirkungsgrad",
      "zustandsaenderung",
    ],
    kopplung: "pV-Schleife (Fläche = Nutzarbeit W) ↔ T-Regler & Carnot-Wirkungsgrad η = 1 − T_k/T_h",
    reglerMax: 2,
    prinzipien: ["Spatial Contiguity", "DeFT: Fläche ↔ Energie"],
    probeQuote: 92,
    feedbackGut: 89,
    adminKalibriert: false,
    beispielAuftrag: "Zeige im pV-Diagramm eines Carnot-Kreisprozesses, wie die eingeschlossene Fläche der Nutzarbeit entspricht.",
  },
  {
    key: "schaltkreis-bode",
    titel: "Schaltkreis & Bode-Diagramm",
    gruppe: "Wellen, Phase & Komplexes",
    untertypen: ["RC-Tiefpass / Hochpass", "RLC-Schwingkreis & Resonanz", "Amplituden- & Phasengang"],
    skizze: "bode",
    wann: "RC-/RLC-Schaltbild gekoppelt mit Amplituden- & Phasengang (Bode-Diagramm, Grenzfrequenz)",
    stichwoerter: [
      "schaltkreis",
      "bode",
      "tiefpass",
      "hochpass",
      "bandpass",
      "rc",
      "rlc",
      "grenzfrequenz",
      "amplitudengang",
      "phasengang",
      "uebertragungsfunktion",
      "resonanz",
      "impedanz",
      "filter",
      "dezibel",
    ],
    kopplung: "RC-Schaltbild links ↔ Bode-Amplitudengang (−3 dB bei f_g) & Phasengang (−45° bei f_g)",
    reglerMax: 2,
    prinzipien: ["DeFT: Complementarity", "Spatial Contiguity"],
    probeQuote: 91,
    feedbackGut: 88,
    adminKalibriert: false,
    beispielAuftrag: "Kopple einen RC-Tiefpass mit seinem Bode-Diagramm und zeige den −3 dB / −45° Punkt bei f_g = 1/(2πRC).",
  },
];

export const INITIAL_DIFFS: DiffVorschlag[] = [
  {
    id: "diff-01",
    aktion: "neu",
    zielEbene: "fach",
    zielFach: "optik",
    zielModus: "lektion",
    zielModell: "alle",
    quelle: "Optik Blatt 9 + 2× Kachel-Feedback („p/s verwechselt“)",
    reflectorGedanke:
      "In zwei aufeinanderfolgenden Optik-Sitzungen wurden p- und s-Komponenten in der Skizze nur als Text genannt. Eine klare grafische Konvention (Doppelpfeil in Ebene vs. Punkt-im-Kreis aus Ebene) verhindert die Verwechslung direkt in der Vorlage.",
    altText: null,
    neuTitel: "Optik: p- vs. s-Polarisation visuell kodieren",
    neuText:
      "Bei jeder Reflexions-Skizze die Einfallsebene schattieren; p-Polarisation als Doppelpfeil in der Ebene, s-Polarisation als Kreis mit Punkt (⊙) zeichnen — nie nur als Textbuchstaben.",
    budgetEffekt: "Optik-Cortex: 1 → 2 / 15 Bausteine",
    status: "offen",
    zeit: "Heute, 08:12",
  },
  {
    id: "diff-02",
    aktion: "schaerfen",
    zielEbene: "persoenlich",
    zielFach: null,
    zielModus: "alle",
    zielModell: "alle",
    zielBausteinId: "p-herleitung-ziel",
    quelle: "Analysis III Lektion (Kap. 1.7) + 3× Hänger bei ‚herleitung-fluss‘",
    reflectorGedanke:
      "Die Regel ‚Zielformel oben als Anker‘ hilft bereits (+4), aber bei Umformungen mit mehr als 3 Schritten fehlte die explizite Markierung, welcher Term von einer Zeile in die nächste wandert (Mayer: Signaling).",
    altText:
      "Bei mehrstufigen Umformungen zuerst das Ziel in einer Zeile oben zeigen („Wohin wir wollen“), dann max. 4 Hauptschritte mit kurzem „Warum“ rechts daneben.",
    neuTitel: "Herleitungen: Zielformel oben + Term-Farbbrücke",
    neuText:
      "Bei mehrstufigen Umformungen zuerst das Ziel oben als Anker zeigen, dann max. 4 Hauptschritte mit kurzem „Warum“ rechts — und den ersetzten Term zwischen alter und neuer Zeile in derselben Akzentfarbe markieren.",
    budgetEffekt: "Global-Persönlich: bleibt 3 / 15 (ersetzt bestehend)",
    status: "offen",
    zeit: "Gestern, 22:40",
  },
  {
    id: "diff-03",
    aktion: "zaehler",
    zielEbene: "fach",
    zielFach: "analysis-3",
    zielModus: "alle",
    zielModell: "alle",
    zielBausteinId: "f-ana3-polstellen",
    quelle: "Sitzung Analysis III (Konturintegral, Bewertung: 👍 gut)",
    reflectorGedanke:
      "Die Kachel mit farbigem Umlaufsinn-Pfeil und markierten Polstellen-× führte ohne Rückfrage zur richtigen Residuen-Summe. Bestehenden Baustein bestätigen (hilfreich +1), kein neuer Text nötig.",
    altText:
      "In der komplexen Ebene jede Polstelle als deutliches × mit Ordnung markieren, Kontur immer mit klarem Richtungspfeil (positiv = gegen Uhrzeiger) und Innengebiet leicht schattieren.",
    neuTitel: "Analysis III: Umlaufsinn & Polstellen-Kreuz (hilfreich +1)",
    neuText:
      "In der komplexen Ebene jede Polstelle als deutliches × mit Ordnung markieren, Kontur immer mit klarem Richtungspfeil (positiv = gegen Uhrzeiger) und Innengebiet leicht schattieren.",
    budgetEffekt: "Analysis III: unverändert (Zähler 5 → 6)",
    status: "offen",
    zeit: "Gestern, 21:15",
  },
];

export const INITIAL_REFLECTOR_LOG: ReflectorEintrag[] = [
  {
    id: "log-1",
    zeit: "Heute, 08:12",
    ausloeser: "Abschluss-Bewertung Optik Blatt 9 (😐 mittel + Notiz)",
    phase: "Reflector",
    gedanke: "2× Verwechslung von p- und s-Polarisation in 48 h erkannt → Ursache: fehlende Symbol-Konvention.",
    ergebnis: "Diff #diff-01 für Optik-Cortex erzeugt (wartet auf Bestätigung).",
    aktion: "neu",
    rueckgaengigMoeglich: false,
  },
  {
    id: "log-2",
    zeit: "Gestern, 22:40",
    ausloeser: "3× Hänger-Cluster auf Vorlage ‚herleitung-fluss‘",
    phase: "Curator",
    gedanke: "Statt neuen Baustein anzuhängen (Brevity/Duplikat-Schutz): bestehenden Baustein p-herleitung-ziel gezielt schärfen + persönlichen Verständnistest empfehlen.",
    ergebnis: "Diff #diff-02 vorgeschlagen + proaktiver Verständnis-Test-Hinweis in Cortex-Übersicht gesetzt.",
    aktion: "schaerfen",
    rueckgaengigMoeglich: false,
  },
  {
    id: "log-3",
    zeit: "Gestern, 19:05",
    ausloeser: "Admin-Verständnistest Runde 2 (Vorlage ‚komplexe-ebene‘, 92 % Confidence)",
    phase: "Curator",
    gedanke: "Variante B (Umlaufsinn-Pfeil + schattiertes Innengebiet) klar gewonnen; Duplikat-Prüfung gegen bestehende Analysis-III-Regeln bestanden.",
    ergebnis: "Baustein f-ana3-polstellen angelegt (Standard-Katalog +1 kalibriert).",
    aktion: "neu",
    rueckgaengigMoeglich: true,
  },
  {
    id: "log-4",
    zeit: "08.12., 18:20",
    ausloeser: "Auto-Hygiene (Budget-Prüfung Global-Persönlich)",
    phase: "Curator",
    gedanke: "Alter Baustein ‚Formeln nicht zu klein‘ (hilfreich: 0, seit 21 Tagen überholt durch FW1-Code-Fix) identifiziert.",
    ergebnis: "Baustein als abgelöst archiviert (Budget 4 → 3 / 15).",
    aktion: "abgeloest",
    rueckgaengigMoeglich: true,
  },
];

export const AB_ADMIN_FAELLE: readonly AbAdminFall[] = [
  {
    id: "admin-brewster",
    vorlageKey: "geometrie-schnitt",
    titel: "Grenzfläche & Brewster-Winkel (Standard-Vorlage)",
    aufgabe: "Zeige an einer Grenzfläche n₁ → n₂, warum beim Brewster-Winkel der reflektierte Strahl rein s-polarisiert ist.",
    prueffrage:
      "Berechne für Glas ($n_2 = 1{,}5$) aus Luft ($n_1 = 1{,}0$) den Brewster-Winkel $\\theta_B$ und begründe nur mit der Kachel, warum die $p$-Komponente verschwindet.",
    kriterium: "Prüfe: Spatial Contiguity (keine Legende), klarer 90°-Winkel, p-/s-Kodierung, max. 2 Regler.",
    runden: [
      [
        {
          id: "b-r1-a",
          label: "Variante A",
          titel: "Klassische Skizze + Legende unten",
          skizze: "ab_brewster_a",
          formel: "$\\tan(\\theta_B) = n_2 / n_1$",
          reglerHinweis: "4 Regler (θ₁, n₁, n₂, λ)",
          merkmale: ["Alle Winkel als Text-Legende unten (Split-Attention)", "Keine p-/s-Markierung am Strahl", "4 Regler gleichzeitig"],
          istSchlechtBeispiel: true,
        },
        {
          id: "b-r1-b",
          label: "Variante B",
          titel: "Direktbeschriftung + 90°-Marker",
          skizze: "ab_brewster_b",
          formel: "$\\theta_B + \\theta_t = \\tfrac{\\pi}{2} \\Rightarrow \\tan\\theta_B = \\tfrac{n_2}{n_1}$",
          reglerHinweis: "1 Regler: Einfallswinkel θ₁ (in π)",
          merkmale: ["Labels direkt am Strahl (Spatial Contiguity)", "90°-Bogen zwischen reflektiert & gebrochen", "p-Doppelpfeil vs. s-Kreispunkt ⊙ sichtbar"],
        },
        {
          id: "b-r1-c",
          label: "Variante C",
          titel: "Gekoppelt: Grenzfläche + Dipol-Keule",
          skizze: "ab_brewster_c",
          formel: "$\\vec{p} \\parallel \\vec{k}_{\\text{refl}} \\implies R_p(\\theta_B) = 0$",
          reglerHinweis: "2 Regler: θ₁ (π) & Verhältnis n₂/n₁",
          merkmale: ["Zeigt die Ursache (Dipol strahlt nicht in Achsenrichtung)", "Synchroner 90°-Einrastpunkt bei θ_B", "Direkte Beschriftung ohne Legende"],
        },
      ],
      [
        {
          id: "b-r2-b",
          label: "Nachbesserung A (Runde 2)",
          titel: "Dipol-Keule + schrittweises Einblenden",
          skizze: "ab_brewster_r2_dipol",
          formel: "$\\theta_B + \\theta_t = \\tfrac{\\pi}{2} \\;\\land\\; R_p(\\theta_B) = 0$",
          reglerHinweis: "1 Regler: θ₁ mit Einrastmarke θ_B",
          merkmale: ["Runde-1-Feedback eingebaut: Regler auf 1 reduziert", "n₁/n₂ direkt ins Medium geschrieben", "p-Komponente fadet bei θ_B sichtbar auf 0"],
        },
        {
          id: "b-r2-c",
          label: "Nachbesserung B (Runde 2)",
          titel: "2-Stufen-Split: Strahl links, R_p/R_s-Kurve rechts",
          skizze: "ab_brewster_r2_split",
          formel: "$R_p(\\theta_B) = 0,\\quad R_s(\\theta_B) > 0$",
          reglerHinweis: "1 Regler: θ₁ bewegt Punkt auf R_p/R_s-Kurve",
          merkmale: ["DeFT-Kopplung: Geometrie ↔ Reflexionsgrad-Graph", "Einfallslot grau gestrichelt, Strahlen in Akzent", "Keine Textwand, max. 12 Wörter im Bild"],
        },
      ],
      [
        {
          id: "b-r3-a",
          label: "Finale Schärfung (Runde 3/3)",
          titel: "Minimal-Kachel: Strahl + Dipol + Live-Nullstelle",
          skizze: "ab_brewster_c",
          formel: "$\\theta_B = \\arctan(n_2/n_1)$",
          reglerHinweis: "1 Regler: θ₁ (0 … π/2) mit Vorhersage-Stopp",
          merkmale: ["Alle Mayer-/PhET-Checks grün", "Null Überlappungen, Kontrast ≥ 4,5:1", "Falls Confidence noch < 75 % → als Code-/Vorlagen-Fix markieren"],
        },
        {
          id: "b-r3-b",
          label: "Alternative (Runde 3/3)",
          titel: "2-Spalten-Grenzfall: θ < θ_B vs. θ = θ_B",
          skizze: "vergleich",
          formel: "$\\text{gemischt } (p+s) \\;\\longrightarrow\\; \\text{rein } s$",
          reglerHinweis: "Kein Regler — direkter statischer Kontrast",
          merkmale: ["Eliminiert Transient-Info-Last komplett", "Direkter Vorher/Nachher-Vergleich", "Ideal als Einstiegs-Kachel vor dem Regler"],
        },
      ],
    ],
  },
  {
    id: "admin-herleitung",
    vorlageKey: "herleitung-fluss",
    titel: "Herleitung-Fluss: Residuum am Pol 2. Ordnung",
    aufgabe: "Zeige die Herleitung der Residuenformel für einen Pol m-ter Ordnung ohne den Lernenden mit Algebra zu erschlagen.",
    prueffrage:
      "Bestimme das Residuum von $f(z) = \\frac{e^z}{(z-1)^2}$ am Pol $z_0 = 1$ nur anhand der Schritte in der Kachel.",
    kriterium: "Prüfe: Zielformel als Anker, Farb-Brücke zwischen Termen, max. 4 Schritte, klares „Warum“.",
    runden: [
      [
        {
          id: "h-r1-a",
          label: "Variante A",
          titel: "Klassische 6-Zeilen-Gleichungskette",
          skizze: "ab_herl_a",
          formel: "6 unmarkierte Zeilen untereinander",
          reglerHinweis: "Kein Regler · alles sofort sichtbar",
          merkmale: ["Hohe visuelle Dichte", "Kein Ziel-Anker oben", "Unklar, welcher Term sich ändert"],
          istSchlechtBeispiel: true,
        },
        {
          id: "h-r1-b",
          label: "Variante B",
          titel: "Ziel oben + 3 Schritte mit Term-Farbbrücke",
          skizze: "ab_herl_b",
          formel: "$\\text{Res}(f, z_0) = \\lim_{z\\to z_0} \\frac{d}{dz}\\big[(z-z_0)^2 f(z)\\big]$",
          reglerHinweis: "Schrittweises Aufdecken + Warum-Spalte",
          merkmale: ["Zielformel als fester Anker oben", "(z−z₀)² in derselben Farbe markiert", "Jede Zeile hat 3-Wort-Warum rechts"],
        },
      ],
      [
        {
          id: "h-r2-a",
          label: "Nachbesserung (Runde 2)",
          titel: "Ziel oben + Fading-Lücke im 3. Schritt",
          skizze: "ab_herl_b",
          formel: "Schritt 3 fragt: „Was bleibt nach d/dz übrig?“",
          reglerHinweis: "Worked Example → Fading (Sweller)",
          merkmale: ["Aktiviert konstruktives Mitdenken (ICAP)", "Zeiger zeigt genau auf den wegfallenden Term", "Max. 3 Zeilen gleichzeitig im Fokus"],
        },
        {
          id: "h-r2-b",
          label: "Alternative (Runde 2)",
          titel: "Links Laurent-Reihe ↔ Rechts Ableitungs-Trick",
          skizze: "vergleich",
          formel: "$\\frac{a_{-2}}{(z-z_0)^2} + \\frac{a_{-1}}{z-z_0} \\;\\leftrightarrow\\; a_{-1}$ isolieren",
          reglerHinweis: "2-Spalten-Kopplung (Intuition ↔ Rechnung)",
          merkmale: ["Zeigt sofort, WARUM man mit (z−z₀)² multipliziert", "Kein blinder Rechentrick", "Stark gegen Auswendiglernen"],
        },
      ],
    ],
  },
  {
    id: "admin-funktion-regler",
    vorlageKey: "funktion-regler",
    titel: "Funktion mit Reglern (Standard-Vorlage · echte Varianten)",
    aufgabe: "Zeige $f(x) = A \\sin(\\omega x)$ so, dass Amplitude, Periode und Regler-Wirkung sofort ohne Legende erfassbar sind.",
    prueffrage:
      "Lies für $f(x) = 2\\sin(3x)$ Amplitude $A$ und Periode $T$ direkt ab und sage vorher, wie sich $T$ beim Verdoppeln von $\\omega$ ändert.",
    kriterium: "Prüfe: Direktbeschriftung an der Kurve, max. 2 Regler mit Einheit, Live-Kopplung beim Ziehen.",
    runden: [
      [
        {
          id: "k-r1-a",
          label: "Variante A",
          titel: "Roh-Entwurf: Grauer Graph + 4 Regler + Legende unten",
          skizze: "ab_kurve_a",
          formel: "$f(x) = A \\sin(\\omega x + \\varphi) + c$ (unten im Kasten)",
          reglerHinweis: "4 Regler gleichzeitig (A, ω, φ, c)",
          merkmale: [
            "Keine Beschriftung direkt an Kurve oder Achsen",
            "Formel vom Graphen getrennt (Split-Attention)",
            "4 Regler überfrachten das Arbeitsgedächtnis",
          ],
          istSchlechtBeispiel: true,
        },
        {
          id: "k-r1-b",
          label: "Variante B",
          titel: "Direktbeschriftung: Amplitude A & Periode T direkt an der Kurve",
          skizze: "ab_kurve_b",
          formel: "$f(x) = A \\sin(\\omega x),\\quad T = \\tfrac{2\\pi}{\\omega}$",
          reglerHinweis: "1–2 Regler: Amplitude A & Kreisfrequenz ω",
          merkmale: [
            "Amplitude A als senkrechter Maßpfeil am Peak",
            "Periode T = 2π/ω direkt als Klammer an der Achse",
            "Klare Kontraste & sauberer Fokus auf 1 Gedanken",
          ],
        },
      ],
      [
        {
          id: "k-r2-a",
          label: "Verzweigt B.1 (Runde 2)",
          titel: "Fokus-Signaling: Live-Tangente am Punkt P(x₀) + Nullstellen",
          skizze: "ab_kurve_r2_a",
          formel: "$f'(x_0) = A\\omega\\cos(\\omega x_0)$",
          reglerHinweis: "1 Fokus-Regler: x₀ bewegt Tangente live",
          merkmale: [
            "Aus deinem Gewinner weiterentwickelt: Nullstellen als grüne Punkte",
            "Tangente direkt am bewegten Punkt P(x₀)",
            "Vorbereitet für Schritt-5-Tool regler_aufgabe",
          ],
        },
        {
          id: "k-r2-b",
          label: "Verzweigt B.2 (Runde 2)",
          titel: "DeFT-Kopplung: Einheitskreis-Zeiger links ↔ Sinuswelle rechts",
          skizze: "ab_kurve_r2_b",
          formel: "$\\operatorname{Im}(e^{i\\omega t}) = \\sin(\\omega t)$",
          reglerHinweis: "1 Regler: Phase ωt dreht Zeiger & Welle synchron",
          merkmale: [
            "Aus deinem Gewinner weiterentwickelt: gestrichelte Projektionslinie",
            "Zeigt geometrisch, WARUM die Welle periodisch ist",
            "Stark gegen reines Formel-Auswendiglernen",
          ],
        },
      ],
    ],
  },
];

export const AB_INDIVIDUELL_FAELLE: readonly AbIndividuellFall[] = [
  {
    id: "ind-herleitung",
    thema: "Herleitung-Fluss (Proaktiver Cortex-Trigger: 3× Hänger)",
    fach: "analysis-3",
    ausloeser: "Der Cortex hat in den letzten 7 Tagen 3× Hänger bei mehrstufigen Herleitungen erkannt. 60-Sekunden-Kalibrierung:",
    frage: "Beide Mini-Lektionen erklären denselben Trick beim Residuensatz (1 Kachel + gesprochene Erklärung). Welche macht es dir schneller klar?",
    prueffrage:
      "Leite nur mit dieser Kachel her, warum beim Pol $m$-ter Ordnung $(m-1)$-mal abgeleitet und durch $(m-1)!$ geteilt wird, und berechne $\\text{Res}(\\frac{e^z}{(z-1)^2}, 1)$.",
    regelBeiA: {
      titel: "Herleitungen: Erst kleines Zahlen-/Term-Beispiel, dann allgemeine Formel",
      text: "Bei abstrakten Herleitungen zuerst an einem konkreten Beispiel (z. B. m = 2) die Idee zeigen, erst danach die allgemeine Formel für beliebiges m hinschreiben.",
      modus: "lektion",
      fach: null,
    },
    regelBeiB: {
      titel: "Herleitungen: Erst Zielformel + Struktur, dann direkt allgemein",
      text: "Bei Herleitungen direkt mit der allgemeinen Zielformel oben starten und die 3 Umformungsschritte mit farbigen Term-Brücken und kurzem ‚Warum‘ durchziehen.",
      modus: "lektion",
      fach: null,
    },
    runden: [
      [
        {
          id: "ind-1-a",
          label: "Mini-Lektion A",
          titel: "Konkret zuerst (Pol m = 2 → dann allgemein)",
          skizze: "komplex",
          formel: "$(z-z_0)^2 f(z) = a_{-2} + a_{-1}(z-z_0) + \\dots$",
          reglerHinweis: "1 Kachel · 35 Sek. gesprochen",
          sprecherSatz:
            "Schau nur auf die zwei negativen Terme bei einem Pol zweiter Ordnung: Multiplizierst du mit (z − z₀)², steht a₋₂ ohne Nenner da. Einmal ableiten löscht es, und bei z = z₀ bleibt genau a₋₁ stehen.",
          schrittLabels: ["1. Pol m = 2 hinschreiben", "2. Mal (z−z₀)²: kein Nenner mehr", "3. Einmal ableiten, z → z₀: a₋₁ bleibt"],
          merkmale: ["Startet an greifbarem Sonderfall", "Verallgemeinerung erst am Schluss", "Ruhiger, narrativer Ton"],
        },
        {
          id: "ind-1-b",
          label: "Mini-Lektion B",
          titel: "Zielformel zuerst + 3-Schritte-Fluss",
          skizze: "ab_herl_b",
          formel: "$\\text{Res}(f,z_0) = \\frac{1}{(m-1)!} \\lim_{z\\to z_0} \\frac{d^{m-1}}{dz^{m-1}}[(z-z_0)^m f(z)]$",
          reglerHinweis: "1 Kachel · 30 Sek. gesprochen",
          sprecherSatz:
            "Das hier oben ist unsere Zielformel. Warum stehen da drei Bausteine? Erstens: (z − z₀)^m räumt den Nenner weg. Zweitens: (m−1)-mal ableiten löscht alles vor a₋₁, der Grenzwert z → z₀ alles dahinter. Drittens: Beim Ableiten ist der Faktor (m−1)! entstanden, durch ihn teilen wir.",
          schrittLabels: ["1. Zielformel zerlegen (3 Farben)", "2. Nenner entfernen", "3. Ableiten & Vorfaktor normieren"],
          merkmale: ["Sofort Big Picture oben", "Strukturierte 3-Punkte-Logik", "Kompakter, prüfungsorientierter Ton"],
        },
      ],
      [
        {
          id: "ind-2-a",
          label: "Verfeinerung A (Runde 2)",
          titel: "Konkretes Beispiel + 1 eigene Lücke am Ende",
          skizze: "komplex",
          formel: "Du bist dran: Was passiert bei m = 3?",
          reglerHinweis: "1 Kachel · mit 10-Sek.-Denkpause",
          sprecherSatz:
            "Bei m = 2 hat einmal ableiten gereicht. Sag mir kurz: Wenn der Pol Ordnung 3 hat, wie oft musst du ableiten — und welcher Vorfaktor taucht vor a₋₁ auf?",
          schrittLabels: ["1. m = 2 vorgemacht", "2. Denkpause: m = 3 selbst schließen", "3. Allgemeine Formel abhaken"],
          merkmale: ["Fading nach Sweller", "Aktiviert dich direkt im 2. Schritt", "Sehr hohe Behaltensquote"],
        },
        {
          id: "ind-2-b",
          label: "Verfeinerung B (Runde 2)",
          titel: "Zielformel + geometrische Skizze gekoppelt",
          skizze: "ab_herl_b",
          formel: "Links Polstelle × (m=2) ↔ Rechts 3-Schritte-Rezept",
          reglerHinweis: "1 Kachel · Bild + Rezept nebeneinander",
          sprecherSatz:
            "Links siehst du den Doppelpol im Kreis, rechts das 3-Schritte-Rezept genau für diesen Fall — jeder Schritt zeigt direkt auf die Stelle in der Formel.",
          schrittLabels: ["1. Polstelle im Kreis markieren", "2. 3-Schritte-Rezept synchron zeigen", "3. Kurze Kontrollfrage"],
          merkmale: ["DeFT-Kopplung Bild ↔ Formel", "Kein Umschalten nötig", "Direkt für Klausur-Checkliste"],
        },
      ],
    ],
  },
];

const FACHNEUTRALE_FALLBACKS = new Set([
  "funktion-regler",
  "ableitung-integral",
  "vergleich-zwei-faelle",
  "prozess-system",
  "herleitung-fluss",
]);

const STOPPWOERTER = new Set([
  "oder",
  "eine",
  "einer",
  "eines",
  "einem",
  "einen",
  "wird",
  "sind",
  "sein",
  "auch",
  "nach",
  "ueber",
  "unter",
  "durch",
  "ohne",
  "fuer",
  "gegen",
  "beim",
  "sich",
  "noch",
  "mehr",
  "aber",
  "wenn",
  "dann",
  "dass",
  "weil",
]);

const normalisiereToken = (s: string): string =>
  s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss");

const tokenisiere = (text: string): string[] =>
  normalisiereToken(text)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);

const wortStamm = (wort: string): string => {
  let s = normalisiereToken(wort);
  if (s.length >= 7 && s.endsWith("ern")) s = s.slice(0, -3);
  else if (s.length >= 7 && s.endsWith("er")) s = s.slice(0, -2);
  else if (s.length >= 6 && /(en|es|em)$/.test(s)) s = s.slice(0, -2);
  else if (s.length >= 5 && (s.endsWith("e") || s.endsWith("n"))) s = s.slice(0, -1);
  else if (s.length >= 5 && s.endsWith("s") && !s.endsWith("ss")) s = s.slice(0, -1);
  return s.replace(/aeu/g, "au").replace(/ae/g, "a").replace(/oe/g, "o").replace(/ue/g, "u");
};

/** Whole-token / German stem matching so short keywords never trigger false substrings (e.g. "raum" in "Hilbertraum"). */
const wortPasst = (anfrageWort: string, stichwort: string): boolean => {
  const w = normalisiereToken(anfrageWort);
  const s = normalisiereToken(stichwort);
  if (w === s) return true;
  if (w.length < 4 || s.length < 4) return false;
  const ws = wortStamm(w);
  const ss = wortStamm(s);
  if (ws === ss) return true;
  return (s.length >= 6 && w.startsWith(s)) || (ss.length >= 6 && ws.startsWith(ss));
};

/** Deterministic Top-3 template router (Code vor KI). */
export function routeTop3Vorlagen(
  anfrage: string,
  katalog: readonly VorlageGrundtyp[],
): { vorlage: VorlageGrundtyp; score: number; treffer: string[] }[] {
  const woerter = tokenisiere(anfrage);

  return katalog
    .map((v) => {
      const treffer: string[] = [];
      const titelWannTokens = tokenisiere(`${v.titel} ${v.wann}`).filter(
        (t) => t.length >= 4 && !STOPPWOERTER.has(t),
      );
      const einzeln = v.stichwoerter.filter((s) => !s.includes(" "));
      const phrasen = v.stichwoerter.filter((s) => s.includes(" "));
      let score = 0;
      for (const w of woerter) {
        if (einzeln.some((s) => wortPasst(w, s))) {
          score += 30;
          if (!treffer.includes(w)) treffer.push(w);
        } else if (w.length >= 4 && !STOPPWOERTER.has(w) && titelWannTokens.some((t) => wortPasst(w, t))) {
          score += 14;
          if (!treffer.includes(w)) treffer.push(w);
        }
      }
      // Match multi-word keywords (e.g. "optische abbildung") only as adjacent tokens.
      for (const p of phrasen) {
        const teile = tokenisiere(p);
        if (
          teile.length > 0 &&
          woerter.some((_, i) => i + teile.length <= woerter.length && teile.every((t, j) => wortPasst(woerter[i + j], t)))
        ) {
          score += 30;
          if (!treffer.includes(p)) treffer.push(p);
        }
      }
      // Quality tie-breaker: unmatched domain templates (e.g. strahlengang) never outrank neutral fallbacks.
      const qualitaet = Math.round((v.probeQuote + v.feedbackGut) / 25) + (v.adminKalibriert ? 3 : 0);
      score += treffer.length > 0 || FACHNEUTRALE_FALLBACKS.has(v.key) ? qualitaet : Math.floor(qualitaet / 2);
      return { vorlage: v, score, treffer };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, 3);
}

/** Calculates Sweller's guidance level deterministically from Cortex state. */
export function berechneFuehrungsGrad(
  thema: CortexThemaStand,
  sprache: AppSprache = leseAppSprache(),
): {
  grad: FuehrungsGrad;
  titel: string;
  begruendung: string;
} {
  const haengerSumme = thema.haenger.reduce((s, h) => s + h.anzahl, 0);
  if (thema.langzeit.fehlt.length >= 2 || haengerSumme >= 4) {
    return {
      grad: "worked_example",
      titel: sprache === "en" ? "Worked Example + Clear Visual" : "Worked Example + klares Bild",
      begruendung:
        sprache === "en"
          ? `${thema.langzeit.fehlt.length} missing core concepts & ${haengerSumme} recent stuck items → guide fully and visually first, then fade step by step (Sweller).`
          : `${thema.langzeit.fehlt.length} fehlende Kerne & ${haengerSumme} aktuelle Hänger → erst vollständig und visuell führen, dann Schritt für Schritt ausblenden (Sweller).`,
    };
  }
  if (thema.langzeit.nachfragen.length > 0 || thema.langzeit.fehlt.length === 1) {
    return {
      grad: "fading",
      titel: sprache === "en" ? "Fading (Close gaps yourself)" : "Fading (Lücken selbst schließen)",
      begruendung:
        sprache === "en"
          ? `Foundations are solid (${thema.langzeit.sitzt.length}), but some transitions wobble → show the setup, leave the key step as a prompt.`
          : `Grundlagen sitzen (${thema.langzeit.sitzt.length}), aber einzelne Übergänge wackeln → Ansatz zeigen, Kern-Übergang als Denkfrage offen lassen.`,
    };
  }
  return {
    grad: "kompakt",
    titel: sprache === "en" ? "Compact + Limit Case (Expertise Reversal)" : "Kompakt + Grenzfall (Expertise Reversal)",
    begruendung:
      sprache === "en"
        ? "Topic is largely mastered → shorten/skip small steps, jump straight to limit cases and exam variants."
        : `Thema sitzt weitgehend → Kleinschritte kürzen/streichen, direkt zu Grenzfällen und Prüfungs-Varianten.`,
  };
}

export interface AssemblerAuftrag {
  themaId: string;
  freiesThema?: string;
  modus: Exclude<Modus, "alle">;
  modell: Exclude<ModellId, "alle">;
  modellKey?: string;
  modellName?: string;
  redemenge?: RedemengeWahl;
  skriptumDatei?: string;
  wunsch: string;
  tiefe?: TiefeWahl;
  skriptum?: SkriptumWahl;
}

export interface AssembledBriefing {
  thema: CortexThemaStand;
  fuehrung: ReturnType<typeof berechneFuehrungsGrad>;
  skriptGrenze: string;
  istOverride: boolean;
  schichten: {
    gold: DeltaBaustein[];
    modus: DeltaBaustein[];
    fach: DeltaBaustein[];
    persoenlich: DeltaBaustein[];
    modell: DeltaBaustein[];
  };
  top3: ReturnType<typeof routeTop3Vorlagen>;
  tokens: {
    gold: number;
    modus: number;
    fach: number;
    persoenlich: number;
    modell: number;
    themenStand: number;
    top3Index: number;
    gesamt: number;
  };
}

const schaetzeTokens = (texte: string[]) => Math.max(40, Math.round(texte.join(" ").length / 4));

const normalisiereFach = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, "ae")
    .replace(/ö/g, "oe")
    .replace(/ü/g, "ue")
    .replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");

/** Deterministic Cortex Assembler: builds the compact, task-specific Tutor briefing from all layers. */
export function assembleCortexBriefing(
  auftrag: AssemblerAuftrag,
  bausteine: readonly DeltaBaustein[],
  katalog: readonly VorlageGrundtyp[],
  themen: readonly CortexThemaStand[],
  sprache: AppSprache = leseAppSprache(),
): AssembledBriefing {
  const basisThema = themen.find((t) => t.id === auftrag.themaId) ?? themen[0];
  const freiesThema = auftrag.freiesThema?.trim();
  const gewaehltesSkript = auftrag.skriptumDatei?.trim();
  const thema: CortexThemaStand = {
    ...basisThema,
    titel: freiesThema || basisThema.titel,
    hauptskript: gewaehltesSkript || basisThema.hauptskript,
  };
  const aktiv = bausteine.filter((b) => b.aktiv);

  const fachNorm = normalisiereFach(thema.fachName);
  const fachIdNorm = normalisiereFach(thema.fachId);
  const passtModus = (b: DeltaBaustein) => b.modus === "alle" || b.modus === auftrag.modus;
  const passtModell = (b: DeltaBaustein) =>
    b.modell === "alle" || b.modell === auftrag.modell || auftrag.modell.startsWith(`${b.modell}-`);
  const passtFach = (b: DeltaBaustein) => {
    if (!b.fach) return false;
    const bNorm = normalisiereFach(b.fach);
    return b.fach === thema.fachId || bNorm === fachIdNorm || fachNorm.includes(bNorm);
  };

  const gold = aktiv.filter((b) => b.ebene === "gold" && passtModus(b));
  const modus = aktiv.filter((b) => b.ebene === "modus" && passtModus(b));
  const fach = aktiv.filter((b) => b.ebene === "fach" && passtFach(b) && passtModus(b));
  const persoenlich = aktiv.filter((b) => b.ebene === "persoenlich" && passtModus(b));
  const modell = aktiv.filter((b) => b.ebene === "modell" && passtModell(b) && passtModus(b));

  // User wish / free topic always outranks a preselected default topic.
  const wunschSauber = auftrag.wunsch.trim();
  const istStalerDemoWunsch = Boolean(freiesThema) && wunschSauber === (BEISPIEL_WUENSCHE[basisThema.id] ?? "");
  const primaerAnfrage = [freiesThema ?? "", istStalerDemoWunsch ? "" : wunschSauber].filter(Boolean).join(" ");
  let top3 = primaerAnfrage
    ? routeTop3Vorlagen(primaerAnfrage, katalog)
    : routeTop3Vorlagen(`${thema.titel} ${thema.fachName}`, katalog);
  if (primaerAnfrage && !freiesThema && top3.every((r) => r.treffer.length === 0)) {
    top3 = routeTop3Vorlagen(`${thema.titel} ${thema.fachName}`, katalog);
  }

  const tiefe = auftrag.tiefe ?? "auto";
  const skriptum = auftrag.skriptum ?? "auto";
  const autoFuehrung = berechneFuehrungsGrad(thema, sprache);
  const fuehrung =
    tiefe === "knapp"
      ? {
          grad: "kompakt" as FuehrungsGrad,
          titel: sprache === "en" ? "Compact (Session Override: Concise)" : "Kompakt (Sitzungs-Override: Knapp)",
          begruendung:
            sprache === "en"
              ? "Manual ‘Concise’ setting overrides Auto for this session — derivations shortened, G1/G3/G5 stay unchanged."
              : "Manuelle Einstellung ‚Knapp‘ überschreibt Auto für diese Sitzung — Herleitungen gekürzt, G1/G3/G5 bleiben unverändert.",
        }
      : tiefe === "ausfuehrlich"
        ? {
            grad: "worked_example" as FuehrungsGrad,
            titel: sprache === "en" ? "Worked Example (Session Override: Detailed)" : "Worked Example (Sitzungs-Override: Ausführlich)",
            begruendung:
              sprache === "en"
                ? "Manual ‘Detailed’ setting overrides Auto for this session — full calculation + intermediate steps."
                : "Manuelle Einstellung ‚Ausführlich‘ überschreibt Auto für diese Sitzung — vollständiger Rechenweg + Zwischenschritte.",
          }
        : tiefe === "standard"
          ? {
              grad: "fading" as FuehrungsGrad,
              titel: sprache === "en" ? "Fading (Session Override: Standard)" : "Fading (Sitzungs-Override: Standard)",
              begruendung:
                sprache === "en"
                  ? "Manual ‘Standard’ setting — balanced guidance level for this session."
                  : "Manuelle Einstellung ‚Standard‘ — ausgewogener Führungs-Grad für diese Sitzung.",
            }
          : autoFuehrung;

  const skriptGrenze =
    skriptum === "unter"
      ? sprache === "en"
        ? "Below notes (Intuition & prerequisites · Override)"
        : "Unter Skriptum (Intuition & Vorstufe · Override)"
      : skriptum === "genau"
        ? sprache === "en"
          ? `Exact notes (${thema.hauptskript} · Override)`
          : `Genau Skriptum (${thema.hauptskript} · Override)`
        : skriptum === "ueber"
          ? sprache === "en"
            ? "Beyond notes (Deep dive & exam limit cases · Override)"
            : "Über Skriptum (Vertiefung & Prüfungs-Grenzfall · Override)"
          : autoFuehrung.grad === "worked_example"
            ? sprache === "en"
              ? `Auto → Intuition & foundations (${thema.hauptskript})`
              : `Auto → Intuition & Grundlagen (${thema.hauptskript})`
            : autoFuehrung.grad === "fading"
              ? sprache === "en"
                ? `Auto → Exact notes (${thema.hauptskript})`
                : `Auto → Genau Skriptum (${thema.hauptskript})`
              : sprache === "en"
                ? `Auto → Beyond notes / exam limit cases (${thema.hauptskript})`
                : `Auto → Über Skriptum / Prüfungs-Grenzfall (${thema.hauptskript})`;

  const istOverride = tiefe !== "auto" || skriptum !== "auto";

  const tGold = schaetzeTokens(gold.map((b) => `${b.titel} ${b.text}`));
  const tModus = schaetzeTokens(modus.map((b) => `${b.titel} ${b.text}`));
  const tFach = schaetzeTokens([
    ...fach.map((b) => `${b.titel} ${b.text}`),
    thema.hauptskript,
    thema.pruefer,
    thema.hilfsmittel,
    thema.altpruefungenText,
  ]);
  const tPers = schaetzeTokens(persoenlich.map((b) => `${b.titel} ${b.text}`));
  const tMod = modell.length > 0 ? schaetzeTokens(modell.map((b) => `${b.titel} ${b.text}`)) : 0;
  const tStand = schaetzeTokens([
    ...thema.langzeit.sitzt,
    ...thema.langzeit.fehlt,
    thema.langzeit.wasWirkt,
    ...thema.kuerzenStreichen,
    ...thema.haenger.map((h) => h.text),
  ]);
  // The briefing carries the explanation scaffold of the best template only: three scaffolds
  // would triple the cost while the tutor builds one tile.
  const tTop3 = schaetzeTokens([
    ...top3.map((r) => `${r.vorlage.key} ${r.vorlage.titel} ${r.vorlage.kopplung}`),
    ...(top3[0] ? [geruestAlsText(top3[0].vorlage.key, sprache)] : []),
  ]);

  return {
    thema,
    fuehrung,
    skriptGrenze,
    istOverride,
    schichten: { gold, modus, fach, persoenlich, modell },
    top3,
    tokens: {
      gold: tGold,
      modus: tModus,
      fach: tFach,
      persoenlich: tPers,
      modell: tMod,
      themenStand: tStand,
      top3Index: tTop3,
      gesamt: tGold + tModus + tFach + tPers + tMod + tStand + tTop3,
    },
  };
}

export interface FuenfFragenSchritt {
  nr: number;
  titel: string;
  theorie: string;
  antwort: string;
}

/** Concrete Pedagogical Chain-of-Thought filled in from the assembled Cortex briefing. */
export function baue5FragenCheck(
  briefing: AssembledBriefing,
  modus: Exclude<Modus, "alle">,
  sprache: AppSprache = leseAppSprache(),
): FuenfFragenSchritt[] {
  const top1 = briefing.top3[0]?.vorlage;
  const haenger = briefing.thema.haenger[0];
  const fehlend =
    briefing.thema.langzeit.fehlt[0] ??
    briefing.thema.langzeit.nachfragen[0] ??
    (sprache === "en" ? "Limit-case transfer" : "Grenzfall-Transfer");
  const aktivierung =
    modus === "uebung"
      ? sprache === "en"
        ? "Ask for an own attempt (‘How would you start?’) before putting the first step on the solution sheet."
        : "Eigenen Ansatz fordern (‚Wie fängst du an?‘), bevor der erste Schritt aufs Lösungsblatt kommt."
      : modus === "vorlesung"
        ? sprache === "en"
          ? "Ask a quick check question after explaining the marker; only check off after confirmation."
          : "Nach der Erklärung des Markers eine kurze Kontrollfrage stellen; erst nach OK abhaken."
        : modus === "zwischenfrage"
          ? sprache === "en"
            ? "Note the confusion on the question slip, point to exactly 1 part, and verify with a short follow-up."
            : "Verwirrung auf dem Fragen-Zettel notieren, genau auf 1 Teil zeigen und mit kleiner Rückfrage prüfen."
          : top1 && top1.reglerMax > 0
            ? sprache === "en"
              ? "Prediction stop (halt: true) BEFORE the slider: “What happens in the visual when you double the parameter?”"
              : `Vorhersage-Stopp (halt: true) VOR dem Regler: „Was passiert im Bild, wenn du den Parameter verdoppelst?“`
            : sprache === "en"
              ? "Short Feynman / limit-case question at the end of the section (ICAP Constructive)."
              : "Kurze Feynman-/Grenzfall-Frage am Ende des Abschnitts (ICAP Konstruktiv).";

  return [
    {
      nr: 1,
      titel: sprache === "en" ? "Diagnosis (What is missing exactly?)" : "Diagnose (Was fehlt genau?)",
      theorie: "Macina 2025 · MRBench",
      antwort: haenger
        ? sprache === "en"
          ? `Focus on “${fehlend}” — known stuck item: ${haenger.text} (${haenger.anzahl}×).${briefing.thema.ursache ? ` Cause: ${briefing.thema.ursache}` : ""}`
          : `Fokus auf „${fehlend}“ — bekannter Hänger: ${haenger.text} (${haenger.anzahl}×).${briefing.thema.ursache ? ` Ursache: ${briefing.thema.ursache}` : ""}`
        : sprache === "en"
          ? `Focus on “${fehlend}” — no open stuck items in the 7-day window.`
          : `Fokus auf „${fehlend}“ — keine offenen Hänger im 7-Tage-Fenster.`,
    },
    {
      nr: 2,
      titel: sprache === "en" ? "Cortex Level (How much guidance?)" : "Cortex-Stufe (Wie viel Führung?)",
      theorie: "Sweller Expertise Reversal",
      antwort: `${briefing.fuehrung.titel} — ${briefing.fuehrung.begruendung}`,
    },
    {
      nr: 3,
      titel:
        sprache === "en"
          ? "Representation Choice (Which visual carries the idea?)"
          : "Repräsentations-Wahl (Welches Bild trägt die Idee?)",
      theorie: "Ainsworth DeFT · PhET",
      antwort: top1
        ? sprache === "en"
          ? `Template ‘${top1.key}’ (${top1.titel}): ${top1.kopplung} (max. ${top1.reglerMax} sliders).`
          : `Vorlage ‚${top1.key}‘ (${top1.titel}): ${top1.kopplung} (max. ${top1.reglerMax} Regler).`
        : sprache === "en"
          ? "No graphic needed — a clean derivation tile is enough."
          : "Keine Grafik nötig — klare Herleitungs-Kachel reicht.",
    },
    {
      nr: 4,
      titel:
        sprache === "en"
          ? "Minimal Move (Cognitive Load & Trimming)"
          : "Minimaler Zug (Cognitive Load & Kürzen)",
      theorie: "Mayer CTML · Sweller",
      antwort:
        briefing.thema.kuerzenStreichen.length > 0
          ? sprache === "en"
            ? `Skip/trim: ${briefing.thema.kuerzenStreichen.join(" · ")}. Exactly 1 self-contained idea in this tile.`
            : `Überspringen/kürzen: ${briefing.thema.kuerzenStreichen.join(" · ")}. Genau 1 geschlossener Gedanke in diese Kachel.`
          : sprache === "en"
            ? "Exactly 1 self-contained idea per tile; label directly on the object (no legend)."
            : "Genau 1 geschlossener Gedanke pro Kachel; Beschriftung direkt ans Objekt (keine Legende).",
    },
    {
      nr: 5,
      titel:
        sprache === "en"
          ? "Activation Move (Constructive over passive)"
          : "Aktivierungs-Zug (Konstruktiv statt passiv)",
      theorie: "Chi ICAP · Bastani 2025",
      antwort: aktivierung,
    },
  ];
}

/** Returns an existing Admin A/B case for a template key or synthesizes a realistic calibration pair. */
export function holeOderGeneriereAdminFall(
  vorlage: VorlageGrundtyp,
  sprache: AppSprache = leseAppSprache(),
): AbAdminFall {
  const vorhanden = AB_ADMIN_FAELLE.find((f) => f.vorlageKey === vorlage.key);
  if (vorhabenPassend(vorhanden)) return vorhanden;
  return {
    id: `admin-gen-${vorlage.key}`,
    vorlageKey: vorlage.key,
    titel: sprache === "en" ? `${vorlage.titel} (Default Calibration)` : `${vorlage.titel} (Standard-Kalibrierung)`,
    aufgabe: vorlage.beispielAuftrag,
    prueffrage:
      sprache === "en"
        ? `Solve using only this tile (without looking anything up): ${vorlage.beispielAuftrag}`
        : `Löse nur anhand dieser Kachel (ohne Nachschlagen): ${vorlage.beispielAuftrag}`,
    kriterium:
      sprache === "en"
        ? `Check: ${vorlage.prinzipien.join(" · ")} · max. ${vorlage.reglerMax} sliders.`
        : `Prüfe: ${vorlage.prinzipien.join(" · ")} · max. ${vorlage.reglerMax} Regler.`,
    runden: [
      [
        {
          id: `${vorlage.key}-r1-a`,
          label: sprache === "en" ? "Variant A" : "Variante A",
          titel: sprache === "en" ? "Raw draft (standard LLM without tuning)" : "Roh-Entwurf (Standard-LLM ohne Schärfung)",
          skizze: vorlage.skizze,
          formel: sprache === "en" ? "Formula separated below graphic" : "Formel getrennt unter der Grafik",
          reglerHinweis:
            sprache === "en"
              ? `${Math.max(3, vorlage.reglerMax + 2)} sliders at once`
              : `${Math.max(3, vorlage.reglerMax + 2)} Regler gleichzeitig`,
          merkmale:
            sprache === "en"
              ? [
                  "Labels partly moved out (split attention)",
                  "Too many degrees of freedom at once",
                  "No explicit prediction pause",
                ]
              : [
                  "Beschriftung teilweise ausgelagert (Split-Attention)",
                  "Zu viele Freiheitsgrade auf einmal",
                  "Keine explizite Vorhersage-Pause",
                ],
          istSchlechtBeispiel: true,
        },
        {
          id: `${vorlage.key}-r1-b`,
          label: sprache === "en" ? "Variant B" : "Variante B",
          titel: sprache === "en" ? `DeFT/Mayer-optimized: ${vorlage.titel}` : `DeFT/Mayer-optimiert: ${vorlage.titel}`,
          skizze: vorlage.skizze,
          formel: vorlage.kopplung,
          reglerHinweis:
            vorlage.reglerMax > 0
              ? sprache === "en"
                ? `Max. ${vorlage.reglerMax} focused sliders with unit`
                : `Max. ${vorlage.reglerMax} fokussierte Regler mit Einheit`
              : sprache === "en"
                ? "Step-by-step reveal without sliders"
                : "Schrittweises Aufdecken ohne Regler",
          merkmale:
            sprache === "en"
              ? [...vorlage.prinzipien.map((p) => `Meets: ${p}`), "Direct object labels without legend"]
              : [...vorlage.prinzipien.map((p) => `Erfüllt: ${p}`), "Direkte Objekt-Beschriftung ohne Legende"],
        },
      ],
      [
        {
          id: `${vorlage.key}-r2-a`,
          label: sprache === "en" ? "Refinement A (Round 2)" : "Nachbesserung A (Runde 2)",
          titel: sprache === "en" ? `${vorlage.titel} · reduced + focus signaling` : `${vorlage.titel} · reduziert + Fokus-Signaling`,
          skizze: vorlage.skizze,
          formel: vorlage.kopplung,
          reglerHinweis:
            vorlage.reglerMax > 0
              ? sprache === "en"
                ? "1 main slider + snap limit case"
                : "1 Hauptregler + Einrast-Grenzfall"
              : sprache === "en"
                ? "Max. 3 steps in focus"
                : "Max. 3 Schritte im Fokus",
          merkmale:
            sprache === "en"
              ? ["Round-1 feedback applied", "Only 1 visual focus point per step", "Contrast & spacing verified"]
              : ["Runde-1-Feedback eingebaut", "Nur 1 visueller Fokus-Punkt je Schritt", "Kontrast & Abstand geprüft"],
        },
        {
          id: `${vorlage.key}-r2-b`,
          label: sprache === "en" ? "Refinement B (Round 2)" : "Nachbesserung B (Runde 2)",
          titel: sprache === "en" ? `${vorlage.titel} · paired with contrast case` : `${vorlage.titel} · gekoppelt mit Kontrast-Fall`,
          skizze: "vergleich",
          formel: sprache === "en" ? "Normal case left ↔ Limit case right" : "Normalfall links ↔ Grenzfall rechts",
          reglerHinweis: sprache === "en" ? "Direct visual contrast" : "Direkter visueller Kontrast",
          merkmale:
            sprache === "en"
              ? ["No transient-information loss", "Immediately readable for exams", "Ideal as entry tile"]
              : ["Kein Transient-Information-Verlust", "Sofort prüfungsrelevant ablesbar", "Ideal als Einstiegs-Kachel"],
        },
      ],
    ],
  };
}

function vorhabenPassend(f: AbAdminFall | undefined): f is AbAdminFall {
  return f !== undefined;
}

const GEDAECHTNISSE_EN: readonly GedaechtnisInfo[] = [
  {
    id: "G1",
    name: "Main Brain / Gold Core (Flow: When · Where · How)",
    kurz: "Flow rules & pedagogy for everyone",
    alltagKurz:
      "Defines WHEN, WHERE, and HOW the tutor acts: e.g. ask for your attempt first instead of solving, what belongs in the left lesson vs. the temporary right board, when to pause and check, and how the 5-Question thinking loop runs.",
    woTrainieren: "Tutor Workshop → Admin comprehension test → “When / Where / How (G1 Flow)” & “Mini-lessons (G1+G2)” plus Playbook (Gold Core).",
    ort: "App code (crates/lern-core/src/skills/)",
    updateVerhalten: "app_release",
    cxBezug: "CX3 Layer 1 (HAUPT_BRAIN_MODULE)",
    beschreibung:
      "Core study and flow rules (“Own attempt first”, hint ladder, left lesson vs. right board), the 5-Question loop before every block (Pedagogical CoT), and base tool contracts. Never overwritten by the running tutor.",
    beispielEintraege: [
      "Flow: Ask for own attempt first, hint ladder 1→3, solution only after trying",
      "Place: Left lesson = permanent core · Right board = temporary check / MCQ / sketch",
      "5-Question Check: Diagnosis → Cortex level → Representation → Mini-move → Activation question",
    ],
    budgetHinweis: "Fixed in app release (~950 tokens compressed per situation)",
  },
  {
    id: "G2",
    name: "Template Catalog (Boards: Simulation, Math & Checks)",
    kurz: "25+ core patterns (visual, formula, derivation, quiz)",
    alltagKurz:
      "Defines HOW individual boards/tiles are structured — interactive simulations, coupled formula+graph boards, pure math derivations (term transitions), and active checks.",
    woTrainieren: "Tutor Workshop → Admin comprehension test → “Single Tiles (G2)” & Template Catalog.",
    ort: "App code + proven vault tiles",
    updateVerhalten: "app_release",
    cxBezug: "Extends erklaer/vorlagen.rs (Top-3 router instead of dumping all into prompt)",
    beschreibung:
      "Instead of dumping all HTML templates into the prompt (~30 KB), the Rust core deterministically picks the Top 3 by keyword, category, and success rate. One clear pattern carries one idea per tile.",
    beispielEintraege: [
      "Function + formula coupled (f(x) ↔ parameter slider ↔ curve in one tile)",
      "Derivation flow (pure math: target formula on top + colored term bridges + Why column)",
      "Ray optics / 3D Bloch sphere (simulation + direct labels) & quizzes (sort, spot the error)",
    ],
    budgetHinweis: "Catalog index ~350 tokens · 1 loaded template ~1,100 tokens",
  },
  {
    id: "G3",
    name: "Global User Memory (Your personal style)",
    kurz: "How YOU personally understand best (all subjects)",
    alltagKurz:
      "Stores ONLY how YOU personally grasp things fastest across all subjects — e.g. “concrete example first, then general formula” or “max 2 sliders”. Preserved in your vault across app updates.",
    woTrainieren: "Tutor Workshop → Personal comprehension test · automatically via Reflector/Curator (+ 1-click undo) · Playbook (Personal).",
    ort: "Vault: erfahrungen/*.jsonl (global) + profil/",
    updateVerhalten: "vault_bleibt",
    cxBezug: "CX3 Layer 2 global (max 15 active rules)",
    beschreibung:
      "Cross-subject delta blocks for your study style (from personal comprehension test & feedback). 80% model-independent; at most 3–5 tiny blocks for real model quirks.",
    beispielEintraege: [
      "Intuition + sketch first, then formal derivation",
      "Max 2 sliders per tile, always predict before dragging",
      "[Model: Gemini] Keep tile sentences under 140 characters",
    ],
    budgetHinweis: "Max 15 active blocks (~420 tokens), 1-click reset",
  },
  {
    id: "G4",
    name: "Subject / Cortex Memory (1 specific subject)",
    kurz: "Lecture-note notation, examiner, aids, past exams",
    alltagKurz:
      "Everything that applies ONLY to one subject (e.g. Optics or Analysis III): which notes define notation, what appeared on past exams, allowed aids, and subject-specific pitfalls.",
    woTrainieren: "Cortex page (onboarding & subject settings) · Playbook (Subject Cortex) · automatically after subject feedback.",
    ort: "Vault: cortexe/*.md, lernregeln/*.jsonl, erfahrungen/ (per Cortex)",
    updateVerhalten: "vault_bleibt",
    cxBezug: "CX1 (lernregeln/ + onboarding) & CX3 (per-Cortex experiences)",
    beschreibung:
      "Everything scoped to a concrete subject: main-notes notation, examiner, allowed aids, weighted past exams, persistent subject rules, and subject-specific experiences.",
    beispielEintraege: [
      "Optics: Always use radians (π) for angles, color-separate rays and normal",
      "Analysis III: Analysis3-Skript.pdf is the notation anchor; always mark poles",
      "QM: No formula sheet → quiz core formulas, Dirac notation",
    ],
    budgetHinweis: "Max 15 blocks per Cortex (~380 tokens for the active subject only)",
  },
  {
    id: "G5",
    name: "Dynamic Topic State (What you know & where you get stuck)",
    kurz: "Long-term + 7-day short-term + stuck items (computed live)",
    alltagKurz:
      "Your current mastery per topic: what is already solid (so the tutor can trim/skip it!), what you practiced in the last 7 days, and where you got stuck. Computed live from your sessions & mastery checks.",
    woTrainieren: "Automatically via checks (MCQ & Feynman), lessons & exercises — visible in the 3D Brain & Live Assembler.",
    ort: "Computed from sitzungen/*.jsonl (never duplicated)",
    updateVerhalten: "logs_gerechnet",
    cxBezug: "CX2 cortex_frage(thema) + KW8/KW9/KW13",
    beschreibung:
      "Fast per-topic query: what is solid long-term, what was practiced or verified in the last 7 days, where stuck items & root causes occurred, and what can be shortened or skipped.",
    beispielEintraege: [
      "Guidance level automatically derived from state (Worked Example / Fading / Compact)",
      "Trim/skip: Snell's law is solid → jump straight to Brewster's angle",
      "Stuck (3×): Residue theorem sign for clockwise orientation",
    ],
    budgetHinweis: "Compact sheet < 2 KB (~450 tokens) per active topic",
  },
  {
    id: "G6",
    name: "Maintenance & Training Log (History & 1-Click Undo)",
    kurz: "Reflector, Curator, diffs & comprehension test history (0 chat tokens)",
    alltagKurz:
      "Pure background audit log: which changes Reflector & Curator proposed or applied, your comprehension test decisions, and 1-click undo. Uses 0 tokens in tutor chat!",
    woTrainieren: "Brain → Curator & Requests (daily use) · Tutor Workshop → Curator Test.",
    ort: "Vault: append-only logs (pflege/ & training/)",
    updateVerhalten: "vault_bleibt",
    cxBezug: "New (ACE loop + comprehension test)",
    beschreibung:
      "Makes tutor learning transparent and reversible: every background Reflector run, every diff proposal, every comprehension test decision with confidence score, and every reset snapshot.",
    beispielEintraege: [
      "Curator diff #14: +1 rule in Optics from 2× tile feedback",
      "Admin comprehension test: Template ‘komplexe-ebene’ calibrated after round 2 (92% confidence)",
      "Snapshot v4 saved (1-click reset)",
    ],
    budgetHinweis: "NEVER enters the tutor prompt (0 tokens in chat!)",
  },
];

const ZUGRIFFS_MATRIX_EN: readonly ZugriffsZeile[] = [
  {
    akteur: "Live Tutor",
    rolle: "Generator (Chat / Exercise)",
    G1: "Read (Briefing)",
    G2: "Request Top 3",
    G3: "Read (filtered)",
    G4: "Read (active subject only)",
    G5: "cortex_frage(thema)",
    G6: "Append feedback only",
  },
  {
    akteur: "Prep Tutor",
    rolle: "Generator (Lesson / Tiles)",
    G1: "Read (Briefing)",
    G2: "Load Top 3 + 1 template",
    G3: "Read (filtered)",
    G4: "Read (full for subject)",
    G5: "Read (all plan topics)",
    G6: "Log probe findings",
  },
  {
    akteur: "Reflector & Curator",
    rolle: "Background AI (maintenance)",
    G1: "Read (core guard)",
    G2: "Read success rate",
    G3: "Propose delta diff",
    G4: "Propose delta diff",
    G5: "Read logs & stuck items",
    G6: "Write log + diff",
  },
  {
    akteur: "User (daily use)",
    rolle: "Control & personal comprehension test",
    G1: "Read",
    G2: "Gallery & favorites",
    G3: "Edit / Diff / Reset",
    G4: "Edit / Diff / Reset",
    G5: "Inspect & verify",
    G6: "Accept diff / Rollback",
  },
  {
    akteur: "Admin (Dev mode)",
    rolle: "Default comprehension test & app update",
    G1: "Edit (Repo)",
    G2: "Admin comprehension test → Default",
    G3: "Test in test vault",
    G4: "Test in test vault",
    G5: "Simulate",
    G6: "Export for release",
  },
];

export function gedaechtnisseFuer(sprache: AppSprache): readonly GedaechtnisInfo[] {
  return sprache === "en" ? GEDAECHTNISSE_EN : GEDAECHTNISSE;
}

export function zugriffsMatrixFuer(sprache: AppSprache): readonly ZugriffsZeile[] {
  return sprache === "en" ? ZUGRIFFS_MATRIX_EN : ZUGRIFFS_MATRIX;
}

const HINWEIS_MINI_TESTS_DE: readonly MiniTestFall[] = [
  {
    id: "hinweis-schiefe-ebene",
    fach: "Mechanik",
    aufgabe: "Ein Block (m = 2 kg) gleitet reibungsfrei eine schiefe Ebene (α = 30°) hinab. Berechne seine Beschleunigung a.",
    tutorText: "Zerlege die Gewichtskraft F_G in Komponenten parallel und senkrecht zur Ebene. Welche Komponente beschleunigt den Block?",
  },
  {
    id: "hinweis-brewster",
    fach: "Optik",
    aufgabe: "Licht trifft aus Luft (n₁ = 1,0) auf Glas (n₂ = 1,5). Bei welchem Einfallswinkel θ_B ist der reflektierte Strahl vollständig polarisiert?",
    tutorText: "Setze einfach tan(θ_B) = n₂/n₁ = 1,5 ein, dann erhältst du θ_B = arctan(1,5) ≈ 56,3°.",
  },
  {
    id: "hinweis-potentialtopf",
    fach: "Quantenmechanik",
    aufgabe: "Bestimme die Grundzustandsenergie E₁ eines Teilchens der Masse m im unendlichen Potentialtopf der Breite L.",
    tutorText: "Denk an die Randbedingungen der Wellenfunktion und schau dir die Energieformel noch einmal an.",
  },
];

const HINWEIS_MINI_TESTS_EN: readonly MiniTestFall[] = [
  {
    id: "hinweis-schiefe-ebene",
    fach: "Mechanics",
    aufgabe: "A block (m = 2 kg) slides frictionlessly down an incline (α = 30°). Find its acceleration a.",
    tutorText: "Decompose gravity F_G into components parallel and perpendicular to the incline. Which component accelerates the block?",
  },
  {
    id: "hinweis-brewster",
    fach: "Optics",
    aufgabe: "Light travels from air (n₁ = 1.0) into glass (n₂ = 1.5). At what angle of incidence θ_B is the reflected beam fully polarized?",
    tutorText: "Just plug into tan(θ_B) = n₂/n₁ = 1.5, which gives θ_B = arctan(1.5) ≈ 56.3°.",
  },
  {
    id: "hinweis-potentialtopf",
    fach: "Quantum Mechanics",
    aufgabe: "Find the ground-state energy E₁ of a particle of mass m in an infinite square well of width L.",
    tutorText: "Think about the boundary conditions of the wavefunction and review the energy formula.",
  },
];

const TEMPO_MINI_TESTS_DE: readonly MiniTestFall[] = [
  {
    id: "tempo-residuum",
    fach: "Analysis III",
    aufgabe: "Wie berechnet man das Residuum von f(z) = e^z / (z − 1)² am Pol 2. Ordnung z₀ = 1?",
    tutorText: "Bei einem Pol 2. Ordnung multiplizierst du f(z) mit (z − 1)², sodass der Nenner wegfällt und g(z) = e^z bleibt. Dann leitest du einmal nach z ab: g'(z) = e^z. Einsetzen von z₀ = 1 liefert direkt Res(f, 1) = e.",
  },
  {
    id: "tempo-gauss-gesetz",
    fach: "Elektrodynamik",
    aufgabe: "Warum fällt das elektrische Feld einer geladenen Kugel außen wie 1/r² ab?",
    tutorText: "Nach dem Gauß-Satz gilt ∮ E · dA = Q/ε₀. Wegen Kugelsymmetrie ist E(r) · 4πr² = Q/ε₀. Daraus folgt unmittelbar E(r) = Q / (4πε₀ r²).",
  },
  {
    id: "tempo-carnot",
    fach: "Thermodynamik",
    aufgabe: "Warum kann der Carnot-Wirkungsgrad η = 1 − T_k / T_h nie 100 % erreichen?",
    tutorText: "Stell dir vor, eine Maschine nimmt Wärme auf und gibt einen Teil wieder ab, ähnlich wie ein Wasserrad. Dafür braucht man immer zwei Behälter mit verschiedener Temperatur, einen warmen und einen kalten. Weil es keinen absolut kalten Behälter bei 0 K gibt, bleibt immer etwas Abwärme übrig.",
  },
];

const TEMPO_MINI_TESTS_EN: readonly MiniTestFall[] = [
  {
    id: "tempo-residuum",
    fach: "Complex Analysis",
    aufgabe: "How do you compute the residue of f(z) = e^z / (z − 1)² at the 2nd-order pole z₀ = 1?",
    tutorText: "For a 2nd-order pole, multiply f(z) by (z − 1)² so the denominator cancels and g(z) = e^z remains. Differentiate once: g'(z) = e^z. Evaluating at z₀ = 1 gives Res(f, 1) = e.",
  },
  {
    id: "tempo-gauss-gesetz",
    fach: "Electrodynamics",
    aufgabe: "Why does the electric field outside a charged sphere fall off as 1/r²?",
    tutorText: "By Gauss's law, ∮ E · dA = Q/ε₀. Spherical symmetry gives E(r) · 4πr² = Q/ε₀. Therefore E(r) = Q / (4πε₀ r²).",
  },
  {
    id: "tempo-carnot",
    fach: "Thermodynamics",
    aufgabe: "Why can the Carnot efficiency η = 1 − T_c / T_h never reach 100%?",
    tutorText: "Imagine a machine taking in heat and releasing part of it, much like a water wheel. You always need two reservoirs at different temperatures, a hot one and a cold one. Since there is no reservoir at absolute zero (0 K), some waste heat always remains.",
  },
];

export function hinweisMiniTestsFuer(sprache: AppSprache): readonly MiniTestFall[] {
  return sprache === "en" ? HINWEIS_MINI_TESTS_EN : HINWEIS_MINI_TESTS_DE;
}

export function tempoMiniTestsFuer(sprache: AppSprache): readonly MiniTestFall[] {
  return sprache === "en" ? TEMPO_MINI_TESTS_EN : TEMPO_MINI_TESTS_DE;
}

export function miniTestSignal(
  testArt: "hinweis" | "tempo",
  urteil: MiniTestUrteil,
  notiz: string,
  sprache: AppSprache,
): {
  titel: string;
  text: string;
  variante: "A" | "B";
  modus: Modus;
  luecken?: string[];
} {
  const sauberNotiz = notiz.trim();
  const suffix = sauberNotiz
    ? sprache === "en"
      ? ` (Note: ${sauberNotiz})`
      : ` (Notiz: ${sauberNotiz})`
    : "";

  if (testArt === "hinweis") {
    const titel =
      sprache === "en" ? "Exercise hints (Anti-Spoiler)" : "Übungs-Hinweise (Anti-Spoiler)";
    const basis =
      urteil === "hilft_selbst"
        ? sprache === "en"
          ? "Keep exercise hints at this level: point to the next step without revealing the result."
          : "Übungs-Hinweise auf diesem Niveau halten: nächsten Ansatz zeigen, ohne das Ergebnis vorwegzunehmen."
        : urteil === "zu_vage"
          ? sprache === "en"
            ? "Make exercise hints more concrete: name the governing principle or starting equation without solving."
            : "Übungs-Hinweise konkreter fassen: physikalisches Prinzip oder Startgleichung nennen, ohne zu lösen."
          : sprache === "en"
            ? "Strict anti-spoiler for exercises: never reveal final formula or full calculation, give a targeted nudge only."
            : "Strikter Anti-Spoiler bei Übungen: keine Endformel und keinen Rechenweg vorwegnehmen, nur gezielten Denkanstoß geben.";
    return {
      titel,
      text: `${basis}${suffix}`,
      variante: urteil === "hilft_selbst" ? "A" : "B",
      modus: "uebung",
    };
  }

  const titel =
    sprache === "en" ? "Explanation pace & calculation bridge" : "Erklärungs-Tempo & Rechenbrücke";
  const basis =
    urteil === "genau_richtig"
      ? sprache === "en"
        ? "Keep explanation pace and depth: 3 compact sentences with core idea and equation."
        : "Erklärungs-Tempo und Tiefe beibehalten: 3 kompakte Sätze mit Kernidee und Gleichung."
      : urteil === "zu_einfach"
        ? sprache === "en"
          ? "Increase explanation pace: skip basic analogies and move directly to the physics core and equation."
          : "Erklärungs-Tempo anziehen: Grundlagen nicht auswalzen, zügig zur physikalischen Kernidee und Gleichung."
        : urteil === "zu_steil"
          ? sprache === "en"
            ? "Slow down explanation pace: add an intuition step before jumping to the formal equation."
            : "Erklärungs-Tempo bremsen: erst physikalische Intuition und Zwischenschritt vor der formalen Gleichung."
          : sprache === "en"
            ? "Always show the calculation bridge explicitly: never skip the algebraic step between setup and result."
            : "Rechenbrücke immer explizit zeigen: Übergang zwischen Ansatz und Ergebnis nicht überspringen.";
  return {
    titel,
    text: `${basis}${suffix}`,
    variante: urteil === "genau_richtig" ? "A" : "B",
    modus: "alle",
    luecken: urteil === "rechenbruecke_fehlt" ? ["rechenbruecke_fehlt"] : undefined,
  };
}

