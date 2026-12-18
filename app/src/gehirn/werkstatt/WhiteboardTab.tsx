import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { VORLAGEN_KATALOG } from "./daten";

type ZielTab = "assembler" | "playbook" | "vorlagen" | "reflector" | "ab";
type KnotenStatus = "Im Code" | "Teilweise" | "Im Plan";
type AkzentTon = "x1" | "ok" | "x5" | "x2" | "x3" | "due" | "accent";
type CortexId = "g1" | "g2" | "g3" | "g4" | "g5" | "g6";

interface BefehlZeile {
  schritt: string;
  wer: string;
  befehl: string;
  ziel: string;
  wirkung: string;
  status: KnotenStatus;
}

interface KnotenDetail {
  id: string;
  kuerzel?: string;
  cortexFarbe?: CortexId;
  modellHinweis?: string;
  gruppe: string;
  titel: string;
  untertitel: string;
  status: KnotenStatus;
  erklaerung: string;
  datei: string;
  datenstruktur: string;
  befehle: BefehlZeile[];
  zielTab?: ZielTab;
  zielLabel?: string;
}

interface BoxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface FlowKante {
  id: string;
  pfad: string;
  ton: AkzentTon;
  mitPfeil?: boolean;
  label?: string;
  labelOverride?: Record<string, string>;
  labelX?: number;
  labelY?: number;
}

interface FlowSzenario {
  id: string;
  titel: string;
  akteur: string;
  beschreibung: string;
  aktiveKnoten: string[];
  aktiveKanten: string[];
  startHinweis?: string;
  assemblerHinweis?: string;
}

const WORLD_W = 1520;
const WORLD_H = 820;
const ZOOM_MIN = 0.45;
const ZOOM_MAX = 1.6;

const RECTS = {
  start: { x: 32, y: 36, w: 308, h: 164 },
  gedaechtnisse: { x: 32, y: 224, w: 308, h: 332 },
  assembler: { x: 436, y: 160, w: 268, h: 192 },
  tutor: { x: 844, y: 132, w: 296, h: 236 },
  sandbox: { x: 844, y: 420, w: 296, h: 132 },
  zug: { x: 1236, y: 276, w: 252, h: 224 },
  deinOk: { x: 368, y: 636, w: 252, h: 152 },
  curator: { x: 740, y: 636, w: 308, h: 152 },
  reflector: { x: 1172, y: 636, w: 316, h: 152 },
} as const satisfies Record<string, BoxRect>;

const G_INDEX: Record<CortexId, number> = {
  g1: 0,
  g2: 1,
  g3: 2,
  g4: 3,
  g5: 4,
  g6: 5,
};

const KNOTEN_TON: Record<string, AkzentTon> = {
  start: "x1",
  g1: "ok",
  g2: "ok",
  g3: "ok",
  g4: "ok",
  g5: "ok",
  g6: "ok",
  assembler: "x1",
  tutor: "x5",
  sandbox: "x2",
  zug: "ok",
  reflector: "due",
  curator: "x3",
  "dein-ok": "due",
};

function boxRectFuerId(id: string): BoxRect {
  if (id === "dein-ok") return RECTS.deinOk;
  if (id in RECTS) return RECTS[id as keyof typeof RECTS];
  if (id in G_INDEX) {
    const idx = G_INDEX[id as CortexId];
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const g = RECTS.gedaechtnisse;
    const padX = 13;
    const headerH = 38;
    const gap = 7;
    const cellW = (g.w - padX * 2 - gap) / 2;
    const cellH = (g.h - headerH - 13 - gap * 2) / 3;
    return {
      x: g.x + padX + col * (cellW + gap),
      y: g.y + headerH + row * (cellH + gap),
      w: cellW,
      h: cellH,
    };
  }
  return RECTS.assembler;
}

const BUS_LINKS_X = 382;
const BUS_CURATOR_X = 680;
const KORRIDOR_G5_Y = 576;
const KORRIDOR_AUTO_Y = 610;

const TON_VAR: Record<AkzentTon, string> = {
  x1: "var(--x1)",
  ok: "var(--ok)",
  x5: "var(--x5)",
  x2: "var(--x2)",
  x3: "var(--x3)",
  due: "var(--due)",
  accent: "var(--accent)",
};

function kantenPfad(punkte: readonly [number, number][]): string {
  return punkte.map(([x, y], i) => `${i === 0 ? "M" : "L"} ${x} ${y}`).join(" ");
}

const KANTEN: readonly FlowKante[] = [
  {
    id: "e-start-bus",
    pfad: kantenPfad([
      [RECTS.start.x + RECTS.start.w, RECTS.start.y + RECTS.start.h / 2],
      [BUS_LINKS_X, RECTS.start.y + RECTS.start.h / 2],
      [BUS_LINKS_X, RECTS.assembler.y + RECTS.assembler.h / 2],
    ]),
    ton: "x1",
  },
  {
    id: "e-mem-bus",
    pfad: kantenPfad([
      [RECTS.gedaechtnisse.x + RECTS.gedaechtnisse.w, RECTS.gedaechtnisse.y + RECTS.gedaechtnisse.h / 2],
      [BUS_LINKS_X, RECTS.gedaechtnisse.y + RECTS.gedaechtnisse.h / 2],
      [BUS_LINKS_X, RECTS.assembler.y + RECTS.assembler.h / 2],
    ]),
    ton: "ok",
  },
  {
    id: "e-bus-asm",
    pfad: kantenPfad([
      [BUS_LINKS_X, RECTS.assembler.y + RECTS.assembler.h / 2],
      [RECTS.assembler.x, RECTS.assembler.y + RECTS.assembler.h / 2],
    ]),
    ton: "x1",
    mitPfeil: true,
  },
  {
    id: "e-asm-tutor",
    pfad: kantenPfad([
      [RECTS.assembler.x + RECTS.assembler.w, RECTS.assembler.y + RECTS.assembler.h / 2],
      [RECTS.tutor.x, RECTS.assembler.y + RECTS.assembler.h / 2],
    ]),
    ton: "x1",
    mitPfeil: true,
    label: "< 3.000 Token",
    labelOverride: {
      "auto-optik": "Sweller: normal",
      "auto-ana3": "Sweller: stark geführt",
      knapp: "Kompakt · Skript",
    },
    labelX: 774,
    labelY: 232,
  },
  {
    id: "e-tutor-sandbox",
    pfad: kantenPfad([
      [RECTS.tutor.x + RECTS.tutor.w / 2, RECTS.tutor.y + RECTS.tutor.h],
      [RECTS.sandbox.x + RECTS.sandbox.w / 2, RECTS.sandbox.y],
    ]),
    ton: "x5",
    mitPfeil: true,
    label: "erklaer_bauen",
    labelX: 992,
    labelY: 394,
  },
  {
    id: "e-tutor-zug",
    pfad: kantenPfad([
      [RECTS.tutor.x + RECTS.tutor.w, 316],
      [RECTS.zug.x, 316],
    ]),
    ton: "x5",
    mitPfeil: true,
    label: "Schritt 5",
    labelX: 1188,
    labelY: 294,
  },
  {
    id: "e-sandbox-zug",
    pfad: kantenPfad([
      [RECTS.sandbox.x + RECTS.sandbox.w, 464],
      [RECTS.zug.x, 464],
    ]),
    ton: "x2",
    mitPfeil: true,
    label: "wb_probe",
    labelX: 1188,
    labelY: 442,
  },
  {
    id: "e-zug-g5",
    pfad: kantenPfad([
      [1310, RECTS.zug.y + RECTS.zug.h],
      [1310, KORRIDOR_G5_Y],
      [272, KORRIDOR_G5_Y],
      [272, RECTS.gedaechtnisse.y + RECTS.gedaechtnisse.h],
    ]),
    ton: "ok",
    mitPfeil: true,
    label: "wb_interaktion → G5",
    labelX: 774,
    labelY: KORRIDOR_G5_Y,
  },
  {
    id: "e-zug-ref",
    pfad: kantenPfad([
      [1410, RECTS.zug.y + RECTS.zug.h],
      [1410, RECTS.reflector.y],
    ]),
    ton: "due",
    mitPfeil: true,
    label: "Nach Abschluss",
    labelX: 1410,
    labelY: 568,
  },
  {
    id: "e-ref-cur",
    pfad: kantenPfad([
      [RECTS.reflector.x, RECTS.reflector.y + RECTS.reflector.h / 2],
      [RECTS.curator.x + RECTS.curator.w, RECTS.curator.y + RECTS.curator.h / 2],
    ]),
    ton: "x3",
    mitPfeil: true,
    label: "Befunde",
    labelX: 1110,
    labelY: 686,
  },
  {
    id: "e-cur-bus",
    pfad: kantenPfad([
      [RECTS.curator.x, RECTS.curator.y + RECTS.curator.h / 2],
      [BUS_CURATOR_X, RECTS.curator.y + RECTS.curator.h / 2],
    ]),
    ton: "x3",
  },
  {
    id: "e-cur-auto",
    pfad: kantenPfad([
      [BUS_CURATOR_X, RECTS.curator.y + RECTS.curator.h / 2],
      [BUS_CURATOR_X, KORRIDOR_AUTO_Y],
      [180, KORRIDOR_AUTO_Y],
      [180, RECTS.gedaechtnisse.y + RECTS.gedaechtnisse.h],
    ]),
    ton: "ok",
    mitPfeil: true,
    label: "Auto · G3–G5 (+ Undo)",
    labelX: 460,
    labelY: KORRIDOR_AUTO_Y,
  },
  {
    id: "e-cur-ok",
    pfad: kantenPfad([
      [BUS_CURATOR_X, RECTS.curator.y + RECTS.curator.h / 2],
      [RECTS.deinOk.x + RECTS.deinOk.w, RECTS.deinOk.y + RECTS.deinOk.h / 2],
    ]),
    ton: "due",
    mitPfeil: true,
    label: "OK nötig",
    labelX: 680,
    labelY: 740,
  },
  {
    id: "e-ok-mem",
    pfad: kantenPfad([
      [RECTS.deinOk.x, RECTS.deinOk.y + RECTS.deinOk.h / 2],
      [88, RECTS.deinOk.y + RECTS.deinOk.h / 2],
      [88, RECTS.gedaechtnisse.y + RECTS.gedaechtnisse.h],
    ]),
    ton: "due",
    mitPfeil: true,
    label: "G1 / G2 nur mit OK 🔒",
    labelX: 228,
    labelY: 712,
  },
];

const KNOTEN_DETAILS: Record<string, KnotenDetail> = {
  start: {
    id: "start",
    gruppe: "Spalte 1 · Eingang",
    modellHinweis: "Modellwahl pro Sitzung (Sonnet / Opus / Gemini Pro)",
    titel: "1a. Du & Einstellungen",
    untertitel: "Tiefe: Auto / Knapp · Skript: Auto / Genau · Modellwahl · Lektion / Frage / PDF",
    status: "Im Plan",
    erklaerung:
      "Hier startet jeder Durchlauf inkl. deiner Modellwahl (z. B. Claude Sonnet / Opus oder Gemini Pro). Standard ist Auto — ein manueller Override (z. B. ‚Knapp & Genau Skriptum‘) gilt nur für diese eine Sitzung und verändert weder G1 (Gold-Kern) noch G3/G5.",
    datei: "app/src/brett/lektion.ts + Einstellungen",
    datenstruktur: "{ fach, thema, modus, modell_id, tiefe: 'auto'|'knapp'|..., skriptum: 'auto'|'genau'|... }",
    befehle: [
      {
        schritt: "Start",
        wer: "Du → App",
        befehl: "lektion_starten(thema, modell_id, tiefe, skriptum)",
        ziel: "Rust-Assembler",
        wirkung: "Übergibt deinen Auftrag inkl. Modellwahl deterministisch an den Rust-Kern (noch kein LLM-Aufruf).",
        status: "Im Plan",
      },
    ],
    zielTab: "assembler",
    zielLabel: "Im Live-Assembler testen",
  },
  g1: {
    id: "g1",
    kuerzel: "G1",
    cortexFarbe: "g1",
    gruppe: "Spalte 1 · 6 Gedächtnisse",
    titel: "G1 Gold-Kern 🔒 (fest · Repo)",
    untertitel: "5-Fragen-Kern, Hilfeleiter & Schritt-5-Regeln",
    status: "Teilweise",
    erklaerung:
      "Unveränderliche pädagogische Leitplanken fest im Repo. Kein Sitzungs-Override und kein Hintergrund-Curator darf G1 ohne dein explizites OK verändern.",
    datei: "crates/lern-core/src/anleitung.rs (Repo)",
    datenstruktur: "GoldKern { fuenf_fragen, hilfeleiter, schritt5_regeln }",
    befehle: [
      {
        schritt: "Lesen",
        wer: "Assembler → G1",
        befehl: "lade_haupt_brain(modus)",
        ziel: "TutorBriefing",
        wirkung: "Stellt die Kern-Didaktik in jedem Lauf konsistent bereit.",
        status: "Teilweise",
      },
    ],
    zielTab: "playbook",
    zielLabel: "Regeln & Playbook öffnen",
  },
  g2: {
    id: "g2",
    kuerzel: "G2",
    cortexFarbe: "g2",
    gruppe: "Spalte 1 · 6 Gedächtnisse",
    titel: `G2 Vorlagen (${VORLAGEN_KATALOG.length} Typen · Repo)`,
    untertitel: "Top-3-Router + wb_probe-geprüftes Referenz-HTML",
    status: "Im Code",
    erklaerung:
      `${VORLAGEN_KATALOG.length} geprüfte Erklärkachel-Typen mit // ANPASSEN:-Markern. Der Assembler wählt 3 passende Kandidaten vor; der Tutor lädt per erklaer_vorlagen(key) das exakte HTML.`,
    datei: "crates/lern-core/src/erklaer/vorlagen/*.html",
    datenstruktur: "Vorlage { key, tags[], kategorie, html, wb_probe_ok }",
    befehle: [
      {
        schritt: "Routing",
        wer: "Assembler → G2",
        befehl: "route_top3_vorlagen(auftrag)",
        ziel: "TutorBriefing.vorlagen[3]",
        wirkung: "Begrenzt die Auswahl deterministisch auf 3 passende Kandidaten.",
        status: "Im Plan",
      },
      {
        schritt: "Abruf",
        wer: "Tutor → G2",
        befehl: "erklaer_vorlagen(key)",
        ziel: "Kachel-Bau",
        wirkung: "Liefert das komplette Referenz-HTML der gewählten Vorlage.",
        status: "Im Code",
      },
    ],
    zielTab: "vorlagen",
    zielLabel: "Vorlagen-Katalog öffnen",
  },
  g3: {
    id: "g3",
    kuerzel: "G3",
    cortexFarbe: "g3",
    modellHinweis: "pro Modell-ID (Sonnet / Opus / Flash)",
    gruppe: "Spalte 1 · 6 Gedächtnisse",
    titel: "G3 Stil & Modell (Vault)",
    untertitel: "Persönliche Vorlieben · pro Modell-ID (Sonnet / Opus / Flash)",
    status: "Im Code",
    erklaerung:
      "Deine persönlichen Lernvorlieben (z. B. Beispiele, Tempo) plus gezielte Korrekturen pro Modell-ID (Sonnet / Opus / Flash / Pro). Wächst leise über curator_auto_apply mit 1-Klick-Undo.",
    datei: "vault/erfahrungen/stil.jsonl + erfahrungen.rs",
    datenstruktur: "StilDelta { id, regel, modell_id?, quelle, aktiv }",
    befehle: [
      {
        schritt: "Lesen",
        wer: "Assembler → G3",
        befehl: "lade_erfahrungen(modell_id)",
        ziel: "TutorBriefing.deltas",
        wirkung: "Lädt nur Regeln für dein Profil & das aktive Sprachmodell.",
        status: "Im Code",
      },
    ],
    zielTab: "ab",
    zielLabel: "A/B-Training öffnen",
  },
  g4: {
    id: "g4",
    kuerzel: "G4",
    cortexFarbe: "g4",
    gruppe: "Spalte 1 · 6 Gedächtnisse",
    titel: "G4 Fach-Cortex (Vault)",
    untertitel: "Optik / Ana III / QM Fachregeln & Notationen",
    status: "Im Code",
    erklaerung:
      "Fachspezifische Konventionen, typische Fallstricke und Skript-Notationen — strikt nach Fach gefiltert. Fremde Fächer kosten null Token.",
    datei: "vault/lernregeln/<fach>.jsonl",
    datenstruktur: "FachRegel { fach, stichworte[], regel, skript_bezug }",
    befehle: [
      {
        schritt: "Lesen",
        wer: "Assembler → G4",
        befehl: "lade_erfahrungen(fach)",
        ziel: "TutorBriefing.deltas",
        wirkung: "Injectet nur fachrelevante Notationen & Fallstricke.",
        status: "Im Code",
      },
    ],
    zielTab: "playbook",
    zielLabel: "Fach-Regeln öffnen",
  },
  g5: {
    id: "g5",
    kuerzel: "G5",
    cortexFarbe: "g5",
    gruppe: "Spalte 1 · 6 Gedächtnisse",
    titel: "G5 Stand (Logs · Vault)",
    untertitel: "cortex_frage(vault, thema) + wb_interaktion",
    status: "Im Code",
    erklaerung:
      "Speichert pro Thema, was sitzt, was fehlt, 7-Tage-Hänger und alle wb_interaktion-Einträge aus Rust-Check. Steuert bei Auto den Sweller-Grad und liefert dem Reflector echte Belege.",
    datei: "crates/lern-core/src/cortex/frage.rs + sitzungen/*.jsonl",
    datenstruktur: "ThemenStand { sitzt[], fehlt[], haenger_7d[], wb_interaktionen[] }",
    befehle: [
      {
        schritt: "Abfrage",
        wer: "Assembler / Tutor → G5",
        befehl: "cortex_frage(vault, thema)",
        ziel: "Sweller-Auto & Diagnose",
        wirkung: "Berechnet live, wie stark der Tutor führen oder kürzen soll.",
        status: "Im Code",
      },
      {
        schritt: "Schreiben",
        wer: "Rust-Check → G5",
        befehl: "schreibe_log(wb_interaktion)",
        ziel: "sitzungen/*.jsonl",
        wirkung: "Sichert jede gelöste oder verfehlte Kachel-Aufgabe sofort in G5.",
        status: "Im Plan",
      },
    ],
    zielTab: "assembler",
    zielLabel: "G5 im Assembler prüfen",
  },
  g6: {
    id: "g6",
    kuerzel: "G6",
    cortexFarbe: "g6",
    gruppe: "Spalte 1 · 6 Gedächtnisse",
    titel: "G6 Pflege-Log (Vault)",
    untertitel: "Protokoll, 1-Klick-Undo & offene G1/G2-Diffs",
    status: "Im Plan",
    erklaerung:
      "Vollständige Historie aller automatischen G3/G4-Änderungen samt Vorher/Nachher-Snapshot für 1-Klick-Undo sowie Warteschlange für G1/G2-Rückfragen.",
    datei: "vault/pflege/*.jsonl",
    datenstruktur: "PflegeEintrag { zeit, ziel, delta, undo_snapshot, status }",
    befehle: [
      {
        schritt: "Protokoll",
        wer: "Curator → G6",
        befehl: "pflege_log_schreiben(eintrag)",
        ziel: "vault/pflege/*.jsonl",
        wirkung: "Macht jedes Hintergrund-Lernen 100 % transparent und umkehrbar.",
        status: "Im Plan",
      },
    ],
    zielTab: "reflector",
    zielLabel: "Pflege-Log öffnen",
  },
  assembler: {
    id: "assembler",
    gruppe: "Spalte 2 · Code vor KI",
    titel: "2. Rust-Assembler (< 3.000 Token)",
    untertitel: "Läuft VOR dem Tutor · Auto → Sweller aus G5 · Manuell → Override",
    status: "Im Plan",
    erklaerung:
      "Code vor KI: Statt alle Dateien blind in den Prompt zu werfen, zieht Rust vor dem 1. Token gezielt die aktiven Schnipsel aus G1–G5 zusammen, berechnet den Sweller-Grad (oder wendet deinen Sitzungs-Override an) und routet genau 3 Vorlagen aus G2.",
    datei: "crates/lern-core/src/cortex/assembler.rs + frage.rs + erfahrungen.rs",
    datenstruktur: "TutorBriefing { fuehrung, skript_grenze, vorlagen[3], deltas[], tokens < 3000 }",
    befehle: [
      {
        schritt: "1a → G1",
        wer: "Assembler → G1",
        befehl: "lade_haupt_brain(modus)",
        ziel: "anleitung.rs (Repo)",
        wirkung: "Lädt 5-Fragen-Kern, Hilfeleiter & Schritt-5-Auswahlregel.",
        status: "Teilweise",
      },
      {
        schritt: "1b → G5",
        wer: "Assembler → G5",
        befehl: "cortex_frage(vault, thema)",
        ziel: "frage.rs (sitzungen/*.jsonl)",
        wirkung: "Berechnet sitzt / fehlt / 7-Tage-Hänger → steuert Sweller-Grad bei Auto.",
        status: "Im Code",
      },
      {
        schritt: "1c → G3/G4",
        wer: "Assembler → G3 & G4",
        befehl: "lade_erfahrungen(fach, modell_id)",
        ziel: "erfahrungen.rs + lernregeln/*.jsonl",
        wirkung: "Zieht Fachregeln, persönlichen Stil & konkrete Modell-ID.",
        status: "Im Code",
      },
      {
        schritt: "1d → G2",
        wer: "Assembler → G2",
        befehl: "route_top3_vorlagen(auftrag)",
        ziel: "erklaer/vorlagen/*.html",
        wirkung: "Wählt deterministisch 3 wb_probe-geprüfte Referenz-Vorlagen.",
        status: "Im Plan",
      },
    ],
    zielTab: "assembler",
    zielLabel: "Live-Assembler öffnen",
  },
  tutor: {
    id: "tutor",
    gruppe: "Spalte 3 · Lernstunde",
    modellHinweis: "Claude Sonnet / Opus · Gemini Pro",
    titel: "3. Tutor-KI & 5-Fragen-Loop",
    untertitel: "Aktives Tutor-LLM · 1 Diagnose · 2 Führung · 3 Form · 4 Minimal · 5 Aktiv",
    status: "Im Plan",
    erklaerung:
      "Das gewählte starke Tutor-Modell (z. B. Claude Sonnet / Opus oder Gemini Pro) arbeitet mit dem kompakten Assembler-Briefing (< 3.000 Token) die 5-Fragen-Denkschleife ab. Bei Zwischenfragen ruft es gezielt cortex_frage (G5) und erklaer_vorlagen (G2) auf und baut die Kachel per erklaer_bauen.",
    datei: "crates/lern-core/src/gefuehrt/zug.rs + mcp/werkzeuge.rs",
    datenstruktur: "5-Fragen-Loop (Diagnose → Führung → Form → Minimal → Aktiv)",
    befehle: [
      {
        schritt: "Frage 1",
        wer: "Tutor → G5",
        befehl: "cortex_frage(vault, thema)",
        ziel: "G5 Stand",
        wirkung: "Prüft bei Themenwechsel, was schon sitzt und wo Hänger liegen.",
        status: "Im Code",
      },
      {
        schritt: "Frage 2–3",
        wer: "Tutor → G2",
        befehl: "erklaer_vorlagen(key)",
        ziel: "G2 Vorlagen",
        wirkung: "Lädt das Referenz-HTML der gewählten Top-3-Vorlage inkl. // ANPASSEN:.",
        status: "Im Code",
      },
      {
        schritt: "Frage 4–5",
        wer: "Tutor → Sandbox",
        befehl: "erklaer_bauen(html, drehbuch) + erklaer_befehl(...)",
        ziel: "3b. Erklärkachel-Sandbox",
        wirkung: "Baut 1-Gedanke-Kachel mit aktiver Schritt-5-Aufgabe und führt live durch Schritte.",
        status: "Im Code",
      },
    ],
    zielTab: "playbook",
    zielLabel: "5-Fragen-Kern öffnen",
  },
  sandbox: {
    id: "sandbox",
    gruppe: "Spalte 3 · Lernstunde",
    titel: "3b. Erklärkachel-Sandbox",
    untertitel: "wb_probe prüft HTML · Kachel + Punkte über Tutor-Chat",
    status: "Im Code",
    erklaerung:
      "Probt jede gebaute Kachel unsichtbar im isolierten Grundgerüst (Überdeckung, KaTeX, data-teil, Regler) und meldet Nutzer-Eingaben live über stand zurück.",
    datei: "app/public/applet/erklaer.js + crates/lern-core/src/erklaer/",
    datenstruktur: "wb_probe { schritte, teile[], regler[], befunde[] } · stand { werte }",
    befehle: [
      {
        schritt: "Bau-Check",
        wer: "App → Rust-Kern",
        befehl: "wb_probe_bitte → wb_probe",
        ziel: "erklaer::pruefe_drehbuch",
        wirkung: "Findet Überlappungen, KaTeX-Fehler & inventarisiert alle data-teil und Regler.",
        status: "Im Code",
      },
      {
        schritt: "Live-Sync",
        wer: "Sandbox → Schritt 5",
        befehl: "stand({ werte }) / klick_teil(data_teil)",
        ziel: "4. Du: Aktiver Zug & Check",
        wirkung: "Sperrt Regler bei Vorhersage-Stopp und liefert Messwerte an Rust-Check.",
        status: "Im Plan",
      },
    ],
    zielTab: "vorlagen",
    zielLabel: "Interaktive Kacheln testen",
  },
  zug: {
    id: "zug",
    gruppe: "Spalte 4 · Aktiver Zug & Rückmeldung",
    titel: "4. Du: Aktiver Zug & Check",
    untertitel: "Regler / Vorhersage / Lücke · pruefe_regler_aufgabe in Rust → G5",
    status: "Im Plan",
    erklaerung:
      "Statt nur passiv zu lesen löst du eine kurze, konkrete Schritt-5-Aufgabe direkt auf der Kachel. Rust prüft deterministisch gegen wb_probe (kein LLM-Raten!) und schreibt wb_interaktion sofort in G5.",
    datei: "crates/lern-core/src/skills/interaktion.rs → sitzungen/*.jsonl",
    datenstruktur: "wb_interaktion { typ, thema, versuche, geloest, allein } → sofort in G5",
    befehle: [
      {
        schritt: "Prüfung",
        wer: "Rust-Kern",
        befehl: "pruefe_regler_aufgabe(werte, [min, max])",
        ziel: "Du + Tutor",
        wirkung: "Meldet exakt ‚getroffen‘, ‚zu_klein‘ oder ‚zu_gross‘ samt Versuchszähler.",
        status: "Im Plan",
      },
      {
        schritt: "Log-Rückfluss",
        wer: "Rust-Kern → G5",
        befehl: "schreibe_log(wb_interaktion)",
        ziel: "sitzungen/*.jsonl (G5)",
        wirkung: "Aktualisiert G5 unmittelbar — auch beim späteren Wiederholen.",
        status: "Im Plan",
      },
    ],
    zielTab: "vorlagen",
    zielLabel: "Rust-Check ausprobieren",
  },
  reflector: {
    id: "reflector",
    gruppe: "Rückfluss · Hintergrund-KI",
    modellHinweis: "Hintergrund-KI: Flash / Haiku",
    titel: "5a. Reflector (Hintergrund-KI)",
    untertitel: "Schnelles Hintergrund-Modell (Flash / Haiku) · Liest Logs, Hänger & Feedback",
    status: "Im Plan",
    erklaerung:
      "Läuft erst nach Sitzungs-Ende auf einem schnellen, günstigen Hintergrund-Modell (Gemini Flash / Claude Haiku — nie im laufenden Chat). Analysiert deine G5-Logs, 7-Tage-Hänger, wb_interaktion und Bewertungen und verdichtet Muster zu klaren Befunden für den Curator.",
    datei: "crates/lern-core/src/gefuehrt/erfahrungen.rs + reflector",
    datenstruktur: "ReflectorBefund { muster, belege[], betroffen: 'G3'|'G4'|'G1'|'G2', konfidenz }",
    befehle: [
      {
        schritt: "Analyse",
        wer: "Reflector ← G5",
        befehl: "reflector_analysiere(sitzung_logs, haenger)",
        ziel: "5b. Curator",
        wirkung: "Verdichtet Roh-Logs & Feedback per Flash / Haiku zu klaren Lern-Hypothesen.",
        status: "Im Plan",
      },
    ],
    zielTab: "reflector",
    zielLabel: "Reflector-Lauf öffnen",
  },
  curator: {
    id: "curator",
    gruppe: "Rückfluss · Hintergrund-KI",
    modellHinweis: "Code-Budget-Check + Diff-Modell",
    titel: "5b. Curator (Delta-Diff)",
    untertitel: "Code-Budget-Check + Diff-Modell · T-Weiche: Auto (G3–G5) vs. OK nötig (G1/G2)",
    status: "Im Plan",
    erklaerung:
      "Kombiniert einen deterministischen Code-Budget-Check mit einem kompakten Diff-Modell. Klare Sicherheitsgrenze: Persönliche und fachliche Deltas (G3–G5) werden automatisch mit Undo-Snapshot in G6 angewendet. Gold-Kern (G1) und Repo-Vorlagen (G2) erzeugen immer eine Rückfrage an dich.",
    datei: "crates/lern-core/src/gefuehrt/erfahrungen.rs + vault/pflege/*.jsonl",
    datenstruktur: "Auto-Delta (G3–G5 + Undo in G6) | Diff-Rückfrage (nur G1/G2)",
    befehle: [
      {
        schritt: "Auto · G3–G5",
        wer: "Curator → G3 / G4 / G6",
        befehl: "curator_auto_apply(delta)",
        ziel: "Vault + G6 Undo-Log",
        wirkung: "Sofort aktiv, im Protokoll sichtbar und per 1-Klick-Undo umkehrbar.",
        status: "Im Plan",
      },
      {
        schritt: "OK nötig 🔒",
        wer: "Curator → Du (5c)",
        befehl: "diff_vorschlag(ziel='G1'|'G2', alt, neu)",
        ziel: "5c. Du: OK (nur G1/G2)",
        wirkung: "Niemals automatisch — erst nach deinem expliziten Klick auf ‚Übernehmen‘.",
        status: "Im Plan",
      },
    ],
    zielTab: "reflector",
    zielLabel: "Curator & Rückfragen öffnen",
  },
  "dein-ok": {
    id: "dein-ok",
    gruppe: "Rückfluss · Freigabe",
    titel: "5c. Du: OK (nur Gold-Kern / Vorlagen)",
    untertitel: "Nur G1/G2 fragen dich · Persönliches läuft automatisch + Undo",
    status: "Im Plan",
    erklaerung:
      "Du bleibst im Alltag ungestört: persönliche Deltas (G3–G5) laufen lautlos mit 1-Klick-Undo in G6. Änderungen am Gold-Kern (G1) oder Repo-Vorlagen (G2) landen niemals ohne dein OK.",
    datei: "app/src/gehirn/werkstatt/ReflectorTab.tsx + AbTab.tsx",
    datenstruktur: "DiffFreigabe { ziel: 'G1'|'G2', alt, neu, bestaetigt } | 1-Klick-Undo",
    befehle: [
      {
        schritt: "Freigabe",
        wer: "Du → G1 / G2",
        befehl: "diff_uebernehmen(id) | undo_delta(g6_id)",
        ziel: "G1/G2 (Repo) oder G6 Undo",
        wirkung: "Schaltet geprüfte Gold-Diffs frei oder macht ein Auto-Delta per 1 Klick rückgängig.",
        status: "Im Plan",
      },
    ],
    zielTab: "reflector",
    zielLabel: "Rückfragen prüfen",
  },
};

const GEDAECHTNIS_KARTEN: readonly { id: CortexId; titel: string; sub: string }[] = [
  { id: "g1", titel: "G1 Gold-Kern 🔒", sub: "5-Fragen · Repo" },
  { id: "g2", titel: `G2 Vorlagen (${VORLAGEN_KATALOG.length})`, sub: "Top-3 · HTML" },
  { id: "g3", titel: "G3 Stil & Modell", sub: "pro Modell-ID (Sonnet / Opus / Flash)" },
  { id: "g4", titel: "G4 Fach-Cortex", sub: "Optik / Ana III" },
  { id: "g5", titel: "G5 Stand (Logs)", sub: "cortex_frage" },
  { id: "g6", titel: "G6 Pflege-Log", sub: "Undo & Diffs" },
];

const ALLE_KNOTEN_IDS = Object.keys(KNOTEN_DETAILS);
const ALLE_KANTEN_IDS = KANTEN.map((k) => k.id);

const SZENARIEN: readonly FlowSzenario[] = [
  {
    id: "alle",
    titel: "Alle Pfade",
    akteur: "Gesamtarchitektur (1a → 5c)",
    beschreibung:
      "Zeigt den kompletten 90°-Datenfluss inkl. der beteiligten KI-Modelle von Eingang & Gedächtnissen (G1–G6) über Rust-Assembler, Tutor-KI, Sandbox und Aktiven Zug bis zur Hintergrund-Pflege. Klick auf jede Box vergrößert sie direkt vor Ort.",
    aktiveKnoten: ALLE_KNOTEN_IDS,
    aktiveKanten: ALLE_KANTEN_IDS,
  },
  {
    id: "auto-optik",
    titel: "Auto · Optik",
    akteur: "Auto → G5 (sitzt) → Sweller normal → Kachel & Check",
    beschreibung:
      "Standard-Lektion in Optik: Rust-Assembler zieht nur Optik-Regeln (G4), Stil (G3), Stand (G5) und Top-3-Vorlagen (G2). Tutor prüft die 5 Fragen, baut die Kachel in die Sandbox und Rust-Check protokolliert wb_interaktion direkt in G5.",
    aktiveKnoten: ["start", "g1", "g2", "g3", "g4", "g5", "assembler", "tutor", "sandbox", "zug"],
    aktiveKanten: [
      "e-start-bus",
      "e-mem-bus",
      "e-bus-asm",
      "e-asm-tutor",
      "e-tutor-sandbox",
      "e-tutor-zug",
      "e-sandbox-zug",
      "e-zug-g5",
    ],
    startHinweis: "Auto · Fach: Optik (Brewster)",
    assemblerHinweis: "Auto → Sweller normal aus G5",
  },
  {
    id: "auto-ana3",
    titel: "Auto · Analysis III (Hänger)",
    akteur: "G5 meldet 7-Tage-Hänger → Sweller stark geführt",
    beschreibung:
      "G5 meldet offene 7-Tage-Hänger in Analysis III: Der Rust-Assembler schaltet automatisch auf hohe Führung (kleine Einzelschritte, Vorhersage-Stopp vor Rechnung) — ganz ohne manuellen Schalter.",
    aktiveKnoten: ["start", "g1", "g2", "g4", "g5", "assembler", "tutor", "sandbox", "zug"],
    aktiveKanten: [
      "e-start-bus",
      "e-mem-bus",
      "e-bus-asm",
      "e-asm-tutor",
      "e-tutor-sandbox",
      "e-tutor-zug",
      "e-sandbox-zug",
      "e-zug-g5",
    ],
    startHinweis: "Auto · Analysis III (Hänger in G5)",
    assemblerHinweis: "7-Tage-Hänger → Sweller stark geführt",
  },
  {
    id: "knapp",
    titel: "Manuell „Knapp & Genau Skriptum“",
    akteur: "Override: Knapp + Genau Skriptum → nur diese Sitzung",
    beschreibung:
      "Du setzt manuell Tiefe = Knapp & Skript = Genau. Der Sitzungs-Override überstimmt Auto im Rust-Assembler nur für diese Stunde — G1 (Gold-Kern) und G3/G5 bleiben komplett unberührt.",
    aktiveKnoten: ["start", "g1", "g2", "g3", "g4", "g5", "assembler", "tutor", "sandbox"],
    aktiveKanten: ["e-start-bus", "e-mem-bus", "e-bus-asm", "e-asm-tutor", "e-tutor-sandbox"],
    startHinweis: "Override: Knapp + Genau Skriptum",
    assemblerHinweis: "Override: Knapp + Genau Skriptum",
  },
  {
    id: "abschluss",
    titel: "Nach Abschluss (Reflector → Curator)",
    akteur: "G5-Logs → Reflector → Curator (Auto G3–G5 / OK G1–G2)",
    beschreibung:
      "Nach Sitzungs-Ende liest der Reflector deine G5-Logs & Hänger. Der Curator spaltet sauber an der T-Weiche: persönliche Updates (G3–G5) laufen automatisch mit 1-Klick-Undo in G6 — nur G1/G2 fragen nach deinem OK.",
    aktiveKnoten: ["zug", "reflector", "curator", "dein-ok", "g1", "g2", "g3", "g4", "g5", "g6"],
    aktiveKanten: ["e-zug-g5", "e-zug-ref", "e-ref-cur", "e-cur-bus", "e-cur-auto", "e-cur-ok", "e-ok-mem"],
  },
];

const SPALTEN_LABELS: readonly { x: number; y: number; text: string }[] = [
  { x: 32, y: 12, text: "SPALTE 1 · EINGANG & 6 GEDÄCHTNISSE" },
  { x: 436, y: 136, text: "SPALTE 2 · CODE VOR KI" },
  { x: 844, y: 108, text: "SPALTE 3 · LERNSTUNDE" },
  { x: 1236, y: 252, text: "SPALTE 4 · AKTIVER ZUG" },
  { x: 740, y: 612, text: "RÜCKFLUSS · HINTERGRUND-PFLEGE (NACH ABSCHLUSS)" },
];

function clamp(wert: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, wert));
}

function statusPilleKlasse(status: KnotenStatus): string {
  if (status === "Im Code") return "cw-pille cw-pille-ok";
  if (status === "Im Plan") return "cw-pille cw-pille-warn";
  return "cw-pille cw-pille-info";
}

interface Props {
  onWechsleTab: (tab: ZielTab) => void;
}

export function WhiteboardTab({ onWechsleTab }: Props) {
  const [szenarioId, setSzenarioId] = useState<string>("alle");
  const [auswahlId, setAuswahlId] = useState<string | null>(null);
  const [vollbild, setVollbild] = useState<boolean>(false);
  const [zoom, setZoom] = useState<number>(0.82);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 20, y: 16 });
  const [zieht, setZieht] = useState<boolean>(false);
  const [buehneGroesse, setBuehneGroesse] = useState<{ w: number; h: number }>({ w: 960, h: 600 });

  const buehneRef = useRef<HTMLDivElement | null>(null);
  const zoomRef = useRef<number>(zoom);
  const panRef = useRef<{ x: number; y: number }>(pan);
  zoomRef.current = zoom;
  panRef.current = pan;

  const ziehStartRef = useRef<{
    x: number;
    y: number;
    panX: number;
    panY: number;
    bewegt: boolean;
  } | null>(null);
  const hatGezogenRef = useRef<boolean>(false);

  const allesSehen = useCallback(() => {
    const el = buehneRef.current;
    const vw = el?.clientWidth ?? 0;
    const vh = el?.clientHeight ?? 0;
    if (vw < 120 || vh < 120) {
      setZoom(0.78);
      setPan({ x: 16, y: 12 });
      return;
    }
    const pad = 28;
    const passend = clamp(Math.floor(Math.min((vw - pad * 2) / WORLD_W, (vh - pad * 2) / WORLD_H) * 100) / 100, ZOOM_MIN, 1.15);
    const px = Math.round((vw - WORLD_W * passend) / 2);
    const py = Math.round((vh - WORLD_H * passend) / 2);
    setZoom(passend);
    setPan({ x: px, y: py });
  }, []);

  useEffect(() => {
    const rahmen = window.requestAnimationFrame(() => allesSehen());
    return () => window.cancelAnimationFrame(rahmen);
  }, [allesSehen, vollbild]);

  useEffect(() => {
    const el = buehneRef.current;
    if (!el) return;
    const aktualisiere = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      if (w >= 120 && h >= 120) {
        setBuehneGroesse({ w, h });
      }
    };
    aktualisiere();
    if (typeof ResizeObserver !== "undefined") {
      const obs = new ResizeObserver(aktualisiere);
      obs.observe(el);
      return () => obs.disconnect();
    }
    window.addEventListener("resize", aktualisiere);
    return () => window.removeEventListener("resize", aktualisiere);
  }, [vollbild]);

  useEffect(() => {
    if (!vollbild && !auswahlId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (auswahlId) {
        setAuswahlId(null);
      } else if (vollbild) {
        setVollbild(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [vollbild, auswahlId]);

  useEffect(() => {
    const el = buehneRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if ((e.target as HTMLElement | null)?.closest(".cw-hflow-pop")) return;
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;
      const altZoom = zoomRef.current;
      const altPan = panRef.current;
      const faktor = e.deltaY < 0 ? 1.1 : 1 / 1.1;
      const neuZoom = clamp(Math.round(altZoom * faktor * 100) / 100, ZOOM_MIN, ZOOM_MAX);
      if (neuZoom === altZoom) return;
      const verhaeltnis = neuZoom / altZoom;
      setZoom(neuZoom);
      setPan({
        x: Math.round(mx - (mx - altPan.x) * verhaeltnis),
        y: Math.round(my - (my - altPan.y) * verhaeltnis),
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [vollbild]);

  useEffect(() => {
    function onWindowMove(e: MouseEvent) {
      const start = ziehStartRef.current;
      if (!start) return;
      const dx = e.clientX - start.x;
      const dy = e.clientY - start.y;
      if (!start.bewegt && Math.hypot(dx, dy) > 4) {
        start.bewegt = true;
        hatGezogenRef.current = true;
        setZieht(true);
      }
      if (start.bewegt) {
        setPan({ x: Math.round(start.panX + dx), y: Math.round(start.panY + dy) });
      }
    }
    function onWindowUp() {
      if (!ziehStartRef.current) return;
      const warZiehen = ziehStartRef.current.bewegt;
      ziehStartRef.current = null;
      setZieht(false);
      if (warZiehen) {
        window.setTimeout(() => {
          hatGezogenRef.current = false;
        }, 0);
      }
    }
    window.addEventListener("mousemove", onWindowMove);
    window.addEventListener("mouseup", onWindowUp);
    return () => {
      window.removeEventListener("mousemove", onWindowMove);
      window.removeEventListener("mouseup", onWindowUp);
    };
  }, []);

  const szenario = SZENARIEN.find((s) => s.id === szenarioId) ?? SZENARIEN[0];
  const ausgewaehlt = auswahlId ? (KNOTEN_DETAILS[auswahlId] ?? null) : null;
  const ausgewaehltTon: AkzentTon = ausgewaehlt ? (KNOTEN_TON[ausgewaehlt.id] ?? "accent") : "accent";

  function waehleKnoten(id: string) {
    if (hatGezogenRef.current) return;
    setAuswahlId((aktuell) => (aktuell === id ? null : id));
  }

  function starteZiehen(e: React.MouseEvent<HTMLDivElement>) {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement | null)?.closest(".cw-hflow-pop")) return;
    ziehStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: panRef.current.x,
      panY: panRef.current.y,
      bewegt: false,
    };
  }

  function handleBuehneKlick(e: React.MouseEvent<HTMLDivElement>) {
    if (hatGezogenRef.current || !auswahlId) return;
    const ziel = e.target as HTMLElement | null;
    if (ziel?.closest(".cw-hflow-pop, .cw-hflow-box, .cw-hflow-mem-box")) return;
    setAuswahlId(null);
  }

  function zoomeUmMitte(zielZoom: number) {
    const neuZoom = clamp(Math.round(zielZoom * 100) / 100, ZOOM_MIN, ZOOM_MAX);
    const el = buehneRef.current;
    if (!el || el.clientWidth < 120) {
      setZoom(neuZoom);
      return;
    }
    const cx = el.clientWidth / 2;
    const cy = el.clientHeight / 2;
    const altZoom = zoomRef.current;
    const altPan = panRef.current;
    const verhaeltnis = neuZoom / altZoom;
    setZoom(neuZoom);
    setPan({
      x: Math.round(cx - (cx - altPan.x) * verhaeltnis),
      y: Math.round(cy - (cy - altPan.y) * verhaeltnis),
    });
  }

  function setzeHundertProzent() {
    const el = buehneRef.current;
    setZoom(1);
    if (!el || el.clientWidth < 120) {
      setPan({ x: 16, y: 16 });
      return;
    }
    setPan({
      x: Math.round(Math.min(24, (el.clientWidth - WORLD_W) / 2)),
      y: Math.round(Math.max(12, (el.clientHeight - WORLD_H) / 2)),
    });
  }

  function springeZuTab(tab: ZielTab) {
    if (vollbild) setVollbild(false);
    onWechsleTab(tab);
  }

  const istKnotenAktiv = (id: string) => szenario.aktiveKnoten.includes(id);
  const istGedaechtnisAktiv = GEDAECHTNIS_KARTEN.some((g) => istKnotenAktiv(g.id));
  const istKanteAktiv = (id: string) => szenario.aktiveKanten.includes(id);

  const inaktiveKanten = KANTEN.filter((k) => !istKanteAktiv(k.id));
  const aktiveKanten = KANTEN.filter((k) => istKanteAktiv(k.id));

  const busLinksAktiv = istKanteAktiv("e-bus-asm");
  const busCuratorAktiv = istKanteAktiv("e-cur-bus");

  let popStil: React.CSSProperties | undefined;
  if (ausgewaehlt) {
    const rect = boxRectFuerId(ausgewaehlt.id);
    const vw = buehneGroesse.w;
    const vh = buehneGroesse.h;
    const pad = 14;
    const popW = Math.min(540, Math.max(280, vw - pad * 2));
    const maxH = Math.max(220, vh - pad * 2);
    const zielH = Math.min(410, maxH);
    const boxMitteX = pan.x + (rect.x + rect.w / 2) * zoom;
    const boxMitteY = pan.y + (rect.y + rect.h / 2) * zoom;
    const left = clamp(Math.round(boxMitteX - popW / 2), pad, Math.max(pad, vw - popW - pad));
    const top = clamp(Math.round(boxMitteY - zielH / 2), pad, Math.max(pad, vh - zielH - pad));
    popStil = {
      left,
      top,
      width: popW,
      maxHeight: Math.max(200, vh - top - pad),
    };
  }

  const steuerleiste = (
    <div className="cw-hflow-kopf">
      <div className="cw-zeile-abstand">
        <div>
          <strong>Cortex-Flowchart (90°-Architektur · G1–G6 → Assembler → Tutor → Check → Pflege)</strong>
          {!vollbild && (
            <div className="cw-klein cw-muted">
              Ziehen zum Verschieben, Mausrad zum Zoomen (45–160 %) — Klick auf jede Box (inkl. G1–G6) vergrößert sie direkt vor Ort mit Modellen, Befehlen &amp; Code-Pfaden.
            </div>
          )}
        </div>
        <div className="cw-aktionen">
          <button
            type="button"
            className="cw-mini-knopf"
            aria-label="Verkleinern"
            onClick={() => zoomeUmMitte(zoom - 0.12)}
          >
            −
          </button>
          <button type="button" className="cw-mini-knopf cw-hflow-zoom-wert" title="Auf 100 % zurücksetzen" onClick={setzeHundertProzent}>
            {Math.round(zoom * 100)} %
          </button>
          <button
            type="button"
            className="cw-mini-knopf"
            aria-label="Vergrößern"
            onClick={() => zoomeUmMitte(zoom + 0.12)}
          >
            +
          </button>
          <button type="button" className="cw-mini-knopf" onClick={allesSehen}>
            Alles sehen
          </button>
          <button
            type="button"
            className={`cw-knopf${vollbild ? " cw-knopf-primaer" : ""}`}
            onClick={() => setVollbild((v) => !v)}
          >
            {vollbild ? (
              "✕ Vollbild schließen"
            ) : (
              <>
                ⛶ Vollbild<span className="cw-hflow-sr"> Großansicht</span>
              </>
            )}
          </button>
        </div>
      </div>

      <div className="cw-tags" role="group" aria-label="Flow-Szenario wählen">
        {SZENARIEN.map((s) => (
          <button
            key={s.id}
            type="button"
            className={`cw-filter-chip${szenarioId === s.id ? " aktiv" : ""}`}
            onClick={() => setSzenarioId(s.id)}
          >
            {s.titel}
          </button>
        ))}
      </div>

      <div className="cw-hflow-szenario-band">
        <strong>{szenario.titel}</strong>
        <span className="cw-pille cw-pille-info">{szenario.akteur}</span>
        {!vollbild && <span className="cw-klein cw-muted">{szenario.beschreibung}</span>}
      </div>
    </div>
  );

  const canvasBuehne = (
    <div
      ref={buehneRef}
      className={`cw-hflow-buehne${vollbild ? " voll" : ""}${zieht ? " zieht" : ""}`}
      role="region"
      aria-label="Interaktiver 90°-Flowchart-Canvas"
      onMouseDown={starteZiehen}
      onClick={handleBuehneKlick}
    >
      <div
        className="cw-hflow-welt"
        style={{
          width: WORLD_W,
          height: WORLD_H,
          transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
        }}
      >
        {/* Spalten-Beschriftungen in freien Rändern */}
        {SPALTEN_LABELS.map((sp) => (
          <span
            key={sp.text}
            className="cw-hflow-spalte-label"
            style={{ left: sp.x, top: sp.y }}
            aria-hidden="true"
          >
            {sp.text}
          </span>
        ))}

        {/* Schicht 1: 90°-orthogonale SVG-Kanten */}
        <svg
          className="cw-hflow-svg"
          width={WORLD_W}
          height={WORLD_H}
          viewBox={`0 0 ${WORLD_W} ${WORLD_H}`}
          aria-hidden="true"
        >
          <defs>
            {(Object.keys(TON_VAR) as AkzentTon[]).map((ton) => (
              <marker
                key={ton}
                id={`cw-hflow-arrow-${ton}`}
                viewBox="0 0 10 10"
                refX="8.5"
                refY="5"
                markerWidth="9"
                markerHeight="9"
                markerUnits="userSpaceOnUse"
                orient="auto"
              >
                <path d="M 1 1.5 L 9 5 L 1 8.5 Z" fill={TON_VAR[ton]} />
              </marker>
            ))}
            <marker
              id="cw-hflow-arrow-dim"
              viewBox="0 0 10 10"
              refX="8.5"
              refY="5"
              markerWidth="8"
              markerHeight="8"
              markerUnits="userSpaceOnUse"
              orient="auto"
            >
              <path d="M 1 1.5 L 9 5 L 1 8.5 Z" fill="var(--rule-stark)" />
            </marker>
          </defs>

          {inaktiveKanten.map((k) => (
            <path
              key={k.id}
              d={k.pfad}
              fill="none"
              stroke="var(--rule-stark)"
              strokeWidth={1.6}
              strokeLinejoin="miter"
              strokeLinecap="butt"
              opacity={0.28}
              markerEnd={k.mitPfeil ? "url(#cw-hflow-arrow-dim)" : undefined}
            />
          ))}

          {aktiveKanten.map((k) => (
            <path
              key={k.id}
              d={k.pfad}
              fill="none"
              stroke={TON_VAR[k.ton]}
              strokeWidth={2.5}
              strokeLinejoin="miter"
              strokeLinecap="butt"
              markerEnd={k.mitPfeil ? `url(#cw-hflow-arrow-${k.ton})` : undefined}
            />
          ))}

          {/* 90°-T-Knotenpunkte */}
          <circle
            cx={BUS_LINKS_X}
            cy={RECTS.assembler.y + RECTS.assembler.h / 2}
            r={busLinksAktiv ? 4 : 3}
            fill={busLinksAktiv ? "var(--x1)" : "var(--rule-stark)"}
            opacity={busLinksAktiv ? 1 : 0.35}
          />
          <circle
            cx={BUS_CURATOR_X}
            cy={RECTS.curator.y + RECTS.curator.h / 2}
            r={busCuratorAktiv ? 4 : 3}
            fill={busCuratorAktiv ? "var(--x3)" : "var(--rule-stark)"}
            opacity={busCuratorAktiv ? 1 : 0.35}
          />
        </svg>

        {/* Schicht 1b: Kanten-Pillen in freien Kanälen */}
        {KANTEN.filter((k) => k.label && k.labelX !== undefined && k.labelY !== undefined).map((k) => {
          const aktiv = istKanteAktiv(k.id);
          const text = k.labelOverride?.[szenario.id] ?? k.label!;
          return (
            <span
              key={`pill-${k.id}`}
              className={`cw-hflow-kante-pill cw-hflow-ton-${k.ton}${aktiv ? " aktiv" : " leise"}`}
              style={{ left: k.labelX, top: k.labelY }}
            >
              {text}
            </span>
          );
        })}

        {/* Schicht 2: Exakt positionierte Flowchart-Boxen */}

        {/* 1a. Du & Einstellungen */}
        <button
          type="button"
          className={`cw-hflow-box cw-hflow-ton-x1${istKnotenAktiv("start") ? " aktiv" : " leise"}${auswahlId === "start" ? " fokus" : ""}`}
          style={{ left: RECTS.start.x, top: RECTS.start.y, width: RECTS.start.w, height: RECTS.start.h }}
          onClick={() => waehleKnoten("start")}
        >
          <div className="cw-hflow-box-tags">
            <span className="cw-hflow-badge cw-hflow-badge-ok">▶ START HIER</span>
            <span className="cw-hflow-badge">Sitzung</span>
          </div>
          <strong className="cw-hflow-box-titel">1a. Du &amp; Einstellungen</strong>
          <ul className="cw-hflow-box-liste">
            <li>Tiefe: Auto / Knapp · Skript: Auto / Genau</li>
            <li>Modellwahl (Sonnet / Opus / Gemini Pro)</li>
            <li>Lektion / Frage / PDF (nur Sitzung)</li>
          </ul>
          {szenario.startHinweis && <span className="cw-hflow-box-hinweis">{szenario.startHinweis}</span>}
        </button>

        {/* 1b. Die 6 Gedächtnisse (G1–G6) */}
        <section
          aria-label="1b. Die 6 Gedächtnisse (G1–G6)"
          className={`cw-hflow-gruppe cw-hflow-ton-ok${istGedaechtnisAktiv ? " aktiv" : " leise"}`}
          style={{
            left: RECTS.gedaechtnisse.x,
            top: RECTS.gedaechtnisse.y,
            width: RECTS.gedaechtnisse.w,
            height: RECTS.gedaechtnisse.h,
          }}
        >
          <div className="cw-hflow-gruppe-kopf">
            <strong className="cw-hflow-box-titel">1b. Die 6 Gedächtnisse (G1–G6)</strong>
            <span className="cw-hflow-gruppe-sub">Klick = Vergrößern</span>
          </div>
          <div className="cw-hflow-mem-grid">
            {GEDAECHTNIS_KARTEN.map((g) => {
              const aktiv = istKnotenAktiv(g.id);
              const fokus = auswahlId === g.id;
              return (
                <button
                  key={g.id}
                  type="button"
                  className={`cw-hflow-mem-box${aktiv ? " aktiv" : " leise"}${fokus ? " fokus" : ""}`}
                  onClick={() => waehleKnoten(g.id)}
                >
                  <span className="cw-hflow-mem-kopf">
                    <span className={`cw-c3d-dot cw-c3d-dot-${g.id}`} aria-hidden="true" />
                    <strong className="cw-hflow-mem-titel">{g.titel}</strong>
                  </span>
                  <span className="cw-hflow-mem-sub">{g.sub}</span>
                </button>
              );
            })}
          </div>
        </section>

        {/* 2. Rust-Assembler */}
        <button
          type="button"
          className={`cw-hflow-box cw-hflow-ton-x1${istKnotenAktiv("assembler") ? " aktiv" : " leise"}${auswahlId === "assembler" ? " fokus" : ""}`}
          style={{ left: RECTS.assembler.x, top: RECTS.assembler.y, width: RECTS.assembler.w, height: RECTS.assembler.h }}
          onClick={() => waehleKnoten("assembler")}
        >
          <div className="cw-hflow-box-tags">
            <span className="cw-hflow-badge cw-hflow-badge-x1">Code vor KI</span>
            <span className="cw-hflow-badge">Rust</span>
          </div>
          <strong className="cw-hflow-box-titel">2. Rust-Assembler</strong>
          <span className="cw-hflow-box-sub">Läuft VOR dem Tutor:</span>
          <ul className="cw-hflow-box-liste">
            <li>Auto → Sweller aus G5</li>
            <li>Manuell → Override</li>
            <li>Briefing &lt; 3.000 Token</li>
            <li>Top-3-Vorlagen aus G2</li>
          </ul>
          {szenario.assemblerHinweis && <span className="cw-hflow-box-hinweis">{szenario.assemblerHinweis}</span>}
        </button>

        {/* 3. Tutor-KI & 5-Fragen-Loop */}
        <button
          type="button"
          className={`cw-hflow-box cw-hflow-ton-x5${istKnotenAktiv("tutor") ? " aktiv" : " leise"}${auswahlId === "tutor" ? " fokus" : ""}`}
          style={{ left: RECTS.tutor.x, top: RECTS.tutor.y, width: RECTS.tutor.w, height: RECTS.tutor.h }}
          onClick={() => waehleKnoten("tutor")}
        >
          <div className="cw-hflow-box-tags">
            <span className="cw-hflow-badge cw-hflow-badge-x5">Lernstunde</span>
            <span className="cw-hflow-badge">Generator</span>
          </div>
          <strong className="cw-hflow-box-titel">3. Tutor-KI &amp; 5-Fragen-Loop</strong>
          <span className="cw-hflow-modell-pill cw-hflow-modell-x5">Claude Sonnet / Opus · Gemini Pro</span>
          <span className="cw-hflow-box-sub">1 Diagnose · 2 Führung · 3 Form · 4 Minimal · 5 Aktiv</span>
          <ul className="cw-hflow-box-liste">
            <li>Ruft cortex_frage(vault, thema)</li>
            <li>Lädt erklaer_vorlagen &amp; baut Kachel</li>
            <li>(G1 &amp; G3 bleiben unberührt)</li>
          </ul>
        </button>

        {/* 3b. Erklärkachel-Sandbox */}
        <button
          type="button"
          className={`cw-hflow-box cw-hflow-ton-x2${istKnotenAktiv("sandbox") ? " aktiv" : " leise"}${auswahlId === "sandbox" ? " fokus" : ""}`}
          style={{ left: RECTS.sandbox.x, top: RECTS.sandbox.y, width: RECTS.sandbox.w, height: RECTS.sandbox.h }}
          onClick={() => waehleKnoten("sandbox")}
        >
          <div className="cw-hflow-box-tags">
            <span className="cw-hflow-badge cw-hflow-badge-ok">Im Code</span>
            <span className="cw-hflow-badge">Sandbox</span>
          </div>
          <strong className="cw-hflow-box-titel">3b. Erklärkachel-Sandbox</strong>
          <ul className="cw-hflow-box-liste">
            <li>wb_probe prüft HTML &amp; KaTeX</li>
            <li>Kachel + Punkte über Tutor-Chat</li>
          </ul>
        </button>

        {/* 4. Du: Aktiver Zug & Check */}
        <button
          type="button"
          className={`cw-hflow-box cw-hflow-ton-ok${istKnotenAktiv("zug") ? " aktiv" : " leise"}${auswahlId === "zug" ? " fokus" : ""}`}
          style={{ left: RECTS.zug.x, top: RECTS.zug.y, width: RECTS.zug.w, height: RECTS.zug.h }}
          onClick={() => waehleKnoten("zug")}
        >
          <div className="cw-hflow-box-tags">
            <span className="cw-hflow-badge cw-hflow-badge-ok">Schritt 5</span>
            <span className="cw-hflow-badge">Rust-Check</span>
          </div>
          <strong className="cw-hflow-box-titel">4. Du: Aktiver Zug &amp; Check</strong>
          <ul className="cw-hflow-box-liste">
            <li>Regler / Vorhersage / Lücke</li>
            <li>pruefe_regler_aufgabe in Rust</li>
            <li>Schreibt sofort in G5</li>
            <li>(Kein LLM-Raten)</li>
          </ul>
        </button>

        {/* 5a. Reflector (Hintergrund-KI) */}
        <button
          type="button"
          className={`cw-hflow-box cw-hflow-ton-due${istKnotenAktiv("reflector") ? " aktiv" : " leise"}${auswahlId === "reflector" ? " fokus" : ""}`}
          style={{ left: RECTS.reflector.x, top: RECTS.reflector.y, width: RECTS.reflector.w, height: RECTS.reflector.h }}
          onClick={() => waehleKnoten("reflector")}
        >
          <div className="cw-hflow-box-tags">
            <span className="cw-hflow-badge cw-hflow-badge-due">Nach Abschluss</span>
            <span className="cw-hflow-badge">Nie im Chat</span>
          </div>
          <strong className="cw-hflow-box-titel">5a. Reflector (Hintergrund-KI)</strong>
          <span className="cw-hflow-modell-pill cw-hflow-modell-due">Hintergrund-KI: Flash / Haiku</span>
          <ul className="cw-hflow-box-liste">
            <li>Liest G5-Logs, Hänger &amp; Feedback</li>
            <li>Verdichtet Muster → Befund an Curator</li>
          </ul>
        </button>

        {/* 5b. Curator (Delta-Diff) */}
        <button
          type="button"
          className={`cw-hflow-box cw-hflow-ton-x3${istKnotenAktiv("curator") ? " aktiv" : " leise"}${auswahlId === "curator" ? " fokus" : ""}`}
          style={{ left: RECTS.curator.x, top: RECTS.curator.y, width: RECTS.curator.w, height: RECTS.curator.h }}
          onClick={() => waehleKnoten("curator")}
        >
          <div className="cw-hflow-box-tags">
            <span className="cw-hflow-badge cw-hflow-badge-x3">Delta-Diff</span>
            <span className="cw-hflow-badge">T-Weiche</span>
          </div>
          <strong className="cw-hflow-box-titel">5b. Curator (Delta-Diff)</strong>
          <span className="cw-hflow-modell-pill cw-hflow-modell-x3">Code-Budget-Check + Diff-Modell</span>
          <ul className="cw-hflow-box-liste">
            <li>Auto · G3–G5 → automatisch + Undo (G6)</li>
            <li>OK nötig · G1/G2 → Diff-Rückfrage</li>
          </ul>
        </button>

        {/* 5c. Du: OK (nur Gold-Kern / Vorlagen) */}
        <button
          type="button"
          className={`cw-hflow-box cw-hflow-ton-due${istKnotenAktiv("dein-ok") ? " aktiv" : " leise"}${auswahlId === "dein-ok" ? " fokus" : ""}`}
          style={{ left: RECTS.deinOk.x, top: RECTS.deinOk.y, width: RECTS.deinOk.w, height: RECTS.deinOk.h }}
          onClick={() => waehleKnoten("dein-ok")}
        >
          <div className="cw-hflow-box-tags">
            <span className="cw-hflow-badge cw-hflow-badge-due">Schutz 🔒</span>
            <span className="cw-hflow-badge">G1 / G2</span>
          </div>
          <strong className="cw-hflow-box-titel">5c. Du: OK (Gold-Kern / Vorlagen)</strong>
          <ul className="cw-hflow-box-liste">
            <li>Nur G1 &amp; G2 fragen dich</li>
            <li>diff_uebernehmen | undo_delta</li>
          </ul>
        </button>
      </div>

      {/* Schicht 3: Direkt an der geklickten Box vergrößerte Detailkarte (1:1 scharf & im Viewport geklemmt) */}
      {ausgewaehlt && popStil && (
        <aside
          key={ausgewaehlt.id}
          className={`cw-hflow-inspector cw-hflow-pop cw-hflow-ton-${ausgewaehltTon}`}
          style={popStil}
          aria-label={`Vergrößerte Ansicht: ${ausgewaehlt.titel}`}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="cw-hflow-pop-kopf">
            <div className="cw-hflow-inspector-titel-wrap">
              <div className="cw-tags">
                <span className="cw-pille cw-pille-neutral">{ausgewaehlt.gruppe}</span>
                {ausgewaehlt.kuerzel && ausgewaehlt.cortexFarbe && (
                  <span className={`cw-pille cw-hflow-cortex-badge cw-c3d-badge-${ausgewaehlt.cortexFarbe}`}>
                    <span className={`cw-c3d-dot cw-c3d-dot-${ausgewaehlt.cortexFarbe}`} aria-hidden="true" />
                    {ausgewaehlt.kuerzel}
                  </span>
                )}
                <span className={statusPilleKlasse(ausgewaehlt.status)}>{ausgewaehlt.status}</span>
                {ausgewaehlt.modellHinweis && (
                  <span className={`cw-hflow-modell-pill cw-hflow-modell-${ausgewaehltTon}`}>
                    {ausgewaehlt.modellHinweis}
                  </span>
                )}
              </div>
              <h4 className="cw-hflow-inspector-titel">{ausgewaehlt.titel}</h4>
              <span className="cw-hflow-inspector-sub">{ausgewaehlt.untertitel}</span>
            </div>

            <button
              type="button"
              className="cw-hflow-pop-close"
              aria-label="Detailkarte schließen"
              title="Schließen (Esc)"
              onClick={() => setAuswahlId(null)}
            >
              ×
            </button>
          </div>

          <div className="cw-hflow-pop-inhalt">
            <p className="cw-klein">{ausgewaehlt.erklaerung}</p>

            <div className="cw-hflow-pop-befehle">
              {ausgewaehlt.befehle.map((b) => (
                <div key={`${ausgewaehlt.id}-${b.schritt}`} className="cw-befehl-zeile">
                  <div className="cw-zeile-abstand">
                    <span className="cw-pille cw-pille-neutral">{b.schritt}</span>
                    <span className="cw-klein cw-muted">{b.wer}</span>
                    <span className={statusPilleKlasse(b.status)}>{b.status}</span>
                  </div>
                  <code className="cw-code-chip cw-hflow-code">{b.befehl}</code>
                  <span className="cw-klein cw-muted">
                    <strong>Ziel:</strong> {b.ziel} — {b.wirkung}
                  </span>
                </div>
              ))}
            </div>

            <div className="cw-hflow-meta-block">
              <span className="cw-hflow-meta-label">Quellcode / Vault</span>
              <code className="cw-code-chip cw-hflow-code">{ausgewaehlt.datei}</code>
              <span className="cw-hflow-meta-label">Datenstruktur</span>
              <code className="cw-code-chip cw-hflow-code">{ausgewaehlt.datenstruktur}</code>
            </div>
          </div>

          <div className="cw-hflow-pop-fuss">
            {ausgewaehlt.zielTab && ausgewaehlt.zielLabel ? (
              <button
                type="button"
                className="cw-knopf cw-knopf-primaer"
                onClick={() => springeZuTab(ausgewaehlt.zielTab!)}
              >
                {ausgewaehlt.zielLabel} →
              </button>
            ) : (
              <span />
            )}
            <button type="button" className="cw-mini-knopf" onClick={() => setAuswahlId(null)}>
              Schließen
            </button>
          </div>
        </aside>
      )}
    </div>
  );

  const kompaktLeiste = (
    <div className="cw-hflow-fusszeile">
      {ausgewaehlt ? (
        <>
          <span className="cw-klein">
            <strong>Vergrößert:</strong> {ausgewaehlt.titel}
            {ausgewaehlt.modellHinweis ? ` · ${ausgewaehlt.modellHinweis}` : ""}
          </span>
          <button type="button" className="cw-mini-knopf" onClick={() => setAuswahlId(null)}>
            × Schließen
          </button>
        </>
      ) : (
        <span className="cw-klein cw-muted">
          Klicke eine beliebige Box (inkl. G1–G6) an, um sie direkt an Ort und Stelle mit KI-Modellen, Befehlen &amp; Code-Pfaden zu vergrößern.
        </span>
      )}
    </div>
  );

  if (vollbild) {
    return (
      <div className="cw-stapel">
        <div className="cw-subkarte cw-subkarte-fokus">
          <div className="cw-zeile-abstand">
            <span>
              <strong>Cortex-Flowchart</strong> ist im Vollbild geöffnet (Esc zum Schließen).
            </span>
            <button
              type="button"
              className="cw-knopf cw-knopf-primaer"
              onClick={() => setVollbild(false)}
            >
              ✕ Vollbild schließen
            </button>
          </div>
        </div>

        {createPortal(
          <div
            className="cw-hflow-fs-portal"
            role="dialog"
            aria-modal="true"
            aria-label="Cortex-Flowchart Vollbild"
          >
            {steuerleiste}
            {canvasBuehne}
          </div>,
          document.body,
        )}
      </div>
    );
  }

  return (
    <div className="cw-stapel">
      {steuerleiste}
      {canvasBuehne}
      {kompaktLeiste}
    </div>
  );
}
