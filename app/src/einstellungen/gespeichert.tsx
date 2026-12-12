import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from "react";
import { uebersetze, useAppSprache } from "./appSprache";

// Every change in the settings is stored at once; there is no save button. So each one says so,
// at the row that changed and in the head of the page, with the time, and the word stays.

interface Gespeichert {
  /** "21:40" for a row that was stored in this visit of the settings, else `null`. */
  zeit(zeile: string): string | null;
  /** The last time anything was stored. */
  zuletzt: string | null;
  melde(zeile: string): void;
}

const uhrText = (d: Date) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;

const LEER: Gespeichert = { zeit: () => null, zuletzt: null, melde: () => {} };
const Kontext = createContext<Gespeichert>(LEER);

export function GespeichertRahmen({ children }: { children: ReactNode }) {
  const [zeiten, setZeiten] = useState<Record<string, string>>({});
  const [zuletzt, setZuletzt] = useState<string | null>(null);
  const melde = useCallback((zeile: string) => {
    const t = uhrText(new Date());
    setZeiten((z) => ({ ...z, [zeile]: t }));
    setZuletzt(t);
  }, []);
  const wert = useMemo(() => ({ zeit: (z: string) => zeiten[z] ?? null, zuletzt, melde }), [zeiten, zuletzt, melde]);
  return <Kontext.Provider value={wert}>{children}</Kontext.Provider>;
}

export const useGespeichert = () => useContext(Kontext);

/** The word at the row; nothing until the row was stored. */
export function GespeichertMarke({ zeile }: { zeile: string }) {
  const [sprache] = useAppSprache();
  const t = useGespeichert().zeit(zeile);
  return t ? <span key={t} className="gespeichert-marke bestaetigt">{uebersetze(sprache, `Gespeichert ${t}`, `Saved ${t}`)}</span> : null;
}

/** The head of the page: what happens to changes, then when the last one was stored. */
export function GespeichertKopf() {
  const [sprache] = useAppSprache();
  const { zuletzt } = useGespeichert();
  return (
    <p className={zuletzt ? "gespeichert-kopf gespeichert-marke" : "gespeichert-kopf"} role="status" aria-live="polite" data-testid="gespeichert-kopf">
      {zuletzt
        ? uebersetze(sprache, `Gespeichert ${zuletzt}`, `Saved ${zuletzt}`)
        : uebersetze(sprache, "Änderungen werden sofort gespeichert", "Changes are saved immediately")}
    </p>
  );
}
