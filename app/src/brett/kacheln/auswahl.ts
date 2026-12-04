// Ephemeral row selection per table tile (0.6, I1): shared with linked Graph tiles, never logged.

let stand = new Map<string, number>();
const hoerer = new Set<() => void>();

export function abonniereAuswahl(cb: () => void): () => void {
  hoerer.add(cb);
  return () => hoerer.delete(cb);
}

export function leseAuswahl(): ReadonlyMap<string, number> {
  return stand;
}

export function waehleZeile(tabelleId: string, zeile: number): void {
  if (stand.get(tabelleId) === zeile) return;
  const neu = new Map(stand);
  neu.set(tabelleId, zeile);
  stand = neu;
  hoerer.forEach((cb) => cb());
}

export function leereAuswahl(): void {
  if (stand.size === 0) return;
  stand = new Map();
  hoerer.forEach((cb) => cb());
}
