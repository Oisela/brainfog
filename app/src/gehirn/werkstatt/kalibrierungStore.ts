import { invoke } from "@tauri-apps/api/core";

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
  modus: "admin" | "individuell";
  runde: number;
  gewinner_bisher?: string | null;
  bisherige_html?: string | null;
  feedback: string;
  komplett_neu: boolean;
}

export interface LiveAbAntwort {
  variante_a: LiveAbVariante;
  variante_b: LiveAbVariante;
  modell: string;
  kosten_usd: number;
}

export interface PersoenlichAbEintrag {
  titel: string;
  text: string;
  variante: "A" | "B";
  modell: string;
  confidence: number;
  feedback: string;
  gespeichertAm: string;
}

const STORAGE_KEY = "brainfog.g2.kalibrierung.v1";
const PERSOENLICH_KEY = "brainfog.g3.ab.persoenlich.v1";

export function hatTauriBackend(): boolean {
  return typeof window !== "undefined" && "__TAURI_INTERNALS__" in window && import.meta.env.MODE !== "test";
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

export async function ladeG2VorlageHtml(key: string): Promise<string | null> {
  if (!import.meta.env.DEV || import.meta.env.MODE === "test" || typeof fetch === "undefined") {
    return null;
  }
  try {
    const res = await fetch(`/__dev/g2-vorlage?key=${encodeURIComponent(key)}`);
    if (!res.ok) return null;
    const daten = (await res.json()) as { ok?: boolean; html?: string | null };
    return typeof daten.html === "string" && daten.html.trim() ? daten.html : null;
  } catch {
    return null;
  }
}

export async function speichereG2VorlageHtml(
  key: string,
  html: string,
): Promise<{ gespeichert: boolean; pfad?: string }> {
  if (!import.meta.env.DEV || import.meta.env.MODE === "test" || typeof fetch === "undefined") {
    return { gespeichert: false };
  }
  try {
    const res = await fetch("/__dev/g2-vorlage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key, html }),
    });
    if (!res.ok) return { gespeichert: false };
    const daten = (await res.json()) as { ok?: boolean; pfad?: string };
    return { gespeichert: Boolean(daten.ok), pfad: daten.pfad };
  } catch {
    return { gespeichert: false };
  }
}

export async function speicherePersoenlichAb(
  eintrag: PersoenlichAbEintrag,
): Promise<{ vaultGespeichert: boolean; pfad?: string }> {
  let liste: PersoenlichAbEintrag[] = [];
  try {
    const roh = typeof localStorage !== "undefined" ? localStorage.getItem(PERSOENLICH_KEY) : null;
    if (roh) {
      const geparst = JSON.parse(roh) as { eintraege?: PersoenlichAbEintrag[] };
      if (Array.isArray(geparst.eintraege)) liste = geparst.eintraege;
    }
  } catch {
    // Ignore cache errors.
  }
  const neu = { version: 1, eintraege: [eintrag, ...liste].slice(0, 100) };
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
}

export async function ladeG2Kalibrierung(): Promise<G2KalibrierDatei> {
  const lokal = leseLokal();
  if (!import.meta.env.DEV || import.meta.env.MODE === "test" || typeof fetch === "undefined") {
    return lokal;
  }
  try {
    const res = await fetch("/__dev/g2-kalibrierung");
    if (!res.ok) return lokal;
    const repo = (await res.json()) as G2KalibrierDatei;
    if (repo && typeof repo.eintraege === "object") {
      const vereint: G2KalibrierDatei = {
        version: 1,
        eintraege: { ...lokal.eintraege, ...repo.eintraege },
        neueVorlagen: repo.neueVorlagen ?? lokal.neueVorlagen,
      };
      schreibeLokal(vereint);
      return vereint;
    }
  } catch {
    // Fall back to local cache outside Vite dev server.
  }
  return lokal;
}

export async function speichereG2Kalibrierung(
  eintrag: G2KalibrierEintrag,
): Promise<{ repoGespeichert: boolean; daten: G2KalibrierDatei }> {
  const aktuell = leseLokal();
  const neu: G2KalibrierDatei = {
    version: 1,
    eintraege: { ...aktuell.eintraege, [eintrag.vorlageKey]: eintrag },
    neueVorlagen: aktuell.neueVorlagen ?? [],
  };
  schreibeLokal(neu);

  if (!import.meta.env.DEV || import.meta.env.MODE === "test" || typeof fetch === "undefined") {
    return { repoGespeichert: false, daten: neu };
  }
  try {
    const res = await fetch("/__dev/g2-kalibrierung", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(neu),
    });
    return { repoGespeichert: res.ok, daten: neu };
  } catch {
    return { repoGespeichert: false, daten: neu };
  }
}

export async function speichereNeueVorlage(
  wunsch: VorlageWunsch,
): Promise<{ repoGespeichert: boolean; daten: G2KalibrierDatei }> {
  const aktuell = leseLokal();
  const vorhanden = (aktuell.neueVorlagen ?? []).filter((v) => v.key !== wunsch.key);
  const neu: G2KalibrierDatei = {
    version: 1,
    eintraege: aktuell.eintraege,
    neueVorlagen: [...vorhanden, wunsch],
  };
  schreibeLokal(neu);
  if (!import.meta.env.DEV || import.meta.env.MODE === "test" || typeof fetch === "undefined") {
    return { repoGespeichert: false, daten: neu };
  }
  try {
    const res = await fetch("/__dev/g2-kalibrierung", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(neu),
    });
    return { repoGespeichert: res.ok, daten: neu };
  } catch {
    return { repoGespeichert: false, daten: neu };
  }
}
