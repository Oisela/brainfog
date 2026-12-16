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
import "./dev-pfade.css";

export interface PfadUnterstufe {
  id: string;
  phase?: string;
  titel: string;
  beschreibung: string;
  fixMarker?: string;
  frage?: string;
  zielSelektor?: string;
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
  geheZuOrt("Tutor");
  pdfLeiste.schliesse();
  if (ablauf.jetzt()?.titel !== "Übung") await legeUebungBrett();
  if (n > 1) await ablauf.gehe(n);
}

/** Opens the first available PDF from local vaults inside the right/left PDF sidebar. */
async function zeigeErstesPdfInLeiste() {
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

/**
 * The 6 authoritative A→B workflows (16. 12. 2026, docs/workflows/01..06-*.md).
 * Each step drives the real dev view and feeds `TutorDenkBalken` with the tutor's visible reasoning.
 */
export const STANDARD_PFADE: readonly DevPfad[] = [
  {
    id: "wf-1-lektion",
    bereich: "workflow",
    titel: "1 · Lektion & Frage (A → B)",
    kurz: "Input-Wahl → Tutor denkt → Vollkugel-ABC → Enden + Rücksprung",
    stufen: [
      {
        id: "wf1-0-input",
        phase: "A · Input & Einstieg",
        titel: "1. Input wählen (PDF + Kapitel vs. einfache Frage)",
        beschreibung: "Egal ob Startkarte, Chat-Frage, Dateien oder Cortex: zuerst steht fest, was dein Input ist (PDF-Kapitel oder freie Frage) und wie tief erklärt wird.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase A · Input-Wahl",
          kurz: "Was ist dein Einstieg? Wähle PDF + Kapitel oder eine einfache Frage (und die Tiefe).",
          defaultOffen: true,
          quellen: "Alle Einstiege (Startkarte, Dateien, Home, Cortex, Chat) führen in genau diesen Ablauf.",
          dahinter: "Bei PDF öffnet die Kapitel-Auswahl; bei einfacher Frage startet der Tutor ohne Umweg.",
          aktionen: [
            { label: "PDF · Kap. 3.2 Vollkugel", aktiv: true, onClick: () => void lektionSchritt(1, { anfang: 0, mitte: 0, ende: 0 }) },
            { label: "Einfache Frage (Vorhersage)", onClick: () => void lektionSchritt(1, { anfang: 1, mitte: 0, ende: 0 }) },
            { label: "Alltagsbeispiel (Knapp)", onClick: () => void lektionSchritt(1, { anfang: 2, mitte: 0, ende: 0 }) },
          ],
        },
        ausfuehren: () => {
          void lektionSchritt(1, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-1-vorbereitung",
        phase: "A · Tutor denkt (Cortex & Assembler)",
        titel: "2. Assembler & Cortex abfragen (alles sichtbar)",
        beschreibung: "Während der Tutor vorbereitet, zeigt der Info-Balken live jeden Denkschritt: was du schon kennst, was du wiederholen solltest, deine Notation und die genutzte Skriptstelle.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase A · Tutor denkt",
          kurz: "Ich habe im Cortex nachgesehen: Vorwissen, fällige Wiederholungen, Notation & Skript geladen.",
          defaultOffen: true,
          vorwissen: "Ich habe herausgefunden: Du kennst das Gaußsche Gesetz (Punktladung sitzt) und die Kugelfläche 4πr².",
          wiederholen: "Ich habe herausgefunden: 2 Karten sind fällig (Fluss-Vorzeichen, Ladungsdichte ρ = Q/V).",
          notation: "Ich habe herausgefunden: Deine Notation im Hauptskript T3 ist E(r), Q_ein, φ(r), ε₀.",
          quellen: "Hauptskript Kap. 3.2 (S. 42) + Übungsblatt 1.",
          dahinter: "Code lädt Cortex-Steckbrief + FSRS-Fälligkeiten; Tutor legt erst danach die Kacheln.",
        },
        ausfuehren: () => {
          void lektionSchritt(2, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-2-tafel-sim",
        phase: "B · Erklären (Aufdecken A, B, C)",
        titel: "3. Tafel & Simulation (ein Schritt nach dem anderen)",
        beschreibung: "Kacheln sind verschwommen bis dran (A, B, C). Der Tutor-Pfeil liegt immer oben und zeigt zuerst in der Simulation, warum E auf der Gaußkugel konstant ist.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase B · Anschauung",
          kurz: "Kurz-Check ausgewertet: Symmetrie kurz visuell zeigen, dann rechnen.",
          vorwissen: "Punktladung sitzt → wir springen direkt zur Kugelsymmetrie innen.",
          notation: "Zeiger hebt konstantes |E| auf der Gaußkugel vom Radius r hervor.",
          quellen: "Simulation „Vollkugel“ (mit „Zurück auf Anfang“ oben rechts).",
          dahinter: "App verwaltet Aufdecken (A/B/C) und den einen Zeiger; Tutor steuert nur den Schritt.",
        },
        ausfuehren: () => {
          void lektionSchritt(4, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-3-rechnung",
        phase: "B · Erklären (Aufdecken A, B, C)",
        titel: "4. Rechnung Vollkugel-ABC (echte Mathe-Engine)",
        beschreibung: "Rechnung + Nebenformeln in einer Einheit: Gauß nennen → Nebenformel nennen → Geist-Zeiger zieht sie an die leuchtende Stelle → umformen → Ergebnis deuten.",
        zielSelektor: ".brett-rechnung",
        denken: {
          phase: "Phase B · Herleitung",
          kurz: "Rechnung läuft über die echte Formel-Engine: Nebenformel erst nennen, dann reinziehen.",
          notation: "Q_ein = Q · (r³/R³) aus Nebenformel; Ergebnis doppelt unterstrichen.",
          quellen: "Vorlage: docs/konzepte/mathe-engine.md (Alessios Vollkugel-ABC).",
          dahinter: "Formel-Engine tippt, richtet = aus und zieht die Nebenformel; kein KI-Layout.",
        },
        ausfuehren: () => {
          void lektionSchritt(5, { anfang: 0, mitte: 0, ende: 0 });
        },
      },
      {
        id: "wf1-4-falsch",
        phase: "B · Schlechter Fall & Variante",
        titel: "5. Varianten: Zwischenfrage (2a) oder Falsch geantwortet",
        beschreibung: "Wähle direkt im Balken zwischen deiner Zwischenfrage (2a neben der Rechnung) oder dem Fehler-Abzweig („Frage statt Lösung“).",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase B · Mitte-Varianten",
          kurz: "Probiere beide typischen Abzweige aus: Fehler-Rückfrage oder eigene Zwischenfrage 2a.",
          vorwissen: "Typischer Verwechsler: Außenfeld (1/r²) auf das Innere übertragen.",
          dahinter: "Fehler wird automatisch als Beleg geloggt; Zwischenfrage landet im eigenen Seiten-Raster 2a.",
          aktionen: [
            { label: "Falsch: Frage statt Lösung", aktiv: true, onClick: () => void lektionSchritt(7, { anfang: 0, mitte: 3, ende: 0 }) },
            { label: "Deine Zwischenfrage (2a)", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 2, ende: 0 }) },
          ],
        },
        ausfuehren: () => {
          void lektionSchritt(7, { anfang: 0, mitte: 3, ende: 0 });
        },
      },
      {
        id: "wf1-5-abschluss",
        phase: "C · Enden testen & Gehirn-Abschluss",
        titel: "6. Alle 4 Enden durchspielen + Rücksprung & Gehirn (B)",
        beschreibung: "Teste ein Ende, spring direkt auf ein anderes Ende zurück: Feynman, Kurz-Check sitzt, Kurz-Check sitzt nicht (kleinere Schritte) und Gehirn-Abschluss.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase C · Abschluss (B)",
          kurz: "Wähle ein Ende zum Durchspielen — du kannst jederzeit zwischen allen 4 Enden hin- und herspringen.",
          wiederholen: "Morgen: 1 Karte (Gauß). In 3 Tagen: Vollkugel ohne Hilfe nachrechnen.",
          dahinter: "Auswendig (Merkblatt) vs. nur verstehen, neue G5-Verknüpfungen und FSRS-Termin gehen automatisch ins Gehirn.",
          aktionen: [
            { label: "Ende 1: Feynman + Gehirn", aktiv: true, onClick: () => void lektionSchritt(8, { anfang: 0, mitte: 0, ende: 0 }) },
            { label: "Ende 2: Kurz-Check sitzt", onClick: () => void lektionSchritt(8, { anfang: 0, mitte: 0, ende: 1 }) },
            { label: "Ende 3: Sitzt nicht → kleiner", onClick: () => void lektionSchritt(7, { anfang: 0, mitte: 0, ende: 2 }) },
            { label: "Ende 4: Direkt Gehirn-Abschluss", onClick: () => void lektionSchritt(6, { anfang: 0, mitte: 0, ende: 3 }) },
          ],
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
    kurz: "Theorie links · A4-Blatt · Lösungsblatt · Tutor-Rand",
    stufen: [
      {
        id: "wf2-1-start",
        phase: "A · Einstieg & Vorbereitung",
        titel: "1. Erst Aufgabe lesen + Blatt-Layout (4 Bereiche)",
        beschreibung: "Bei „Erst Theorie“ kein trockenes MC vorab: erst Aufgabe lesen, kurz sagen was unklar ist. Links liegt das Raster „Lektion“ (Theorie), in der Mitte A4-Blatt & liniertes Lösungsblatt, rechts der Tutor-Rand.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase A · Übungsblatt laden",
          kurz: "Übungsblatt 1 erkannt (3 Aufgaben). Ich habe deine passenden Theorie-Kacheln links bereitgelegt.",
          vorwissen: "Punktladung sitzt; Kugelschale innen hakte letzte Woche.",
          notation: "Notation 1:1 aus Hauptskript Elektrostatik übernommen.",
          quellen: "Blatt 1 (A4-Seiten nebeneinander) + Hauptskript Kap. 3.2.",
          dahinter: "Kein MC-Messen vor Übungen; Korrigieren/Lösung erst nach eigenem Versuch aktiv.",
        },
        ausfuehren: () => {
          void uebungSchritt(1);
        },
      },
      {
        id: "wf2-2-korrektur",
        phase: "B · Rechnen & Fehler-Markierung",
        titel: "2. Eigene Rechnung prüfen + Hinweis im Tutor-Rand",
        beschreibung: "Fehlerzeile wird auf dem Lösungsblatt rot gewellt markiert; der Tutor-Rand direkt daneben fragt gezielt nach, statt die Lösung zu verraten.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase B · Schrittprüfung (#2120)",
          kurz: "Zeilen 1–3 stimmen. In Zeile 4 liegt eine Verwechslung (Schale vs. Vollkugel).",
          dahinter: "Rechen-Prüfer markiert die fehlerhafte Zeile; Tutor gibt erst Frage, auf Wunsch Hinweis.",
        },
        ausfuehren: () => {
          void uebungSchritt(3);
        },
      },
      {
        id: "wf2-3-loesung",
        phase: "B · Theorie & Musterlösung",
        titel: "3. Rücksprung Theorie oder Musterlösung (Engine)",
        beschreibung: "Fehlt ein Konzept, springst du links ins Theorie-Raster; willst du die Musterlösung, rechnet die echte Mathe-Engine rechts daneben Zeile für Zeile.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase B · Musterlösung",
          kurz: "Musterlösung als echte Rechnungs-Kachel rechts neben dem Tutor-Rand abgelegt.",
          dahinter: "Dieselbe Formel-Engine wie in Lektion und Probeprüfung (kein Sonder-Renderer).",
        },
        ausfuehren: () => {
          void uebungSchritt(4);
        },
      },
      {
        id: "wf2-4-abschluss",
        phase: "C · Abschluss & Belege",
        titel: "4. Blatt-Stand aktualisiert & im Gehirn gespeichert",
        beschreibung: "Jede Teilaufgabe wird automatisch als Beleg geloggt, der Blatt-Stand oben springt auf „a ✓“, und das Lösungsblatt lässt sich als PDF exportieren.",
        zielSelektor: ".brett",
        denken: {
          phase: "Phase C · Abschluss (B)",
          kurz: "Aufgabe 1a als gekonnt verbucht; Fehlermuster „Hohlkugel vs. Vollkugel“ gemerkt.",
          wiederholen: "Verwechsler-Abfrage in 2 Tagen eingeplant.",
          dahinter: "Code aktualisiert Cortex-Fortschritt und Aufgabenliste automatisch.",
        },
        ausfuehren: () => {
          void uebungSchritt(99);
        },
      },
    ],
  },
  {
    id: "wf-3-probepruefung",
    bereich: "workflow",
    titel: "3 · Probeprüfung (A → B)",
    kurz: "Prüfungskopf · A4-Seiten · Hilfsmittel · Abgabe · Bilanz",
    stufen: [
      {
        id: "wf3-1-start",
        phase: "A · Prüfungsregeln & Start",
        titel: "1. Schriftliche Probeprüfung starten (Tutor stumm)",
        beschreibung: "Eigene Kopf-Leiste unter dem Whiteboard-Kopf (bricht sauber um, „Abgeben“ immer sichtbar rechts): Timer, Seiten/Scrollen, Hilfsmittel aus den Cortex-Regeln. Tutor ist während der Prüfung sichtbar stumm.",
        zielSelektor: ".spiel-pruefkopf",
        denken: {
          phase: "Phase A · Prüfung vorbereitet",
          kurz: "Altklausur Elektrostatik geladen (90 min, 30 P). Prüfungsregeln aus Cortex aktiv.",
          quellen: "Altklausur (Status: aufgespart). Erlaubt: Formelsammlung + 1 A4-Merkblatt.",
          dahinter: "App schaltet Tutor-Chat stumm, startet Timer & Auto-Save; Hilfsmittel nur lesend.",
        },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          pdfLeiste.schliesse();
          void legePruefungBrett();
        },
      },
      {
        id: "wf3-2-hilfsmittel",
        phase: "B · Schreiben & Prüfen",
        titel: "2. Hilfsmittel dazulegen & Zwischen-Korrektur",
        beschreibung: "Klick auf „Hilfsmittel“ legt erlaubte Formelsammlung + Merkblatt dazu. „Korrigieren“ prüft deine Handschrift und zieht eine rote Linie zum Tutor-Rand.",
        zielSelektor: ".pb-blatt",
        denken: {
          phase: "Phase B · Korrektur",
          kurz: "Aufgabe 1 geprüft: Zeilen 1–3 & 5 richtig, Zeile 4 (r < R) mit roter Frage-Notiz markiert.",
          dahinter: "Bei mündlicher Prüfung (Abzweig): Live-Gespräch → korrigierbares Protokoll vor Gehirn-Übernahme.",
        },
        ausfuehren: () => {
          return klickeKnopf(/^Korrigieren$/, ".pb-blatt", 20);
        },
      },
      {
        id: "wf3-3-abgabe",
        phase: "C · Abgabe & Nachbereitung",
        titel: "3. Abgeben → Bilanz & „Aufgabe 1 zerlegen“",
        beschreibung: "Nach „Abgeben“ erscheinen Punkte (18/30), Bilanz-Balken und direkte Knöpfe „Aufgabe 1 zerlegen“ (springt in Workflow 2) sowie Musterlösung über die Mathe-Engine.",
        zielSelektor: ".spiel-pruefkopf",
        denken: {
          phase: "Phase C · Auswertung (B)",
          kurz: "Abgegeben: 18 / 30 Punkte. 2 Schwachstellen erkannt (Aufgabe 1 innen, Aufgabe 3).",
          wiederholen: "Altklausur wechselt von „aufgespart“ auf „bearbeitet“; Lücken im Cortex markiert.",
          dahinter: "„Aufgabe N zerlegen“ öffnet direkt Workflow 2 mit genau dieser Aufgabe.",
        },
        ausfuehren: () => {
          return klickeKnopf(/^Abgeben$/, ".spiel-pruefkopf", 20);
        },
      },
    ],
  },
  {
    id: "wf-4-pdf-lernen",
    bereich: "workflow",
    titel: "4 · PDF, Paper & MD lernen (A → B)",
    kurz: "Zentrierte PDF-Leiste · Explorer-Baum · Verlauf-Knopf · Erklär-Kachel",
    stufen: [
      {
        id: "wf4-1-picker",
        phase: "A · PDF wählen (Explorer-Baum)",
        titel: "1. PDF-Ordner öffnen → Explorer-Baum nach PDFs gefiltert",
        beschreibung: "Klick auf den Ordner-Knopf neben dem neuen Verlauf-Knopf im Whiteboard-Kopf öffnet die PDF-Leiste mit Explorer-Ordnerbaum (filterbar: Dieses Fach / Alle PDFs).",
        zielSelektor: ".wb-pdf-explorer",
        denken: {
          phase: "Phase A · Dokument wählen",
          kurz: "Vault-Ordner nach PDFs gefiltert. Du kannst jedes PDF direkt im Ordnerbaum holen.",
          quellen: "Alle lokalen Datei-Vaults; Suche findet zusätzlich Markdown-Notizen.",
          dahinter: "Neu (16. 12.): Verlauf-Knopf ganz links im Board-Kopf statt großer linker Verlauf-Spalte.",
        },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          pdfLeiste.leere();
          pdfLeiste.oeffne();
        },
      },
      {
        id: "wf4-2-pdf-mittig",
        phase: "B · Lesen & Markieren",
        titel: "2. Offenes PDF: zentrierte Leiste + klares „Anderes PDF“",
        beschreibung: "Zoom-Steuerung und PDF-Seite bleiben auch beim Breiterziehen sauber mittig; der Knopf „Anderes PDF“ steht klar beschriftet links oben.",
        zielSelektor: ".wb-pdf",
        denken: {
          phase: "Phase B · Dokument im Blick",
          kurz: "PDF geladen. Markiere eine Stelle, rahme sie ein oder frag per Sprache „Das verstehe ich nicht“.",
          notation: "Erkannte Seite + Abschnitt werden automatisch als Kontext an den Tutor übergeben.",
          dahinter: "Heptabase-Prinzip: PDF in der Seitenleiste (links/rechts schiebbar) ODER als A4-Raster aufs Board.",
        },
        ausfuehren: () => {
          void zeigeErstesPdfInLeiste();
        },
      },
      {
        id: "wf4-3-erklaerung",
        phase: "B · Tutor erklärt Stelle",
        titel: "3. „Versteh ich nicht“ → Erklär-Kachel neben PDF",
        beschreibung: "Der Tutor zeigt erst auf die Stelle im PDF und legt eine gezielte Erklär-Kachel aufs Whiteboard nebenan — oder verzweigt bei größeren Lücken in eine volle Lektion (Workflow 1).",
        zielSelektor: ".wb-kopf",
        denken: {
          phase: "Phase B · Begleitende Erklärung",
          kurz: "Stelle gelesen → kurze Erklär-Kachel im freien Raster-Platz neben dem PDF gelegt.",
          vorwissen: "Cortex geprüft: nur die fehlende Zwischenstufe wird erklärt, keine volle Vorlesung.",
          dahinter: "Formel-Herkunft verlinkt exakt zurück auf Seite & Stelle im Hauptskript.",
        },
        ausfuehren: () => {
          void lektionSchritt(2, { anfang: 2, mitte: 0, ende: 0 });
        },
      },
    ],
  },
  {
    id: "wf-5-latex",
    bereich: "workflow",
    titel: "5 · LaTeX schreiben (A → B)",
    kurz: "PDF-Kachel „LaTeX öffnen“ · Weg 1/2 · Schreib-Coach · Live-PDF",
    stufen: [
      {
        id: "wf5-1-einstieg",
        phase: "A · Klarer Einstieg",
        titel: "1. PDF-Kachel mit sichtbarem Knopf „LaTeX öffnen“",
        beschreibung: "Über der PDF-Kachel steht gut sichtbar „LaTeX öffnen“ mit Umschalter 1 (über dem Board) und 2 (links neben der Kachel). Alternativ direkt aus Dateien (`.tex`).",
        zielSelektor: ".latex-oeffnen",
        denken: {
          phase: "Phase A · Einstieg LaTeX",
          kurz: "Zugehörige Quelldatei `blatt-1.tex` zur PDF-Kachel gefunden — „LaTeX öffnen“ eingeblendet.",
          quellen: "Testpaket Elektrostatik: `blatt-1.tex` ↔ `blatt-1.pdf`.",
          dahinter: "Knopf liegt sauber über der Kachel-Kante (`z-index`), verdeckt nichts vom PDF.",
        },
        ausfuehren: () => {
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
        phase: "B · Schreiben & Live-Rendern",
        titel: "2. Weg 1: Arbeitsplatz über Board + „Zoom ran“",
        beschreibung: "Links LaTeX-Editor mit Schreib-Coach (markiert nur Fließtext, nicht Befehle) + Konsole; rechts unser normaler PDF-Viewer mit Auto-Rendern AN; oben „Zoom ran“ für Vollbild.",
        zielSelektor: ".latex-platz",
        denken: {
          phase: "Phase B · Overleaf-Arbeitsplatz",
          kurz: "Auto-Rendern aktiv · Schreib-Coach findet 2 Stil-Hinweise · 1 Overfull-Warnung in Zeile 21.",
          dahinter: "Schreib-Coach filtert LaTeX-Syntax über `latex_filter.rs`; Klick auf Fehler springt in Zeile / an Tutor.",
        },
        ausfuehren: () => {
          geheZuOrt("Tutor");
          latexVariante.setze(1);
          void legeLatexBrett();
        },
      },
      {
        id: "wf5-3-weg2",
        phase: "B · Alternative direkt am Board",
        titel: "3. Weg 2: LaTeX direkt links neben PDF-Kachel aufklappen",
        beschreibung: "Die PDF-Kachel bleibt im Whiteboard liegen; links daneben klappt der Quelltext direkt in der Board-Welt auf und zoomt mit.",
        zielSelektor: ".latex-aufgeklappt",
        denken: {
          phase: "Phase B · Neben der Kachel",
          kurz: "Weg 2 aktiv: Quelltext liegt direkt neben der PDF-Kachel auf dem Whiteboard.",
          dahinter: "Mit 1·2 an der Kachel entscheidest du, welcher Weg dein Standard wird.",
        },
        ausfuehren: () => {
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
    kurz: "Hauptskript · Zweitskript · Altprüfungen (Prof/fremd) · Hilfsmittel",
    stufen: [
      {
        id: "wf6-1-uebersicht",
        phase: "A · Steckbrief & Quellen",
        titel: "1. Cortex-Übersicht (Elektrostatik, ohne Whiteboard-Leiste)",
        beschreibung: "Eigene ruhige Seite je Fach: Steckbrief (Hauptskript, Zweitskript, Notation, Altprüfungen vom Prof vs. fremd + aufgespart, erlaubte Hilfsmittel), To-dos und zuklappbare Whiteboard-Listen.",
        zielSelektor: ".dev-seite",
        denken: {
          phase: "Phase A · Fach-Steckbrief",
          kurz: "Cortex „Elektrostatik“ geladen: Hauptskript, Zweitskript, 4 Altprüfungen (3 Prof, 1 fremd, 2 aufgespart) & Hilfsmittel.",
          notation: "E, φ, Q_ein, ε₀ aus dem Hauptskriptum übernommen.",
          quellen: "Hauptskript WS 26 + Zweitskript Jackson + 4 Altprüfungen.",
          dahinter: "Die hier eingetragenen Hilfsmittel steuern direkt den „Hilfsmittel“-Knopf in Workflow 3.",
        },
        ausfuehren: () => {
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "el", null);
        },
      },
      {
        id: "wf6-2-quellen",
        phase: "B · Quellen & Altprüfungen einordnen",
        titel: "2. Onboarding: Hauptskript, Zweitskript, Altprüfungen (Prof vs. fremd)",
        beschreibung: "Ordner-Scan schlägt Rollen vor: du stellst per 1 Klick ein, was Hauptskriptum, Zweitskript, Übungsblatt oder Altprüfung (vom eigenen Prof vs. fremd) ist — inklusive „aufgespart“-Schalter.",
        zielSelektor: ".ds-onboarding",
        denken: {
          phase: "Phase B · Quellen klassifizieren",
          kurz: "6 PDFs im Ordner erkannt. Wähle pro Datei die Rolle und markiere aufgesparte Altprüfungen.",
          defaultOffen: true,
          quellen: "Altprüfungen vom eigenen Prof wiegen höher; „aufgespart“ schützt sie vor Spoilern.",
          dahinter: "„Auffrischen“ erkennt neue Dateien später automatisch und schlägt ihre Rolle vor.",
          aktionen: [
            { label: "Schritt 1: Quellen & Altprüfungen", aktiv: true, onClick: () => devSeite.zeige("cortex", "qo", 0) },
            { label: "Schritt 3: Prüfung & Hilfsmittel", onClick: () => devSeite.zeige("cortex", "qo", 2) },
          ],
        },
        ausfuehren: () => {
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "qo", 0);
        },
      },
      {
        id: "wf6-3-hilfsmittel",
        phase: "B · Prüfungsregeln & „Was fehlt noch“",
        titel: "3. Erlaubte Prüfungshilfsmittel festlegen",
        beschreibung: "Formelsammlung, eigenes A4-Merkblatt, Taschenrechner, Open-Book/Skript: alles, was du hier anhakst, legt Workflow 3 (Probeprüfung) später über „Hilfsmittel“ bereit.",
        zielSelektor: ".ds-onboarding",
        denken: {
          phase: "Phase B · Prüfungsregeln",
          kurz: "Lege fest, was in der Prüfung erlaubt ist — die Probeprüfung übernimmt diese Regeln 1:1.",
          dahinter: "Klick auf „Fertig & übernehmen“ schreibt alles live in den Steckbrief.",
        },
        ausfuehren: () => {
          pdfLeiste.schliesse();
          devSeite.zeige("cortex", "qo", 2);
        },
      },
      {
        id: "wf6-4-woche",
        phase: "C · Planung & Gehirn",
        titel: "4. Wochenplanung (To-dos, Aufgaben, Termine)",
        beschreibung: "Alle Cortexe laufen in der Wochenplanung zusammen: Aufgabenliste, To-dos, Abgaben und Prüfungstermine — jeder Eintrag springt direkt ins passende Whiteboard.",
        zielSelektor: ".dev-seite",
        denken: {
          phase: "Phase C · Überblick (B)",
          kurz: "Alle Fach-Termine, Abgaben und fälligen Wiederholungen in einer ruhigen Wochenansicht.",
          dahinter: "Gehirn bleibt die bestehende ruhige Ansicht (3D kommt später als eigener Schritt).",
        },
        ausfuehren: () => {
          pdfLeiste.schliesse();
          devSeite.zeige("woche", undefined, null);
        },
      },
    ],
  },
];

/**
 * Unified DEV workflow dashboard embedded cleanly inside the right-side orange Dev bar.
 * Shows the 6 authoritative A→B workflows (16. 12. 2026) and drives `TutorDenkBalken`.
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

      {aktiverPfad && aktuelleStufe?.denken && (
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
