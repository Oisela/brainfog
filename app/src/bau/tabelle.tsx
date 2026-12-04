import "../ansichten/blatt.css";

// Sortable tables in Bau (Feedback, Ideen): plain <table>, a button per sortable header.

export interface Sortierung<S extends string> {
  spalte: S;
  ab: boolean;
}

/**
 * A sorted copy. `wert` gives the sort key; `null` (no date, unknown status) always goes last,
 * whichever direction. Equal keys keep their order, so the core's order stays the tie-breaker.
 */
export function sortiert<T>(liste: readonly T[], wert: (x: T) => number | null, ab: boolean): T[] {
  return [...liste].sort((a, b) => {
    const x = wert(a);
    const y = wert(b);
    if (x === null || y === null) return x === y ? 0 : x === null ? 1 : -1;
    return ab ? y - x : x - y;
  });
}

/** Position of `status` in the known order, `null` for an unknown one. */
export function rang(reihenfolge: readonly string[], status: string): number | null {
  const i = reihenfolge.indexOf(status);
  return i < 0 ? null : i;
}

/** An ISO date as a number to sort by, `null` when missing or unreadable. */
export function zeitwert(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isNaN(t) ? null : t;
}

interface KopfProps<S extends string> {
  spalte: S;
  sortierung: Sortierung<S>;
  onSortiere: (s: Sortierung<S>) => void;
  children: string;
}

/** A header that sorts by its column; a second click turns the direction. A first click on
 * `datum` starts with the newest, on any other column with the start of its order. */
export function SortKopf<S extends string>({ spalte, sortierung, onSortiere, children }: KopfProps<S>) {
  const aktiv = sortierung.spalte === spalte;
  return (
    <th scope="col" aria-sort={aktiv ? (sortierung.ab ? "descending" : "ascending") : "none"}>
      <button
        type="button"
        className="sort-knopf"
        onClick={() => onSortiere({ spalte, ab: aktiv ? !sortierung.ab : spalte === "datum" })}
      >
        {children}
        <span aria-hidden="true">{aktiv ? (sortierung.ab ? " ↓" : " ↑") : ""}</span>
      </button>
    </th>
  );
}
