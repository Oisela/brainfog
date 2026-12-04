// localStorage can be missing or throw (private mode, cleared data). Settings are a
// convenience, so every access falls back silently.
export function lies(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function schreib(key: string, wert: string): void {
  try {
    localStorage.setItem(key, wert);
  } catch {
    // Not persisted; the setting still applies for this run.
  }
}

export function loesche(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    // Nothing stored, nothing to remove.
  }
}
