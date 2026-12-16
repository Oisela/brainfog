import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { lektionFenster } from "../brett/lektion";
import { pdfLeiste } from "../brett/pdf-leiste";
import { tutorBrett } from "../brett/seite";
import { explorerApi } from "../explorer/api";
import { ablauf } from "./spiel/ablauf";
import { devSeite } from "./spiel/DevSeiten";
import { leeresBrett, legeRaster } from "./spiel/kachel-arten";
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

/** Ensures the dev lesson board is actually the active open board and jumps to step `n`. */
async function lektionSchritt(n: number, wahl?: { anfang?: number; mitte?: number; ende?: number }) {
  lektionFenster.leere();
  workflowBuehne.setze(null);
  geheZuOrt("Tutor");
  pdfLeiste.schliesse();
  const neu = { ...lektionWahl, ...wahl };
  const aktuell = ablauf.jetzt();
  const anderesBrett = !aktuell || aktuell.titel !== "Lektion" || tutorBrett.zustand()?.brett !== aktuell.brett;
  const wechsel =
    anderesBrett ||
    neu.anfang !== lektionWahl.anfang ||
    neu.mitte !== lektionWahl.mitte ||
    neu.ende !== lektionWahl.ende;
  if (wechsel) await legeLektionBrett(neu);
  if (n > 1 || !wechsel) await ablauf.gehe(n);
}

/** Ensures the dev exercise board is actually the active open board and jumps to step `n`. */
async function uebungSchritt(n: number) {
  lektionFenster.leere();
  workflowBuehne.setze(null);
  geheZuOrt("Tutor");
  pdfLeiste.schliesse();
  const aktuell = ablauf.jetzt();
  const anderesBrett = !aktuell || aktuell.titel !== "Übung" || tutorBrett.zustand()?.brett !== aktuell.brett;
  if (anderesBrett) await legeUebungBrett();
  if (n > 1 || !anderesBrett) await ablauf.gehe(n);
}

/** Lays 2 compact explanation tiles on a clean whiteboard when he picks "Kurz hier erklären". */
async function kurzAufWhiteboardErklaeren() {
  lektionFenster.leere();
  workflowBuehne.setze(null);
  geheZuOrt("Tutor");
  pdfLeiste.schliesse();
  const { id } = await leeresBrett("Kurze Erklärung (Dev)");
  await legeRaster(id, 2, 2, {
    name: "Kurze Erklärung · Vollkugel innen",
    farbe: "blau",
    wer: "tutor",
    spalten: 2,
    kacheln: [
      {
        spiel: {
          art: "info",
          kind: "Kurz erklärt",
          titel: "Warum E innen linear wächst",
          text: "Im Radius $r < R$ wächst die eingeschlossene Ladung mit dem Volumen: $Q_{ein} \\propto r^3$. Die Kugelfläche wächst nur mit $r^2$.\n\nTeilst du $r^3 / r^2$, bleibt genau $E \\propto r$ übrig.",
        },
        b: 52,
        h: 34,
      },
      {
        spiel: {
          art: "info",
          kind: "Merksatz",
          titel: "Vergleich innen vs. außen",
          text: "- **Innen ($r < R$):** $E(r) = \\dfrac{Q\\,r}{4\\pi\\varepsilon_0 R^3}$ (linear)\n- **Außen ($r > R$):** $E(r) = \\dfrac{Q}{4\\pi\\varepsilon_0 r^2}$ (wie Punktladung)",
          knopf: "Richtige Lektion daraus machen",
        },
        b: 52,
        h: 34,
      },
    ],
  });
}

const LEKTION_PREP_SCHRITTE: DenkZeile[] = [
  {
    id: "einordnen",
    titel: "1. Thema einordnen",
    text: "Cortex Elektrostatik → Gaußsches Gesetz · Vollkugel (innen/außen).",
    quelle: "Router → Cortex Elektrostatik",
  },
  {
    id: "vorwissen",
    titel: "2. Vorwissen aus Cortex prüfen",
    text: "Punktladung & Kugelfläche 4πr² sitzen ✓ · Ladungsdichte ρ war zuletzt wackelig.",
    quelle: "Assembler → Wissensstand",
  },
  {
    id: "wiederholen",
    titel: "3. Fällige Wiederholungen einbauen",
    text: "2 Karten heute fällig (Fluss-Vorzeichen, ρ = Q/V) → landen im Kurz-Check vorn.",
    quelle: "Assembler → FSRS-Fälligkeiten",
  },
  {
    id: "notation",
    titel: "4. Notation & Hauptskriptum laden",
    text: "Notation 1:1 aus Hauptskript T3 (S. 42): E(r), Q_ein, φ(r), ε₀.",
    quelle: "Cortex-Steckbrief (Prio 1)",
  },
  {
    id: "paket",
    titel: "5. Paket & mehrspaltiges Raster bereit",
    text: "Nur sinnvolle Kacheln gewählt: Raster 1 (Einstieg) · Raster 2 (Tafel + Simulation + Rechnung) · Abschluss.",
    quelle: "Fertig — klick auf „▶ Lektion öffnen →“",
  },
];

const UEBUNG_PREP_SCHRITTE: DenkZeile[] = [
  {
    id: "blatt",
    titel: "1. Übungsblatt & Aufgaben erkennen",
    text: "Blatt 1 geladen (3 Aufgaben: Vollkugel/Schale, Kondensator, Ring).",
    quelle: "Übungsblatt 1 (A4-Seiten)",
  },
  {
    id: "luecken",
    titel: "2. Cortex-Lücken prüfen",
    text: "Außenfeld sitzt ✓ · Q_ein innen hakte letzte Woche → Theorie-Raster links vorbereitet.",
    quelle: "Assembler → Cortex Elektrostatik",
  },
  {
    id: "layout",
    titel: "3. 4-Bereiche-Whiteboard & Notation bereit",
    text: "Theorie links · A4-Blatt + Lösungsblatt Mitte · Tutor-Rand rechts (Notation E, Q_ein, ε₀).",
    quelle: "Fertig — klick auf „▶ Übung öffnen →“",
  },
];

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
    kurz: "11 Schritte: Echter Dialog / Tutor-Frage → Tutor denkt am Tutor → Mehrspaltiges Raster → Enden + Gehirn",
    stufen: [
      {
        id: "wf1-1-1-dialog",
        phase: "Phase 1 · A: Echter Einstieg",
        titel: "1.1 Echter Dialog: „Lektion erstellen“ (Skript & Kapitel wählen)",
        beschreibung: "Öffnet den echten Lektion-erstellen-Dialog der App — kein nachgebautes Fake-Fenster. Alle Einstiege (Startkarte, Dateien, Home, Cortex) führen hierher.",
        zielSelektor: ".lektion-fenster",
        denken: {
          phase: "Phase 1 · Lektion erstellen",
          kurz: "Echter App-Dialog: Quellen & Kapitel auswählen, dann „Los“.",
          dahinter: "Aus Dateien bleibt die App ruhig in Dateien, bis die Lektion bereit ist.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          geheZuOrt("Tutor");
          lektionFenster.oeffne({});
        },
      },
      {
        id: "wf1-1-2-frage",
        phase: "Phase 1 · A: Echter Einstieg",
        titel: "1.2 Alternative: Einfach fragen → kurz erklären ODER Lektion erstellen",
        beschreibung: "Du fragst einfach im Tutor-Chat. Bei einem größeren Thema bietet der Tutor zwei Knöpfe: kurz hier auf dem Whiteboard erklären (2 Kacheln) ODER richtige Lektion erstellen.",
        aufBuehne: true,
        denken: {
          phase: "Phase 1 · Direkt fragen",
          kurz: "Wähle: kurz auf dem Whiteboard erklären (2 Kacheln) oder richtige Lektion erstellen.",
        },
        ausfuehren: () => {
          lektionFenster.leere();
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          workflowBuehne.setze({
            art: "tutor-frage-antwort",
            frage: "Warum wächst das elektrische Feld innen in einer Vollkugel linear mit r?",
            antwort: "Das ist ein etwas größeres Thema (Gaußsches Gesetz + Ladungsdichte). Soll ich es dir kurz in 2 Kacheln hier auf dem Whiteboard erklären oder direkt eine richtige Lektion daraus machen?",
            onKurzErklaeren: () => void kurzAufWhiteboardErklaeren(),
            onLektionErstellen: () =>
              workflowBuehne.setze({
                art: "tutor-denkt",
                titel: "Tutor bereitet Lektion vor …",
                untertitel: "Live-Simulation: jeder Prüfpunkt hakt sich der Reihe nach ab (später auch unter ⓘ sichtbar).",
                animiert: true,
                schritte: LEKTION_PREP_SCHRITTE,
                plan: [
                  "Raster 1 (2 Spalten): Kurz-Check (Lücke als Flashcard) + Ziel",
                  "Raster 2 (3 Spalten): Tafel · Simulation · Rechnung Vollkugel-ABC",
                  "Raster 3 & 4: Prüfen (Feynman/Check) + Gehirn-Abschluss (2×2)",
                ],
                weiterLabel: "▶ Lektion öffnen →",
              }),
          });
        },
      },
      {
        id: "wf1-2-1-denken",
        phase: "Phase 2 · Tutor denkt & prüft Paket (live animiert)",
        titel: "2.1 Live-Simulation: Einordnen → Cortex → Wiederholung → Notation",
        beschreibung: "Spielt live ab, was der Tutor während der Vorbereitung prüft (5 Schritte haken sich der Reihe nach grün ab). Klick auf „▶ Lektion öffnen →“ startet direkt die Lektion.",
        aufBuehne: true,
        denken: {
          phase: "Phase 2 · Vorbereitung (live)",
          kurz: "Live-Simulation der 5 Prüfschritte des Tutors/Assemblers.",
        },
        ausfuehren: () => {
          lektionFenster.leere();
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Tutor bereitet Lektion vor …",
            untertitel: "Live-Simulation: jeder Prüfpunkt hakt sich der Reihe nach ab (später auch unter ⓘ oben rechts sichtbar).",
            animiert: true,
            schritte: LEKTION_PREP_SCHRITTE,
            plan: [
              "Raster 1 (2 Spalten): Kurz-Check (Lücke als Flashcard) + Ziel",
              "Raster 2 (3 Spalten): Tafel · Simulation · Rechnung Vollkugel-ABC",
              "Raster 3 & 4: Prüfen (Feynman/Check) + Gehirn-Abschluss (2×2)",
            ],
            weiterLabel: "▶ Lektion öffnen →",
          });
        },
      },
      {
        id: "wf1-3-1-anfang",
        phase: "Phase 3 · Raster 1: Einstieg (2 Spalten nebeneinander)",
        titel: "3.1 Raster 1A: Kurz-Check (Lücke als Flashcard + Auto-Weiter)",
        beschreibung: "Echtes 2-Spalten-Raster (A links, B verschwommen rechts). Lücke lässt sich wie eine Karteikarte direkt aufdecken; nach „Fertig“ im Kurz-Check geht es automatisch weiter zu B!",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 3 · Raster 1 (A · Einstieg)",
          kurz: "Kamera zoomt auf Kachel A. Klick im Kurz-Check bis „Fertig“ → springt automatisch weiter zu B!",
          vorwissen: "Tutor wählt nur sinnvolle Abfrage-Arten (nicht immer dieselben 3).",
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
        phase: "Phase 3 · Raster 1: Einstieg (2 Spalten nebeneinander)",
        titel: "3.2 Raster 1B: Tutor nennt das Ziel (Kamera fährt nach rechts)",
        beschreibung: "Kachel B rechts neben dem Kurz-Check deckt sich auf; die Kamera gleitet hin (und „Zum Tutor“ oben findet sie immer wieder).",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 3 · Raster 1 (B · Ziel)",
          kurz: "Kachel B im selben Raster aufgedeckt; „Zum Tutor“ zoomt immer exakt auf die aktive Kachel.",
        },
        ausfuehren: () => {
          void lektionSchritt(2, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-1-tafel",
        phase: "Phase 4 · Raster 2: Hauptteil (nebeneinander A → B → C)",
        titel: "4.1 Raster 2A: Tafel (Fluss & Gauß) — B noch verschwommen",
        beschreibung: "Raster 2 legt Tafel (A) und Simulation (B) nebeneinander; nur A ist scharf, die Kamera zoomt auf A.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 4 · Raster 2 (A · Tafel)",
          kurz: "Tafel links aufgedeckt, Simulation rechts wartet noch verschwommen.",
          quellen: "Hauptskript Elektrostatik Kap. 3.2 (S. 42).",
        },
        ausfuehren: () => {
          void lektionSchritt(3, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-2-simulation",
        phase: "Phase 4 · Raster 2: Hauptteil (nebeneinander A → B → C)",
        titel: "4.2 Raster 2B: Simulation rechts neben der Tafel",
        beschreibung: "Kachel B (Simulation mit „Zurück auf Anfang“) deckt sich rechts neben der Tafel auf; Kamera fährt hinüber.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 4 · Raster 2 (B · Simulation)",
          kurz: "Waagerecht im Raster weiter: Simulation neben der Tafel aufgedeckt.",
        },
        ausfuehren: () => {
          void lektionSchritt(4, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-3-rechnung",
        phase: "Phase 4 · Raster 2: Hauptteil (nebeneinander A → B → C)",
        titel: "4.3 Spalte C: Rechnung Vollkugel-ABC (echte Engine + Zeiger)",
        beschreibung: "Rechts neben der Simulation auf derselben Höhe erscheint die echte Rechnungs-Kachel mit Nebenformeln & Geist-Zeiger; Kamera fährt rüber.",
        zielSelektor: ".brett-rechnung",
        denken: {
          phase: "Phase 4 · Raster 2 (C · Rechnung)",
          kurz: "Echte Mathe-Engine rechts auf derselben Höhe: Gleichzeichen untereinander, Zeiger zieht Nebenformel rein.",
          notation: "Q_ein = Q · (r³/R³), A = 4πr².",
        },
        ausfuehren: () => {
          void lektionSchritt(5, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-4-varianten",
        phase: "Phase 4 · Raster 2: Hauptteil (nebeneinander A → B → C)",
        titel: "4.4 Seiten-Raster rechts: Zwischenfrage (2a) oder Falsch-Abzweig",
        beschreibung: "Zwischenfragen oder Fehler-Rückfragen landen rechts daneben, ohne das Haupt-Raster zu zerreißen.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 4 · Seiten-Abzweig",
          kurz: "Schalte zwischen deiner Zwischenfrage (2a) und „Falsch geantwortet → Gegenfrage“ um.",
          aktionen: [
            { label: "Deine Zwischenfrage (2a)", aktiv: true, onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 2, ende: 0 }) },
            { label: "Falsch: Frage statt Lösung", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 3, ende: 0 }) },
          ],
        },
        ausfuehren: () => {
          void lektionSchritt(6, { anfang: 0, mitte: 2, ende: 0 });
        },
      },
      {
        id: "wf1-5-1-ende-varianten",
        phase: "Phase 5 · Raster 3 & 4: Enden testen & Gehirn (B)",
        titel: "5.1 Raster 3: Alle 4 Enden durchspielen (mit Rücksprung)",
        beschreibung: "Spiele Feynman, „Kurz-Check sitzt“, „Sitzt nicht → kleiner“ oder direkt den Abschluss nebeneinander im 2-Spalten-Raster durch.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 5 · Enden & Rücksprung",
          kurz: "Klick zwischen den 4 Enden hin und her, um jedes Szenario zu prüfen.",
          aktionen: [
            { label: "Ende 1: Feynman", aktiv: true, onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 0 }) },
            { label: "Ende 2: Kurz-Check sitzt", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 1 }) },
            { label: "Ende 3: Sitzt nicht → kleiner", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 2 }) },
            { label: "Ende 4: Direkt Gehirn", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 3 }) },
          ],
        },
        ausfuehren: () => {
          void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-5-2-gehirn",
        phase: "Phase 5 · Raster 3 & 4: Enden testen & Gehirn (B)",
        titel: "5.2 Raster 4 (2×2): Abschluss & Gehirn",
        beschreibung: "Auswendig (Merkblatt), Verstehen, Neu verknüpft und Wiederholung als 2×2-Raster rechts neben dem Abschluss.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 5 · Gehirn-Abschluss (B)",
          kurz: "1 Formel fürs Merkblatt, 2 neue Verknüpfungen, Wiederholung für morgen & in 3 Tagen geplant.",
          wiederholen: "Morgen: 1 Karte (Gauß). In 3 Tagen: Vollkugel nachrechnen.",
        },
        ausfuehren: () => {
          void lektionSchritt(7, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
    ],
  },
  {
    id: "wf-2-uebung",
    bereich: "workflow",
    titel: "2 · Übung & Blatt (A → B)",
    kurz: "7 Schritte: Echter Dialog „Übung starten“ → Tutor denkt → 4-Bereiche-Board → Abschluss",
    stufen: [
      {
        id: "wf2-1-1-dialog",
        phase: "Phase 1 · A: Echter Einstieg",
        titel: "1.1 Echter Dialog: „Übung starten“ (Blatt, Aufgaben, Theorie)",
        beschreibung: "Öffnet den echten „Übung starten“-Dialog der App (Blatt wählen, Aufgaben, „Direkt zur Aufgabe“ vs. „Erst kurz die Theorie dazu“, Wer rechnet).",
        zielSelektor: ".lektion-fenster",
        denken: {
          phase: "Phase 1 · Übung starten",
          kurz: "Echter App-Dialog — bei „Erst kurz die Theorie dazu“ gibt es kein trockenes MC vorab.",
        },
        ausfuehren: () => {
          workflowBuehne.setze(null);
          geheZuOrt("Tutor");
          lektionFenster.oeffne({ uebung: true, theorie: true });
        },
      },
      {
        id: "wf2-2-1-denken",
        phase: "Phase 2 · Tutor denkt & prüft Blatt (live animiert)",
        titel: "2.1 Live-Simulation: Blatt erkannt → Cortex-Lücken → 4-Bereiche-Board",
        beschreibung: "Spielt live ab, wie der Tutor Blatt 1 erkennt, deine Lücken im Cortex abgleicht und nur die fehlenden Theorie-Kacheln auswählt.",
        aufBuehne: true,
        denken: {
          phase: "Phase 2 · Übung vorbereitet (live)",
          kurz: "Blatt 1 (3 Aufgaben) erkannt; Theorie links vorbereitet.",
        },
        ausfuehren: () => {
          lektionFenster.leere();
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          workflowBuehne.setze({
            art: "tutor-denkt",
            titel: "Tutor bereitet Übungsblatt 1 vor …",
            untertitel: "Live-Simulation: Blatt, Lücken & Notation werden der Reihe nach geprüft.",
            animiert: true,
            schritte: UEBUNG_PREP_SCHRITTE,
            weiterLabel: "▶ Übung öffnen →",
          });
        },
      },
      {
        id: "wf2-3-1-board",
        phase: "Phase 3 · Arbeiten auf dem Whiteboard",
        titel: "3.1 4-Bereiche-Board: Theorie · A4-Blatt · Lösungsblatt · Rand",
        beschreibung: "Saubere Grenzen ohne Überlappung: oben schlanker Blatt-Stand, darunter links Theorie-Raster, Mitte A4-Blatt + Lösungsblatt, rechts Tutor-Rand.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase 3 · Rechnen",
          kurz: "Theorie liegt links neben dem Blatt; Korrigieren/Lösung erst nach eigenem Versuch aktiv.",
        },
        ausfuehren: () => {
          void uebungSchritt(1);
        },
      },
      {
        id: "wf2-3-2-hilfe",
        phase: "Phase 3 · Arbeiten auf dem Whiteboard",
        titel: "3.2 Gestufte Hilfe (Skript-Stelle → Leitfrage → erster Schritt)",
        beschreibung: "Steckst du fest, liefert der Tutor-Rand erst die Skript-Stelle, dann eine Leitfrage, dann den ersten Schritt — Kamera zoomt direkt hin.",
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
