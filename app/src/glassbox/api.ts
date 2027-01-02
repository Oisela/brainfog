import { Channel, invoke } from "@tauri-apps/api/core";
import type { TraceStatus } from "../inspektor/api";

// Shapes of `inspektor.rs`, `inspektor/glassbox.rs` and `lern_core::assembler_abgleich` (serde, snake_case).
export type GedaechtnisId = "G1" | "G2" | "G3" | "G4" | "G5" | "G6";
export type KandidatStatus = "geladen" | "gekuerzt" | "verworfen";
export type Ablehnungsgrund = "budget" | "score" | "phase" | "duplikat";
export type AbschnittId = "tools" | "system" | "skript" | "verlauf" | "aktueller_zug";
export type Aktion = "ALLOW" | "REWRITE" | "BLOCK" | "ROUTE";

export interface Payload {
  blob_id: string;
  raw_bytes: number;
  sha256_hex: string;
  gekuerzt: boolean;
  vorschau_utf8: string;
}

export interface Kandidat {
  quelle: string;
  titel: string;
  status: KandidatStatus;
  tokens: number;
  grund?: Ablehnungsgrund;
  detail?: string;
}

export interface Gedaechtnis {
  id: GedaechtnisId;
  geladen: number;
  gekuerzt: number;
  verworfen: number;
  tokens_geladen: number;
  tokens_verworfen: number;
  kandidaten: Kandidat[];
}

export interface Abschnitt {
  id: AbschnittId;
  bytes: number;
  tokens: number;
  sha256_hex: string;
}

export interface Verdict {
  quelle: "router" | "didaktik_phasen_gate" | "no_spoiler_guardrail";
  aktion: Aktion;
  regel: string;
  begruendung: string;
  ziel?: string;
  vorher?: string;
  nachher?: string;
}

export interface CacheDiff {
  vorher_seq: number;
  diagnose: "gruen" | "gelb" | "rot";
  erster_bruch?: AbschnittId;
  abstand_ms: number;
  ttl_ms: number;
  modell_gleich: boolean;
  bloecke: {
    id: AbschnittId;
    identisch: boolean;
    vorher_sha256: string;
    nachher_sha256: string;
    vorher_tokens: number;
    nachher_tokens: number;
  }[];
}

export interface Usage {
  tokens_ein: number;
  tokens_aus: number;
  cache_treffer?: number;
  thinking_tokens?: number;
}

export interface Zug {
  seq: number;
  zeit: string;
  wahrheits_grenze: "http_wire_bytes" | "cli_subprocess_stdio";
  anbieter: string;
  modell: string;
  endpunkt?: string;
  dauer_ms: number;
  erstes_wort_ms?: number;
  status: TraceStatus;
  http_status?: number;
  exit_code?: number;
  fehlercode?: string;
  eingabe?: Payload;
  ausgabe?: Payload;
  cli_flags?: Payload;
  cli_usage?: Usage;
  aufwand?: string;
  http_usage?: Usage;
  ausgabe_gekappt: boolean;
  assembler?: { gedaechtnisse: Gedaechtnis[]; praefix_balken: Abschnitt[]; verdicts: Verdict[]; cache_diff?: CacheDiff };
  /** Only in the window's stream; null when the provider reported no cache usage. */
  cache?: { treffer: number; eingabe: number } | null;
}

interface Schub {
  kapazitaet: number;
  dropped_total: number;
  zuege: Zug[];
}

export interface Stand {
  dropped: number;
  /** Oldest first, at most as many as the ring buffer of the shell holds. */
  zuege: Zug[];
}

/** A turn that comes again (the assembler report completed it) replaces its older version. */
export function mische(alt: Stand | null, schub: Schub): Stand {
  const nachSeq = new Map((alt?.zuege ?? []).map((z) => [z.seq, z]));
  for (const z of schub.zuege) nachSeq.set(z.seq, z);
  const zuege = [...nachSeq.values()].sort((a, b) => a.seq - b.seq).slice(-schub.kapazitaet);
  return { dropped: schub.dropped_total, zuege };
}

/** Follows the live stream; however fast it comes, the window renders at most once per frame. */
export function verbinde(onStand: (s: Stand) => void, onFehler: (e: unknown) => void): () => void {
  let stand: Stand | null = null;
  let rahmen = 0;
  let aus = false;
  const kanal = new Channel<Schub>();
  kanal.onmessage = (schub) => {
    if (aus) return;
    stand = mische(stand, schub);
    rahmen ||= requestAnimationFrame(() => {
      rahmen = 0;
      onStand(stand!);
    });
  };
  invoke("inspektor_glassbox_abonnieren", { kanal }).catch((e) => !aus && onFehler(e));
  return () => {
    aus = true;
    cancelAnimationFrame(rahmen);
  };
}

export const glassboxOeffnen = () => invoke<void>("inspektor_glassbox_oeffnen");
export const letzterZug = () =>
  invoke<{ statistik: { dropped_total: number }; zuege: Zug[] }>("inspektor_glasbox_lesen", { limit: 1 });
export const blobLaden = (blobId: string) => invoke<ArrayBuffer>("inspektor_glasbox_blob", { blobId });
export const feedbackAnfordern = (seq: number, schritt: string) =>
  invoke<void>("inspektor_glassbox_feedback", { seq, schritt });
