import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { pdfLeiste } from "../brett/pdf-leiste";
import { explorerApi } from "../explorer/api";
import { ablauf } from "./spiel/ablauf";
import { devSeite } from "./spiel/DevSeiten";
import { latexVariante, legeLatexBrett, oeffneLatexEcht } from "./spiel/LatexEcht";
import { legeLektionBrett, legeUebungBrett, lektionWahl } from "./spiel/lektion-uebung";
import { legePruefungBrett } from "./spiel/wiederholen-pruefung";
import { TutorDenkBalken, type TutorDenken } from "./TutorDenkBalken";
import { WorkflowBuehne, workflowBuehne, type DenkZeile } from "./WorkflowBuehne";
import "./dev-pfade.css";

export interface PfadUnterstufe {
  id: string;
  phase?: string;
  titel: string;
  beschreibung: string;
  fixMarker?: string;
  zielSelektor?: string;
  /** When true, the step is shown on WorkflowBuehne directly, so TutorDenkBalken stays hidden to avoid duplication. */
  aufBuehne?: boolean;
  denken?: TutorDenken;
  ausfuehren: () => (() => void) | void;
}

export interface DevPfad {
  id: string;
  bereich: "workflow";
  titel: string;
  kurz: string;
  stufen: readonly PfadUnterstufe[];
}

interface HighlightBox {
  top: number;
  left: number;
  width: number;
  height: number;
  tagInnen: boolean;
}

type StufenStatus = "offen" | "erledigt" | "uebersprungen";

const HIGHLIGHT_RAND = 3;

const ORT_ID: Record<string, string> = {
  Home: "heute",
  Heute: "heute",
  Tutor: "tutor",
  Dateien: "dateien",
  Files: "dateien",
  Gehirn: "gehirn",
  Brain: "gehirn",
  Fächer: "faecher",
  Subjects: "faecher",
};

function geheZuOrt(ort: string): boolean {
  devSeite.zeige(null);
  const id = ORT_ID[ort] ?? ort.toLowerCase();
  const knopf =
    document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[data-ort="${id}"]`) ??
    document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[aria-label="${ort}"]`);
  if (!knopf) return false;
  knopf.click();
  return true;
}

function klickeKnopf(muster: RegExp, bereichSelektor?: string, restVersuche = 16): () => void {
  let timer: number | undefined;
  let abgebrochen = false;
  const versuche = (noch: number) => {
    if (abgebrochen) return;
    const wurzel: ParentNode | null = bereichSelektor ? document.querySelector(bereichSelektor) : document;
    if (wurzel) {
      for (const k of wurzel.querySelectorAll<HTMLButtonElement>("button")) {
        const text = `${k.getAttribute("aria-label") ?? ""} ${k.textContent ?? ""}`.trim();
        if (muster.test(text) && !k.disabled) {
          k.click();
          return;
        }
      }
    }
    if (noch > 0) timer = window.setTimeout(() => versuche(noch - 1), 90);
  };
  versuche(restVersuche);
  return () => {
    abgebrochen = true;
    if (timer !== undefined) window.clearTimeout(timer);
  };
}

function messeZiel(selektor?: string): HighlightBox | null {
  if (!selektor || typeof document === "undefined") return null;
  const el = document.querySelector<HTMLElement>(selektor);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  if (r.width < 2 || r.height < 2) return null;
  const top = Math.max(2, r.top - HIGHLIGHT_RAND);
  return {
    top,
    left: Math.max(2, r.left - HIGHLIGHT_RAND),
    width: Math.min(window.innerWidth - 284, r.width + HIGHLIGHT_RAND * 2),
    height: r.height + HIGHLIGHT_RAND * 2,
    tagInnen: top < 28,
  };
}

/** Ensures the dev lesson board is open with the requested variant and jumps to step `n`. */
async function lektionSchritt(n: number, wahl?: { anfang?: number; mitte?: number; ende?: number }) {
  workflowBuehne.setze(null);
  geheZuOrt("Tutor");
  pdfLeiste.schliesse();
  const neu = { ...lektionWahl, ...wahl };
  const wechsel =
    ablauf.jetzt()?.titel !== "Lektion" ||
    neu.anfang !== lektionWahl.anfang ||
    neu.mitte !== lektionWahl.mitte ||
    neu.ende !== lektionWahl.ende;
  if (wechsel) await legeLektionBrett(neu);
  if (n > 1) await ablauf.gehe(n);
}

/** Ensures the dev exercise board is open and jumps to step `n`. */
async function uebungSchritt(n: number) {
  workflowBuehne.setze(null);
  geheZuOrt("Tutor");
  pdfLeiste.schliesse();
  if (ablauf.jetzt()?.titel !== "Übung") await legeUebungBrett();
  if (n > 1) await ablauf.gehe(n);
}

/** Opens the first available PDF from local vaults inside the right/left PDF sidebar. */
async function zeigeErstesPdfInLeiste() {
  workflowBuehne.setze(null);
  geheZuOrt("Tutor");
  try {
    const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
    for (const v of vaults) {
      const baum = await explorerApi.baum(v.id);
      const pdf = baum.dateien.find((d) => d.da && /\.pdf$/i.test(d.pfad));
      if (pdf) {
        pdfLeiste.zeige(pdf.pfad, 1, "ich", undefined, { kennung: pdf.kennung, cortex: pdf.cortex ?? undefined });
        return;
      }
    }
  } catch {
    // Fallback outside Tauri: open the sidebar picker directly.
  }
  pdfLeiste.oeffne();
}

const LEKTION_DENKEN: DenkZeile[] = [
  {
    id: "einordnen",
    titel: "1. Thema einordnen",
    text: "Ich habe deine Anfrage eingeordnet: Fach Elektrostatik → Thema „Gaußsches Gesetz & Vollkugel (innen/außen)“.",
    quelle: "Router → Cortex Elektrostatik",
  },
  {
    id: "vorwissen",
    titel: "2. Vorwissen aus Cortex prüfen",
    text: "Ich habe herausgefunden: Punktladung (Coulomb) und Kugelfläche 4πr² solltest du können (sitzt ✓). Homogene Ladungsdichte ρ war zuletzt wackelig.",
    quelle: "Assembler → Cortex-Wissensstand",
  },
  {
    id: "wiederholen",
    titel: "3. Fällige Wiederholungen prüfen",
    text: "Ich habe herausgefunden: 2 Karten sind heute fällig (Fluss-Vorzeichen, ρ = Q/V). Ich baue sie kurz als Aufwärmer am Anfang ein.",
    quelle: "Assembler → FSRS-Fälligkeiten",
  },
  {
    id: "notation",
    titel: "4. Notation & Hauptskriptum laden",
    text: "Ich habe herausgefunden: Deine Notation im Hauptskript T3 ist E(r), Q_ein, φ(r), ε₀ (SI). Quelle: Hauptskript Kap. 3.2, S. 42.",
    quelle: "Cortex-Steckbrief → Hauptskript (Prio 1)",
  },
  {
    id: "plan",
    titel: "5. Ablauf-Plan steht",
    text: "Alles beisammen (~10 min). Ich starte jetzt das Whiteboard und decke Schritt für Schritt (A, B, C) auf.",
    quelle: "Lehrplan bereit",
  },
];

const UEBUNG_DENKEN: DenkZeile[] = [
  {
    id: "blatt",
    titel: "1. Übungsblatt & Aufgaben erkennen",
    text: "Ich habe Blatt 1 erkannt (3 Aufgaben: 1 Vollkugel/Kugelschale, 2 Kondensator, 3 Ring) und deine Antwort gelesen: „innen Q_ein ist unklar“.",
    quelle: "Übungsblatt 1 (A4-Seiten)",
  },
  {
    id: "luecken",
    titel: "2. Cortex & Lücken abgleichen",
    text: "Ich habe herausgefunden: Außenfeld & Gauß-Ansatz sitzen. Nur „eingeschlossene Ladung innen“ hakte letzte Woche → genau dafür lege ich 4 kurze Theorie-Kacheln links neben das Blatt.",
    quelle: "Assembler → Cortex Elektrostatik",
  },
  {
    id: "notation",
    titel: "3. Notation & Whiteboard-Layout aufbauen",
    text: "Ich habe herausgefunden: Deine Notation ist E, Q_ein, ε₀. Layout bereit: links Lektion/Theorie, Mitte A4-Blatt + liniertes Lösungsblatt, rechts Tutor-Rand.",
    quelle: "4-Bereiche-Whiteboard bereit",
  },
];

const PRUEFUNG_DENKEN: DenkZeile[] = [
  {
    id: "klausur",
    titel: "1. Altklausur & Aufgespart-Status prüfen",
    text: "Ich habe die Altklausur Elektrostatik (vom eigenen Prof, 90 min, 30 Punkte) geladen — sie war noch als „aufgespart“ markiert.",
    quelle: "Cortex → Altprüfungen",
  },
  {
    id: "regeln",
    titel: "2. Prüfungsregeln & erlaubte Hilfsmittel aus Cortex holen",
    text: "Ich habe herausgefunden: In dieser Prüfung sind Formelsammlung + 1 eigenes A4-Merkblatt erlaubt (Taschenrechner & Skript nein). Tutor wird bis zur Abgabe stumm geschaltet.",
    quelle: "Cortex-Steckbrief → Prüfungsregeln",
  },
];

/**
 * The 6 authoritative A→B workflows (16. 12. 2026, docs/workflows/01..06-*.md),
 * broken down into fine-grained Phase & sub-steps (1.1, 1.2, 2.1, 2.2, ...) so every step
 * from initial input through tutor reasoning to whiteboard and brain-finish is visibly clickable.
 */
export const STANDARD_PFADE: readonly DevPfad[] = [
  {
    id: "wf-1-lektion",
    bereich: "workflow",
    titel: "1 · Lektion & Frage (A → B)",
    kurz: "18 Schritte: Input → Tutor denkt (2.1–2.5) → Whiteboard → 4 Enden + Gehirn",
    stufen: [
      {
        id: "wf1-1-1-input-wahl",
        phase: "Phase 1 · A: Start & Input wählen",
        titel: "1.1 Start: Welcher Input? (PDF vs. Frage vs. Thema)",
        beschreibung: "Egal ob Startkarte, Chat, Dateien oder Cortex: zuerst entscheidest du, ob du aus einem PDF/Kapitel lernst, einfach eine Frage stellst oder ein Cortex-Thema nimmst.",
        aufBuehne: true,
        denken: { phase: "Phase 1 · Input", kurz: "Start-Auswahl: PDF/Kapitel, einfache Frage oder Cortex-Thema." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          workflowBuehne.setze({
            art: "lektion-input",
            modus: "wahl",
            einstieg: "Einstiegsweg-Invarianz: Startkarte, Dateien, Home, Cortex und Chat landen alle genau hier.",
          });
        },
      },
      {
        id: "wf1-1-2a-pdf-kapitel",
        phase: "Phase 1 · A: Start & Input wählen",
        titel: "1.2a Abzweig PDF → Kapitel im Skript anhaken",
        beschreibung: "Wählst du ein PDF, klappt die Kapitel-Liste auf und du hakst gezielt an, welche Kapitel drankommen.",
        aufBuehne: true,
        denken: { phase: "Phase 1 · PDF-Kapitel", kurz: "Kapitel-Auswahl aus dem Hauptskriptum." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({ art: "lektion-input", modus: "pdf" });
        },
      },
      {
        id: "wf1-1-2b-einfache-frage",
        phase: "Phase 1 · A: Start & Input wählen",
        titel: "1.2b Abzweig Einfache Frage (ohne PDF)",
        beschreibung: "Hast du nur eine schnelle Frage, tippst oder sprichst du sie direkt — ohne Kapitel-Menü.",
        aufBuehne: true,
        denken: { phase: "Phase 1 · Einfache Frage", kurz: "Direkte Frage ohne Kapitel-Dialog." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({ art: "lektion-input", modus: "frage" });
        },
      },
      {
        id: "wf1-1-3-tiefe",
        phase: "Phase 1 · A: Start & Input wählen",
        titel: "1.3 Rückfrage: Wie genau erklärt? (Knapp / Normal / Tief)",
        beschreibung: "Kurze optionale Rückfrage, wie ausführlich die Lektion werden soll.",
        aufBuehne: true,
        denken: { phase: "Phase 1 · Tiefe", kurz: "Wähle Knapp, Normal oder Tief mit Herleitung." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({ art: "lektion-input", modus: "tiefe" });
        },
      },
      {
        id: "wf1-2-1-einordnen",
        phase: "Phase 2 · Tutor denkt (Assembler & Cortex)",
        titel: "2.1 Einordnen (Fach & Thema erkennen)",
        beschreibung: "Während der Tutor vorbereitet, siehst du live Schritt 1: Er ordnet Frage/Kapitel in den richtigen Cortex ein.",
        aufBuehne: true,
        denken: { phase: "Phase 2 · Einordnen", kurz: "Thema in Cortex Elektrostatik eingeordnet." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Tutor bereitet vor … (Schritt 1/5)",
            untertitel: "Du siehst jeden Denkschritt live — später im Produkt auch jederzeit über den ⓘ-Knopf abrufbar.",
            bis: 1,
            schritte: LEKTION_DENKEN,
          });
        },
      },
      {
        id: "wf1-2-2-vorwissen",
        phase: "Phase 2 · Tutor denkt (Assembler & Cortex)",
        titel: "2.2 Vorwissen: „Ich habe herausgefunden, dass du … kennst“",
        beschreibung: "Der Assembler fragt den Cortex ab, was du bereits kannst und was wackelig war.",
        aufBuehne: true,
        denken: { phase: "Phase 2 · Vorwissen", kurz: "Punktladung & Kugelfläche sitzen, ρ war wackelig." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Tutor bereitet vor … (Schritt 2/5)",
            untertitel: "Assembler liest deinen Wissensstand aus dem Cortex.",
            bis: 2,
            schritte: LEKTION_DENKEN,
          });
        },
      },
      {
        id: "wf1-2-3-wiederholen",
        phase: "Phase 2 · Tutor denkt (Assembler & Cortex)",
        titel: "2.3 Fällige Wiederholungen: „… solltest du wiederholen“",
        beschreibung: "Fällige Karten zum Thema werden automatisch erkannt und kurz am Anfang eingeplant.",
        aufBuehne: true,
        denken: { phase: "Phase 2 · Wiederholungen", kurz: "2 fällige Karten zum Aufwärmen eingeplant." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Tutor bereitet vor … (Schritt 3/5)",
            untertitel: "FSRS-Fälligkeiten für dieses Thema werden geprüft.",
            bis: 3,
            schritte: LEKTION_DENKEN,
          });
        },
      },
      {
        id: "wf1-2-4-notation",
        phase: "Phase 2 · Tutor denkt (Assembler & Cortex)",
        titel: "2.4 Notation & Hauptskript: „Das ist deine Notation“",
        beschreibung: "Der Tutor holt die verbindliche Prio-1-Notation aus deinem Hauptskriptum (E, Q_ein, φ, ε₀).",
        aufBuehne: true,
        denken: { phase: "Phase 2 · Notation", kurz: "Notation 1:1 aus Hauptskript T3 S. 42 geladen." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Tutor bereitet vor … (Schritt 4/5)",
            untertitel: "Notation & Skript-Stelle aus dem Cortex-Steckbrief geladen.",
            bis: 4,
            schritte: LEKTION_DENKEN,
          });
        },
      },
      {
        id: "wf1-2-5-plan",
        phase: "Phase 2 · Tutor denkt (Assembler & Cortex)",
        titel: "2.5 Lernplan steht → Whiteboard öffnen",
        beschreibung: "Alle 5 Denkschritte abgehakt, der klare 5-Schritte-Plan steht. Ab dem nächsten Schritt öffnet das Whiteboard.",
        aufBuehne: true,
        denken: { phase: "Phase 2 · Plan steht", kurz: "Plan bereit → nächster Schritt öffnet das Whiteboard." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Vorbereitung fertig (5/5)",
            untertitel: "Klick auf „Weiter →“ öffnet das Whiteboard; diese Infos bleiben unten im ⓘ-Knopf abrufbar.",
            bis: 5,
            schritte: LEKTION_DENKEN,
            plan: [
              "Kurz-Check Vorwissen (die 2 fälligen Punkte)",
              "Anschauung: Tafel & Simulation (E konstant auf Kugel)",
              "Herleitung: Rechnung Vollkugel-ABC (Mathe-Engine + Zeiger)",
              "Prüfen: Feynman / Kurz-Check + Varianten",
              "Gehirn-Abschluss: Auswendig vs. Verstehen + Wiederholung",
            ],
          });
        },
      },
      {
        id: "wf1-3-1-anfang",
        phase: "Phase 3 · Anfang auf dem Whiteboard",
        titel: "3.1 Anfang-Varianten: Kurz-Check / Vorhersage / Alltag",
        beschreibung: "Das Whiteboard öffnet mit genau 1 Kachel. Unten im Balken kannst du alle 3 Anfangs-Varianten direkt umschalten.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 3 · Anfang",
          kurz: "Erster Schritt auf dem Whiteboard. Schalte unten zwischen allen 3 Anfangs-Varianten um.",
          vorwissen: "Punktladung & Kugelfläche sitzen; ρ war wackelig.",
          wiederholen: "2 Karten (Fluss-Vorzeichen, ρ) im Kurz-Check eingebaut.",
          notation: "E(r), Q_ein, φ(r), ε₀ (Hauptskript S. 42).",
          aktionen: [
            { label: "Anfang 1: Kurz-Check", aktiv: true, onClick: () => void lektionSchritt(1, { anfang: 0, mitte: 0, ende: 0 }) },
            { label: "Anfang 2: Vorhersage", onClick: () => void lektionSchritt(1, { anfang: 1, mitte: 0, ende: 0 }) },
            { label: "Anfang 3: Alltagsbeispiel", onClick: () => void lektionSchritt(1, { anfang: 2, mitte: 0, ende: 0 }) },
          ],
        },
        ausfuehren: () => {
          void lektionSchritt(1, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-3-2-ziel",
        phase: "Phase 3 · Anfang auf dem Whiteboard",
        titel: "3.2 Tutor nennt das Ziel (1 Satz, dann Kacheln)",
        beschreibung: "Kurze Orientierung vom Tutor: was heute geklärt wird und in welcher Reihenfolge.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 3 · Ziel",
          kurz: "Tutor nennt erst in 1–2 Sätzen das Ziel, bevor die nächste Kachel kommt.",
          dahinter: "Kacheln tragen Buchstaben A, B, C und bleiben verschwommen, bis sie dran sind.",
        },
        ausfuehren: () => {
          void lektionSchritt(2, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-1-tafel",
        phase: "Phase 4 · Mitte (Aufdecken A, B, C)",
        titel: "4.1 Tafel: Fluss und Gauß",
        beschreibung: "Nur die neue Tafel-Kachel deckt sich auf — kein Überladen.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 4 · Tafel",
          kurz: "Pro Schritt genau eine neue Sache; der Rest bleibt ruhig.",
          quellen: "Hauptskript Elektrostatik Kap. 3.2 (S. 42).",
        },
        ausfuehren: () => {
          void lektionSchritt(3, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-2-simulation",
        phase: "Phase 4 · Mitte (Aufdecken A, B, C)",
        titel: "4.2 Simulation: E auf der Gaußkugel konstant",
        beschreibung: "Die Simulation (mit „Zurück auf Anfang“ oben rechts) zeigt anschaulich, warum E vor das Integral darf.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 4 · Simulation",
          kurz: "Tutor-Pfeil zeigt direkt in der Simulation, warum |E| konstant ist.",
          dahinter: "Simulation hat immer oben rechts „Zurück auf Anfang“.",
        },
        ausfuehren: () => {
          void lektionSchritt(4, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-3-rechnung",
        phase: "Phase 4 · Mitte (Aufdecken A, B, C)",
        titel: "4.3 Rechnung Vollkugel-ABC (echte Mathe-Engine + Zeiger)",
        beschreibung: "Nebenformeln + Rechnung in einer Einheit: Gauß nennen → Nebenformel nennen → Geist-Zeiger zieht sie rein → umformen → Ergebnis deuten.",
        zielSelektor: ".brett-rechnung",
        denken: {
          phase: "Phase 4 · Herleitung",
          kurz: "Echte Mathe-Engine: Gleichzeichen untereinander, Zeiger trägt Nebenformel, Ergebnis doppelt unterstrichen.",
          notation: "Q_ein = Q · (r³/R³), A = 4πr².",
          dahinter: "Nur der neueste Schritt spricht/spielt (keine Sprachschleife).",
        },
        ausfuehren: () => {
          void lektionSchritt(5, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-4-zwischenfrage",
        phase: "Phase 4 · Mitte (Aufdecken A, B, C)",
        titel: "4.4 Abzweig: Deine Zwischenfrage (2a nebenan)",
        beschreibung: "Du stellst mittendrin eine eigene Frage → landet als eigenes Seiten-Raster 2a rechts neben der Rechnung, damit der rote Faden sauber bleibt.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 4 · Zwischenfrage 2a",
          kurz: "Zwischenfrage im Seiten-Raster 2a beantwortet — Hauptstrang bleibt unberührt.",
        },
        ausfuehren: () => {
          void lektionSchritt(6, { anfang: 0, mitte: 2, ende: 0 });
        },
      },
      {
        id: "wf1-4-5-falsch",
        phase: "Phase 4 · Mitte (Aufdecken A, B, C)",
        titel: "4.5 Schlechter Fall: Falsch geantwortet → Gegenfrage",
        beschreibung: "Du tippst/sagst „1/r²“ für innen → Tutor verrät die Lösung NICHT, sondern legt eine rote Rückfrage mit Verweis auf Zeile 4.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 4 · Fehler-Abzweig",
          kurz: "Verwechsler erkannt (Außenfeld auf Innenfeld übertragen) → Gegenfrage statt Lösung.",
          dahinter: "Fehler geht automatisch als Beleg ins Protokoll.",
        },
        ausfuehren: () => {
          void lektionSchritt(7, { anfang: 0, mitte: 3, ende: 0 });
        },
      },
      {
        id: "wf1-5-1-ende-varianten",
        phase: "Phase 5 · B: Enden testen & Gehirn-Abschluss",
        titel: "5.1 Prüfen & alle 4 Enden durchspielen (Rücksprung)",
        beschreibung: "Spiele Feynman, „Kurz-Check sitzt“, „Kurz-Check sitzt nicht (kleinere Schritte)“ oder direkt den Abschluss durch — jederzeit hin- und herspringbar.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 5 · Enden & Rücksprung",
          kurz: "Klick zwischen den Enden hin und her, um jedes Szenario durchzuspielen.",
          aktionen: [
            { label: "Ende 1: Feynman", aktiv: true, onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 0 }) },
            { label: "Ende 2: Kurz-Check sitzt", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 1 }) },
            { label: "Ende 3: Sitzt nicht → kleiner", onClick: () => void lektionSchritt(7, { anfang: 0, mitte: 0, ende: 2 }) },
            { label: "Ende 4: Direkt Gehirn", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 3 }) },
          ],
        },
        ausfuehren: () => {
          void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-5-2-gehirn",
        phase: "Phase 5 · B: Enden testen & Gehirn-Abschluss",
        titel: "5.2 Abschluss & Gehirn (Auswendig · Verstehen · Verknüpft · Wann wieder)",
        beschreibung: "Am Ende stehen die 4 klaren Abschluss-Kacheln: was aufs Merkblatt kommt, was man nur herleiten muss, neue Verknüpfungen im Gehirn und der nächste Termin.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 5 · Gehirn-Abschluss (B)",
          kurz: "1 Formel fürs Merkblatt, 2 neue Verknüpfungen, Wiederholung für morgen & in 3 Tagen geplant.",
          wiederholen: "Morgen: 1 Karte (Gauß). In 3 Tagen: Vollkugel nachrechnen.",
          dahinter: "Belege & FSRS-Termine werden automatisch im Cortex gespeichert.",
        },
        ausfuehren: () => {
          void lektionSchritt(8, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
    ],
  },
  {
    id: "wf-2-uebung",
    bereich: "workflow",
    titel: "2 · Übung & Blatt (A → B)",
    kurz: "9 Schritte: Modus → Aufgabe lesen → Tutor denkt → 4-Bereiche-Board → Abschluss",
    stufen: [
      {
        id: "wf2-1-1-wahl",
        phase: "Phase 1 · A: Übung starten",
        titel: "1.1 Blatt gewählt: „Erst Theorie“ vs. „Gleich rechnen“",
        beschreibung: "Egal ob von Startkarte, Dateien-Rechtsklick, Wochenplan oder Probeprüfung („Aufgabe N zerlegen“): zuerst wählst du den Modus.",
        aufBuehne: true,
        denken: { phase: "Phase 1 · Übungs-Modus", kurz: "Erst Theorie oder gleich rechnen wählen." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          workflowBuehne.setze({ art: "uebung-start", modus: "wahl" });
        },
      },
      {
        id: "wf2-1-2-aufgabe-lesen",
        phase: "Phase 1 · A: Übung starten",
        titel: "1.2 Bei „Erst Theorie“: erst Aufgabe lesen (kein MC-Messen!)",
        beschreibung: "Kein trockenes MC vor Übungen! Du liest kurz Aufgabe 1 und sagst/tippst in einem Satz, was schon klappt und was unklar ist.",
        aufBuehne: true,
        denken: { phase: "Phase 1 · Aufgabe lesen", kurz: "Frei sagen/tippen, was an Aufgabe 1 unklar ist." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({ art: "uebung-start", modus: "erst-aufgabe" });
        },
      },
      {
        id: "wf2-2-1-denken",
        phase: "Phase 2 · Tutor denkt (Blatt & Cortex)",
        titel: "2.1 Blatt erkennen & Lücken mit Cortex abgleichen",
        beschreibung: "Der Tutor gleicht deine Aussage („Q_ein innen unklar“) mit dem Cortex ab und wählt nur die fehlenden Theorie-Kacheln.",
        aufBuehne: true,
        denken: { phase: "Phase 2 · Cortex-Abgleich", kurz: "Nur fehlende Theorie-Kacheln fürs linke Raster ausgewählt." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Übung wird vorbereitet … (2/3)",
            untertitel: "Du siehst, warum genau diese Theorie-Kacheln links neben das Blatt kommen.",
            bis: 2,
            schritte: UEBUNG_DENKEN,
          });
        },
      },
      {
        id: "wf2-2-2-layout-bereit",
        phase: "Phase 2 · Tutor denkt (Blatt & Cortex)",
        titel: "2.2 Notation geladen & 4-Bereiche-Whiteboard bereit",
        beschreibung: "Alle 3 Vorbereitungs-Schritte grün — das Whiteboard mit Theorie links, A4-Blatt, Lösungsblatt und Tutor-Rand öffnet.",
        aufBuehne: true,
        denken: { phase: "Phase 2 · Bereit", kurz: "4-Bereiche-Whiteboard bereit." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Übung bereit (3/3)",
            untertitel: "Weiter → öffnet das 4-Bereiche-Whiteboard.",
            bis: 3,
            schritte: UEBUNG_DENKEN,
          });
        },
      },
      {
        id: "wf2-3-1-board",
        phase: "Phase 3 · Arbeiten auf dem Whiteboard",
        titel: "3.1 4-Bereiche-Board: Theorie · A4-Blatt · Lösungsblatt · Rand",
        beschreibung: "Oben kompakt „Blatt-Stand“, darunter bündig ohne Überlappung: links Theorie-Raster, Mitte A4-Übungsblatt + Lösungsblatt, rechts Tutor-Rand.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 3 · Rechnen",
          kurz: "Theorie liegt links neben dem Blatt; Korrigieren/Lösung erst nach eigenem Versuch aktiv.",
          notation: "Notation 1:1 aus Hauptskript Elektrostatik.",
        },
        ausfuehren: () => {
          void uebungSchritt(1);
        },
      },
      {
        id: "wf2-3-2-hilfe",
        phase: "Phase 3 · Arbeiten auf dem Whiteboard",
        titel: "3.2 Gestufte Hilfe (Skript-Stelle → Leitfrage → erster Schritt)",
        beschreibung: "Steckst du fest, liefert der Tutor-Rand erst die Skript-Stelle, dann eine Leitfrage, dann den ersten Schritt — nie sofort die Lösung.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 3 · Hilfestufen",
          kurz: "Stufe 1 Skript-Ausschnitt · Stufe 2 Leitfrage · Stufe 3 erster Ansatz.",
        },
        ausfuehren: () => {
          void uebungSchritt(2);
        },
      },
      {
        id: "wf2-3-3-korrektur",
        phase: "Phase 3 · Arbeiten auf dem Whiteboard",
        titel: "3.3 Korrigieren lassen (#2120) → Fehler-Hinweis im Rand",
        beschreibung: "Richtige Zeilen werden grün abgehakt; bei Zeile 2 (r < R) erscheint eine gezielte Gegenfrage statt der Musterlösung.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 3 · Schrittprüfung",
          kurz: "Zeilen 1 & 3 stimmen ✓; in Zeile 2 fehlt die reduzierte Ladung Q_ein.",
        },
        ausfuehren: () => {
          void uebungSchritt(3);
        },
      },
      {
        id: "wf2-3-4-loesung",
        phase: "Phase 3 · Arbeiten auf dem Whiteboard",
        titel: "3.4 Musterlösung: echte Mathe-Engine rechts daneben",
        beschreibung: "Erst auf Wunsch spielt die echte Formel-Engine die Herleitung Zeile für Zeile rechts neben dem Rand ab.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 3 · Musterlösung",
          kurz: "Dieselbe Formel-Engine wie in Lektion und Probeprüfung.",
        },
        ausfuehren: () => {
          void uebungSchritt(4);
        },
      },
      {
        id: "wf2-4-1-abschluss",
        phase: "Phase 4 · B: Abschluss & Belege",
        titel: "4.1 Blatt-Stand „a ✓“ & Abschluss ins Gehirn",
        beschreibung: "Teilaufgabe 1a ist oben im Blatt-Stand abgehakt, das Fehlermuster für morgen als Lücke eingeplant, Lösungsblatt als PDF exportierbar.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 4 · Abschluss (B)",
          kurz: "Aufgabe 1a verbucht (3/4 P); Lücke „Q_ein innen“ kommt morgen als Kurz-Abfrage.",
          wiederholen: "Morgen: Lücken-Abfrage zu Q_ein.",
        },
        ausfuehren: () => {
          void uebungSchritt(6);
        },
      },
    ],
  },
  {
    id: "wf-3-probepruefung",
    bereich: "workflow",
    titel: "3 · Probeprüfung (A → B)",
    kurz: "6 Schritte: Cortex-Regeln → Schriftlich (A4 + Hilfsmittel + Abgabe) → Abzweig Mündlich",
    stufen: [
      {
        id: "wf3-1-1-regeln",
        phase: "Phase 1 · A: Regeln aus Cortex laden",
        titel: "1.1 Altklausur & erlaubte Hilfsmittel aus Cortex holen",
        beschreibung: "Vor dem Start prüft die App, ob die Klausur noch „aufgespart“ ist und welche Hilfsmittel in diesem Fach erlaubt sind.",
        aufBuehne: true,
        denken: { phase: "Phase 1 · Prüfungsregeln", kurz: "Aufgespart-Status und erlaubte Hilfsmittel aus Cortex geladen." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Probeprüfung wird vorbereitet …",
            untertitel: "Die Prüfungsregeln kommen direkt aus deinem Cortex-Steckbrief (Workflow 6).",
            bis: 2,
            schritte: PRUEFUNG_DENKEN,
          });
        },
      },
      {
        id: "wf3-2-1-start",
        phase: "Phase 2 · Schriftliche Prüfung (Tutor stumm)",
        titel: "2.1 Prüfung startet: eigene Kopf-Leiste, A4-Seiten, Tutor stumm",
        beschreibung: "Die Prüfungs-Kopfzeile sitzt sauber unter dem Board-Kopf (bricht um, „Abgeben“ immer sichtbar rechts). Der Tutor-Chat unten ist stumm.",
        zielSelektor: ".spiel-pruefkopf",
        denken: {
          phase: "Phase 2 · Prüfung läuft",
          kurz: "90-min-Timer läuft, A4-Seiten nebeneinander (umschaltbar auf Scrollen), Tutor stumm.",
          quellen: "Altklausur (vom Prof) · Hilfsmittel per 1 Klick dazulegbar.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          void legePruefungBrett();
        },
      },
      {
        id: "wf3-2-2-hilfsmittel",
        phase: "Phase 2 · Schriftliche Prüfung (Tutor stumm)",
        titel: "2.2 Erlaubte „Hilfsmittel“ dazulegen (Formelsammlung + Merkblatt)",
        beschreibung: "Klickt auf „Hilfsmittel“ in der Prüfungs-Leiste — legt exakt die laut Cortex erlaubten Hilfsmittel lesend links neben die Prüfung.",
        zielSelektor: ".spiel-pruefkopf",
        denken: {
          phase: "Phase 2 · Hilfsmittel",
          kurz: "Formelsammlung + dein eigenes A4-Merkblatt links dazugelegt (nur lesend).",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          return klickeKnopf(/^Hilfsmittel$/, ".spiel-pruefkopf", 20);
        },
      },
      {
        id: "wf3-2-3-korrektur",
        phase: "Phase 2 · Schriftliche Prüfung (Tutor stumm)",
        titel: "2.3 Korrektur an Aufgabe 1 → rote Welle + Hinweis-Rand",
        beschreibung: "Fehlerzeile auf dem A4-Lösungsblatt bekommt rote Wellenlinie + Verbindung in den Tutor-Rand.",
        zielSelektor: ".pb-blatt",
        denken: {
          phase: "Phase 2 · Korrektur",
          kurz: "Zeile 4 (Schale vs. Vollkugel) markiert; Zeilen 1–3 & 5 grün abgehakt.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          return klickeKnopf(/^Korrigieren$/, ".pb-blatt", 20);
        },
      },
      {
        id: "wf3-3-1-abgabe",
        phase: "Phase 3 · B: Abgabe & Nachbereitung",
        titel: "3.1 Abgeben → Bilanz (18/30 P) & „Aufgabe 1 zerlegen“",
        beschreibung: "Zeigt Punkte je Aufgabe, Bilanz-Balken und den direkten Rücksprung „Aufgabe 1 zerlegen“ in Workflow 2 (Übung).",
        zielSelektor: ".spiel-pruefkopf",
        denken: {
          phase: "Phase 3 · Auswertung (B)",
          kurz: "18/30 Punkte · Altklausur wechselt von „aufgespart“ auf „bearbeitet“.",
          wiederholen: "Schwache Aufgaben direkt mit 1 Klick als Übung zerlegbar.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          return klickeKnopf(/^Abgeben$/, ".spiel-pruefkopf", 20);
        },
      },
      {
        id: "wf3-4-1-muendlich",
        phase: "Phase 4 · Abzweig: Mündliche Prüfung",
        titel: "4.1 Mündliche Prüfung: Abschluss-Protokoll vor Gehirn korrigieren",
        beschreibung: "Bei mündlichen Prüfungen kannst du jede Bewertung („Sitzt / Wacklig / Sitzt nicht“) im Protokoll vor dem Übernehmen selbst anpassen.",
        aufBuehne: true,
        denken: { phase: "Phase 4 · Mündliches Protokoll", kurz: "Bewertungen direkt korrigierbar vor Übernahme ins Gehirn." },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          workflowBuehne.setze({ art: "muendlich-protokoll" });
        },
      },
    ],
  },
  {
    id: "wf-4-pdf-lernen",
    bereich: "workflow",
    titel: "4 · PDF, Paper & MD lernen (A → B)",
    kurz: "4 Schritte: Explorer-Baum → zentriertes PDF → Erklär-Kachel → Herkunft",
    stufen: [
      {
        id: "wf4-1-picker",
        phase: "Phase 1 · A: PDF wählen",
        titel: "1.1 Ordner-Knopf → Explorer-Baum gefiltert nach PDFs",
        beschreibung: "Neben dem neuen Verlauf-Knopf ganz links im Board-Kopf öffnet der Ordner-Knopf die PDF-Seitenleiste mit klappbarem Explorer-Ordnerbaum (`Dieses Fach · Alle PDFs`).",
        zielSelektor: ".wb-pdf-explorer",
        denken: {
          phase: "Phase 1 · PDF-Explorer",
          kurz: "Alle Ordner nach PDFs gefiltert — du kannst jedes PDF direkt im Baum wählen.",
          dahinter: "Verlauf-Knopf sitzt jetzt ganz links im Whiteboard-Kopf statt einer eigenen Verlauf-Spalte.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          geheZuOrt("Tutor");
          pdfLeiste.leere();
          pdfLeiste.oeffne();
        },
      },
      {
        id: "wf4-2-pdf-mittig",
        phase: "Phase 2 · Lesen & Stelle markieren",
        titel: "2.1 Offenes PDF: zentrierte Leiste + klares „Anderes PDF“",
        beschreibung: "Auch beim Breiterziehen bleiben Zoom und Seite mittig; „Anderes PDF“ steht klar beschriftet links oben.",
        zielSelektor: ".wb-pdf",
        denken: {
          phase: "Phase 2 · Dokument im Blick",
          kurz: "Heptabase-Prinzip: PDF in der Seitenleiste (links/rechts) oder als A4-Raster aufs Board ziehen.",
        },
        ausfuehren: () => {
          void zeigeErstesPdfInLeiste();
        },
      },
      {
        id: "wf4-3-erklaerung",
        phase: "Phase 3 · „Das verstehe ich nicht“",
        titel: "3.1 Kurze Erklär-Kachel neben PDF (statt voller Vorlesung)",
        beschreibung: "Du fragst zu einer konkreten Stelle → Tutor legt gezielt eine Erklär-Kachel daneben (oder verzweigt bei tiefen Lücken in Workflow 1).",
        zielSelektor: ".wb-kopf",
        denken: {
          phase: "Phase 3 · Gezielte Begleitung",
          kurz: "Markierte Seite gelesen → 1 gezielte Erklär-Kachel im freien Platz neben dem PDF.",
          vorwissen: "Cortex geprüft: nur die fehlende Zwischenstufe wird erklärt.",
        },
        ausfuehren: () => {
          void lektionSchritt(2, { anfang: 2, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf4-4-merken",
        phase: "Phase 4 · B: Herkunft & Merken",
        titel: "4.1 Formel mit exakter Seiten-Herkunft ins Merkblatt/Gehirn",
        beschreibung: "Der Herkunfts-Punkt an der Formel springt später wieder exakt auf diese Seite und Stelle im Hauptskript.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 4 · Gespeichert (B)",
          kurz: "Formel + exakter Skript-Anker gemerkt, Whiteboard automatisch im Verlauf.",
        },
        ausfuehren: () => {
          void lektionSchritt(8, { anfang: 0, mitte: 0, ende: 3 });
        },
      },
    ],
  },
  {
    id: "wf-5-latex",
    bereich: "workflow",
    titel: "5 · LaTeX schreiben (A → B)",
    kurz: "4 Schritte: Einstieg an PDF-Kachel → Weg 1 (Zoom ran) → Weg 2 (neben Kachel)",
    stufen: [
      {
        id: "wf5-1-einstieg",
        phase: "Phase 1 · A: Klarer Einstieg",
        titel: "1.1 Sichtbarer Knopf „LaTeX öffnen“ über der PDF-Kachel",
        beschreibung: "Über jeder PDF-Kachel mit `.tex`-Quelle steht klar sichtbar „LaTeX öffnen“ + Weg-Umschalter `1 · 2` (alternativ direkt aus Dateien).",
        zielSelektor: ".latex-oeffnen",
        denken: {
          phase: "Phase 1 · Einstieg",
          kurz: "`blatt-1.tex` zur PDF-Kachel erkannt — Knopf liegt sauber über der Kachel-Kante.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          latexVariante.setze(1);
          void import("./spiel/kachel-arten").then(async ({ leeresBrett, legeRaster, paketDateien, A4 }) => {
            const { id } = await leeresBrett("LaTeX (Dev)");
            const datei = await paketDateien();
            await legeRaster(id, 2, 2, {
              name: "Übungsblatt 1",
              farbe: "orange",
              wer: "ich",
              spalten: 1,
              kacheln: [{ el: { id: "", wer: "ich", art: "pdf", ziel: datei("blatt-1.pdf"), seite: 1, x: 0, y: 0, b: 0, h: 0 } as never, ...A4 }],
            });
          });
        },
      },
      {
        id: "wf5-2-weg1",
        phase: "Phase 2 · Schreiben & Live-Rendern",
        titel: "2.1 Weg 1: Overleaf-Arbeitsplatz über Board + „Zoom ran“",
        beschreibung: "Links Editor + Schreib-Coach (markiert nur Fließtext) + Kompilier-Konsole; rechts normaler App-PDF-Viewer mit Auto-Rendern AN.",
        zielSelektor: ".latex-platz",
        denken: {
          phase: "Phase 2 · Arbeitsplatz (Weg 1)",
          kurz: "Auto-Rendern AN · Schreib-Coach findet 2 Stil-Hinweise · Warnung in Zeile 21.",
          dahinter: "Schreib-Coach filtert LaTeX-Befehle über `latex_filter.rs`; Kopfzeile lässt sich wegschieben.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          geheZuOrt("Tutor");
          latexVariante.setze(1);
          void legeLatexBrett();
        },
      },
      {
        id: "wf5-3-weg2",
        phase: "Phase 2 · Alternative direkt im Board",
        titel: "2.2 Weg 2: LaTeX direkt links neben PDF-Kachel aufklappen",
        beschreibung: "Die PDF-Kachel bleibt im Whiteboard; links daneben klappt der Quelltext direkt in der Board-Welt auf und zoomt mit.",
        zielSelektor: ".latex-aufgeklappt",
        denken: {
          phase: "Phase 2 · Neben der Kachel (Weg 2)",
          kurz: "Vergleich Weg 1 vs. Weg 2 — du entscheidest, welcher Standard wird.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          geheZuOrt("Tutor");
          latexVariante.setze(2);
          void oeffneLatexEcht();
        },
      },
    ],
  },
  {
    id: "wf-6-cortex",
    bereich: "workflow",
    titel: "6 · Cortex einrichten (A → B)",
    kurz: "5 Schritte: Steckbrief → Quellen (Haupt/Zweit/Prof/Aufgespart) → Notation → Hilfsmittel → Woche",
    stufen: [
      {
        id: "wf6-1-uebersicht",
        phase: "Phase 1 · A: Cortex-Übersicht",
        titel: "1.1 Fach-Übersicht (Elektrostatik, ohne Whiteboard-Leiste)",
        beschreibung: "Eigene ruhige Seite je Fach: Steckbrief (Hauptskript, Zweitskript, Notation, Altprüfungen vom Prof vs. fremd + aufgespart, Hilfsmittel), To-dos, zuklappbare Whiteboard-Listen.",
        zielSelektor: ".dev-seite",
        denken: {
          phase: "Phase 1 · Steckbrief",
          kurz: "Elektrostatik vollständig eingerichtet — dient als Referenz für Quantenoptik gleich.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "el", null);
        },
      },
      {
        id: "wf6-2-quellen",
        phase: "Phase 2 · Onboarding: Quellen & Regeln",
        titel: "2.1 Quellen einordnen: Hauptskript, Zweitskript, Altprüfungen (Prof/fremd + aufgespart)",
        beschreibung: "Ordner-Scan listet alle 6 PDFs: per Dropdown pro Datei wählst du Rolle + „aufgespart“-Schalter bei Altprüfungen.",
        zielSelektor: ".ds-onboarding",
        denken: {
          phase: "Phase 2 · Quellen klassifizieren",
          kurz: "Ordner gescannt: wähle Hauptskript, Zweitskript, Übungen & Prof- vs. Fremd-Altprüfungen.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "qo", 0);
        },
      },
      {
        id: "wf6-3-notation",
        phase: "Phase 2 · Onboarding: Quellen & Regeln",
        titel: "2.2 Notation aus Hauptskript prüfen & 1-Klick anpassen",
        beschreibung: "Die gezogenen Formelzeichen aus dem Hauptskriptum prüfen — ab sofort nutzt der Tutor genau diese Schreibweise.",
        zielSelektor: ".ds-onboarding",
        denken: {
          phase: "Phase 2 · Notation",
          kurz: "Symbole direkt aus dem Hauptskriptum gezogen; 1 Klick ändert jede Bedeutung.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "qo", 1);
        },
      },
      {
        id: "wf6-4-hilfsmittel",
        phase: "Phase 2 · Onboarding: Quellen & Regeln",
        titel: "2.3 Prüfungsform & erlaubte Hilfsmittel festlegen",
        beschreibung: "Schriftlich/mündlich, Dauer, Termin + was in der Prüfung erlaubt ist (Formelsammlung, A4-Merkblatt, Taschenrechner, Open-Book) — steuert direkt Workflow 3.",
        zielSelektor: ".ds-onboarding",
        denken: {
          phase: "Phase 2 · Hilfsmittel",
          kurz: "Alles hier Angehakte liegt später unter „Hilfsmittel“ in der Probeprüfung bereit.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "qo", 2);
        },
      },
      {
        id: "wf6-5-woche",
        phase: "Phase 3 · B: Wochenplanung & Gehirn",
        titel: "3.1 Wochenplanung (Aufgaben, To-dos, Termine)",
        beschreibung: "Alle Cortexe laufen in einer ruhigen Wochenansicht zusammen — jeder Klick springt direkt ins zugehörige Whiteboard.",
        zielSelektor: ".dev-seite",
        denken: {
          phase: "Phase 3 · Überblick (B)",
          kurz: "Alle Fach-Termine, Abgaben und Wiederholungen auf einen Blick.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          pdfLeiste.schliesse();
          devSeite.zeige("woche", undefined, null);
        },
      },
    ],
  },
];

/**
 * Unified DEV workflow dashboard embedded cleanly inside the right-side orange Dev bar.
 * Shows the 6 authoritative A→B workflows (16. 12. 2026) with fine-grained steps,
 * interactive `WorkflowBuehne` for pre-whiteboard steps and `TutorDenkBalken` during board steps.
 */
export function DevPfade() {
  if (!import.meta.env.DEV) return null;

  const [offenerPfadId, setOffenerPfadId] = useState<string | null>("wf-1-lektion");
  const [aktiverPfadId, setAktiverPfadId] = useState<string | null>(null);
  const [stufenIndex, setStufenIndex] = useState<number>(0);
  const [statusMap, setStatusMap] = useState<Record<string, StufenStatus>>({});
  const [highlight, setHighlight] = useState<HighlightBox | null>(null);
  const [laufNr, setLaufNr] = useState<number>(0);
  const [autoPlay, setAutoPlay] = useState<boolean>(false);
  const [tempo, setTempo] = useState<0.5 | 1 | 2>(1);

  const aktiverPfad = STANDARD_PFADE.find((p) => p.id === aktiverPfadId) ?? null;
  const aktuelleStufe = aktiverPfad?.stufen[stufenIndex] ?? null;

  useEffect(() => {
    if (!autoPlay || !aktiverPfad) return;
    const ms = tempo === 0.5 ? 3600 : tempo === 2 ? 1200 : 2200;
    const timer = window.setTimeout(() => {
      if (stufenIndex + 1 < aktiverPfad.stufen.length) {
        setStufenIndex((i) => i + 1);
      } else {
        setAutoPlay(false);
      }
    }, ms);
    return () => window.clearTimeout(timer);
  }, [autoPlay, tempo, aktiverPfad, stufenIndex]);

  const starteStufe = useCallback((pfadId: string, idx: number) => {
    setOffenerPfadId(pfadId);
    setAktiverPfadId(pfadId);
    setStufenIndex(idx);
    setLaufNr((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!aktuelleStufe) {
      setHighlight(null);
      return;
    }
    const cleanup = aktuelleStufe.ausfuehren();
    const aktualisiere = () => setHighlight(messeZiel(aktuelleStufe.zielSelektor));
    aktualisiere();
    const t1 = window.setTimeout(aktualisiere, 160);
    const t2 = window.setTimeout(aktualisiere, 420);
    window.addEventListener("resize", aktualisiere);
    window.addEventListener("scroll", aktualisiere, true);
    return () => {
      if (typeof cleanup === "function") cleanup();
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      window.removeEventListener("resize", aktualisiere);
      window.removeEventListener("scroll", aktualisiere, true);
    };
  }, [aktuelleStufe, laufNr]);

  function stoppe() {
    workflowBuehne.setze(null);
    setAutoPlay(false);
    setAktiverPfadId(null);
    setHighlight(null);
  }

  function weiter(ueberspringen = false) {
    if (!aktiverPfad || !aktuelleStufe) return;
    setStatusMap((prev) => ({
      ...prev,
      [aktuelleStufe.id]: ueberspringen ? "uebersprungen" : "erledigt",
    }));
    if (stufenIndex + 1 < aktiverPfad.stufen.length) {
      starteStufe(aktiverPfad.id, stufenIndex + 1);
    } else {
      stoppe();
    }
  }

  function zurueck() {
    if (!aktiverPfad || stufenIndex <= 0) return;
    starteStufe(aktiverPfad.id, stufenIndex - 1);
  }

  return (
    <div className="dev-pfade-block" role="region" aria-label="App-Workflows">
      <div className="dev-pfade-titelzeile">
        <h4>▶ App-Workflows (A → B)</h4>
        {aktiverPfad && (
          <button type="button" className="dev-pfade-stopp" onClick={stoppe}>
            Stopp
          </button>
        )}
      </div>

      <div className="dev-pfade-akkordeon">
        {STANDARD_PFADE.map((pfad) => {
          const istOffen = offenerPfadId === pfad.id;
          const istAktiv = aktiverPfadId === pfad.id;
          return (
            <div key={pfad.id} className={`dev-pfad-gruppe${istAktiv ? " aktiv" : ""}`}>
              <button
                type="button"
                className="dev-pfad-kopf"
                aria-expanded={istOffen}
                onClick={() => setOffenerPfadId(istOffen ? null : pfad.id)}
              >
                <span className="dev-pfad-kopf-text">
                  <strong>{pfad.titel}</strong>
                  <small>{pfad.kurz}</small>
                </span>
                <span className="dev-pfad-pfeil">{istOffen ? "▾" : "▸"}</span>
              </button>

              {istOffen && (
                <ol className="dev-pfad-stufen">
                  {pfad.stufen.map((s, idx, liste) => {
                    const st = statusMap[s.id] ?? "offen";
                    const aktivHier = istAktiv && stufenIndex === idx;
                    const neuePhase = Boolean(s.phase && (idx === 0 || liste[idx - 1].phase !== s.phase));
                    return (
                      <li key={s.id} className="dev-pfad-block">
                        {neuePhase && <div className="dev-pfad-phase">{s.phase}</div>}
                        <div className="dev-pfad-zeile">
                          <button
                            type="button"
                            className={`dev-pfad-stufe${aktivHier ? " aktiv" : ""}${st === "erledigt" ? " erledigt" : ""}`}
                            onClick={() => starteStufe(pfad.id, idx)}
                          >
                            <span className="dev-pfad-nr">
                              {st === "erledigt" ? "✓" : st === "uebersprungen" ? "↷" : idx + 1}
                            </span>
                            <span className="dev-pfad-name">{s.titel}</span>
                          </button>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          );
        })}
      </div>

      {aktiverPfad && aktuelleStufe && (
        <div className="dev-pfad-karte" role="status">
          <div className="dev-pfad-karte-meta">
            <span>
              {aktiverPfad.titel} · {stufenIndex + 1}/{aktiverPfad.stufen.length}
            </span>
          </div>
          <strong>{aktuelleStufe.titel}</strong>
          <p>{aktuelleStufe.beschreibung}</p>
          <div className="dev-pfad-aktionen">
            <button
              type="button"
              className="dev-pfad-btn"
              disabled={stufenIndex === 0}
              onClick={() => {
                setAutoPlay(false);
                zurueck();
              }}
            >
              ←
            </button>
            <button
              type="button"
              className="dev-pfad-btn"
              onClick={() => {
                setAutoPlay(false);
                weiter(true);
              }}
            >
              Überspringen
            </button>
            <button
              type="button"
              className="dev-pfad-btn primaer"
              onClick={() => {
                setAutoPlay(false);
                weiter(false);
              }}
            >
              {stufenIndex + 1 < aktiverPfad.stufen.length ? "Weiter →" : "Fertig ✓"}
            </button>
          </div>
          <div className="dev-pfad-tempo" aria-label="Automatisches Schritt-für-Schritt-Abspielen">
            <button
              type="button"
              className={`dev-pfad-btn${autoPlay ? " primaer" : ""}`}
              onClick={() => setAutoPlay((p) => !p)}
            >
              {autoPlay ? "⏸ Pause" : "▶ Auto-Play"}
            </button>
            <div className="dev-pfad-tempo-gruppe" role="group" aria-label="Abspielgeschwindigkeit">
              {([0.5, 1, 2] as const).map((t) => (
                <button
                  key={t}
                  type="button"
                  className={`dev-pfad-btn${tempo === t ? " primaer" : ""}`}
                  onClick={() => setTempo(t)}
                >
                  {t}×
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      <WorkflowBuehne
        onWeiter={
          aktiverPfad
            ? () => {
                setAutoPlay(false);
                weiter(false);
              }
            : undefined
        }
      />

      {aktiverPfad && aktuelleStufe?.denken && !aktuelleStufe.aufBuehne && (
        <TutorDenkBalken
          workflowTitel={aktiverPfad.titel}
          schrittId={aktuelleStufe.id}
          schrittNr={stufenIndex + 1}
          schrittGesamt={aktiverPfad.stufen.length}
          schrittTitel={aktuelleStufe.titel}
          denken={aktuelleStufe.denken}
          kannZurueck={stufenIndex > 0}
          onZurueck={() => {
            setAutoPlay(false);
            zurueck();
          }}
          onWeiter={() => {
            setAutoPlay(false);
            weiter(false);
          }}
          onSchliessen={stoppe}
        />
      )}

      {highlight &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            className={`dev-pfade-highlight${highlight.tagInnen ? " innen" : ""}`}
            style={{
              top: `${highlight.top}px`,
              left: `${highlight.left}px`,
              width: `${highlight.width}px`,
              height: `${highlight.height}px`,
            }}
            aria-hidden="true"
          >
            <span className="dev-pfade-highlight-tag">{aktuelleStufe?.fixMarker ?? "Aktiver Bereich"}</span>
          </div>,
          document.body,
        )}
    </div>
  );
}
