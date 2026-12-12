import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import { abschlussBus, type EchterAbschluss } from "../abschlussBus";

type RegionId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6";
type Timeframe = "last" | "7d" | "all";

interface RegionMeta {
  id: RegionId;
  shortName: string;
  shortNameEn: string;
  lobe: string;
  lobeEn: string;
  mainNodeId: string;
  centroid: [number, number, number];
  pillPos: [number, number, number];
  rgb: [number, number, number];
  hex: string;
  camera: { yaw: number; pitch: number };
  cssKey: "g1" | "g2" | "g3" | "g4" | "g5" | "g6";
}

interface CortexNode {
  id: string;
  region: RegionId;
  x: number;
  y: number;
  z: number;
  r: number;
  main: boolean;
  isNew?: boolean;
  isWarn?: boolean;
  color: string;
  label: string;
  sub: string;
  subSim?: string;
  badge: string;
  score: string;
  scoreSim?: string;
  title: string;
  body: string;
  bodySim?: string;
  links: string;
  impact: string;
  impactSim?: string;
  timeframeTag: Timeframe;
}

interface VolPuff {
  x: number;
  y: number;
  z: number;
  rad: number;
  region: RegionId;
  alpha: number;
  isCore?: boolean;
}

interface ProjectedNode extends CortexNode {
  sx: number;
  sy: number;
  pz: number;
  scale: number;
}

interface ProjectedPill {
  region: RegionMeta;
  sx: number;
  sy: number;
  pz: number;
  w: number;
  h: number;
}

export interface Rechteck2D {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface LabelKandidat3D {
  id: string;
  x: number;
  y: number;
  pz: number;
  dotR: number;
  depthAlpha: number;
  label: string;
  subText: string | null;
  subColor: string;
  mustShow: boolean;
  main: boolean;
}

export interface PlatzierteBeschriftung extends LabelKandidat3D {
  box: Rechteck2D;
}

type EdgeDef = readonly [string, string, string, boolean];

const CANVAS_W = 760;
const CANVAS_H = 400;
const DEFAULT_CAMERA = { yaw: 0.26, pitch: 0.14, zoom: 1.04, panX: 0, panY: -4 };

const REGIONS: readonly RegionMeta[] = [
  {
    id: "G1",
    shortName: "Gold-Kern",
    shortNameEn: "Gold Core",
    lobe: "Stammhirn",
    lobeEn: "Brainstem",
    mainNodeId: "g1_loop",
    centroid: [0, 12, 0],
    pillPos: [0, 38, 8],
    rgb: [250, 204, 21],
    hex: "#FACC15",
    camera: { yaw: 0.26, pitch: 0.14 },
    cssKey: "g1",
  },
  {
    id: "G2",
    shortName: "Vorlagen",
    shortNameEn: "Templates",
    lobe: "Okzipitallappen",
    lobeEn: "Occipital lobe",
    mainNodeId: "g2_strahl",
    centroid: [120, 4, -5],
    pillPos: [148, -14, -14],
    rgb: [167, 139, 250],
    hex: "#A78BFA",
    camera: { yaw: -0.92, pitch: 0.12 },
    cssKey: "g2",
  },
  {
    id: "G3",
    shortName: "Stil",
    shortNameEn: "Style",
    lobe: "Frontallappen",
    lobeEn: "Frontal lobe",
    mainNodeId: "g3_bild",
    centroid: [-106, -8, 12],
    pillPos: [-144, -26, 8],
    rgb: [34, 211, 238],
    hex: "#22D3EE",
    camera: { yaw: 0.88, pitch: 0.1 },
    cssKey: "g3",
  },
  {
    id: "G4",
    shortName: "Fächer",
    shortNameEn: "Subjects",
    lobe: "Parietallappen",
    lobeEn: "Parietal lobe",
    mainNodeId: "g4_optik",
    centroid: [10, -68, 2],
    pillPos: [6, -104, -6],
    rgb: [96, 165, 250],
    hex: "#60A5FA",
    camera: { yaw: 0.22, pitch: 0.48 },
    cssKey: "g4",
  },
  {
    id: "G5",
    shortName: "Stand",
    shortNameEn: "Mastery",
    lobe: "Temporallappen",
    lobeEn: "Temporal lobe",
    mainNodeId: "g5_brew",
    centroid: [-38, 56, -27],
    pillPos: [-70, 88, -42],
    rgb: [52, 211, 153],
    hex: "#34D399",
    camera: { yaw: 0.44, pitch: -0.22 },
    cssKey: "g5",
  },
  {
    id: "G6",
    shortName: "Pflege",
    shortNameEn: "Curation",
    lobe: "Kleinhirn",
    lobeEn: "Cerebellum",
    mainNodeId: "g6_cur",
    centroid: [104, 82, 2],
    pillPos: [132, 102, 6],
    rgb: [251, 146, 60],
    hex: "#FB923C",
    camera: { yaw: -0.95, pitch: -0.26 },
    cssKey: "g6",
  },
];

const REGION_BY_ID: Record<RegionId, RegionMeta> = Object.fromEntries(
  REGIONS.map((r) => [r.id, r]),
) as Record<RegionId, RegionMeta>;

const NODES: readonly CortexNode[] = [
  {
    id: "g1_loop",
    region: "G1",
    x: 0,
    y: 8,
    z: 0,
    r: 10,
    main: true,
    color: "#FACC15",
    label: "5-Fragen-Schleife",
    sub: "G1 · Geschützt",
    badge: "G1 · GOLD-KERN",
    score: "100 % geschützt",
    title: "5-Fragen-Denkschleife",
    body: "Diagnose → Führung → Repräsentation → Minimaler Zug → Aktiver Zug. Ändert sich niemals automatisch.",
    links: "5 Schichten",
    impact: "Unverändert",
    timeframeTag: "all",
  },
  {
    id: "g1_try",
    region: "G1",
    x: -34,
    y: 12,
    z: -22,
    r: 6,
    main: false,
    color: "#FACC15",
    label: "Eigener Versuch",
    sub: "G1 · Pflicht",
    badge: "G1 · GOLD-KERN",
    score: "Geschützt",
    title: "Eigener Versuch zuerst",
    body: "Kein Vorsagen vor eigenem Versuch — fester Bestandteil des Gold-Kerns.",
    links: "2 aktiv",
    impact: "Unverändert",
    timeframeTag: "all",
  },
  {
    id: "g1_help",
    region: "G1",
    x: 34,
    y: 12,
    z: 22,
    r: 6,
    main: false,
    color: "#FACC15",
    label: "Hilfeleiter",
    sub: "G1 · Stabil",
    badge: "G1 · GOLD-KERN",
    score: "Geschützt",
    title: "Abgestufte Hilfeleiter",
    body: "Stufe 1 Impuls bis Stufe 3 Lösung — verhindert zu frühes Auflösen.",
    links: "2 aktiv",
    impact: "Unverändert",
    timeframeTag: "all",
  },
  {
    id: "g3_bild",
    region: "G3",
    x: -112,
    y: -18,
    z: -38,
    r: 9,
    main: true,
    isNew: true,
    color: "#22D3EE",
    label: "Erst Bild → Formel",
    sub: "11× hilfreich",
    subSim: "NEU · 12× hilfreich",
    badge: "G3 · FRONTALLAPPEN",
    score: "92 % Treffer",
    scoreSim: "Bestätigt (+1)",
    title: "Erst Bild, dann kompakte Formel",
    body: "In 11 von 12 Sitzungen hilfreich. Aktiv in Optik & Quantenmechanik.",
    bodySim: "Nach Brewster-Lektion bestätigt: Zähler auf 12× hilfreich erhöht. Aktiv in Optik & QM.",
    links: "4 aktiv",
    impact: "11× hilfreich",
    impactSim: "12× hilfreich",
    timeframeTag: "last",
  },
  {
    id: "g3_ziel",
    region: "G3",
    x: -95,
    y: 22,
    z: 42,
    r: 6,
    main: false,
    color: "#67E8F9",
    label: "Zielformel oben",
    sub: "Kalibrierbar",
    badge: "G3 · FRONTALLAPPEN",
    score: "A/B bereit",
    title: "Zielformel oben bei Herleitung",
    body: "Wird für Analysis III per 60-Sek-A/B-Training verfeinert.",
    links: "2 aktiv",
    impact: "4× hilfreich",
    timeframeTag: "7d",
  },
  {
    id: "g3_regler",
    region: "G3",
    x: -128,
    y: 14,
    z: 12,
    r: 5,
    main: false,
    color: "#67E8F9",
    label: "Max. 2 Regler",
    sub: "G3 · Budget",
    badge: "G3 · FRONTALLAPPEN",
    score: "Aktiv",
    title: "Höchstens 2 Regler gleichzeitig",
    body: "Verhindert kognitive Überlastung in interaktiven Erklärkacheln.",
    links: "2 aktiv",
    impact: "8× hilfreich",
    timeframeTag: "all",
  },
  {
    id: "g3_claude",
    region: "G3",
    x: -85,
    y: -44,
    z: 32,
    r: 5,
    main: false,
    color: "#67E8F9",
    label: "Modell-Zusatz",
    sub: "Sonnet / Pro",
    badge: "G3 · FRONTALLAPPEN",
    score: "Feintuning",
    title: "KI-Modell-Zusatz",
    body: "Kompakte Prompt-Anpassung je Modellversion im Vault.",
    links: "2 aktiv",
    impact: "Stabil",
    timeframeTag: "all",
  },
  {
    id: "g4_optik",
    region: "G4",
    x: -15,
    y: -74,
    z: -48,
    r: 10,
    main: true,
    isNew: true,
    color: "#FACC15",
    label: "Optik (+1 Regel)",
    sub: "p-/s-Polarisation",
    subSim: "NEU · Optik +1",
    badge: "G4 · PARIETALLAPPEN",
    score: "94 % Sicherheit",
    scoreSim: "Optik +1 · 94 %",
    title: "Optik · +1 neue Fachregel",
    body: "p-/s-Polarisation direkt am Strahl markieren (Winkel im Bogenmaß).",
    bodySim:
      "Gerade gelernt (Optik +1): 90°-Winkel + p-/s-Polarisation direkt am Strahl kodieren (Winkel im Bogenmaß).",
    links: "4 aktiv",
    impact: "12× hilfreich",
    impactSim: "Optik +1 heute",
    timeframeTag: "last",
  },
  {
    id: "g4_rad",
    region: "G4",
    x: -45,
    y: -82,
    z: 18,
    r: 5,
    main: false,
    color: "#60A5FA",
    label: "Winkel Bogenmaß",
    sub: "Optik-Regel",
    badge: "G4 · PARIETALLAPPEN",
    score: "Aktiv",
    title: "Winkel im Bogenmaß",
    body: "Standard-Notation (π) für Optik-Aufgaben im Vault.",
    links: "2 aktiv",
    impact: "Aktiv",
    timeframeTag: "7d",
  },
  {
    id: "g4_ana",
    region: "G4",
    x: 38,
    y: -72,
    z: 46,
    r: 8,
    main: true,
    isWarn: true,
    color: "#FB923C",
    label: "Analysis III",
    sub: "Polstellen ×",
    badge: "G4 · PARIETALLAPPEN",
    score: "54 % Sicherheit",
    title: "Analysis III · Fachregeln",
    body: "Polstellen als × mit Umlaufsinn. Herleitung hakt bei Schritt 3.",
    links: "3 aktiv",
    impact: "3× Hänger",
    timeframeTag: "7d",
  },
  {
    id: "g4_qm",
    region: "G4",
    x: 14,
    y: -46,
    z: -26,
    r: 6,
    main: false,
    color: "#60A5FA",
    label: "Quantenmechanik",
    sub: "Skript Kap. 4",
    badge: "G4 · PARIETALLAPPEN",
    score: "88 %",
    title: "Quantenmechanik · Vault",
    body: "Randbedingungen vor Normierung prüfen; V(x) und E gemeinsam zeichnen.",
    links: "2 aktiv",
    impact: "Stabil",
    timeframeTag: "all",
  },
  {
    id: "g4_alt",
    region: "G4",
    x: 64,
    y: -48,
    z: 24,
    r: 5,
    main: false,
    color: "#60A5FA",
    label: "Altklausur-Gewicht",
    sub: "G4 · Fokus",
    badge: "G4 · PARIETALLAPPEN",
    score: "Hoch",
    title: "Altklausur-Gewichtung",
    body: "Priorisiert prüfungsrelevante Herleitungen im Assembler.",
    links: "2 aktiv",
    impact: "Aktiv",
    timeframeTag: "all",
  },
  {
    id: "g2_strahl",
    region: "G2",
    x: 118,
    y: -22,
    z: -36,
    r: 8,
    main: true,
    color: "#A78BFA",
    label: "Top-3 Vorlagen",
    sub: "aus 21 aktiv",
    badge: "G2 · OKZIPITALLAPPEN",
    score: "Router aktiv",
    title: "Vorlagen-Router (G2)",
    body: "Strahlengang, Komplexe Ebene & Herleitung-Fluss aus 21 geprüften Kacheln.",
    links: "3 aktiv",
    impact: "Geprüft",
    timeframeTag: "7d",
  },
  {
    id: "g2_komplex",
    region: "G2",
    x: 136,
    y: 12,
    z: 32,
    r: 5,
    main: false,
    color: "#A78BFA",
    label: "Komplexe Ebene",
    sub: "Vorlage #7",
    badge: "G2 · OKZIPITALLAPPEN",
    score: "Aktiv",
    title: "Kachel: Komplexe Ebene",
    body: "Visualisiert Polstellen & Umlaufintegrale für Analysis III.",
    links: "2 aktiv",
    impact: "Aktiv",
    timeframeTag: "7d",
  },
  {
    id: "g2_herl",
    region: "G2",
    x: 108,
    y: 24,
    z: -12,
    r: 5,
    main: false,
    color: "#A78BFA",
    label: "Herleitung-Fluss",
    sub: "Vorlage #11",
    badge: "G2 · OKZIPITALLAPPEN",
    score: "Aktiv",
    title: "Kachel: Herleitung-Fluss",
    body: "Schrittweise Umformungen mit Vorhersage-Stopps.",
    links: "2 aktiv",
    impact: "Aktiv",
    timeframeTag: "all",
  },
  {
    id: "g5_brew",
    region: "G5",
    x: -64,
    y: 58,
    z: -64,
    r: 10,
    main: true,
    isNew: true,
    color: "#34D399",
    label: "Brewster-Winkel",
    sub: "94 % sitzt",
    subSim: "NEU · 94 % sitzt",
    badge: "G5 · TEMPORALLAPPEN",
    score: "unsicher → sitzt",
    scoreSim: "94 % sitzt (+28 %)",
    title: "Brewster-Winkel gemeistert",
    body: "Gerade nach Regler-Aufgabe von unsicher auf 94 % aktualisiert.",
    bodySim: "Live-Update aus sitzungen/: Regler-Aufgabe im 1. Versuch gelöst → von unsicher auf 94 % gestiegen.",
    links: "3 Quellen",
    impact: "+28 % heute",
    impactSim: "unsicher → sitzt",
    timeframeTag: "last",
  },
  {
    id: "g5_snell",
    region: "G5",
    x: -98,
    y: 46,
    z: -48,
    r: 5,
    main: false,
    color: "#34D399",
    label: "Snellius",
    sub: "92 % sitzt",
    badge: "G5 · TEMPORALLAPPEN",
    score: "92 %",
    title: "Brechungsgesetz (Snellius)",
    body: "Langzeit-Stand sitzt sicher im Hippocampus-Log.",
    links: "1 Quelle",
    impact: "Stabil",
    timeframeTag: "all",
  },
  {
    id: "g5_qm",
    region: "G5",
    x: -16,
    y: 66,
    z: 62,
    r: 7,
    main: false,
    color: "#34D399",
    label: "Potentialtopf",
    sub: "88 % stabil",
    badge: "G5 · TEMPORALLAPPEN",
    score: "88 %",
    title: "Potentialtopf & Eigenwerte",
    body: "Aus Wochen-Reaktivierung bestätigt — Randbedingungen stabil.",
    links: "2 Quellen",
    impact: "Stabil",
    timeframeTag: "7d",
  },
  {
    id: "g5_res",
    region: "G5",
    x: 26,
    y: 54,
    z: -58,
    r: 9,
    main: true,
    isWarn: true,
    color: "#FB923C",
    label: "Residuensatz",
    sub: "3× Hänger",
    badge: "G5 · TEMPORALLAPPEN",
    score: "3× Hänger",
    title: "Residuensatz-Herleitung hakt",
    body: "3× Abbruch bei Schritt 3. 60-Sek-A/B-Training empfohlen.",
    links: "A/B bereit",
    impact: "Priorität Hoch",
    timeframeTag: "7d",
  },
  {
    id: "g6_cur",
    region: "G6",
    x: 96,
    y: 88,
    z: -28,
    r: 9,
    main: true,
    isNew: true,
    color: "#FB923C",
    label: "Reflector & Undo",
    sub: "vor 4 Min.",
    subSim: "NEU · 3 Bereiche",
    badge: "G6 · KLEINHIRN",
    score: "Aktiv",
    scoreSim: "3 Bereiche · Undo",
    title: "Curator-Protokoll (G6)",
    body: "Protokolliert persönliche Updates leise im Hintergrund. 1-Klick-Undo jederzeit bereit.",
    bodySim: "Hat 3 Auto-Updates (G3 Stil, G4 Optik +1, G5 Stand) protokolliert · 0 Gold-Rückfragen nötig.",
    links: "3 Deltas",
    impact: "1-Klick-Undo",
    timeframeTag: "last",
  },
  {
    id: "g6_ab",
    region: "G6",
    x: 118,
    y: 78,
    z: 32,
    r: 5,
    main: false,
    color: "#FDBA74",
    label: "A/B-Verlauf",
    sub: "G6 · Archiv",
    badge: "G6 · KLEINHIRN",
    score: "Bereit",
    title: "A/B-Kalibrierungsverlauf",
    body: "Speichert gewonnene Vergleichs-Tests für deinen Lernstil.",
    links: "1 aktiv",
    impact: "Bereit",
    timeframeTag: "all",
  },
];

const NODE_BY_ID: Record<string, CortexNode> = Object.fromEntries(NODES.map((n) => [n.id, n]));

const EDGES: readonly EdgeDef[] = [
  ["g1_loop", "g1_try", "#FACC15", false],
  ["g1_loop", "g1_help", "#FACC15", false],
  ["g1_loop", "g3_bild", "#22D3EE", true],
  ["g1_loop", "g4_optik", "#FACC15", true],
  ["g1_loop", "g2_strahl", "#A78BFA", true],
  ["g3_bild", "g3_regler", "#22D3EE", false],
  ["g3_bild", "g3_claude", "#22D3EE", false],
  ["g3_bild", "g4_optik", "#FACC15", true],
  ["g3_bild", "g4_qm", "#60A5FA", false],
  ["g3_ziel", "g4_ana", "#FB923C", true],
  ["g4_optik", "g4_rad", "#60A5FA", false],
  ["g4_optik", "g5_brew", "#34D399", true],
  ["g4_optik", "g5_snell", "#34D399", false],
  ["g4_ana", "g4_alt", "#60A5FA", false],
  ["g4_ana", "g5_res", "#FB923C", true],
  ["g4_qm", "g5_qm", "#34D399", false],
  ["g2_strahl", "g2_komplex", "#A78BFA", false],
  ["g2_strahl", "g2_herl", "#A78BFA", false],
  ["g2_strahl", "g4_optik", "#A78BFA", true],
  ["g2_komplex", "g4_ana", "#A78BFA", false],
  ["g5_brew", "g6_cur", "#34D399", true],
  ["g5_res", "g6_ab", "#FB923C", true],
  ["g6_cur", "g6_ab", "#FB923C", false],
];

const SIM_UPDATED_IDS = new Set(["g4_optik", "g5_brew", "g3_bild", "g6_cur"]);

function classifyLobe(x: number, y: number, z: number): RegionId {
  if (Math.hypot(x, y - 12, z) < 42) return "G1";
  if (x < -46 && y < 38) return "G3";
  if (x > 64 && y < 52) return "G2";
  if (y >= 24) return "G5";
  return "G4";
}

function buildVolumetricPuffs(): VolPuff[] {
  const puffs: VolPuff[] = [];

  // Left & right cerebral hemispheres (lean count with pre-rendered soft glow sprites)
  for (let i = 0; i < 64; i++) {
    const u = (i * 0.61803398875) % 1;
    const v = i / 64;
    const theta = u * Math.PI * 2;
    const phi = Math.acos(2 * v - 1);
    const hemi = i % 2 === 0 ? -1 : 1;
    const sx = Math.sin(phi) * Math.cos(theta);
    const sy = Math.cos(phi);
    const sz = Math.abs(Math.sin(phi) * Math.sin(theta)) * hemi;
    const x = sx * 144;
    const y = sy * 84 - (sx < -0.15 ? 4 : 10);
    const z = sz * 74 + hemi * 12;
    puffs.push({
      x,
      y,
      z,
      rad: 38 + (i % 4) * 4,
      region: classifyLobe(x, y, z),
      alpha: 0.14,
    });
  }

  // Cerebellum (G6)
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * Math.PI * 2;
    const b = (((i * 5) % 11) / 11) * Math.PI;
    puffs.push({
      x: 86 + Math.sin(b) * Math.cos(a) * 38,
      y: 74 + Math.cos(b) * 26,
      z: Math.sin(b) * Math.sin(a) * 44,
      rad: 30,
      region: "G6",
      alpha: 0.16,
    });
  }

  // Brainstem (G1)
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    puffs.push({
      x: 28 + t * 18,
      y: 46 + t * 88,
      z: 0,
      rad: 21 - t * 6,
      region: "G1",
      alpha: 0.16,
    });
  }

  // Dedicated lobe centroid glows so all 6 regions (G1–G6) read clearly in 3D space
  for (const reg of REGIONS) {
    if (reg.id === "G1") continue; // Keep center clean (no big yellow smudge in the middle)
    puffs.push({
      x: reg.centroid[0],
      y: reg.centroid[1],
      z: reg.centroid[2],
      rad: 52,
      region: reg.id,
      alpha: 0.16,
      isCore: true,
    });
  }

  return puffs;
}

interface BrainVolumeLobe {
  cx: number;
  cy: number;
  cz: number;
  ax: number;
  ay: number;
  az: number;
  rgb: [number, number, number];
  strength: number;
}

interface ProjectedLobe {
  sx: number;
  sy: number;
  pz: number;
  rMajor: number;
  rMinor: number;
  angle: number;
  rgb: [number, number, number];
  strength: number;
}

/**
 * Continuous anatomical 3D brain lobes (left/right cerebral hemispheres, frontal crown, temporal belly,
 * cerebellum, brainstem). Analytical 3D-ellipsoid projection rotates smoothly in 3D with ZERO flickering.
 */
const BRAIN_VOLUME_LOBES: readonly BrainVolumeLobe[] = [
  // Left & right main cerebral hemispheres
  { cx: -4, cy: -12, cz: -34, ax: 146, ay: 80, az: 56, rgb: [147, 197, 253], strength: 0.92 },
  { cx: -4, cy: -12, cz: 34, ax: 146, ay: 80, az: 56, rgb: [147, 197, 253], strength: 0.92 },
  // Left & right frontal-parietal upper domes (sculpted crown)
  { cx: -50, cy: -26, cz: -28, ax: 96, ay: 68, az: 46, rgb: [165, 212, 255], strength: 0.7 },
  { cx: -50, cy: -26, cz: 28, ax: 96, ay: 68, az: 46, rgb: [165, 212, 255], strength: 0.7 },
  // Left & right temporal lobes (lower side curves)
  { cx: -22, cy: 36, cz: -48, ax: 82, ay: 42, az: 38, rgb: [147, 197, 253], strength: 0.65 },
  { cx: -22, cy: 36, cz: 48, ax: 82, ay: 42, az: 38, rgb: [147, 197, 253], strength: 0.65 },
  // Left & right cerebellum lobes (G6, rear-bottom)
  { cx: 88, cy: 74, cz: -26, ax: 48, ay: 32, az: 36, rgb: [251, 146, 60], strength: 0.78 },
  { cx: 88, cy: 74, cz: 26, ax: 48, ay: 32, az: 36, rgb: [251, 146, 60], strength: 0.78 },
  // Brainstem descending (G1)
  { cx: 28, cy: 68, cz: 0, ax: 24, ay: 36, az: 22, rgb: [148, 179, 214], strength: 0.7 },
  { cx: 38, cy: 108, cz: 0, ax: 18, ay: 32, az: 18, rgb: [148, 179, 214], strength: 0.62 },
];

/**
 * Exact analytical projection of a 3D axis-aligned ellipsoid into a smooth 2D ellipse.
 * Pure continuous trigonometry — never snaps across sectors, so 0% flickering at any angle.
 */
function projectLobe3D(
  lobe: BrainVolumeLobe,
  yaw: number,
  pitch: number,
  zoom: number,
  fsBoost: number,
  centerX: number,
  centerY: number,
  panX: number,
  panY: number,
): ProjectedLobe {
  const cy = Math.cos(yaw);
  const sy = Math.sin(yaw);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);

  const rot = (x: number, y: number, z: number) => {
    const x1 = x * cy - z * sy;
    const z1 = x * sy + z * cy;
    const y2 = y * cp - z1 * sp;
    const z2 = y * sp + z1 * cp;
    return { x: x1, y: y2, z: z2 };
  };

  const c = rot(lobe.cx, lobe.cy, lobe.cz);
  const fov = 460;
  const scale = (fov / (fov + c.z)) * zoom * fsBoost;

  const u = rot(lobe.ax, 0, 0);
  const v = rot(0, lobe.ay, 0);
  const w = rot(0, 0, lobe.az);

  const ux = u.x * scale;
  const uy = u.y * scale;
  const vx = v.x * scale;
  const vy = v.y * scale;
  const wx = w.x * scale;
  const wy = w.y * scale;

  const mxx = ux * ux + vx * vx + wx * wx;
  const myy = uy * uy + vy * vy + wy * wy;
  const mxy = ux * uy + vx * vy + wx * wy;

  const trace = mxx + myy;
  const diff = mxx - myy;
  const disc = Math.hypot(diff, 2 * mxy);
  const rMajor = Math.sqrt(Math.max(4, (trace + disc) * 0.5));
  const rMinor = Math.sqrt(Math.max(4, (trace - disc) * 0.5));
  const angle = 0.5 * Math.atan2(2 * mxy, diff);

  return {
    sx: centerX + panX + c.x * scale,
    sy: centerY + panY + c.y * scale,
    pz: c.z,
    rMajor,
    rMinor,
    angle,
    rgb: lobe.rgb,
    strength: lobe.strength,
  };
}

/**
 * Draws the translucent 3D Fresnel glass brain volume with a soft feathered outer edge
 * (no harsh cookie-cutter border; gently fades out around the glass shell).
 */
function drawVolumetricGlassShell(
  ctx: CanvasRenderingContext2D,
  lobes: readonly ProjectedLobe[],
  pass: "back" | "front",
) {
  for (const l of lobes) {
    const [r, g, b] = l.rgb;
    ctx.save();
    ctx.translate(l.sx, l.sy);
    ctx.rotate(l.angle);
    ctx.scale(l.rMajor, l.rMinor);

    if (pass === "back") {
      // Translucent 3D volume: nearly clear core, gentle Fresnel grazing rim, softly fading out past 1.0
      const grad = ctx.createRadialGradient(-0.18, -0.22, 0.06, 0, 0, 1.08);
      grad.addColorStop(0, `rgba(${r}, ${g}, ${b}, ${(0.018 * l.strength).toFixed(3)})`);
      grad.addColorStop(0.58, `rgba(${r}, ${g}, ${b}, ${(0.055 * l.strength).toFixed(3)})`);
      grad.addColorStop(0.84, `rgba(${r}, ${g}, ${b}, ${(0.155 * l.strength).toFixed(3)})`);
      grad.addColorStop(0.95, `rgba(${r}, ${g}, ${b}, ${(0.21 * l.strength).toFixed(3)})`);
      grad.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(0, 0, 1.08, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Subtle top-left 3D glass dome specular highlight so neurons unmistakably sit INSIDE the volume
      const glint = ctx.createRadialGradient(-0.34, -0.36, 0.02, -0.24, -0.26, 0.72);
      glint.addColorStop(0, `rgba(226, 240, 255, ${(0.085 * l.strength).toFixed(3)})`);
      glint.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${(0.025 * l.strength).toFixed(3)})`);
      glint.addColorStop(1, "rgba(147, 197, 253, 0)");
      ctx.fillStyle = glint;
      ctx.beginPath();
      ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

/**
 * Draws the soft feathered 3D brain volume alpha mask (used with `destination-in` on the glow layer)
 * so lobe auras and growth ripples gently fade out across the 3D shell instead of hard-clipping.
 */
function drawFeatheredVolumeMask(ctx: CanvasRenderingContext2D, lobes: readonly ProjectedLobe[]) {
  ctx.save();
  ctx.globalCompositeOperation = "source-over";
  for (const l of lobes) {
    ctx.save();
    ctx.translate(l.sx, l.sy);
    ctx.rotate(l.angle);
    ctx.scale(l.rMajor, l.rMinor);
    const maskGrad = ctx.createRadialGradient(0, 0, 0.08, 0, 0, 1.12);
    maskGrad.addColorStop(0, "rgba(255, 255, 255, 1)");
    maskGrad.addColorStop(0.76, "rgba(255, 255, 255, 0.96)");
    maskGrad.addColorStop(0.94, "rgba(255, 255, 255, 0.42)");
    maskGrad.addColorStop(1, "rgba(255, 255, 255, 0)");
    ctx.fillStyle = maskGrad;
    ctx.beginPath();
    ctx.arc(0, 0, 1.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
  ctx.restore();
}

const VOL_PUFFS = buildVolumetricPuffs();
const INNER_CLOUD_FIT = 0.88;

export function projiziere3dPunkt(
  x: number,
  y: number,
  z: number,
  cam: { yaw: number; pitch: number; zoom: number; panX: number; panY: number },
  viewW: number,
  viewH: number,
  isFullscreen: boolean,
  fit = INNER_CLOUD_FIT,
) {
  const fx = x * fit;
  const fy = y * fit;
  const fz = z * fit;
  const cy = Math.cos(cam.yaw);
  const sy = Math.sin(cam.yaw);
  const cp = Math.cos(cam.pitch);
  const sp = Math.sin(cam.pitch);
  const x1 = fx * cy - fz * sy;
  const z1 = fx * sy + fz * cy;
  const y2 = fy * cp - z1 * sp;
  const z2 = fy * sp + z1 * cp;
  const fov = 460;
  const fsBoost = isFullscreen ? Math.min(1.45, Math.min(viewW / 860, viewH / 460)) : 1;
  const scale = (fov / (fov + z2)) * cam.zoom * fsBoost;
  // In fullscreen, shift brain slightly left so it sits cleanly centered beside the slim right Inspector.
  const centerX = isFullscreen ? (viewW - 260) / 2 : viewW / 2;
  return {
    sx: centerX + cam.panX + x1 * scale,
    sy: viewH / 2 + cam.panY + y2 * scale,
    pz: z2,
    scale,
  };
}

function schnittFlaeche(a: Rechteck2D, b: Rechteck2D): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? w * h : 0;
}

function gesamtUeberlappung(r: Rechteck2D, belegt: readonly Rechteck2D[]): number {
  let sum = 0;
  for (const b of belegt) sum += schnittFlaeche(r, b);
  return sum;
}

function begrenzeBox(cx: number, cy: number, w: number, h: number, b: Rechteck2D): Rechteck2D {
  const hw = w / 2;
  const hh = h / 2;
  const x = Math.max(b.x0 + hw, Math.min(b.x1 - hw, cx));
  const y = Math.max(b.y0 + hh, Math.min(b.y1 - hh, cy));
  return { x0: x - hw, y0: y - hh, x1: x + hw, y1: y + hh };
}

const PILL_VERSATZ: ReadonlyArray<readonly [number, number]> = [
  [0, 0],
  [0, -24],
  [0, 24],
  [-40, 0],
  [40, 0],
  [0, -48],
  [0, 48],
  [-64, -24],
  [64, -24],
  [-64, 24],
  [64, 24],
  [0, -72],
  [0, 72],
];

/**
 * Resolves 2D collisions for floating region pills (G1–G6) and neuron labels so labels never
 * cover each other or hide behind the fullscreen inspector.
 */
export function platziere3dOverlays<P extends { region: { id: RegionId }; sx: number; sy: number; pz: number; w: number; h: number }>(
  pills: P[],
  labels: readonly LabelKandidat3D[],
  dots: ReadonlyArray<{ x: number; y: number; dotR: number }>,
  bounds: Rechteck2D,
  activeRegion: RegionId | "all",
  measureText: (text: string, font: string) => number,
): { pills: P[]; labels: PlatzierteBeschriftung[] } {
  const belegtText: Rechteck2D[] = [];
  const belegtDots: Rechteck2D[] = dots.map((d) => ({
    x0: d.x - d.dotR - 2,
    y0: d.y - d.dotR - 2,
    x1: d.x + d.dotR + 2,
    y1: d.y + d.dotR + 2,
  }));

  // 1. Place region pills (focused region and front-most first)
  const pillOrder = [...pills].sort((a, b) => {
    const af = a.region.id === activeRegion ? 0 : 1;
    const bf = b.region.id === activeRegion ? 0 : 1;
    return af - bf || a.pz - b.pz;
  });
  for (const pill of pillOrder) {
    let bestBox = begrenzeBox(pill.sx, pill.sy, pill.w, pill.h, bounds);
    let bestScore = Infinity;
    for (const [dx, dy] of PILL_VERSATZ) {
      const box = begrenzeBox(pill.sx + dx, pill.sy + dy, pill.w, pill.h, bounds);
      const textHit = gesamtUeberlappung(box, belegtText);
      const dotHit = gesamtUeberlappung(box, belegtDots);
      const score = textHit * 100 + dotHit;
      if (score === 0) {
        bestBox = box;
        break;
      }
      if (score < bestScore) {
        bestScore = score;
        bestBox = box;
      }
    }
    pill.sx = (bestBox.x0 + bestBox.x1) / 2;
    pill.sy = (bestBox.y0 + bestBox.y1) / 2;
    belegtText.push({ x0: bestBox.x0 - 3, y0: bestBox.y0 - 3, x1: bestBox.x1 + 3, y1: bestBox.y1 + 3 });
  }

  // 2. Place neuron labels around their dots (mustShow and front-most first)
  const labelOrder = [...labels].sort((a, b) => {
    const am = a.mustShow ? 0 : 1;
    const bm = b.mustShow ? 0 : 1;
    const aMain = a.main ? 0 : 1;
    const bMain = b.main ? 0 : 1;
    return am - bm || aMain - bMain || a.pz - b.pz;
  });

  const placedLabels: PlatzierteBeschriftung[] = [];
  for (const lbl of labelOrder) {
    const titleW = measureText(lbl.label, '600 9.5px Inter, system-ui, sans-serif');
    const subW = lbl.subText ? measureText(lbl.subText, '500 8.5px ui-monospace, monospace') : 0;
    const w = Math.max(titleW, subW) + 6;
    const h = lbl.subText ? 22 : 13;
    const hw = w / 2;
    const hh = h / 2;
    const { x, y, dotR } = lbl;

    const kandidaten: ReadonlyArray<readonly [number, number]> = [
      [x, y - dotR - 4 - hh],
      [x, y + dotR + 4 + hh],
      [x + dotR + 6 + hw, y],
      [x - dotR - 6 - hw, y],
      [x + dotR + 6 + hw, y - dotR - 2 - hh],
      [x - dotR - 6 - hw, y - dotR - 2 - hh],
      [x + dotR + 6 + hw, y + dotR + 2 + hh],
      [x - dotR - 6 - hw, y + dotR + 2 + hh],
      [x, y - dotR - 18 - hh],
      [x, y + dotR + 18 + hh],
      [x + 28, y - dotR - 16 - hh],
      [x - 28, y - dotR - 16 - hh],
      [x + 28, y + dotR + 16 + hh],
      [x - 28, y + dotR + 16 + hh],
    ];

    let chosen: Rechteck2D | null = null;
    let bestFallback: Rechteck2D | null = null;
    let bestScore = Infinity;

    for (const [cx, cy] of kandidaten) {
      const box = begrenzeBox(cx, cy, w, h, bounds);
      const textHit = gesamtUeberlappung(box, belegtText);
      const dotHit = gesamtUeberlappung(box, belegtDots);
      if (textHit === 0 && dotHit === 0) {
        chosen = box;
        break;
      }
      const score = textHit * 100 + dotHit;
      if (score < bestScore) {
        bestScore = score;
        bestFallback = box;
      }
    }

    if (!chosen && lbl.mustShow) chosen = bestFallback;
    if (!chosen) continue;

    belegtText.push({ x0: chosen.x0 - 3, y0: chosen.y0 - 2, x1: chosen.x1 + 3, y1: chosen.y1 + 2 });
    placedLabels.push({ ...lbl, box: chosen });
  }

  return { pills, labels: placedLabels };
}

const GROWTH_DURATION_MS = 2600;

interface GrowthPhase {
  step: number;
  label: string;
  labelEn: string;
  region: RegionId;
  nodeId: string;
  fromId: string;
  toId: string;
  color: string;
}

const GROWTH_PHASES: readonly GrowthPhase[] = [
  {
    step: 1,
    label: "1/4 · G5 Stand: Brewster-Winkel gelöst (unsicher → 94 % sitzt)",
    labelEn: "1/4 · G5 Mastery: Brewster angle solved (shaky → 94% solid)",
    region: "G5",
    nodeId: "g5_brew",
    fromId: "g5_brew",
    toId: "g6_cur",
    color: "#34D399",
  },
  {
    step: 2,
    label: "2/4 · G6 Reflector: wertet Sitzung & Hänger im Hintergrund aus",
    labelEn: "2/4 · G6 Reflector: evaluates session & blockers in the background",
    region: "G6",
    nodeId: "g6_cur",
    fromId: "g6_cur",
    toId: "g4_optik",
    color: "#FB923C",
  },
  {
    step: 3,
    label: "3/4 · G4 Fach-Cortex: +1 neue Optik-Regel (p-/s-Polarisation am Strahl)",
    labelEn: "3/4 · G4 Subject Cortex: +1 new Optics rule (p-/s-polarization on ray)",
    region: "G4",
    nodeId: "g4_optik",
    fromId: "g4_optik",
    toId: "g3_bild",
    color: "#FACC15",
  },
  {
    step: 4,
    label: "4/4 · G3 Stil: ‚Erst Bild → Formel‘ bestätigt (12×) · G1 Gold-Kern 🔒 unverändert",
    labelEn: "4/4 · G3 Style: 'Visual → formula' confirmed (12×) · G1 Gold Core 🔒 unchanged",
    region: "G3",
    nodeId: "g3_bild",
    fromId: "g3_bild",
    toId: "g1_loop",
    color: "#22D3EE",
  },
];

function zoomStufeLabel(zoom: number, sprache: AppSprache = "de"): string {
  if (zoom < 0.95) return sprache === "en" ? "Overview" : "Überblick";
  if (zoom < 1.35) return sprache === "en" ? "Topics" : "Themen";
  return "Detail";
}

function makeGlowSprite(rgb: [number, number, number], size = 64): HTMLCanvasElement | null {
  if (typeof document === "undefined") return null;
  const off = document.createElement("canvas");
  off.width = size;
  off.height = size;
  const c = off.getContext("2d");
  if (!c) return null;
  const half = size / 2;
  const g = c.createRadialGradient(half, half, 0, half, half, half);
  g.addColorStop(0, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 1)`);
  g.addColorStop(0.52, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0.45)`);
  g.addColorStop(1, `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, 0)`);
  c.fillStyle = g;
  c.fillRect(0, 0, size, size);
  return off;
}

function isAnimDisabled(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.dataset.anim === "aus";
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace("#", "");
  const num = Number.parseInt(clean, 16);
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function Icon({ name }: { name: "replay" | "spin" | "reset" | "minus" | "plus" | "fs" | "fsClose" | "undo" | "lock" | "compare" | "play" }) {
  const props = {
    width: 15,
    height: 15,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    strokeWidth: 2,
    strokeLinecap: "round" as const,
    strokeLinejoin: "round" as const,
    "aria-hidden": true,
    className: "cw-c3d-ico",
  };

  switch (name) {
    case "play":
      return (
        <svg {...props}>
          <polygon points="6 4 20 12 6 20 6 4" fill="currentColor" stroke="none" />
        </svg>
      );
    case "replay":
      return (
        <svg {...props}>
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
          <path d="M3 3v5h5" />
        </svg>
      );
    case "spin":
      return (
        <svg {...props}>
          <path d="M21 12a9 9 0 0 1-15.5 6.4" />
          <path d="M3 12a9 9 0 0 1 15.5-6.4" />
          <polyline points="17 2 19 6 15 7" />
        </svg>
      );
    case "reset":
      return (
        <svg {...props}>
          <circle cx="12" cy="12" r="3" />
          <path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" />
        </svg>
      );
    case "minus":
      return (
        <svg {...props}>
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      );
    case "plus":
      return (
        <svg {...props}>
          <line x1="12" y1="5" x2="12" y2="19" />
          <line x1="5" y1="12" x2="19" y2="12" />
        </svg>
      );
    case "fs":
      return (
        <svg {...props}>
          <path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" />
        </svg>
      );
    case "fsClose":
      return (
        <svg {...props}>
          <path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" />
        </svg>
      );
    case "undo":
      return (
        <svg {...props}>
          <path d="M9 14 4 9l5-5" />
          <path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" />
        </svg>
      );
    case "lock":
      return (
        <svg {...props}>
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
      );
    case "compare":
      return (
        <svg {...props}>
          <rect x="3" y="4" width="7" height="16" rx="1.5" />
          <rect x="14" y="4" width="7" height="16" rx="1.5" />
        </svg>
      );
  }
}

export interface GehirnVisualTabProps {
  onOeffneWerkstatt?: () => void;
  onStartAb?: () => void;
}

interface OffenerAbschluss {
  id: string;
  titel: string;
  titelEn?: string;
  zusammenfassung: string;
  zusammenfassungEn?: string;
  simuliertGehirn?: boolean;
  echt?: boolean;
  status?: EchterAbschluss["status"];
}

function knotenAusAbschluss(a: EchterAbschluss, idx: number): CortexNode {
  const winkel = idx * 1.3;
  return {
    id: `g5_echt_${a.id}`,
    region: "G5",
    x: -36 + Math.cos(winkel) * 18,
    y: 52 + Math.sin(winkel) * 14,
    z: -24 + (idx % 3) * 10,
    r: 8,
    main: false,
    isNew: true,
    color: "#34D399",
    label: a.titel,
    sub: a.status === "bestaetigt" ? "Übernommen" : "Offener Abschluss",
    badge: a.art === "uebung" ? "ÜBUNG · ABGESCHLOSSEN" : "LEKTION · ABGESCHLOSSEN",
    score: a.status === "bestaetigt" ? "Im Gehirn verknüpft" : "Bereit zum Übernehmen",
    title: a.titel,
    body: a.zusammenfassung,
    links: a.cortex ? `Cortex · ${a.cortex}` : "Abgeschlossene Sitzung",
    impact: a.status === "bestaetigt" ? "Ins Gehirn übernommen" : "Wartet auf Bestätigung",
    timeframeTag: "last",
  };
}

const OFFENE_ABSCHLUESSE: readonly (OffenerAbschluss & { titelEn: string; zusammenfassungEn: string })[] = [
  {
    id: "optik-brewster",
    titel: "Optik · Brewster-Winkel",
    titelEn: "Optics · Brewster angle",
    zusammenfassung: "G5 94 % sitzt · G4 Optik +1 · G3 Erst Bild → Formel",
    zusammenfassungEn: "G5 94% solid · G4 Optics +1 · G3 Visual → formula",
    simuliertGehirn: true,
  },
  {
    id: "ana3-residuensatz",
    titel: "Analysis III · Residuensatz",
    titelEn: "Analysis III · Residue theorem",
    zusammenfassung: "G5 Polstellen-Check · G4 Analysis III +1",
    zusammenfassungEn: "G5 Pole check · G4 Analysis III +1",
  },
];

export function GehirnVisualTab({ onOeffneWerkstatt, onStartAb }: GehirnVisualTabProps = {}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const spracheRef = useRef<AppSprache>(sprache);
  spracheRef.current = sprache;
  const echteAbschluesse = useSyncExternalStore(abschlussBus.abonniere, abschlussBus.liste, abschlussBus.liste);
  const echteKnoten = useMemo(
    () => echteAbschluesse.filter((a) => a.status !== "weg").map((a, idx) => knotenAusAbschluss(a, idx)),
    [echteAbschluesse],
  );
  const alleNodes = useMemo(() => [...NODES, ...echteKnoten], [echteKnoten]);
  const alleNodeById = useMemo(() => Object.fromEntries(alleNodes.map((n) => [n.id, n])) as Record<string, CortexNode>, [alleNodes]);
  const [selectedId, setSelectedId] = useState<string>(() => (echteKnoten[0] ? echteKnoten[0].id : "g4_optik"));
  const [activeRegion, setActiveRegion] = useState<RegionId | "all">("all");
  const [timeframe, setTimeframe] = useState<Timeframe>("last");
  const [simuliert, setSimuliert] = useState<boolean>(false);
  const [abschlussStand, setAbschlussStand] = useState<Record<string, "offen" | "bestaetigt" | "weg">>({
    "optik-brewster": "offen",
    "ana3-residuensatz": "offen",
  });
  const [undoneIds, setUndoneIds] = useState<Set<string>>(() => new Set());
  const [zoomPct, setZoomPct] = useState<number>(Math.round(DEFAULT_CAMERA.zoom * 100));
  const [growthPhaseIdx, setGrowthPhaseIdx] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [abFallbackOpen, setAbFallbackOpen] = useState<boolean>(false);
  const [abNote, setAbNote] = useState<string | null>(null);
  const [curatorEntscheid, setCuratorEntscheid] = useState<Record<string, "ok" | "nein">>({});
  const [animAus, setAnimAus] = useState<boolean>(() => isAnimDisabled());

  useEffect(() => {
    const neu = echteKnoten[0];
    if (neu) setSelectedId(neu.id);
  }, [echteKnoten[0]?.id]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const angleRef = useRef<HTMLSpanElement | null>(null);
  const scheduleRenderRef = useRef<() => void>(() => {});
  const growthPhaseRef = useRef<number | null>(null);

  // Mutable 3D camera + interaction state for smooth 60fps rendering without React churn
  const camRef = useRef({
    yaw: DEFAULT_CAMERA.yaw,
    pitch: DEFAULT_CAMERA.pitch,
    zoom: DEFAULT_CAMERA.zoom,
    panX: DEFAULT_CAMERA.panX,
    panY: DEFAULT_CAMERA.panY,
    targetYaw: null as number | null,
    targetPitch: null as number | null,
    isDragging: false,
    dragMoved: false,
    dragMode: "rotate" as "rotate" | "pan",
    lastMX: 0,
    lastMY: 0,
    growthStart: 0,
    projectedNodes: [] as ProjectedNode[],
    projectedPills: [] as ProjectedPill[],
  });

  // Keep latest reactive values accessible to the rAF draw loop
  const stateRef = useRef({
    selectedId,
    activeRegion,
    timeframe,
    simuliert,
    undoneIds,
    animAus,
    alleNodes,
  });
  stateRef.current = {
    selectedId,
    activeRegion,
    timeframe,
    simuliert,
    undoneIds,
    animAus,
    alleNodes,
  };

  const renderFrameRef = useRef<(now: number) => void>(() => {});

  const aimCameraAt = useCallback((yaw: number, pitch: number) => {
    const cam = camRef.current;
    if (isAnimDisabled()) {
      cam.yaw = yaw;
      cam.pitch = pitch;
      cam.targetYaw = null;
      cam.targetPitch = null;
    } else {
      cam.targetYaw = yaw;
      cam.targetPitch = pitch;
    }
    scheduleRenderRef.current();
  }, []);

  const focusRegion = useCallback(
    (region: RegionId | "all") => {
      setActiveRegion(region);
      if (region === "all") {
        aimCameraAt(DEFAULT_CAMERA.yaw, DEFAULT_CAMERA.pitch);
        return;
      }
      const meta = REGION_BY_ID[region];
      setSelectedId(meta.mainNodeId);
      aimCameraAt(meta.camera.yaw, meta.camera.pitch);
    },
    [aimCameraAt],
  );

  const selectNode = useCallback(
    (id: string, focusItsRegion = false) => {
      const node = NODE_BY_ID[id];
      if (!node) return;
      setSelectedId(id);
      if (focusItsRegion) {
        setActiveRegion(node.region);
      }
      const meta = REGION_BY_ID[node.region];
      aimCameraAt(meta.camera.yaw, meta.camera.pitch);
    },
    [aimCameraAt],
  );

  const replayGrowth = useCallback(() => {
    setActiveRegion("all");
    camRef.current.growthStart = performance.now();
    growthPhaseRef.current = 0;
    setGrowthPhaseIdx(0);
    setSelectedId(GROWTH_PHASES[0].nodeId);
    aimCameraAt(DEFAULT_CAMERA.yaw, DEFAULT_CAMERA.pitch);
    scheduleRenderRef.current();
  }, [aimCameraAt]);

  const toggleSimulation = useCallback(() => {
    setSimuliert((prev) => {
      const next = !prev;
      if (next) {
        setUndoneIds(new Set());
        setSelectedId("g4_optik");
        setActiveRegion("all");
        camRef.current.growthStart = performance.now();
        aimCameraAt(REGION_BY_ID.G4.camera.yaw, REGION_BY_ID.G4.camera.pitch);
      } else {
        setUndoneIds(new Set());
      }
      return next;
    });
  }, [aimCameraAt]);

  const toggleUndoNode = useCallback((nodeId: string) => {
    const node = NODE_BY_ID[nodeId];
    if (!node || node.region === "G1") return;
    setUndoneIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) next.delete(nodeId);
      else next.add(nodeId);
      return next;
    });
  }, []);

  const adjustZoom = useCallback((delta: number) => {
    const cam = camRef.current;
    cam.zoom = Math.max(0.65, Math.min(2.25, Number((cam.zoom + delta).toFixed(2))));
    setZoomPct(Math.round(cam.zoom * 100));
    scheduleRenderRef.current();
  }, []);

  const resetCamera = useCallback(() => {
    const cam = camRef.current;
    cam.yaw = DEFAULT_CAMERA.yaw;
    cam.pitch = DEFAULT_CAMERA.pitch;
    cam.zoom = DEFAULT_CAMERA.zoom;
    cam.panX = DEFAULT_CAMERA.panX;
    cam.panY = DEFAULT_CAMERA.panY;
    cam.targetYaw = null;
    cam.targetPitch = null;
    setActiveRegion("all");
    setZoomPct(Math.round(DEFAULT_CAMERA.zoom * 100));
    scheduleRenderRef.current();
  }, []);

  // Watch :root[data-anim="aus"]
  useEffect(() => {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
    const obs = new MutationObserver(() => {
      const off = isAnimDisabled();
      setAnimAus(off);
    });
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-anim"] });
    return () => obs.disconnect();
  }, []);

  // Escape key closes fullscreen or fallback modal
  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") {
        setIsFullscreen(false);
        setAbFallbackOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // 3D Canvas renderer (on-demand rendering = 0% CPU when idle, pre-rendered glow sprites, dynamic fullscreen size)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return; // Safe guard for happy-dom / JSDOM

    // Build pre-rendered glow sprites once per region (avoids 100+ radial gradients per frame!)
    const sprites = new Map<RegionId, HTMLCanvasElement>();
    for (const reg of REGIONS) {
      const r = Math.round(reg.rgb[0] * 0.78 + 52 * 0.22);
      const g = Math.round(reg.rgb[1] * 0.78 + 112 * 0.22);
      const b = Math.round(reg.rgb[2] * 0.78 + 225 * 0.22);
      const sp = makeGlowSprite([r, g, b], 64);
      if (sp) sprites.set(reg.id, sp);
    }
    const coreSprite = makeGlowSprite([250, 204, 21], 64);

    // Offscreen layers for soft feathered glow masking (unioned 3D volume mask — no hard clip border!)
    const glowCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    const glowCtx = glowCanvas?.getContext("2d") ?? null;
    const maskCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    const maskCtx = maskCanvas?.getContext("2d") ?? null;

    let viewW = CANVAS_W;
    let viewH = CANVAS_H;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const syncSize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      if (isFullscreen) {
        viewW = Math.max(640, window.innerWidth || CANVAS_W);
        viewH = Math.max(420, window.innerHeight || CANVAS_H);
      } else {
        viewW = CANVAS_W;
        viewH = CANVAS_H;
      }
      const pw = Math.round(viewW * dpr);
      const ph = Math.round(viewH * dpr);
      canvas.width = pw;
      canvas.height = ph;
      if (glowCanvas) {
        glowCanvas.width = pw;
        glowCanvas.height = ph;
      }
      if (maskCanvas) {
        maskCanvas.width = pw;
        maskCanvas.height = ph;
      }
    };
    syncSize();

    const project3D = (x: number, y: number, z: number, fit = INNER_CLOUD_FIT) =>
      projiziere3dPunkt(x, y, z, camRef.current, viewW, viewH, isFullscreen, fit);

    let rafId = 0;

    const draw = (now: number): boolean => {
      const cam = camRef.current;
      const st = stateRef.current;
      let needsNext = false;

      // Smoothly rotate camera toward target lobe when clicked
      if (cam.targetYaw !== null && cam.targetPitch !== null && !cam.isDragging) {
        const dyaw = shortestAngleDiff(cam.yaw, cam.targetYaw);
        const dpitch = cam.targetPitch - cam.pitch;
        if (Math.abs(dyaw) < 0.008 && Math.abs(dpitch) < 0.008) {
          cam.yaw = cam.targetYaw;
          cam.pitch = cam.targetPitch;
          cam.targetYaw = null;
          cam.targetPitch = null;
        } else {
          cam.yaw += dyaw * 0.14;
          cam.pitch += dpitch * 0.14;
          needsNext = true;
        }
      }

      if (angleRef.current) {
        const degY = Math.round((((cam.yaw * 180) / Math.PI) % 360 + 360) % 360);
        const degP = Math.round((cam.pitch * 180) / Math.PI);
        angleRef.current.textContent = `${spracheRef.current === "en" ? "3D angle" : "3D-Winkel"}: ${degY}° / ${degP}°`;
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      // Deep black/observatory background (crisp in both Light & Dark Brainfog themes)
      ctx.fillStyle = "#050912";
      ctx.fillRect(0, 0, viewW, viewH);

      // 4-Phase Growth playback (4.8s total: G5 → G6 → G4 → G3, while G1 stays protected)
      const growthRaw = cam.growthStart > 0 ? (now - cam.growthStart) / GROWTH_DURATION_MS : 2;
      const growthActive = !st.animAus && growthRaw >= 0 && growthRaw <= 1;
      let activeGrowthPhase: GrowthPhase | null = null;
      let phaseProgress = 0;
      if (growthActive) {
        needsNext = true;
        const pIdx = Math.min(GROWTH_PHASES.length - 1, Math.floor(growthRaw * GROWTH_PHASES.length));
        activeGrowthPhase = GROWTH_PHASES[pIdx];
        phaseProgress = (growthRaw * GROWTH_PHASES.length) - pIdx;
        if (growthPhaseRef.current !== pIdx) {
          growthPhaseRef.current = pIdx;
          setGrowthPhaseIdx(pIdx);
          setSelectedId(activeGrowthPhase.nodeId);
        }
      } else if (growthPhaseRef.current !== null) {
        growthPhaseRef.current = null;
        setGrowthPhaseIdx(null);
      }

      // Semantic Zoom Level of Detail (LOD):
      // 0 = Überblick (<0.95): lobes + G1–G6 pills + quiet skeleton
      // 1 = Themen (0.95..1.35): main neurons + selected labels
      // 2 = Detail (>=1.35): all 21 neurons + sublabels & metrics
      const lod: 0 | 1 | 2 = cam.zoom < 0.95 ? 0 : cam.zoom < 1.35 ? 1 : 2;

      // 1. Continuous analytical 3D volumetric glass brain (true 3D volume, 0% flickering, soft feathered edge)
      const fsBoost = isFullscreen ? Math.min(1.45, Math.min(viewW / 860, viewH / 460)) : 1;
      const centerX = isFullscreen ? (viewW - 260) / 2 : viewW / 2;
      const centerY = viewH / 2;
      const projectedLobes: ProjectedLobe[] = BRAIN_VOLUME_LOBES.map((lobe) =>
        projectLobe3D(lobe, cam.yaw, cam.pitch, cam.zoom, fsBoost, centerX, centerY, cam.panX, cam.panY),
      ).sort((a, b) => b.pz - a.pz);

      drawVolumetricGlassShell(ctx, projectedLobes, "back");

      // 3. Project all neurons (including real completed lessons) inside the 3D volume
      const projectedNodes: ProjectedNode[] = st.alleNodes.map((n) => ({
        ...n,
        ...project3D(n.x, n.y, n.z),
      }));
      cam.projectedNodes = projectedNodes;
      const projMap: Record<string, ProjectedNode> = Object.fromEntries(projectedNodes.map((n) => [n.id, n]));

      // 2. Soft regional lobe aura + growth ripples rendered onto offscreen layer and soft-feathered
      // against the unioned 3D brain volume (gently fades out across the 3D boundary — no harsh clip cut!)
      const targetGlow = glowCtx ?? ctx;
      if (glowCtx && glowCanvas && maskCtx && maskCanvas) {
        glowCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        glowCtx.globalCompositeOperation = "source-over";
        glowCtx.globalAlpha = 1;
        glowCtx.clearRect(0, 0, viewW, viewH);

        maskCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        maskCtx.globalCompositeOperation = "source-over";
        maskCtx.globalAlpha = 1;
        maskCtx.clearRect(0, 0, viewW, viewH);
        drawFeatheredVolumeMask(maskCtx, projectedLobes);
      }

      const projVol = VOL_PUFFS.map((p) => ({ ...p, ...project3D(p.x, p.y, p.z) })).sort((a, b) => b.pz - a.pz);
      for (const p of projVol) {
        const sprite = sprites.get(p.region);
        if (!sprite) continue;
        const isFocusRegion = st.activeRegion === "all" || st.activeRegion === p.region;
        const isSelectedLobe = st.activeRegion === p.region;
        const isGrowthLobe = activeGrowthPhase?.region === p.region;

        const rr = Math.max(6, p.rad * 0.78 * p.scale);
        let alpha = p.alpha;
        if (isGrowthLobe) alpha *= 1.65 + 0.45 * Math.sin(phaseProgress * Math.PI);
        else if (isSelectedLobe) alpha *= 1.42;
        else if (growthActive) alpha *= 0.35;
        else if (!isFocusRegion) alpha *= 0.22;

        targetGlow.globalAlpha = Math.min(0.55, alpha);
        targetGlow.drawImage(sprite, p.sx - rr, p.sy - rr, rr * 2, rr * 2);
      }

      // Growth ripple rings also go through the soft feathered 3D volume mask
      if (activeGrowthPhase) {
        const activeN = projMap[activeGrowthPhase.nodeId];
        if (activeN) {
          const [rr, rg, rb] = hexToRgbTuple(activeGrowthPhase.color);
          const ring1 = (10 + phaseProgress * 46) * activeN.scale;
          const ring2 = (4 + phaseProgress * 26) * activeN.scale;
          targetGlow.globalAlpha = 1;
          targetGlow.strokeStyle = `rgba(${rr}, ${rg}, ${rb}, ${(1 - phaseProgress) * 0.95})`;
          targetGlow.lineWidth = 2.6;
          targetGlow.beginPath();
          targetGlow.arc(activeN.sx, activeN.sy, ring1, 0, Math.PI * 2);
          targetGlow.stroke();

          targetGlow.strokeStyle = `rgba(${rr}, ${rg}, ${rb}, ${(1 - phaseProgress * 0.7) * 0.65})`;
          targetGlow.lineWidth = 1.6;
          targetGlow.beginPath();
          targetGlow.arc(activeN.sx, activeN.sy, ring2, 0, Math.PI * 2);
          targetGlow.stroke();
        }
      }

      // Selected / growth neuron glow halos also fade softly inside the 3D volume mask
      const sortedNodes = [...projectedNodes].sort((a, b) => b.pz - a.pz);
      for (const n of sortedNodes) {
        const isSelected = n.id === st.selectedId;
        const isGrowthNode = activeGrowthPhase?.nodeId === n.id;
        if (!isSelected && !isGrowthNode) continue;
        const baseSize = lod === 0 ? (n.main ? 2.4 : 1.4) : n.main ? 3.2 : 1.9;
        const dotR = (isGrowthNode ? baseSize * 1.45 : baseSize) * Math.min(1.25, n.scale);
        const depthAlpha = Math.max(0.35, Math.min(1, 0.9 - n.pz / 340));
        const auraR = dotR * (isGrowthNode ? 4.2 : 3.1);
        if (coreSprite) {
          targetGlow.globalAlpha = depthAlpha * (isGrowthNode ? 0.85 : 0.6);
          targetGlow.drawImage(coreSprite, n.sx - auraR, n.sy - auraR, auraR * 2, auraR * 2);
        }
      }
      targetGlow.globalAlpha = 1;

      if (glowCtx && glowCanvas && maskCanvas) {
        glowCtx.globalCompositeOperation = "destination-in";
        glowCtx.drawImage(maskCanvas, 0, 0, viewW, viewH);
        glowCtx.globalCompositeOperation = "source-over";
        ctx.drawImage(glowCanvas, 0, 0, viewW, viewH);
      }

      // 4. Synaptic edges + gentle living neural pulses ("wabernde Verbindungen")
      EDGES.forEach(([fromId, toId, edgeColor, isPrimary], edgeIdx) => {
        const a = projMap[fromId];
        const b = projMap[toId];
        if (!a || !b) return;

        const touchesSelected = fromId === st.selectedId || toId === st.selectedId;
        const inActiveRegion =
          st.activeRegion !== "all" && (a.region === st.activeRegion || b.region === st.activeRegion);
        const isGrowthEdge =
          activeGrowthPhase !== null &&
          ((fromId === activeGrowthPhase.fromId && toId === activeGrowthPhase.toId) ||
            (fromId === activeGrowthPhase.toId && toId === activeGrowthPhase.fromId));

        if (lod === 0 && !isPrimary && !touchesSelected && !inActiveRegion && !isGrowthEdge) return;

        const highlighted = touchesSelected || inActiveRegion || isGrowthEdge;
        const dimmed = (st.activeRegion !== "all" && !inActiveRegion && !touchesSelected) || (growthActive && !isGrowthEdge);

        const [er, eg, eb] = hexToRgbTuple(edgeColor);
        const shimmer = !st.animAus && !dimmed ? 0.06 * Math.sin(now * 0.0018 + edgeIdx * 1.1) : 0;
        const baseAlpha = Math.max(
          0.05,
          (isGrowthEdge ? 0.92 : dimmed ? 0.08 : highlighted ? 0.72 : isPrimary ? 0.3 : 0.16) + shimmer,
        );

        ctx.strokeStyle = `rgba(${er}, ${eg}, ${eb}, ${baseAlpha})`;
        ctx.lineWidth = isGrowthEdge ? 2.4 : highlighted ? 1.35 : 0.85;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();

        // Subtle gliding energy spark on primary/highlighted connections so the network feels alive
        if (!st.animAus && !dimmed && !growthActive && (isPrimary || highlighted)) {
          const t = (now * 0.00024 + edgeIdx * 0.19) % 1;
          const px = a.sx + (b.sx - a.sx) * t;
          const py = a.sy + (b.sy - a.sy) * t;
          const pulseAlpha = Math.sin(t * Math.PI) * (highlighted ? 0.85 : 0.52);
          ctx.fillStyle = `rgba(${er}, ${eg}, ${eb}, ${pulseAlpha})`;
          ctx.beginPath();
          ctx.arc(px, py, highlighted ? 2.2 : 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      });

      // Cumulative growing synapse trail during 4-phase Growth playback
      if (activeGrowthPhase) {
        const activeIdx = GROWTH_PHASES.indexOf(activeGrowthPhase);
        // Keep all already-grown edges lit so you literally watch the synapse chain grow G5 → G6 → G4 → G3!
        for (let k = 0; k < activeIdx; k++) {
          const prevP = GROWTH_PHASES[k];
          const pSrc = projMap[prevP.fromId];
          const pDst = projMap[prevP.toId];
          if (pSrc && pDst) {
            ctx.strokeStyle = prevP.color;
            ctx.lineWidth = 2.6;
            ctx.beginPath();
            ctx.moveTo(pSrc.sx, pSrc.sy);
            ctx.lineTo(pDst.sx, pDst.sy);
            ctx.stroke();
          }
        }
        const src = projMap[activeGrowthPhase.fromId];
        const dst = projMap[activeGrowthPhase.toId];
        if (src && dst) {
          const ix = src.sx + (dst.sx - src.sx) * phaseProgress;
          const iy = src.sy + (dst.sy - src.sy) * phaseProgress;
          ctx.strokeStyle = activeGrowthPhase.color;
          ctx.lineWidth = 3.2;
          ctx.beginPath();
          ctx.moveTo(src.sx, src.sy);
          ctx.lineTo(ix, iy);
          ctx.stroke();

          if (coreSprite) {
            ctx.globalAlpha = 0.96;
            ctx.drawImage(coreSprite, ix - 16, iy - 16, 32, 32);
            ctx.globalAlpha = 1;
          }
          ctx.fillStyle = "#FFFFFF";
          ctx.beginPath();
          ctx.arc(ix, iy, 4.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      // 5. Render delicate core neurons inside the 3D glass volume
      const pendingLabels: LabelKandidat3D[] = [];
      const visibleDots: Array<{ x: number; y: number; dotR: number }> = [];

      for (const n of sortedNodes) {
        const isSelected = n.id === st.selectedId;
        const isGrowthNode = activeGrowthPhase?.nodeId === n.id;
        const isUndone = st.undoneIds.has(n.id);
        const isPulsingNew = !isUndone && ((st.simuliert && SIM_UPDATED_IDS.has(n.id)) || (st.timeframe === "last" && n.isNew));
        const inRegion = st.activeRegion === "all" || st.activeRegion === n.region;
        const tfMatch =
          st.timeframe === "all" ||
          (st.timeframe === "7d" && n.timeframeTag !== "all") ||
          (st.timeframe === "last" && n.timeframeTag === "last");

        // In Überblick LOD (zoom < 0.95), hide secondary neurons unless selected or focused
        if (lod === 0 && !n.main && !isSelected && !isGrowthNode && st.activeRegion !== n.region) continue;

        const baseSize = lod === 0 ? (n.main ? 2.4 : 1.4) : n.main ? 3.2 : 1.9;
        const dotR = (isGrowthNode ? baseSize * 1.45 : baseSize) * Math.min(1.25, n.scale);
        let depthAlpha = Math.max(0.35, Math.min(1, 0.9 - n.pz / 340));
        if (growthActive && !isGrowthNode) depthAlpha *= 0.4;
        else if (!inRegion && !isSelected) depthAlpha *= 0.25;
        else if (!tfMatch && !isSelected && st.activeRegion === "all") depthAlpha *= 0.65;

        ctx.globalAlpha = depthAlpha;
        visibleDots.push({ x: n.sx, y: n.sy, dotR });

        // Delicate core neuron dot
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, dotR, 0, Math.PI * 2);
        ctx.fillStyle = isUndone ? "#94A3B8" : n.color;
        ctx.fill();

        if (isSelected || isGrowthNode) {
          ctx.strokeStyle = "#F8FAFC";
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }

        const showTitle =
          isGrowthNode ||
          (lod === 0 && isSelected && st.activeRegion !== "all") ||
          (lod === 1 && (isSelected || (n.main && n.pz < 40 && inRegion) || (st.activeRegion === n.region && n.main))) ||
          (lod === 2 && inRegion && n.pz < 130);

        const showSub =
          isGrowthNode ||
          (lod === 2 && inRegion && n.pz < 110) ||
          (lod === 1 && isSelected);

        if (showTitle) {
          pendingLabels.push({
            id: n.id,
            x: n.sx,
            y: n.sy,
            pz: n.pz,
            dotR,
            depthAlpha,
            label: n.label,
            subText: showSub ? (isUndone ? "Rückgängig" : st.simuliert && n.subSim ? n.subSim : n.sub) : null,
            subColor: isUndone ? "#94A3B8" : isPulsingNew || isGrowthNode ? "#FACC15" : n.color,
            mustShow: isSelected || isGrowthNode,
            main: n.main,
          });
        }
      }

      // Subtle front 3D glass sheen over the front-most lobes so neurons clearly sit INSIDE a 3D volume
      ctx.globalAlpha = 1;
      drawVolumetricGlassShell(ctx, projectedLobes.slice(-4), "front");

      // 6. Floating 3D Region Pills (G1–G6) & collision-free 2D label placement
      const pillsToDraw: ProjectedPill[] = REGIONS.map((reg) => {
        const p = project3D(reg.pillPos[0], reg.pillPos[1], reg.pillPos[2], 1);
        const text = `${reg.id} ${spracheRef.current === "en" ? reg.shortNameEn : reg.shortName}`;
        ctx.font = '600 9.5px ui-monospace, monospace';
        const textW = ctx.measureText(text).width;
        return {
          region: reg,
          sx: p.sx,
          sy: p.sy,
          pz: p.pz,
          w: textW + 20,
          h: 20,
        };
      }).sort((a, b) => b.pz - a.pz);

      const overlayBounds: Rechteck2D = {
        x0: 8,
        y0: 8,
        x1: isFullscreen ? Math.max(360, viewW - 288) : viewW - 8,
        y1: viewH - 8,
      };
      const { labels: placedLabels } = platziere3dOverlays(
        pillsToDraw,
        pendingLabels,
        visibleDots,
        overlayBounds,
        st.activeRegion,
        (text, font) => {
          ctx.font = font;
          return ctx.measureText(text).width;
        },
      );

      for (const lbl of placedLabels) {
        const cx = (lbl.box.x0 + lbl.box.x1) / 2;
        const cy = (lbl.box.y0 + lbl.box.y1) / 2;
        const dist = Math.hypot(cx - lbl.x, cy - lbl.y);
        if (dist > lbl.dotR + 18) {
          ctx.save();
          ctx.globalAlpha = lbl.depthAlpha * 0.45;
          ctx.strokeStyle = "#CBD5E1";
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.moveTo(lbl.x, lbl.y);
          ctx.lineTo(cx, cy);
          ctx.stroke();
          ctx.restore();
        }
        ctx.globalAlpha = lbl.depthAlpha;
        ctx.textAlign = "center";
        ctx.lineJoin = "round";
        ctx.lineWidth = 3;
        ctx.strokeStyle = "rgba(5, 9, 18, 0.85)";
        ctx.font = '600 9.5px Inter, system-ui, sans-serif';
        const titleY = lbl.subText ? lbl.box.y0 + 9 : lbl.box.y0 + 10;
        ctx.strokeText(lbl.label, cx, titleY);
        ctx.fillStyle = "#F3F6FC";
        ctx.fillText(lbl.label, cx, titleY);
        if (lbl.subText) {
          ctx.font = '500 8.5px ui-monospace, monospace';
          ctx.strokeText(lbl.subText, cx, lbl.box.y0 + 20);
          ctx.fillStyle = lbl.subColor;
          ctx.fillText(lbl.subText, cx, lbl.box.y0 + 20);
        }
      }
      ctx.globalAlpha = 1;

      cam.projectedPills = pillsToDraw;

      for (const pill of pillsToDraw) {
        const reg = pill.region;
        const cProj = project3D(reg.centroid[0], reg.centroid[1], reg.centroid[2]);
        const isFocused = st.activeRegion === reg.id;
        const isDimmed = st.activeRegion !== "all" && !isFocused;
        const [rr, rg, rb] = reg.rgb;

        ctx.save();
        ctx.globalAlpha = isDimmed ? 0.34 : 0.96;

        ctx.strokeStyle = `rgba(${rr}, ${rg}, ${rb}, ${isFocused ? 0.68 : 0.32})`;
        ctx.lineWidth = isFocused ? 1.25 : 0.9;
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(cProj.sx, cProj.sy);
        ctx.lineTo(pill.sx, pill.sy);
        ctx.stroke();
        ctx.setLineDash([]);

        const px = pill.sx - pill.w / 2;
        const py = pill.sy - pill.h / 2;
        drawRoundedRect(ctx, px, py, pill.w, pill.h, 10);
        ctx.fillStyle = isFocused ? "rgba(15, 24, 43, 0.96)" : "rgba(9, 15, 28, 0.82)";
        ctx.fill();
        ctx.strokeStyle = isFocused ? reg.hex : `rgba(${rr}, ${rg}, ${rb}, 0.58)`;
        ctx.lineWidth = isFocused ? 1.5 : 1;
        ctx.stroke();

        ctx.fillStyle = reg.hex;
        ctx.beginPath();
        ctx.arc(px + 9, pill.sy, 2.8, 0, Math.PI * 2);
        ctx.fill();

        ctx.font = '600 9.5px ui-monospace, monospace';
        ctx.fillStyle = "#F3F6FC";
        ctx.textAlign = "left";
        ctx.textBaseline = "middle";
        ctx.fillText(`${reg.id} ${spracheRef.current === "en" ? reg.shortNameEn : reg.shortName}`, px + 15, pill.sy + 0.5);
        ctx.restore();
      }
      ctx.textBaseline = "alphabetic";
      return needsNext;
    };

    const tick = (now: number) => {
      rafId = 0;
      const more = draw(now);
      if (more) {
        rafId = window.requestAnimationFrame(tick);
      }
    };

    const scheduleRender = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(tick);
    };

    renderFrameRef.current = (now: number) => {
      draw(now);
    };
    scheduleRenderRef.current = scheduleRender;

    // Initial single crisp frame + gentle low-CPU ~16 fps heartbeat for subtle living synapse pulses
    scheduleRender();
    const pulseInterval =
      !animAus
        ? window.setInterval(() => {
            if (typeof document !== "undefined" && document.hidden) return;
            scheduleRender();
          }, 62)
        : 0;

    const onResize = () => {
      if (!isFullscreen) return;
      syncSize();
      scheduleRender();
    };

    const onMouseDown = (ev: MouseEvent) => {
      const cam = camRef.current;
      cam.isDragging = true;
      cam.dragMoved = false;
      cam.dragMode = ev.shiftKey || ev.button === 2 ? "pan" : "rotate";
      cam.lastMX = ev.clientX;
      cam.lastMY = ev.clientY;
      cam.targetYaw = null;
      cam.targetPitch = null;
    };

    const onContextMenu = (ev: MouseEvent) => {
      ev.preventDefault();
    };

    const onMouseMove = (ev: MouseEvent) => {
      const cam = camRef.current;
      if (!cam.isDragging) return;
      const dx = ev.clientX - cam.lastMX;
      const dy = ev.clientY - cam.lastMY;
      if (Math.abs(dx) > 3 || Math.abs(dy) > 3) cam.dragMoved = true;
      if (cam.dragMode === "pan") {
        cam.panX += dx;
        cam.panY += dy;
      } else {
        cam.yaw += dx * 0.008;
        cam.pitch = Math.max(-1.1, Math.min(1.1, cam.pitch + dy * 0.008));
      }
      cam.lastMX = ev.clientX;
      cam.lastMY = ev.clientY;
      scheduleRender();
    };

    const onMouseUp = (ev: MouseEvent) => {
      const cam = camRef.current;
      if (!cam.isDragging) return;
      cam.isDragging = false;
      if (cam.dragMoved) return;

      const rect = canvas.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return;
      const cx = ((ev.clientX - rect.left) / rect.width) * viewW;
      const cy = ((ev.clientY - rect.top) / rect.height) * viewH;

      // Hit-test floating 3D region pills first
      const frontPills = [...cam.projectedPills].sort((a, b) => a.pz - b.pz);
      const pillHit = frontPills.find(
        (p) => Math.abs(cx - p.sx) <= p.w / 2 + 4 && Math.abs(cy - p.sy) <= p.h / 2 + 4,
      );
      if (pillHit) {
        focusRegion(pillHit.region.id);
        return;
      }

      // Hit-test 3D neurons front-to-back
      const frontNodes = [...cam.projectedNodes].sort((a, b) => a.pz - b.pz);
      const hit = frontNodes.find((n) => Math.hypot(cx - n.sx, cy - n.sy) <= 14);
      if (hit) {
        selectNode(hit.id, false);
      }
    };

    const onWheel = (ev: WheelEvent) => {
      ev.preventDefault();
      adjustZoom(ev.deltaY < 0 ? 0.14 : -0.14);
    };

    canvas.addEventListener("mousedown", onMouseDown);
    canvas.addEventListener("contextmenu", onContextMenu);
    canvas.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("resize", onResize);

    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      if (pulseInterval) window.clearInterval(pulseInterval);
      canvas.removeEventListener("mousedown", onMouseDown);
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("resize", onResize);
    };
  }, [adjustZoom, animAus, focusRegion, isFullscreen, selectNode]);

  // Redraw immediately on any reactive state change (0% CPU when idle!)
  useEffect(() => {
    scheduleRenderRef.current();
  }, [activeRegion, alleNodes, animAus, isFullscreen, selectedId, simuliert, timeframe, undoneIds]);

  const selectedNode = alleNodeById[selectedId] ?? alleNodes[7];
  const selectedRegion = REGION_BY_ID[selectedNode.region];
  const isSelectedUndone = undoneIds.has(selectedNode.id);

  const linkedNodes = useMemo(() => {
    return EDGES.filter((e) => e[0] === selectedNode.id || e[1] === selectedNode.id)
      .map((e) => alleNodeById[e[0] === selectedNode.id ? e[1] : e[0]])
      .filter((n): n is CortexNode => Boolean(n));
  }, [alleNodeById, selectedNode.id]);

  // Number of active simulated areas (G3, G4, G5 — decreases if undone)
  const activeUpdatedRegionsCount = useMemo(() => {
    if (!simuliert) return 0;
    let count = 0;
    if (!undoneIds.has("g3_bild")) count += 1;
    if (!undoneIds.has("g4_optik")) count += 1;
    if (!undoneIds.has("g5_brew")) count += 1;
    return count;
  }, [simuliert, undoneIds]);

  const protocolItems = useMemo(
    () => [
      {
        nodeId: "g4_optik",
        title: simuliert ? t("+1 Fachregel Optik (Optik +1)", "+1 Optics rule (Optics +1)") : t("+1 Fachregel Optik", "+1 Optics rule"),
        sub: t("p-/s-Polarisation am Strahl", "p-/s-polarization on ray"),
      },
      {
        nodeId: "g3_bild",
        title: t("Erst Bild, dann Formel", "Visual first, then formula"),
        sub: simuliert ? t("12× hilfreich (+1 bestätigt)", "12× helpful (+1 confirmed)") : t("11× hilfreich", "11× helpful"),
      },
      ...(simuliert
        ? [
            {
              nodeId: "g5_brew",
              title: t("Brewster-Winkel: unsicher → sitzt", "Brewster angle: shaky → solid"),
              sub: t("94 % · Regler-Aufgabe im 1. Versuch", "94% · Slider task on 1st try"),
            },
          ]
        : []),
    ],
    [simuliert, sprache],
  );

  const inspectorScore = isSelectedUndone
    ? t("Rückgängig", "Undone")
    : simuliert && selectedNode.scoreSim
      ? selectedNode.scoreSim
      : selectedNode.score;
  const inspectorBody =
    simuliert && selectedNode.bodySim && !isSelectedUndone ? selectedNode.bodySim : selectedNode.body;
  const inspectorImpact = isSelectedUndone
    ? t("Zurückgenommen", "Reverted")
    : simuliert && selectedNode.impactSim
      ? selectedNode.impactSim
      : selectedNode.impact;

  function handleStartAb() {
    if (onStartAb) {
      onStartAb();
    } else {
      setAbFallbackOpen(true);
    }
  }

  const aktuelleZoomStufe = zoomStufeLabel(zoomPct / 100, sprache);
  const aktiveGrowthPhase = growthPhaseIdx !== null ? GROWTH_PHASES[growthPhaseIdx] : null;

  // PDF-Stil Zoom-Leiste: − · 100 % · + · Zurücksetzen · Vollbild (ohne Drehung!)
  const camBar = (
    <div className="cw-c3d-cam-bar">
      <span className="cw-c3d-lod-pille" title={t("Zoom-Stufe (Überblick → Themen → Detail)", "Zoom level (Overview → Topics → Detail)")}>
        {aktuelleZoomStufe}
      </span>
      <span className="cw-c3d-pdf-zoom" role="group" aria-label="Zoom">
        <button
          type="button"
          className="cw-c3d-tool-btn cw-c3d-ico-only"
          onClick={() => adjustZoom(-0.25)}
          aria-label={t("Herauszoomen", "Zoom out")}
          title={t("Herauszoomen", "Zoom out")}
        >
          <Icon name="minus" />
        </button>
        <button
          type="button"
          className="cw-c3d-tool-btn cw-c3d-zoom-btn"
          onClick={resetCamera}
          title={t("Ansicht & Zoom zurücksetzen", "Reset view & zoom")}
          aria-label={t("Ansicht zurücksetzen", "Reset view")}
        >
          {zoomPct} %
        </button>
        <button
          type="button"
          className="cw-c3d-tool-btn cw-c3d-ico-only"
          onClick={() => adjustZoom(0.25)}
          aria-label={t("Hineinzoomen", "Zoom in")}
          title={t("Hineinzoomen", "Zoom in")}
        >
          <Icon name="plus" />
        </button>
      </span>
      <button
        type="button"
        className="cw-c3d-tool-btn cw-c3d-ico-only"
        onClick={resetCamera}
        title={t("Kamera zurücksetzen", "Reset camera")}
        aria-label={t("Kamera zurücksetzen", "Reset camera")}
      >
        <Icon name="reset" />
      </button>
      <button
        type="button"
        className={`cw-c3d-tool-btn${isFullscreen ? " primaer" : ""}`}
        onClick={() => setIsFullscreen((f) => !f)}
      >
        <Icon name={isFullscreen ? "fsClose" : "fs"} />
        <span>{isFullscreen ? t("Schließen", "Close") : t("Vollbild", "Fullscreen")}</span>
      </button>
    </div>
  );

  const zeitraumUndWachstum = (
    <div className="cw-c3d-cam-bar">
      <button type="button" className="cw-c3d-tool-btn" onClick={replayGrowth}>
        <Icon name="replay" />
        <span>{t("Wachstum abspielen", "Replay growth")}</span>
      </button>
      <div role="tablist" aria-label={t("Zeitraum", "Timeframe")} className="cw-c3d-seg">
        {(
          [
            ["last", t("Letzte Lektion", "Last lesson")],
            ["7d", t("7 Tage", "7 days")],
            ["all", t("Gesamt", "All time")],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={timeframe === id}
            className={`cw-c3d-seg-btn${timeframe === id ? " aktiv" : ""}`}
            onClick={() => {
              setTimeframe(id);
              replayGrowth();
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  const regionBar = (
    <div className="cw-c3d-region-bar" role="group" aria-label={t("Gehirn-Regionen G1 bis G6 fokussieren", "Focus brain regions G1 to G6")}>
      <button
        type="button"
        className={`cw-c3d-region-chip${activeRegion === "all" ? " aktiv" : ""}`}
        aria-pressed={activeRegion === "all"}
        onClick={() => focusRegion("all")}
      >
        {t("Alle", "All")}
      </button>
      {REGIONS.map((reg) => (
        <button
          key={reg.id}
          type="button"
          className={`cw-c3d-region-chip cw-c3d-reg-${reg.cssKey}${activeRegion === reg.id ? " aktiv" : ""}`}
          aria-pressed={activeRegion === reg.id}
          title={sprache === "en" ? reg.lobeEn : reg.lobe}
          onClick={() => focusRegion(reg.id)}
        >
          <span className={`cw-c3d-dot cw-c3d-dot-${reg.cssKey}`} aria-hidden="true" />
          <span>
            {reg.id} {sprache === "en" ? reg.shortNameEn : reg.shortName}
          </span>
        </button>
      ))}
    </div>
  );

  const inspectorCard = (
    <aside
      className={`cw-karte cw-c3d-inspector${isFullscreen ? " cw-c3d-inspector-fs" : ""}`}
      aria-label={t("Neuron-Inspektor", "Neuron inspector")}
    >
      <div className="cw-c3d-inspector-body">
        <div className="cw-zeile-abstand">
          <span className={`cw-pille cw-c3d-badge-${selectedRegion.cssKey}`}>{selectedNode.badge}</span>
          <span
            className={`cw-c3d-mono ${
              selectedNode.isWarn ? "cw-text-warn" : isSelectedUndone ? "cw-muted" : "cw-text-ok"
            }`}
          >
            {inspectorScore}
          </span>
        </div>

        <h4 className="cw-c3d-inspector-title">{selectedNode.title}</h4>
        <p className="cw-klein cw-muted cw-c3d-inspector-desc">{inspectorBody}</p>

        <div className="cw-c3d-stats">
          <div>
            <span className="cw-c3d-stat-label">{t("VERKNÜPFUNGEN", "CONNECTIONS")}</span>
            <strong className="cw-c3d-stat-val">{selectedNode.links}</strong>
          </div>
          <div>
            <span className="cw-c3d-stat-label">{t("WIRKUNG", "IMPACT")}</span>
            <strong className={`cw-c3d-stat-val ${selectedNode.isWarn ? "cw-text-warn" : "cw-text-ok"}`}>
              {inspectorImpact}
            </strong>
          </div>
        </div>

        <div className="cw-c3d-links-wrap">
          <div className="cw-zeile-abstand">
            <span className="cw-c3d-stat-label">{t("VERKNÜPFTE NEURONEN", "CONNECTED NEURONS")}</span>
            <span className="cw-c3d-mono cw-c3d-accent-txt">{t("Klick springt", "Click to jump")}</span>
          </div>
          <div className="cw-c3d-links-list">
            {linkedNodes.map((ln) => {
              const lnReg = REGION_BY_ID[ln.region];
              return (
                <button
                  key={ln.id}
                  type="button"
                  className="cw-c3d-link-btn"
                  onClick={() => selectNode(ln.id, false)}
                >
                  <span className="cw-c3d-link-left">
                    <span className={`cw-c3d-dot cw-c3d-dot-${lnReg.cssKey}`} aria-hidden="true" />
                    <span>{ln.label}</span>
                  </span>
                  <span className="cw-c3d-mono cw-muted">
                    {simuliert && ln.subSim ? ln.subSim : ln.sub} →
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      <div className="cw-c3d-inspector-foot">
        {selectedNode.region === "G1" ? (
          <span className="cw-pille cw-pille-warn">
            <Icon name="lock" /> {t("Gold-Kern geschützt", "Gold Core protected")}
          </span>
        ) : (
          <button
            type="button"
            className="cw-c3d-tool-btn"
            onClick={() => toggleUndoNode(selectedNode.id)}
          >
            <Icon name="undo" />
            <span>{isSelectedUndone ? t("Wiederherstellen", "Restore") : t("1-Klick-Undo", "1-click undo")}</span>
          </button>
        )}
        <span className="cw-c3d-mono cw-muted">G6 · Vault</span>
      </div>
    </aside>
  );

  const canvasElement = (
    <canvas
      ref={canvasRef}
      data-testid="gehirn-3d-canvas"
      width={CANVAS_W}
      height={CANVAS_H}
      className={isFullscreen ? "cw-c3d-canvas-fs" : "cw-c3d-canvas"}
      role="img"
      aria-label={t(
        "Interaktiver 3D-Kortex mit den 6 Gedächtnis-Regionen G1 bis G6 und 21 Neuronen",
        "Interactive 3D cortex with 6 memory regions G1 to G6 and 21 neurons",
      )}
    />
  );

  const fullscreenOverlay =
    isFullscreen && typeof document !== "undefined"
      ? createPortal(
          <div className="cw-c3d-fs-portal" data-theme="dunkel" role="dialog" aria-modal="true" aria-label={t("3D-Kortex Vollbild", "3D Cortex fullscreen")}>
            {canvasElement}
            <div className="cw-c3d-fs-hud">
              {camBar}
              {zeitraumUndWachstum}
              {regionBar}
            </div>
            {inspectorCard}
            <div className="cw-c3d-fs-fuss">
              <span>{t("Ziehen = 3D drehen · Shift+Ziehen = verschieben · Mausrad = Zoom · Esc = Schließen", "Drag = rotate 3D · Shift+Drag = pan · Wheel = zoom · Esc = close")}</span>
              <span ref={angleRef} className="cw-c3d-mono">
                {t("3D-Winkel: 15° / 8°", "3D angle: 15° / 8°")}
              </span>
            </div>
          </div>,
          document.body,
        )
      : null;

  const echteSichtbar: OffenerAbschluss[] = echteAbschluesse
    .filter((a) => a.status !== "weg")
    .map((a) => ({
      id: a.id,
      titel: a.titel,
      zusammenfassung: a.zusammenfassung,
      echt: true,
      status: a.status,
    }));
  const sichtbareAbschluesse =
    echteSichtbar.length > 0
      ? echteSichtbar
      : OFFENE_ABSCHLUESSE.filter((a) => abschlussStand[a.id] !== "weg");

  function bestaetigeAbschluss(a: OffenerAbschluss) {
    if (a.echt) {
      abschlussBus.setzeStatus(a.id, "bestaetigt");
      setSelectedId(`g5_echt_${a.id}`);
      replayGrowth();
      return;
    }
    setAbschlussStand((prev) => ({ ...prev, [a.id]: "bestaetigt" }));
    if (a.simuliertGehirn && !simuliert) {
      toggleSimulation();
    } else {
      replayGrowth();
    }
  }

  function entferneAbschluss(a: OffenerAbschluss) {
    if (a.echt) {
      abschlussBus.setzeStatus(a.id, "weg");
      return;
    }
    setAbschlussStand((prev) => ({ ...prev, [a.id]: "weg" }));
  }

  return (
    <div className="cw-stapel">
      {/* Kompakte Abschluss-Leiste (1 Zeile pro fertiger Lektion, feste Höhe ohne Layout-Sprung) */}
      {sichtbareAbschluesse.length > 0 && (
        <section className="cw-karte cw-c3d-header-card" aria-label={t("Offene Lektions-Abschlüsse", "Open lesson completions")}>
          <div className="cw-c3d-abschluss-kopf">
            <span className="cw-c3d-eyebrow">
              {t(
                `OFFENE ABSCHLÜSSE (${sichtbareAbschluesse.length}) · INS GEHIRN ÜBERNEHMEN`,
                `OPEN COMPLETIONS (${sichtbareAbschluesse.length}) · APPLY TO BRAIN`,
              )}
            </span>
            {onOeffneWerkstatt && (
              <button type="button" className="cw-mini-knopf" onClick={onOeffneWerkstatt}>
                {t("Tutor-Werkstatt →", "Tutor Workshop →")}
              </button>
            )}
          </div>
          <div className="cw-c3d-abschluss-liste">
            {sichtbareAbschluesse.map((a) => {
              const istBestaetigt = a.echt ? a.status === "bestaetigt" : abschlussStand[a.id] === "bestaetigt";
              const aTitel = sprache === "en" ? (a.titelEn ?? a.titel) : a.titel;
              const aMeta = sprache === "en" ? (a.zusammenfassungEn ?? a.zusammenfassung) : a.zusammenfassung;
              return (
                <div
                  key={a.id}
                  className={`cw-c3d-abschluss-zeile${istBestaetigt ? " bestaetigt" : ""}`}
                >
                  <div className="cw-c3d-abschluss-info">
                    <strong>
                      {istBestaetigt ? "✓ " : ""}
                      {aTitel}
                    </strong>
                    <span className="cw-c3d-abschluss-meta">{aMeta}</span>
                  </div>
                  <div className="cw-c3d-abschluss-aktionen">
                    {!istBestaetigt ? (
                      <>
                        <button
                          type="button"
                          className="cw-mini-knopf aktiv"
                          aria-label={t(`Lektion „${aTitel}“ abschließen`, `Complete lesson "${aTitel}"`)}
                          onClick={() => bestaetigeAbschluss(a)}
                        >
                          {t("Abschließen", "Complete")}
                        </button>
                        <button
                          type="button"
                          className="cw-mini-knopf"
                          onClick={() => entferneAbschluss(a)}
                        >
                          {t("Später", "Later")}
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="cw-mini-knopf aktiv"
                        onClick={() => entferneAbschluss(a)}
                      >
                        {t("Fertig ✓", "Done ✓")}
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* Hero 12-Col Grid (inline when not fullscreen; full-app portal overlay when fullscreen) */}
      {fullscreenOverlay ?? (
        <section className="cw-c3d-hero" aria-label={t("3D Cortex und Neuron-Inspektor", "3D Cortex and Neuron Inspector")}>
          <div className="cw-karte cw-c3d-brain-card">
            <div className="cw-c3d-toolbar">
              <div className="cw-tags">
                <strong className="cw-klein">{t("Was hat mein Gehirn / Cortex gerade von mir gelernt?", "What has my Brain / Cortex just learned from me?")}</strong>
                {simuliert ? (
                  <>
                    <span className="cw-pille cw-pille-ok">{t("Optik +1", "Optics +1")}</span>
                    <span className="cw-pille cw-pille-ok">{t(`${activeUpdatedRegionsCount} Bereiche`, `${activeUpdatedRegionsCount} regions`)}</span>
                    <span className="cw-pille cw-pille-ok">{t("Brewster: 94 % sitzt", "Brewster: 94% solid")}</span>
                  </>
                ) : (
                  <span className="cw-pille cw-pille-ok">{t("Brewster: 94 % sitzt", "Brewster: 94% solid")}</span>
                )}
                <span className="cw-pille cw-pille-warn">{t("Analysis III: 3× Hänger", "Analysis III: 3× stuck")}</span>
              </div>

              {camBar}
            </div>

            {regionBar}

            <div className="cw-c3d-stage">
              {canvasElement}
              {aktiveGrowthPhase && (
                <div className="cw-c3d-growth-hud" role="status">
                  <strong>{t("▶ Wachstum:", "▶ Growth:")}</strong> {sprache === "en" ? aktiveGrowthPhase.labelEn : aktiveGrowthPhase.label}
                </div>
              )}
              <div className="cw-c3d-hint" aria-hidden="true">
                {t(
                  "Ziehen = 3D drehen · Shift+Ziehen = verschieben · Mausrad = Zoom-Stufen (Überblick → Themen → Detail)",
                  "Drag = rotate 3D · Shift+Drag = pan · Wheel = zoom levels (Overview → Topics → Detail)",
                )}
              </div>
            </div>

            <div className="cw-c3d-footer">
              {zeitraumUndWachstum}
              <div className="cw-c3d-legend">
                <span className="cw-c3d-legend-item">
                  <span className="cw-c3d-dot cw-c3d-dot-g1" aria-hidden="true" />
                  {t("NEU / Gold-Kern", "NEW / Gold Core")}
                </span>
                <span className="cw-c3d-legend-item">
                  <span className="cw-c3d-dot cw-c3d-dot-g5" aria-hidden="true" />
                  {t("Sitzt sicher", "Solid")}
                </span>
                <span className="cw-c3d-legend-item">
                  <span className="cw-c3d-dot cw-c3d-dot-g6" aria-hidden="true" />
                  {t("Hänger", "Stuck")}
                </span>
              </div>
              <span ref={angleRef} className="cw-c3d-mono cw-muted">
                {t("3D-Winkel: 15° / 8°", "3D angle: 15° / 8°")}
              </span>
            </div>
          </div>

          {inspectorCard}
        </section>
      )}

      {/* Bottom 3-Card Row */}
      <section className="cw-c3d-bottom-grid" aria-label={t("Was sich geändert hat, Curator-Freigaben und A/B-Training", "What changed, Curator approvals and A/B training")}>
        {/* Card 1: Was sich geändert hat (automatische Updates mit 1-Klick-Undo) */}
        <article className="cw-karte cw-c3d-bottom-card">
          <header className="cw-zeile-abstand">
            <h4 className="cw-c3d-card-h">{t("Was sich geändert hat", "What changed")}</h4>
            <span className="cw-c3d-mono cw-muted">
              {simuliert ? t(`Auto · ${activeUpdatedRegionsCount} Bereiche`, `Auto · ${activeUpdatedRegionsCount} regions`) : "Auto · G3–G5"}
            </span>
          </header>
          <div className="cw-stapel-eng">
            {protocolItems.map((item) => {
              const undone = undoneIds.has(item.nodeId);
              return (
                <div key={item.nodeId} className={`cw-c3d-proto-row${undone ? " undone" : ""}`}>
                  <button
                    type="button"
                    className={`cw-c3d-row-btn${selectedId === item.nodeId ? " aktiv" : ""}`}
                    onClick={() => selectNode(item.nodeId, true)}
                  >
                    <div>
                      <strong className="cw-klein">{item.title}</strong>
                      <div className="cw-klein cw-muted">{undone ? t("Zurückgenommen", "Reverted") : item.sub}</div>
                    </div>
                  </button>
                  <button
                    type="button"
                    className="cw-mini-knopf cw-c3d-undo-link"
                    onClick={() => toggleUndoNode(item.nodeId)}
                  >
                    {undone ? t("Wiederherstellen", "Restore") : "Undo"}
                  </button>
                </div>
              );
            })}

            <button
              type="button"
              className={`cw-c3d-row-btn${selectedId === "g5_res" ? " aktiv" : ""}`}
              onClick={() => selectNode("g5_res", true)}
            >
              <div>
                <strong>{t("Analysis III · Residuensatz", "Analysis III · Residue theorem")}</strong>
                <div className="cw-klein cw-muted">{t("Hakt bei Schritt 3", "Stuck at step 3")}</div>
              </div>
              <span className="cw-pille cw-pille-warn">{t("3× Hänger", "3× stuck")}</span>
            </button>
          </div>
        </article>

        {/* Card 2: Curator · Dein OK nötig (nur geschützte G1/G2-Vorschläge) */}
        <article className="cw-karte cw-c3d-bottom-card">
          <header className="cw-zeile-abstand">
            <h4 className="cw-c3d-card-h">{t("Curator · Dein OK nötig", "Curator · Your OK needed")}</h4>
            <span className="cw-c3d-mono cw-muted">
              {curatorEntscheid["g2-herleitung"] ? t("0 offen", "0 open") : t("1 offen · G1/G2", "1 open · G1/G2")}
            </span>
          </header>
          <div className="cw-stapel-eng">
            {!curatorEntscheid["g2-herleitung"] ? (
              <div className="cw-c3d-proto-row">
                <div>
                  <strong className="cw-klein">{t("G2 Vorlage · Herleitung-Fluss", "G2 Template · Derivation flow")}</strong>
                  <div className="cw-klein cw-muted">
                    {t(
                      "Zielformel oben + 3 Schritte als Vorlage schärfen (geschützter Bereich)",
                      "Sharpen target formula on top + 3 steps as template (protected area)",
                    )}
                  </div>
                </div>
                <div className="cw-zeile-eng">
                  <button
                    type="button"
                    className="cw-mini-knopf cw-knopf-primaer"
                    onClick={() => {
                      setCuratorEntscheid((p) => ({ ...p, "g2-herleitung": "ok" }));
                      selectNode("g2_herl", true);
                    }}
                  >
                    {t("Übernehmen", "Apply")}
                  </button>
                  <button
                    type="button"
                    className="cw-mini-knopf"
                    onClick={() => setCuratorEntscheid((p) => ({ ...p, "g2-herleitung": "nein" }))}
                  >
                    {t("Ablehnen", "Decline")}
                  </button>
                </div>
              </div>
            ) : (
              <div className="cw-c3d-proto-row">
                <div>
                  <strong className="cw-klein">{t("✓ Nichts offen", "✓ Nothing open")}</strong>
                  <div className="cw-klein cw-muted">
                    {curatorEntscheid["g2-herleitung"] === "ok"
                      ? t("G2-Vorlage übernommen · Persönliches (G3–G5) läuft automatisch.", "G2 template applied · Personal (G3–G5) runs automatically.")
                      : t("Vorschlag abgelehnt · Persönliches (G3–G5) läuft automatisch.", "Proposal declined · Personal (G3–G5) runs automatically.")}
                  </div>
                </div>
                <button
                  type="button"
                  className="cw-mini-knopf cw-c3d-undo-link"
                  onClick={() =>
                    setCuratorEntscheid((p) => {
                      const next = { ...p };
                      delete next["g2-herleitung"];
                      return next;
                    })
                  }
                >
                  Undo
                </button>
              </div>
            )}

            <div className="cw-c3d-gold-row">
              <span className="cw-klein">{t("G1 Gold-Kern geschützt · fragt nur bei Änderung", "G1 Gold Core protected · asks only on change")}</span>
              <Icon name="lock" />
            </div>
          </div>
        </article>

        {/* Card 3: 60-Sek-A/B-Training */}
        <article className="cw-karte cw-c3d-bottom-card cw-c3d-ab-card">
          <div className="cw-stapel-eng">
            <div>
              <span className="cw-pille cw-pille-warn">{t("Empfohlen", "Recommended")}</span>
            </div>
            <h4 className="cw-c3d-card-h">{t("60-Sek-A/B-Training", "60-sec A/B training")}</h4>
            <p className="cw-klein cw-muted cw-c3d-inspector-desc">
              {t("3× Hänger bei Herleitungen. Stile in 60 Sek. kalibrieren.", "3× stuck on derivations. Calibrate styles in 60 sec.")}
            </p>
            {abNote && (
              <p className="cw-klein cw-text-ok" role="status">
                {abNote}
              </p>
            )}
          </div>

          <button
            type="button"
            className="cw-knopf cw-knopf-primaer cw-c3d-ab-btn"
            onClick={handleStartAb}
          >
            <Icon name="compare" />
            <span>{t("60-Sek-A/B starten", "Start 60-sec A/B")}</span>
          </button>
        </article>
      </section>

      {/* Fallback Quick A/B Dialog when GehirnVisualTab is mounted standalone without onStartAb */}
      {abFallbackOpen && (
        <div className="cw-c3d-modal-backdrop" role="dialog" aria-modal="true" aria-label={t("60-Sek-A/B Herleitungen", "60-sec A/B derivations")}>
          <div className="cw-karte cw-c3d-modal">
            <div className="cw-zeile-abstand">
              <h4 className="cw-c3d-card-h">{t("60-Sek-A/B · Herleitungen", "60-sec A/B · Derivations")}</h4>
              <button
                type="button"
                className="cw-mini-knopf"
                onClick={() => setAbFallbackOpen(false)}
                aria-label={t("Dialog schließen", "Close dialog")}
              >
                ✕
              </button>
            </div>
            <p className="cw-klein cw-muted">
              {t(
                "Welche Darstellung hilft dir bei Analysis-III-Herleitungen schneller über Schritt 3?",
                "Which layout helps you get past step 3 faster in Analysis III derivations?",
              )}
            </p>
            <div className="cw-c3d-modal-grid">
              <button
                type="button"
                className="cw-c3d-row-btn"
                onClick={() => {
                  setAbFallbackOpen(false);
                  selectNode("g3_ziel", true);
                  setAbNote(t("Variante A (Schritt-für-Schritt-Fluss) für G3 vorgemerkt.", "Variant A (Step-by-step flow) queued for G3."));
                }}
              >
                <div>
                  <span className="cw-c3d-mono">{t("VARIANTE A", "VARIANT A")}</span>
                  <div>
                    <strong>{t("Schritt-für-Schritt-Fluss", "Step-by-step flow")}</strong>
                  </div>
                </div>
              </button>
              <button
                type="button"
                className="cw-c3d-row-btn"
                onClick={() => {
                  setAbFallbackOpen(false);
                  selectNode("g3_ziel", true);
                  setAbNote(t("Variante B (Zielformel oben + 3 Schritte) für G3 vorgemerkt.", "Variant B (Target formula on top + 3 steps) queued for G3."));
                }}
              >
                <div>
                  <span className="cw-c3d-mono">{t("VARIANTE B", "VARIANT B")}</span>
                  <div>
                    <strong>{t("Zielformel oben + 3 Schritte", "Target formula on top + 3 steps")}</strong>
                  </div>
                </div>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
