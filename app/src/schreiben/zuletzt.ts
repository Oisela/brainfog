import type { NotizZeile } from "../api";
import { lies, schreib } from "../einstellungen/speicher";

/** The texts last opened in "Schreiben", newest first; per device, like every view setting. */
export const ZULETZT_KEY = "lern.schreiben.zuletzt";
export const ZULETZT_MAX = 8;

export function zuletzt(): string[] {
  try {
    const ids: unknown = JSON.parse(lies(ZULETZT_KEY) ?? "[]");
    return Array.isArray(ids) ? ids.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** Puts the text at the top of the list. */
export function merke(id: string): void {
  schreib(ZULETZT_KEY, JSON.stringify([id, ...zuletzt().filter((x) => x !== id)].slice(0, ZULETZT_MAX)));
}

/** The rows for the list; a text gone meanwhile (bin, other device) is left out without a word. */
export function zuletztZeilen(ids: readonly string[], notizen: readonly NotizZeile[]): NotizZeile[] {
  const nachId = new Map(notizen.map((n) => [n.id, n]));
  return ids.flatMap((id) => nachId.get(id) ?? []);
}

/** The folder of a note below `notizen/`, empty at the top. */
export function ordnerVon(pfad: string): string {
  return pfad.replace(/^notizen\/?/, "").replace(/\/?[^/]*$/, "");
}
