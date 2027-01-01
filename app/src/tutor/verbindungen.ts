import { invoke } from "@tauri-apps/api/core";
import { lies } from "../einstellungen/speicher";
import { tutorBudget, tutorBudgetVerbindungSetzen } from "./api";
import type { Budgetstand } from "./typen";

/** Mirrors `lern_core::verbindungen` (`docs/format/verbindungen.md`). */
export interface Verbindung {
  id: string;
  name: string;
  art: string;
  modelle: { normal: string; schnell: string; auswahl?: string[]; [weiter: string]: unknown };
  schluessel?: string;
  /** Fields of later versions travel along unchanged, here and in every object of the file. */
  [weiter: string]: unknown;
}

export interface FallbackEinstellungen {
  aktiv?: boolean;
  reihenfolge?: string[];
  kostenpflichtig_erlauben?: boolean;
  max_tages_usd?: number | null;
  max_monats_usd?: number | null;
  [weiter: string]: unknown;
}

export interface Verbindungen {
  schema: string;
  verbindungen: Verbindung[];
  tutoren: {
    frei?: string;
    vorbereiten?: string;
    gefuehrt?: string;
    frei_aufwand?: string;
    vorbereiten_aufwand?: string;
    [weiter: string]: unknown;
  };
  fallback?: FallbackEinstellungen;
  /** Toggle for the Gemini Decision-Model Router before the Live-Assembler (#2636). */
  decision_router?: boolean;
  [weiter: string]: unknown;
}

/** The learner's own model server (Ollama, LM Studio …) behind an OpenAI-compatible API. */
export const ART_EIGENER_SERVER = "eigener-server";

/** Whether calls on this connection cost money per call (API keys), unlike subscriptions and an own server. */
export function istKostenpflichtig(v: Verbindung): boolean {
  return v.art !== "claude-abo" && v.art !== "openai-abo" && v.art !== ART_EIGENER_SERVER;
}

/** Mirrors `ist_gehirn`: kinds that can answer. An own server knows its models only per connection. */
export function istGehirn(art: ArtWahl): boolean {
  return art.modelle.length > 0 || art.art === ART_EIGENER_SERVER;
}

/** Address of an own server; empty for every other kind. */
export const adresseVon = (v: Verbindung): string => (typeof v.adresse === "string" ? v.adresse : "");

/** The keychain entry correction, generated exams, sheets and the lesson panel read as well. */
export const STANDARD_KONTO = "anthropic-api-key";
export const OPENAI_KONTO = "openai-api-key";
export const GOOGLE_KONTO = "google-api-key";
export const OPENROUTER_KONTO = "openrouter-api-key";
export const ELEVENLABS_KONTO = "elevenlabs-api-key";
export const EIGENER_SERVER_KONTO = "eigener-server-key";

/** Fired on `window` after the settings changed a connection, so the hint at the top can check again. */
export const VERBINDUNGEN_GEAENDERT = "lern:verbindungen-geaendert";

export interface ArtWahl {
  art: string;
  name: string;
  modelle: { id: string; name: string; hinweis: string }[];
  /** The provider's current models not in `modelle` (FB3010); OpenRouter: its catalog for adding. */
  live?: { id: string; name: string }[];
}

/** Mirrors `verbindungen.rs::ModellAbruf`: when the lists are from and what failed. */
export interface ModellAbruf {
  abgerufen: number | null;
  geaendert: boolean;
  fehler: string[];
}

export interface VerbindungenStand {
  daten: Verbindungen;
  arten: ArtWahl[];
  schluessel_da: Partial<Record<string, boolean>>;
  /** The file cannot be read (why); then nothing is stored until `neuAnlegen`. */
  kaputt?: string | null;
  /** A subscription connection exists and `claude` is signed in; the shell asks on every read. */
  abo_angemeldet?: boolean;
  /** Unix seconds of the newest fetched model list; missing/null: built-in lists only. */
  modelle_abgerufen?: number | null;
  /** Own servers reached over plain `http` outside the home network, by connection ID. */
  server_offen?: string[];
}

/** Mirrors `verbindungen.rs::ServerBefund`: what an own server answered. */
export interface ServerBefund {
  adresse: string;
  modelle: string[];
  offen: boolean;
}

export interface VerbindungenApi {
  lesen(): Promise<VerbindungenStand>;
  speichern(daten: Verbindungen): Promise<void>;
  keySetzen(id: string, key: string): Promise<void>;
  keyEntfernen(id: string): Promise<void>;
  /** Puts the unreadable file aside and writes a new one; returns the old file's new name. */
  neuAnlegen(): Promise<string>;
  /** Whether the connection answers now, in one sentence; rejects with why not. Costs nothing. */
  testen(id: string): Promise<string>;
  /** Tests an unsaved API key directly without storing or logging it. */
  keyTesten(art: string, key: string, modelle?: { normal: string; schnell: string }): Promise<string>;
  /** Asks an own server for its models; `id` lends the stored key to an unchanged address. */
  serverPruefen(adresse: string, key: string | null, id: string | null): Promise<ServerBefund>;
  /** Spent and the limits per connection; they live in the vault (`ki.json`, `ausgaben/`). */
  budget(): Promise<Budgetstand>;
  grenzeSetzen(id: string, usd: number | null): Promise<Budgetstand>;
  /** Refreshes the providers' model lists (all with `erzwingen`, else only old ones). */
  modelleAktualisieren?(erzwingen: boolean): Promise<ModellAbruf>;
}

/** What this device kept before connections (#268 and the default of guided sessions). */
function alt() {
  return {
    abo: lies("lern.tutorMotor") === "abo",
    abo_modell: lies("lern.tutorAboModell"),
    gefuehrt_modell: lies("lern.tutorModell"),
  };
}

export const tauriVerbindungenApi: VerbindungenApi = {
  // The old settings only count the first time, when the shell has no file yet.
  lesen: () => invoke<VerbindungenStand>("verbindungen_lesen", { alt: alt() }),
  speichern: (daten) => invoke<void>("verbindungen_speichern", { daten }),
  keySetzen: (id, key) => invoke<void>("verbindung_key_setzen", { id, key }),
  keyEntfernen: (id) => invoke<void>("verbindung_key_entfernen", { id }),
  neuAnlegen: () => invoke<string>("verbindungen_neu_anlegen", { alt: alt() }),
  testen: (id) => invoke<string>("verbindung_testen", { id }),
  keyTesten: (art, key, modelle) =>
    invoke<string>("verbindung_key_testen", {
      art,
      key,
      modellNormal: modelle?.normal,
      modellSchnell: modelle?.schnell,
    }),
  serverPruefen: (adresse, key, id) => invoke<ServerBefund>("verbindung_server_pruefen", { adresse, key, id }),
  budget: tutorBudget,
  grenzeSetzen: tutorBudgetVerbindungSetzen,
  modelleAktualisieren: (erzwingen) => invoke<ModellAbruf>("modelle_aktualisieren", { erzwingen }),
};

let eingerichtet: Promise<unknown> | null = null;

/**
 * Once per start, before a tutor asks for its state: the shell writes the file from the old
 * settings the first time, so a tutor never runs on the wrong way until the settings are opened.
 */
export function einrichten(): Promise<unknown> {
  eingerichtet ??= tauriVerbindungenApi.lesen().catch(() => null);
  return eingerichtet;
}

/** The connection used for corrections, generated exams, sheets and the lesson panel:
 *  matches backend `standard_verbindung_aus`: prefers `tutoren.vorbereiten ?? tutoren.frei`,
 *  falling back to a legacy `STANDARD_KONTO` connection only when the tutor slot is unset or
 *  known to have no key while the legacy key is not known missing. */
export function standardVerbindung(
  daten: Verbindungen,
  schluesselDa?: Partial<Record<string, boolean>>,
): Verbindung | undefined {
  const legacy = daten.verbindungen.find((v) => v.schluessel === STANDARD_KONTO);
  const id = daten.tutoren.vorbereiten ?? daten.tutoren.frei;
  const gewaehlt = id ? daten.verbindungen.find((v) => v.id === id) : undefined;
  if (gewaehlt) {
    // Work meant for his own server never goes to a provider by itself.
    if (gewaehlt.art === ART_EIGENER_SERVER) return gewaehlt;
    const fehlt = Boolean(gewaehlt.schluessel) && schluesselDa?.[gewaehlt.id] === false;
    if (fehlt && legacy && legacy.id !== gewaehlt.id && schluesselDa?.[legacy.id] !== false) {
      return legacy;
    }
    return gewaehlt;
  }
  return legacy;
}

/** Client-side mirror of `lern_core::verbindungen::openrouter_modell_gueltig`. */
export function openrouterModellGueltig(id: string): boolean {
  return (
    id.length > 0 &&
    id.length <= 128 &&
    id.includes("/") &&
    !id.startsWith("/") &&
    !id.endsWith("/") &&
    !id.includes("//") &&
    /^[A-Za-z0-9/_\-.:]+$/.test(id)
  );
}

/**
 * Effective OpenRouter model allow-list for a connection: uses explicit `modelle.auswahl`
 * when present (excluding unlisted presets), or `[normal, schnell]` for legacy entries.
 */
export function openrouterAuswahl(v: Pick<Verbindung, "modelle">): string[] {
  const roh = Array.isArray(v.modelle.auswahl) ? v.modelle.auswahl : [];
  const quellen = roh.length > 0 ? [...roh, v.modelle.normal, v.modelle.schnell] : [v.modelle.normal, v.modelle.schnell];
  const out: string[] = [];
  for (const id of quellen) {
    const t = typeof id === "string" ? id.trim() : "";
    if (t && !out.includes(t)) out.push(t);
  }
  return out;
}

function openrouterName(vorhanden: Verbindung[]): string {
  if (!vorhanden.some((v) => v.name === "OpenRouter")) return "OpenRouter";
  let k = 2;
  while (vorhanden.some((v) => v.name === `OpenRouter ${k}`)) k++;
  return `OpenRouter ${k}`;
}

/**
 * A new connection of a kind, with the shell's key account for its own key. Without a standard API
 * connection left, a new API connection becomes it, so the shared key can always be set.
 */
export function neueVerbindung(art: ArtWahl, vorhanden: Verbindung[]): Verbindung {
  let n = vorhanden.length + 1;
  while (vorhanden.some((v) => v.id === `v${n}`)) n++;
  const id = `v${n}`;
  const normal = art.modelle[0]?.id ?? "";
  const schnell = (art.modelle[1] ?? art.modelle[0])?.id ?? "";
  const name =
    art.art === "anthropic-api"
      ? `API-Schlüssel ${n}`
      : art.art === "openai-api"
        ? `ChatGPT ${n}`
        : art.art === "google-api"
          ? `Gemini ${n}`
          : art.art === "openrouter"
            ? openrouterName(vorhanden)
            : art.art === "openai-abo"
              ? `ChatGPT-Abo ${n}`
              : art.art === "elevenlabs"
                ? `ElevenLabs ${n}`
                : art.art === ART_EIGENER_SERVER
                  ? `Eigener Server ${n}`
                : `Claude-Abo ${n}`;
  const schluessel =
    art.art === "anthropic-api"
      ? vorhanden.some((v) => v.schluessel === STANDARD_KONTO)
        ? `${STANDARD_KONTO}-${id}`
        : STANDARD_KONTO
      : art.art === "openai-api"
        ? `${OPENAI_KONTO}-${id}`
        : art.art === "google-api"
          ? `${GOOGLE_KONTO}-${id}`
          : art.art === "openrouter"
            ? `${OPENROUTER_KONTO}-${id}`
            : art.art === "elevenlabs"
              ? `${ELEVENLABS_KONTO}-${id}`
              : undefined;
  return {
    id,
    name,
    art: art.art,
    modelle: { normal, schnell },
    ...(schluessel ? { schluessel } : {}),
  };
}

/** Which tutors run on the connection; without its own, the guided tutor takes the free one's. */
export function nutzer(daten: Verbindungen, id: string): string {
  const frei = daten.tutoren.frei === id;
  const gefuehrt = (daten.tutoren.gefuehrt ?? daten.tutoren.frei) === id;
  if (frei && gefuehrt) return "Freier und geführter Tutor";
  if (frei) return "Freier Tutor";
  if (gefuehrt) return "Geführter Tutor";
  if (daten.tutoren.vorbereiten === id) return "Lektion";
  return "Kein Tutor";
}

/**
 * Without the connection: tutors that named it fall back to the first LLM connection left. After an
 * own server they stay without one until he picks: what was meant for it must not move to a provider.
 */
export function ohne(daten: Verbindungen, id: string): Verbindungen {
  const verbindungen = daten.verbindungen.filter((v) => v.id !== id);
  const eigener = daten.verbindungen.some((v) => v.id === id && v.art === ART_EIGENER_SERVER);
  const erste = eigener ? undefined : verbindungen.find((v) => v.art !== "elevenlabs")?.id;
  const frei = daten.tutoren.frei === id ? erste : daten.tutoren.frei;
  const gefuehrt = daten.tutoren.gefuehrt === id ? undefined : daten.tutoren.gefuehrt;
  const vorbereiten = daten.tutoren.vorbereiten === id ? undefined : daten.tutoren.vorbereiten;
  const fallback = daten.fallback?.reihenfolge
    ? { ...daten.fallback, reihenfolge: daten.fallback.reihenfolge.filter((x) => x !== id) }
    : daten.fallback;
  return { ...daten, verbindungen, tutoren: { ...daten.tutoren, frei, gefuehrt, vorbereiten }, fallback };
}
