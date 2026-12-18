interface Eintrag {
  wert: unknown;
  signatur: string;
}

const speicher = new Map<string, Eintrag>();

function signaturVon(wert: unknown): string {
  try {
    return JSON.stringify(wert) ?? "";
  } catch {
    return "";
  }
}

/**
 * In-memory stale-while-revalidate cache for heavy views (`faecher`, `gehirn`) across tab switches (#2408).
 * Keeps the previous object reference when a background refresh returns identical data so React skips re-renders.
 */
export const ansichtCache = {
  lies<T>(schluessel: string): T | undefined {
    return speicher.get(schluessel)?.wert as T | undefined;
  },
  speichere<T>(schluessel: string, wert: T): { geaendert: boolean; wert: T } {
    const signatur = signaturVon(wert);
    const alt = speicher.get(schluessel);
    if (alt && alt.signatur === signatur && signatur !== "") {
      return { geaendert: false, wert: alt.wert as T };
    }
    speicher.set(schluessel, { wert, signatur });
    return { geaendert: true, wert };
  },
  leere(prefix?: string): void {
    if (!prefix) {
      speicher.clear();
      return;
    }
    for (const k of speicher.keys()) {
      if (k.startsWith(prefix)) speicher.delete(k);
    }
  },
};
