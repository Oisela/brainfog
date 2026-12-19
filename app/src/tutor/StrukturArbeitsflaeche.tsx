import { invoke } from "@tauri-apps/api/core";
import { Fragment, useEffect, useMemo, useRef, useState, useSyncExternalStore, type PointerEvent as ReactPointerEvent } from "react";
import type { Befehl } from "../applet/protokoll";
import { usePdfAusschnitt } from "../brett/AusschnittKarte";
import {
  loesungsblattAufdecken,
  loesungsblattLesen,
  loesungsblattNotiz,
  loesungsblattNotizAendern,
  tauriBrettApi,
} from "../brett/api";
import { chat } from "../brett/chat";
import { KACHEL_FAHREN } from "../brett/geometrie";
import { BildKachel } from "../brett/kacheln/Bild";
import { ProbeLaeufer, TafelKarte } from "../brett/kacheln/Erklaer";
import { GraphKachel } from "../brett/kacheln/Graph";
import { abschnitteFuerAufgabe, BlattInhalt, blattRueckwaertsAusblenden, type AusblendStufe, type BlattZeile, type Loesungsblatt, type LoesungsblattEl } from "../brett/kacheln/Loesungsblatt";
import { RechnungKachel } from "../brett/kacheln/Rechnung";
import { TabelleKachel } from "../brett/kacheln/Tabelle";
import { Text, zeichnungVon } from "../brett/karten";
import { tauriTafelApi } from "../buehne/TafelBuehne";
import { abspiel, abonniereDran, lektionApi, lektionFenster, plan as brettPlan, planDran, planWeiter, usePlanStand } from "../brett/lektion";
import { pdfLeiste, zeigeBlockQuelle } from "../brett/pdf-leiste";
import { tutorBrett } from "../brett/seite";
import { ansatzStand, HILFE_STUFEN, uebungFrage } from "../brett/uebung";
import { wechsleBuehnePdfSeite } from "../buehne/lokal";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import type { BrettStand } from "../../../typen/BrettStand";
import type { ErklaerAbschnitt } from "../../../typen/ErklaerAbschnitt";
import type { Bereich } from "../../../typen/PdfBereich";
import type { PlanStand } from "../../../typen/PlanStand";
import type { Quelle } from "../../../typen/Quelle";
import { SynapseVerknuepfung } from "../design/SynapseVerknuepfung";
import { lies } from "../einstellungen/speicher";
import { abschlussBus } from "../gehirn/abschlussBus";
import { renderVorlagenKachelA, type KachelKontext } from "../gehirn/werkstatt/kacheln/VorlagenKachelnA";
import { renderVorlagenKachelB } from "../gehirn/werkstatt/kacheln/VorlagenKachelnB";
import { renderVorlagenKachelErweitert } from "../gehirn/werkstatt/kacheln/VorlagenKachelnErweitert";
import { useNavigation } from "../layout/navigation";
import { leiste } from "../sprache/LeisteKnoepfe";
import { liveModus } from "../sprache/live";
import { fokussiereTutorFeld } from "./anfrage";
import { HansKachelBuehne, TafelKachelInhalt } from "./frei/HansKachelBuehne";
import { hansKachelBus, type HansKachelArt } from "./frei/hansKachelBus";
import { freiSteuerung } from "./frei/steuerung";
import { strukturBus, type StrukturStand, type UebernommeneKachel } from "./strukturBus";
import { UebersichtsWhiteboard, type WbKachelItem, type WbKante } from "./UebersichtsWhiteboard";
import "../gehirn/werkstatt/cortex-werkstatt.css";
import "./struktur-flaeche.css";

interface LektionKachelDef {
  id: string;
  titel: string;
  erklaerung: string;
  vorlageKey: string | "merken";
  varianteId?: string;
  parameter?: number;
  tafelIndex: number;
  brettEl?: BrettLiegend;
  tafelZiel?: string;
}

interface LektionKapitelSpalte {
  nr: number;
  kurz: string;
  titel: string;
  kacheln: readonly LektionKachelDef[];
}

const LEKTION_KAPITEL: readonly LektionKapitelSpalte[] = [
  {
    nr: 1,
    kurz: "1 · Grenzfläche",
    titel: "Spalte 1: Brechung & Grenzfläche (4 Kacheln)",
    kacheln: [
      {
        id: "k1-1",
        titel: "1.1 Strahlengang an der Grenzfläche",
        erklaerung: "Verfolge einfallenden, reflektierten und gebrochenen Strahl beim Übergang Luft → Glas.",
        vorlageKey: "geometrie-schnitt",
        varianteId: "snellius",
        parameter: 42,
        tafelIndex: 0,
      },
      {
        id: "k1-2",
        titel: "1.2 Brewster-Geometrie & 90°-Bedingung",
        erklaerung: "Zieh θ₁ auf 56,3°: Bei exakt 90° zwischen reflektiertem und gebrochenem Strahl fällt R_p auf 0 %.",
        vorlageKey: "geometrie-schnitt",
        tafelIndex: 1,
      },
      {
        id: "k1-3",
        titel: "1.3 Reflexionsverlauf R_p(θ) & R_s(θ) live",
        erklaerung: "Beobachte im Live-Plot, wie R_p am Brewster-Winkel auf exakt 0 % abfällt, während R_s steigt.",
        vorlageKey: "funktion-regler",
        tafelIndex: 0,
      },
      {
        id: "k1-4",
        titel: "1.4 Feldvektoren & Einfallsebene zerlegen",
        erklaerung: "Zerlege das elektrische Feld in p-Anteil (in der Ebene) und s-Anteil (senkrecht dazu).",
        vorlageKey: "vektoren-ebene",
        tafelIndex: 4,
      },
    ],
  },
  {
    nr: 2,
    kurz: "2 · Polarisation",
    titel: "Spalte 2: Polarisation s vs. p & 3D-Zustand",
    kacheln: [
      {
        id: "k2-1",
        titel: "2.1 Warum nur p-Polarisation verschwindet",
        erklaerung: "Dipole im Glas strahlen nicht entlang ihrer eigenen Achse — s-Polarisation (⊙) bleibt reflektiert.",
        vorlageKey: "vergleich-zwei-faelle",
        tafelIndex: 4,
      },
      {
        id: "k2-2",
        titel: "2.2 3D Poincaré- & Bloch-Kugel",
        erklaerung: "Dreh den Polarisationszustand auf der 3D-Kugel zwischen linear (H/V), diagonal und zirkular.",
        vorlageKey: "bloch-poincare-3d",
        tafelIndex: 1,
      },
      {
        id: "k2-3",
        titel: "2.3 Zeigerbild & Phasenverschiebung",
        erklaerung: "Sieh im Phasor-Diagramm, wie Phasenverschiebungen bei Reflexion die Polarisation kippen.",
        vorlageKey: "phasor-komplex",
        tafelIndex: 0,
      },
    ],
  },
  {
    nr: 3,
    kurz: "3 · Herleitung",
    titel: "Spalte 3: Herleitung tan(θ_B) = n₂ / n₁",
    kacheln: [
      {
        id: "k3-1",
        titel: "3.1 Herleitung aus Snellius + 90°-Bedingung",
        erklaerung: "Zielformel oben als Anker — jeder Schritt ersetzt direkt θ_t = 90° − θ_B in Snellius.",
        vorlageKey: "herleitung-fluss",
        tafelIndex: 2,
      },
      {
        id: "k3-2",
        titel: "3.2 Wirkungskette: Einfallswinkel → Dipol → Reflexion",
        erklaerung: "Verbinde Geometrie, Dipolstrahlung und Fresnel-Formel in einem klaren Ablauf.",
        vorlageKey: "prozess-system",
        tafelIndex: 2,
      },
      {
        id: "k3-3",
        titel: "3.3 Fehler-Check in der Herleitung",
        erklaerung: "Klicke die fehlerhafte Umformungszeile an — sofortige Rot/Grün-Kontrolle.",
        vorlageKey: "abfrage-fehler-finden",
        tafelIndex: 4,
      },
    ],
  },
  {
    nr: 4,
    kurz: "4 · Wellen & Grenzen",
    titel: "Spalte 4: Wellenbild & Parameter-Abgleich",
    kacheln: [
      {
        id: "k4-1",
        titel: "4.1 Überlagerung & Phasenlage im Wellenbild",
        erklaerung: "Prüfe mit Δφ, wie konstruktive und destruktive Überlagerung das reflektierte Feld prägen.",
        vorlageKey: "welle-phase",
        tafelIndex: 0,
      },
      {
        id: "k4-2",
        titel: "4.2 Zielkurve treffen (Regler-Abgleich)",
        erklaerung: "Stell Amplitude und Phase so ein, dass deine Welle die Zielkurve exakt überdeckt.",
        vorlageKey: "abfrage-regler-abgleich",
        tafelIndex: 4,
      },
      {
        id: "k4-3",
        titel: "4.3 Feldlinien am Übergang zweier Medien",
        erklaerung: "Vergleiche Feldrichtung und Dichte diesseits und jenseits der Grenzfläche.",
        vorlageKey: "feldlinien-2d",
        tafelIndex: 1,
      },
    ],
  },
  {
    nr: 5,
    kurz: "5 · Prüfen & Merken",
    titel: "Spalte 5: Aktiver Check & Wissens-Knoten",
    kacheln: [
      {
        id: "k5-1",
        titel: "5.1 Aktive Überprüfung: Herleitung ordnen",
        erklaerung: "Bring die 4 Herleitungsschritte in die richtige Reihenfolge und prüfe dein Ergebnis.",
        vorlageKey: "abfrage-sortieren",
        tafelIndex: 4,
      },
      {
        id: "k5-2",
        titel: "5.2 3D-Feld-Übersicht im Raum",
        erklaerung: "Sieh E-Feld, B-Feld und Ausbreitungsrichtung k gemeinsam im 3D-Raum.",
        vorlageKey: "3d-feld",
        tafelIndex: 1,
      },
      {
        id: "k5-3",
        titel: "5.3 Merken · Brewster-Winkel (Im Gehirn verknüpfen)",
        erklaerung: "Erst am Abschluss der Lektion wird der Kern im Gehirn verknüpft.",
        vorlageKey: "merken",
        tafelIndex: 3,
      },
    ],
  },
];

interface UebungTheorieKachel {
  id: string;
  titel: string;
  badge: string;
  badgeArt: "ok" | "warn";
  erklaerung: string;
  vorlageKey: string;
  varianteId?: string;
  parameter?: number;
  tafelIndex: number;
  brettEl?: BrettLiegend;
  tafelZiel?: string;
}

const UEBUNG_THEORIE_KACHELN: readonly UebungTheorieKachel[] = [
  {
    id: "ut-1",
    titel: "1.1 Snellius & Strahlengang an der Grenzfläche",
    badge: "Sitzt · kurz",
    badgeArt: "ok",
    erklaerung:
      "Aus deinem Vorwissen (Messen): n₁·sin(θ₁) = n₂·sin(θ_t) sitzt sicher — hier kompakt als Referenz für alle 3 Aufgaben.",
    vorlageKey: "geometrie-schnitt",
    varianteId: "snellius",
    parameter: 42,
    tafelIndex: 0,
  },
  {
    id: "ut-2",
    titel: "1.2 Brewster-Geometrie & 90°-Bedingung",
    badge: "Lücke · vertieft",
    badgeArt: "warn",
    erklaerung:
      "Im Vorwissen war noch offen, warum R_p genau bei θ_B + θ_t = 90° verschwindet — zieh θ₁ auf 56,3° und prüfe den 90°-Marker.",
    vorlageKey: "geometrie-schnitt",
    tafelIndex: 1,
  },
  {
    id: "ut-3",
    titel: "1.3 Herleitung tan(θ_B) = n₂ / n₁ (Formel-Anker)",
    badge: "Anker für 1a–2",
    badgeArt: "ok",
    erklaerung:
      "Kompakte 3-Schritt-Herleitung aus Snellius + θ_t = 90° − θ_B — jederzeit aus dem Lösungsblatt per ‚Theorie‘ nachschlagbar.",
    vorlageKey: "herleitung-fluss",
    tafelIndex: 2,
  },
];

interface UebungAufgabeBlatt {
  id: string;
  kurz: string;
  titel: string;
  angabe: string;
  ausschnitt?: { quelle: string; seite: number; bereich: Bereich };
  hilfen: readonly [string, string, string];
  tafelIndex: number;
  blatt: Loesungsblatt;
  /** Live Vault bindings when backed by a real board tile (`loesungsblatt`). */
  vaultBlattId?: string;
  brettKachelId?: string;
  aufgabeName?: string;
}

const UEBUNG_LOESUNGSBLAETTER: readonly UebungAufgabeBlatt[] = [
  {
    id: "1a",
    kurz: "Aufgabe 1a",
    titel: "Aufgabe 1a · Brewster-Winkel Luft → Glas",
    angabe:
      "Berechne den Brewster-Winkel $\\theta_B$ beim Übergang von Luft ($n_1 = 1{,}00$) in Glas ($n_2 = 1{,}50$) und gib den zugehörigen Brechungswinkel $\\theta_t$ an.",
    ausschnitt: { quelle: "blatt-optik.pdf", seite: 1, bereich: { x: 0.05, y: 0.085, b: 0.9, h: 0.075 } },
    hilfen: [
      "Impuls: Welche Winkelbeziehung gilt zwischen reflektiertem und gebrochenem Strahl beim Brewster-Winkel?",
      "Ansatz: Aus $\\theta_B + \\theta_t = 90^\\circ$ und Snellius folgt direkt $\\tan(\\theta_B) = n_2 / n_1$.",
      "Erster Schritt: Setze $n_1 = 1{,}00$ und $n_2 = 1{,}50$ in $\\tan(\\theta_B) = n_2/n_1$ ein und nimm $\\arctan$.",
    ],
    tafelIndex: 1,
    blatt: {
      id: "lb-optik-1a",
      titel: "Aufgabe 1a · Brewster-Winkel Luft → Glas",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "1a-geg",
          art: "gegeben",
          zeilen: [
            { id: "1a-z1", art: "satz", text: "Übergang Luft $\\to$ Glas mit Brechungsindizes:", herkunft: "blatt" },
            { id: "1a-z2", art: "formel", formel: "$n_1 = 1{,}00, \\quad n_2 = 1{,}50$", herkunft: "blatt" },
          ],
        },
        {
          id: "1a-ges",
          art: "gesucht",
          zeilen: [{ id: "1a-z3", art: "satz", text: "Brewster-Winkel $\\theta_B$ und Brechungswinkel $\\theta_t$", herkunft: "blatt" }],
        },
        {
          id: "1a-s1",
          art: "schritt",
          titel: "1. Ansatz (90°-Bedingung & Snellius)",
          zeilen: [
            {
              id: "1a-z4",
              art: "satz",
              text: "Reflektierter und gebrochener Strahl stehen senkrecht aufeinander:",
              herkunft: "angesagt",
              schicht: "ansatz",
              verdeckt: true,
            },
            {
              id: "1a-z5",
              art: "formel",
              formel: "$\\theta_B + \\theta_t = 90^\\circ \\;\\Rightarrow\\; \\tan(\\theta_B) = \\frac{n_2}{n_1}$",
              nr: "1",
              herkunft: "angesagt",
              skript: { quelle: "Optik-Skript.pdf", seite: 42 },
              schicht: "ansatz",
              verdeckt: true,
            },
          ],
        },
        {
          id: "1a-s2",
          art: "schritt",
          titel: "2. Einsetzen & Brechungswinkel berechnen",
          zeilen: [
            {
              id: "1a-z6",
              art: "kette",
              formeln: [
                "$\\tan(\\theta_B) = \\frac{1{,}50}{1{,}00} = 1{,}50$",
                "$\\theta_B = \\arctan(1{,}50) \\approx 56{,}31^\\circ$",
              ],
              herkunft: "angesagt",
              schicht: "zwischen",
              verdeckt: true,
            },
            {
              id: "1a-z7",
              art: "ergebnis",
              formel: "$\\theta_t = 90^\\circ - 56{,}31^\\circ = 33{,}69^\\circ$",
              stufe: "zwischen",
              herkunft: "angesagt",
              schicht: "zwischen",
              verdeckt: true,
            },
          ],
        },
        {
          id: "1a-s3",
          art: "schritt",
          titel: "3. Ergebnis",
          zeilen: [
            {
              id: "1a-z8",
              art: "ergebnis",
              formel: "$\\theta_B \\approx 56{,}3^\\circ, \\quad \\theta_t \\approx 33{,}7^\\circ$",
              stufe: "schluss",
              herkunft: "angesagt",
              schicht: "ergebnis",
              verdeckt: true,
            },
          ],
        },
      ],
      symbole: [
        { zeichen: "$n_1$", bedeutung: "Brechungsindex Medium 1 (Luft)" },
        { zeichen: "$n_2$", bedeutung: "Brechungsindex Medium 2 (Glas)" },
        { zeichen: "$\\theta_B$", bedeutung: "Brewster-Winkel", einheit: "°" },
        { zeichen: "$\\theta_t$", bedeutung: "Brechungswinkel im Glas", einheit: "°" },
      ],
    },
  },
  {
    id: "1b",
    kurz: "Aufgabe 1b",
    titel: "Aufgabe 1b · Rückweg Glas → Luft (innerer Brewster-Winkel)",
    angabe:
      "Welcher Einfallswinkel $\\theta'_B$ ergibt sich, wenn der Strahl aus Glas ($n_1 = 1{,}50$) zurück in Luft ($n_2 = 1{,}00$) tritt? Vergleiche mit 1a.",
    ausschnitt: { quelle: "blatt-optik.pdf", seite: 1, bereich: { x: 0.05, y: 0.38, b: 0.9, h: 0.22 } },
    hilfen: [
      "Impuls: Was ändert sich in $\\tan(\\theta_B) = n_2 / n_1$, wenn Medium 1 und 2 vertauscht werden?",
      "Ansatz: $\\tan(\\theta'_B) = 1 / 1{,}50 = 1 / \\tan(\\theta_B) = \\cot(\\theta_B)$.",
      "Erster Schritt: $\\theta'_B = \\arctan(0{,}667) \\approx 33{,}69^\\circ$ — vergleiche mit $\\theta_t$ aus 1a!",
    ],
    tafelIndex: 2,
    blatt: {
      id: "lb-optik-1b",
      titel: "Aufgabe 1b · Rückweg Glas → Luft",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "1b-geg",
          art: "gegeben",
          zeilen: [{ id: "1b-z1", art: "formel", formel: "$n_1 = 1{,}50\\;(\\text{Glas}), \\quad n_2 = 1{,}00\\;(\\text{Luft})$", herkunft: "blatt" }],
        },
        {
          id: "1b-ges",
          art: "gesucht",
          zeilen: [{ id: "1b-z2", art: "satz", text: "Innerer Brewster-Winkel $\\theta'_B$ und Vergleich mit $\\theta_t$ aus 1a", herkunft: "blatt" }],
        },
        {
          id: "1b-s1",
          art: "schritt",
          titel: "1. Ansatz (Medien vertauschen)",
          zeilen: [
            {
              id: "1b-z3",
              art: "formel",
              formel: "$\\tan(\\theta'_B) = \\frac{n_2}{n_1} = \\frac{1}{1{,}50} = \\frac{1}{\\tan(\\theta_B)} = \\cot(\\theta_B)$",
              nr: "2",
              herkunft: "angesagt",
              skript: { quelle: "Optik-Skript.pdf", seite: 43 },
              schicht: "ansatz",
              verdeckt: true,
            },
          ],
        },
        {
          id: "1b-s2",
          art: "schritt",
          titel: "2. Ausrechnen & Vergleich mit 1a",
          zeilen: [
            {
              id: "1b-z4",
              art: "kette",
              formeln: [
                "$\\theta'_B = \\arctan(0{,}667) \\approx 33{,}69^\\circ$",
                "$\\theta'_B = 90^\\circ - \\theta_B = \\theta_t$",
              ],
              herkunft: "angesagt",
              schicht: "zwischen",
              verdeckt: true,
            },
          ],
        },
        {
          id: "1b-s3",
          art: "schritt",
          titel: "3. Ergebnis",
          zeilen: [
            {
              id: "1b-z5",
              art: "ergebnis",
              formel: "$\\theta'_B \\approx 33{,}7^\\circ = \\theta_t \\quad (\\text{Umkehrbarkeit des Lichtwegs})$",
              stufe: "schluss",
              herkunft: "angesagt",
              schicht: "ergebnis",
              verdeckt: true,
            },
          ],
        },
      ],
    },
  },
  {
    id: "2",
    kurz: "Aufgabe 2",
    titel: "Aufgabe 2 · Unpolarisierte Welle an planparalleler Glasplatte",
    angabe:
      "Unpolarisiertes Licht der Intensität $I_0$ trifft unter dem Brewster-Winkel auf eine planparallele Glasplatte. Welche Polarisation hat der reflektierte Strahl?",
    ausschnitt: { quelle: "blatt-optik.pdf", seite: 1, bereich: { x: 0.05, y: 0.6, b: 0.9, h: 0.24 } },
    hilfen: [
      "Impuls: Zerlege $I_0$ in $50\\,\\%$ p-Polarisation und $50\\,\\%$ s-Polarisation.",
      "Ansatz: Prüfe mit Aufgabe 1b, unter welchem Winkel der gebrochene Strahl auf die Rückseite trifft!",
      "Erster Schritt: An Vorder- UND Rückseite gilt $R_p = 0$ — nur die s-Komponente wird reflektiert.",
    ],
    tafelIndex: 4,
    blatt: {
      id: "lb-optik-2",
      titel: "Aufgabe 2 · Polarisation an der Glasplatte",
      sprache: "de",
      fassung: 1,
      abschnitte: [
        {
          id: "2-geg",
          art: "gegeben",
          zeilen: [{ id: "2-z1", art: "satz", text: "Unpolarisiertes Licht ($50\\,\\%$ p-Anteil, $50\\,\\%$ s-Anteil), Einfall unter $\\theta_B$", herkunft: "blatt" }],
        },
        {
          id: "2-ges",
          art: "gesucht",
          zeilen: [{ id: "2-z2", art: "satz", text: "Polarisationszustand des reflektierten Strahls (Vorder- & Rückseite)", herkunft: "blatt" }],
        },
        {
          id: "2-s1",
          art: "schritt",
          titel: "1. Ansatz (Vorder- & Rückseite koppeln)",
          zeilen: [
            {
              id: "2-z3",
              art: "satz",
              text: "Nach Aufgabe 1b trifft der gebrochene Strahl auf die parallele Rückseite exakt unter $\\theta'_B = \\theta_t$:",
              herkunft: "angesagt",
              schicht: "ansatz",
              verdeckt: true,
            },
            {
              id: "2-z4",
              art: "formel",
              formel: "$R_p(\\theta_B) = 0 \\quad \\land \\quad R_p(\\theta'_B) = 0$",
              nr: "3",
              herkunft: "angesagt",
              skript: { quelle: "Optik-Skript.pdf", seite: 44 },
              schicht: "ansatz",
              verdeckt: true,
            },
          ],
        },
        {
          id: "2-s2",
          art: "schritt",
          titel: "2. Physikalische Folgerung",
          zeilen: [
            {
              id: "2-z5",
              art: "satz",
              text: "Die p-Komponente wird an beiden Grenzflächen vollständig transmittiert; reflektiert wird ausschließlich die s-Komponente.",
              herkunft: "angesagt",
              schicht: "zwischen",
              verdeckt: true,
            },
          ],
        },
        {
          id: "2-s3",
          art: "schritt",
          titel: "3. Ergebnis",
          zeilen: [
            {
              id: "2-z6",
              art: "ergebnis",
              formel: "$\\text{Reflektierter Strahl: } 100\\,\\%\\;\\text{s-polarisiert} \\; (I_{p,\\text{refl}} = 0)$",
              stufe: "schluss",
              herkunft: "angesagt",
              schicht: "ergebnis",
              verdeckt: true,
            },
          ],
        },
      ],
    },
  },
];

const SCHICHT_STUFE: Record<"ansatz" | "zwischen" | "ergebnis", number> = {
  ansatz: 1,
  zwischen: 2,
  ergebnis: 3,
};

const SCHICHT_LABEL: Record<"ansatz" | "zwischen" | "ergebnis", string> = {
  ansatz: "Ansatz",
  zwischen: "Zwischenschritt",
  ergebnis: "Ergebnis",
};

function alleZeilenAufgedeckt(
  basis: Loesungsblatt,
  extraNotizen: readonly { id: string; anker: { zeile: string }; text: string }[] = [],
): Loesungsblatt {
  return {
    ...basis,
    abschnitte: basis.abschnitte.map((a) => ({
      ...a,
      zeilen: a.zeilen.map((z) => (z.verdeckt ? { ...z, verdeckt: false } : z)),
    })),
    notizen: [...(basis.notizen ?? []), ...extraNotizen],
  };
}

function blattMitStufe(
  basis: Loesungsblatt,
  offeneStufe: number,
  extraNotizen: readonly { id: string; anker: { zeile: string }; text: string }[] = [],
  nurVaultStand = false,
): { blatt: Loesungsblatt; naechste: BlattZeile | null } {
  let naechste: BlattZeile | null = null;
  const abschnitte = basis.abschnitte.map((a) => ({
    ...a,
    zeilen: a.zeilen.map((z) => {
      if (!z.verdeckt) return z;
      if (nurVaultStand) {
        if (!naechste) naechste = z;
        return z;
      }
      const bedarf = z.schicht ? SCHICHT_STUFE[z.schicht] : 1;
      const bleibtVerdeckt = offeneStufe < bedarf;
      if (bleibtVerdeckt && !naechste) naechste = z;
      return { ...z, verdeckt: bleibtVerdeckt };
    }),
  }));
  return {
    blatt: {
      ...basis,
      abschnitte,
      notizen: [...(basis.notizen ?? []), ...extraNotizen],
    },
    naechste,
  };
}

const CHAT_VERLAUF = [
  { id: "c1", titel: "Optik · Brewster-Winkel", zeit: "Heute", modus: "lektion" as const },
  { id: "c2", titel: "Übung Blatt 9 (Aufg. 1a–2)", zeit: "Heute", modus: "uebung" as const },
  { id: "c3", titel: "Analysis III · Residuensatz", zeit: "Gestern", modus: "lektion" as const },
];

interface EinkreisMarkierung {
  kachelId: string;
  titel: string;
  punkte: Array<{ x: number; y: number }>;
}

function pfadAusPunkten(punkte: Array<{ x: number; y: number }>): string {
  if (punkte.length === 0) return "";
  if (punkte.length === 1) {
    const p = punkte[0];
    // Clean chalk ellipse around a single click
    return `M ${p.x - 10} ${p.y} a 10 7 0 1 0 20 0 a 10 7 0 1 0 -20 0`;
  }
  const start = `M ${punkte[0].x.toFixed(1)} ${punkte[0].y.toFixed(1)}`;
  const rest = punkte.slice(1).map((p) => `L ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(" ");
  return `${start} ${rest}`;
}

function ermittleSichtbareKachelIdx(container: HTMLElement, elementIds: string[]): number {
  if (elementIds.length <= 1) return 0;
  const maxScroll = container.scrollHeight - container.clientHeight;
  if (maxScroll > 2) {
    if (container.scrollTop <= 1) return 0;
    if (container.scrollTop >= maxScroll - 2) return elementIds.length - 1;
  }
  const cRect = container.getBoundingClientRect();
  const ankerY = cRect.top + cRect.height * 0.4;
  let besterIdx = 0;
  let besterAbstand = Number.POSITIVE_INFINITY;
  for (let i = 0; i < elementIds.length; i++) {
    const el = document.getElementById(elementIds[i]);
    if (!el) continue;
    const r = el.getBoundingClientRect();
    if (r.top <= ankerY && r.bottom >= ankerY) return i;
    const abstand = Math.abs((r.top + r.bottom) / 2 - ankerY);
    if (abstand < besterAbstand) {
      besterAbstand = abstand;
      besterIdx = i;
    }
  }
  return besterIdx;
}

/** Renders the exercise task statement primarily as native Markdown/LaTeX text (#1828, #1998) with an optional collapsible "Original-PDF" cut-out. */
function UebungPdfAusschnitt({
  ausschnitt,
  ersatz,
}: {
  ausschnitt: { quelle: string; seite: number; bereich: Bereich };
  ersatz: string;
}) {
  const hatText = ersatz.trim().length > 0;
  const [pdfOffen, setPdfOffen] = useState(!hatText);
  const { lage, leinwand } = usePdfAusschnitt(ausschnitt.quelle, ausschnitt.seite, ausschnitt.bereich, 680, pdfOffen);
  const dateiname = ausschnitt.quelle.split("/").pop() ?? ausschnitt.quelle;
  const absaetze = hatText ? ersatz.split("\n").filter((z) => z.trim().length > 0) : [];

  return (
    <div className="sf-lb-angabe-block">
      {hatText && (
        <div className="lb-angabe-text">
          {absaetze.map((z, i) => (
            <p key={i}>
              <Text text={z} />
            </p>
          ))}
        </div>
      )}
      <div className="sf-lb-ausschnitt-aktion">
        <button
          type="button"
          className="sf-btn sf-lb-pdf-knopf"
          aria-expanded={pdfOffen}
          title={`${ausschnitt.quelle} (S. ${ausschnitt.seite})`}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            setPdfOffen((v) => !v);
          }}
        >
          {pdfOffen ? "Original-PDF ausblenden" : "Original-PDF"}
        </button>
        <span className="sf-lb-ausschnitt-meta">
          {dateiname} (S. {ausschnitt.seite})
        </span>
      </div>
      {pdfOffen && (
        <div className="lb-angabe-bild sf-lb-ausschnitt">
          <canvas ref={leinwand} hidden={lage.art !== "da"} />
          {lage.art === "laedt" && <p className="sf-lb-ausschnitt-hinweis">Original-PDF wird geladen …</p>}
          {lage.art === "fehlt" && (
            <p className="sf-lb-ausschnitt-hinweis">
              {lage.titel}: {lage.grund}
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function kachelFuer(key: string, opts?: { varianteId?: string; parameter?: number }) {
  const param = opts?.parameter ?? 56;
  const kontext: KachelKontext | undefined =
    opts?.varianteId || key === "herleitung-fluss"
      ? {
          ...(opts?.varianteId ? { varianteId: opts.varianteId } : {}),
          ...(key === "herleitung-fluss" ? { thema: "brewster" as const } : {}),
        }
      : undefined;
  return (
    renderVorlagenKachelB(key, "B", param, kontext) ??
    renderVorlagenKachelA(key, "B", param, kontext) ??
    renderVorlagenKachelErweitert(key, "B", param, kontext)
  );
}

function uebernommeneKachelInhalt(ex: UebernommeneKachel, g5Gemerk: number, kapIdx: number) {
  const art: HansKachelArt | null =
    ex.tafel?.art ??
    (ex.vorlageKey.startsWith("tafel:") ? (ex.vorlageKey.slice("tafel:".length) as HansKachelArt) : null);
  if (art) {
    return (
      <TafelKachelInhalt
        kachel={{ id: ex.id, kurz: ex.titel, titel: ex.titel, art, html: ex.tafel?.html }}
        g5Trigger={g5Gemerk}
        initialWahl={ex.tafel?.mcWahl}
        onWahl={(id) => strukturBus.aktualisiereUebernommen(kapIdx, ex.id, { mcWahl: id })}
        initialRegler={ex.tafel?.regler}
        onRegler={(werte) => strukturBus.aktualisiereUebernommen(kapIdx, ex.id, { regler: werte })}
        zeigTafelHinweis={false}
      />
    );
  }
  return kachelFuer(ex.vorlageKey);
}

const LIVE_VORLAGEN = [
  "strahlengang",
  "geometrie-schnitt",
  "funktion-regler",
  "vektoren-ebene",
  "vergleich-zwei-faelle",
  "herleitung-fluss",
  "prozess-system",
  "welle-phase",
  "abfrage-sortieren",
] as const;

type VaultLoesungsblattEintrag = {
  kachelId: string;
  aufgabe?: string;
  titel?: string;
  angabe?: string;
  ausschnitte?: ReadonlyArray<{ quelle: string; seite: number; bereich: Bereich }>;
  blatt: Loesungsblatt;
};

const INLINE_BRETT_STIL = { position: "relative" as const, left: "auto", top: "auto", width: "100%" };
/** Matches the 960 × 540 px probe surface (+ 2 px border) so sticky sliders never cover bottom formulas (#1923). */
const TAFEL_KARTE_HOEHE = "542px";

/** Renders a real Tutor-built board element (`tafel` / `erklaer` / `rechnung` / `formel` / `kasten` / `graph` / `tabelle` / `text` / `ausschnitt`) inside StrukturArbeitsflaeche (KT1830, #1921). */
function EchteBrettKachel({
  el,
  tafelZiel,
  alleElemente = [],
}: {
  el?: BrettLiegend;
  tafelZiel?: string;
  alleElemente?: readonly BrettLiegend[];
}) {
  const ziel = el?.art === "tafel" ? el.ziel : tafelZiel;
  if (ziel) {
    return <TafelKarte el={{ id: el?.id ?? ziel, ziel }} style={{ position: "relative", width: "100%", height: TAFEL_KARTE_HOEHE }} autoHoehe />;
  }
  if (!el) return null;
  if (el.art === "ausschnitt") {
    return <UebungPdfAusschnitt ausschnitt={{ quelle: el.quelle, seite: el.seite, bereich: el.bereich }} ersatz={el.text} />;
  }
  if (el.art === "graph") {
    return <GraphKachel el={el} style={INLINE_BRETT_STIL} />;
  }
  if (el.art === "tabelle") {
    return <TabelleKachel el={el} style={INLINE_BRETT_STIL} />;
  }
  if (el.art === "bild") {
    return <BildKachel el={el} style={INLINE_BRETT_STIL} />;
  }
  if (el.art === "rechnung") {
    return <RechnungKachel el={el} style={INLINE_BRETT_STIL} />;
  }
  if (el.art === "kasten") {
    const kinder = alleElemente.filter((k) => k.id !== el.id && zeichnungVon(k, alleElemente)?.id === el.id);
    return (
      <div className="sf-echte-kachel-kasten" data-id={el.id}>
        {el.titel && (
          <strong>
            <Text text={el.titel} />
          </strong>
        )}
        {kinder.length > 0 ? (
          kinder.map((kind) => <EchteBrettKachel key={kind.id} el={kind} alleElemente={alleElemente} />)
        ) : !el.titel ? (
          <span className="sf-meta">Kasten</span>
        ) : null}
      </div>
    );
  }
  if (el.art === "formel") {
    const zeilen = el.zeilen?.length ? el.zeilen : el.formel ? [{ formel: el.formel, text: undefined }] : [];
    return (
      <div className="sf-echte-kachel-text" data-id={el.id}>
        {zeilen.map((z, i) => (
          <div key={i}>
            <Text text={z.formel} />
            {z.text && <span className="sf-meta"> · <Text text={z.text} /></span>}
          </div>
        ))}
      </div>
    );
  }
  if (el.art === "zeile") {
    return (
      <div className="sf-echte-kachel-text" data-id={el.id}>
        <Text text={el.formel} />
        {el.warum && <span className="sf-meta"> · <Text text={el.warum} /></span>}
      </div>
    );
  }
  const text = elementKurztext(el);
  if (text) {
    return (
      <div className="sf-echte-kachel-text" data-id={el.id}>
        <Text text={text} />
      </div>
    );
  }
  return null;
}

function elementKurztext(el: BrettStand["elemente"][number]): string | null {
  if (el.art === "text") return el.text;
  if (el.art === "formel") return el.formel ?? el.zeilen?.map((z) => z.formel).join(" ; ") ?? null;
  if (el.art === "zeile") return el.formel;
  if (el.art === "rechnung")
    return el.titel ?? (el.zeilen.map((z) => `${z.links} ${z.zeichen ?? "="} ${z.rechts}`.trim()).join(" → ") || null);
  if (el.art === "kasten") return el.titel ?? null;
  if (el.art === "graph") return el.titel ?? "Graph";
  if (el.art === "tabelle") return el.titel ?? "Tabelle";
  if (el.art === "dreid") return el.titel ?? "3D-Ansicht";
  if (el.art === "bild") return el.text ?? null;
  if (el.art === "ausschnitt") return el.text;
  return null;
}

const ROHE_KACHEL_ID_RE = /^(?:[a-z]\d+[a-z]?|[0-9A-HJKMNP-TV-Z]{20,})$/i;

function istRoheKachelId(text: string | undefined | null): boolean {
  const s = (text ?? "").trim();
  return !s || ROHE_KACHEL_ID_RE.test(s);
}

function titelFuerBrettElement(
  el: BrettLiegend,
  tafelTitel: Readonly<Record<string, string>>,
  kandidaten: readonly (string | undefined | null)[],
  ersatz: string,
): string {
  const vonTafel = el.art === "tafel" ? tafelTitel[el.ziel] : undefined;
  const vonEl =
    el.art === "rechnung" || el.art === "graph" || el.art === "kasten" || el.art === "tabelle" || el.art === "dreid"
      ? el.titel
      : el.art === "formel"
        ? "Formel"
        : el.art === "zeile"
          ? "Umformung"
          : el.art === "text"
            ? "Merksatz"
            : undefined;
  for (const roh of [vonTafel, vonEl, ...kandidaten]) {
    const sauber = bereinigePlanText(roh ?? "");
    if (sauber && !istRoheKachelId(sauber)) return sauber;
  }
  return ersatz;
}

function istSichtbaresBrettBlockElement(el: BrettLiegend, alle: readonly BrettLiegend[], ohneAusschnitt: boolean): boolean {
  if (IST_LOESUNGSBLATT(el)) return false;
  if (ohneAusschnitt && el.art === "ausschnitt") return false;
  if (el.art === "strich" || el.art === "pfeil" || el.art === "notiz" || el.art === "lektion") return false;
  if (el.art === "text" && el.wer === "ich") return false;
  if (el.art === "pfad") return false;
  // Only boxes render attached children in EchteBrettKachel; labels on images/paths stay top-level.
  if (zeichnungVon(el, alle)?.art === "kasten") return false;
  return true;
}

function badgeFuerKachel(nummer: string | undefined, titel: string, fallback: string): string {
  const roh = bereinigePlanText(nummer ?? "");
  if (!roh || roh.toLowerCase() === titel.toLowerCase() || istRoheKachelId(roh)) return fallback;
  return roh;
}

const IST_LOESUNGSBLATT = (el: BrettLiegend) => (el.art as string) === "loesungsblatt";

const PLAN_TAG_RE = /\[(?:einstieg|kern|vertiefung|bild|beispiel|selbst|probe|kapitel)\]\s*/gi;

function bereinigePlanText(text: string): string {
  return text.replace(PLAN_TAG_RE, "").replace(/\s{2,}/g, " ").trim();
}

function ohneNummerPrefix(text: string): string {
  return bereinigePlanText(text).replace(/^\d+(?:\.\d+)?\.?\s+/, "").trim().toLowerCase();
}

function zeigeKachelErklaerung(titel: string, erklaerung: string): boolean {
  const sauber = bereinigePlanText(erklaerung);
  if (!sauber) return false;
  return ohneNummerPrefix(sauber) !== ohneNummerPrefix(titel);
}

function quelleAusWert(roh: unknown): Quelle | null {
  if (!roh || typeof roh !== "object") return null;
  const q = roh as Quelle;
  if (typeof q.seite !== "number" || !Number.isInteger(q.seite) || q.seite <= 0) return null;
  return {
    ...(typeof q.datei === "string" && q.datei ? { datei: q.datei } : {}),
    ...(typeof q.pdf === "string" && q.pdf ? { pdf: q.pdf } : {}),
    seite: q.seite,
    ...(typeof q.abschnitt === "string" && q.abschnitt ? { abschnitt: q.abschnitt } : {}),
  };
}

function quelleFuerKapitel(
  zielIdx: number,
  plan: PlanStand | null,
  brettVerlauf: readonly Record<string, unknown>[],
  brettStand: BrettStand | null,
): Quelle | null {
  const schritt = plan?.schritte[zielIdx];
  const wegQuelle = quelleAusWert(schritt?.weg?.quelle);
  if (wegQuelle) return wegQuelle;
  for (const ev of brettVerlauf) {
    if (ev.art === "wb_schritt" && ev.schritt === zielIdx) {
      const q = quelleAusWert(ev.quelle);
      if (q) return q;
    }
  }
  const kachelIds = new Set(schritt?.kacheln ?? []);
  if (kachelIds.size > 0) {
    for (const el of brettStand?.elemente ?? []) {
      if (el.art === "ausschnitt" && kachelIds.has(el.id) && el.seite > 0) {
        return { pdf: el.quelle, seite: el.seite };
      }
    }
  }
  for (let i = brettVerlauf.length - 1; i >= 0; i--) {
    const ev = brettVerlauf[i];
    if (ev.art === "wb_plan" && Array.isArray(ev.quellen)) {
      const q = quelleAusWert(ev.quellen[zielIdx]);
      if (q) return q;
    }
  }
  return null;
}

function kapitelAusPlan(
  plan: PlanStand | null,
  brettStand: BrettStand | null,
  brettVerlauf: readonly Record<string, unknown>[],
  abschnitte: readonly ErklaerAbschnitt[],
  hatEchtesBrett: boolean,
  fallbackTitel: string,
  ausUebungEingeschoben = false,
  tafelTitel: Readonly<Record<string, string>> = {},
): readonly LektionKapitelSpalte[] {
  const sauberFallback = bereinigePlanText(fallbackTitel) || fallbackTitel;
  const alleEl = brettStand?.elemente ?? [];
  if (!plan || plan.ablauf !== "lektion" || plan.schritte.length === 0) {
    if (!hatEchtesBrett) return LEKTION_KAPITEL;
    const istUebungEinschub = plan?.ablauf === "uebung" || ausUebungEingeschoben;
    const tafeln = alleEl.filter((e) => istSichtbaresBrettBlockElement(e, alleEl, istUebungEinschub));
    const kacheln: LektionKachelDef[] = tafeln.map((el, i) => {
      const kurz = titelFuerBrettElement(el, tafelTitel, [elementKurztext(el)], sauberFallback);
      return {
        id: el.id,
        titel: `1.${i + 1} ${kurz}`,
        erklaerung: "",
        vorlageKey: "echt",
        tafelIndex: i % 5,
        brettEl: el,
        tafelZiel: el.art === "tafel" ? el.ziel : undefined,
      };
    });
    const geseheneTafeln = new Set(kacheln.map((k) => k.tafelZiel).filter((t): t is string => Boolean(t)));
    for (const ab of abschnitte) {
      if (geseheneTafeln.has(ab.tafel)) continue;
      geseheneTafeln.add(ab.tafel);
      const titel = bereinigePlanText(plan?.schritte?.[ab.punkt]?.titel ?? "") || sauberFallback;
      kacheln.push({
        id: `ab-ein-${ab.punkt}-${ab.tafel}`,
        titel: `1.${kacheln.length + 1} ${titel}`,
        erklaerung: "",
        vorlageKey: "echt",
        tafelIndex: kacheln.length % 5,
        tafelZiel: ab.tafel,
      });
    }
    if (kacheln.length > 0) {
      return [
        {
          nr: 1,
          kurz: `1 · ${sauberFallback}`,
          titel: `Spalte 1: ${sauberFallback}`,
          kacheln,
        },
      ];
    }
    if (istUebungEinschub) {
      const theorieThemen = (plan?.theorie ?? []).map((p) => bereinigePlanText(p.titel)).filter(Boolean);
      const startKacheln: LektionKachelDef[] =
        theorieThemen.length > 0
          ? theorieThemen.map((thema, i) => ({
              id: `einschub-th-${i + 1}`,
              titel: `1.${i + 1} ${thema}`,
              erklaerung: "Wähle eine Lektion aus deinen Quellen oder fordere die Theorie direkt beim Tutor an.",
              vorlageKey: "lektion-starten",
              tafelIndex: i % 5,
            }))
          : [
              {
                id: "einschub-start",
                titel: `1.1 Lektion zu ${sauberFallback}`,
                erklaerung: "Starte eine echte Lektion aus deinen Quellen oder fordere direkt eine Theorie-Kachel beim Tutor an.",
                vorlageKey: "lektion-starten",
                tafelIndex: 0,
              },
            ];
      return [
        {
          nr: 1,
          kurz: `1 · ${sauberFallback}`,
          titel: `Eingeschobene Lektion: ${sauberFallback}`,
          kacheln: startKacheln,
        },
      ];
    }
    return [
      {
        nr: 1,
        kurz: `1 · ${sauberFallback}`,
        titel: `Spalte 1: ${sauberFallback}`,
        kacheln: [
          {
            id: "plan-laden",
            titel: `1.1 ${sauberFallback}`,
            erklaerung: "Lektions-Schritte werden aus dem Vault geladen …",
            vorlageKey: "laden",
            tafelIndex: 0,
          },
        ],
      },
    ];
  }
  const elNachId = new Map<string, BrettLiegend>();
  const elNachTafel = new Map<string, BrettLiegend>();
  for (const e of brettStand?.elemente ?? []) {
    elNachId.set(e.id, e);
    if (e.art === "tafel") elNachTafel.set(e.ziel, e);
  }
  const nebenNachSchritt = new Map<number, string[]>();
  for (const ev of brettVerlauf) {
    if (ev.art !== "wb_nebenkachel" || typeof ev.kachel !== "string") continue;
    const s = typeof ev.schritt === "number" ? ev.schritt : 0;
    const liste = nebenNachSchritt.get(s) ?? [];
    if (!liste.includes(ev.kachel)) liste.push(ev.kachel);
    nebenNachSchritt.set(s, liste);
  }
  const verwendet = new Set<string>();
  const zugeordnet = plan.schritte.map((schritt, idx) => {
    const schrittTitel = bereinigePlanText(schritt.titel) || schritt.titel;
    const kacheln: LektionKachelDef[] = [];
    const fuegeElHinzu = (el: BrettLiegend, titelFallback: string) => {
      if (IST_LOESUNGSBLATT(el) || verwendet.has(el.id)) return;
      verwendet.add(el.id);
      const sauber = bereinigePlanText(titelFallback) || sauberFallback;
      kacheln.push({
        id: el.id,
        titel: `${idx + 1}.${kacheln.length + 1} ${sauber}`,
        erklaerung: "",
        vorlageKey: "echt",
        tafelIndex: (idx + kacheln.length) % 5,
        brettEl: el,
        tafelZiel: el.art === "tafel" ? el.ziel : undefined,
      });
    };
    for (const id of schritt.kacheln ?? []) {
      const el = elNachId.get(id);
      if (el) fuegeElHinzu(el, schrittTitel);
    }
    for (const id of nebenNachSchritt.get(idx) ?? []) {
      const el = elNachId.get(id);
      if (el) fuegeElHinzu(el, schrittTitel);
    }
    const ab = abschnitte.find((a) => a.punkt === idx);
    if (ab) {
      const el = elNachTafel.get(ab.tafel);
      if (el) {
        fuegeElHinzu(el, schrittTitel);
      } else if (!kacheln.some((k) => k.tafelZiel === ab.tafel)) {
        kacheln.push({
          id: `ab-${idx + 1}-${ab.tafel}`,
          titel: `${idx + 1}.${kacheln.length + 1} ${schrittTitel}`,
          erklaerung: "",
          vorlageKey: "echt",
          tafelIndex: idx % 5,
          tafelZiel: ab.tafel,
        });
      }
    }
    return kacheln;
  });
  // Attach any live tutor tiles or brett_block elements laid on the board without a plan step link to the active chapter (#1921).
  const aktIdx = Math.max(0, plan.schritte.findIndex((s) => s.stand === "aktuell"));
  for (const el of alleEl) {
    if (verwendet.has(el.id) || !istSichtbaresBrettBlockElement(el, alleEl, false)) continue;
    verwendet.add(el.id);
    const zielListe = zugeordnet[aktIdx];
    const aktTitel = titelFuerBrettElement(el, tafelTitel, [plan.schritte[aktIdx]?.titel], sauberFallback);
    zielListe.push({
      id: el.id,
      titel: `${aktIdx + 1}.${zielListe.length + 1} ${aktTitel}`,
      erklaerung: "",
      vorlageKey: "echt",
      tafelIndex: aktIdx % 5,
      brettEl: el,
      tafelZiel: el.art === "tafel" ? el.ziel : undefined,
    });
  }
  return plan.schritte.map((schritt, idx) => {
    const schrittTitel = bereinigePlanText(schritt.titel) || schritt.titel;
    const basis: LektionKachelDef[] =
      zugeordnet[idx].length > 0
        ? zugeordnet[idx]
        : schritt.teile.length > 0
          ? schritt.teile.map((teil, tIdx) => {
              const teilTitel = bereinigePlanText(teil.titel) || teil.titel;
              return {
                id: `plan-${idx + 1}-${tIdx + 1}`,
                titel: `${idx + 1}.${tIdx + 1} ${teilTitel}`,
                erklaerung: "",
                vorlageKey: hatEchtesBrett ? "offen" : LIVE_VORLAGEN[(idx * 3 + tIdx) % LIVE_VORLAGEN.length],
                tafelIndex: (idx + tIdx) % 5,
              };
            })
          : [
              {
                id: `plan-${idx + 1}-1`,
                titel: `${idx + 1}.1 ${schrittTitel}`,
                erklaerung: "",
                vorlageKey: hatEchtesBrett ? "offen" : LIVE_VORLAGEN[idx % LIVE_VORLAGEN.length],
                tafelIndex: idx % 5,
              },
            ];
    if (idx === plan.schritte.length - 1) {
      basis.push({
        id: `plan-${idx + 1}-merken`,
        titel: `${idx + 1}.${basis.length + 1} Merken · ${bereinigePlanText(brettStand?.titel ?? schrittTitel)} (Im Gehirn verknüpfen)`,
        erklaerung: "Kern der Lektion im Gehirn verknüpfen.",
        vorlageKey: "merken",
        tafelIndex: 3,
      });
    }
    return {
      nr: idx + 1,
      kurz: `${idx + 1} · ${schrittTitel}`,
      titel: `Spalte ${idx + 1}: ${schrittTitel}`,
      kacheln: basis,
    };
  });
}

function theorieAusPlan(
  plan: PlanStand | null,
  brettStand: BrettStand | null,
  brettVerlauf: readonly Record<string, unknown>[],
  abschnitte: readonly ErklaerAbschnitt[],
  hatEchtesBrett: boolean,
  fallbackTitel: string,
  tafelTitel: Readonly<Record<string, string>> = {},
): readonly UebungTheorieKachel[] {
  const sauberFallback = bereinigePlanText(fallbackTitel) || fallbackTitel;
  if (!hatEchtesBrett) {
    if (!plan?.theorie || plan.theorie.length === 0) return UEBUNG_THEORIE_KACHELN;
    return plan.theorie.map((p, idx) => {
      const titel = bereinigePlanText(p.titel) || p.titel;
      return {
        id: `plan-th-${idx + 1}`,
        titel: `${idx + 1}. ${titel}`,
        badge: p.stand === "besucht" ? "Sitzt · kurz" : "Lücke · vertieft",
        badgeArt: p.stand === "besucht" ? "ok" : "warn",
        erklaerung: "",
        vorlageKey: LIVE_VORLAGEN[idx % LIVE_VORLAGEN.length],
        tafelIndex: idx % 5,
      };
    });
  }
  // Real Vault exercise: NEVER fall back to LIVE_VORLAGEN (Optik demos). Render real board/theory tiles only.
  const alleEl = brettStand?.elemente ?? [];
  const elNachId = new Map<string, BrettLiegend>();
  const elNachTafel = new Map<string, BrettLiegend>();
  for (const e of alleEl) {
    elNachId.set(e.id, e);
    if (e.art === "tafel") elNachTafel.set(e.ziel, e);
  }
  const ergebnis: UebungTheorieKachel[] = [];
  const gesehenIds = new Set<string>();
  const gesehenTafeln = new Set<string>();
  const fuegeElHinzu = (el: BrettLiegend, titel: string, badge: string, badgeArt: "ok" | "warn") => {
    if (IST_LOESUNGSBLATT(el) || gesehenIds.has(el.id)) return;
    if (el.art === "tafel" && gesehenTafeln.has(el.ziel)) return;
    gesehenIds.add(el.id);
    if (el.art === "tafel") gesehenTafeln.add(el.ziel);
    const sauberTitel = bereinigePlanText(titel) || titel;
    ergebnis.push({
      id: el.id,
      titel: sauberTitel,
      badge: badgeFuerKachel(badge, sauberTitel, "Theorie"),
      badgeArt,
      erklaerung: "",
      vorlageKey: "echt",
      tafelIndex: ergebnis.length % 5,
      brettEl: el,
      tafelZiel: el.art === "tafel" ? el.ziel : undefined,
    });
  };
  for (const ev of brettVerlauf) {
    if (ev.art !== "wb_nebenkachel" || typeof ev.kachel !== "string") continue;
    const el = elNachId.get(ev.kachel);
    if (!el) continue;
    const sIdx = typeof ev.schritt === "number" ? ev.schritt : 0;
    const titel = titelFuerBrettElement(
      el,
      tafelTitel,
      [typeof ev.text === "string" ? ev.text : undefined, plan?.theorie?.[ergebnis.length]?.titel, plan?.schritte?.[sIdx]?.titel],
      `Theorie ${ergebnis.length + 1}`,
    );
    const nummer = typeof ev.nummer === "string" ? ev.nummer : "Theorie";
    fuegeElHinzu(el, titel, nummer, "ok");
  }
  // #1921: render ALL tutor-laid board elements (tafel + brett_block: rechnung, formel, kasten, graph, tabelle, text, …).
  for (const el of alleEl) {
    if (!istSichtbaresBrettBlockElement(el, alleEl, true)) continue;
    const titel = titelFuerBrettElement(
      el,
      tafelTitel,
      [plan?.theorie?.[ergebnis.length]?.titel],
      `Theorie-Kachel ${ergebnis.length + 1}`,
    );
    fuegeElHinzu(el, titel, "Theorie", "ok");
  }
  for (const ab of abschnitte) {
    if (gesehenTafeln.has(ab.tafel)) continue;
    const el = elNachTafel.get(ab.tafel);
    const titel =
      (tafelTitel[ab.tafel] && !istRoheKachelId(tafelTitel[ab.tafel]) ? tafelTitel[ab.tafel] : "") ||
      (!istRoheKachelId(plan?.schritte?.[ab.punkt]?.titel) ? bereinigePlanText(plan?.schritte?.[ab.punkt]?.titel ?? "") : "") ||
      `Theorie ${ab.punkt + 1}`;
    if (el) {
      fuegeElHinzu(el, titel, "Vorbereitet", "ok");
    } else {
      gesehenTafeln.add(ab.tafel);
      ergebnis.push({
        id: `ab-th-${ab.punkt}-${ab.tafel}`,
        titel,
        badge: "Vorbereitet",
        badgeArt: "ok",
        erklaerung: "",
        vorlageKey: "echt",
        tafelIndex: ergebnis.length % 5,
        tafelZiel: ab.tafel,
      });
    }
  }
  for (const [idx, p] of (plan?.theorie ?? []).entries()) {
    const pTitel = bereinigePlanText(p.titel) || p.titel;
    const gefunden = (p.kacheln ?? []).map((id) => elNachId.get(id)).filter((e): e is BrettLiegend => Boolean(e));
    if (gefunden.length > 0) {
      for (const el of gefunden) {
        fuegeElHinzu(el, `${idx + 1}. ${pTitel}`, p.stand === "besucht" ? "Sitzt · kurz" : "Lücke · vertieft", p.stand === "besucht" ? "ok" : "warn");
      }
    } else if (ergebnis.length === 0) {
      ergebnis.push({
        id: `plan-th-${idx + 1}`,
        titel: `${idx + 1}. ${pTitel}`,
        badge: p.stand === "besucht" ? "Sitzt · kurz" : "Auf Abruf",
        badgeArt: p.stand === "besucht" ? "ok" : "warn",
        erklaerung: "Sag dem Tutor rechts, was noch unklar ist — er baut dir hier die passende Theorie-Kachel.",
        vorlageKey: "theorie-anfordern",
        tafelIndex: idx % 5,
      });
    }
  }
  if (ergebnis.length > 0) return ergebnis;
  return [
    {
      id: "plan-th-anfordern",
      titel: `Theorie zu ${sauberFallback}`,
      badge: "Auf Abruf",
      badgeArt: "ok",
      erklaerung: "Noch keine Theorie-Kachel gebaut — sag dem Tutor rechts, was unklar ist, oder fordere sie hier an.",
      vorlageKey: "theorie-anfordern",
      tafelIndex: 0,
    },
  ];
}

function aufgabenAusVault(
  blaetter: readonly VaultLoesungsblattEintrag[],
  brettStand: BrettStand | null,
  plan: PlanStand | null,
  hatEchtesBrett: boolean,
  fallbackTitel: string,
): readonly UebungAufgabeBlatt[] {
  const ausschnitte = (brettStand?.elemente ?? []).filter(
    (e): e is Extract<BrettStand["elemente"][number], { art: "ausschnitt" }> => e.art === "ausschnitt",
  );
  if (blaetter.length > 0) {
    return blaetter.map((eintrag, idx) => {
      // #1849: multiple task tiles share one Loesungsblatt JSON; filter sections to this tile's `aufgabe` (as in Loesungsblatt.tsx).
      const hatAufgabeTags = Boolean(eintrag.aufgabe && eintrag.blatt.abschnitte.some((a) => a.aufgabe !== undefined));
      const abschnitte = hatAufgabeTags
        ? abschnitteFuerAufgabe(eintrag.blatt.abschnitte, eintrag.aufgabe!)
        : eintrag.blatt.abschnitte;
      const zeilenIds = hatAufgabeTags ? new Set(abschnitte.flatMap((a) => a.zeilen.map((z) => z.id))) : null;
      const titel = bereinigePlanText(eintrag.titel || (eintrag.aufgabe && hatAufgabeTags ? `Aufgabe ${eintrag.aufgabe}` : eintrag.blatt.titel));
      const blatt: Loesungsblatt = hatAufgabeTags
        ? {
            ...eintrag.blatt,
            titel,
            abschnitte,
            ...(eintrag.blatt.notizen ? { notizen: eintrag.blatt.notizen.filter((n) => zeilenIds!.has(n.anker.zeile)) } : {}),
          }
        : eintrag.blatt;
      const ersteZeile = blatt.abschnitte
        .flatMap((a) => a.zeilen)
        .find((z): z is Extract<BlattZeile, { art: "satz" }> => z.art === "satz");
      const a = eintrag.ausschnitte?.[0] ?? ausschnitte[idx] ?? ausschnitte[0];
      return {
        id: eintrag.aufgabe || eintrag.blatt.id,
        kurz: eintrag.aufgabe ? `Aufgabe ${eintrag.aufgabe}` : titel,
        titel,
        angabe: eintrag.angabe || ersteZeile?.text || titel,
        ausschnitt: a ? { quelle: a.quelle, seite: a.seite, bereich: a.bereich } : undefined,
        hilfen: [
          `Stufe 1 (${HILFE_STUFEN[0]}): Sieh dir die relevante Stelle im Skriptum an.`,
          `Stufe 2 (${HILFE_STUFEN[1]}): Welche Formeln verbinden gegebene und gesuchte Größen?`,
          `Stufe 3 (${HILFE_STUFEN[2]}): Formuliere den ersten Rechenschritt oder frag den Tutor rechts.`,
        ] as const,
        tafelIndex: idx % 5,
        blatt,
        vaultBlattId: eintrag.blatt.id,
        brettKachelId: eintrag.kachelId,
        aufgabeName: eintrag.aufgabe,
      };
    });
  }
  if (!hatEchtesBrett) return UEBUNG_LOESUNGSBLAETTER;
  const schritte = plan?.ablauf === "uebung" ? plan.schritte : [];
  if (schritte.length > 0) {
    const kachelnText = new Map<string, string>();
    for (const e of brettStand?.elemente ?? []) {
      const t = elementKurztext(e);
      if (t) kachelnText.set(e.id, t);
    }
    const eintraege: UebungAufgabeBlatt[] = [];
    schritte.forEach((schritt, sIdx) => {
      const a = ausschnitte[sIdx] ?? ausschnitte[0];
      const schrittText = schritt.kacheln?.map((id) => kachelnText.get(id)).find((t): t is string => Boolean(t));
      const teile = schritt.teile.length > 0 ? schritt.teile : [{ titel: "", stand: schritt.stand, teile: [] }];
      teile.forEach((teil, tIdx) => {
        const id = teil.titel ? `${sIdx + 1}-${tIdx + 1}` : `${sIdx + 1}`;
        const titel = teil.titel ? `${schritt.titel} · ${teil.titel}` : schritt.titel;
        const kurz = teil.titel ? `${schritt.titel} ${teil.titel}` : schritt.titel;
        const angabe = schrittText || titel;
        eintraege.push({
          id,
          kurz,
          titel,
          angabe,
          ausschnitt: a ? { quelle: a.quelle, seite: a.seite, bereich: a.bereich } : undefined,
          hilfen: [
            `Stufe 1 (${HILFE_STUFEN[0]}): Welche Stelle im Skriptum gehört zu ${kurz}?`,
            `Stufe 2 (${HILFE_STUFEN[1]}): Nutze die Theorie aus Spalte 1 für deinen Ansatz.`,
            `Stufe 3 (${HILFE_STUFEN[2]}): Sag dem Tutor rechts deinen Ansatz oder fordere den ersten Schritt an.`,
          ] as const,
          tafelIndex: eintraege.length % 5,
          blatt: {
            id: `plan-lb-${id}`,
            titel,
            sprache: "de",
            fassung: 1,
            abschnitte: [
              {
                id: `${id}-geg`,
                art: "gegeben",
                zeilen: [{ id: `${id}-z1`, art: "satz", text: angabe, herkunft: "blatt" }],
              },
              {
                id: `${id}-s1`,
                art: "schritt",
                titel: "1. Ansatz",
                zeilen: [
                  {
                    id: `${id}-z2`,
                    art: "satz",
                    text: "Nenne deinen Ansatz im Tutor-Feld rechts oder klicke „Nächste Stufe aufdecken“.",
                    herkunft: "angesagt",
                    schicht: "ansatz",
                    verdeckt: true,
                  },
                ],
              },
            ],
          },
        });
      });
    });
    return eintraege;
  }
  return [
    {
      id: "laden",
      kurz: fallbackTitel,
      titel: fallbackTitel,
      angabe: "Aufgaben und Lösungsblatt werden aus dem Vault geladen …",
      hilfen: [
        `Stufe 1 (${HILFE_STUFEN[0]}): Frag den Tutor rechts nach der passenden Skriptstelle.`,
        `Stufe 2 (${HILFE_STUFEN[1]}): Öffne Spalte 1 für die Theorie zur Aufgabe.`,
        `Stufe 3 (${HILFE_STUFEN[2]}): Nenne deinen ersten Ansatz im Tutor-Feld rechts.`,
      ] as const,
      tafelIndex: 0,
      blatt: {
        id: "plan-lb-laden",
        titel: fallbackTitel,
        sprache: "de",
        fassung: 1,
        abschnitte: [],
      },
    },
  ];
}

/**
 * Structured Tutor workspace:
 * - Top bar shows ONLY the chapter columns (1, 2, 3, 4, 5) — zoomed 100% onto the active column
 * - Active column stacks multiple real interactive tiles vertically (top ↕ bottom)
 * - Right-edge sticky vertical dot rail navigates tile-by-tile (`↑` / dots / `↓ Kachel weiter`)
 * - `◎ Zeigen` lets the learner circle (freehand lasso or tap) any formula/region directly on a tile
 * - Temporary Tafel above the Tutor handles Multiple Choice, follow-up questions & scratch sketches
 */
export function StrukturArbeitsflaeche({
  stand,
  ausblendStufe,
}: {
  stand: StrukturStand;
  ausblendStufe?: AusblendStufe;
}) {
  const { geheZu } = useNavigation();
  const aktBrett = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.zustand, tutorBrett.zustand);
  const aktBrettMeta = useSyncExternalStore(tutorBrett.abonniere, tutorBrett.meta, tutorBrett.meta);
  const vorlesenAktiv = useSyncExternalStore(
    leiste.abonniere,
    () => leiste.zustand().vorlesen,
    () => leiste.zustand().vorlesen,
  );
  const liveAktiv = useSyncExternalStore(
    liveModus.abonniere,
    () => liveModus.zustand().an,
    () => liveModus.zustand().an,
  );
  const kachelStand = useSyncExternalStore(
    hansKachelBus.abonniere,
    () => hansKachelBus.standFuer("tutor"),
    () => hansKachelBus.standFuer("tutor"),
  );
  const [, setTutorPlatzTick] = useState(0);
  const [ansatzHinweis, setAnsatzHinweis] = useState<string | null>(null);
  const ansatzHinweisTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(ansatzHinweisTimer.current), []);
  useEffect(() => {
    const sync = () => setTutorPlatzTick((n) => n + 1);
    window.addEventListener("brainfog:tutor-platz", sync);
    return () => window.removeEventListener("brainfog:tutor-platz", sync);
  }, []);
  const zeigeInlineTafel =
    stand.modus === "lektion" &&
    (vorlesenAktiv || liveAktiv) &&
    kachelStand.offen &&
    lies("lern.tutorSeite.lektionVorlesen") !== "seite";
  const aktTafelId = kachelStand.kacheln[kachelStand.index]?.id ?? null;
  useEffect(() => {
    if (!zeigeInlineTafel) return;
    const el = koerperRef.current?.querySelector<HTMLElement>('[data-testid="sf-inline-tafel"]');
    el?.scrollIntoView?.({ behavior: "auto", block: "nearest" });
  }, [zeigeInlineTafel, aktTafelId]);
  const brettId = aktBrett?.brett ?? stand.brettId ?? null;
  const hatEchtesBrett = Boolean(brettId);
  const plan = usePlanStand(brettId);
  const [brettStand, setBrettStand] = useState<BrettStand | null>(null);
  const [vaultBlaetter, setVaultBlaetter] = useState<VaultLoesungsblattEintrag[]>([]);
  const [brettVerlauf, setBrettVerlauf] = useState<Record<string, unknown>[]>([]);
  const [verlaufBrettId, setVerlaufBrettId] = useState<string | null>(null);
  const [erklaerAbschnitte, setErklaerAbschnitte] = useState<ErklaerAbschnitt[]>([]);
  const [tafelTitel, setTafelTitel] = useState<Record<string, string>>({});
  const geseheneBefehle = useRef(new Set<string>());
  const ansatz = useMemo(() => (plan ? ansatzStand(brettVerlauf, plan) : null), [brettVerlauf, plan]);

  // Wire the Tutor bar's "Weiter" / Enter path for structured Vault lessons & exercises (mirrors BrettAbspielen).
  const laeuft = useSyncExternalStore(freiSteuerung.abonniere, () => freiSteuerung.laeuft());
  const freiVerlaufLen = useSyncExternalStore(
    freiSteuerung.abonniere,
    () => freiSteuerung.zustand().stand?.verlauf.length ?? 0,
  );
  const ladeRef = useRef<(() => void) | null>(null);
  const planDa = useSyncExternalStore(abonniereDran, () => (brettId ? planDran(brettId) !== null : false));
  const planFertig =
    useSyncExternalStore(brettPlan.abonniere, () => (brettId ? !!brettPlan.stand(brettId)?.fertig : false)) && !planDa;
  const ansatzOffen = !!ansatz?.offen && !ansatz.lesen;
  const fragtAnsatz =
    useSyncExternalStore(brettPlan.abonniere, () => (brettId ? !brettPlan.nochmal(brettId) : false)) && ansatzOffen;
  const [weiterFehler, setWeiterFehler] = useState<string | null>(null);
  const weiterAktiv = Boolean(brettId && (stand.modus === "lektion" || stand.modus === "uebung"));
  const weiterJetzt = useRef<() => void>(() => {});
  weiterJetzt.current = () => {
    if (!weiterAktiv || !brettId || freiSteuerung.laeuft() || fragtAnsatz || planFertig || !planDran(brettId)) return;
    setWeiterFehler(null);
    void planWeiter(brettId).catch((f) => setWeiterFehler(String(f)));
  };
  const weiterLos = useRef(() => weiterJetzt.current()).current;
  useEffect(() => {
    chat.setze({
      weiter:
        !weiterAktiv || fragtAnsatz || planFertig || !planDa
          ? null
          : { frei: !laeuft, titel: "Der Tutor erklärt den nächsten Punkt", los: weiterLos },
    });
  }, [weiterAktiv, fragtAnsatz, planFertig, planDa, laeuft, weiterLos]);
  useEffect(() => () => chat.setze({ weiter: null }), []);
  useEffect(() => () => chat.setze({ satz: null }), [brettId]);

  // Follow the plan when "Weiter" advances a real lesson to a new active step, without overriding manual browsing.
  const aktPlanIdx = plan?.ablauf === "lektion" ? plan.schritte.findIndex((s) => s.stand === "aktuell") : -1;
  const vorherPlanIdx = useRef<{ brettId: string | null; idx: number } | null>(null);
  useEffect(() => {
    if (stand.modus !== "lektion" || !brettId || aktPlanIdx < 0) return;
    if (vorherPlanIdx.current?.brettId === brettId && vorherPlanIdx.current.idx !== aktPlanIdx) {
      strukturBus.setzeKapitel(aktPlanIdx);
    }
    vorherPlanIdx.current = { brettId, idx: aktPlanIdx };
  }, [stand.modus, brettId, aktPlanIdx]);

  // #2242: mirror lesson step-following for exercises — switch from Theorie (0) back to the active task
  // when theory ends or task work resumes, and follow plan step advances to the next task without breaking manual browsing.
  const aktUebungIdx = plan?.ablauf === "uebung" ? plan.schritte.findIndex((s) => s.stand === "aktuell") : -1;
  const aufgabeWechselAnzahl = useMemo(() => {
    if (plan?.ablauf !== "uebung") return 0;
    let n = 0;
    for (const ev of brettVerlauf) {
      if (plan.plan && typeof ev.plan === "string" && ev.plan !== plan.plan) continue;
      if (
        ev.art === "wb_ansatz" ||
        ev.art === "wb_blatt_aufgedeckt" ||
        ev.art === "wb_blatt_geaendert" ||
        ev.art === "wb_schritt" ||
        (ev.art === "wb_uebung" &&
          (ev.tat === "theorie_ende" || ev.tat === "weiter" || ev.tat === "zeitdruck" || ev.tat === "angesagt"))
      ) {
        n++;
      }
    }
    return n;
  }, [plan?.ablauf, plan?.plan, brettVerlauf]);
  const vorherUebungStand = useRef<{ brettId: string | null; idx: number; anzahl: number } | null>(null);
  useEffect(() => {
    if (stand.modus !== "uebung" || !brettId || verlaufBrettId !== brettId || plan?.ablauf !== "uebung") return;
    const zielAufgabeIdx = aktUebungIdx >= 0 ? aktUebungIdx + 1 : 1;
    const prev = vorherUebungStand.current;
    if (!prev || prev.brettId !== brettId) {
      vorherUebungStand.current = { brettId, idx: aktUebungIdx, anzahl: aufgabeWechselAnzahl };
      return;
    }
    const schrittGewechselt = aktUebungIdx >= 0 && prev.idx !== aktUebungIdx;
    const aufgabeAktiviert = aufgabeWechselAnzahl > prev.anzahl && stand.aufgabeIdx === 0;
    vorherUebungStand.current = { brettId, idx: aktUebungIdx, anzahl: aufgabeWechselAnzahl };
    if (schrittGewechselt || aufgabeAktiviert) {
      strukturBus.setzeAufgabe(zielAufgabeIdx);
    }
  }, [stand.modus, stand.aufgabeIdx, brettId, verlaufBrettId, plan?.ablauf, aktUebungIdx, aufgabeWechselAnzahl]);

  const [zeigenAktiv, setZeigenAktiv] = useState(false);
  const [eingekreist, setEingekreist] = useState<EinkreisMarkierung | null>(null);
  const zeichnetRef = useRef<boolean>(false);
  const [aktKachelIdx, setAktKachelIdx] = useState(0);
  const koerperRef = useRef<HTMLDivElement | null>(null);
  const ignoriereScrollRef = useRef(false);
  function scrolleZuElement(elementId: string, sperreSpy = false) {
    const el = document.getElementById(elementId);
    if (!el?.scrollIntoView) return;
    const koerper = koerperRef.current;
    const vorher = koerper?.scrollTop;
    el.scrollIntoView({ behavior: "auto", block: "center" });
    if (sperreSpy && koerper && koerper.scrollTop !== vorher) {
      ignoriereScrollRef.current = true;
    }
  }
  function beiKachelScroll(elementIds: string[]) {
    if (ignoriereScrollRef.current) {
      ignoriereScrollRef.current = false;
      return;
    }
    const koerper = koerperRef.current;
    if (!koerper || elementIds.length <= 1) return;
    const neu = ermittleSichtbareKachelIdx(koerper, elementIds);
    setAktKachelIdx((alt) => (alt === neu ? alt : neu));
  }
  const [zoomPct, setZoomPct] = useState(100);
  const [kopfMenueOffen, setKopfMenueOffen] = useState(false);
  const kopfMenueRef = useRef<HTMLDivElement | null>(null);
  const [offeneStufen, setOffeneStufen] = useState<Record<string, number>>({});
  const [fadingOffen, setFadingOffen] = useState<Record<string, ReadonlySet<string>>>({});
  const istFadingAktiv = (aufg: UebungAufgabeBlatt) =>
    !aufg.vaultBlattId && Boolean(ausblendStufe && ausblendStufe !== "freie_aufgabe");
  const istBlattOffen = (aufg: UebungAufgabeBlatt) =>
    aufg.vaultBlattId
      ? !aufg.blatt.abschnitte.some((ab) => ab.zeilen.some((z) => z.verdeckt))
      : istFadingAktiv(aufg)
        ? !blattRueckwaertsAusblenden(aufg.blatt, ausblendStufe!, fadingOffen[aufg.id]).abschnitte.some((ab) =>
            ab.zeilen.some((z) => z.verdeckt),
          )
        : (offeneStufen[aufg.id] ?? 0) >= 3;
  const [hilfeIndex, setHilfeIndex] = useState<Record<string, number>>({});
  const [blattNotizen, setBlattNotizen] = useState<
    Record<string, Array<{ id: string; anker: { zeile: string }; text: string }>>
  >({});
  const [skriptHinweis, setSkriptHinweis] = useState<string | null>(null);
  const [pdfExportiert, setPdfExportiert] = useState<Record<string, boolean>>({});
  const [pdfFehler, setPdfFehler] = useState<Record<string, string | null>>({});
  const [g5Gemerk, setG5Gemerk] = useState(0);
  const pdfZustand = useSyncExternalStore(pdfLeiste.abonniere, pdfLeiste.zustand);

  useEffect(() => {
    if (!kopfMenueOffen) return;
    const beiKlick = (e: PointerEvent) => {
      if (kopfMenueRef.current && !kopfMenueRef.current.contains(e.target as Node)) {
        setKopfMenueOffen(false);
      }
    };
    const beiTaste = (e: KeyboardEvent) => {
      if (e.key === "Escape") setKopfMenueOffen(false);
    };
    document.addEventListener("pointerdown", beiKlick);
    document.addEventListener("keydown", beiTaste);
    return () => {
      document.removeEventListener("pointerdown", beiKlick);
      document.removeEventListener("keydown", beiTaste);
    };
  }, [kopfMenueOffen]);

  const beiZoomRad = (e: React.WheelEvent<HTMLDivElement>) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    setZoomPct((z) => Math.max(75, Math.min(135, z + (e.deltaY < 0 ? 10 : -10))));
  };

  const zoomMenue = (
    <div className="sf-kopf-mehr-wrap" ref={kopfMenueRef}>
      <button
        type="button"
        className="sf-icon-btn"
        aria-label="Zoom und weitere Aktionen"
        aria-expanded={kopfMenueOffen}
        aria-haspopup="menu"
        title="Zoom (auch Strg + Scroll)"
        onClick={() => setKopfMenueOffen((v) => !v)}
      >
        ⋯
      </button>
      {kopfMenueOffen && (
        <div className="sf-kopf-mehr-menue" role="menu" aria-label="Zoom">
          <span className="sf-kopf-mehr-label">Zoom</span>
          <div className="sf-zoom-inline" aria-label="Inhalts-Zoom">
            <button
              type="button"
              className="sf-mini"
              aria-label="Verkleinern"
              disabled={zoomPct <= 75}
              onClick={() => setZoomPct((z) => Math.max(75, z - 10))}
            >
              −
            </button>
            <button
              type="button"
              className="sf-zoom-wert"
              title="Auf 100 % zurücksetzen"
              onClick={() => setZoomPct(100)}
            >
              {zoomPct} %
            </button>
            <button
              type="button"
              className="sf-mini"
              aria-label="Vergrößern"
              disabled={zoomPct >= 135}
              onClick={() => setZoomPct((z) => Math.min(135, z + 10))}
            >
              +
            </button>
          </div>
        </div>
      )}
    </div>
  );

  useEffect(() => {
    setOffeneStufen({});
    setHilfeIndex({});
    setBlattNotizen({});
    setSkriptHinweis(null);
    setWeiterFehler(null);
    setPdfExportiert({});
    setPdfFehler({});
    setEingekreist(null);
    setZeigenAktiv(false);
    setKopfMenueOffen(false);
    setAktKachelIdx(0);
    geseheneBefehle.current.clear();
    setBrettStand(null);
    setVaultBlaetter([]);
    setBrettVerlauf([]);
    setVerlaufBrettId(null);
    setTafelTitel({});
    if (!brettId) {
      ladeRef.current = null;
      return;
    }
    let aktiv = true;
    let verlaufNr = 0;
    let standNr = 0;
    let abmeldenVerlauf: (() => void) | undefined;
    let abmeldenBrett: (() => void) | undefined;
    const uebernimmStand = async (s: BrettStand, meins: number) => {
      if (!aktiv || meins !== standNr) return;
      setBrettStand(s);
      const kacheln = s.elemente.filter(
        (e): e is (typeof s.elemente)[number] & Pick<LoesungsblattEl, "ziel" | "aufgabe" | "titel" | "angabe" | "ausschnitte"> =>
          (e.art as string) === "loesungsblatt" && typeof (e as { ziel?: unknown }).ziel === "string",
      );
      if (kacheln.length === 0) {
        setVaultBlaetter([]);
        return;
      }
      const geladen = await Promise.allSettled(
        kacheln.map(async (el): Promise<VaultLoesungsblattEintrag> => ({
          kachelId: el.id,
          aufgabe: el.aufgabe,
          titel: el.titel,
          angabe: el.angabe,
          ausschnitte: el.ausschnitte,
          blatt: await loesungsblattLesen(el.ziel),
        })),
      );
      if (!aktiv || meins !== standNr) return;
      const ok = geladen
        .filter((r): r is PromiseFulfilledResult<VaultLoesungsblattEintrag> => r.status === "fulfilled")
        .map((r) => r.value);
      setVaultBlaetter((alt) => (ok.length > 0 || alt.length === 0 ? ok : alt));
    };
    const ladeStand = () => {
      const meins = ++standNr;
      return tauriBrettApi
        .lesen(brettId)
        .then((s) => uebernimmStand(s, meins))
        .catch(() => {
          if (!aktiv || meins !== standNr) return;
          setBrettStand((alt) => alt);
          setVaultBlaetter((alt) => alt);
        });
    };
    const lade = () => {
      const meinsVerlauf = ++verlaufNr;
      void tauriBrettApi
        .verlauf(brettId)
        .then((v) => {
          if (!aktiv || meinsVerlauf !== verlaufNr || !Array.isArray(v)) return;
          setBrettVerlauf(v);
          setVerlaufBrettId(brettId);
          for (const ev of v) {
            if (ev.art !== "wb_befehl" || typeof ev.tafel !== "string" || !Array.isArray(ev.befehle)) continue;
            const key = `${ev.tafel}:${String(ev.t ?? "")}:${JSON.stringify(ev.befehle)}`;
            if (geseheneBefehle.current.has(key)) continue;
            geseheneBefehle.current.add(key);
            abspiel.sende(ev.tafel, ev.befehle as Befehl[]);
          }
        })
        .catch(() => {});
      return ladeStand();
    };
    ladeRef.current = () => {
      void lade();
    };
    // #1903: start the shell's board & session watcher so backend tutor uncovers emit VERLAUF_EREIGNIS live.
    void tauriBrettApi.wache(brettId).catch(() => {});
    void lade();
    tauriBrettApi
      .beiVerlauf(() => void lade())
      .then(
        (weg) => (aktiv ? (abmeldenVerlauf = weg) : weg()),
        () => {},
      );
    tauriBrettApi
      .bei((s) => {
        if (s.id === brettId) {
          const meins = ++standNr;
          void uebernimmStand(s, meins);
          void lade();
        }
      })
      .then(
        (weg) => (aktiv ? (abmeldenBrett = weg) : weg()),
        () => {},
      );
    return () => {
      aktiv = false;
      verlaufNr++;
      standNr++;
      ladeRef.current = null;
      abmeldenVerlauf?.();
      abmeldenBrett?.();
      void tauriBrettApi.wache(null).catch(() => {});
    };
  }, [brettId]);

  // #1922: resolve wb_nebenkachel / brett_lege race — if brettVerlauf references a tile not yet in brettStand, retry shortly.
  const fehlendeNebenKachel = useMemo(() => {
    if (!brettId || brettVerlauf.length === 0) return null;
    const bekannt = new Set((brettStand?.elemente ?? []).map((e) => e.id));
    for (let i = brettVerlauf.length - 1; i >= 0; i--) {
      const ev = brettVerlauf[i];
      if (ev.art === "wb_nebenkachel" && typeof ev.kachel === "string" && !bekannt.has(ev.kachel)) {
        return ev.kachel;
      }
    }
    return null;
  }, [brettId, brettStand, brettVerlauf]);

  useEffect(() => {
    if (!brettId || !fehlendeNebenKachel) return;
    const t1 = window.setTimeout(() => ladeRef.current?.(), 250);
    const t2 = window.setTimeout(() => ladeRef.current?.(), 800);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [brettId, fehlendeNebenKachel]);

  // #1925: load real tafel titles so theory tile headers never degrade to raw IDs like "a1 / [a1] / a1".
  useEffect(() => {
    const ziele = new Set<string>();
    for (const el of brettStand?.elemente ?? []) {
      if (el.art === "tafel" && el.ziel) ziele.add(el.ziel);
    }
    for (const ab of erklaerAbschnitte) {
      if (ab.tafel) ziele.add(ab.tafel);
    }
    const fehlend = [...ziele].filter((z) => !(z in tafelTitel));
    if (fehlend.length === 0) return;
    let aktiv = true;
    for (const ziel of fehlend) {
      void tauriTafelApi
        .tafel(ziel)
        .then((d) => {
          const t = d?.tafel?.titel?.trim();
          if (aktiv && t) {
            setTafelTitel((alt) => (alt[ziel] === t ? alt : { ...alt, [ziel]: t }));
          }
        })
        .catch(() => {});
    }
    return () => {
      aktiv = false;
    };
  }, [brettStand, erklaerAbschnitte, tafelTitel]);

  // #1903 / #1922: also refresh board state & solution sheets right when a tutor chat turn finishes or appends a reply.
  const vorherChat = useRef<{ brettId: string | null; laeuft: boolean; len: number }>({
    brettId,
    laeuft,
    len: freiVerlaufLen,
  });
  useEffect(() => {
    const prev = vorherChat.current;
    vorherChat.current = { brettId, laeuft, len: freiVerlaufLen };
    if (!brettId || prev.brettId !== brettId) return;
    if ((prev.laeuft && !laeuft) || freiVerlaufLen > prev.len) {
      ladeRef.current?.();
      void brettPlan.lies(brettId).catch(() => {});
      const nach = window.setTimeout(() => ladeRef.current?.(), 350);
      return () => window.clearTimeout(nach);
    }
  }, [brettId, laeuft, freiVerlaufLen]);

  useEffect(() => {
    const abschnitteId = plan?.abschnitte;
    if (!abschnitteId) {
      setErklaerAbschnitte([]);
      return;
    }
    let aktiv = true;
    void lektionApi
      .abschnitte(abschnitteId)
      .then((a) => {
        if (aktiv && Array.isArray(a)) setErklaerAbschnitte(a);
      })
      .catch(() => {
        if (aktiv) setErklaerAbschnitte([]);
      });
    return () => {
      aktiv = false;
    };
  }, [plan?.abschnitte, brettVerlauf.length]);

  const lektionTitel = brettStand?.titel || aktBrett?.titel || stand.titel || (hatEchtesBrett ? "Lektion" : "Optik");
  const uebungTitel = brettStand?.titel || aktBrett?.titel || stand.titel || (hatEchtesBrett ? "Übung" : "Optik Blatt 9");
  const fachLabel = brettStand?.cortex || brettStand?.fach || stand.cortex || null;
  const lektionKopfTitel = fachLabel && !lektionTitel.includes(fachLabel) ? `${fachLabel} · ${lektionTitel}` : lektionTitel;
  const uebungKopfTitel = fachLabel && !uebungTitel.includes(fachLabel) ? `${fachLabel} · ${uebungTitel}` : uebungTitel;
  const lektionKapitel = useMemo(
    () =>
      kapitelAusPlan(
        plan,
        brettStand,
        brettVerlauf,
        erklaerAbschnitte,
        hatEchtesBrett,
        lektionTitel,
        stand.pausiert?.modus === "uebung",
        tafelTitel,
      ),
    [plan, brettStand, brettVerlauf, erklaerAbschnitte, hatEchtesBrett, lektionTitel, stand.pausiert?.modus, tafelTitel],
  );
  const uebungTheorie = useMemo(
    () => theorieAusPlan(plan, brettStand, brettVerlauf, erklaerAbschnitte, hatEchtesBrett, uebungTitel, tafelTitel),
    [plan, brettStand, brettVerlauf, erklaerAbschnitte, hatEchtesBrett, uebungTitel, tafelTitel],
  );
  const theorieZuerst = useMemo(() => {
    if (aktBrett?.brett === brettId && aktBrettMeta?.theorieZuerst === true) return true;
    for (let i = brettVerlauf.length - 1; i >= 0; i--) {
      const ev = brettVerlauf[i];
      if (ev.art !== "wb_plan") continue;
      if (plan?.plan && ev.plan && ev.plan !== plan.plan) continue;
      return ev.theorie_zuerst === true;
    }
    return false;
  }, [aktBrett?.brett, brettId, aktBrettMeta?.theorieZuerst, brettVerlauf, plan?.plan]);
  const hatTheorie = !hatEchtesBrett || theorieZuerst || uebungTheorie.some((k) => k.id !== "plan-th-anfordern");
  // #1985: once the board is loaded, never leave an exercise without theory stuck on hidden column 0.
  useEffect(() => {
    if (stand.modus !== "uebung" || hatTheorie || stand.aufgabeIdx !== 0) return;
    if (hatEchtesBrett && brettStand?.id !== brettId) return;
    strukturBus.setzeAufgabe(1);
  }, [stand.modus, hatTheorie, stand.aufgabeIdx, hatEchtesBrett, brettStand?.id, brettId]);

  const bekannteTheorieRef = useRef<{ brettId: string | null; ids: Set<string> }>({
    brettId: null,
    ids: new Set(),
  });
  const [hervorgehobeneTheorieId, setHervorgehobeneTheorieId] = useState<string | null>(null);
  const [offenerTheorieScrollId, setOffenerTheorieScrollId] = useState<string | null>(null);
  const istUebungTheorieSichtbar = stand.modus === "uebung" && hatTheorie && stand.aufgabeIdx === 0;

  // #1991: when the tutor adds a new real theory tile or block during an exercise, switch to 1 · Theorie, scroll to it, and highlight it briefly.
  useEffect(() => {
    if (!hatEchtesBrett || !brettId) {
      bekannteTheorieRef.current = { brettId: null, ids: new Set() };
      setHervorgehobeneTheorieId(null);
      setOffenerTheorieScrollId(null);
      return;
    }
    if (brettStand?.id !== brettId) return;

    const echteKacheln = uebungTheorie.filter(
      (k) => k.id !== "plan-th-anfordern" && k.vorlageKey !== "theorie-anfordern",
    );
    const echteIds = new Set(echteKacheln.map((k) => k.id));
    const eintraege: Array<{ key: string; kachelId: string }> = echteKacheln.map((k) => ({ key: k.id, kachelId: k.id }));
    const alleEl = brettStand.elemente ?? [];
    for (const el of alleEl) {
      const kasten = zeichnungVon(el, alleEl);
      if (kasten?.art === "kasten" && echteIds.has(kasten.id)) {
        eintraege.push({ key: `${kasten.id}:${el.id}`, kachelId: kasten.id });
      }
    }

    const aktuell = bekannteTheorieRef.current;
    if (aktuell.brettId !== brettId) {
      // Baseline on initial board load so starting on Lösungsblatt never jumps away unexpectedly.
      bekannteTheorieRef.current = { brettId, ids: new Set(eintraege.map((e) => e.key)) };
      setHervorgehobeneTheorieId(null);
      setOffenerTheorieScrollId(null);
      return;
    }

    let neuKachelId: string | null = null;
    for (const e of eintraege) {
      if (!aktuell.ids.has(e.key)) neuKachelId = e.kachelId;
    }
    aktuell.ids = new Set(eintraege.map((e) => e.key));

    if (!neuKachelId || stand.modus !== "uebung") return;
    if (!uebungTheorie.some((k) => k.id === neuKachelId)) return;

    setHervorgehobeneTheorieId(neuKachelId);
    setOffenerTheorieScrollId(neuKachelId);
    if (stand.aufgabeIdx !== 0 || strukturBus.stand().aufgabeIdx !== 0) {
      strukturBus.setzeAufgabe(0);
    }
  }, [hatEchtesBrett, brettId, brettStand, uebungTheorie, stand.modus, stand.aufgabeIdx]);
  const uebungAufgaben = useMemo(
    () => aufgabenAusVault(vaultBlaetter, brettStand, plan, hatEchtesBrett, uebungTitel),
    [vaultBlaetter, brettStand, plan, hatEchtesBrett, uebungTitel],
  );

  // Follow `KACHEL_FAHREN` from `abspiel` so playing a Drehbuch tile switches to its column and scrolls it into view.
  useEffect(() => {
    const fahre = (ev: Event) => {
      const elId = (ev as CustomEvent<string | null>).detail;
      if (!elId) return;
      if (stand.modus === "lektion") {
        const kapIdx = lektionKapitel.findIndex((kap) => kap.kacheln.some((k) => k.id === elId));
        if (kapIdx >= 0) {
          if (kapIdx !== stand.kapitelIdx) strukturBus.setzeKapitel(kapIdx);
          scrolleZuElement(`sf-kachel-${elId}`);
        }
      } else if (stand.modus === "uebung") {
        const thIdx = uebungTheorie.findIndex((k) => k.id === elId);
        if (thIdx >= 0) {
          if (stand.aufgabeIdx !== 0) strukturBus.setzeAufgabe(0);
          scrolleZuElement(`sf-ueb-${elId}`);
        }
      }
    };
    document.addEventListener(KACHEL_FAHREN, fahre);
    return () => document.removeEventListener(KACHEL_FAHREN, fahre);
  }, [stand.modus, stand.kapitelIdx, stand.aufgabeIdx, lektionKapitel, uebungTheorie]);

  function wechsleKapitel(zielIdx: number) {
    const begrenzt = Math.max(0, Math.min(lektionKapitel.length - 1, zielIdx));
    strukturBus.setzeKapitel(begrenzt);
    const pdfZustand = pdfLeiste.zustand();
    const quelle = quelleFuerKapitel(begrenzt, plan, brettVerlauf, brettStand);
    if (stand.modus === "lektion") {
      // In lessons the PDF is an on-demand overlay: close on column switch so it does not stick (#2202).
      if (pdfZustand.offen) pdfLeiste.schliesse();
      if (!quelle?.seite) return;
      wechsleBuehnePdfSeite(quelle);
      if (quelle.pdf) {
        pdfLeiste.merke(quelle.pdf, quelle.seite, quelle.abschnitt ? { text: quelle.abschnitt } : undefined);
      } else if (!quelle.datei && pdfZustand.pdf) {
        pdfLeiste.merke(pdfZustand.pdf.datei, quelle.seite, quelle.abschnitt ? { text: quelle.abschnitt } : undefined);
      }
      return;
    }
    if (!quelle?.seite) return;
    wechsleBuehnePdfSeite(quelle);
    if (pdfZustand.offen) {
      if (quelle.pdf) {
        pdfLeiste.zeige(quelle.pdf, quelle.seite, null, quelle.abschnitt ? { text: quelle.abschnitt } : undefined);
      } else if (quelle.datei) {
        void zeigeBlockQuelle(quelle);
      } else if (pdfZustand.pdf) {
        pdfLeiste.zeige(pdfZustand.pdf.datei, quelle.seite, null, quelle.abschnitt ? { text: quelle.abschnitt } : undefined);
      }
    }
  }

  function schliesseStruktur() {
    hansKachelBus.schliesse("tutor");
    pdfLeiste.schliesse();
    strukturBus.schliesse();
    if (brettId) tutorBrett.setze(null);
  }

  useEffect(() => {
    if (!brettId || (stand.brettId && stand.brettId !== brettId)) return;
    const aktAufgObj =
      stand.modus === "uebung" && stand.aufgabeIdx >= 1
        ? uebungAufgaben[Math.min(uebungAufgaben.length - 1, stand.aufgabeIdx - 1)] ?? null
        : null;
    const aktAufg = aktAufgObj ? aktAufgObj.kurz.replace(/^Aufgabe\s+/i, "") : null;
    const alleAufgedeckt =
      stand.modus === "uebung" &&
      uebungAufgaben.length > 0 &&
      (aktAufgObj ? istBlattOffen(aktAufgObj) : uebungAufgaben.every(istBlattOffen));
    strukturBus.setzeKontext({
      brettId,
      titel: stand.modus === "uebung" || stand.modus === "uebung_mindmap" ? uebungTitel : lektionTitel,
      cortex: fachLabel,
      kapitelAnzahl: lektionKapitel.length,
      aufgabeKurz: aktAufg,
      alleAufgedeckt,
    });
  }, [brettId, stand.brettId, stand.modus, stand.aufgabeIdx, lektionTitel, uebungTitel, fachLabel, lektionKapitel.length, uebungAufgaben, offeneStufen, ausblendStufe, fadingOffen]);

  function aktualisiereVaultBlatt(vaultBlattId: string, neu: Loesungsblatt) {
    setVaultBlaetter((prev) => prev.map((e) => (e.blatt.id === vaultBlattId ? { ...e, blatt: neu } : e)));
  }

  async function speichereNotizNeu(aufg: UebungAufgabeBlatt, zeile: string, text: string) {
    if (aufg.vaultBlattId) {
      try {
        const neu = await loesungsblattNotiz(aufg.vaultBlattId, zeile, text);
        aktualisiereVaultBlatt(aufg.vaultBlattId, neu);
        return;
      } catch {
        // Fallback to local state when outside Tauri.
      }
    }
    setBlattNotizen((p) => ({
      ...p,
      [aufg.id]: [...(p[aufg.id] ?? []), { id: `n-${Date.now()}`, anker: { zeile }, text }],
    }));
  }

  async function speichereNotizAendern(aufg: UebungAufgabeBlatt, notizId: string, text: string | null) {
    if (aufg.vaultBlattId) {
      try {
        const neu = await loesungsblattNotizAendern(aufg.vaultBlattId, notizId, text);
        aktualisiereVaultBlatt(aufg.vaultBlattId, neu);
        return;
      } catch {
        // Fallback to local state when outside Tauri.
      }
    }
    setBlattNotizen((p) => ({
      ...p,
      [aufg.id]:
        text === null
          ? (p[aufg.id] ?? []).filter((n) => n.id !== notizId)
          : (p[aufg.id] ?? []).map((n) => (n.id === notizId ? { ...n, text } : n)),
    }));
  }

  async function exportierePdf(key: string, aufg?: UebungAufgabeBlatt, komplettAufgedeckt = false) {
    const ziel = aufg ?? uebungAufgaben[0];
    setPdfFehler((p) => ({ ...p, [key]: null }));
    if (!ziel?.vaultBlattId) {
      // #1900: never show a fake "✓ PDF" when no Vault solution sheet exists to save.
      setPdfExportiert((p) => ({ ...p, [key]: false }));
      setPdfFehler((p) => ({
        ...p,
        [key]: "PDF-Export nicht möglich: Kein gespeichertes Vault-Lösungsblatt vorhanden.",
      }));
      return;
    }
    try {
      const { seitenAlsJpeg } = await import("../brett/kacheln/loesungsblatt-pdf");
      const gesamt = key === "gesamt";
      const basisBlatt =
        gesamt || komplettAufgedeckt
          ? vaultBlaetter.find((e) => e.blatt.id === ziel.vaultBlattId)?.blatt ?? ziel.blatt
          : ziel.blatt;
      const extraNotizen =
        gesamt || komplettAufgedeckt
          ? Object.values(blattNotizen).flat()
          : (blattNotizen[ziel.id] ?? []);
      const druckBlatt: Loesungsblatt = komplettAufgedeckt
        ? alleZeilenAufgedeckt(basisBlatt, extraNotizen)
        : { ...basisBlatt, notizen: [...(basisBlatt.notizen ?? []), ...extraNotizen] };
      const seiten = await seitenAlsJpeg(druckBlatt);
      await invoke<string>("loesungsblatt_pdf_speichern", {
        id: ziel.vaultBlattId,
        seiten,
        blatt: pdfLeiste.zustand().pdf?.kennung ?? null,
      });
      setPdfExportiert((p) => ({ ...p, [key]: true }));
    } catch (e) {
      setPdfExportiert((p) => ({ ...p, [key]: false }));
      const text =
        e instanceof Error && e.message
          ? e.message
          : typeof e === "string" && e.trim()
            ? e
            : "PDF-Export fehlgeschlagen (Seiten konnten nicht gerendert werden).";
      setPdfFehler((p) => ({ ...p, [key]: text }));
    }
  }

  function punktRelativ(e: ReactPointerEvent<HTMLElement>) {
    const r = e.currentTarget.getBoundingClientRect();
    return {
      x: Math.max(1, Math.min(99, ((e.clientX - r.left) / Math.max(1, r.width)) * 100)),
      y: Math.max(1, Math.min(99, ((e.clientY - r.top) / Math.max(1, r.height)) * 100)),
    };
  }

  function starteEinkreisen(e: ReactPointerEvent<HTMLElement>, kachelId: string, titel: string) {
    if (!zeigenAktiv) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture?.(e.pointerId);
    zeichnetRef.current = true;
    setEingekreist({ kachelId, titel, punkte: [punktRelativ(e)] });
  }

  function bewegeEinkreisen(e: ReactPointerEvent<HTMLElement>, kachelId: string) {
    if (!zeigenAktiv || !zeichnetRef.current) return;
    const p = punktRelativ(e);
    setEingekreist((alt) => {
      if (!alt || alt.kachelId !== kachelId) return alt;
      const letzter = alt.punkte[alt.punkte.length - 1];
      if (letzter && Math.hypot(p.x - letzter.x, p.y - letzter.y) < 1.2) return alt;
      return { ...alt, punkte: [...alt.punkte, p] };
    });
  }

  function beendeEinkreisen() {
    zeichnetRef.current = false;
  }

  // Sync active vertical tile index when switching chapters or exercise columns
  useEffect(() => {
    ignoriereScrollRef.current = false;
    if (stand.modus === "uebung" && stand.aufgabeIdx >= 1) {
      setAktKachelIdx(Math.min(uebungAufgaben.length - 1, stand.aufgabeIdx - 1));
    } else {
      setAktKachelIdx(0);
    }
  }, [stand.kapitelIdx, stand.aufgabeIdx, stand.modus, uebungAufgaben.length]);

  // #1991: runs after the column-switch reset above so the newly arrived theory tile stays focused and scrolled into view.
  useEffect(() => {
    if (!istUebungTheorieSichtbar || !offenerTheorieScrollId) return;
    const zielIdx = uebungTheorie.findIndex((k) => k.id === offenerTheorieScrollId);
    if (zielIdx >= 0) setAktKachelIdx(zielIdx);
    scrolleZuElement(`sf-ueb-${offenerTheorieScrollId}`, true);
    setOffenerTheorieScrollId(null);
  }, [istUebungTheorieSichtbar, offenerTheorieScrollId, uebungTheorie]);

  useEffect(() => {
    if (!hervorgehobeneTheorieId) return;
    const t = window.setTimeout(() => setHervorgehobeneTheorieId(null), 2200);
    return () => window.clearTimeout(t);
  }, [hervorgehobeneTheorieId]);

  // Allow workflow events to jump directly to a tile, uncover a Lösungsblatt stage, or demo-circle
  useEffect(() => {
    const lauscheLektion = (ev: Event) => {
      const d = (ev as CustomEvent<{ kachelIdx?: number; demoKreis?: boolean }>).detail;
      if (typeof d?.kachelIdx === "number") {
        setAktKachelIdx(d.kachelIdx);
        const kap = lektionKapitel[Math.max(0, Math.min(lektionKapitel.length - 1, stand.kapitelIdx))];
        const k = kap?.kacheln[d.kachelIdx];
        if (k) {
          scrolleZuElement(`sf-kachel-${k.id}`, true);
        }
      }
      if (d?.demoKreis) {
        const kap = lektionKapitel[Math.max(0, Math.min(lektionKapitel.length - 1, stand.kapitelIdx))];
        const k = kap?.kacheln[d.kachelIdx ?? 1] ?? kap?.kacheln[0];
        if (k) {
          setZeigenAktiv(true);
          const punkte = Array.from({ length: 18 }, (_, i) => {
            const w = (i / 17) * Math.PI * 2;
            return {
              x: 48 + Math.cos(w) * 18,
              y: 54 + Math.sin(w) * 14,
            };
          });
          setEingekreist({ kachelId: k.id, titel: k.titel, punkte });
        }
      }
    };

    const lauscheUebung = (ev: Event) => {
      const d = (
        ev as CustomEvent<{
          kachelIdx?: number;
          aufgabeId?: string;
          stufe?: number;
          hilfe?: number;
          demoKreis?: boolean;
        }>
      ).detail;
      if (typeof d?.kachelIdx === "number") {
        setAktKachelIdx(d.kachelIdx);
        const zielId =
          stand.aufgabeIdx === 0
            ? uebungTheorie[d.kachelIdx]?.id
            : uebungAufgaben[d.kachelIdx]?.id;
        if (zielId) {
          scrolleZuElement(`sf-ueb-${zielId}`, true);
        }
      }
      if (d?.aufgabeId && typeof d.stufe === "number") {
        setOffeneStufen((p) => ({ ...p, [d.aufgabeId!]: d.stufe! }));
      }
      if (d?.aufgabeId && typeof d.hilfe === "number") {
        setHilfeIndex((p) => ({ ...p, [d.aufgabeId!]: d.hilfe! }));
      }
      if (d?.demoKreis) {
        const ziel =
          stand.aufgabeIdx === 0
            ? uebungTheorie[d.kachelIdx ?? 1] ?? uebungTheorie[0]
            : uebungAufgaben[d.kachelIdx ?? 0] ?? uebungAufgaben[0];
        if (ziel) {
          setZeigenAktiv(true);
          const punkte = Array.from({ length: 18 }, (_, i) => {
            const w = (i / 17) * Math.PI * 2;
            return { x: 48 + Math.cos(w) * 18, y: 52 + Math.sin(w) * 14 };
          });
          setEingekreist({ kachelId: ziel.id, titel: ziel.titel, punkte });
        }
      }
    };

    window.addEventListener("brainfog:lektion-aktion", lauscheLektion);
    window.addEventListener("brainfog:uebung-aktion", lauscheUebung);
    return () => {
      window.removeEventListener("brainfog:lektion-aktion", lauscheLektion);
      window.removeEventListener("brainfog:uebung-aktion", lauscheUebung);
    };
  }, [stand.kapitelIdx, stand.aufgabeIdx, lektionKapitel, uebungTheorie, uebungAufgaben]);

  if (stand.modus === null) return null;

  if (stand.modus === "chat") {
    return (
      <section className="sf-seite" data-testid="struktur-flaeche" data-modus="chat" aria-label="Tutor-Start">
        <aside className="sf-verlauf" aria-label="Gesprächsverlauf">
          <div className="sf-verlauf-kopf">
            <strong>Verlauf</strong>
            <button type="button" className="sf-btn" onClick={() => lektionFenster.oeffne({})}>
              + Neu
            </button>
          </div>
          <ul className="sf-verlauf-liste">
            {CHAT_VERLAUF.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  className="sf-verlauf-item"
                  onClick={() => strukturBus.oeffne(c.modus)}
                >
                  <strong>{c.titel}</strong>
                  <span>{c.zeit}</span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <div className="sf-mitte-chat">
          <div className="sf-chat-karte">
            <span className="sf-pille">Tutor · Strukturierte Ansicht</span>
            <h2>Womit möchtest du heute arbeiten?</h2>
            <p className="sf-muted">
              Links liegen deine strukturierten Lektions-Spalten (1–5) mit echten interaktiven Kacheln von oben nach
              unten. Rechts oben bleibt die temporäre Tafel für Nachfragen, Multiple Choice und Skizzen — getrennt von
              der Lektion.
            </p>
            <div className="sf-aktionen">
              <button
                type="button"
                className="sf-btn primaer"
                onClick={() => {
                  strukturBus.oeffne("lektion", { kapitelIdx: 0 });
                }}
              >
                Lektion öffnen (Optik)
              </button>
              <button
                type="button"
                className="sf-btn"
                onClick={() => {
                  strukturBus.oeffne("uebung", { aufgabeIdx: 0 });
                }}
              >
                Übung + Kurz-Theorie (Blatt 9)
              </button>
              <button type="button" className="sf-btn" onClick={() => geheZu("dateien")}>
                PDF aus Dateien holen →
              </button>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (stand.modus === "lektion") {
    const kapIdx = Math.max(0, Math.min(lektionKapitel.length - 1, stand.kapitelIdx));
    const kap = lektionKapitel[kapIdx];
    const extras = stand.uebernommen[kapIdx] ?? [];
    const alleKacheln = [
      ...kap.kacheln.map((k) => ({ id: k.id, titel: k.titel })),
      ...extras.map((ex) => ({ id: ex.id, titel: ex.titel })),
    ];
    const sicherKachelIdx = Math.max(0, Math.min(alleKacheln.length - 1, aktKachelIdx));
    const istLetztes = kapIdx >= lektionKapitel.length - 1;
    const kapQuelle = quelleFuerKapitel(kapIdx, plan, brettVerlauf, brettStand);
    const gemerkt =
      pdfZustand.pdf && (!kapQuelle?.pdf || pdfZustand.pdf.datei === kapQuelle.pdf) ? pdfZustand.pdf : null;
    const pdfSeite = gemerkt?.seite ?? kapQuelle?.seite ?? null;

    function schalteLektionPdf() {
      if (pdfZustand.offen) {
        pdfLeiste.schliesse();
        return;
      }
      if (gemerkt) {
        pdfLeiste.oeffne();
      } else if (kapQuelle?.pdf) {
        pdfLeiste.zeige(
          kapQuelle.pdf,
          kapQuelle.seite ?? 1,
          "ich",
          kapQuelle.abschnitt ? { text: kapQuelle.abschnitt } : undefined,
        );
      } else if (kapQuelle?.datei) {
        void zeigeBlockQuelle(kapQuelle);
      } else {
        pdfLeiste.oeffne();
      }
    }

    function springeZuKachel(idx: number) {
      const begrenzt = Math.max(0, Math.min(alleKacheln.length - 1, idx));
      setAktKachelIdx(begrenzt);
      const ziel = alleKacheln[begrenzt];
      if (ziel) {
        scrolleZuElement(`sf-kachel-${ziel.id}`, true);
      }
    }

    return (
      <section className="sf-seite sf-spalte" data-testid="struktur-flaeche" data-modus="lektion" aria-label="Strukturierte Lektion">
        {hatEchtesBrett && <ProbeLaeufer beiAntwort={() => ladeRef.current?.()} />}
        {/* Oben NUR die Spalten (1 · 2 · 3 · 4 · 5) + Werkzeuge */}
        <header className="sf-kopf">
          <div className="sf-kopf-links">
            <span className="sf-kopf-titel" title={`Lektion · ${lektionKopfTitel}`}>
              Lektion · {lektionKopfTitel}
            </span>

            <nav className="sf-spalten-leiste" aria-label="Lektions-Spalten">
              {lektionKapitel.map((k, idx) => (
                <button
                  key={k.nr}
                  type="button"
                  className={`sf-tab${idx === kapIdx ? " aktiv" : ""}${idx < kapIdx ? " fertig" : ""}`}
                  aria-current={idx === kapIdx ? "step" : undefined}
                  title={k.titel}
                  onClick={() => wechsleKapitel(idx)}
                >
                  {k.nr}
                </button>
              ))}
            </nav>
          </div>

          <div className="sf-kopf-rechts">
            <button
              type="button"
              className={`sf-btn${zeigenAktiv ? " aktiv" : ""}`}
              aria-pressed={zeigenAktiv}
              title="Zeigen (Einkreisen): Ziehe auf einer Kachel einen Kreis um eine Formel oder Stelle"
              onClick={() => {
                setZeigenAktiv((v) => !v);
                if (zeigenAktiv) setEingekreist(null);
              }}
            >
              ◎ Zeigen
            </button>

            {stand.pausiert && (
              <button
                type="button"
                className="sf-btn sf-ruecksprung"
                title="Zurück an deine pausierte Stelle — dein Fortschritt und der Tutor-Verlauf bleiben erhalten"
                onClick={() => strukturBus.zurueckZumPausierten()}
              >
                ↩ Zurück: {stand.pausiert.titel}
              </button>
            )}

            <button
              type="button"
              className={`sf-btn${pdfZustand.offen ? " aktiv" : ""}`}
              aria-pressed={pdfZustand.offen}
              title={
                pdfZustand.offen
                  ? "Skript-PDF schließen"
                  : pdfSeite
                    ? `Skript-PDF auf Seite ${pdfSeite} als Overlay öffnen`
                    : "Skript-PDF als Overlay öffnen"
              }
              onClick={schalteLektionPdf}
            >
              {pdfSeite ? `Skript S. ${pdfSeite}` : "Skript"}
            </button>

            <button
              type="button"
              className="sf-btn"
              onClick={() => strukturBus.oeffne("mindmap", { kapitelIdx: kapIdx })}
            >
              Übersichts-Whiteboard
            </button>

            {zoomMenue}

            <button
              type="button"
              className="sf-icon-btn"
              aria-label="Lektion schließen"
              title="Lektion schließen und zurück zum Tutor-Start"
              onClick={schliesseStruktur}
            >
              ×
            </button>
          </div>
        </header>

        {eingekreist && (
          <div className="sf-zeigen-balken" role="status">
            <span>
              <strong>◎ Eingekreist:</strong> {eingekreist.titel} — der Tutor sieht genau diese Stelle und kann sie
              auf der Tafel rechts erklären.
            </span>
            <button type="button" className="sf-mini" onClick={() => setEingekreist(null)} aria-label="Markierung entfernen">
              ×
            </button>
          </div>
        )}

        {/* Voller Fokus auf EINE Spalte (links), rechts am Rand vertikale Kachel-Punkte zum Kachel-für-Kachel-Weiterklicken */}
        <div className="sf-lektion-buehne">
          <div
            ref={koerperRef}
            className="sf-koerper"
            onWheel={beiZoomRad}
            onScroll={() => beiKachelScroll(alleKacheln.map((k) => `sf-kachel-${k.id}`))}
          >
            <div className="sf-kapitel-fokus" style={{ zoom: `${zoomPct}%` }}>
              <div className="sf-kapitel-kopf">
                <strong>
                  <Text text={kap.titel} />
                </strong>
                <span className="sf-meta">
                  Spalte {kapIdx + 1} / {lektionKapitel.length} · Kachel {sicherKachelIdx + 1} / {alleKacheln.length}
                </span>
              </div>

              {kapIdx === 0 && plan?.erklaer_auftrag && (
                <div className="sf-erklaer-auftrag" role="note" data-testid="sf-erklaer-auftrag">
                  <strong>Erklär-Auftrag für das Ende:</strong> <Text text={plan.erklaer_auftrag} />
                </div>
              )}

              <div className="sf-kacheln-vertikal">
                {kap.kacheln.map((k, kIdx) => {
                  const markiert = eingekreist?.kachelId === k.id;
                  const istAktuell = kIdx === sicherKachelIdx;
                  const mitErklaerung = zeigeKachelErklaerung(k.titel, k.erklaerung);
                  return (
                    <Fragment key={k.id}>
                      <article
                        id={`sf-kachel-${k.id}`}
                        className={`sf-karte${istAktuell ? " aktuell" : ""}${zeigenAktiv ? " zeigen-modus" : ""}${markiert ? " markiert" : ""}`}
                        onClick={() => {
                          if (!zeigenAktiv) setAktKachelIdx(kIdx);
                        }}
                        onPointerDown={(e) => starteEinkreisen(e, k.id, k.titel)}
                        onPointerMove={(e) => bewegeEinkreisen(e, k.id)}
                        onPointerUp={beendeEinkreisen}
                        onPointerCancel={beendeEinkreisen}
                      >
                        <div className="sf-karte-kopf">
                          <strong>
                            <Text text={k.titel} />
                          </strong>
                          {k.vorlageKey === "merken" ? (
                            <SynapseVerknuepfung
                              inline
                              rechtsLabel="Gehirn"
                              verknuepft={g5Gemerk > 0}
                              ausloeser={g5Gemerk}
                              statusText="Im Gehirn verknüpft"
                            />
                          ) : null}
                        </div>
                        {mitErklaerung && (
                          <p className="sf-text">
                            <Text text={k.erklaerung} />
                          </p>
                        )}
                        {k.vorlageKey === "merken" ? (
                          <div className="sf-stapel">
                            <p className="sf-antwort">
                              <strong>Kern:</strong>{" "}
                              {hatEchtesBrett ? (
                                <Text text={plan?.ziel || lektionTitel} />
                              ) : (
                                <>
                                  <code>θ_B + θ_t = 90° ⇒ tan(θ_B) = n₂ / n₁</code> (Luft → Glas: θ_B ≈ 56,3°, R_p = 0 %).
                                </>
                              )}
                            </p>
                            {plan?.erklaer_auftrag && (
                              <p className="sf-antwort" data-testid="sf-feynman-abschluss">
                                <strong>Feynman-Check:</strong> <Text text={plan.erklaer_auftrag} />
                              </p>
                            )}
                            <div className="sf-aktionen">
                              <button
                                type="button"
                                className="sf-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setG5Gemerk((n) => n + 1);
                                }}
                              >
                                Im Gehirn verknüpfen
                              </button>
                              <button
                                type="button"
                                className="sf-btn primaer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setG5Gemerk((n) => n + 1);
                                  strukturBus.oeffne("mindmap", { kapitelIdx: kapIdx });
                                }}
                              >
                                Übersichts-Whiteboard erstellen →
                              </button>
                            </div>
                          </div>
                        ) : k.vorlageKey === "lektion-starten" ? (
                          <div className="sf-aktionen">
                            <button
                              type="button"
                              className="sf-btn primaer"
                              onClick={(e) => {
                                e.stopPropagation();
                                lektionFenster.oeffne({ cortex: fachLabel });
                              }}
                            >
                              Lektion aus Quellen erstellen …
                            </button>
                            {brettId && (
                              <button
                                type="button"
                                className="sf-btn"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void uebungFrage(brettId, "theorie").catch(() => {});
                                }}
                              >
                                Theorie beim Tutor anfordern
                              </button>
                            )}
                          </div>
                        ) : k.vorlageKey === "laden" ? (
                          <div className="sf-stapel">
                            <p className="sf-muted">{k.erklaerung}</p>
                          </div>
                        ) : k.vorlageKey === "offen" ? (
                          <div className="sf-stapel">
                            <p className="sf-muted">Wird vom Tutor erklärt — drücke Weiter oder frag rechts.</p>
                          </div>
                        ) : k.vorlageKey === "echt" ? (
                          <div className="sf-kachel-box">
                            <EchteBrettKachel el={k.brettEl} tafelZiel={k.tafelZiel} alleElemente={brettStand?.elemente ?? []} />
                          </div>
                        ) : hatEchtesBrett ? null : (
                          <div className="sf-kachel-box">{kachelFuer(k.vorlageKey, k)}</div>
                        )}
                        {markiert && eingekreist && (
                          <svg
                            className="sf-zeigen-svg"
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                          >
                            <path d={pfadAusPunkten(eingekreist.punkte)} />
                          </svg>
                        )}
                      </article>
                      {zeigeInlineTafel && istAktuell && (
                        <div className="sf-inline-tafel" data-testid="sf-inline-tafel">
                          <HansKachelBuehne stand={kachelStand} kontext="tutor" inline />
                        </div>
                      )}
                    </Fragment>
                  );
                })}

                {/* Kacheln, die von der temporären Tafel rechts unten in diese Spalte übernommen wurden */}
                {extras.map((ex, eIdx) => {
                  const gesamtIdx = kap.kacheln.length + eIdx;
                  const istAktuell = gesamtIdx === sicherKachelIdx;
                  return (
                    <Fragment key={ex.id}>
                      <article
                        id={`sf-kachel-${ex.id}`}
                        className={`sf-karte sf-karte-uebernommen${istAktuell ? " aktuell" : ""}`}
                        onClick={() => setAktKachelIdx(gesamtIdx)}
                      >
                        <div className="sf-karte-kopf">
                          <strong>
                            <Text text={ex.titel} />
                          </strong>
                          <span className="sf-badge ok">{ex.quelleHinweis}</span>
                        </div>
                        <div className="sf-kachel-box">{uebernommeneKachelInhalt(ex, g5Gemerk, kapIdx)}</div>
                      </article>
                      {zeigeInlineTafel && istAktuell && (
                        <div className="sf-inline-tafel" data-testid="sf-inline-tafel">
                          <HansKachelBuehne stand={kachelStand} kontext="tutor" inline />
                        </div>
                      )}
                    </Fragment>
                  );
                })}
                {zeigeInlineTafel && alleKacheln.length === 0 && (
                  <div className="sf-inline-tafel" data-testid="sf-inline-tafel">
                    <HansKachelBuehne stand={kachelStand} kontext="tutor" inline />
                  </div>
                )}
              </div>

              {/* Spalten-Wechsel am Fuß (links ↔ rechts) */}
              <div className="sf-kapitel-fuss">
                <button
                  type="button"
                  className="sf-btn"
                  disabled={kapIdx <= 0}
                  title={kapIdx > 0 ? `← ${lektionKapitel[kapIdx - 1].kurz}` : "← Spalte 1"}
                  onClick={() => wechsleKapitel(kapIdx - 1)}
                >
                  <span className="sf-kapitel-fuss-text">
                    ← <Text text={kapIdx > 0 ? lektionKapitel[kapIdx - 1].kurz : "Spalte 1"} />
                  </span>
                </button>
                {!istLetztes ? (
                  <button
                    type="button"
                    className="sf-btn primaer"
                    title={`Weiter nach rechts: ${lektionKapitel[kapIdx + 1].kurz} →`}
                    onClick={() => wechsleKapitel(kapIdx + 1)}
                  >
                    <span className="sf-kapitel-fuss-text">
                      Weiter nach rechts: <Text text={lektionKapitel[kapIdx + 1].kurz} /> →
                    </span>
                  </button>
                ) : (
                  <button
                    type="button"
                    className="sf-btn primaer"
                    onClick={() => strukturBus.oeffne("mindmap", { kapitelIdx: kapIdx })}
                  >
                    <span className="sf-kapitel-fuss-text">Übersichts-Whiteboard erstellen →</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Schmale vertikale Kachel-Punkte-Steuerung am rechten Rand (nur Punkte, ohne Pfeile) */}
          <nav className="sf-kachel-rail" aria-label="Kacheln von oben nach unten wechseln">
            <div className="sf-kachel-rail-punkte">
              {alleKacheln.map((k, idx) => (
                <button
                  key={k.id}
                  type="button"
                  className={`sf-kachel-dot${idx === sicherKachelIdx ? " aktiv" : ""}${idx < sicherKachelIdx ? " fertig" : ""}`}
                  aria-label={`Kachel ${idx + 1}: ${k.titel}`}
                  aria-current={idx === sicherKachelIdx ? "step" : undefined}
                  title={`${idx + 1}. ${k.titel}`}
                  onClick={() => springeZuKachel(idx)}
                />
              ))}
            </div>
          </nav>
        </div>
      </section>
    );
  }

  // modus === "mindmap": Echtes, unendliches, zoom- & bemalbares Lektions-Whiteboard mit allen 5 Spalten in voller Kachelgröße
  if (stand.modus === "mindmap") {
    const lektionItems: WbKachelItem[] = lektionKapitel.map((kap, idx) => {
      const spalteX = idx < 3 ? 40 + idx * 630 : 350 + (idx - 3) * 650;
      const spalteY = idx < 3 ? 40 : 660;
      const extras = stand.uebernommen[idx] ?? [];
      const gesamtKacheln = kap.kacheln.length + extras.length;
      const spaltenTitel =
        extras.length > 0 ? kap.titel.replace(/\(\d+\s+Kacheln\)/, `(${gesamtKacheln} Kacheln)`) : kap.titel;
      const hauptKachel = kap.kacheln.find((c) => c.vorlageKey !== "merken") ?? kap.kacheln[0];
      return {
        id: `lek-sp-${kap.nr}`,
        titel: spaltenTitel,
        untertitel: `${gesamtKacheln} echte Kacheln · Spalte ${kap.nr} / ${lektionKapitel.length}`,
        gruppe: "spalte",
        x: spalteX,
        y: spalteY,
        breite: 490,
        hervorgehoben: idx === stand.kapitelIdx,
        oeffnenLabel: `Spalte ${kap.nr} →`,
        onOeffnen: () => strukturBus.oeffne("lektion", { kapitelIdx: idx }),
        inhalt: (
          <div className="sf-stapel">
            <div className="sf-wb-chips-zeile">
              {kap.kacheln.map((c) => (
                <span key={c.id} className="sf-pille">
                  <Text text={c.titel} />
                </span>
              ))}
              {extras.map((ex) => (
                <span key={ex.id} className="sf-pille sf-pille-uebernommen" title={ex.quelleHinweis}>
                  <Text text={ex.titel} />
                </span>
              ))}
            </div>
            {hauptKachel && hauptKachel.vorlageKey === "echt" ? (
              <div className="sf-kachel-box">
                <EchteBrettKachel el={hauptKachel.brettEl} tafelZiel={hauptKachel.tafelZiel} alleElemente={brettStand?.elemente ?? []} />
              </div>
            ) : (
              !hatEchtesBrett &&
              hauptKachel &&
              hauptKachel.vorlageKey !== "merken" &&
              hauptKachel.vorlageKey !== "laden" &&
              hauptKachel.vorlageKey !== "offen" && (
                <div className="sf-kachel-box">{kachelFuer(hauptKachel.vorlageKey, hauptKachel)}</div>
              )
            )}
            {idx === lektionKapitel.length - 1 && (
              <div className="sf-wb-notiz-box">
                <strong>Merksatz:</strong>{" "}
                <Text
                  text={
                    hatEchtesBrett
                      ? plan?.ziel || lektionTitel
                      : "$\\theta_B + \\theta_t = 90^\\circ \\iff \\tan(\\theta_B) = \\frac{n_2}{n_1}$ · Reflex rein $s$-polarisiert."
                  }
                />
              </div>
            )}
          </div>
        ),
      };
    });

    const lektionKanten: WbKante[] =
      lektionKapitel === LEKTION_KAPITEL
        ? [
            { id: "lk-1-2", von: "lek-sp-1", nach: "lek-sp-2", label: "Geometrie → Polarisation" },
            { id: "lk-2-3", von: "lek-sp-2", nach: "lek-sp-3", label: "Dipol → Herleitung" },
            { id: "lk-3-4", von: "lek-sp-3", nach: "lek-sp-4", label: "Formel → Wellenbild" },
            { id: "lk-4-5", von: "lek-sp-4", nach: "lek-sp-5", label: "Check → Gehirn" },
          ]
        : lektionKapitel.slice(0, -1).map((kap, idx) => ({
            id: `lk-${kap.nr}-${lektionKapitel[idx + 1].nr}`,
            von: `lek-sp-${kap.nr}`,
            nach: `lek-sp-${lektionKapitel[idx + 1].nr}`,
          }));

    return (
      <UebersichtsWhiteboard
        titel={lektionKapitel === LEKTION_KAPITEL ? "Whiteboard · Lektion Optik (Brewster-Winkel)" : `Whiteboard · Lektion ${lektionTitel}`}
        untertitel={`Alle ${lektionKapitel.length} Lektions-Spalten in voller Kachelgröße`}
        modus="mindmap"
        items={lektionItems}
        kanten={lektionKanten}
        brettId={brettId}
        kopfRechts={
          <>
            <SynapseVerknuepfung
              inline
              rechtsLabel="Gehirn"
              verknuepft={g5Gemerk > 0}
              ausloeser={g5Gemerk}
              statusText="Lektion im Gehirn verknüpft"
            />
            <button
              type="button"
              className="sf-btn"
              onClick={() => strukturBus.oeffne("lektion", { kapitelIdx: stand.kapitelIdx })}
            >
              ← Zurück in Lektion
            </button>
            <button
              type="button"
              className="sf-btn"
              onClick={schliesseStruktur}
            >
              × Schließen
            </button>
            <button
              type="button"
              className="sf-btn primaer"
              onClick={() => {
                setG5Gemerk((n) => n + 1);
                abschlussBus.melde({
                  brettId,
                  titel:
                    stand.cortex && !lektionTitel.includes(stand.cortex)
                      ? `${stand.cortex} · ${lektionTitel}`
                      : lektionTitel,
                  cortex: stand.cortex ?? null,
                  art: "lektion",
                  zusammenfassung: `${lektionKapitel.length} Kapitel · ins Gehirn übernehmen`,
                });
                schliesseStruktur();
                geheZu("gehirn");
              }}
            >
              ✓ Abschließen → Gehirn
            </button>
          </>
        }
      />
    );
  }

  // modus === "uebung_mindmap": Echtes, unendliches, zoom- & bemalbares Übungs-Whiteboard in voller Kachelgröße
  // Links: Lösungsplan & echte Theorie-Kacheln · Mitte: Fertiges Lösungsblatt (1a → 1b → 2) · Rechts: Tafel-Graphen & Merken (G5)
  if (stand.modus === "uebung_mindmap") {
    const alleNotizen = uebungAufgaben.flatMap((a) =>
      [...(a.blatt.notizen ?? []), ...(blattNotizen[a.id] ?? [])].map((n) => ({ aufgabe: a.kurz, text: n.text })),
    );
    const uebergaenge: Record<string, string> = hatEchtesBrett
      ? {}
      : {
          "1a": "Übergang 1a → 1b · Umkehrbarkeit: Glas → Luft nutzt direkt θ_t ≈ 33,7° als neuen Einfallswinkel θ'_B.",
          "1b": "Übergang 1b → 2 · Planparallele Glasplatte: Vorderseite (1a) und Rückseite (1b) erfüllen beide R_p = 0.",
        };
    const tafelGraphen = hatEchtesBrett
      ? ([] as const)
      : ([
          {
            id: "wb-graph-rp",
            titel: "Tafel-Graph · Reflexion R_p(θ) & R_s(θ) live",
            meta: "Aus Tafel · Erklärung zu 1a & 2",
            vorlageKey: "funktion-regler",
          },
          {
            id: "wb-graph-pol",
            titel: "Tafel-Vergleich · s- vs. p-Polarisation (Dipol)",
            meta: "Aus Tafel · Warum R_p = 0",
            vorlageKey: "vergleich-zwei-faelle",
          },
        ] as const);

    const uebungItems: WbKachelItem[] = [
      {
        id: "wb-spalte-links",
        titel: "Links · Lösungsplan & Theorie",
        untertitel: "Formel-Anker & echte Theorie-Kacheln (volle Größe)",
        gruppe: "links",
        x: 40,
        y: 40,
        breite: 490,
        oeffnenLabel: "Spalte 1 →",
        onOeffnen: () => strukturBus.oeffne("uebung", { aufgabeIdx: 0 }),
        inhalt: (
          <div className="sf-stapel" data-testid="wb-spalte-links">
            <ol className="sf-wb-plan-schritte">
              {hatEchtesBrett ? (
                uebungAufgaben.map((a, idx) => (
                  <li key={a.id}>
                    <strong>{idx + 1}. {a.kurz}:</strong> <Text text={a.titel} />
                  </li>
                ))
              ) : (
                <>
                  <li>
                    <strong>1. Geometrie prüfen:</strong>{" "}
                    <Text text={"Strahlengang & 90°-Bedingung ($\\theta_B + \\theta_t = 90^\\circ$)"} />
                  </li>
                  <li>
                    <strong>2. Formel anwenden:</strong>{" "}
                    <Text text={"Snellius $\\Rightarrow \\tan(\\theta_B) = n_2 / n_1$ für Aufgabe 1a"} />
                  </li>
                  <li>
                    <strong>3. Übergang nutzen:</strong>{" "}
                    <Text text={"Umkehrbarkeit $\\theta'_B = \\theta_t$ koppelt 1a → 1b → 2"} />
                  </li>
                </>
              )}
            </ol>
            {uebungTheorie.map((k) => (
              <article key={k.id} className="sf-karte sf-wb-kachel">
                <header className="sf-karte-kopf">
                  <strong>
                    <Text text={k.titel} />
                  </strong>
                  <span className={k.badgeArt === "ok" ? "sf-pille sf-pille-ok" : "sf-pille"}>{k.badge}</span>
                </header>
                {k.vorlageKey === "theorie-anfordern" ? (
                  <p className="sf-muted">{k.erklaerung}</p>
                ) : k.vorlageKey === "echt" ? (
                  <div className="sf-kachel-box">
                    <EchteBrettKachel el={k.brettEl} tafelZiel={k.tafelZiel} alleElemente={brettStand?.elemente ?? []} />
                  </div>
                ) : hatEchtesBrett ? null : (
                  <div className="sf-kachel-box">{kachelFuer(k.vorlageKey, k)}</div>
                )}
              </article>
            ))}
          </div>
        ),
      },
      {
        id: "wb-spalte-mitte",
        titel: "Mitte · Übung (Fertiges Lösungsblatt)",
        untertitel: hatEchtesBrett
          ? `${uebungAufgaben.map((a) => a.kurz).join(" · ")} komplett mit Rand-Notizen`
          : "Aufgaben 1a → 1b → 2 komplett mit Übergängen & Rand-Notizen",
        gruppe: "mitte",
        x: 690,
        y: 40,
        breite: 600,
        hervorgehoben: true,
        oeffnenLabel: "Lösungsblatt →",
        onOeffnen: () => strukturBus.oeffne("uebung", { aufgabeIdx: 1 }),
        inhalt: (
          <div className="sf-stapel" data-testid="wb-spalte-mitte">
            {uebungAufgaben.map((aufg, idx) => {
              const blatt = alleZeilenAufgedeckt(aufg.blatt, blattNotizen[aufg.id] ?? []);
              const uebergang = uebergaenge[aufg.id];
              return (
                <div key={aufg.id} className="sf-wb-aufgabe-block">
                  <article className="brett-el brett-loesungsblatt sf-lb-kachel sf-wb-blatt-karte">
                    <div className="sf-lb-kopf-aktionen">
                      <span className="sf-pille sf-pille-ok">{aufg.kurz} · gelöst</span>
                      <button
                        type="button"
                        className="sf-btn"
                        onClick={() => strukturBus.oeffne("uebung", { aufgabeIdx: idx + 1 })}
                      >
                        Bearbeiten →
                      </button>
                    </div>
                    <BlattInhalt
                      blatt={blatt}
                      oeffne={() => strukturBus.oeffne("uebung", { aufgabeIdx: 0 })}
                      notiz={{
                        neu: (zeile, text) => speichereNotizNeu(aufg, zeile, text),
                        aendern: (notizId, text) => speichereNotizAendern(aufg, notizId, text),
                      }}
                    />
                  </article>
                  {uebergang && (
                    <div className="sf-wb-uebergang" role="note">
                      <span>↓</span>
                      <span>{uebergang}</span>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ),
      },
      {
        id: "wb-spalte-rechts",
        titel: "Rechts · Tafel-Graphen & Merken",
        untertitel: "Erklär-Graphen von der Tafel & Merk-Notizen (volle Größe)",
        gruppe: "rechts",
        x: 1450,
        y: 40,
        breite: 490,
        oeffnenLabel: g5Gemerk > 0 ? "✓ Im Gehirn gemerkt" : "Im Gehirn merken",
        onOeffnen: () => setG5Gemerk((n) => n + 1),
        inhalt: (
          <div className="sf-stapel" data-testid="wb-spalte-rechts">
            {tafelGraphen.map((g) => (
              <article key={g.id} className="sf-karte sf-wb-kachel">
                <header className="sf-karte-kopf">
                  <strong>{g.titel}</strong>
                  <span className="sf-meta">{g.meta}</span>
                </header>
                <div className="sf-kachel-box">{kachelFuer(g.vorlageKey)}</div>
              </article>
            ))}
            <article className="sf-karte sf-wb-kachel">
              <header className="sf-karte-kopf">
                <strong>Merksätze &amp; deine Rand-Notizen</strong>
                <span className="sf-pille">{alleNotizen.length || (hatEchtesBrett ? 0 : 2)} Einträge</span>
              </header>
              <ul className="sf-wb-notizen-liste">
                {alleNotizen.length > 0 ? (
                  alleNotizen.map((n, i) => (
                    <li key={`${n.aufgabe}-${i}`}>
                      <strong>{n.aufgabe}:</strong> {n.text}
                    </li>
                  ))
                ) : hatEchtesBrett ? (
                  <li>
                    <strong>Hinweis:</strong> Klicke im Lösungsblatt auf eine Zeile, um eigene Merksätze festzuhalten.
                  </li>
                ) : (
                  <>
                    <li>
                      <strong>Kernaussage:</strong>{" "}
                      <Text text={"Am Brewster-Winkel gilt $\\theta_B + \\theta_t = 90^\\circ$ und $R_p = 0$."} />
                    </li>
                    <li>
                      <strong>Übergang 1a → 1b → 2:</strong>{" "}
                      <Text text={"$\\theta'_B = \\theta_t \\approx 33{,}7^\\circ$ macht jede planparallele Glasplatte beidseitig reflexionsfrei für p-Licht."} />
                    </li>
                  </>
                )}
              </ul>
            </article>
          </div>
        ),
      },
    ];

    const uebungKanten: WbKante[] = [
      { id: "uk-l-m", von: "wb-spalte-links", nach: "wb-spalte-mitte", label: "Theorie → Lösung" },
      { id: "uk-r-m", von: "wb-spalte-rechts", nach: "wb-spalte-mitte", label: "Tafel-Graphen" },
    ];

    return (
      <UebersichtsWhiteboard
        titel={`Übungs-Whiteboard · ${uebungTitel}`}
        untertitel="Links: Lösungsplan · Mitte: Übung · Rechts: Tafel-Graphen & Merken"
        modus="uebung_mindmap"
        items={uebungItems}
        kanten={uebungKanten}
        brettId={brettId}
        kopfRechts={
          <>
            <SynapseVerknuepfung
              inline
              rechtsLabel="Gehirn"
              verknuepft={g5Gemerk > 0}
              ausloeser={g5Gemerk}
              statusText="Übung im Gehirn verknüpft"
            />
            <button
              type="button"
              className="sf-btn"
              onClick={() => strukturBus.oeffne("uebung", { aufgabeIdx: 1 })}
            >
              ← Zurück ins Lösungsblatt
            </button>
            <button
              type="button"
              className="sf-btn"
              onClick={() => void exportierePdf("gesamt", uebungAufgaben[0])}
            >
              {pdfExportiert.gesamt ? "✓ Lösungsblatt-PDF gespeichert" : "↓ Fertiges Lösungsblatt (PDF)"}
            </button>
            {pdfFehler.gesamt && (
              <span className="fehler" role="alert">
                {pdfFehler.gesamt}
              </span>
            )}
            <button
              type="button"
              className="sf-btn primaer"
              onClick={() => {
                setG5Gemerk((n) => n + 1);
                abschlussBus.melde({
                  brettId,
                  titel:
                    stand.cortex && !uebungTitel.includes(stand.cortex)
                      ? `${stand.cortex} · ${uebungTitel}`
                      : uebungTitel,
                  cortex: stand.cortex ?? null,
                  art: "uebung",
                  zusammenfassung: `${uebungAufgaben.length} Aufgaben · ins Gehirn übernehmen`,
                });
                schliesseStruktur();
                geheZu("gehirn");
              }}
            >
              ✓ Abschließen → Gehirn
            </button>
          </>
        }
      />
    );
  }

  // modus === "uebung": Spalte 1 = Theorie (nur wenn gewählt/vorhanden), Spalte 2 = Lösungsblatt (Aufgabe 1a–2, Stufe für Stufe)
  const istTheorieSpalte = hatTheorie && stand.aufgabeIdx === 0;
  const uebKacheln = istTheorieSpalte
    ? uebungTheorie.map((k) => ({ id: k.id, titel: k.titel, fertig: false }))
    : uebungAufgaben.map((a) => ({
        id: a.id,
        titel: a.kurz,
        fertig: istBlattOffen(a),
      }));
  const sicherUebIdx = Math.max(0, Math.min(uebKacheln.length - 1, aktKachelIdx));

  function springeZuUebKachel(idx: number) {
    const begrenzt = Math.max(0, Math.min(uebKacheln.length - 1, idx));
    setAktKachelIdx(begrenzt);
    const ziel = uebKacheln[begrenzt];
    if (ziel) {
      scrolleZuElement(`sf-ueb-${ziel.id}`, true);
    }
  }

  const aufgabeKurzListe = uebungAufgaben.map((a) => a.kurz.replace(/^Aufgabe\s+/i, "")).join(" · ");
  const aufgabeSpanne =
    uebungAufgaben.length > 1
      ? `${uebungAufgaben[0].kurz.replace(/^Aufgabe\s+/i, "")}–${uebungAufgaben[uebungAufgaben.length - 1].kurz.replace(/^Aufgabe\s+/i, "")}`
      : uebungAufgaben[0]?.kurz.replace(/^Aufgabe\s+/i, "") ?? "";

  return (
    <section className="sf-seite sf-spalte" data-testid="struktur-flaeche" data-modus="uebung" aria-label="Strukturierte Übung">
      {hatEchtesBrett && <ProbeLaeufer beiAntwort={() => ladeRef.current?.()} />}
      {/* Oben die Spalten (1 · Theorie nur wenn gewählt/vorhanden + Lösungsblatt) + Werkzeuge wie in der Lektion */}
      <header className="sf-kopf">
        <div className="sf-kopf-links">
          <span className="sf-kopf-titel" title={`Übung · ${uebungKopfTitel}`}>
            Übung · {uebungKopfTitel}
          </span>

          <nav className="sf-spalten-leiste" aria-label="Übungs-Spalten">
            {hatTheorie && (
              <button
                type="button"
                className={`sf-tab${istTheorieSpalte ? " aktiv" : " fertig"}`}
                aria-current={istTheorieSpalte ? "step" : undefined}
                title="Spalte 1: Theorie (wie in der Lektion)"
                onClick={() => strukturBus.setzeAufgabe(0)}
              >
                1 · Theorie
              </button>
            )}
            <button
              type="button"
              className={`sf-tab${!istTheorieSpalte ? " aktiv" : ""}`}
              aria-current={!istTheorieSpalte ? "step" : undefined}
              title={`Spalte ${hatTheorie ? "2" : "1"}: Lösungsblatt (${aufgabeKurzListe} — Stufe für Stufe)`}
              onClick={() => strukturBus.setzeAufgabe(1)}
            >
              {hatTheorie ? "2 · Lösungsblatt" : "Lösungsblatt"}
            </button>
          </nav>
        </div>

        <div className="sf-kopf-rechts">
          <button
            type="button"
            className={`sf-btn${zeigenAktiv ? " aktiv" : ""}`}
            aria-pressed={zeigenAktiv}
            title="Zeigen (Einkreisen): Ziehe auf einer Kachel oder Lösung einen Kreis um eine Formel"
            onClick={() => {
              setZeigenAktiv((v) => !v);
              if (zeigenAktiv) setEingekreist(null);
            }}
          >
            ◎ Zeigen
          </button>

          <button
            type="button"
            className="sf-btn"
            title="Pausiert die Übung genau hier und öffnet die passende Lektion — 1 Klick bringt dich zurück"
            onClick={() => strukturBus.wechsleMitRuecksprung("lektion", { kapitelIdx: 0 })}
          >
            ↳ Lektion einschieben
          </button>

          <button
            type="button"
            className="sf-btn"
            title="Öffnet erst das Übungs-Whiteboard (fertige Datei, Übergänge, Merken-Kacheln & Notizen) vor dem Gehirn"
            onClick={() => strukturBus.oeffne("uebung_mindmap", { aufgabeIdx: stand.aufgabeIdx })}
          >
            Übersichts-Whiteboard
          </button>

          {zoomMenue}

          <button
            type="button"
            className="sf-icon-btn"
            aria-label="Übung schließen"
            title="Übung schließen und zurück zum Tutor-Start"
            onClick={schliesseStruktur}
          >
            ×
          </button>
        </div>
      </header>

      {eingekreist && (
        <div className="sf-zeigen-balken" role="status">
          <span>
            <strong>◎ Eingekreist:</strong> {eingekreist.titel} — der Tutor sieht genau diese Stelle und kann sie auf
            der Tafel rechts erklären.
          </span>
          <button type="button" className="sf-mini" onClick={() => setEingekreist(null)} aria-label="Markierung entfernen">
            ×
          </button>
        </div>
      )}

      {skriptHinweis && (
        <div className="sf-zeigen-balken" role="status">
          <span>
            <strong>Skriptum-Verweis:</strong> {skriptHinweis}
          </span>
          <div className="sf-aktionen">
            <button
              type="button"
              className="sf-btn"
              onClick={() => {
                setSkriptHinweis(null);
                strukturBus.setzeAufgabe(0);
              }}
            >
              In Theorie-Spalte öffnen
            </button>
            <button type="button" className="sf-mini" onClick={() => setSkriptHinweis(null)} aria-label="Hinweis schließen">
              ×
            </button>
          </div>
        </div>
      )}

      {weiterFehler && (
        <div className="sf-zeigen-balken" role="alert">
          <span>{weiterFehler}</span>
          <button type="button" className="sf-mini" onClick={() => setWeiterFehler(null)} aria-label="Fehlermeldung schließen">
            ×
          </button>
        </div>
      )}

      {/* Voller Fokus auf die aktive Spalte + vertikale Punkte-Leiste am rechten Rand */}
      <div className="sf-lektion-buehne">
        <div
          ref={koerperRef}
          className="sf-koerper"
          onWheel={beiZoomRad}
          onScroll={() => beiKachelScroll(uebKacheln.map((k) => `sf-ueb-${k.id}`))}
        >
          <div className="sf-kapitel-fokus" style={{ zoom: `${zoomPct}%` }}>
            {istTheorieSpalte ? (
              <>
                <div className="sf-kapitel-kopf">
                  <strong>Spalte 1 · Theorie (wie in der Lektion · vor &amp; während dem Rechnen)</strong>
                  <span className="sf-meta">
                    Spalte 1 / 2 · Kachel {sicherUebIdx + 1} / {uebungTheorie.length}
                  </span>
                </div>

                <div className="sf-kacheln-vertikal">
                  {uebungTheorie.map((k, kIdx) => {
                    const markiert = eingekreist?.kachelId === k.id;
                    const istAktuell = kIdx === sicherUebIdx;
                    const istHervorgehoben = hervorgehobeneTheorieId === k.id;
                    return (
                      <article
                        key={k.id}
                        id={`sf-ueb-${k.id}`}
                        className={`sf-karte${istAktuell ? " aktuell" : ""}${istHervorgehoben ? " hervorgehoben" : ""}${zeigenAktiv ? " zeigen-modus" : ""}${markiert ? " markiert" : ""}`}
                        onClick={() => {
                          if (!zeigenAktiv) setAktKachelIdx(kIdx);
                        }}
                        onPointerDown={(e) => starteEinkreisen(e, k.id, k.titel)}
                        onPointerMove={(e) => bewegeEinkreisen(e, k.id)}
                        onPointerUp={beendeEinkreisen}
                        onPointerCancel={beendeEinkreisen}
                      >
                        <div className="sf-karte-kopf">
                          <div className="sf-aktionen">
                            <strong>
                              <Text text={k.titel} />
                            </strong>
                            <span className={`sf-badge ${k.badgeArt}`}>{k.badge}</span>
                          </div>
                        </div>
                        {zeigeKachelErklaerung(k.titel, k.erklaerung) && (
                          <p className="sf-text">
                            <Text text={k.erklaerung} />
                          </p>
                        )}
                        {k.vorlageKey === "theorie-anfordern" ? (
                          <div className="sf-aktionen">
                            {brettId && (
                              <button
                                type="button"
                                className="sf-btn primaer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  void uebungFrage(brettId, "theorie").catch(() => {});
                                }}
                              >
                                Theorie beim Tutor anfordern
                              </button>
                            )}
                          </div>
                        ) : k.vorlageKey === "echt" ? (
                          <div className="sf-kachel-box">
                            <EchteBrettKachel el={k.brettEl} tafelZiel={k.tafelZiel} alleElemente={brettStand?.elemente ?? []} />
                          </div>
                        ) : hatEchtesBrett ? null : (
                          <div className="sf-kachel-box">{kachelFuer(k.vorlageKey, k)}</div>
                        )}
                        {markiert && eingekreist && (
                          <svg
                            className="sf-zeigen-svg"
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                          >
                            <path d={pfadAusPunkten(eingekreist.punkte)} />
                          </svg>
                        )}
                      </article>
                    );
                  })}
                </div>

                <div className="sf-kapitel-fuss">
                  <span className="sf-meta">Theorie sitzt? Weiter nach rechts zum Lösungsblatt.</span>
                  <button
                    type="button"
                    className="sf-btn primaer"
                    onClick={() => strukturBus.setzeAufgabe(1)}
                  >
                    Weiter nach rechts: 2 · Lösungsblatt{aufgabeSpanne ? ` (${aufgabeSpanne})` : ""} →
                  </button>
                </div>
              </>
            ) : (
              <>
                <div className="sf-kapitel-kopf">
                  <strong>
                    {hatTheorie ? "Spalte 2 · Lösungsblatt" : "Lösungsblatt"} ({aufgabeSpanne ? `Aufgabe ${aufgabeSpanne} · ` : ""}öffnet sich Stufe für Stufe)
                  </strong>
                  <span className="sf-meta">
                    {hatTheorie ? "Spalte 2 / 2 · " : ""}{uebungAufgaben[sicherUebIdx]?.kurz ?? uebungTitel} ({sicherUebIdx + 1} /{" "}
                    {uebungAufgaben.length})
                  </span>
                </div>

                <div className="sf-kacheln-vertikal">
                  {uebungAufgaben.map((aufg, aIdx) => {
                    const stufe = offeneStufen[aufg.id] ?? 0;
                    const aktHilfe = hilfeIndex[aufg.id] ?? 0;
                    const extraNotizen = blattNotizen[aufg.id] ?? [];
                    const fadingAktiv = istFadingAktiv(aufg);
                    const fadingZeilen = fadingOffen[aufg.id];
                    const anzeigeBasis: Loesungsblatt = {
                      ...aufg.blatt,
                      notizen: [...(aufg.blatt.notizen ?? []), ...extraNotizen],
                    };
                    const { blatt: anzeigeBlatt, naechste } = fadingAktiv
                      ? {
                          blatt: anzeigeBasis,
                          naechste:
                            blattRueckwaertsAusblenden(anzeigeBasis, ausblendStufe!, fadingZeilen)
                              .abschnitte.flatMap((a) => a.zeilen)
                              .find((z) => z.verdeckt) ?? null,
                        }
                      : blattMitStufe(aufg.blatt, stufe, extraNotizen, Boolean(aufg.vaultBlattId));
                    const markiert = eingekreist?.kachelId === aufg.id;
                    const istAktuell = aIdx === sicherUebIdx;
                    const komplettOffen = naechste === null;
                    const deckeNaechsteAuf = (zeile?: BlattZeile) => {
                      if (aufg.vaultBlattId) {
                        // #1850: real Vault sheets trust the backend `verdeckt` flags alone (no local override across subtasks).
                        void loesungsblattAufdecken(aufg.vaultBlattId, aufg.aufgabeName)
                          .then((neu) => aktualisiereVaultBlatt(aufg.vaultBlattId!, neu))
                          .catch(() => {});
                        return;
                      }
                      if (fadingAktiv) {
                        const ziel = zeile ?? naechste;
                        if (!ziel) return;
                        setFadingOffen((p) => {
                          const neu = new Set(p[aufg.id]);
                          neu.add(ziel.id);
                          return { ...p, [aufg.id]: neu };
                        });
                        return;
                      }
                      if (!naechste) return;
                      // Without a Vault sheet this reveals locally only: planWeiter would advance the real plan past this task.
                      const naechsteStufe = naechste.schicht ? SCHICHT_STUFE[naechste.schicht] : stufe + 1;
                      setOffeneStufen((p) => ({ ...p, [aufg.id]: Math.max(stufe + 1, naechsteStufe) }));
                    };

                    return (
                      <article
                        key={aufg.id}
                        id={`sf-ueb-${aufg.id}`}
                        data-testid={`uebung-loesungsblatt-${aufg.id}`}
                        className={`brett-el brett-loesungsblatt sf-lb-kachel${istAktuell ? " aktuell" : ""}${zeigenAktiv ? " zeigen-modus" : ""}${markiert ? " markiert" : ""}`}
                        onClick={() => {
                          if (!zeigenAktiv) setAktKachelIdx(aIdx);
                        }}
                        onPointerDown={(e) => starteEinkreisen(e, aufg.id, aufg.titel)}
                        onPointerMove={(e) => bewegeEinkreisen(e, aufg.id)}
                        onPointerUp={beendeEinkreisen}
                        onPointerCancel={beendeEinkreisen}
                      >
                        {/* Kopfzeile der Lösungsblatt-Kachel: Angabe + PDF */}
                        <div className="sf-lb-kopf-aktionen" onPointerDown={(e) => e.stopPropagation()}>
                          {komplettOffen && (!fadingAktiv || ausblendStufe !== "voll_beispiel") && (
                            <span className="sf-badge ok">✓ Aufgedeckt</span>
                          )}
                          <button
                            type="button"
                            className="sf-btn"
                            title="Als PDF (A4) neben das Übungsblatt speichern"
                            onClick={(e) => {
                              e.stopPropagation();
                              void exportierePdf(aufg.id, aufg);
                            }}
                          >
                            {pdfExportiert[aufg.id] ? "✓ PDF" : "↓ PDF"}
                          </button>
                        </div>
                        {pdfFehler[aufg.id] && (
                          <p className="fehler" role="alert">
                            {pdfFehler[aufg.id]}
                          </p>
                        )}

                        <div className="lb-angabe">
                          <h2 className="lb-titel">
                            <Text text={aufg.titel} />
                          </h2>
                          {aufg.ausschnitt ? (
                            <UebungPdfAusschnitt ausschnitt={aufg.ausschnitt} ersatz={aufg.angabe} />
                          ) : (
                            <div className="lb-angabe-text">
                              <p>
                                <Text text={aufg.angabe} />
                              </p>
                            </div>
                          )}
                        </div>

                        {/* Echter Brainfog Loesungsblatt-Inhalt (Gegeben, Gesucht, verdeckte Balken → Stufe für Stufe) */}
                        <BlattInhalt
                          blatt={anzeigeBlatt}
                          ohneTitel
                          ausblendStufe={fadingAktiv ? ausblendStufe : undefined}
                          aufgedeckteZeilen={fadingAktiv ? fadingZeilen : undefined}
                          oeffne={(skript) =>
                            setSkriptHinweis(`${skript.quelle}, S. ${skript.seite} — direkt in der Theorie-Spalte nachschlagbar.`)
                          }
                          onAufdecken={deckeNaechsteAuf}
                          notiz={{
                            neu: (zeile, text) => speichereNotizNeu(aufg, zeile, text),
                            aendern: (notizId, text) => speichereNotizAendern(aufg, notizId, text),
                          }}
                        />

                        {aktHilfe > 0 && (
                          <div className="sf-lb-hilfe-box" onPointerDown={(e) => e.stopPropagation()}>
                            <div className="sf-karte-kopf">
                              <strong>Hilfe {aktHilfe} / 3</strong>
                              <button
                                type="button"
                                className="sf-mini"
                                aria-label="Hilfe schließen"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setHilfeIndex((p) => ({ ...p, [aufg.id]: 0 }));
                                }}
                              >
                                ×
                              </button>
                            </div>
                            <p className="sf-text">
                              <Text text={aufg.hilfen[aktHilfe - 1]} />
                            </p>
                          </div>
                        )}

                        {/* Fußleiste direkt am Lösungsblatt: Ansatz sagen · Hilfe · Nächste Stufe aufdecken · Theorie · Zeitdruck */}
                        <div className="lb-uebung sf-lb-fuss" onPointerDown={(e) => e.stopPropagation()}>
                          <div className="sf-aktionen">
                            <button
                              type="button"
                              className="sf-btn primaer"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (brettId && ansatz?.lesen) {
                                  void planWeiter(brettId).catch(() => {});
                                }
                                window.clearTimeout(ansatzHinweisTimer.current);
                                if (fokussiereTutorFeld({ hinweis: "Sprich oder schreib deinen Ansatz …" })) {
                                  setAnsatzHinweis(null);
                                } else {
                                  const meldung = "Tutor-Eingabefeld gerade nicht sichtbar – öffne den Tutor mit Alt+T.";
                                  setAnsatzHinweis(meldung);
                                  ansatzHinweisTimer.current = window.setTimeout(
                                    () => setAnsatzHinweis((jetzt) => (jetzt === meldung ? null : jetzt)),
                                    4000,
                                  );
                                }
                              }}
                            >
                              Ansatz sagen
                            </button>
                            <button
                              type="button"
                              className="sf-btn"
                              title="Gibt den nächsten Impuls, ohne die ganze Lösung zu verraten"
                              onClick={(e) => {
                                e.stopPropagation();
                                const naechsteHilfe = Math.min(3, (hilfeIndex[aufg.id] ?? 0) + 1);
                                if (brettId) {
                                  void uebungFrage(brettId, { stufe: naechsteHilfe }).catch(() => {});
                                }
                                setHilfeIndex((p) => ({ ...p, [aufg.id]: naechsteHilfe }));
                              }}
                            >
                              Hilfe {aktHilfe > 0 ? `(${aktHilfe}/3)` : ""}
                            </button>
                            <button
                              type="button"
                              className="sf-btn"
                              title="Zurück in Spalte 1 · Theorie springen"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (brettId) {
                                  void uebungFrage(brettId, "theorie").catch(() => {});
                                }
                                if (hatTheorie) strukturBus.setzeAufgabe(0);
                              }}
                            >
                              Theorie
                            </button>
                            {!komplettOffen && (
                              <button
                                type="button"
                                className="sf-btn"
                                title="Deckt die gesamte Lösung dieser Aufgabe sofort auf"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  if (aufg.vaultBlattId) {
                                    // #1850: for real Vault sheets, never override `verdeckt` locally; sync from backend.
                                    if (brettId) {
                                      void uebungFrage(brettId, "zeitdruck")
                                        .catch(() => false)
                                        .finally(() => {
                                          void loesungsblattLesen(aufg.vaultBlattId!)
                                            .then((neu) => aktualisiereVaultBlatt(aufg.vaultBlattId!, neu))
                                            .catch(() => {});
                                        });
                                    }
                                    return;
                                  }
                                  if (brettId) {
                                    void uebungFrage(brettId, "zeitdruck").catch(() => {});
                                  }
                                  if (fadingAktiv) {
                                    const alleIds = aufg.blatt.abschnitte
                                      .filter((a) => a.art === "schritt")
                                      .flatMap((a) => a.zeilen.map((z) => z.id));
                                    setFadingOffen((p) => ({ ...p, [aufg.id]: new Set(alleIds) }));
                                    return;
                                  }
                                  setOffeneStufen((p) => ({ ...p, [aufg.id]: 3 }));
                                }}
                              >
                                Zeitdruck
                              </button>
                            )}
                          </div>
                          {ansatzHinweis && (
                            <p className="sf-text gedaempft" role="status" data-testid="ansatz-hinweis">
                              {ansatzHinweis}
                            </p>
                          )}

                          {naechste ? (
                            <button
                              type="button"
                              className="lb-aufdecken sf-lb-aufdecken"
                              title="Deckt die nächste Stufe der Lösung auf (Ansatz → Zwischenschritt → Ergebnis)"
                              onClick={(e) => {
                                e.stopPropagation();
                                deckeNaechsteAuf();
                              }}
                            >
                              Nächste Stufe aufdecken ({SCHICHT_LABEL[naechste.schicht ?? "zwischen"]})
                            </button>
                          ) : (
                            <div className="sf-aktionen">
                              {aIdx + 1 < uebungAufgaben.length ? (
                                <button
                                  type="button"
                                  className="sf-btn primaer"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    springeZuUebKachel(aIdx + 1);
                                  }}
                                >
                                  Weiter zu {uebungAufgaben[aIdx + 1].kurz} ↓
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  className="sf-btn primaer"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    strukturBus.oeffne("uebung_mindmap", { aufgabeIdx: stand.aufgabeIdx });
                                  }}
                                >
                                  ✓ Alle Aufgaben durch → Übersichts-Whiteboard →
                                </button>
                              )}
                            </div>
                          )}
                        </div>

                        {markiert && eingekreist && (
                          <svg
                            className="sf-zeigen-svg"
                            viewBox="0 0 100 100"
                            preserveAspectRatio="none"
                            aria-hidden="true"
                          >
                            <path d={pfadAusPunkten(eingekreist.punkte)} />
                          </svg>
                        )}
                      </article>
                    );
                  })}
                </div>

                <div className="sf-kapitel-fuss">
                  {hatTheorie && (
                    <button
                      type="button"
                      className="sf-btn"
                      onClick={() => strukturBus.setzeAufgabe(0)}
                    >
                      ← 1 · Theorie
                    </button>
                  )}
                  <button
                    type="button"
                    className="sf-btn primaer"
                    onClick={() => strukturBus.oeffne("uebung_mindmap", { aufgabeIdx: stand.aufgabeIdx })}
                  >
                    Übersichts-Whiteboard erstellen →
                  </button>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Vertikale Punkte-Steuerung am rechten Rand (Theorie-Kacheln in Spalte 1 · Aufgaben 1a–2 in Spalte 2) */}
        <nav
          className="sf-kachel-rail"
          aria-label={istTheorieSpalte ? "Theorie-Kacheln wechseln" : "Aufgaben auf dem Lösungsblatt wechseln"}
        >
          <div className="sf-kachel-rail-punkte">
            {uebKacheln.map((k, idx) => (
              <button
                key={k.id}
                type="button"
                className={`sf-kachel-dot${idx === sicherUebIdx ? " aktiv" : ""}${k.fertig || idx < sicherUebIdx ? " fertig" : ""}`}
                aria-label={`${idx + 1}. ${k.titel}`}
                aria-current={idx === sicherUebIdx ? "step" : undefined}
                title={`${idx + 1}. ${k.titel}`}
                onClick={() => springeZuUebKachel(idx)}
              />
            ))}
          </div>
        </nav>
      </div>
    </section>
  );
}
