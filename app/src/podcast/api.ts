import { invoke } from "@tauri-apps/api/core";
import type {
  ExportErgebnis,
  KostenVorschau,
  PodcastAnbieter,
  PodcastFolge,
  PodcastJobStand,
  PodcastKapitel,
  PodcastQuelle,
  SkriptAuftrag,
  SkriptEntwurfErgebnis,
} from "./typen";

export function podcastFolgenListe(fach: string): Promise<PodcastFolge[]> {
  return invoke<PodcastFolge[]>("podcast_folgen_liste", { fach });
}

export function podcastFolgeLaden(fach: string, slug: string): Promise<PodcastFolge> {
  return invoke<PodcastFolge>("podcast_folge_laden", { fach, slug });
}

export function podcastQuellenListe(fach: string): Promise<PodcastQuelle[]> {
  return invoke<PodcastQuelle[]>("podcast_quellen_liste", { fach });
}

export function podcastSkriptEntwurf(auftrag: SkriptAuftrag): Promise<SkriptEntwurfErgebnis> {
  return invoke<SkriptEntwurfErgebnis>("podcast_skript_entwurf", { auftrag });
}

export function podcastVorschauBerechnen(
  kapitel: PodcastKapitel[],
  anbieter: PodcastAnbieter,
): Promise<KostenVorschau> {
  return invoke<KostenVorschau>("podcast_vorschau_berechnen", { kapitel, anbieter });
}

export function podcastAudioStarten(fach: string, folge: PodcastFolge): Promise<PodcastJobStand> {
  return invoke<PodcastJobStand>("podcast_audio_starten", { fach, folge });
}

export function podcastJobStand(): Promise<PodcastJobStand | null> {
  return invoke<PodcastJobStand | null>("podcast_job_stand");
}

export function podcastJobAbbrechen(): Promise<void> {
  return invoke<void>("podcast_job_abbrechen");
}

export function podcastFortschrittSpeichern(
  fach: string,
  slug: string,
  gehoertS: number,
): Promise<void> {
  return invoke<void>("podcast_fortschritt_speichern", { fach, slug, gehoertS });
}

export function podcastLesezeichenHinzufuegen(
  fach: string,
  slug: string,
  zeitS: number,
  zitat: string,
  frage?: string | null,
): Promise<PodcastFolge> {
  return invoke<PodcastFolge>("podcast_lesezeichen_hinzufuegen", {
    fach,
    slug,
    zeitS,
    zitat,
    frage: frage ?? null,
  });
}

export function podcastLesezeichenLoeschen(
  fach: string,
  slug: string,
  lesezeichenId: string,
): Promise<PodcastFolge> {
  return invoke<PodcastFolge>("podcast_lesezeichen_loeschen", {
    fach,
    slug,
    lesezeichenId,
  });
}

export function podcastAudioPfad(fach: string, slug: string): Promise<string | null> {
  return invoke<string | null>("podcast_audio_pfad", { fach, slug });
}

export function podcastExportieren(
  fach: string,
  slug: string,
  zielPfad: string,
): Promise<ExportErgebnis> {
  return invoke<ExportErgebnis>("podcast_exportieren", { fach, slug, zielPfad });
}

export function podcastLoeschen(fach: string, slug: string): Promise<void> {
  return invoke<void>("podcast_loeschen", { fach, slug });
}
