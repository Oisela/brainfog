import { Children, useEffect, useSyncExternalStore, type ReactNode } from "react";

// Design proposals side by side (UI dev mode): each <Varianten> shows one of its children, the
// test-vault strip switches between them. Outside the dev server always the first, no switcher,
// so a forgotten <Varianten> can never change what a release shows.

interface Eintrag {
  id: string;
  anzahl: number;
  namen: readonly string[];
}

const dev = () => import.meta.env.DEV;
const schluessel = (id: string) => `dev-variante:${id}`;

/** The mounted ones, last registered last. */
let sichtbar: readonly Eintrag[] = [];
const wahl = new Map<string, number>();
let stand = 0;
const hoerer = new Set<() => void>();

function melde() {
  stand++;
  for (const f of hoerer) f();
}

function abonniere(f: () => void) {
  hoerer.add(f);
  return () => {
    hoerer.delete(f);
  };
}

function lies(id: string): number {
  let n = wahl.get(id);
  if (n === undefined) {
    n = 0;
    try {
      n = Number(localStorage.getItem(schluessel(id))) || 0;
    } catch {
      // No storage (private mode, tests): the choice lives until the reload.
    }
    wahl.set(id, n);
  }
  return n;
}

export function waehleVariante(id: string, n: number) {
  wahl.set(id, n);
  try {
    localStorage.setItem(schluessel(id), String(n));
  } catch {
    // See `lies`.
  }
  melde();
}

/** The chosen index (from 0) of the proposal `id`; registers it with the switcher while mounted. */
export function useVariante(id: string, anzahl: number, namen: readonly string[] = []): number {
  const namenText = namen.join("\n");
  useEffect(() => {
    if (!dev()) return;
    sichtbar = [...sichtbar.filter((e) => e.id !== id), { id, anzahl, namen: namenText ? namenText.split("\n") : [] }];
    melde();
    return () => {
      sichtbar = sichtbar.filter((e) => e.id !== id);
      melde();
    };
  }, [id, anzahl, namenText]);
  const n = useSyncExternalStore(abonniere, () => lies(id));
  return dev() ? Math.min(n, anzahl - 1) : 0;
}

export function Varianten({ id, namen, children }: { id: string; namen?: readonly string[]; children: ReactNode }) {
  const kinder = Children.toArray(children);
  return <>{kinder[useVariante(id, kinder.length, namen)]}</>;
}

/** The switcher for the test-vault strip: "<id>: 1 · 2 · 3" per mounted proposal. */
export function VariantenLeiste() {
  const liste = useSyncExternalStore(abonniere, () => sichtbar);
  useSyncExternalStore(abonniere, () => stand);

  // Alt+1…4 switches the proposal registered last.
  useEffect(() => {
    if (!dev()) return;
    const taste = (e: KeyboardEvent) => {
      const ziel = sichtbar[sichtbar.length - 1];
      const m = /^Digit([1-4])$/.exec(e.code);
      if (!ziel || !m || !e.altKey || e.ctrlKey || e.metaKey) return;
      const n = Number(m[1]) - 1;
      if (n >= ziel.anzahl) return;
      e.preventDefault();
      waehleVariante(ziel.id, n);
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, []);

  if (!dev() || liste.length === 0) return null;
  return (
    <span className="varianten-leiste">
      {liste.map((e) => (
        <span key={e.id} role="group" aria-label={`Varianten ${e.id}`}>
          {e.id}:
          {Array.from({ length: e.anzahl }, (_, n) => (
            <button
              key={n}
              className="varianten-knopf"
              aria-pressed={Math.min(lies(e.id), e.anzahl - 1) === n}
              title={e.namen[n]}
              onClick={() => waehleVariante(e.id, n)}
            >
              {n + 1}
            </button>
          ))}
        </span>
      ))}
    </span>
  );
}
