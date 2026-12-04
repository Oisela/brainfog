import { lies, schreib } from "../einstellungen/speicher";

const AUF_KEY = "lern.leiste.auf";

/** The entries of the sidebar that fold out a list below them. */
export type Abschnitt = "faecher" | "notizen";

export type Aufgeklappt = Record<Abschnitt, boolean>;

/** Both open the first time: the subjects stood under "Fächer" before, they must not vanish. */
const START: Aufgeklappt = { faecher: true, notizen: true };

export function istAbschnitt(id: string): id is Abschnitt {
  return id === "faecher" || id === "notizen";
}

/** What was folded last time; anything unreadable is the start. */
export function gemerktAuf(): Aufgeklappt {
  try {
    const s: unknown = JSON.parse(lies(AUF_KEY) ?? "{}");
    const z = typeof s === "object" && s !== null ? (s as Partial<Record<string, unknown>>) : {};
    return {
      faecher: typeof z.faecher === "boolean" ? z.faecher : START.faecher,
      notizen: typeof z.notizen === "boolean" ? z.notizen : START.notizen,
    };
  } catch {
    return START;
  }
}

export function merkeAuf(auf: Aufgeklappt): void {
  schreib(AUF_KEY, JSON.stringify(auf));
}

/**
 * A click on "Fächer" or "Notizen" (3. 11.): it opens the view and folds the list out;
 * clicked again where the list is already out, it only folds it in and the view stays as it is.
 */
export function nachKlick(auf: Aufgeklappt, id: Abschnitt, aktiv: boolean): { auf: Aufgeklappt; oeffnen: boolean } {
  if (aktiv && auf[id]) return { auf: { ...auf, [id]: false }, oeffnen: false };
  return { auf: { ...auf, [id]: true }, oeffnen: true };
}
