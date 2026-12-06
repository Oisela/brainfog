import { Channel, invoke } from "@tauri-apps/api/core";
import type { NotizSeite } from "../../../typen/NotizSeite";
import { loesche, lies, schreib } from "../einstellungen/speicher";

export type HoerenWeg = "lokal" | "elevenlabs";

export const HOEREN_WEG_KEY = "lern.hoerenWeg";

/** Where speech recognition runs on this device: local model or ElevenLabs Scribe. */
export function gemerkterHoerenWeg(): HoerenWeg {
  return lies(HOEREN_WEG_KEY) === "elevenlabs" ? "elevenlabs" : "lokal";
}

export function merkeHoerenWeg(weg: HoerenWeg): void {
  schreib(HOEREN_WEG_KEY, weg);
}

export const FACHWOERTER_KEY = "lern.fachwoerter";

/** 0.8.14, ST1: subject words as a hint to Scribe cost extra, so only on his own yes; off by default. */
export function gemerkteFachwoerter(): boolean {
  return lies(FACHWOERTER_KEY) === "an";
}

export function merkeFachwoerter(an: boolean): void {
  if (an) schreib(FACHWOERTER_KEY, "an");
  else loesche(FACHWOERTER_KEY);
}

export const KETTE_STIMMEN_KEY = "lern.ketteStimmen";

/** A voice of the ElevenLabs library (`Stimme` in crates/lern-ki-http/src/elevenlabs.rs). */
export interface BibliothekStimme {
  id: string;
  name: string;
  /** Credit multiplier; 1 is the normal price. */
  faktor: number;
}

/** Voices of the chain per language (#1331), kept with their ID so exactly this one speaks; missing: the default. */
export interface KetteStimmen {
  de?: BibliothekStimme;
  en?: BibliothekStimme;
}

const istStimme = (w: unknown): w is BibliothekStimme => {
  const o = w as Record<string, unknown> | null;
  return !!o && typeof o === "object" && typeof o.id === "string" && !!o.id && typeof o.name === "string" && typeof o.faktor === "number";
};

export function gemerkteKetteStimmen(): KetteStimmen {
  try {
    const w: unknown = JSON.parse(lies(KETTE_STIMMEN_KEY) ?? "{}");
    const o = w && typeof w === "object" ? (w as Record<string, unknown>) : {};
    const s: KetteStimmen = {};
    if (istStimme(o.de)) s.de = o.de;
    if (istStimme(o.en)) s.en = o.en;
    return s;
  } catch {
    return {};
  }
}

export function merkeKetteStimmen(s: KetteStimmen): void {
  schreib(KETTE_STIMMEN_KEY, JSON.stringify(s));
}

/** Library voices for a language, to choose from (#1331). */
export function stimmenListe(sprache: "de" | "en"): Promise<BibliothekStimme[]> {
  return invoke<BibliothekStimme[]>("stimmen_liste", { sprache });
}

/** Messages arriving while dictating (`DiktatMeldung` in src-tauri/src/sprache.rs). */
export type DiktatMeldung = { art: "teil"; text: string } | { art: "hinweis"; text: string };

export interface VarianteInfo {
  id: string;
  titel: string;
  beschreibung: string;
  bytes: number;
  da: boolean;
}

/** What the settings show about the model (`SpracheStand` in src-tauri/src/sprache.rs). */
export interface SpracheStand {
  modell_da: boolean;
  modell_bytes: number;
  laedt: boolean;
  variante: string;
  varianten: VarianteInfo[];
}

/** One recording. An interface, so the controller can be tested against a fake. */
export interface AufnahmeApi {
  start(melde?: (m: DiktatMeldung) => void): Promise<void>;
  /** Ends the recording and returns its words; `stand` hears how far that is. */
  stopp(stand: (fertig: number, gesamt: number) => void): Promise<string>;
  abbruch(): Promise<void>;
}

export const tauriAufnahmeApi: AufnahmeApi = {
  start: (melde) => {
    const kanal = new Channel<DiktatMeldung>();
    if (melde) kanal.onmessage = melde;
    return invoke("sprache_start", { weg: gemerkterHoerenWeg(), fachwoerter: gemerkteFachwoerter(), kanal });
  },
  stopp: (stand) => {
    const kanal = new Channel<{ fertig: number; gesamt: number }>();
    kanal.onmessage = (m) => stand(m.fertig, m.gesamt);
    return invoke<string>("sprache_stopp", { kanal });
  },
  abbruch: () => invoke("sprache_abbruch"),
};

export function spracheStand(): Promise<SpracheStand> {
  return invoke<SpracheStand>("sprache_stand");
}

export function modellWaehlen(variante: string): Promise<SpracheStand> {
  return invoke<SpracheStand>("sprache_modell_waehlen", { variante });
}

/** Resolves when the model is complete, with `false` if it was cancelled. */
export function modellLaden(stand: (bytes: number, gesamt: number) => void): Promise<boolean> {
  const kanal = new Channel<{ bytes: number; gesamt: number }>();
  kanal.onmessage = (m) => stand(m.bytes, m.gesamt);
  return invoke<boolean>("sprache_modell_laden", { kanal });
}

export function modellAbbruch(): Promise<void> {
  return invoke("sprache_modell_abbruch");
}

export function modellLoeschen(variante: string): Promise<SpracheStand> {
  return invoke<SpracheStand>("sprache_modell_loeschen", { variante });
}

export function stimmeProbe(satz: string, sprache: "de" | "en"): Promise<void> {
  return invoke("stimme_sprich", { satz, sprache, stimmen: gemerkteKetteStimmen() });
}

export interface StimmeStand {
  grenze_usd: number;
  ausgegeben_usd: number;
}

export type StimmeKosten = Record<string, StimmeStand>;

export function stimmeKosten(): Promise<StimmeKosten> {
  return invoke<StimmeKosten>("stimme_kosten");
}

export function stimmeGrenzeSetzen(anbieter: string, usd: number): Promise<StimmeKosten> {
  return invoke<StimmeKosten>("stimme_grenze_setzen", { anbieter, usd });
}

export function gedankeSammeln(text: string, lektion: string | null): Promise<NotizSeite> {
  return invoke<NotizSeite>("gedanke_sammeln", { text, lektion });
}

/** Chosen audio devices, kept on this device only (device names differ on every machine). `null` is the system default. */
export const MIKROFON_KEY = "lern.mikrofon";
export const AUSGABE_KEY = "lern.ausgabe";

export interface Geraete {
  eingaenge: string[];
  ausgaenge: string[];
  standard_eingang: string | null;
  standard_ausgang: string | null;
}

export function gemerktesGeraet(key: typeof MIKROFON_KEY | typeof AUSGABE_KEY): string | null {
  return lies(key) || null;
}

export function merkeGeraet(key: typeof MIKROFON_KEY | typeof AUSGABE_KEY, name: string | null): void {
  if (name) schreib(key, name);
  else loesche(key);
}

/** Hands the remembered choice to the app; dictation, live mode and reading aloud open their devices from it. */
export function geraeteAnwenden(): Promise<void> {
  return invoke("geraete_waehlen", {
    eingang: gemerktesGeraet(MIKROFON_KEY),
    ausgang: gemerktesGeraet(AUSGABE_KEY),
  });
}

export const geraeteListe = () => invoke<Geraete>("geraete_liste");
export const geraeteTestton = () => invoke<void>("geraete_testton");
export const pegelStart = () => invoke<void>("geraete_pegel_start");
export const pegelLesen = () => invoke<number>("geraete_pegel");
export const pegelStopp = () => invoke<void>("geraete_pegel_stopp");
/** The peak of the microphone that records now, since the last call (0 to 1); 0 when nothing arrives. */
export const mikrofonPegel = () => invoke<number>("mikrofon_pegel");
