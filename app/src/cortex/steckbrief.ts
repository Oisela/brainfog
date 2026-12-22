import { invoke } from "@tauri-apps/api/core";
import katex from "katex";
import type { CortexAltpruefung } from "../../../typen/CortexAltpruefung";
import type { CortexAngaben } from "../../../typen/CortexAngaben";
import type { CortexAuffrischenErgebnis } from "../../../typen/CortexAuffrischenErgebnis";
import type { CortexDatei } from "../../../typen/CortexDatei";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";

export type SteckbriefSchritt = 1 | 2 | 3 | 4 | 5;

export type DateiRolle =
  | "hauptskriptum"
  | "zweitskript"
  | "uebungsblatt"
  | "loesung"
  | "altpruefung_prof"
  | "altpruefung_fremd"
  | "ignorieren";

export const ART_OPTIONEN: readonly [string, string][] = [
  ["fach", "Fach mit Prüfung"],
  ["projekt", "Projekt"],
  ["forschung", "Research Area"],
];

export const FORM_OPTIONEN: readonly [string, string][] = [
  ["schriftlich", "Schriftlich"],
  ["muendlich", "Mündlich"],
  ["beides", "Kombiniert"],
];

export const TIEFE_OPTIONEN: readonly [string, string][] = [
  ["auswendig", "Auswendig"],
  ["herleiten", "Verstehen & Herleiten"],
  ["nachschauen", "Nur nachschauen"],
];

export const HILFSMITTEL_OPTIONEN: readonly [string, string][] = [
  ["nichts", "Nichts (Stift & Papier)"],
  ["formelsammlung", "Formelsammlung"],
  ["cheatsheet", "1-Seiten-Merkblatt"],
  ["taschenrechner", "Taschenrechner"],
  ["skript", "Skript / Open-Book"],
];

export const DATEI_ROLLEN_OPTIONEN: readonly [DateiRolle, string][] = [
  ["hauptskriptum", "Hauptskriptum"],
  ["zweitskript", "Zweitskript / Buch / Folien"],
  ["uebungsblatt", "Übungsblatt"],
  ["loesung", "Lösung zu Blatt"],
  ["altpruefung_prof", "Altprüfung (eigener Prof)"],
  ["altpruefung_fremd", "Altprüfung (fremd)"],
  ["ignorieren", "Ignorieren / Archiv"],
];

export interface SteckbriefLuecke {
  id: string;
  text: string;
  schritt: 1 | 2 | 3 | 4;
}

export interface KatexErgebnis {
  html: string;
  fehler: boolean;
}

const HILFSMITTEL_NAME = new Map<string, string>(HILFSMITTEL_OPTIONEN);

export function dateiName(pfad: string): string {
  const i = pfad.lastIndexOf("/");
  return i >= 0 ? pfad.slice(i + 1) : pfad;
}

/** Toggles an allowed exam aid while enforcing `nichts` exclusivity (matches `lern-core::cortex`). */
export function toggleHilfsmittel(aktuell: readonly string[] | undefined, wert: string): string[] {
  const liste = [...(aktuell ?? [])];
  const an = liste.includes(wert);
  if (wert === "nichts") {
    return an ? [] : ["nichts"];
  }
  const ohneNichts = liste.filter((x) => x !== "nichts");
  return an ? ohneNichts.filter((x) => x !== wert) : [...ohneNichts, wert];
}

export function hilfsmittelLabel(code: string): string {
  return HILFSMITTEL_NAME.get(code) ?? code;
}

export function hilfsmittelZusammenfassung(liste: readonly string[] | undefined): string | null {
  if (!liste || liste.length === 0) return null;
  if (liste.includes("nichts")) return "Nichts (Stift & Papier)";
  return liste.map(hilfsmittelLabel).join(" · ");
}

/** Maps Cortex `hilfsmittel[]` to the WF3 mock-exam storage format (`hilfsmittelSetzen`). */
export function hilfsmittelFuerWF3(liste: readonly string[] | undefined): {
  modus: string | null;
  text: string | null;
} {
  if (!liste || liste.length === 0) return { modus: null, text: null };
  if (liste.includes("nichts")) return { modus: "keine", text: null };
  const text = hilfsmittelZusammenfassung(liste);
  if (liste.includes("cheatsheet") || liste.includes("skript")) {
    return { modus: "eigene", text };
  }
  if (liste.includes("formelsammlung")) {
    return { modus: "gestellt", text };
  }
  return { modus: "eigene", text };
}

/** Reads the current single role of a file from `CortexAngaben` (WF6 Step 2). */
export function dateiRolleLesen(datei: { kennung: string; art?: string | null }, angaben: CortexAngaben): DateiRolle {
  const id = datei.kennung;
  if (angaben.hauptskriptum === id) return "hauptskriptum";
  if ((angaben.ignorieren ?? []).includes(id)) return "ignorieren";
  if (angaben.loesung_zu && id in angaben.loesung_zu) return "loesung";
  const alt = (angaben.altpruefungen ?? []).find((p) => p.datei === id);
  if (alt) return alt.von === "gleich" ? "altpruefung_prof" : "altpruefung_fremd";
  if ((angaben.zweitskript ?? []).includes(id)) return "zweitskript";
  if (datei.art === "uebungsblatt") return "uebungsblatt";
  if (datei.art === "skript") return "zweitskript";
  return "uebungsblatt";
}

/**
 * Updates a file's single role in `CortexAngaben`.
 * Promoting a file to `hauptskriptum` demotes any previous `hauptskriptum` to `zweitskript` (WF6 §4).
 */
export function dateiRolleSetzen(
  angaben: CortexAngaben,
  dateiId: string,
  rolle: DateiRolle,
  loesungZuId?: string,
): CortexAngaben {
  let hauptskriptum = angaben.hauptskriptum ?? null;
  let zweitskript = (angaben.zweitskript ?? []).filter((id) => id !== dateiId);
  let ignorieren = (angaben.ignorieren ?? []).filter((id) => id !== dateiId);
  let relevant = (angaben.relevant ?? []).filter((id) => id !== dateiId);
  let aufgespart = (angaben.aufgespart ?? []).filter((id) => id !== dateiId);
  const loesung_zu: Record<string, string> = { ...(angaben.loesung_zu ?? {}) };
  delete loesung_zu[dateiId];

  const bestehendeAlt = (angaben.altpruefungen ?? []).find((p) => p.datei === dateiId);
  let altpruefungen: CortexAltpruefung[] = (angaben.altpruefungen ?? []).filter((p) => p.datei !== dateiId);

  if (hauptskriptum === dateiId && rolle !== "hauptskriptum") {
    hauptskriptum = null;
  }

  switch (rolle) {
    case "hauptskriptum":
      if (hauptskriptum && hauptskriptum !== dateiId && !zweitskript.includes(hauptskriptum)) {
        zweitskript = [...zweitskript, hauptskriptum];
      }
      hauptskriptum = dateiId;
      relevant = [...relevant, dateiId];
      break;
    case "zweitskript":
      zweitskript = [...zweitskript, dateiId];
      relevant = [...relevant, dateiId];
      break;
    case "uebungsblatt":
      relevant = [...relevant, dateiId];
      break;
    case "loesung":
      loesung_zu[dateiId] = loesungZuId || "";
      relevant = [...relevant, dateiId];
      break;
    case "altpruefung_prof":
      altpruefungen = [
        ...altpruefungen,
        bestehendeAlt ? { ...bestehendeAlt, von: "gleich" } : { datei: dateiId, von: "gleich", aufgaben: [] },
      ];
      if ((angaben.aufgespart ?? []).includes(dateiId)) {
        aufgespart = [...aufgespart, dateiId];
      }
      break;
    case "altpruefung_fremd":
      altpruefungen = [
        ...altpruefungen,
        bestehendeAlt ? { ...bestehendeAlt, von: "anders" } : { datei: dateiId, von: "anders", aufgaben: [] },
      ];
      if ((angaben.aufgespart ?? []).includes(dateiId)) {
        aufgespart = [...aufgespart, dateiId];
      }
      break;
    case "ignorieren":
      ignorieren = [...ignorieren, dateiId];
      break;
  }

  return {
    ...angaben,
    hauptskriptum,
    zweitskript,
    loesung_zu,
    ignorieren,
    relevant,
    altpruefungen,
    aufgespart,
  };
}

/** Toggles the hard `aufgespart` lock for a past exam file ID (WF6, #823). */
export function aufgespartUmschalten(angaben: CortexAngaben, dateiId: string, an: boolean): CortexAngaben {
  const aktuell = angaben.aufgespart ?? [];
  const aufgespart = an
    ? aktuell.includes(dateiId)
      ? aktuell
      : [...aktuell, dateiId]
    : aktuell.filter((id) => id !== dateiId);
  return { ...angaben, aufgespart };
}

/** Deterministic "Was fehlt noch" gap list — never blocks starting a lesson or exercise. */
export function berechneLuecken(
  angaben: CortexAngaben | null | undefined,
  dateienAnzahl: number,
): SteckbriefLuecke[] {
  const luecken: SteckbriefLuecke[] = [];
  if (!angaben) {
    luecken.push({ id: "steckbrief", text: "Steckbrief noch nicht eingerichtet", schritt: 1 });
    return luecken;
  }
  if (dateienAnzahl === 0) {
    luecken.push({ id: "dateien", text: "Noch keine Dateien hinterlegt", schritt: 1 });
  } else if (!angaben.hauptskriptum) {
    luecken.push({ id: "hauptskriptum", text: "Kein Hauptskriptum festgelegt", schritt: 2 });
  }
  if (angaben.art === "fach") {
    if (!angaben.termin) {
      luecken.push({ id: "termin", text: "Prüfungsdatum fehlt noch", schritt: 3 });
    }
    if (!angaben.form) {
      luecken.push({ id: "form", text: "Prüfungsform noch offen", schritt: 3 });
    }
    if (!angaben.hilfsmittel || angaben.hilfsmittel.length === 0) {
      luecken.push({ id: "hilfsmittel", text: "Erlaubte Hilfsmittel noch offen", schritt: 3 });
    }
  }
  if (!angaben.notation || angaben.notation.length === 0) {
    luecken.push({ id: "notation", text: "Notationstabelle noch leer", schritt: 4 });
  }
  return luecken;
}

function escapeHtml(s: string): string {
  return s
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

/** Renders a single notation symbol or formula safely with KaTeX (empty/error guarded, trust: false). */
export function renderKatexSicher(tex: string): KatexErgebnis {
  const quelle = tex.trim();
  if (!quelle) return { html: "", fehler: false };
  try {
    const html = katex.renderToString(quelle, {
      displayMode: false,
      throwOnError: true,
      strict: "ignore",
      trust: false,
      maxExpand: 100,
    });
    return { html, fehler: false };
  } catch {
    return { html: `<code class="cortex-katex-fallback">${escapeHtml(quelle)}</code>`, fehler: true };
  }
}

export interface AuffrischenApi {
  cortexDurchsehen: (vault: string, ordner: string) => Promise<CortexDurchsicht>;
  cortexEinrichten: (vault: string, ordner: string, angaben: CortexAngaben) => Promise<unknown>;
  cortexAuffrischen?: (vault: string, ordner: string) => Promise<CortexAuffrischenErgebnis>;
}

/**
 * Sanitizes `CortexAngaben` before sending to Rust: removes any `loesung_zu` entries with empty
 * keys or empty sheet IDs so Serde deserialization into `BTreeMap<Id, Id>` never fails.
 */
export function bereinigeAngaben(angaben: CortexAngaben): CortexAngaben {
  const roh = angaben.loesung_zu ?? {};
  const loesung_zu: Record<string, string> = {};
  for (const [k, v] of Object.entries(roh)) {
    if (k.trim() && v.trim()) {
      loesung_zu[k] = v;
    }
  }
  return { ...angaben, loesung_zu };
}

/**
 * Merges only newly discovered files into `angaben` without overwriting any manual roles,
 * `aufgespart` locks, notation, or exam settings (mirrors `lern-core::cortex::cortex_auffrischen`).
 */
export function mergeNeueDateienInAngaben(
  angaben: CortexAngaben,
  neueDateien: readonly CortexDatei[],
): CortexAngaben {
  if (neueDateien.length === 0) return angaben;
  const relevant = [...(angaben.relevant ?? [])];
  const altpruefungen = [...(angaben.altpruefungen ?? [])];
  const zweitskript = [...(angaben.zweitskript ?? [])];
  let hauptskriptum = angaben.hauptskriptum ?? null;

  for (const d of neueDateien) {
    if (d.art === "altpruefung") {
      if (angaben.art === "fach" && !altpruefungen.some((p) => p.datei === d.kennung)) {
        altpruefungen.push({ datei: d.kennung, von: "unbekannt", aufgaben: [] });
      }
      if (!relevant.includes(d.kennung)) relevant.push(d.kennung);
    } else if (d.art === "skript") {
      if (!hauptskriptum) {
        hauptskriptum = d.kennung;
      } else if (hauptskriptum !== d.kennung && !zweitskript.includes(d.kennung)) {
        zweitskript.push(d.kennung);
      }
      if (!relevant.includes(d.kennung)) relevant.push(d.kennung);
    } else {
      if (!relevant.includes(d.kennung)) relevant.push(d.kennung);
    }
  }

  return {
    ...angaben,
    hauptskriptum,
    zweitskript,
    relevant,
    altpruefungen,
  };
}

/**
 * Refreshes a Cortex folder: calls native `cortex_auffrischen` when available, else merges only
 * newly discovered files via `cortexDurchsehen` + `cortexEinrichten` without overwriting any
 * existing manual roles, `aufgespart` locks, notation, or exam settings.
 */
export async function cortexAuffrischenSicher(
  api: AuffrischenApi,
  vault: string,
  ordner: string,
  vorher?: CortexDurchsicht | null,
): Promise<{ neueDateien: CortexDatei[]; durchsicht: CortexDurchsicht | null }> {
  if (api.cortexAuffrischen) {
    const res = await api.cortexAuffrischen(vault, ordner);
    const durchsicht = await api.cortexDurchsehen(vault, ordner).catch(() => null);
    return { neueDateien: res.neue_dateien, durchsicht };
  }

  try {
    const res = await invoke<CortexAuffrischenErgebnis>("cortex_auffrischen", { vault, ordner });
    const durchsicht = await api.cortexDurchsehen(vault, ordner).catch(() => null);
    return { neueDateien: res.neue_dateien, durchsicht };
  } catch (err) {
    const msg = String(err);
    // Only fall back when the Tauri command is not wired yet (or outside Tauri in tests).
    const befehlFehlt =
      msg.includes("Command cortex_auffrischen not found") ||
      msg.includes("not found") ||
      msg.includes("__TAURI_INTERNALS__") ||
      msg.includes("invoke");
    if (!befehlFehlt) throw err;
  }

  const durch = await api.cortexDurchsehen(vault, ordner);
  const angaben = vorher?.angaben ?? durch.angaben;
  const bekannt = new Set<string>();
  if (angaben.hauptskriptum) bekannt.add(angaben.hauptskriptum);
  for (const id of angaben.zweitskript ?? []) bekannt.add(id);
  for (const id of angaben.relevant ?? []) bekannt.add(id);
  for (const id of angaben.ignorieren ?? []) bekannt.add(id);
  for (const id of angaben.aufgespart ?? []) bekannt.add(id);
  for (const [k, v] of Object.entries(angaben.loesung_zu ?? {})) {
    bekannt.add(k);
    if (v) bekannt.add(v);
  }
  for (const p of angaben.altpruefungen ?? []) bekannt.add(p.datei);

  const neueDateien = durch.dateien.filter((d) => !bekannt.has(d.kennung));
  if (neueDateien.length === 0) {
    return { neueDateien: [], durchsicht: durch };
  }

  const aktualisiert = bereinigeAngaben(mergeNeueDateienInAngaben(angaben, neueDateien));
  await api.cortexEinrichten(vault, ordner, aktualisiert);
  return { neueDateien, durchsicht: { ...durch, angaben: aktualisiert } };
}
