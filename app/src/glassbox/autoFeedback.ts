import { version as APP_VERSION } from "../../package.json";
import { feedbackSenden } from "../api";
import { leseKontext } from "../feedback/kontext";
import { leseGlasboxAutoFeedback } from "../inspektor/aktiv";
import type { GedaechtnisId, Zug } from "./api";

export const GLASBOX_AUTO_DEDUP_KEY = "lern.glasbox.autoFeedback.gemeldet";
export const ZUG_DAUER_GRENZE_MS = 30_000;
export const CACHE_HIT_GRENZE = 0.5;
/** Grace period before flagging a missing assembler report on a captured turn (arrives shortly after wire capture). */
export const ASSEMBLER_WARTEZEIT_MS = 2_000;

const GEDAECHTNIS_NAME: Record<GedaechtnisId, string> = {
  G1: "G1 Gold-Kern",
  G2: "G2 Vorlagen",
  G3: "G3 Stil",
  G4: "G4 Fächer",
  G5: "G5 Stand",
  G6: "G6 Pflege",
};

interface AuszugDaten {
  schritt?: string;
  auszug?: {
    verworfen?: number;
    gekuerzt?: number;
    vergleich?: { diagnose?: string; erster_bruch?: string };
  } | Array<{ aktion?: string }>;
  zug?: {
    seq?: number;
    status?: string;
    fehlercode?: string | null;
    dropped_total?: number;
  };
}

/** Builds a short, meaningful pre-filled feedback subject from a redacted Glasbox Markdown excerpt. */
export function glasboxBetreff(auszug: string): string {
  const block = /```json\s*\n([\s\S]*?)```/.exec(auszug)?.[1];
  let daten: AuszugDaten | null = null;
  if (block) {
    try {
      daten = JSON.parse(block) as AuszugDaten;
    } catch {
      // Truncated excerpts still expose top-level `schritt` and `seq`.
    }
  }
  const schritt = daten?.schritt ?? /"schritt"\s*:\s*"([^"]+)"/.exec(auszug)?.[1];
  const seqMatch = /"seq"\s*:\s*(\d+)/.exec(auszug)?.[1];
  const seq = typeof daten?.zug?.seq === "number" ? daten.zug.seq : seqMatch ? Number(seqMatch) : undefined;
  const kopf = seq !== undefined ? `Glasbox Zug ${seq}` : "Glasbox";

  if (schritt && schritt in GEDAECHTNIS_NAME) {
    const name = GEDAECHTNIS_NAME[schritt as GedaechtnisId];
    const obj = !Array.isArray(daten?.auszug) ? daten?.auszug : undefined;
    if ((obj?.verworfen ?? 0) > 0) return `${kopf}: ${name} verworfen`;
    if ((obj?.gekuerzt ?? 0) > 0) return `${kopf}: ${name} gekürzt`;
    return `${kopf}: ${name}`;
  }
  if (schritt === "cache") {
    const diag = !Array.isArray(daten?.auszug) ? daten?.auszug?.vergleich?.diagnose : undefined;
    if (diag === "rot") return `${kopf}: Präfix-Bruch`;
    if (diag === "gelb") return `${kopf}: Cache-Warnung`;
    return `${kopf}: Cache`;
  }
  if (schritt === "praefix") return `${kopf}: Präfix`;
  if (schritt === "steuerung") {
    const liste = Array.isArray(daten?.auszug) ? daten.auszug : [];
    if (liste.some((v) => v.aktion === "BLOCK")) return `${kopf}: Gate blockiert`;
    if (liste.some((v) => v.aktion === "REWRITE")) return `${kopf}: Gate umgeschrieben`;
    return `${kopf}: Steuerung`;
  }
  if (schritt === "eingabe") return `${kopf}: Eingabe`;
  if (schritt === "ausgabe") return `${kopf}: Ausgabe`;
  if (schritt === "cli_flags") return `${kopf}: CLI-Flags`;
  if (daten?.zug?.status === "fehler") {
    return daten.zug.fehlercode ? `${kopf}: Fehler (${daten.zug.fehlercode})` : `${kopf}: Fehler`;
  }
  if ((daten?.zug?.dropped_total ?? 0) > 0) {
    return `${kopf}: ${daten!.zug!.dropped_total} Drops`;
  }
  return `${kopf}: Diagnose`;
}

export type GlasboxAnomalieMuster = "drops" | "cache_bruch" | "zug_dauer" | "g5_verworfen" | "kein_assembler";

export interface GlasboxAnomalie {
  muster: GlasboxAnomalieMuster;
  betreff: string;
  detail: string;
}

/** Pure detector for hard technical anomalies in a recorded Glasbox turn. */
export function erkenneGlasboxAnomalien(
  zug: Zug,
  dropped: number,
  mitKeinAssembler = true,
): GlasboxAnomalie[] {
  const funde: GlasboxAnomalie[] = [];

  if (dropped > 0) {
    funde.push({
      muster: "drops",
      betreff: `Glasbox: ${dropped} Aufzeichnungen verloren (Drops)`,
      detail: `dropped_total=${dropped}`,
    });
  }

  const cd = zug.assembler?.cache_diff;
  const cacheQuote = zug.cache && zug.cache.eingabe > 0 ? zug.cache.treffer / zug.cache.eingabe : null;
  if (cd?.diagnose === "rot" && cd.modell_gleich && (cacheQuote === null || cacheQuote < CACHE_HIT_GRENZE)) {
    const prozent = cacheQuote !== null ? `${Math.round(cacheQuote * 100)} %` : "unbekannt";
    funde.push({
      muster: "cache_bruch",
      betreff: `Glasbox Zug ${zug.seq}: Präfix-Bruch (Cache-Hit ${prozent})`,
      detail: `vorher_seq=${cd.vorher_seq}, erster_bruch=${cd.erster_bruch ?? "unbekannt"}, cache_hit=${prozent}`,
    });
  }

  if (zug.dauer_ms > ZUG_DAUER_GRENZE_MS) {
    const sek = (zug.dauer_ms / 1000).toFixed(1);
    funde.push({
      muster: "zug_dauer",
      betreff: `Glasbox Zug ${zug.seq}: Zug-Dauer ${sek} s (> 30 s)`,
      detail: `dauer_ms=${zug.dauer_ms}`,
    });
  }

  const g5 = zug.assembler?.gedaechtnisse.find((g) => g.id === "G5");
  if (g5 && g5.verworfen > 0) {
    funde.push({
      muster: "g5_verworfen",
      betreff: `Glasbox Zug ${zug.seq}: G5 Stand verworfen (${g5.verworfen}×)`,
      detail: `g5_verworfen=${g5.verworfen}, tokens_verworfen=${g5.tokens_verworfen}`,
    });
  }

  if (mitKeinAssembler && zug.status === "ok" && Boolean(zug.eingabe) && !zug.assembler) {
    funde.push({
      muster: "kein_assembler",
      betreff: `Glasbox Zug ${zug.seq}: Fehlender Assembler-Bericht`,
      detail: `wahrheits_grenze=${zug.wahrheits_grenze}`,
    });
  }

  return funde;
}

const sitzungGemeldet = new Set<string>();

function tagHeute(jetzt = new Date()): string {
  return jetzt.toISOString().slice(0, 10);
}

function dedupSchluessel(muster: GlasboxAnomalieMuster, version: string): string {
  return `${muster}@${version}`;
}

function leseDedupSpeicher(): Record<string, string> {
  try {
    const roh = localStorage.getItem(GLASBOX_AUTO_DEDUP_KEY);
    if (!roh) return {};
    const parsed = JSON.parse(roh);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? (parsed as Record<string, string>) : {};
  } catch {
    return {};
  }
}

function schreibeDedupSpeicher(karte: Record<string, string>): void {
  try {
    localStorage.setItem(GLASBOX_AUTO_DEDUP_KEY, JSON.stringify(karte));
  } catch {
    // Storage full or disabled; session-level dedup still guards against spam.
  }
}

/** At most once per pattern + app version per day and per session. */
export function darfAutoFeedbackMelden(
  muster: GlasboxAnomalieMuster,
  version = APP_VERSION,
  heute = tagHeute(),
): boolean {
  const k = dedupSchluessel(muster, version);
  if (sitzungGemeldet.has(`${k}#${heute}`)) return false;
  const speicher = leseDedupSpeicher();
  return speicher[k] !== heute;
}

export function merkeAutoFeedbackGemeldet(
  muster: GlasboxAnomalieMuster,
  version = APP_VERSION,
  heute = tagHeute(),
): void {
  const k = dedupSchluessel(muster, version);
  sitzungGemeldet.add(`${k}#${heute}`);
  const speicher = leseDedupSpeicher();
  // Prune stale days so the key never grows unboundedly.
  const bereinigt: Record<string, string> = {};
  for (const [eintrag, tag] of Object.entries(speicher)) {
    if (tag === heute) bereinigt[eintrag] = tag;
  }
  bereinigt[k] = heute;
  schreibeDedupSpeicher(bereinigt);
}

/** For tests only. */
export function setzeAutoFeedbackZurueck(): void {
  sitzungGemeldet.clear();
  try {
    localStorage.removeItem(GLASBOX_AUTO_DEDUP_KEY);
  } catch {
    // ignore
  }
}

/** Strictly anonymized technical report (no prompt text, no learning content, no vault paths). */
function baueAutoFeedbackText(anomalie: GlasboxAnomalie, zug: Zug, version: string): string {
  return [
    `Automatisches Glasbox-Technik-Feedback: ${anomalie.betreff}`,
    "",
    `- Muster: \`${anomalie.muster}\``,
    `- App-Version: \`${version}\``,
    `- Zug: #${zug.seq} (${zug.anbieter} / ${zug.modell}, ${zug.dauer_ms} ms, Status: ${zug.status})`,
    `- Detail: ${anomalie.detail}`,
  ].join("\n");
}

export interface AutoFeedbackOptionen {
  mitKeinAssembler?: boolean;
  version?: string;
  heute?: string;
  sende?: typeof feedbackSenden;
}

/**
 * Checks a recorded Glasbox turn for hard anomalies and silently saves deduplicated
 * anonymized technical feedback via the existing feedback pipeline. Fault-tolerant.
 */
export function meldeGlasboxAnomalien(
  zug: Zug,
  dropped: number,
  optionen: AutoFeedbackOptionen = {},
): Promise<GlasboxAnomalieMuster[]> {
  if (!leseGlasboxAutoFeedback()) return Promise.resolve([]);
  const version = optionen.version ?? APP_VERSION;
  const heute = optionen.heute ?? tagHeute();
  const sende = optionen.sende ?? feedbackSenden;
  const funde = erkenneGlasboxAnomalien(zug, dropped, optionen.mitKeinAssembler ?? true);
  const fällig = funde.filter((a) => darfAutoFeedbackMelden(a.muster, version, heute));
  if (fällig.length === 0) return Promise.resolve([]);

  const ansicht = leseKontext().ansicht || "glasbox";
  const kontext = {
    ansicht,
    lektion: null,
    schritt: null,
    stufe: null,
    letzte_eingabe: null,
  };

  return Promise.all(
    fällig.map(async (anomalie) => {
      // Mark immediately so concurrent events cannot double-send.
      merkeAutoFeedbackGemeldet(anomalie.muster, version, heute);
      try {
        await sende(baueAutoFeedbackText(anomalie, zug, version), false, kontext, {
          art: "fehler",
          markierungen: [],
        });
        return anomalie.muster;
      } catch {
        return null;
      }
    }),
  ).then((ergebnis) => ergebnis.filter((m): m is GlasboxAnomalieMuster => m !== null));
}
