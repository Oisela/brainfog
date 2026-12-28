import { useSyncExternalStore } from "react";
import { lies, schreib } from "./speicher";

export type Suchmaschine = "duckduckgo" | "google" | "bing";

export const SUCHMASCHINE_KEY = "lern.webSuchmaschine";
export const STANDARD_SUCHMASCHINE: Suchmaschine = "duckduckgo";

export const SUCHMASCHINEN: readonly { id: Suchmaschine; name: string; url: (begriff: string) => string }[] = [
  { id: "duckduckgo", name: "DuckDuckGo", url: (q) => `https://duckduckgo.com/?q=${encodeURIComponent(q)}` },
  { id: "google", name: "Google", url: (q) => `https://www.google.com/search?q=${encodeURIComponent(q)}` },
  { id: "bing", name: "Bing", url: (q) => `https://www.bing.com/search?q=${encodeURIComponent(q)}` },
];

const zuhoerer = new Set<() => void>();

/** Resolves a stored search engine ID, falling back to DuckDuckGo when missing or unknown. */
export function parseSuchmaschine(wert: string | null | undefined): Suchmaschine {
  const normal = wert?.trim().toLowerCase();
  return SUCHMASCHINEN.find((m) => m.id === normal)?.id ?? STANDARD_SUCHMASCHINE;
}

export function ladeSuchmaschine(): Suchmaschine {
  return parseSuchmaschine(lies(SUCHMASCHINE_KEY));
}

export function speichereSuchmaschine(maschine: Suchmaschine): void {
  const ziel = parseSuchmaschine(maschine);
  schreib(SUCHMASCHINE_KEY, ziel);
  for (const fn of zuhoerer) fn();
}

export function suchmaschineName(maschine: Suchmaschine): string {
  return (SUCHMASCHINEN.find((m) => m.id === maschine) ?? SUCHMASCHINEN[0]).name;
}

/** Builds a properly encoded search URL for the selected search engine. */
export function suchUrl(begriff: string, maschine: Suchmaschine = ladeSuchmaschine()): string {
  const eintrag = SUCHMASCHINEN.find((m) => m.id === maschine) ?? SUCHMASCHINEN[0];
  return eintrag.url(begriff.trim());
}

function abonniere(fn: () => void): () => void {
  zuhoerer.add(fn);
  return () => {
    zuhoerer.delete(fn);
  };
}

/** Live subscription to the selected search engine for whiteboard web tiles. */
export function useSuchmaschine(): [Suchmaschine, (maschine: Suchmaschine) => void] {
  const maschine = useSyncExternalStore<Suchmaschine>(abonniere, ladeSuchmaschine, () => STANDARD_SUCHMASCHINE);
  return [maschine, speichereSuchmaschine];
}
