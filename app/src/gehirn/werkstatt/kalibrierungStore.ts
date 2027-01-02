import { invoke } from "@tauri-apps/api/core";
import {
  VORLAGE_GRUPPEN,
  type AbTestArt,
  type HinweisUrteil,
  type MiniTestUrteil,
  type TempoUrteil,
  type VerstaendnisStatus,
  type VorlageGrundtyp,
} from "./daten";

export type { AbTestArt, HinweisUrteil, MiniTestUrteil, TempoUrteil, VerstaendnisStatus };

export interface G2KalibrierEintrag {
  vorlageKey: string;
  titel: string;
  verbindung?: string;
  modell?: string;
  aufwand?: string;
  gewinnerVariante: "A" | "B" | null;
  gewinnerTitel: string;
  gewinnerHtmlPfad?: string;
  confidence: number;
  runde: number;
  codeFixNoetig: boolean;
  feedback: string;
  stammbaum: string[];
  gespeichertAm: string;
  prueffrage?: string;
  verstaendnis?: VerstaendnisStatus;
  wussteSchon?: boolean;
  luecken?: string[];
}

export interface VorlageWunsch {
  key: string;
  titel: string;
  gruppe: string;
  untertypen: string[];
  beschreibung: string;
  erstelltAm: string;
}

export interface G2KalibrierDatei {
  version: 1;
  eintraege: Record<string, G2KalibrierEintrag>;
  neueVorlagen?: VorlageWunsch[];
}

export interface LiveAbVariante {
  titel: string;
  html: string;
  merkmale: string[];
  kommentar: string;
}

export interface LiveAbAnfrage {
  verbindung: string;
  modell: string;
  aufwand: string;
  vorlage_key: string;
  titel: string;
  aufgabe: string;
  kriterium: string;
  modus: "admin" | "individuell" | "minitest";
  runde: number;
  gewinner_bisher?: string | null;
  bisherige_html?: string | null;
  feedback: string;
  komplett_neu: boolean;
  prueffrage?: string;
  verstaendnis?: VerstaendnisStatus | null;
  wusste_schon?: boolean;
  luecken?: string[];
}

export interface LiveAbAntwort {
  variante_a: LiveAbVariante;
  variante_b: LiveAbVariante;
  modell: string;
  kosten_usd: number;
}

export interface DecisionRouterEntscheidung {
  vorlage: string;
  konfidenz: number;
  ms: number;
  quelle: "decision" | "heuristik";
}

export interface PersoenlichAbEintrag {
  titel: string;
  text: string;
  variante: "A" | "B";
  modell: string;
  confidence: number;
  feedback: string;
  gespeichertAm: string;
  prueffrage?: string;
  verstaendnis?: VerstaendnisStatus;
  wussteSchon?: boolean;
  luecken?: string[];
  test_art?: AbTestArt;
  urteil?: MiniTestUrteil;
}

const STORAGE_KEY = "brainfog.g2.kalibrierung.v1";
const PERSOENLICH_KEY = "brainfog.g3.ab.persoenlich.v1";

export function hatTauriBackend(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;
}

function leseLokal(): G2KalibrierDatei {
  try {
    const roh = typeof localStorage !== "undefined" ? localStorage.getItem(STORAGE_KEY) : null;
    if (!roh) return { version: 1, eintraege: {} };
    const daten = JSON.parse(roh) as G2KalibrierDatei;
    if (daten && typeof daten.eintraege === "object") return daten;
  } catch {
    // Ignore storage read errors.
  }
  return { version: 1, eintraege: {} };
}

function schreibeLokal(daten: G2KalibrierDatei): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(daten));
    }
  } catch {
    // Ignore storage write errors.
  }
}

export async function erzeugeLiveAbVarianten(anfrage: LiveAbAnfrage): Promise<LiveAbAntwort> {
  return invoke<LiveAbAntwort>("ab_varianten_erzeugen", { anfrage });
}

/** Runs the fail-safe Decision-Model Router before the Live-Assembler; never throws. */
export async function waehleDecisionRouterVorlage(
  anfrage: string,
): Promise<DecisionRouterEntscheidung | null> {
  if (!hatTauriBackend() || !anfrage.trim()) return null;
  try {
    const erg = await invoke<DecisionRouterEntscheidung>("decision_router_waehlen", { anfrage });
    return erg && typeof erg.vorlage === "string" ? erg : null;
  } catch {
    return null;
  }
}

export async function ladeG2VorlageHtml(key: string): Promise<string | null> {
  if (!hatTauriBackend()) return null;
  try {
    const html = await invoke<string | null>("g2_vorlage_laden", { key });
    return typeof html === "string" && html.trim() ? html : null;
  } catch {
    return null;
  }
}

export async function speichereG2VorlageHtml(
  key: string,
  html: string,
): Promise<{ gespeichert: boolean; pfad?: string }> {
  if (!hatTauriBackend()) return { gespeichert: false };
  try {
    const pfad = await invoke<string>("g2_vorlage_speichern", { key, html });
    return { gespeichert: Boolean(pfad), pfad };
  } catch {
    return { gespeichert: false };
  }
}

let schreibKette: Promise<unknown> = Promise.resolve();

function inReihe<T>(aktion: () => Promise<T>): Promise<T> {
  const weiter = schreibKette.then(aktion, aktion);
  schreibKette = weiter.catch(() => undefined);
  return weiter;
}

function lesePersoenlichLokal(): PersoenlichAbEintrag[] {
  try {
    const roh = typeof localStorage !== "undefined" ? localStorage.getItem(PERSOENLICH_KEY) : null;
    if (roh) {
      const geparst = JSON.parse(roh) as { eintraege?: PersoenlichAbEintrag[] };
      if (Array.isArray(geparst.eintraege)) return geparst.eintraege;
    }
  } catch {
    // Ignore cache errors.
  }
  return [];
}

export function speicherePersoenlichAb(
  eintrag: PersoenlichAbEintrag,
): Promise<{ vaultGespeichert: boolean; pfad?: string }> {
  return inReihe(async () => {
    let basis = lesePersoenlichLokal();
    if (hatTauriBackend()) {
      try {
        const vault = await invoke<{ eintraege?: PersoenlichAbEintrag[] }>("ab_persoenlich_laden");
        if (vault && Array.isArray(vault.eintraege)) {
          const schluessel = (e: PersoenlichAbEintrag) =>
            `${e.gespeichertAm}|${e.titel}|${e.variante}|${e.test_art ?? ""}|${e.urteil ?? ""}`;
          const bekannt = new Set(vault.eintraege.map(schluessel));
          basis = [...basis.filter((e) => !bekannt.has(schluessel(e))), ...vault.eintraege];
        }
      } catch {
        // Fall back to local cache when no vault is open or IPC fails.
      }
    }
    const neu = { version: 1, eintraege: [eintrag, ...basis].slice(0, 100) };
    try {
      if (typeof localStorage !== "undefined") {
        localStorage.setItem(PERSOENLICH_KEY, JSON.stringify(neu));
      }
    } catch {
      // Ignore storage errors.
    }
    if (!hatTauriBackend()) return { vaultGespeichert: false };
    try {
      const pfad = await invoke<string>("ab_persoenlich_speichern", { daten: neu });
      return { vaultGespeichert: true, pfad };
    } catch {
      return { vaultGespeichert: false };
    }
  });
}

export async function ladeG2Kalibrierung(): Promise<G2KalibrierDatei> {
  const lokal = leseLokal();
  if (!hatTauriBackend()) return lokal;
  try {
    const vault = await invoke<G2KalibrierDatei>("g2_kalibrierung_laden");
    if (vault && typeof vault.eintraege === "object") {
      const aktuellLokal = leseLokal();
      const lokalVorlagen = aktuellLokal.neueVorlagen ?? [];
      const lokalKeys = new Set(lokalVorlagen.map((v) => v.key));
      const vaultVorlagen = vault.neueVorlagen ?? [];
      const vereinteVorlagen = [...vaultVorlagen.filter((v) => !lokalKeys.has(v.key)), ...lokalVorlagen];
      const vereint: G2KalibrierDatei = {
        version: 1,
        eintraege: { ...aktuellLokal.eintraege, ...vault.eintraege },
        neueVorlagen: vereinteVorlagen.length > 0 ? vereinteVorlagen : vault.neueVorlagen ?? aktuellLokal.neueVorlagen,
      };
      schreibeLokal(vereint);
      return vereint;
    }
  } catch {
    // Fall back to local cache when no vault is open or IPC fails.
  }
  return leseLokal();
}

async function ladeBasisFuerSchreiben(): Promise<G2KalibrierDatei> {
  if (!hatTauriBackend()) return leseLokal();
  return ladeG2Kalibrierung();
}

export function speichereG2Kalibrierung(
  eintrag: G2KalibrierEintrag,
): Promise<{ repoGespeichert: boolean; daten: G2KalibrierDatei }> {
  return inReihe(async () => {
    const aktuell = await ladeBasisFuerSchreiben();
    const neu: G2KalibrierDatei = {
      version: 1,
      eintraege: { ...aktuell.eintraege, [eintrag.vorlageKey]: eintrag },
      neueVorlagen: aktuell.neueVorlagen ?? [],
    };
    schreibeLokal(neu);

    if (!hatTauriBackend()) return { repoGespeichert: false, daten: neu };
    try {
      await invoke<string>("g2_kalibrierung_speichern", { daten: neu });
      return { repoGespeichert: true, daten: neu };
    } catch {
      return { repoGespeichert: false, daten: neu };
    }
  });
}

export function speichereNeueVorlage(
  wunsch: VorlageWunsch,
): Promise<{ repoGespeichert: boolean; daten: G2KalibrierDatei }> {
  return inReihe(async () => {
    const aktuell = await ladeBasisFuerSchreiben();
    const vorhanden = (aktuell.neueVorlagen ?? []).filter((v) => v.key !== wunsch.key);
    const neu: G2KalibrierDatei = {
      version: 1,
      eintraege: aktuell.eintraege,
      neueVorlagen: [...vorhanden, wunsch],
    };
    schreibeLokal(neu);

    if (!hatTauriBackend()) return { repoGespeichert: false, daten: neu };
    try {
      await invoke<string>("g2_kalibrierung_speichern", { daten: neu });
      return { repoGespeichert: true, daten: neu };
    } catch {
      return { repoGespeichert: false, daten: neu };
    }
  });
}

/** Converts a persisted custom template request into a catalog entry for UI & routing. */
export function vorlageWunschZuGrundtyp(w: VorlageWunsch): VorlageGrundtyp {
  const gruppe = VORLAGE_GRUPPEN.includes(w.gruppe as VorlageGrundtyp["gruppe"])
    ? (w.gruppe as VorlageGrundtyp["gruppe"])
    : "3D & Simulation";
  const unter = Array.isArray(w.untertypen) ? w.untertypen.filter(Boolean) : [];
  const beschreibung = w.beschreibung?.trim() || "Neuer wachsender Grund-/Untertyp aus dem Admin-Katalog.";
  return {
    key: w.key,
    titel: w.titel,
    gruppe,
    untertypen: unter.length > 0 ? unter : undefined,
    skizze: "3d-feld",
    wann: beschreibung,
    stichwoerter: [w.key, ...unter.map((u) => u.toLowerCase())].filter(Boolean),
    kopplung: "Wird im Admin-Verständnistest & Code-Router als neues Ziel-Schema verankert",
    reglerMax: 2,
    prinzipien: ["Wachsender Katalog", "O(1)-Tag-Routing"],
    probeQuote: 90,
    feedbackGut: 90,
    adminKalibriert: false,
    beispielAuftrag: beschreibung,
  };
}

/** Generates a collision-free slug key against built-in and existing custom templates (`-2`, `-3`, …). */
export function eindeutigerVorlagenKey(titel: string, belegteKeys: ReadonlySet<string>): string {
  const basis =
    titel
      .trim()
      .toLowerCase()
      .replace(/ä/g, "ae")
      .replace(/ö/g, "oe")
      .replace(/ü/g, "ue")
      .replace(/ß/g, "ss")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "") || `custom-${Date.now()}`;
  if (!belegteKeys.has(basis)) return basis;
  let nr = 2;
  while (belegteKeys.has(`${basis}-${nr}`)) nr += 1;
  return `${basis}-${nr}`;
}

