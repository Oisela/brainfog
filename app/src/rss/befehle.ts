import { invoke } from "@tauri-apps/api/core";
import type { RssArtikel } from "../../../typen/RssArtikel";
import type { RssStand } from "../../../typen/RssStand";
import type { RssUebernommen } from "../../../typen/RssUebernommen";

// The shell commands of the feed reader (docs/format/rss.md). Every change answers with the new
// state, the view computes nothing itself.

/** What is there from local files, without the network. */
export function rssStand(): Promise<RssStand> {
  return invoke<RssStand>("rss_stand");
}

/** Fetches what is due, or everything with `sofort`. */
export function rssAktualisieren(sofort: boolean): Promise<RssStand> {
  return invoke<RssStand>("rss_aktualisieren", { sofort });
}

export function rssAbonnieren(adresse: string): Promise<RssStand> {
  return invoke<RssStand>("rss_abonnieren", { adresse });
}

export function rssAbbestellen(feed: string): Promise<RssStand> {
  return invoke<RssStand>("rss_abbestellen", { feed });
}

export function rssArtikel(feed: string, artikel: string): Promise<RssArtikel> {
  return invoke<RssArtikel>("rss_artikel", { feed, artikel });
}

/** One article, without `artikel` all of `feed`, without both all there are. */
export function rssGelesenSetzen(feed: string | null, artikel: string | null, gelesen: boolean): Promise<RssStand> {
  return invoke<RssStand>("rss_gelesen_setzen", { feed, artikel, gelesen });
}

/** Loads the page behind the article and keeps its text. */
export function rssVolltext(feed: string, artikel: string): Promise<RssArtikel> {
  return invoke<RssArtikel>("rss_volltext", { feed, artikel });
}

export function rssUebernehmen(feed: string, artikel: string, fach: string | null): Promise<RssUebernommen> {
  return invoke<RssUebernommen>("rss_uebernehmen", { feed, artikel, fach });
}
