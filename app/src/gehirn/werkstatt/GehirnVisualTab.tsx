import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import type { ChronikEintrag } from "../../../../typen/ChronikEintrag";
import type { ChronikZiel } from "../../../../typen/ChronikZiel";
import type { GehirnAnsicht } from "../../../../typen/GehirnAnsicht";
import type { GehirnEintrag } from "../../../../typen/GehirnEintrag";
import type { GehirnKnoten } from "../../../../typen/GehirnKnoten";
import type { GehirnNotiz } from "../../../../typen/GehirnNotiz";
import type { GehirnVerweis } from "../../../../typen/GehirnVerweis";
import {
  gehirnAnsicht,
  gehirnChronik,
  tutorBrainErfahrungZurueck,
  tutorBrainUebersicht,
  type TutorBrainUebersicht,
  type TutorErfahrung,
} from "../../api";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import type { FachZiel } from "../../layout/navigation";
import { abschlussBus, type EchterAbschluss } from "../abschlussBus";
import { chronikSatz, uhrzeit } from "../chronik-text";
import { artWort, KOENNEN, ortVon, prozent, tagKurz } from "../darstellung";

type RegionId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6";
type Timeframe = "last" | "7d" | "all";

interface RegionMeta {
  id: RegionId;
  shortName: string;
  shortNameEn: string;
  lobe: string;
  lobeEn: string;
  badgeDe: string;
  badgeEn: string;
  centroid: [number, number, number];
  pillPos: [number, number, number];
  camera: { yaw: number; pitch: number };
  cssKey: "g1" | "g2" | "g3" | "g4" | "g5" | "g6";
}

export interface KortexFarben {
  x1: string;
  x2: string;
  x3: string;
  x4: string;
  x5: string;
  st1: string;
  ok: string;
  due: string;
  accent: string;
  ink: string;
  muted: string;
  startGrund: string;
  startMitte: string;
  startWort: string;
}

const KORTEX_FARBEN_FALLBACK: KortexFarben = {
  x1: "#9db7d8",
  x2: "#7fbfb8",
  x3: "#d9b25f",
  x4: "#e09f8c",
  x5: "#b1acd8",
  st1: "#d9b266",
  ok: "#9cc7a3",
  due: "#dc9a70",
  accent: "#a7c0ab",
  ink: "#e6e8ea",
  muted: "#9ea5ae",
  startGrund: "#0f1113",
  startMitte: "#1b1e21",
  startWort: "#e9ebec",
};

/** Reads Cortex canvas colors from CSS design tokens on `el` with dark-theme token fallbacks. */
export function leseKortexFarben(el?: Element | null): KortexFarben {
  const ziel = el ?? (typeof document !== "undefined" ? document.documentElement : null);
  const cs = ziel && typeof getComputedStyle === "function" ? getComputedStyle(ziel) : null;
  const lese = (token: string, fallback: string) => cs?.getPropertyValue(token).trim() || fallback;
  return {
    x1: lese("--x1", KORTEX_FARBEN_FALLBACK.x1),
    x2: lese("--x2", KORTEX_FARBEN_FALLBACK.x2),
    x3: lese("--x3", KORTEX_FARBEN_FALLBACK.x3),
    x4: lese("--x4", KORTEX_FARBEN_FALLBACK.x4),
    x5: lese("--x5", KORTEX_FARBEN_FALLBACK.x5),
    st1: lese("--st1", KORTEX_FARBEN_FALLBACK.st1),
    ok: lese("--ok", KORTEX_FARBEN_FALLBACK.ok),
    due: lese("--due", KORTEX_FARBEN_FALLBACK.due),
    accent: lese("--accent", KORTEX_FARBEN_FALLBACK.accent),
    ink: lese("--ink", KORTEX_FARBEN_FALLBACK.ink),
    muted: lese("--muted", KORTEX_FARBEN_FALLBACK.muted),
    startGrund: lese("--start-grund", KORTEX_FARBEN_FALLBACK.startGrund),
    startMitte: lese("--start-mitte", KORTEX_FARBEN_FALLBACK.startMitte),
    startWort: lese("--start-wort", KORTEX_FARBEN_FALLBACK.startWort),
  };
}

function regionFarbe(id: RegionId, farben: KortexFarben): string {
  switch (id) {
    case "G1": return farben.x3;
    case "G2": return farben.x5;
    case "G3": return farben.x2;
    case "G4": return farben.x1;
    case "G5": return farben.ok;
    case "G6": return farben.due;
  }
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
  isProtected?: boolean;
  color: string;
  label: string;
  sub: string;
  badge: string;
  score: string;
  title: string;
  body: string;
  links: string;
  impact: string;
  dateIso: string | null;
  vaultKnotenId?: string;
  fachId?: string | null;
  themaId?: string | null;
  verweise?: readonly GehirnVerweis[];
  notizen?: readonly GehirnNotiz[];
  eintraege?: readonly GehirnEintrag[];
  erfahrungId?: string;
  chronikZiel?: ChronikZiel;
  abschluss?: EchterAbschluss;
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

interface GrowthPhase {
  label: string;
  region: RegionId;
  nodeId: string;
  fromId: string;
  toId: string;
  color: string;
}

const CANVAS_W = 760;
const CANVAS_H = 400;
const DEFAULT_CAMERA = { yaw: 0.26, pitch: 0.14, zoom: 1.04, panX: 0, panY: -4 };
const GROWTH_DURATION_MS = 2600;
const INNER_CLOUD_FIT = 0.88;
const MAX_G1_MODULE = 6;
const MAX_G6_CHRONIK = 6;

const REGIONS: readonly RegionMeta[] = [
  {
    id: "G1",
    shortName: "Gold-Kern",
    shortNameEn: "Gold Core",
    lobe: "Stammhirn",
    lobeEn: "Brainstem",
    badgeDe: "G1 · GOLD-KERN",
    badgeEn: "G1 · GOLD CORE",
    centroid: [0, 12, 0],
    pillPos: [0, 38, 8],
    camera: { yaw: 0.26, pitch: 0.14 },
    cssKey: "g1",
  },
  {
    id: "G2",
    shortName: "Vorlagen",
    shortNameEn: "Templates",
    lobe: "Okzipitallappen",
    lobeEn: "Occipital lobe",
    badgeDe: "G2 · OKZIPITALLAPPEN",
    badgeEn: "G2 · OCCIPITAL LOBE",
    centroid: [120, 4, -5],
    pillPos: [148, -14, -14],
    camera: { yaw: -0.92, pitch: 0.12 },
    cssKey: "g2",
  },
  {
    id: "G3",
    shortName: "Stil",
    shortNameEn: "Style",
    lobe: "Frontallappen",
    lobeEn: "Frontal lobe",
    badgeDe: "G3 · FRONTALLAPPEN",
    badgeEn: "G3 · FRONTAL LOBE",
    centroid: [-106, -8, 12],
    pillPos: [-144, -26, 8],
    camera: { yaw: 0.88, pitch: 0.1 },
    cssKey: "g3",
  },
  {
    id: "G4",
    shortName: "Fächer",
    shortNameEn: "Subjects",
    lobe: "Parietallappen",
    lobeEn: "Parietal lobe",
    badgeDe: "G4 · PARIETALLAPPEN",
    badgeEn: "G4 · PARIETAL LOBE",
    centroid: [10, -68, 2],
    pillPos: [6, -104, -6],
    camera: { yaw: 0.22, pitch: 0.48 },
    cssKey: "g4",
  },
  {
    id: "G5",
    shortName: "Stand",
    shortNameEn: "Mastery",
    lobe: "Temporallappen",
    lobeEn: "Temporal lobe",
    badgeDe: "G5 · TEMPORALLAPPEN",
    badgeEn: "G5 · TEMPORAL LOBE",
    centroid: [-38, 56, -27],
    pillPos: [-70, 88, -42],
    camera: { yaw: 0.44, pitch: -0.22 },
    cssKey: "g5",
  },
  {
    id: "G6",
    shortName: "Pflege",
    shortNameEn: "Curation",
    lobe: "Kleinhirn",
    lobeEn: "Cerebellum",
    badgeDe: "G6 · KLEINHIRN",
    badgeEn: "G6 · CEREBELLUM",
    centroid: [104, 82, 2],
    pillPos: [132, 102, 6],
    camera: { yaw: -0.95, pitch: -0.26 },
    cssKey: "g6",
  },
];

const REGION_BY_ID: Record<RegionId, RegionMeta> = Object.fromEntries(
  REGIONS.map((r) => [r.id, r]),
) as Record<RegionId, RegionMeta>;

/** Returns true when neither the vault nor Cortex rules, chronicle or live completions have data. */
export function istGehirnLeer(
  gehirn: GehirnAnsicht | null,
  brain: TutorBrainUebersicht | null,
  chronik: readonly ChronikEintrag[],
  abschluesse: readonly EchterAbschluss[],
): boolean {
  const hatVault =
    (gehirn?.knoten.length ?? 0) > 0 ||
    (gehirn?.faecher.some((f) => f.themen.length > 0) ?? false) ||
    (gehirn?.themen.length ?? 0) > 0 ||
    (gehirn?.eintraege.length ?? 0) > 0;
  const g = brain?.nutzer_gedaechtnis;
  const hatBrain =
    !!g &&
    (g.profil_vorhanden ||
      g.globale_erfahrungen.length > 0 ||
      Object.values(g.cortex_erfahrungen).some((l) => l.length > 0) ||
      Object.values(g.cortex_lernregeln).some((l) => l.length > 0));
  const hatAbschluss = abschluesse.some((a) => a.status !== "weg");
  return !hatVault && !hatBrain && chronik.length === 0 && !hatAbschluss;
}

function kuerze(text: string, max = 26): string {
  const clean = text.trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trimEnd()}…`;
}

function punktImLappen(
  center: readonly [number, number, number],
  spread: readonly [number, number, number],
  idx: number,
  total: number,
): [number, number, number] {
  if (total <= 1) return [center[0], center[1], center[2]];
  const golden = idx * 2.399963229728653;
  const ring = Math.sqrt((idx + 0.5) / total);
  const elev = ((idx % 5) - 2) * 0.42;
  return [
    center[0] + Math.cos(golden) * spread[0] * ring,
    center[1] + elev * spread[1] * 0.55,
    center[2] + Math.sin(golden) * spread[2] * ring,
  ];
}

function isoTag(wert: string | null | undefined): string | null {
  if (!wert) return null;
  const tag = wert.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(tag) ? tag : null;
}

function knotenFarbe(k: GehirnKnoten, farben: KortexFarben): { color: string; isWarn: boolean } {
  if (k.stand.koennen === "sitzt" || k.beherrschung === "allein") return { color: farben.ok, isWarn: false };
  if (k.stand.koennen === "wackelig" || k.beherrschung === "mit_hilfe" || k.beherrschung === "gesehen") {
    return {
      color: k.stand.staerke < 0.4 && k.stand.belege > 0 ? farben.due : farben.st1,
      isWarn: k.stand.staerke < 0.4 && k.stand.belege > 0,
    };
  }
  if (k.stand.belege > 0) return { color: farben.due, isWarn: true };
  return { color: farben.muted, isWarn: false };
}

function baueEchtesGehirn(
  gehirn: GehirnAnsicht | null,
  brain: TutorBrainUebersicht | null,
  chronik: readonly ChronikEintrag[],
  abschluesse: readonly EchterAbschluss[],
  sprache: AppSprache,
  farben: KortexFarben,
): { nodes: CortexNode[]; edges: EdgeDef[]; growthSteps: GrowthPhase[] } {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const badge = (id: RegionId) => (sprache === "en" ? REGION_BY_ID[id].badgeEn : REGION_BY_ID[id].badgeDe);
  const nodes: CortexNode[] = [];
  const edges: EdgeDef[] = [];
  const edgeKeys = new Set<string>();
  const addEdge = (a: string, b: string, color: string, primary: boolean) => {
    const key = a < b ? `${a}|${b}` : `${b}|${a}`;
    if (edgeKeys.has(key) || a === b) return;
    edgeKeys.add(key);
    edges.push([a, b, color, primary]);
  };

  // G1: App-core main brain (protected)
  let g1MainId: string | null = null;
  if (brain) {
    const hb = brain.haupt_brain;
    g1MainId = "g1_kern";
    nodes.push({
      id: g1MainId,
      region: "G1",
      x: 0,
      y: 8,
      z: 0,
      r: 10,
      main: true,
      isProtected: true,
      color: farben.x3,
      label: t(`Haupt-Brain v${hb.begleitung_version}`, `Core brain v${hb.begleitung_version}`),
      sub: t("G1 · Geschützt", "G1 · Protected"),
      badge: badge("G1"),
      score: t("App-Kern", "App core"),
      title: t(`Haupt-Brain (Version ${hb.begleitung_version})`, `Core brain (version ${hb.begleitung_version})`),
      body: t(
        `Didaktik-Module: ${hb.didaktik_module.length} · Modi: ${hb.modus_prompts.join(", ") || "—"} · Skills v${hb.skills_version}${hb.begleitung_ueberschrieben ? " (im Vault überschrieben)" : ""}.`,
        `Didactic modules: ${hb.didaktik_module.length} · Modes: ${hb.modus_prompts.join(", ") || "—"} · Skills v${hb.skills_version}${hb.begleitung_ueberschrieben ? " (overridden in vault)" : ""}.`,
      ),
      links: t(`${hb.didaktik_module.length} Module`, `${hb.didaktik_module.length} modules`),
      impact: t("Geschützt", "Protected"),
      dateIso: null,
    });
    const moduleListe = hb.didaktik_module.slice(0, MAX_G1_MODULE);
    moduleListe.forEach((mod, i) => {
      const [x, y, z] = punktImLappen([0, 12, 0], [42, 18, 28], i, moduleListe.length);
      const id = `g1_mod_${i}`;
      nodes.push({
        id,
        region: "G1",
        x,
        y,
        z,
        r: 5.5,
        main: false,
        isProtected: true,
        color: farben.x3,
        label: kuerze(mod, 22),
        sub: t("G1 · Modul", "G1 · Module"),
        badge: badge("G1"),
        score: t("Geschützt", "Protected"),
        title: mod,
        body: t(
          "Fester Bestandteil des zentralen Haupt-Brains. Wird nur durch App-Releases geändert.",
          "Fixed part of the core brain. Only updated with app releases.",
        ),
        links: t("App-Kern", "App core"),
        impact: t("Unverändert", "Unchanged"),
        dateIso: null,
      });
      addEdge(g1MainId!, id, farben.x3, false);
    });
  }

  // G4: Subjects from gehirnAnsicht()
  const fachNodeByKey = new Map<string, string>();
  const faecher = gehirn?.faecher ?? [];
  const knotenCountByFach = new Map<string, number>();
  for (const k of gehirn?.knoten ?? []) {
    if (k.fach) knotenCountByFach.set(k.fach, (knotenCountByFach.get(k.fach) ?? 0) + 1);
  }
  const cx1Liste = Object.values(brain?.nutzer_gedaechtnis.cortex_lernregeln ?? {}).flat();
  const cxExpListe = Object.values(brain?.nutzer_gedaechtnis.cortex_erfahrungen ?? {}).flat();
  const totalG4 = faecher.length + cx1Liste.length + cxExpListe.length;
  let g4Idx = 0;

  for (const f of faecher) {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G4.centroid, [58, 30, 44], g4Idx++, totalG4);
    const id = `g4_fach_${f.id}`;
    const knAnzahl = knotenCountByFach.get(f.id) ?? 0;
    nodes.push({
      id,
      region: "G4",
      x,
      y,
      z,
      r: 8.5,
      main: true,
      color: farben.x1,
      label: kuerze(f.kurz ?? f.titel, 22),
      sub: t(`${f.themen.length} Themen · ${knAnzahl} Knoten`, `${f.themen.length} topics · ${knAnzahl} nodes`),
      badge: badge("G4"),
      score: t(`${knAnzahl} Knoten`, `${knAnzahl} nodes`),
      title: f.titel,
      body: t(
        f.themen.length > 0
          ? `${f.themen.length} Themen im Vault angelegt (${knAnzahl} Wissensknoten).`
          : "Fach im Vault angelegt, noch ohne Themen.",
        f.themen.length > 0
          ? `${f.themen.length} topics in vault (${knAnzahl} knowledge nodes).`
          : "Subject in vault without topics yet.",
      ),
      links: t(`${f.themen.length} Themen`, `${f.themen.length} topics`),
      impact: t("Vault-Fach", "Vault subject"),
      dateIso: null,
      fachId: f.id,
    });
    fachNodeByKey.set(f.id.toLowerCase(), id);
    fachNodeByKey.set(f.titel.toLowerCase(), id);
    if (f.kurz) fachNodeByKey.set(f.kurz.toLowerCase(), id);
    if (g1MainId) addEdge(g1MainId, id, farben.x1, true);
  }

  for (const r of cx1Liste) {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G4.centroid, [66, 36, 48], g4Idx++, totalG4);
    const id = `g4_cx1_${r.id}`;
    const fachNodeId = fachNodeByKey.get(r.cortex.toLowerCase());
    const fachMatch = faecher.find(
      (f) => f.id.toLowerCase() === r.cortex.toLowerCase() || f.titel.toLowerCase() === r.cortex.toLowerCase() || f.kurz?.toLowerCase() === r.cortex.toLowerCase(),
    );
    const rTag = isoTag(r.seit);
    nodes.push({
      id,
      region: "G4",
      x,
      y,
      z,
      r: 6,
      main: false,
      color: farben.x1,
      label: kuerze(r.text, 24),
      sub: `${r.cortex} · ${rTag ? tagKurz(rTag) : r.seit}`,
      badge: badge("G4"),
      score: t("Lernregel", "Rule"),
      title: r.text,
      body: t(
        `Dauerhafte Cortex-Lernregel für ${r.cortex}${r.quelle ? ` (Quelle: ${r.quelle})` : ""}.`,
        `Persistent Cortex learning rule for ${r.cortex}${r.quelle ? ` (source: ${r.quelle})` : ""}.`,
      ),
      links: r.cortex,
      impact: t(`Seit ${r.seit}`, `Since ${r.seit}`),
      dateIso: isoTag(r.seit),
      fachId: fachMatch?.id ?? null,
    });
    if (fachNodeId) addEdge(fachNodeId, id, farben.x1, false);
    else if (g1MainId) addEdge(g1MainId, id, farben.x1, false);
  }

  for (const e of cxExpListe) {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G4.centroid, [66, 36, 48], g4Idx++, totalG4);
    const id = `g4_exp_${e.id}`;
    const scope = e.cortex ?? "Cortex";
    const fachNodeId = fachNodeByKey.get(scope.toLowerCase());
    nodes.push({
      id,
      region: "G4",
      x,
      y,
      z,
      r: 6,
      main: false,
      color: farben.x1,
      label: kuerze(e.regel, 24),
      sub: t(`${scope} · Undo möglich`, `${scope} · Undoable`),
      badge: badge("G4"),
      score: t("Erfahrung", "Experience"),
      title: e.regel,
      body: `${e.grund} (${scope}, ${e.seit}).`,
      links: scope,
      impact: t("Per Undo rücknehmbar", "Undo available"),
      dateIso: isoTag(e.seit),
      erfahrungId: e.id,
    });
    if (fachNodeId) addEdge(fachNodeId, id, farben.x1, false);
    else if (g1MainId) addEdge(g1MainId, id, farben.x1, false);
  }

  // G3: Onboarding/learning profile & global personal experiences
  const gMem = brain?.nutzer_gedaechtnis;
  const globExp = gMem?.globale_erfahrungen ?? [];
  const totalG3 = (gMem?.profil_vorhanden ? 1 : 0) + globExp.length;
  let g3Idx = 0;
  let g3MainId: string | null = null;
  if (gMem?.profil_vorhanden) {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G3.centroid, [42, 26, 36], g3Idx++, totalG3);
    g3MainId = "g3_profil";
    nodes.push({
      id: g3MainId,
      region: "G3",
      x,
      y,
      z,
      r: 8.5,
      main: true,
      isProtected: true,
      color: farben.x2,
      label: t("Lernprofil", "Learning profile"),
      sub: t("profil/lernprofil.md", "profil/lernprofil.md"),
      badge: badge("G3"),
      score: t("Aktiv", "Active"),
      title: t("Persönliches Lernprofil", "Personal learning profile"),
      body: gMem.profil_vorschau?.trim() || t("Hinterlegt in profil/lernprofil.md.", "Stored in profil/lernprofil.md."),
      links: t(`${globExp.length} Stil-Regeln`, `${globExp.length} style rules`),
      impact: t("Onboarding-Profil", "Onboarding profile"),
      dateIso: null,
    });
    if (g1MainId) addEdge(g1MainId, g3MainId, farben.x2, true);
  }
  globExp.forEach((e, i) => {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G3.centroid, [52, 30, 40], g3Idx++, totalG3);
    const id = `g3_exp_${e.id}`;
    if (!g3MainId && i === 0) g3MainId = id;
    nodes.push({
      id,
      region: "G3",
      x,
      y,
      z,
      r: i === 0 && !gMem?.profil_vorhanden ? 8.5 : 6,
      main: i === 0 && !gMem?.profil_vorhanden,
      color: farben.x2,
      label: kuerze(e.regel, 24),
      sub: e.erklaerart ? `${e.erklaerart} · ${e.seit}` : e.seit,
      badge: badge("G3"),
      score: t("Stil-Regel", "Style rule"),
      title: e.regel,
      body: `${e.grund}${e.erklaerart ? ` · ${e.erklaerart}` : ""} (${e.seit}).`,
      links: t("Globaler Stil", "Global style"),
      impact: t("Per Undo rücknehmbar", "Undo available"),
      dateIso: isoTag(e.seit),
      erfahrungId: e.id,
    });
    if (g3MainId && id !== g3MainId) addEdge(g3MainId, id, farben.x2, false);
    else if (g1MainId) addEdge(g1MainId, id, farben.x2, true);
  });

  // G2: Explanation kinds that actually worked across topics in this vault
  const wirktMap = new Map<string, { art: string; titel: string; allein: number; gesamt: number; hoch: number; runter: number }>();
  for (const th of gehirn?.themen ?? []) {
    for (const a of th.wirkt.arten) {
      const alt = wirktMap.get(a.art) ?? { art: a.art, titel: a.titel, allein: 0, gesamt: 0, hoch: 0, runter: 0 };
      alt.allein += a.fragen_allein;
      alt.gesamt += a.fragen_gesamt;
      alt.hoch += a.daumen_hoch;
      alt.runter += a.daumen_runter;
      wirktMap.set(a.art, alt);
    }
  }
  const wirktListe = [...wirktMap.values()];
  wirktListe.forEach((w, i) => {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G2.centroid, [44, 28, 34], i, wirktListe.length);
    const id = `g2_art_${w.art}`;
    nodes.push({
      id,
      region: "G2",
      x,
      y,
      z,
      r: i === 0 ? 8.5 : 6,
      main: i === 0,
      color: farben.x5,
      label: kuerze(w.titel, 22),
      sub: t(`${w.allein}/${w.gesamt} allein`, `${w.allein}/${w.gesamt} solo`),
      badge: badge("G2"),
      score: t(`${w.hoch}↑ / ${w.runter}↓`, `${w.hoch}↑ / ${w.runter}↓`),
      title: w.titel,
      body: t(
        `Aus deinen Logs: ${w.allein} von ${w.gesamt} Fragen allein beantwortet (${w.hoch} hilfreich, ${w.runter} nicht hilfreich).`,
        `From your logs: ${w.allein} of ${w.gesamt} questions solved solo (${w.hoch} helpful, ${w.runter} not helpful).`,
      ),
      links: t(`${w.gesamt} Belege`, `${w.gesamt} records`),
      impact: t("Was bei dir wirkt", "What works for you"),
      dateIso: null,
    });
    if (g1MainId) addEdge(g1MainId, id, farben.x5, i === 0);
  });

  // G5: Real knowledge nodes, topic stars with evidence, and live abschlussBus completions
  const realKnoten = gehirn?.knoten ?? [];
  const eintraegeByThema = new Map<string, GehirnEintrag[]>();
  for (const e of gehirn?.eintraege ?? []) {
    if (!e.thema) continue;
    const l = eintraegeByThema.get(e.thema) ?? [];
    l.push(e);
    eintraegeByThema.set(e.thema, l);
  }
  const themenMitKnoten = new Set(realKnoten.flatMap((k) => (k.thema ? [k.thema] : [])));
  const themenMitBelegen = (gehirn?.themen ?? []).filter(
    (th) => !themenMitKnoten.has(th.thema) && th.anfang.gesamt + th.durchgerechnet.gesamt > 0,
  );
  const sichtbareAbschluesse = abschluesse.filter((a) => a.status !== "weg");
  const totalG5 = realKnoten.length + themenMitBelegen.length + sichtbareAbschluesse.length;
  let g5Idx = 0;
  const vaultNodeTo3dId = new Map<string, string>();
  const themaFachMap = new Map<string, { fachId: string; titel: string }>();
  for (const f of faecher) {
    for (const th of f.themen) themaFachMap.set(th.id, { fachId: f.id, titel: th.titel });
  }

  for (const k of realKnoten) {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G5.centroid, [72, 34, 54], g5Idx++, totalG5);
    const id = `g5_k_${k.id}`;
    vaultNodeTo3dId.set(k.id, id);
    const { color, isWarn } = knotenFarbe(k, farben);
    const standMeta = KOENNEN[k.stand.koennen];
    const ort = gehirn ? ortVon(k, gehirn) : null;
    nodes.push({
      id,
      region: "G5",
      x,
      y,
      z,
      r: k.wissen ? 7.5 : 5.5,
      main: k.wissen && g5Idx <= 4,
      isWarn,
      color,
      label: kuerze(k.titel, 24),
      sub: `${standMeta.wort} · ${prozent(k.stand.staerke)} %`,
      badge: `${artWort(k.art).toUpperCase()} · G5`,
      score: `${standMeta.wort} (${prozent(k.stand.staerke)} %)`,
      title: k.titel,
      body:
        k.aussage?.trim() ||
        t(
          ort ? `Im Vault unter ${ort}.` : "Ohne Aussagetext im Vault gespeichert.",
          ort ? `Stored in vault under ${ort}.` : "Stored in vault without statement text.",
        ),
      links: t(
        `${k.verweise.length} Verweise · ${k.notizen.length} Notizen`,
        `${k.verweise.length} links · ${k.notizen.length} notes`,
      ),
      impact:
        k.stand.belege === 0
          ? t("Noch keine Belege", "No evidence yet")
          : t(`${k.stand.belege} Belege`, `${k.stand.belege} records`),
      dateIso: isoTag(k.stand.zuletzt ?? k.stand.seit),
      vaultKnotenId: k.id,
      fachId: k.fach,
      themaId: k.thema,
      verweise: k.verweise,
      notizen: k.notizen,
      eintraege: k.thema ? (eintraegeByThema.get(k.thema) ?? []) : [],
    });
    const fachNodeId = k.fach ? fachNodeByKey.get(k.fach.toLowerCase()) : undefined;
    if (fachNodeId) addEdge(fachNodeId, id, color, true);
  }

  for (const th of themenMitBelegen) {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G5.centroid, [72, 34, 54], g5Idx++, totalG5);
    const id = `g5_thema_${th.thema}`;
    const info = themaFachMap.get(th.thema);
    const belege = th.anfang.gesamt + th.durchgerechnet.gesamt;
    const allein = th.anfang.allein + th.durchgerechnet.allein;
    const color = allein > 0 && allein >= belege - allein ? farben.ok : farben.st1;
    nodes.push({
      id,
      region: "G5",
      x,
      y,
      z,
      r: 7,
      main: false,
      color,
      label: kuerze(info?.titel ?? th.thema, 24),
      sub: t(`${belege} Whiteboard-Belege`, `${belege} board records`),
      badge: badge("G5"),
      score: t(`${allein} von ${belege} allein`, `${allein} of ${belege} solo`),
      title: info?.titel ?? th.thema,
      body: t(
        `Aus Whiteboard-Logs: ${th.anfang.allein}/${th.anfang.gesamt} Anfang allein, ${th.durchgerechnet.allein}/${th.durchgerechnet.gesamt} durchgerechnet.`,
        `From board logs: ${th.anfang.allein}/${th.anfang.gesamt} started solo, ${th.durchgerechnet.allein}/${th.durchgerechnet.gesamt} completed solo.`,
      ),
      links: t(`${belege} Belege`, `${belege} records`),
      impact: t("Aus Sitzungen berechnet", "Computed from sessions"),
      dateIso: isoTag(th.anfang.zuletzt ?? th.durchgerechnet.zuletzt),
      fachId: info?.fachId ?? null,
      themaId: th.thema,
      eintraege: eintraegeByThema.get(th.thema) ?? [],
    });
    const fachNodeId = info ? fachNodeByKey.get(info.fachId.toLowerCase()) : undefined;
    if (fachNodeId) addEdge(fachNodeId, id, color, true);
  }

  for (const a of sichtbareAbschluesse) {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G5.centroid, [58, 30, 44], g5Idx++, totalG5);
    const id = `g5_echt_${a.id}`;
    nodes.push({
      id,
      region: "G5",
      x,
      y,
      z,
      r: 8,
      main: true,
      isNew: true,
      color: farben.ok,
      label: kuerze(a.titel, 24),
      sub:
        a.status === "bestaetigt"
          ? t("Übernommen", "Applied")
          : t("Offener Abschluss", "Open completion"),
      badge: a.art === "uebung" ? t("ÜBUNG · LIVE", "EXERCISE · LIVE") : t("LEKTION · LIVE", "LESSON · LIVE"),
      score:
        a.status === "bestaetigt"
          ? t("Im Gehirn verknüpft", "Linked in brain")
          : t("Bereit zum Übernehmen", "Ready to apply"),
      title: a.titel,
      body: a.zusammenfassung,
      links: a.cortex ? `Cortex · ${a.cortex}` : t("Live-Abschluss", "Live completion"),
      impact: a.status === "bestaetigt" ? t("Übernommen", "Applied") : t("Wartet auf Bestätigung", "Awaiting confirmation"),
      dateIso: isoTag(a.erstellt),
      abschluss: a,
    });
    const fachNodeId = a.cortex ? fachNodeByKey.get(a.cortex.toLowerCase()) : undefined;
    if (fachNodeId) addEdge(fachNodeId, id, farben.ok, true);
    else if (g1MainId) addEdge(g1MainId, id, farben.ok, true);
  }

  // Real graph edges from gehirnAnsicht().kanten
  for (const kante of gehirn?.kanten ?? []) {
    const a = vaultNodeTo3dId.get(kante.von);
    const b = vaultNodeTo3dId.get(kante.nach);
    if (!a || !b) continue;
    addEdge(a, b, kante.art === "verwechselbar" ? farben.due : farben.ok, kante.staerke >= 0.4);
  }

  // G6: Newest real chronicle entries
  const chronikListe = chronik.slice(0, MAX_G6_CHRONIK);
  chronikListe.forEach((c, i) => {
    const [x, y, z] = punktImLappen(REGION_BY_ID.G6.centroid, [38, 22, 34], i, chronikListe.length);
    const id = `g6_c_${i}`;
    const satz = chronikSatz(c);
    const cTag = isoTag(c.t);
    nodes.push({
      id,
      region: "G6",
      x,
      y,
      z,
      r: i === 0 ? 8 : 5.5,
      main: i === 0,
      color: farben.due,
      label: kuerze(c.titel || satz, 22),
      sub: `${cTag ? tagKurz(cTag) : ""} ${uhrzeit(c.t)}`.trim(),
      badge: badge("G6"),
      score: t("Chronik", "Timeline"),
      title: c.titel || satz,
      body: `${satz}${c.wer ? ` · ${c.wer}` : ""}`,
      links: c.ziel.art === "keins" ? t("Verlauf", "History") : t("Direktsprung", "Jump link"),
      impact: isoTag(c.t) ?? c.t,
      dateIso: isoTag(c.t),
      chronikZiel: c.ziel,
    });
    if (c.ziel.art === "knoten") {
      const target = vaultNodeTo3dId.get(c.ziel.id);
      if (target) addEdge(target, id, farben.due, false);
    } else if (c.ziel.art === "fach") {
      const target = fachNodeByKey.get(c.ziel.fach.toLowerCase());
      if (target) addEdge(target, id, farben.due, false);
    } else if (g1MainId && i === 0) {
      addEdge(g1MainId, id, farben.due, false);
    }
  });

  // Growth playback walks only existing nodes in this vault
  const chainCandidates = (["G5", "G6", "G4", "G3", "G2", "G1"] as const)
    .map((reg) => nodes.find((n) => n.region === reg))
    .filter((n): n is CortexNode => Boolean(n));
  const growthSteps: GrowthPhase[] = chainCandidates.map((n, idx) => {
    const next = chainCandidates[Math.min(chainCandidates.length - 1, idx + 1)];
    return {
      label: `${idx + 1}/${chainCandidates.length} · ${n.region}: ${n.title}`,
      region: n.region,
      nodeId: n.id,
      fromId: n.id,
      toId: next.id,
      color: regionFarbe(n.region, farben),
    };
  });

  return { nodes, edges, growthSteps };
}

function buildVolumetricPuffs(): VolPuff[] {
  const puffs: VolPuff[] = [];
  const classifyLobe = (x: number, y: number, z: number): RegionId => {
    if (Math.hypot(x, y - 12, z) < 42) return "G1";
    if (x < -46 && y < 38) return "G3";
    if (x > 64 && y < 52) return "G2";
    if (y >= 24) return "G5";
    return "G4";
  };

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
    puffs.push({ x, y, z, rad: 38 + (i % 4) * 4, region: classifyLobe(x, y, z), alpha: 0.14 });
  }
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
  for (let i = 0; i < 6; i++) {
    const t = i / 5;
    puffs.push({ x: 28 + t * 18, y: 46 + t * 88, z: 0, rad: 21 - t * 6, region: "G1", alpha: 0.16 });
  }
  for (const reg of REGIONS) {
    if (reg.id === "G1") continue;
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

const VOL_PUFFS = buildVolumetricPuffs();

interface BrainVolumeLobe {
  cx: number;
  cy: number;
  cz: number;
  ax: number;
  ay: number;
  az: number;
  ton: "x1" | "x2" | "due" | "muted";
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

const BRAIN_VOLUME_LOBES: readonly BrainVolumeLobe[] = [
  { cx: -4, cy: -12, cz: -34, ax: 146, ay: 80, az: 56, ton: "x1", strength: 0.92 },
  { cx: -4, cy: -12, cz: 34, ax: 146, ay: 80, az: 56, ton: "x1", strength: 0.92 },
  { cx: -50, cy: -26, cz: -28, ax: 96, ay: 68, az: 46, ton: "x2", strength: 0.7 },
  { cx: -50, cy: -26, cz: 28, ax: 96, ay: 68, az: 46, ton: "x2", strength: 0.7 },
  { cx: -22, cy: 36, cz: -48, ax: 82, ay: 42, az: 38, ton: "x1", strength: 0.65 },
  { cx: -22, cy: 36, cz: 48, ax: 82, ay: 42, az: 38, ton: "x1", strength: 0.65 },
  { cx: 88, cy: 74, cz: -26, ax: 48, ay: 32, az: 36, ton: "due", strength: 0.78 },
  { cx: 88, cy: 74, cz: 26, ax: 48, ay: 32, az: 36, ton: "due", strength: 0.78 },
  { cx: 28, cy: 68, cz: 0, ax: 24, ay: 36, az: 22, ton: "muted", strength: 0.7 },
  { cx: 38, cy: 108, cz: 0, ax: 18, ay: 32, az: 18, ton: "muted", strength: 0.62 },
];

function projectLobe3D(
  lobe: BrainVolumeLobe,
  rgb: [number, number, number],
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
    return { x: x1, y: y * cp - z1 * sp, z: y * sp + z1 * cp };
  };
  const c = rot(lobe.cx, lobe.cy, lobe.cz);
  const scale = (460 / (460 + c.z)) * zoom * fsBoost;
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
  return {
    sx: centerX + panX + c.x * scale,
    sy: centerY + panY + c.y * scale,
    pz: c.z,
    rMajor: Math.sqrt(Math.max(4, (trace + disc) * 0.5)),
    rMinor: Math.sqrt(Math.max(4, (trace - disc) * 0.5)),
    angle: 0.5 * Math.atan2(2 * mxy, diff),
    rgb,
    strength: lobe.strength,
  };
}

function drawVolumetricGlassShell(
  ctx: CanvasRenderingContext2D,
  lobes: readonly ProjectedLobe[],
  pass: "back" | "front",
  inkRgb: [number, number, number],
) {
  const [ir, ig, ib] = inkRgb;
  for (const l of lobes) {
    const [r, g, b] = l.rgb;
    ctx.save();
    ctx.translate(l.sx, l.sy);
    ctx.rotate(l.angle);
    ctx.scale(l.rMajor, l.rMinor);
    if (pass === "back") {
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
      const glint = ctx.createRadialGradient(-0.34, -0.36, 0.02, -0.24, -0.26, 0.72);
      glint.addColorStop(0, `rgba(${ir}, ${ig}, ${ib}, ${(0.085 * l.strength).toFixed(3)})`);
      glint.addColorStop(0.5, `rgba(${r}, ${g}, ${b}, ${(0.025 * l.strength).toFixed(3)})`);
      glint.addColorStop(1, `rgba(${r}, ${g}, ${b}, 0)`);
      ctx.fillStyle = glint;
      ctx.beginPath();
      ctx.arc(0, 0, 1.0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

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
  const fsBoost = isFullscreen ? Math.min(1.45, Math.min(viewW / 860, viewH / 460)) : 1;
  const scale = (460 / (460 + z2)) * cam.zoom * fsBoost;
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
  [0, 0], [0, -24], [0, 24], [-40, 0], [40, 0], [0, -48], [0, 48],
  [-64, -24], [64, -24], [-64, 24], [64, 24], [0, -72], [0, 72],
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

  const labelOrder = [...labels].sort((a, b) => {
    const am = a.mustShow ? 0 : 1;
    const bm = b.mustShow ? 0 : 1;
    const aMain = a.main ? 0 : 1;
    const bMain = b.main ? 0 : 1;
    return am - bm || aMain - bMain || a.pz - b.pz;
  });

  const placedLabels: PlatzierteBeschriftung[] = [];
  for (const lbl of labelOrder) {
    const titleW = measureText(lbl.label, "600 9.5px Inter, system-ui, sans-serif");
    const subW = lbl.subText ? measureText(lbl.subText, "500 8.5px ui-monospace, monospace") : 0;
    const w = Math.max(titleW, subW) + 6;
    const h = lbl.subText ? 22 : 13;
    const hw = w / 2;
    const hh = h / 2;
    const { x, y, dotR } = lbl;
    const kandidaten: ReadonlyArray<readonly [number, number]> = [
      [x, y - dotR - 4 - hh], [x, y + dotR + 4 + hh],
      [x + dotR + 6 + hw, y], [x - dotR - 6 - hw, y],
      [x + dotR + 6 + hw, y - dotR - 2 - hh], [x - dotR - 6 - hw, y - dotR - 2 - hh],
      [x + dotR + 6 + hw, y + dotR + 2 + hh], [x - dotR - 6 - hw, y + dotR + 2 + hh],
      [x, y - dotR - 18 - hh], [x, y + dotR + 18 + hh],
      [x + 28, y - dotR - 16 - hh], [x - 28, y - dotR - 16 - hh],
      [x + 28, y + dotR + 16 + hh], [x - 28, y + dotR + 16 + hh],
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

let glowSpriteCache: { key: string; sprites: Map<RegionId, HTMLCanvasElement>; coreSprite: HTMLCanvasElement | null } | null = null;

function holeGlowSprites(farben: KortexFarben) {
  const key = `${farben.x3}|${farben.x5}|${farben.x2}|${farben.x1}|${farben.ok}|${farben.due}|${farben.st1}`;
  if (glowSpriteCache?.key === key) return glowSpriteCache;
  const sprites = new Map<RegionId, HTMLCanvasElement>();
  const tint = hexToRgbTuple(farben.x1);
  for (const reg of REGIONS) {
    const rgb = hexToRgbTuple(regionFarbe(reg.id, farben));
    const sp = makeGlowSprite(
      [
        Math.round(rgb[0] * 0.78 + tint[0] * 0.22),
        Math.round(rgb[1] * 0.78 + tint[1] * 0.22),
        Math.round(rgb[2] * 0.78 + tint[2] * 0.22),
      ],
      64,
    );
    if (sp) sprites.set(reg.id, sp);
  }
  const coreSprite = makeGlowSprite(hexToRgbTuple(farben.st1), 64);
  if (sprites.size > 0 || coreSprite) glowSpriteCache = { key, sprites, coreSprite };
  return { sprites, coreSprite };
}

function isAnimDisabled(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.anim === "aus";
}

function drawRoundedRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function hexToRgbTuple(farbe: string): [number, number, number] {
  const s = farbe.trim();
  const rgbMatch = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(s);
  if (rgbMatch) return [Number(rgbMatch[1]), Number(rgbMatch[2]), Number(rgbMatch[3])];
  const clean = s.replace("#", "");
  if (clean.length === 3) {
    return [
      Number.parseInt(clean[0] + clean[0], 16),
      Number.parseInt(clean[1] + clean[1], 16),
      Number.parseInt(clean[2] + clean[2], 16),
    ];
  }
  const num = Number.parseInt(clean.slice(0, 6), 16);
  if (Number.isNaN(num)) return [230, 232, 234];
  return [(num >> 16) & 255, (num >> 8) & 255, num & 255];
}

function shortestAngleDiff(from: number, to: number): number {
  let diff = ((to - from + Math.PI) % (Math.PI * 2)) - Math.PI;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function Icon({ name }: { name: "replay" | "reset" | "minus" | "plus" | "fs" | "fsClose" | "undo" | "lock" | "compare" }) {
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
    case "replay":
      return <svg {...props}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></svg>;
    case "reset":
      return <svg {...props}><circle cx="12" cy="12" r="3" /><path d="M4 9V5h4M20 9V5h-4M4 15v4h4M20 15v4h-4" /></svg>;
    case "minus":
      return <svg {...props}><line x1="5" y1="12" x2="19" y2="12" /></svg>;
    case "plus":
      return <svg {...props}><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>;
    case "fs":
      return <svg {...props}><path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3" /></svg>;
    case "fsClose":
      return <svg {...props}><path d="M4 14h6v6M20 10h-6V4M14 10l7-7M3 21l7-7" /></svg>;
    case "undo":
      return <svg {...props}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11" /></svg>;
    case "lock":
      return <svg {...props}><rect x="5" y="11" width="14" height="10" rx="2" /><path d="M8 11V7a4 4 0 0 1 8 0v4" /></svg>;
    case "compare":
      return <svg {...props}><rect x="3" y="4" width="7" height="16" rx="1.5" /><rect x="14" y="4" width="7" height="16" rx="1.5" /></svg>;
  }
}

export interface VerweisSprung {
  key: string;
  label: string;
  verweis: GehirnVerweis;
}

/** Deduplicates identical jump targets and disambiguates distinct targets that share a title. */
export function bereiteVerweisSpruenge(
  verweise: readonly GehirnVerweis[] | undefined,
  sprache: AppSprache,
): VerweisSprung[] {
  if (!verweise || verweise.length === 0) return [];
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const gesehen = new Set<string>();
  const roh: Array<{ key: string; baseLabel: string; verweis: Exclude<GehirnVerweis, { art: "herkunft" }> }> = [];

  for (const v of verweise) {
    if (v.art === "herkunft" || (v.art === "seite" && !v.datei)) continue;
    const key =
      v.art === "schritt"
        ? `schritt:${v.lektion}:${v.schritt}`
        : v.art === "lektion"
          ? `lektion:${v.lektion}`
          : `seite:${v.quelle}:${v.seite}`;
    if (gesehen.has(key)) continue;
    gesehen.add(key);

    const baseLabel =
      v.art === "schritt"
        ? v.schritt_titel || v.schritt
        : v.art === "lektion"
          ? v.lektion_titel
          : `${v.titel ?? t("Quelle", "Source")}, ${t("S.", "p.")} ${v.seite}`;
    roh.push({ key, baseLabel, verweis: v });
  }

  const labelAnzahl = new Map<string, number>();
  for (const eintrag of roh) {
    labelAnzahl.set(eintrag.baseLabel, (labelAnzahl.get(eintrag.baseLabel) ?? 0) + 1);
  }

  const mitZusatz = roh.map((eintrag) => {
    if ((labelAnzahl.get(eintrag.baseLabel) ?? 0) <= 1) {
      return { ...eintrag, label: eintrag.baseLabel };
    }
    const v = eintrag.verweis;
    let zusatz: string;
    if (v.art === "schritt") {
      const schrittHinweis = `${t("Schritt", "Step")} ${v.schritt}`;
      zusatz =
        v.lektion_titel && v.lektion_titel !== eintrag.baseLabel
          ? `${v.lektion_titel} · ${schrittHinweis}`
          : schrittHinweis;
    } else if (v.art === "lektion") {
      zusatz = t("Lektion", "Lesson");
    } else {
      zusatz = v.quelle;
    }
    return { ...eintrag, label: `${eintrag.baseLabel} (${zusatz})` };
  });

  const endAnzahl = new Map<string, number>();
  for (const eintrag of mitZusatz) {
    endAnzahl.set(eintrag.label, (endAnzahl.get(eintrag.label) ?? 0) + 1);
  }

  return mitZusatz.map(({ key, label, verweis }) => {
    if ((endAnzahl.get(label) ?? 0) <= 1) return { key, label, verweis };
    const idHinweis = verweis.art === "seite" ? verweis.quelle : verweis.lektion;
    return { key, label: `${label} [${idHinweis}]`, verweis };
  });
}

export interface GehirnVisualTabProps {
  /** Real vault graph data; when omitted, fetched via `gehirnAnsicht()`. */
  gehirnDaten?: GehirnAnsicht | null;
  /** Real 2-layer tutor brain & Cortex rules; when omitted, fetched via `tutorBrainUebersicht()`. */
  brainDaten?: TutorBrainUebersicht | null;
  /** Real session/chronicle entries; when omitted, fetched via `gehirnChronik()`. */
  chronikDaten?: readonly ChronikEintrag[];
  /** Currently selected vault node ID (controlled from `Gehirn.tsx`). */
  auswahlId?: string | null;
  onWaehleKnoten?: (id: string) => void;
  onOeffneFach?: (ziel: FachZiel) => void;
  onOeffneNotiz?: (id: string) => void;
  onSpringe?: (v: GehirnVerweis) => void;
  onAlleDetails?: (id: string) => void;
  onChronikZiel?: (z: ChronikZiel) => void;
  onOeffneListe?: () => void;
  onOeffneChronik?: () => void;
  onOeffneWerkstatt?: () => void;
  onStartAb?: () => void;
  onBrainGeaendert?: () => void;
}

export function GehirnVisualTab({
  gehirnDaten,
  brainDaten,
  chronikDaten,
  auswahlId,
  onWaehleKnoten,
  onOeffneFach,
  onOeffneNotiz,
  onSpringe,
  onAlleDetails,
  onChronikZiel,
  onOeffneListe,
  onOeffneChronik,
  onOeffneWerkstatt,
  onStartAb,
  onBrainGeaendert,
}: GehirnVisualTabProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const spracheRef = useRef<AppSprache>(sprache);
  spracheRef.current = sprache;

  const [eigenGehirn, setEigenGehirn] = useState<GehirnAnsicht | null>(null);
  const [eigenBrain, setEigenBrain] = useState<TutorBrainUebersicht | null>(null);
  const [eigenChronik, setEigenChronik] = useState<ChronikEintrag[]>([]);
  const [undoFehler, setUndoFehler] = useState<string | null>(null);
  const [undoAktiv, setUndoAktiv] = useState<string | null>(null);

  const ladeEigenBrain = useCallback(() => {
    void tutorBrainUebersicht()
      .then((b) => setEigenBrain(b))
      .catch(() => setEigenBrain(null));
  }, []);

  useEffect(() => {
    let aktiv = true;
    if (gehirnDaten === undefined) {
      void gehirnAnsicht()
        .then((g) => { if (aktiv) setEigenGehirn(g); })
        .catch(() => { if (aktiv) setEigenGehirn(null); });
    }
    if (brainDaten === undefined) {
      void tutorBrainUebersicht()
        .then((b) => { if (aktiv) setEigenBrain(b); })
        .catch(() => { if (aktiv) setEigenBrain(null); });
    }
    if (chronikDaten === undefined) {
      void gehirnChronik()
        .then((c) => { if (aktiv) setEigenChronik(c); })
        .catch(() => { if (aktiv) setEigenChronik([]); });
    }
    return () => {
      aktiv = false;
    };
  }, [gehirnDaten, brainDaten, chronikDaten]);

  const gehirn = gehirnDaten !== undefined ? gehirnDaten : eigenGehirn;
  const brain = brainDaten !== undefined ? brainDaten : eigenBrain;
  const chronik = chronikDaten !== undefined ? chronikDaten : eigenChronik;
  const echteAbschluesse = useSyncExternalStore(abschlussBus.abonniere, abschlussBus.liste, abschlussBus.liste);

  const istLeer = istGehirnLeer(gehirn, brain, chronik, echteAbschluesse);

  const [kortexFarben, setKortexFarben] = useState<KortexFarben>(KORTEX_FARBEN_FALLBACK);

  const { nodes: alleNodes, edges, growthSteps } = useMemo(
    () => (istLeer ? { nodes: [], edges: [], growthSteps: [] } : baueEchtesGehirn(gehirn, brain, chronik, echteAbschluesse, sprache, kortexFarben)),
    [istLeer, gehirn, brain, chronik, echteAbschluesse, sprache, kortexFarben],
  );
  const alleNodeById = useMemo(
    () => Object.fromEntries(alleNodes.map((n) => [n.id, n])) as Record<string, CortexNode>,
    [alleNodes],
  );

  const standardAuswahl = useMemo(() => {
    const abschluss = alleNodes.find((n) => n.id.startsWith("g5_echt_"));
    const wissen = alleNodes.find((n) => n.id.startsWith("g5_k_"));
    const fach = alleNodes.find((n) => n.id.startsWith("g4_fach_"));
    return abschluss?.id ?? wissen?.id ?? fach?.id ?? alleNodes[0]?.id ?? "";
  }, [alleNodes]);

  const [selectedId, setSelectedId] = useState<string>(standardAuswahl);
  const [activeRegion, setActiveRegion] = useState<RegionId | "all">("all");
  const [timeframe, setTimeframe] = useState<Timeframe>("all");
  const [zoomPct, setZoomPct] = useState<number>(Math.round(DEFAULT_CAMERA.zoom * 100));
  const [growthPhaseIdx, setGrowthPhaseIdx] = useState<number | null>(null);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [animAus, setAnimAus] = useState<boolean>(() => isAnimDisabled());

  const uebernommeneAuswahlRef = useRef<string | null>(null);
  useEffect(() => {
    if (!auswahlId) {
      uebernommeneAuswahlRef.current = null;
      return;
    }
    const zielId = `g5_k_${auswahlId}`;
    if (uebernommeneAuswahlRef.current !== auswahlId && alleNodeById[zielId]) {
      uebernommeneAuswahlRef.current = auswahlId;
      setSelectedId(zielId);
    }
  }, [auswahlId, alleNodeById]);

  useEffect(() => {
    if (!selectedId || !alleNodeById[selectedId]) {
      setSelectedId(standardAuswahl);
    }
  }, [alleNodeById, selectedId, standardAuswahl]);

  const neusterAbschlussId = echteAbschluesse.find((a) => a.status !== "weg")?.id;
  useEffect(() => {
    if (neusterAbschlussId && alleNodeById[`g5_echt_${neusterAbschlussId}`]) {
      setSelectedId(`g5_echt_${neusterAbschlussId}`);
    }
  }, [neusterAbschlussId, alleNodeById]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const angleRef = useRef<HTMLSpanElement | null>(null);
  const scheduleRenderRef = useRef<() => void>(() => {});
  const growthPhaseRef = useRef<number | null>(null);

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

  const datumsGrenzen = useMemo(() => {
    const alleDaten = alleNodes.map((n) => n.dateIso).filter((d): d is string => Boolean(d)).sort();
    const letztes = alleDaten.at(-1) ?? null;
    const siebenTage = new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10);
    return { letztes, siebenTage };
  }, [alleNodes]);

  const stateRef = useRef({
    selectedId,
    activeRegion,
    timeframe,
    animAus,
    alleNodes,
    edges,
    growthSteps,
    datumsGrenzen,
  });
  stateRef.current = {
    selectedId,
    activeRegion,
    timeframe,
    animAus,
    alleNodes,
    edges,
    growthSteps,
    datumsGrenzen,
  };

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
      const treffer = stateRef.current.alleNodes.find((n) => n.region === region && n.main) ?? stateRef.current.alleNodes.find((n) => n.region === region);
      if (treffer) {
        setSelectedId(treffer.id);
        if (treffer.vaultKnotenId && onWaehleKnoten) onWaehleKnoten(treffer.vaultKnotenId);
      }
      aimCameraAt(meta.camera.yaw, meta.camera.pitch);
    },
    [aimCameraAt, onWaehleKnoten],
  );

  const selectNode = useCallback(
    (id: string, focusItsRegion = false) => {
      const node = alleNodeById[id];
      if (!node) return;
      setSelectedId(id);
      if (node.vaultKnotenId && onWaehleKnoten) onWaehleKnoten(node.vaultKnotenId);
      if (focusItsRegion) setActiveRegion(node.region);
      const meta = REGION_BY_ID[node.region];
      aimCameraAt(meta.camera.yaw, meta.camera.pitch);
    },
    [aimCameraAt, alleNodeById, onWaehleKnoten],
  );

  const replayGrowth = useCallback(() => {
    const steps = stateRef.current.growthSteps;
    if (steps.length === 0) return;
    setActiveRegion("all");
    camRef.current.growthStart = performance.now();
    growthPhaseRef.current = 0;
    setGrowthPhaseIdx(0);
    setSelectedId(steps[0].nodeId);
    aimCameraAt(DEFAULT_CAMERA.yaw, DEFAULT_CAMERA.pitch);
    scheduleRenderRef.current();
  }, [aimCameraAt]);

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

  useEffect(() => {
    if (typeof MutationObserver === "undefined" || typeof document === "undefined") return;
    const obs = new MutationObserver(() => setAnimAus(isAnimDisabled()));
    obs.observe(document.documentElement, { attributes: true, attributeFilter: ["data-anim"] });
    return () => obs.disconnect();
  }, []);

  useEffect(() => {
    const onKeyDown = (ev: KeyboardEvent) => {
      if (ev.key === "Escape") setIsFullscreen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  useEffect(() => {
    if (istLeer) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const farben = leseKortexFarben(canvas);
    setKortexFarben((prev) => (JSON.stringify(prev) === JSON.stringify(farben) ? prev : farben));
    const [bgR, bgG, bgB] = hexToRgbTuple(farben.startGrund);
    const [midR, midG, midB] = hexToRgbTuple(farben.startMitte);
    const inkRgb = hexToRgbTuple(farben.startWort);
    const { sprites, coreSprite } = holeGlowSprites(farben);
    const glowCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    const glowCtx = glowCanvas?.getContext("2d") ?? null;
    const maskCanvas = typeof document !== "undefined" ? document.createElement("canvas") : null;
    const maskCtx = maskCanvas?.getContext("2d") ?? null;

    let viewW = CANVAS_W;
    let viewH = CANVAS_H;
    let dpr = Math.min(window.devicePixelRatio || 1, 1.5);

    const syncSize = () => {
      dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      viewW = isFullscreen ? Math.max(640, window.innerWidth || CANVAS_W) : CANVAS_W;
      viewH = isFullscreen ? Math.max(420, window.innerHeight || CANVAS_H) : CANVAS_H;
      const pw = Math.round(viewW * dpr);
      const ph = Math.round(viewH * dpr);
      canvas.width = pw;
      canvas.height = ph;
      if (glowCanvas) { glowCanvas.width = pw; glowCanvas.height = ph; }
      if (maskCanvas) { maskCanvas.width = pw; maskCanvas.height = ph; }
    };
    syncSize();

    const project3D = (x: number, y: number, z: number, fit = INNER_CLOUD_FIT) =>
      projiziere3dPunkt(x, y, z, camRef.current, viewW, viewH, isFullscreen, fit);

    let rafId = 0;

    const draw = (now: number): boolean => {
      const cam = camRef.current;
      const st = stateRef.current;
      let needsNext = false;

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
      ctx.fillStyle = farben.startGrund;
      ctx.fillRect(0, 0, viewW, viewH);

      const growthRaw = cam.growthStart > 0 && st.growthSteps.length > 0 ? (now - cam.growthStart) / GROWTH_DURATION_MS : 2;
      const growthActive = !st.animAus && growthRaw >= 0 && growthRaw <= 1 && st.growthSteps.length > 0;
      let activeGrowthPhase: GrowthPhase | null = null;
      let phaseProgress = 0;
      if (growthActive) {
        needsNext = true;
        const pIdx = Math.min(st.growthSteps.length - 1, Math.floor(growthRaw * st.growthSteps.length));
        activeGrowthPhase = st.growthSteps[pIdx];
        phaseProgress = growthRaw * st.growthSteps.length - pIdx;
        if (growthPhaseRef.current !== pIdx) {
          growthPhaseRef.current = pIdx;
          setGrowthPhaseIdx(pIdx);
          setSelectedId(activeGrowthPhase.nodeId);
        }
      } else if (growthPhaseRef.current !== null) {
        growthPhaseRef.current = null;
        setGrowthPhaseIdx(null);
      }

      const lod: 0 | 1 | 2 = cam.zoom < 0.95 ? 0 : cam.zoom < 1.35 ? 1 : 2;
      const fsBoost = isFullscreen ? Math.min(1.45, Math.min(viewW / 860, viewH / 460)) : 1;
      const centerX = isFullscreen ? (viewW - 260) / 2 : viewW / 2;
      const centerY = viewH / 2;
      const projectedLobes: ProjectedLobe[] = BRAIN_VOLUME_LOBES.map((lobe) =>
        projectLobe3D(lobe, hexToRgbTuple(farben[lobe.ton]), cam.yaw, cam.pitch, cam.zoom, fsBoost, centerX, centerY, cam.panX, cam.panY),
      ).sort((a, b) => b.pz - a.pz);

      drawVolumetricGlassShell(ctx, projectedLobes, "back", inkRgb);

      const projectedNodes: ProjectedNode[] = st.alleNodes.map((n) => ({ ...n, ...project3D(n.x, n.y, n.z) }));
      cam.projectedNodes = projectedNodes;
      const projMap: Record<string, ProjectedNode> = Object.fromEntries(projectedNodes.map((n) => [n.id, n]));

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

      if (activeGrowthPhase) {
        const activeN = projMap[activeGrowthPhase.nodeId];
        if (activeN) {
          const [rr, rg, rb] = hexToRgbTuple(activeGrowthPhase.color);
          targetGlow.globalAlpha = 1;
          targetGlow.strokeStyle = `rgba(${rr}, ${rg}, ${rb}, ${(1 - phaseProgress) * 0.95})`;
          targetGlow.lineWidth = 2.6;
          targetGlow.beginPath();
          targetGlow.arc(activeN.sx, activeN.sy, (10 + phaseProgress * 46) * activeN.scale, 0, Math.PI * 2);
          targetGlow.stroke();
        }
      }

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

      st.edges.forEach(([fromId, toId, edgeColor, isPrimary]) => {
        const a = projMap[fromId];
        const b = projMap[toId];
        if (!a || !b) return;
        const touchesSelected = fromId === st.selectedId || toId === st.selectedId;
        const inActiveRegion = st.activeRegion !== "all" && (a.region === st.activeRegion || b.region === st.activeRegion);
        const isGrowthEdge =
          activeGrowthPhase !== null &&
          ((fromId === activeGrowthPhase.fromId && toId === activeGrowthPhase.toId) ||
            (fromId === activeGrowthPhase.toId && toId === activeGrowthPhase.fromId));
        if (lod === 0 && !isPrimary && !touchesSelected && !inActiveRegion && !isGrowthEdge) return;
        const highlighted = touchesSelected || inActiveRegion || isGrowthEdge;
        const dimmed = (st.activeRegion !== "all" && !inActiveRegion && !touchesSelected) || (growthActive && !isGrowthEdge);
        const [er, eg, eb] = hexToRgbTuple(edgeColor);
        const baseAlpha = Math.max(0.05, isGrowthEdge ? 0.92 : dimmed ? 0.08 : highlighted ? 0.72 : isPrimary ? 0.3 : 0.16);
        ctx.strokeStyle = `rgba(${er}, ${eg}, ${eb}, ${baseAlpha})`;
        ctx.lineWidth = isGrowthEdge ? 2.4 : highlighted ? 1.35 : 0.85;
        ctx.beginPath();
        ctx.moveTo(a.sx, a.sy);
        ctx.lineTo(b.sx, b.sy);
        ctx.stroke();
      });

      if (activeGrowthPhase) {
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
          ctx.fillStyle = farben.startWort;
          ctx.beginPath();
          ctx.arc(ix, iy, 4.6, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      const pendingLabels: LabelKandidat3D[] = [];
      const visibleDots: Array<{ x: number; y: number; dotR: number }> = [];

      for (const n of sortedNodes) {
        const isSelected = n.id === st.selectedId;
        const isGrowthNode = activeGrowthPhase?.nodeId === n.id;
        const inRegion = st.activeRegion === "all" || st.activeRegion === n.region;
        const tfMatch =
          st.timeframe === "all" ||
          n.isNew ||
          (st.timeframe === "7d" && n.dateIso !== null && n.dateIso >= st.datumsGrenzen.siebenTage) ||
          (st.timeframe === "last" && st.datumsGrenzen.letztes !== null && n.dateIso === st.datumsGrenzen.letztes);

        if (lod === 0 && !n.main && !isSelected && !isGrowthNode && st.activeRegion !== n.region) continue;

        const baseSize = lod === 0 ? (n.main ? 2.4 : 1.4) : n.main ? 3.2 : 1.9;
        const dotR = (isGrowthNode ? baseSize * 1.45 : baseSize) * Math.min(1.25, n.scale);
        let depthAlpha = Math.max(0.35, Math.min(1, 0.9 - n.pz / 340));
        if (growthActive && !isGrowthNode) depthAlpha *= 0.4;
        else if (!inRegion && !isSelected) depthAlpha *= 0.25;
        else if (!tfMatch && !isSelected && st.activeRegion === "all") depthAlpha *= 0.35;

        ctx.globalAlpha = depthAlpha;
        visibleDots.push({ x: n.sx, y: n.sy, dotR });
        ctx.beginPath();
        ctx.arc(n.sx, n.sy, dotR, 0, Math.PI * 2);
        ctx.fillStyle = n.color;
        ctx.fill();
        if (isSelected || isGrowthNode) {
          ctx.strokeStyle = farben.startWort;
          ctx.lineWidth = 1.3;
          ctx.stroke();
        }

        const showTitle =
          isGrowthNode ||
          (lod === 0 && isSelected && st.activeRegion !== "all") ||
          (lod === 1 && (isSelected || (n.main && n.pz < 40 && inRegion) || (st.activeRegion === n.region && n.main))) ||
          (lod === 2 && inRegion && n.pz < 130);
        const showSub = isGrowthNode || (lod === 2 && inRegion && n.pz < 110) || (lod === 1 && isSelected);

        if (showTitle) {
          pendingLabels.push({
            id: n.id,
            x: n.sx,
            y: n.sy,
            pz: n.pz,
            dotR,
            depthAlpha,
            label: n.label,
            subText: showSub ? n.sub : null,
            subColor: n.isNew || isGrowthNode ? farben.st1 : n.color,
            mustShow: isSelected || isGrowthNode,
            main: n.main,
          });
        }
      }

      ctx.globalAlpha = 1;
      drawVolumetricGlassShell(ctx, projectedLobes.slice(-4), "front", inkRgb);

      const pillsToDraw: ProjectedPill[] = REGIONS.map((reg) => {
        const p = project3D(reg.pillPos[0], reg.pillPos[1], reg.pillPos[2], 1);
        const text = `${reg.id} ${spracheRef.current === "en" ? reg.shortNameEn : reg.shortName}`;
        ctx.font = "600 9.5px ui-monospace, monospace";
        return { region: reg, sx: p.sx, sy: p.sy, pz: p.pz, w: ctx.measureText(text).width + 20, h: 20 };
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
        if (Math.hypot(cx - lbl.x, cy - lbl.y) > lbl.dotR + 18) {
          ctx.save();
          ctx.globalAlpha = lbl.depthAlpha * 0.45;
          ctx.strokeStyle = farben.muted;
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
        ctx.strokeStyle = `rgba(${bgR}, ${bgG}, ${bgB}, 0.85)`;
        ctx.font = "600 9.5px Inter, system-ui, sans-serif";
        const titleY = lbl.subText ? lbl.box.y0 + 9 : lbl.box.y0 + 10;
        ctx.strokeText(lbl.label, cx, titleY);
        ctx.fillStyle = farben.startWort;
        ctx.fillText(lbl.label, cx, titleY);
        if (lbl.subText) {
          ctx.font = "500 8.5px ui-monospace, monospace";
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
        const regHex = regionFarbe(reg.id, farben);
        const [rr, rg, rb] = hexToRgbTuple(regHex);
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
        ctx.fillStyle = isFocused
          ? `rgba(${midR}, ${midG}, ${midB}, 0.96)`
          : `rgba(${bgR}, ${bgG}, ${bgB}, 0.82)`;
        ctx.fill();
        ctx.strokeStyle = isFocused ? regHex : `rgba(${rr}, ${rg}, ${rb}, 0.58)`;
        ctx.lineWidth = isFocused ? 1.5 : 1;
        ctx.stroke();
        ctx.fillStyle = regHex;
        ctx.beginPath();
        ctx.arc(px + 9, pill.sy, 2.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.font = "600 9.5px ui-monospace, monospace";
        ctx.fillStyle = farben.startWort;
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
      if (draw(now)) rafId = window.requestAnimationFrame(tick);
    };
    const scheduleRender = () => {
      if (!rafId) rafId = window.requestAnimationFrame(tick);
    };
    scheduleRenderRef.current = scheduleRender;
    scheduleRender();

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
    const onContextMenu = (ev: MouseEvent) => ev.preventDefault();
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
      const pillHit = [...cam.projectedPills]
        .sort((a, b) => a.pz - b.pz)
        .find((p) => Math.abs(cx - p.sx) <= p.w / 2 + 4 && Math.abs(cy - p.sy) <= p.h / 2 + 4);
      if (pillHit) {
        focusRegion(pillHit.region.id);
        return;
      }
      const hit = [...cam.projectedNodes]
        .sort((a, b) => a.pz - b.pz)
        .find((n) => Math.hypot(cx - n.sx, cy - n.sy) <= 14);
      if (hit) selectNode(hit.id, false);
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
      canvas.removeEventListener("mousedown", onMouseDown);
      canvas.removeEventListener("contextmenu", onContextMenu);
      canvas.removeEventListener("wheel", onWheel);
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("resize", onResize);
    };
  }, [adjustZoom, focusRegion, isFullscreen, istLeer, selectNode]);

  useEffect(() => {
    if (!istLeer) scheduleRenderRef.current();
  }, [activeRegion, alleNodes, animAus, isFullscreen, istLeer, selectedId, timeframe]);

  const selectedNode = alleNodeById[selectedId] ?? alleNodes[0] ?? null;
  const verweisSpruenge = useMemo(
    () => bereiteVerweisSpruenge(selectedNode?.verweise, sprache),
    [selectedNode?.verweise, sprache],
  );

  const linkedNodes = useMemo(() => {
    if (!selectedNode) return [];
    const seen = new Set<string>();
    return edges
      .filter((e) => e[0] === selectedNode.id || e[1] === selectedNode.id)
      .map((e) => alleNodeById[e[0] === selectedNode.id ? e[1] : e[0]])
      .filter((n): n is CortexNode => {
        if (!n || seen.has(n.id)) return false;
        seen.add(n.id);
        return true;
      });
  }, [alleNodeById, edges, selectedNode]);

  async function nimmErfahrungZurueck(id: string) {
    setUndoFehler(null);
    setUndoAktiv(id);
    try {
      await tutorBrainErfahrungZurueck(id);
      if (onBrainGeaendert) onBrainGeaendert();
      else ladeEigenBrain();
    } catch (e) {
      setUndoFehler(String(e));
    } finally {
      setUndoAktiv(null);
    }
  }

  const echteSichtbar = echteAbschluesse.filter((a) => a.status !== "weg");
  const alleErfahrungen: TutorErfahrung[] = useMemo(() => {
    const g = brain?.nutzer_gedaechtnis;
    if (!g) return [];
    return [...g.globale_erfahrungen, ...Object.values(g.cortex_erfahrungen).flat()];
  }, [brain]);
  const alleLernregeln = useMemo(
    () => Object.values(brain?.nutzer_gedaechtnis.cortex_lernregeln ?? {}).flat(),
    [brain],
  );

  if (istLeer) {
    return (
      <div className="karte stapel gehirn-leer-karte" data-testid="gehirn-leer">
        <p>{t("Hier wächst dein 3D-Gehirn, sobald dein Vault Inhalte hat.", "Your 3D Brain grows here once your vault has content.")}</p>
        <p className="klein gedaempft">
          {t(
            "Lege ein Fach an oder starte eine Lektion — Knoten, Verbindungen, Lernregeln und Sitzungen erscheinen dann automatisch hier.",
            "Create a subject or start a lesson — nodes, connections, learning rules and sessions will appear here automatically.",
          )}
        </p>
      </div>
    );
  }

  const selectedRegion = selectedNode ? REGION_BY_ID[selectedNode.region] : REGION_BY_ID.G5;
  const aktiveGrowthPhase = growthPhaseIdx !== null ? (growthSteps[growthPhaseIdx] ?? null) : null;
  const knotenZahl = gehirn?.knoten.length ?? 0;
  const fachZahl = gehirn?.faecher.length ?? 0;
  const kantenZahl = gehirn?.kanten.length ?? 0;
  const aktuelleZoomStufe = zoomStufeLabel(zoomPct / 100, sprache);

  const camBar = (
    <div className="cw-c3d-cam-bar">
      <span className="cw-c3d-lod-pille" title={t("Zoom-Stufe (Überblick → Themen → Detail)", "Zoom level (Overview → Topics → Detail)")}>
        {aktuelleZoomStufe}
      </span>
      <span className="cw-c3d-pdf-zoom" role="group" aria-label="Zoom">
        <button type="button" className="cw-c3d-tool-btn cw-c3d-ico-only" onClick={() => adjustZoom(-0.25)} aria-label={t("Herauszoomen", "Zoom out")} title={t("Herauszoomen", "Zoom out")}>
          <Icon name="minus" />
        </button>
        <button type="button" className="cw-c3d-tool-btn cw-c3d-zoom-btn" onClick={resetCamera} aria-label={t("Ansicht zurücksetzen", "Reset view")} title={t("Ansicht & Zoom zurücksetzen", "Reset view & zoom")}>
          {zoomPct} %
        </button>
        <button type="button" className="cw-c3d-tool-btn cw-c3d-ico-only" onClick={() => adjustZoom(0.25)} aria-label={t("Hineinzoomen", "Zoom in")} title={t("Hineinzoomen", "Zoom in")}>
          <Icon name="plus" />
        </button>
      </span>
      <button type="button" className="cw-c3d-tool-btn cw-c3d-ico-only" onClick={resetCamera} aria-label={t("Kamera zurücksetzen", "Reset camera")} title={t("Kamera zurücksetzen", "Reset camera")}>
        <Icon name="reset" />
      </button>
      <button type="button" className={`cw-c3d-tool-btn${isFullscreen ? " primaer" : ""}`} onClick={() => setIsFullscreen((f) => !f)}>
        <Icon name={isFullscreen ? "fsClose" : "fs"} />
        <span>{isFullscreen ? t("Schließen", "Close") : t("Vollbild", "Fullscreen")}</span>
      </button>
    </div>
  );

  const zeitraumUndWachstum = (
    <div className="cw-c3d-cam-bar">
      <button type="button" className="cw-c3d-tool-btn" onClick={replayGrowth} disabled={growthSteps.length === 0}>
        <Icon name="replay" />
        <span>{t("Wachstum abspielen", "Replay growth")}</span>
      </button>
      <div role="tablist" aria-label={t("Zeitraum", "Timeframe")} className="cw-c3d-seg">
        {(
          [
            ["last", t("Letzter Stand", "Latest")],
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
            onClick={() => setTimeframe(id)}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );

  const regionBar = (
    <div className="cw-c3d-region-bar" role="group" aria-label={t("Gehirn-Regionen G1 bis G6 fokussieren", "Focus brain regions G1 to G6")}>
      <button type="button" className={`cw-c3d-region-chip${activeRegion === "all" ? " aktiv" : ""}`} aria-pressed={activeRegion === "all"} onClick={() => focusRegion("all")}>
        {t("Alle", "All")}
      </button>
      {REGIONS.map((reg) => {
        const anzahl = alleNodes.filter((n) => n.region === reg.id).length;
        return (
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
              {anzahl > 0 ? ` (${anzahl})` : ""}
            </span>
          </button>
        );
      })}
    </div>
  );

  const inspectorCard = (
    <aside
      className={`cw-karte cw-c3d-inspector${isFullscreen ? " cw-c3d-inspector-fs" : ""}`}
      aria-label={t("Neuron-Inspektor", "Neuron inspector")}
    >
      {selectedNode ? (
        <>
          <div className="cw-c3d-inspector-body">
            <div className="cw-zeile-abstand">
              <span className={`cw-pille cw-c3d-badge-${selectedRegion.cssKey}`}>{selectedNode.badge}</span>
              <span className={`cw-c3d-mono ${selectedNode.isWarn ? "cw-text-warn" : "cw-text-ok"}`}>
                {selectedNode.score}
              </span>
            </div>

            <h4 className="cw-c3d-inspector-title">{selectedNode.title}</h4>
            <p className="cw-klein cw-muted cw-c3d-inspector-desc">{selectedNode.body}</p>

            <div className="cw-c3d-stats">
              <div>
                <span className="cw-c3d-stat-label">{t("VERKNÜPFUNGEN", "CONNECTIONS")}</span>
                <strong className="cw-c3d-stat-val">{selectedNode.links}</strong>
              </div>
              <div>
                <span className="cw-c3d-stat-label">{t("WIRKUNG", "IMPACT")}</span>
                <strong className={`cw-c3d-stat-val ${selectedNode.isWarn ? "cw-text-warn" : "cw-text-ok"}`}>
                  {selectedNode.impact}
                </strong>
              </div>
            </div>

            {(selectedNode.fachId && onOeffneFach) ||
            (selectedNode.notizen && selectedNode.notizen.length > 0 && onOeffneNotiz) ||
            (verweisSpruenge.length > 0 && onSpringe) ||
            (selectedNode.chronikZiel && selectedNode.chronikZiel.art !== "keins" && onChronikZiel) ||
            (selectedNode.vaultKnotenId && onAlleDetails) ? (
              <div className="cw-c3d-links-wrap">
                <span className="cw-c3d-stat-label">{t("SPRÜNGE", "JUMPS")}</span>
                <div className="cw-c3d-links-list">
                  {selectedNode.fachId && onOeffneFach && (
                    <button
                      type="button"
                      className="cw-c3d-link-btn"
                      onClick={() => onOeffneFach({ fach: selectedNode.fachId!, thema: selectedNode.themaId ?? undefined })}
                    >
                      <span>{t("Fach öffnen", "Open subject")}</span>
                      <span className="cw-c3d-mono cw-muted">→</span>
                    </button>
                  )}
                  {selectedNode.notizen?.map((nz) =>
                    onOeffneNotiz ? (
                      <button key={nz.id} type="button" className="cw-c3d-link-btn" onClick={() => onOeffneNotiz(nz.id)}>
                        <span>{nz.titel || t("Notiz öffnen", "Open note")}</span>
                        <span className="cw-c3d-mono cw-muted">{t("Notiz →", "Note →")}</span>
                      </button>
                    ) : null,
                  )}
                  {onSpringe &&
                    verweisSpruenge.map((sp) => (
                      <button key={sp.key} type="button" className="cw-c3d-link-btn" onClick={() => onSpringe(sp.verweis)}>
                        <span>{sp.label}</span>
                        <span className="cw-c3d-mono cw-muted">→</span>
                      </button>
                    ))}
                  {selectedNode.chronikZiel && selectedNode.chronikZiel.art !== "keins" && onChronikZiel && (
                    <button type="button" className="cw-c3d-link-btn" onClick={() => onChronikZiel(selectedNode.chronikZiel!)}>
                      <span>{t("Zum Eintrag springen", "Open entry")}</span>
                      <span className="cw-c3d-mono cw-muted">→</span>
                    </button>
                  )}
                  {selectedNode.vaultKnotenId && onAlleDetails && (
                    <button type="button" className="cw-c3d-link-btn" onClick={() => onAlleDetails(selectedNode.vaultKnotenId!)}>
                      <span>{t("Alle Details", "All details")}</span>
                      <span className="cw-c3d-mono cw-muted">→</span>
                    </button>
                  )}
                </div>
              </div>
            ) : null}

            {selectedNode.eintraege && selectedNode.eintraege.length > 0 && (
              <div className="cw-c3d-links-wrap">
                <span className="cw-c3d-stat-label">{t("WHITEBOARDS / QUELLEN", "BOARDS / SOURCES")}</span>
                <div className="cw-c3d-links-list">
                  {selectedNode.eintraege.slice(0, 4).map((e) => (
                    <div key={e.plan} className="cw-c3d-link-btn">
                      <span>{e.quellen.length > 0 ? e.quellen.join(" · ") : e.titel}</span>
                      <span className="cw-c3d-mono cw-muted">{e.datum}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="cw-c3d-links-wrap">
              <div className="cw-zeile-abstand">
                <span className="cw-c3d-stat-label">{t("VERKNÜPFTE NEURONEN", "CONNECTED NEURONS")}</span>
                {linkedNodes.length > 0 && <span className="cw-c3d-mono cw-c3d-accent-txt">{t("Klick springt", "Click to jump")}</span>}
              </div>
              {linkedNodes.length === 0 ? (
                <p className="cw-klein cw-muted cw-c3d-inspector-desc">
                  {t("Keine direkten Verbindungen im aktuellen Filter.", "No direct connections in the current filter.")}
                </p>
              ) : (
                <div className="cw-c3d-links-list">
                  {linkedNodes.map((ln) => {
                    const lnReg = REGION_BY_ID[ln.region];
                    return (
                      <button key={ln.id} type="button" className="cw-c3d-link-btn" onClick={() => selectNode(ln.id, false)}>
                        <span className="cw-c3d-link-left">
                          <span className={`cw-c3d-dot cw-c3d-dot-${lnReg.cssKey}`} aria-hidden="true" />
                          <span>{ln.label}</span>
                        </span>
                        <span className="cw-c3d-mono cw-muted">{ln.sub} →</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
            {undoFehler && (
              <p className="fehler cw-klein" role="alert">
                {undoFehler}
              </p>
            )}
          </div>

          <div className="cw-c3d-inspector-foot">
            {selectedNode.isProtected ? (
              <span className="cw-pille cw-pille-warn">
                <Icon name="lock" /> {selectedNode.region === "G1" ? t("Gold-Kern geschützt", "Gold Core protected") : t("Im Vault geschützt", "Stored in vault")}
              </span>
            ) : selectedNode.erfahrungId ? (
              <button
                type="button"
                className="cw-c3d-tool-btn"
                disabled={undoAktiv === selectedNode.erfahrungId}
                onClick={() => void nimmErfahrungZurueck(selectedNode.erfahrungId!)}
              >
                <Icon name="undo" />
                <span>{t("1-Klick-Undo", "1-click undo")}</span>
              </button>
            ) : (
              <span className="cw-klein cw-muted">{selectedNode.region} · {t("Echte Vault-Daten", "Real vault data")}</span>
            )}
            <span className="cw-c3d-mono cw-muted">{selectedNode.dateIso ?? "Vault"}</span>
          </div>
        </>
      ) : (
        <p className="cw-klein cw-muted">{t("Wähle einen Punkt im 3D-Gehirn.", "Select a node in the 3D Brain.")}</p>
      )}
    </aside>
  );

  const canvasElement = (
    <canvas
      ref={canvasRef}
      data-testid="gehirn-3d-canvas"
      data-theme="dunkel"
      width={CANVAS_W}
      height={CANVAS_H}
      className={isFullscreen ? "cw-c3d-canvas-fs" : "cw-c3d-canvas"}
      role="img"
      aria-label={t(
        `Interaktiver 3D-Kortex mit ${alleNodes.length} echten Vault- und Cortex-Knoten`,
        `Interactive 3D cortex with ${alleNodes.length} real vault and Cortex nodes`,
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
              <span ref={angleRef} className="cw-c3d-mono">{t("3D-Winkel: 15° / 8°", "3D angle: 15° / 8°")}</span>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <div className="cw-stapel" data-testid="gehirn-3d">
      {echteSichtbar.length > 0 && (
        <section className="cw-karte cw-c3d-header-card" aria-label={t("Offene Lektions-Abschlüsse", "Open lesson completions")}>
          <div className="cw-c3d-abschluss-kopf">
            <span className="cw-c3d-eyebrow">
              {t(
                `Offene Abschlüsse (${echteSichtbar.length}) · Ins Gehirn übernehmen`,
                `Open completions (${echteSichtbar.length}) · Apply to brain`,
              )}
            </span>
            {onOeffneWerkstatt && (
              <button type="button" className="cw-mini-knopf" onClick={onOeffneWerkstatt}>
                {t("Tutor-Werkstatt →", "Tutor Workshop →")}
              </button>
            )}
          </div>
          <div className="cw-c3d-abschluss-liste">
            {echteSichtbar.map((a) => {
              const istBestaetigt = a.status === "bestaetigt";
              return (
                <div key={a.id} className={`cw-c3d-abschluss-zeile${istBestaetigt ? " bestaetigt" : ""}`}>
                  <div className="cw-c3d-abschluss-info">
                    <strong>{istBestaetigt ? "✓ " : ""}{a.titel}</strong>
                    <span className="cw-c3d-abschluss-meta">{a.zusammenfassung}</span>
                  </div>
                  <div className="cw-c3d-abschluss-aktionen">
                    {!istBestaetigt ? (
                      <>
                        <button
                          type="button"
                          className="cw-mini-knopf aktiv"
                          aria-label={t(`Lektion „${a.titel}“ abschließen`, `Complete lesson "${a.titel}"`)}
                          onClick={() => {
                            abschlussBus.setzeStatus(a.id, "bestaetigt");
                            setSelectedId(`g5_echt_${a.id}`);
                            replayGrowth();
                          }}
                        >
                          {t("Abschließen", "Complete")}
                        </button>
                        <button type="button" className="cw-mini-knopf" onClick={() => abschlussBus.setzeStatus(a.id, "weg")}>
                          {t("Später", "Later")}
                        </button>
                      </>
                    ) : (
                      <button type="button" className="cw-mini-knopf aktiv" onClick={() => abschlussBus.setzeStatus(a.id, "weg")}>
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

      {fullscreenOverlay ?? (
        <section className="cw-c3d-hero" aria-label={t("3D Cortex und Neuron-Inspektor", "3D Cortex and Neuron Inspector")}>
          <div className="cw-karte cw-c3d-brain-card">
            <div className="cw-c3d-toolbar">
              <div className="cw-tags">
                <strong className="cw-klein">{t("Was hat mein Gehirn / Cortex gerade von mir gelernt?", "What has my Brain / Cortex just learned from me?")}</strong>
                <span className="cw-pille cw-pille-neutral">{t(`${fachZahl} Fächer`, `${fachZahl} subjects`)}</span>
                <span className="cw-pille cw-pille-ok">{t(`${knotenZahl} Knoten`, `${knotenZahl} nodes`)}</span>
                {alleLernregeln.length > 0 && (
                  <span className="cw-pille cw-pille-info">{t(`${alleLernregeln.length} Lernregeln`, `${alleLernregeln.length} rules`)}</span>
                )}
              </div>
              {camBar}
            </div>

            {regionBar}

            <div className="cw-c3d-stage">
              {canvasElement}
              {aktiveGrowthPhase && (
                <div className="cw-c3d-growth-hud" role="status">
                  <strong>{t("▶ Wachstum:", "▶ Growth:")}</strong> {aktiveGrowthPhase.label}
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
                  {t("Gold-Kern / Teilweise", "Gold Core / Partial")}
                </span>
                <span className="cw-c3d-legend-item">
                  <span className="cw-c3d-dot cw-c3d-dot-g5" aria-hidden="true" />
                  {t("Sitzt sicher", "Solid")}
                </span>
                <span className="cw-c3d-legend-item">
                  <span className="cw-c3d-dot cw-c3d-dot-g6" aria-hidden="true" />
                  {t("Üben / Chronik", "Practice / Timeline")}
                </span>
              </div>
              <span ref={angleRef} className="cw-c3d-mono cw-muted">{t("3D-Winkel: 15° / 8°", "3D angle: 15° / 8°")}</span>
            </div>
          </div>

          {inspectorCard}
        </section>
      )}

      <section className="cw-c3d-bottom-grid" aria-label={t("Aktivität, Lernregeln und Schnellzugriff", "Activity, learning rules and quick access")}>
        <article className="cw-karte cw-c3d-bottom-card">
          <header className="cw-zeile-abstand">
            <h4 className="cw-c3d-card-h">{t("Aktivität & Erfahrungen", "Activity & experiences")}</h4>
            <span className="cw-c3d-mono cw-muted">
              {chronik.length + alleErfahrungen.length > 0 ? `${chronik.length + alleErfahrungen.length}` : t("Leer", "Empty")}
            </span>
          </header>
          <div className="cw-stapel-eng">
            {alleErfahrungen.slice(0, 3).map((e) => (
              <div key={e.id} className="cw-c3d-proto-row">
                <button type="button" className="cw-c3d-row-btn" onClick={() => selectNode(e.cortex ? `g4_exp_${e.id}` : `g3_exp_${e.id}`, true)}>
                  <div>
                    <strong className="cw-klein">{e.regel}</strong>
                    <div className="cw-klein cw-muted">{e.cortex ?? t("Global", "Global")} · {e.seit}</div>
                  </div>
                </button>
                <button
                  type="button"
                  className="cw-mini-knopf cw-c3d-undo-link"
                  disabled={undoAktiv === e.id}
                  onClick={() => void nimmErfahrungZurueck(e.id)}
                >
                  Undo
                </button>
              </div>
            ))}
            {chronik.slice(0, 3).map((c, i) => (
              <button
                key={`${c.t}-${c.art}-${i}`}
                type="button"
                className="cw-c3d-row-btn"
                onClick={() => {
                  if (c.ziel.art !== "keins" && onChronikZiel) onChronikZiel(c.ziel);
                  else selectNode(`g6_c_${i}`, true);
                }}
              >
                <div>
                  <strong className="cw-klein">{c.titel || chronikSatz(c)}</strong>
                  <div className="cw-klein cw-muted">{chronikSatz(c)} · {uhrzeit(c.t)}</div>
                </div>
              </button>
            ))}
            {alleErfahrungen.length === 0 && chronik.length === 0 && (
              <p className="cw-klein cw-muted cw-c3d-inspector-desc">
                {t("Noch keine Sitzungen oder Erfahrungen protokolliert.", "No sessions or experiences recorded yet.")}
              </p>
            )}
          </div>
        </article>

        <article className="cw-karte cw-c3d-bottom-card">
          <header className="cw-zeile-abstand">
            <h4 className="cw-c3d-card-h">{t("Lernregeln & Profil", "Learning rules & profile")}</h4>
            <span className="cw-c3d-mono cw-muted">{alleLernregeln.length}</span>
          </header>
          <div className="cw-stapel-eng">
            {brain?.nutzer_gedaechtnis.profil_vorhanden ? (
              <button type="button" className="cw-c3d-row-btn" onClick={() => selectNode("g3_profil", true)}>
                <div>
                  <strong className="cw-klein">{t("Lernprofil aktiv", "Learning profile active")}</strong>
                  <div className="cw-klein cw-muted">{brain.nutzer_gedaechtnis.profil_vorschau || "profil/lernprofil.md"}</div>
                </div>
              </button>
            ) : (
              <p className="cw-klein cw-muted cw-c3d-inspector-desc">
                {t("Noch kein Lernprofil (profil/lernprofil.md) hinterlegt.", "No learning profile (profil/lernprofil.md) saved yet.")}
              </p>
            )}
            {alleLernregeln.slice(0, 3).map((r) => (
              <button key={r.id} type="button" className="cw-c3d-row-btn" onClick={() => selectNode(`g4_cx1_${r.id}`, true)}>
                <div>
                  <strong className="cw-klein">{r.text}</strong>
                  <div className="cw-klein cw-muted">{r.cortex} · {r.seit}</div>
                </div>
              </button>
            ))}
            {alleLernregeln.length === 0 && (
              <p className="cw-klein cw-muted cw-c3d-inspector-desc">
                {t("Noch keine Cortex-Lernregeln gespeichert.", "No Cortex learning rules saved yet.")}
              </p>
            )}
            {brain && (
              <div className="cw-c3d-gold-row">
                <span className="cw-klein">
                  {t(
                    `G1 Gold-Kern v${brain.haupt_brain.begleitung_version} geschützt`,
                    `G1 Gold Core v${brain.haupt_brain.begleitung_version} protected`,
                  )}
                </span>
                <Icon name="lock" />
              </div>
            )}
          </div>
        </article>

        <article className="cw-karte cw-c3d-bottom-card cw-c3d-ab-card">
          <div className="cw-stapel-eng">
            <h4 className="cw-c3d-card-h">{t("Überblick & Wechsel", "Overview & views")}</h4>
            <p className="cw-klein cw-muted cw-c3d-inspector-desc">
              {t(
                `${fachZahl} Fächer · ${knotenZahl} Knoten · ${kantenZahl} Verbindungen`,
                `${fachZahl} subjects · ${knotenZahl} nodes · ${kantenZahl} connections`,
              )}
            </p>
          </div>
          <div className="cw-stapel-eng">
            {onOeffneListe && (
              <button type="button" className="cw-c3d-tool-btn cw-c3d-ab-btn" onClick={onOeffneListe}>
                {t("Zur Liste", "Open list")}
              </button>
            )}
            {onOeffneChronik && (
              <button type="button" className="cw-c3d-tool-btn cw-c3d-ab-btn" onClick={onOeffneChronik}>
                {t("Was ist passiert", "Activity log")}
              </button>
            )}
            {onStartAb && (
              <button type="button" className="cw-knopf cw-knopf-primaer cw-c3d-ab-btn" onClick={onStartAb}>
                <Icon name="compare" />
                <span>{t("Verständnis-Test öffnen", "Open comprehension test")}</span>
              </button>
            )}
            {!onStartAb && onOeffneWerkstatt && (
              <button type="button" className="cw-knopf cw-knopf-primaer cw-c3d-ab-btn" onClick={onOeffneWerkstatt}>
                <span>{t("Tutor-Werkstatt öffnen", "Open Tutor Workshop")}</span>
              </button>
            )}
          </div>
        </article>
      </section>
    </div>
  );
}
