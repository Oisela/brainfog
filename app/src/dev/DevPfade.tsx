import { useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { lektionFenster } from "../brett/lektion";
import { pdfLeiste } from "../brett/pdf-leiste";
import { tutorBrett } from "../brett/seite";
import { explorerApi } from "../explorer/api";
import { tutorFund, type FundPunkt } from "../tutor/frei/tutorFund";
import { ablauf } from "./spiel/ablauf";
import { devSeite } from "./spiel/DevSeiten";
import { leeresBrett, legeRaster } from "./spiel/kachel-arten";
import { latexVariante, legeLatexBrett, oeffneLatexEcht } from "./spiel/LatexEcht";
import { legeLektionBrett, legeUebungBrett, lektionWahl, uebungSchreibModus, type UebungSchreibModus } from "./spiel/lektion-uebung";
import { kachelPopup } from "./spiel/KachelPopup";
import { pruefung } from "./spiel/Pruefung";
import { legePruefungBrett } from "./spiel/wiederholen-pruefung";
import "./dev-pfade.css";

export interface VariantenKnopf {
  label: string;
  aktiv?: boolean;
  onClick: () => void;
}

export interface PfadUnterstufe {
  id: string;
  phase?: string;
  titel: string;
  beschreibung: string;
  fixMarker?: string;
  zielSelektor?: string;
  /** Optional quick variant switches rendered strictly inside the right-hand Dev Dashboard (never floating inside the app). */
  varianten?: VariantenKnopf[];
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
  Cortex: "faecher",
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

const LEKTION_FUND: readonly FundPunkt[] = [
  { id: "g1", kurz: "G1 Gold-Kern", detail: "Sokratisch führen, keine Lösung vor eigenem Versuch, ein Schritt pro Kachel." },
  { id: "g2", kurz: "G2 Vorlagen", detail: "Vollkugel-ABC + Matrix-Raster (1×1 / 1×2 / 2×2) + echte Mathe-Engine." },
  { id: "g3", kurz: "G3 Stil", detail: "Kurze Sätze, visuell vor Formel, Notation E(r), Q_ein, φ(r), ε₀." },
  { id: "g4", kurz: "G4 Fächer", detail: "Cortex Elektrostatik · Hauptskript T3 (S. 42) + Zweitskript Jackson." },
  { id: "g5", kurz: "G5 Stand", detail: "Punktladung & 4πr² sitzen ✓ · ρ / Q_ein innen hakt · 2 Wiederholungen fällig." },
  { id: "g6", kurz: "G6 Pflege", detail: "Abschluss-Update vorgemerkt (Merkblatt + 2 neue Verknüpfungen)." },
];

const UEBUNG_FUND: readonly FundPunkt[] = [
  { id: "g1", kurz: "G1 Gold-Kern", detail: "Hilfestufen (Skript → Leitfrage → erster Schritt), Korrektur nach Versuch." },
  { id: "g2", kurz: "G2 Vorlagen", detail: "4-Bereiche-Board (Theorie links · A4-Blatt · Lösungsblatt · Rand)." },
  { id: "g3", kurz: "G3 Stil", detail: "Hauptskript-Notation E(r), Q_ein, ε₀." },
  { id: "g4", kurz: "G4 Fächer", detail: "Blatt 1 (3 Aufgaben: Vollkugel/Schale, Kondensator, Ring) · Abgabe Do 18. 12." },
  { id: "g5", kurz: "G5 Stand", detail: "Außenfeld sitzt ✓ · Q_ein innen hakte → Theorie-Raster links vorbereitet." },
  { id: "g6", kurz: "G6 Pflege", detail: "Fehlermuster aus Aufgabe 1 werden für morgen als Lücke geplant." },
];

const PRUEFUNG_FUND: readonly FundPunkt[] = [
  { id: "klausur", kurz: "Altklausur (aufgespart)", detail: "Elektrostatik (eigener Prof, 90 min, 30 P) — bisher ungesehen." },
  { id: "hilfsmittel", kurz: "Hilfsmittel", detail: "Laut Cortex erlaubt: Formelsammlung + 1 A4-Merkblatt (Taschenrechner/Skript nein)." },
  { id: "stumm", kurz: "Tutor stumm", detail: "Kein Chat und keine Tipps bis zur Abgabe." },
];

const PDF_LERNEN_FUND: readonly FundPunkt[] = [
  { id: "stelle", kurz: "PDF-Stelle", detail: "Markierte Stelle auf Seite 1 im offenen PDF gelesen." },
  { id: "vorwissen", kurz: "Vorwissen", detail: "Nur die fehlende Zwischenstufe (Q_ein ∝ r³) erklärt — keine ganze Vorlesung." },
  { id: "kachel", kurz: "Erklär-Kachel", detail: "Rechts aufs Whiteboard gelegt — PDF bleibt links die ganze Zeit offen." },
];

/** Ensures the dev lesson board is actually the active open board and jumps to step `n`. */
async function lektionSchritt(n: number, wahl?: { anfang?: number; mitte?: number; ende?: number }) {
  lektionFenster.leere();
  kachelPopup.schliesse();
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
  if (wechsel) await legeLektionBrett(neu, n);
  else await ablauf.gehe(n);
}

/** Ensures the dev exercise board is actually the active open board and jumps to step `n`. */
async function uebungSchritt(n: number, modus?: UebungSchreibModus) {
  lektionFenster.leere();
  kachelPopup.schliesse();
  geheZuOrt("Tutor");
  pdfLeiste.schliesse();
  const aktuell = ablauf.jetzt();
  const zielModus = modus ?? uebungSchreibModus;
  const anderesBrett =
    !aktuell ||
    aktuell.titel !== "Übung" ||
    tutorBrett.zustand()?.brett !== aktuell.brett ||
    (modus !== undefined && modus !== uebungSchreibModus);
  if (anderesBrett) {
    pruefung.setzeModus(zielModus);
    await legeUebungBrett(zielModus, n);
  } else {
    await ablauf.gehe(n);
  }
}

/** Starts the mock exam with the real in-app check-off strip inside HansLeiste. */
async function starteProbepruefungMitFund() {
  lektionFenster.leere();
  geheZuOrt("Tutor");
  pdfLeiste.schliesse();
  tutorFund.zeigeFund("Probeprüfung vorbereitet", PRUEFUNG_FUND, { autoKompakt: true });
  await legePruefungBrett();
}

/** Lays 2 compact explanation tiles on a clean whiteboard when he picks "Kurz hier erklären". */
async function kurzAufWhiteboardErklaeren() {
  lektionFenster.leere();
  tutorFund.leere();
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

// Stable board state for Workflow 4 ("PDF lernen") so the PDF sidebar stays open across every step.
let pdfLernenBrettId: string | null = null;
let pdfLernenPhase = 0;

/** Finds the first real PDF in local vaults so Workflow 4 opens an actual file. */
async function findeErstesVaultPdf(): Promise<{ pfad: string; kennung?: string; cortex?: string } | null> {
  try {
    const vaults = (await explorerApi.vaults()).filter((v) => v.pfad);
    for (const v of vaults) {
      const baum = await explorerApi.baum(v.id);
      const pdf = baum.dateien.find((d) => d.da && /\.pdf$/i.test(d.pfad));
      if (pdf) return { pfad: pdf.pfad, kennung: pdf.kennung, cortex: pdf.cortex ?? undefined };
    }
  } catch {
    // Ignore outside Tauri; fallback opens the sidebar picker cleanly.
  }
  return null;
}

/**
 * Ensures the dedicated "PDF lernen" board is active beside an open PDF sidebar (default left:
 * PDF left, whiteboard right, tutor below — user can still switch left/right anytime!).
 * NEVER closes the PDF sidebar and NEVER replaces it with a lesson!
 */
async function oeffnePdfLernen(phase: "picker" | "lesen" | "erklaeren" | "merken") {
  lektionFenster.leere();
  geheZuOrt("Tutor");
  const aktiv = tutorBrett.zustand();
  const brauchtBrett = !pdfLernenBrettId || aktiv?.brett !== pdfLernenBrettId;
  if (brauchtBrett) {
    const { id } = await leeresBrett("PDF lernen (Dev)");
    pdfLernenBrettId = id;
    pdfLernenPhase = 0;
  }

  // Default PDF on the left on initial entry so PDF sits left, whiteboard right, tutor below.
  if (phase === "picker" && pdfLeiste.zustand().rand !== "links") {
    pdfLeiste.wechsle();
  }

  if (phase === "picker") {
    tutorFund.leere();
    if (pdfLeiste.zustand().rand !== "links") pdfLeiste.wechsle();
    pdfLeiste.oeffnePicker();
    return;
  }

  // Keep existing open PDF if one is already open; otherwise open the first real PDF from local vaults.
  const aktuellPdf = pdfLeiste.zustand().pdf;
  const pdf = aktuellPdf
    ? { pfad: aktuellPdf.datei, kennung: aktuellPdf.kennung, cortex: aktuellPdf.cortex }
    : await findeErstesVaultPdf();

  if (phase === "lesen") {
    tutorFund.leere();
    if (pdf) {
      pdfLeiste.zeige(pdf.pfad, 1, "ich", undefined, { kennung: pdf.kennung, cortex: pdf.cortex });
    } else {
      pdfLeiste.oeffne();
    }
    return;
  }

  // Keep the PDF open AND highlight/jump to the passage while explaining on the whiteboard beside it!
  if (pdf) {
    pdfLeiste.zeige(pdf.pfad, 1, "tutor", { text: "Aufgabe 1" }, { kennung: pdf.kennung, cortex: pdf.cortex });
  } else if (!pdfLeiste.zustand().offen) {
    pdfLeiste.oeffne();
  }

  if (phase === "erklaeren" && pdfLernenBrettId) {
    if (pdfLernenPhase < 1) {
      await legeRaster(pdfLernenBrettId, 2, 2, {
        name: "Kurze Erklärung zur PDF-Stelle · S. 1",
        farbe: "blau",
        wer: "tutor",
        spalten: 2,
        kacheln: [
          {
            spiel: {
              art: "info",
              kind: "Stelle im PDF (S. 1)",
              titel: "Warum hier Q_ein proportional zu r³ ist",
              text: "Im offenen PDF links steckt der Sprung: Die Kugel ist **homogen geladen** ($\\rho = \\text{konst.}$).\n\nDarum wächst die eingeschlossene Ladung mit dem Kugelvolumen $V(r) = \\tfrac{4}{3}\\pi r^3$, also $Q_{ein} = Q\\,(r/R)^3$.",
            },
            b: 50,
            h: 34,
          },
          {
            spiel: {
              art: "info",
              kind: "Weiter im PDF",
              titel: "Nächster Schritt im Dokument",
              text: "Mit $A(r) = 4\\pi r^2$ kürzt sich $r^2$ weg — übrig bleibt genau das lineare Feld $E(r) \\propto r$.\n\nLies links im PDF weiter oder markiere die nächste unklare Zeile.",
            },
            b: 50,
            h: 34,
          },
        ],
      });
      pdfLernenPhase = 1;
    }
    tutorFund.zeigeFund("PDF-Stelle erklärt", PDF_LERNEN_FUND, { autoKompakt: true });
    return;
  }

  if (phase === "merken" && pdfLernenBrettId) {
    if (pdfLernenPhase < 2) {
      await legeRaster(pdfLernenBrettId, 2, 42, {
        name: "Gemerkt · Herkunft S. 1",
        farbe: "gruen",
        wer: "tutor",
        spalten: 1,
        kacheln: [
          {
            spiel: {
              art: "info",
              kind: "Herkunft: PDF · Seite 1",
              titel: "Formel fürs Merkblatt & Gehirn",
              text: "$$E(r) = \\frac{Q\\,r}{4\\pi\\varepsilon_0 R^3} \\quad (r < R)$$\n\n- Gespeichert mit festem Anker auf **Seite 1** (Klick springt genau dorthin zurück)\n- Das PDF bleibt links weiter offen zum Weiterlesen.",
            },
            b: 60,
            h: 32,
          },
        ],
      });
      pdfLernenPhase = 2;
    }
    tutorFund.zeigeFund(
      "Mit Herkunft gemerkt",
      [
        { id: "formel", kurz: "Formel gemerkt", detail: "E(r) = Q·r / (4πε₀R³) fürs Merkblatt Elektrostatik." },
        { id: "anker", kurz: "Seiten-Anker S. 1", detail: "Direkter Rücksprung zur exakten Stelle im PDF gespeichert." },
      ],
      { autoKompakt: true },
    );
  }
}

/**
 * The 6 authoritative A→B workflows (16. 12. 2026, docs/workflows/01..06-*.md):
 * - Every workflow starts by showing ALL real entry paths (Dateien, Cortex, Woche, Startkarte, Dialog, Chat).
 * - Zero Dev-Dashboard chrome floats inside the app viewport — all workflow controls & variant buttons live
 *   strictly in the right-hand orange Dev Dashboard.
 * - Real in-app tutor preparation check-off animations render cleanly inside `HansLeiste` (`tutorFund`).
 */
export const STANDARD_PFADE: readonly DevPfad[] = [
  {
    id: "wf-1-lektion",
    bereich: "workflow",
    titel: "1 · Lektion & Frage (A → B)",
    kurz: "12 Schritte: Alle Einstiege → Check-off am Tutor → Mehrspaltiges Raster → Enden & Gehirn",
    stufen: [
      {
        id: "wf1-1-1-dateien",
        phase: "Phase 1 · A: Alle Einstiege → Gemeinsamer Dialog",
        titel: "1.1 Einstieg A: Dateien (Rechtsklick oder PDF-Kopf → „Lektion erstellen“)",
        beschreibung: "In Dateien per Rechtsklick auf eine Datei (oder über das Buch-Symbol oben am offenen PDF) startest du eine Lektion — die App bleibt dabei ruhig in Dateien.",
        zielSelektor: "[data-testid='explorer-baum']",
        ausfuehren: () => {
          lektionFenster.leere();
          tutorFund.leere();
          geheZuOrt("Dateien");
        },
      },
      {
        id: "wf1-1-2-frage",
        phase: "Phase 1 · A: Alle Einstiege → Gemeinsamer Dialog",
        titel: "1.2 Einstieg B: Direkt am Tutor fragen (2 Knöpfe in der Tutor-Leiste)",
        beschreibung: "Kein blockierendes Fenster: Der Tutor antwortet direkt unten in der Tutor-Leiste — kurz auf dem Whiteboard erklären (2 Kacheln) ODER in den gemeinsamen Lektions-Dialog wechseln.",
        zielSelektor: "[data-testid='tutor-fund-frage']",
        ausfuehren: () => {
          lektionFenster.leere();
          kachelPopup.schliesse();
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          tutorFund.zeigeFrage(
            "Warum wächst das elektrische Feld innen in einer Vollkugel linear mit r?",
            "Das ist ein größeres Thema (Gaußsches Gesetz + Ladungsdichte). Kurz hier in 2 Kacheln erklären oder gleich eine richtige Lektion daraus machen?",
            [
              { label: "Kurz hier erklären (2 Kacheln)", onClick: () => void kurzAufWhiteboardErklaeren() },
              {
                label: "Richtige Lektion erstellen",
                primaer: true,
                onClick: () => {
                  tutorFund.leere();
                  lektionFenster.oeffne({});
                },
              },
            ],
          );
        },
      },
      {
        id: "wf1-1-3-dialog",
        phase: "Phase 1 · A: Alle Einstiege → Gemeinsamer Dialog",
        titel: "1.3 Gemeinsamer Treffpunkt: Echter Dialog „Lektion erstellen“ (Liste · Ordnerbaum)",
        beschreibung: "Hier landen alle Einstiege (Dateien, Tutor-Startkarte, Tutor-Frage): Quelle per Liste oder Ordnerbaum wählen, Kapitel eingrenzen, Modell wählen → „Weiter“.",
        zielSelektor: ".lektion-fenster",
        ausfuehren: () => {
          tutorFund.leere();
          geheZuOrt("Tutor");
          lektionFenster.oeffne({});
        },
      },
      {
        id: "wf1-2-1-fund",
        phase: "Phase 2 · Schneller G1–G6 Abgleich → Los / Minimieren",
        titel: "2.1 Nach „Weiter“: Schneller G1–G6 Abgleich → „Los“ oder „Minimieren“ (nur dann oben in der Statusbar)",
        beschreibung: "Alle 6 Gedächtnisse (G1–G6) haken blitzschnell ab. Klickst du „Minimieren“, wandert die Statusbar-Anzeige nach oben; bei „Los“ öffnet sich direkt der Kurz-Check — nichts doppelt!",
        zielSelektor: "[data-testid='cortex-abgleich-liste']",
        ausfuehren: () => {
          lektionFenster.leere();
          tutorFund.leere();
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          kachelPopup.oeffne("cortex-lektion", {
            onMinimieren: () => {
              tutorFund.zeigeFund("Lektion", LEKTION_FUND, {
                autoKompakt: false,
                aktion: {
                  label: "Los",
                  primaer: true,
                  onClick: () => {
                    tutorFund.leere();
                    void lektionSchritt(1).then(() => kachelPopup.oeffne("einstieg"));
                  },
                },
              });
            },
            onLos: () => {
              tutorFund.leere();
              void lektionSchritt(1, { anfang: 0, mitte: 0, ende: 0 }).then(() => kachelPopup.oeffne("einstieg"));
            },
          });
        },
      },
      {
        id: "wf1-3-1-anfang",
        phase: "Phase 3 · Matrix-Raster 1 (2×1): Kopie-Kachel & Ziel",
        titel: "3.1 Raster 1A: Kurz-Check bleibt als 1×1-Kachel-Kopie (Klick öffnet Pop-up wieder)",
        beschreibung: "Festes Matrix-Raster mit sauberen Grundgrößen und null Scrollbalken. Klick auf „Kurz-Check nochmal öffnen“ holt das Pop-up jederzeit zurück.",
        zielSelektor: ".brett",
        varianten: [
          { label: "Einstieg 1: Kurz-Check-Kopie", aktiv: true, onClick: () => void lektionSchritt(1, { anfang: 0, mitte: 0, ende: 0 }) },
          { label: "Einstieg 2: Vorhersage", onClick: () => void lektionSchritt(1, { anfang: 1, mitte: 0, ende: 0 }) },
          { label: "Einstieg 3: Alltagsbeispiel", onClick: () => void lektionSchritt(1, { anfang: 2, mitte: 0, ende: 0 }) },
        ],
        ausfuehren: () => {
          tutorFund.leere();
          void lektionSchritt(1, { anfang: 0, mitte: 0, ende: 0 }).then(() => kachelPopup.oeffne("einstieg"));
        },
      },
      {
        id: "wf1-3-2-ziel",
        phase: "Phase 3 · Matrix-Raster 1 (2×1): Kopie-Kachel & Ziel",
        titel: "3.2 Raster 1B: Ziel rechts im selben Matrix-Raster",
        beschreibung: "Kachel B (1×1) deckt sich rechts auf; Kamera fährt hin.",
        zielSelektor: ".brett",
        ausfuehren: () => {
          void lektionSchritt(2, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-1-tafel",
        phase: "Phase 4 · Matrix-Raster 2 (4×2): Tafel · Simulation · Rechnung in EINER Matrix",
        titel: "4.1 Raster 2A (1×2): Tafel (Fluss & Gauß)",
        beschreibung: "Tafel (1×2), Simulation (1×2) und Rechnung (2×2) liegen alle fest in EINER 4×2-Matrix — kein freistehendes Einzel-Ding mehr!",
        zielSelektor: ".brett",
        ausfuehren: () => {
          void lektionSchritt(3, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-2-simulation",
        phase: "Phase 4 · Matrix-Raster 2 (4×2): Tafel · Simulation · Rechnung in EINER Matrix",
        titel: "4.2 Raster 2B (1×2): Simulation rechts neben der Tafel",
        beschreibung: "Simulation mit „Zurück auf Anfang“ deckt sich auf Spalte 2 derselben Matrix auf.",
        zielSelektor: ".brett",
        ausfuehren: () => {
          void lektionSchritt(4, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-3-rechnung",
        phase: "Phase 4 · Matrix-Raster 2 (4×2): Tafel · Simulation · Rechnung in EINER Matrix",
        titel: "4.3 Raster 2C (2×2): Rechnung Vollkugel-ABC (echte Engine direkt in der Matrix)",
        beschreibung: "Keine lose Einzel-Box mehr: Nebenformeln + echte Mathe-Engine + Geist-Zeiger sitzen direkt in der 2×2-Matrix-Zelle neben der Simulation.",
        zielSelektor: ".brett-rechnung",
        ausfuehren: () => {
          void lektionSchritt(5, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-4-karten",
        phase: "Phase 5 · Matrix-Raster 3 (4×2): Alle Abfragen, 3D-Simulation & Anwendung",
        titel: "5.1 Raster 3 (4×2): Alle 6 Abfragen + 3D-Simulation + Anwendung (oder Abzweige)",
        beschreibung: "Alle Kachel-Arten ohne Scrollbalken: Vorhersage (Sofort-Check + Sicher?), Lücke (blaue Punkte in LaTeX), Fehler, Reihenfolge, Einsortieren, Beschriften, 3D-Simulation & Anwendung.",
        zielSelektor: ".brett",
        varianten: [
          { label: "Alle Kacheln (4×2)", aktiv: true, onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 0 }) },
          { label: "Zwischenfrage (2a)", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 2, ende: 0 }) },
          { label: "Falsch → Gegenfrage", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 3, ende: 0 }) },
        ],
        ausfuehren: () => {
          void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-5-1-ende-varianten",
        phase: "Phase 6 · Matrix-Raster 4 (3×2): Feynman (2×2) & Gehirn-Pop-up (B)",
        titel: "6.1 Raster 4: Feynman als 2×2-Kachel (2 Spalten: Fragen + 1.1 | Transkript) & Enden",
        beschreibung: "Feynman in 2 Spalten: links nummerierte Fragen mit runden grünen Häkchen rechts + aufklappbarer Zwischenfrage 1.1; rechts das Live-Transkript.",
        zielSelektor: ".brett",
        varianten: [
          { label: "Ende 1: Feynman (2×2)", aktiv: true, onClick: () => void lektionSchritt(7, { anfang: 0, mitte: 0, ende: 0 }) },
          { label: "Ende 2: Kurz-Check sitzt", onClick: () => void lektionSchritt(7, { anfang: 0, mitte: 0, ende: 1 }) },
          { label: "Ende 3: Sitzt nicht → kleiner", onClick: () => void lektionSchritt(7, { anfang: 0, mitte: 0, ende: 2 }) },
          { label: "Ende 4: Direkt Gehirn", onClick: () => void lektionSchritt(7, { anfang: 0, mitte: 0, ende: 3 }) },
        ],
        ausfuehren: () => {
          void lektionSchritt(7, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-5-2-gehirn",
        phase: "Phase 6 · Matrix-Raster 4 (3×2): Feynman (2×2) & Gehirn-Pop-up (B)",
        titel: "6.2 Abschluss: „Was willst du lernen?“ → Gehirn-Update (bleibt als Kachel)",
        beschreibung: "Zuerst wählst du pro Punkt „Auswendig · Nur verstehen · Weglassen“, dann animiert „Ins Gehirn übernehmen“ das Update — danach bleibt die Übersicht-Kachel auf dem Board.",
        zielSelektor: ".spiel-popup",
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
    kurz: "8 Schritte: Alle Einstiege → Echter Dialog + Status „Los“ → HTML-Lösungsblatt / A4-Korrektur am Blatt → Abschluss",
    stufen: [
      {
        id: "wf2-1-1-dateien",
        phase: "Phase 1 · A: Alle Einstiege → Echter Dialog „Übung starten“",
        titel: "1.1 Einstieg A: Dateien (Rechtsklick auf Übungsblatt → „Übung erstellen“)",
        beschreibung: "In Dateien per Rechtsklick auf ein Übungsblatt-PDF (oder Aufgaben-Symbol im PDF-Kopf) startest du direkt „Übung erstellen“.",
        zielSelektor: "[data-testid='explorer-baum']",
        ausfuehren: () => {
          lektionFenster.leere();
          tutorFund.leere();
          geheZuOrt("Dateien");
        },
      },
      {
        id: "wf2-1-2-tutor",
        phase: "Phase 1 · A: Alle Einstiege → Echter Dialog „Übung starten“",
        titel: "1.2 Einstieg B: Direkt am Tutor sagen („Ich will Blatt 1 üben“)",
        beschreibung: "Auch direkt über den Tutor-Chat/Sprache kannst du jederzeit eine Übung starten — landet im selben echten Dialog „Übung starten“.",
        zielSelektor: "[data-testid='tutor-fund-frage']",
        ausfuehren: () => {
          lektionFenster.leere();
          kachelPopup.schliesse();
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          tutorFund.zeigeFrage(
            "Ich will Übungsblatt 1 rechnen — erst kurz Theorie zu Aufgabe 1.",
            "Alles klar! Ich öffne dir den echten „Übung starten“-Dialog mit Blatt 1, Theorie davor und deiner Schreib-Wahl.",
            [
              {
                label: "Übung starten öffnen",
                primaer: true,
                onClick: () => {
                  tutorFund.leere();
                  lektionFenster.oeffne({ uebung: true, theorie: true });
                },
              },
            ],
          );
        },
      },
      {
        id: "wf2-1-3-dialog",
        phase: "Phase 1 · A: Alle Einstiege → Echter Dialog „Übung starten“",
        titel: "1.3 Gemeinsamer Treffpunkt: Echter Dialog „Übung starten“ (alle echten Optionen + Wo schreibst du?)",
        beschreibung: "Der echte App-Dialog behält alles: Blatt/Ordnerbaum, „Welche Aufgaben?“, „Theorie davor?“, „Wer rechnet?“, neu „Wo schreibst du?“ (HTML-Lösungsblatt vs. In der App) und Modell.",
        zielSelektor: ".lektion-fenster",
        ausfuehren: () => {
          tutorFund.leere();
          geheZuOrt("Tutor");
          lektionFenster.oeffne({ uebung: true, theorie: true });
        },
      },
      {
        id: "wf2-2-1-fund",
        phase: "Phase 2 · Schneller G1–G6 Abgleich → Echte Statusleiste („Übung 1 · Los“)",
        titel: "2.1 Nach „Los“: G1–G6 Abgleich → „Los“ oder „Minimieren“ (echte Statusleiste oben mit „Los“)",
        beschreibung: "Hakt alle 6 Gedächtnisse ab; klickst du „Minimieren“, erscheint oben die echte Status-Marke „Übung 1 · ist bereit“ mit „Los“ (genau wie im echten Vorbereitungs-Status).",
        zielSelektor: "[data-testid='cortex-abgleich-liste']",
        ausfuehren: () => {
          lektionFenster.leere();
          tutorFund.leere();
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          kachelPopup.oeffne("cortex-uebung", {
            onMinimieren: () => {
              tutorFund.zeigeFund("Übung", UEBUNG_FUND, {
                autoKompakt: false,
                aktion: {
                  label: "Los",
                  primaer: true,
                  onClick: () => {
                    tutorFund.leere();
                    void uebungSchritt(1);
                  },
                },
              });
            },
            onLos: (modus) => {
              tutorFund.leere();
              void uebungSchritt(1, modus);
            },
          });
        },
      },
      {
        id: "wf2-3-1-board",
        phase: "Phase 3 · Arbeiten auf dem Blatt (HTML-Lösungsblatt oder A4-Schreibblatt)",
        titel: "3.1 Theorie · Blatt 1 · Lösungsblatt (echtes HTML-Lösungsblatt oder A4-Schreibblatt)",
        beschreibung: "Das echte HTML-Lösungsblatt (Auf Papier / Extern: ↓ PDF, Aufdecken, Skript-Punkte, Notizen & Hinweise direkt am Blatt) bleibt erhalten — umschaltbar auf „In der App“ (liniertes A4).",
        zielSelektor: ".brett",
        varianten: [
          { label: "HTML-Lösungsblatt (Auf Papier)", aktiv: true, onClick: () => void uebungSchritt(1, "papier") },
          { label: "In der App (A4-Schreibblatt)", onClick: () => void uebungSchritt(1, "app") },
        ],
        ausfuehren: () => {
          tutorFund.leere();
          void uebungSchritt(1, "papier");
        },
      },
      {
        id: "wf2-3-2-korrektur",
        phase: "Phase 3 · Arbeiten auf dem Blatt (HTML-Lösungsblatt oder A4-Schreibblatt)",
        titel: "3.2 Hilfe & Korrektur direkt AUF dem Blatt (nicht nebendran!)",
        beschreibung: "Im HTML-Lösungsblatt stehen Tutor-Hinweise direkt im Blatt-Rand, im A4-Schreibblatt direkt an der Zeile (rote Welle, grüne Haken, Gegenfrage) — umschaltbar rechts!",
        zielSelektor: ".brett",
        varianten: [
          { label: "In der App (A4 + rote Welle)", aktiv: true, onClick: () => void uebungSchritt(2, "app") },
          { label: "HTML-Lösungsblatt (Hinweis am Blatt)", onClick: () => void uebungSchritt(2, "papier") },
        ],
        ausfuehren: () => {
          void uebungSchritt(2, "app");
        },
      },
      {
        id: "wf2-3-3-theorie-rechts",
        phase: "Phase 3 · Arbeiten auf dem Blatt (HTML-Lösungsblatt oder A4-Schreibblatt)",
        titel: "3.3 Rechts daneben: nur optionale Zwischentheorie & Musterlösung (Mathe-Engine)",
        beschreibung: "Rechts neben dem Blatt kommen nur optionale Zwischentheorie-Kacheln (Skriptum/Tafel) und auf Wunsch die echte Mathe-Engine für einen einzelnen Schritt.",
        zielSelektor: ".brett",
        varianten: [
          { label: "Zwischentheorie (Skript + Tafel)", aktiv: true, onClick: () => void uebungSchritt(3) },
          { label: "Schritt zeigen (Mathe-Engine)", onClick: () => void uebungSchritt(4) },
        ],
        ausfuehren: () => {
          void uebungSchritt(3);
        },
      },
      {
        id: "wf2-4-1-abschluss",
        phase: "Phase 4 · B: Abschluss & Belege",
        titel: "4.1 Blatt-Stand „a ✓“ & Abschluss ins Gehirn",
        beschreibung: "Aufgabe 1a ist oben im Blatt-Stand abgehakt, Fehlermuster für morgen eingeplant, Lösungsblatt per „↓ PDF“ exportierbar.",
        zielSelektor: ".brett",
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
    kurz: "9 Schritte: Alle 4 Einstiege (Dateien · Cortex · Woche · Startkarte) → Prüfung → Abgabe → Mündlich",
    stufen: [
      {
        id: "wf3-1-1-dateien",
        phase: "Phase 1 · A: Alle 4 Einstiege",
        titel: "1.1 Einstieg A: Dateien (Rechtsklick auf Altklausur-PDF → „Probeprüfung starten“)",
        beschreibung: "Mach in Dateien einen Rechtsklick auf ein PDF — dort steht jetzt direkt „Probeprüfung starten“ unter „Übung erstellen“.",
        zielSelektor: "[data-testid='explorer-baum']",
        ausfuehren: () => {
          lektionFenster.leere();
          tutorFund.leere();
          geheZuOrt("Dateien");
        },
      },
      {
        id: "wf3-1-2-cortex",
        phase: "Phase 1 · A: Alle 4 Einstiege",
        titel: "1.2 Einstieg B: Cortex-Übersicht (Altprüfungen → „▶ Probeprüfung starten“)",
        beschreibung: "Im Steckbrief siehst du deine Altprüfungen (3 vom Prof · 2 aufgespart) und startest direkt per „▶ Probeprüfung starten“.",
        zielSelektor: "[data-testid='cortex-probepruefung-btn']",
        ausfuehren: () => {
          lektionFenster.leere();
          tutorFund.leere();
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "el", null);
        },
      },
      {
        id: "wf3-1-3-woche",
        phase: "Phase 1 · A: Alle 4 Einstiege",
        titel: "1.3 Einstieg C: Wochenplan (Klick auf „Erste Probe 16. 1.“)",
        beschreibung: "Auch direkt aus den nächsten 8 Wochen startet ein Klick auf „Erste Probe 16. 1.“ die Probeprüfung.",
        zielSelektor: ".ds-acht",
        ausfuehren: () => {
          lektionFenster.leere();
          tutorFund.leere();
          pdfLeiste.schliesse();
          devSeite.zeige("woche", undefined, null);
        },
      },
      {
        id: "wf3-1-4-startkarte",
        phase: "Phase 1 · A: Alle 4 Einstiege",
        titel: "1.4 Einstieg D: Tutor-Startkarte (Knopf „Probeprüfung“)",
        beschreibung: "Auf der ruhigen Tutor-Startkarte steht jetzt neben „Lektion erstellen“ und „Übung + Theorie“ auch „Probeprüfung“.",
        zielSelektor: "[data-testid='tutor-start-karte']",
        ausfuehren: () => {
          lektionFenster.leere();
          tutorFund.leere();
          pdfLeiste.schliesse();
          tutorBrett.setze(null);
          geheZuOrt("Tutor");
        },
      },
      {
        id: "wf3-2-1-start",
        phase: "Phase 2 · Schriftliche Prüfung (Tutor stumm)",
        titel: "2.1 Prüfung startet: A4-Seiten + Schreibmodus („In der App“ vs. „Auf Papier / Extern“)",
        beschreibung: "Oben in der Prüfungs-Leiste (und hier rechts) kannst du zwischen „In der App“ (liniertes A4) und „Auf Papier / Extern“ (aufklappbare Aufgaben + Foto) umschalten.",
        zielSelektor: ".spiel-pruefkopf",
        varianten: [
          { label: "In der App (A4)", aktiv: true, onClick: () => pruefung.setzeModus("app") },
          { label: "Auf Papier / Extern", onClick: () => pruefung.setzeModus("papier") },
        ],
        ausfuehren: () => {
          pruefung.setzeModus("app");
          void starteProbepruefungMitFund();
        },
      },
      {
        id: "wf3-2-2-hilfsmittel",
        phase: "Phase 2 · Schriftliche Prüfung (Tutor stumm)",
        titel: "2.2 Erlaubte „Hilfsmittel“ dazulegen (Formelsammlung + Merkblatt)",
        beschreibung: "Legt genau die laut Cortex erlaubten Hilfsmittel lesend links neben die Prüfung.",
        zielSelektor: ".spiel-pruefkopf",
        ausfuehren: () => klickeKnopf(/^Hilfsmittel$/, ".spiel-pruefkopf", 20),
      },
      {
        id: "wf3-2-3-korrektur",
        phase: "Phase 2 · Schriftliche Prüfung (Tutor stumm)",
        titel: "2.3 Korrektur an Aufgabe 1 → rote Welle + Hinweis-Rand",
        beschreibung: "Fehlerzeile auf dem A4-Lösungsblatt bekommt rote Wellenlinie + Verbindung in den Tutor-Rand.",
        zielSelektor: ".pb-blatt",
        ausfuehren: () => klickeKnopf(/^Korrigieren$/, ".pb-blatt", 20),
      },
      {
        id: "wf3-3-1-abgabe",
        phase: "Phase 3 · B: Abgabe & Nachbereitung",
        titel: "3.1 Abgeben → Bilanz (18/30 P) & „Aufgabe 1 zerlegen“",
        beschreibung: "Zeigt Punkte je Aufgabe, Bilanz und den direkten Rücksprung „Aufgabe 1 zerlegen“ in Workflow 2 (Übung).",
        zielSelektor: ".spiel-pruefkopf",
        ausfuehren: () => klickeKnopf(/^Abgeben$/, ".spiel-pruefkopf", 20),
      },
      {
        id: "wf3-4-1-muendlich",
        phase: "Phase 4 · Abzweig: Mündliche Prüfung",
        titel: "4.1 Mündliche Prüfung: Abschluss-Protokoll (eigene Seite, korrigierbar)",
        beschreibung: "Eigene ruhige Seite statt Pop-up: Jede Bewertung („Sitzt / Wacklig / Sitzt nicht“) lässt sich vor dem Übernehmen ins Gehirn korrigieren.",
        zielSelektor: ".dev-seite",
        ausfuehren: () => {
          tutorFund.leere();
          pdfLeiste.schliesse();
          devSeite.zeige("muendlich");
        },
      },
    ],
  },
  {
    id: "wf-4-pdf-lernen",
    bereich: "workflow",
    titel: "4 · PDF, Paper & MD lernen (A → B)",
    kurz: "4 Schritte: PDF links offen, Whiteboard rechts, Tutor unten — PDF bleibt immer offen!",
    stufen: [
      {
        id: "wf4-1-picker",
        phase: "Phase 1 · A: PDF wählen",
        titel: "1.1 Ordner-Knopf → PDF-Explorer links neben dem Whiteboard",
        beschreibung: "Öffnet den Explorer-Baum gefiltert nach PDFs (`Dieses Fach · Alle PDFs`) links neben dem Whiteboard — links/rechts jederzeit umschaltbar.",
        zielSelektor: ".wb-pdf-explorer",
        ausfuehren: () => {
          void oeffnePdfLernen("picker");
        },
      },
      {
        id: "wf4-2-pdf-offen",
        phase: "Phase 2 · Lesen (PDF bleibt offen!)",
        titel: "2.1 PDF links offen + Whiteboard rechts + Tutor unten",
        beschreibung: "Zentriertes PDF + klares „Anderes PDF“ links, leeres Whiteboard rechts daneben, Tutor unten — bereit zum Durchgehen.",
        zielSelektor: ".wb-pdf",
        ausfuehren: () => {
          void oeffnePdfLernen("lesen");
        },
      },
      {
        id: "wf4-3-erklaerung",
        phase: "Phase 3 · „Das verstehe ich nicht“ (PDF bleibt offen!)",
        titel: "3.1 Tutor zeigt im PDF & legt kurze Erklär-Kachel rechts aufs Whiteboard",
        beschreibung: "Das PDF bleibt die ganze Zeit links offen! Der Tutor markiert die Stelle im PDF, hakt seine Prüfung unten ab und legt rechts nur eine kurze Erklärung daneben — keine ganze Lektion.",
        zielSelektor: ".brett",
        ausfuehren: () => {
          void oeffnePdfLernen("erklaeren");
        },
      },
      {
        id: "wf4-4-merken",
        phase: "Phase 4 · B: Merken mit Herkunft (PDF bleibt weiter offen)",
        titel: "4.1 Formel mit exakter Seiten-Herkunft (S. 1) merken",
        beschreibung: "Rechts landet die gemerkte Formel mit festem Anker auf Seite 1; links bleibt das PDF offen zum Weiterlesen.",
        zielSelektor: ".brett",
        ausfuehren: () => {
          void oeffnePdfLernen("merken");
        },
      },
    ],
  },
  {
    id: "wf-5-latex",
    bereich: "workflow",
    titel: "5 · LaTeX schreiben (A → B)",
    kurz: "3 Schritte: Sichtbarer Knopf „LaTeX öffnen“ → Weg 1 (Zoom ran) → Weg 2 (neben Kachel)",
    stufen: [
      {
        id: "wf5-1-einstieg",
        phase: "Phase 1 · A: Klarer Einstieg",
        titel: "1.1 Sichtbarer Knopf „LaTeX öffnen“ über der PDF-Kachel",
        beschreibung: "Über jeder PDF-Kachel mit `.tex`-Quelle steht klar sichtbar „LaTeX öffnen“ + Weg-Umschalter `1 · 2`.",
        zielSelektor: ".latex-oeffnen",
        ausfuehren: () => {
          tutorFund.leere();
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          latexVariante.setze(1);
          void import("./spiel/kachel-arten").then(async ({ leeresBrett: neuBrett, legeRaster: neuRaster, paketDateien, A4 }) => {
            const { id } = await neuBrett("LaTeX (Dev)");
            const datei = await paketDateien();
            await neuRaster(id, 2, 2, {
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
        beschreibung: "Links Editor + Schreib-Coach + Konsole; rechts normaler App-PDF-Viewer mit Auto-Rendern AN.",
        zielSelektor: ".latex-platz",
        ausfuehren: () => {
          tutorFund.leere();
          geheZuOrt("Tutor");
          latexVariante.setze(1);
          void legeLatexBrett();
        },
      },
      {
        id: "wf5-3-weg2",
        phase: "Phase 2 · Alternative direkt im Board",
        titel: "2.2 Weg 2: LaTeX direkt links neben PDF-Kachel aufklappen",
        beschreibung: "Die PDF-Kachel bleibt im Whiteboard; links daneben klappt der Quelltext direkt in der Board-Welt auf.",
        zielSelektor: ".latex-aufgeklappt",
        ausfuehren: () => {
          tutorFund.leere();
          geheZuOrt("Tutor");
          latexVariante.setze(2);
          if (document.querySelector(".brett .brett-pdf")) {
            void oeffneLatexEcht();
          } else {
            void legeLatexBrett();
          }
        },
      },
    ],
  },
  {
    id: "wf-6-cortex",
    bereich: "workflow",
    titel: "6 · Cortex einrichten (A → B)",
    kurz: "6 Schritte: Einstieg Dateien/Cortex → Quellen (Haupt/Zweit/Prof/Aufgespart) → Notation → Hilfsmittel → Woche",
    stufen: [
      {
        id: "wf6-1-dateien",
        phase: "Phase 1 · A: Alle Einstiege",
        titel: "1.1 Einstieg A: Dateien (Rechtsklick auf Fach-Ordner → „Zum Cortex machen“)",
        beschreibung: "Jeder oberste Fach-Ordner in Dateien lässt sich per Rechtsklick sofort als Cortex einrichten.",
        zielSelektor: "[data-testid='explorer-baum']",
        ausfuehren: () => {
          tutorFund.leere();
          geheZuOrt("Dateien");
        },
      },
      {
        id: "wf6-2-uebersicht",
        phase: "Phase 1 · A: Alle Einstiege",
        titel: "1.2 Einstieg B: Fach-Übersicht (Elektrostatik, mit Steckbrief & To-dos)",
        beschreibung: "Eigene ruhige Seite je Fach: Steckbrief (Hauptskript, Zweitskript, Notation, Altprüfungen vom Prof vs. fremd + aufgespart, Hilfsmittel), To-dos, Whiteboards.",
        zielSelektor: ".dev-seite",
        ausfuehren: () => {
          tutorFund.leere();
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "el", null);
        },
      },
      {
        id: "wf6-3-quellen",
        phase: "Phase 2 · Onboarding: Quellen & Regeln",
        titel: "2.1 Quellen einordnen: Hauptskript, Zweitskript, Altprüfungen (Prof/fremd + aufgespart)",
        beschreibung: "Ordner-Scan listet alle 6 PDFs: pro Datei Rolle wählen + „aufgespart“-Schalter bei Altprüfungen.",
        zielSelektor: ".ds-onboarding",
        ausfuehren: () => {
          tutorFund.leere();
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "qo", 0);
        },
      },
      {
        id: "wf6-4-notation",
        phase: "Phase 2 · Onboarding: Quellen & Regeln",
        titel: "2.2 Notation aus Hauptskript prüfen & 1-Klick anpassen",
        beschreibung: "Die gezogenen Formelzeichen prüfen — ab sofort nutzt der Tutor genau diese Schreibweise.",
        zielSelektor: ".ds-onboarding",
        ausfuehren: () => {
          tutorFund.leere();
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "qo", 1);
        },
      },
      {
        id: "wf6-5-hilfsmittel",
        phase: "Phase 2 · Onboarding: Quellen & Regeln",
        titel: "2.3 Prüfungsform & erlaubte Hilfsmittel festlegen",
        beschreibung: "Schriftlich/mündlich, Dauer, Termin + erlaubte Hilfsmittel — steuert direkt Workflow 3 (Probeprüfung).",
        zielSelektor: ".ds-onboarding",
        ausfuehren: () => {
          tutorFund.leere();
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "qo", 2);
        },
      },
      {
        id: "wf6-6-woche",
        phase: "Phase 3 · B: Wochenplanung",
        titel: "3.1 Wochenplanung (Aufgaben, To-dos, Termine)",
        beschreibung: "Alle Cortexe in einer ruhigen Wochenansicht — Klick auf „Erste Probe 16. 1.“ startet direkt die Probeprüfung.",
        zielSelektor: ".dev-seite",
        ausfuehren: () => {
          tutorFund.leere();
          pdfLeiste.schliesse();
          devSeite.zeige("woche", undefined, null);
        },
      },
    ],
  },
];

/**
 * Unified DEV workflow dashboard embedded strictly inside the right-side orange Dev bar.
 * Zero dev controls or phase banners float inside the app viewport.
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
  const [aktivVariante, setAktivVariante] = useState<string | null>(null);

  const aktiverPfad = STANDARD_PFADE.find((p) => p.id === aktiverPfadId) ?? null;
  const aktuelleStufe = aktiverPfad?.stufen[stufenIndex] ?? null;

  // Listen to real in-app mock-exam and PDF-Board triggers from Dateien, Cortex, Woche, Tutor & PdfLeiste.
  useEffect(() => {
    const onPruefung = () => {
      void starteProbepruefungMitFund();
    };
    const onPdfBoard = (ev: Event) => {
      const detail = (ev as CustomEvent<{ pfad?: string; name?: string; kennung?: string; cortex?: string }>).detail ?? {};
      void (async () => {
        lektionFenster.leere();
        kachelPopup.schliesse();
        geheZuOrt("Tutor");
        const titel = `PDF-Board · ${detail.name ?? "Dokument"}`;
        // Reuse existing companion board for this PDF without wiping existing tiles!
        const { tauriBrettApi } = await import("../brett/api");
        const koepfe = await tauriBrettApi.liste().catch(() => []);
        const vorhanden = koepfe.find((k) => k.titel === titel);
        const id = vorhanden ? vorhanden.id : (await leeresBrett(titel)).id;
        if (vorhanden) tutorBrett.setze({ art: "brett", brett: id, titel });
        pdfLernenBrettId = id;
        if (pdfLeiste.zustand().rand !== "links") pdfLeiste.wechsle();
        if (detail.pfad) {
          pdfLeiste.zeige(detail.pfad, 1, "ich", undefined, { kennung: detail.kennung, cortex: detail.cortex });
        } else {
          pdfLeiste.oeffne();
        }
      })();
    };
    window.addEventListener("brainfog:probepruefung-starten", onPruefung);
    window.addEventListener("brainfog:pdf-board-oeffnen", onPdfBoard);
    return () => {
      window.removeEventListener("brainfog:probepruefung-starten", onPruefung);
      window.removeEventListener("brainfog:pdf-board-oeffnen", onPdfBoard);
    };
  }, []);

  useEffect(() => {
    setAktivVariante(aktuelleStufe?.varianten?.find((v) => v.aktiv)?.label ?? null);
  }, [aktuelleStufe?.id]);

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
    tutorFund.leere();
    kachelPopup.schliesse();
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
          {aktuelleStufe.varianten && aktuelleStufe.varianten.length > 0 && (
            <div className="dev-pfad-varianten" role="group" aria-label="Varianten dieses Schritts">
              {aktuelleStufe.varianten.map((v) => (
                <button
                  key={v.label}
                  type="button"
                  className={`dev-pfad-btn${aktivVariante === v.label ? " primaer" : ""}`}
                  aria-pressed={aktivVariante === v.label}
                  onClick={() => {
                    setAktivVariante(v.label);
                    v.onClick();
                  }}
                >
                  {v.label}
                </button>
              ))}
            </div>
          )}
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
