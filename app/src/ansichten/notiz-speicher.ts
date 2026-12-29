/** Pause after the last keystroke before the note is saved. */
export const NOTIZ_VERZOEGERUNG_MS = 800;

/**
 * - `ruhe`: nothing changed since loading
 * - `ungespeichert`: typed, the pause is still running
 * - `speichert`: a write is on its way
 * - `gespeichert`: the last text is in the vault
 * - `fehler`: the last write failed; the next change or `sofort` tries again
 */
export type SpeicherZustand = "ruhe" | "ungespeichert" | "speichert" | "gespeichert" | "fehler";

export interface NotizSpeicher {
  /** A new text: saved once the pause has passed without another change. */
  aendern(text: string): void;
  /** Save now (leaving the field or the view). Resolves once the latest text is written or failed. */
  sofort(): Promise<void>;
  /** The latest text is not in the vault yet. */
  offen(): boolean;
  /**
   * The file holds this text now, written outside the app: it counts as saved. Only while
   * nothing is open or being written unless `erzwingen` is set (conflict resolved to disk).
   */
  uebernehmen(text: string, erzwingen?: boolean): boolean;
  /** Adopts a text already in the file as the new saved baseline, dropping pending edits. */
  ersetze(text: string): void;
}

interface Optionen {
  /** Text as loaded; it counts as saved. */
  anfang: string;
  verzoegerung?: number;
  onZustand?: (z: SpeicherZustand, fehler?: string) => void;
}

/**
 * Saves a note while typing. Writes run strictly one after another: the next one starts only
 * once the previous one has answered, and then writes the latest text, so the last state wins
 * even if two writes would otherwise overtake each other on the way to the vault.
 */
export function notizSpeicher(schreibe: (text: string) => Promise<void>, optionen: Optionen): NotizSpeicher {
  const { verzoegerung = NOTIZ_VERZOEGERUNG_MS, onZustand = () => {} } = optionen;
  let gespeichert = optionen.anfang;
  let neu = optionen.anfang;
  let uhr: ReturnType<typeof setTimeout> | null = null;
  let aktiv = false;
  let lauf: Promise<void> = Promise.resolve();
  let fehlgeschlagen: string | null = null;

  function anhalten() {
    if (uhr !== null) clearTimeout(uhr);
    uhr = null;
  }

  function pumpe(): Promise<void> {
    if (aktiv || neu === gespeichert) return lauf;
    aktiv = true;
    fehlgeschlagen = null;
    lauf = (async () => {
      try {
        // A running pause (typed during the write) waits its turn: the timer starts the next write.
        while (neu !== gespeichert && uhr === null) {
          const text = neu;
          onZustand("speichert");
          try {
            await schreibe(text);
          } catch (e) {
            // Stop here instead of retrying in a loop; the next change or `sofort` tries again.
            fehlgeschlagen = text;
            onZustand("fehler", String(e));
            return;
          }
          gespeichert = text;
        }
        onZustand(neu === gespeichert ? "gespeichert" : "ungespeichert");
      } finally {
        aktiv = false;
      }
    })();
    return lauf;
  }

  return {
    aendern(text) {
      neu = text;
      anhalten();
      if (neu === gespeichert && !aktiv) {
        onZustand("gespeichert");
        return;
      }
      onZustand("ungespeichert");
      uhr = setTimeout(() => {
        uhr = null;
        void pumpe();
      }, verzoegerung);
    },
    async sofort() {
      anhalten();
      const warAktiv = aktiv;
      await pumpe();
      // If an in-flight write failed while newer text arrived, try the newer text once.
      if (warAktiv && neu !== gespeichert && uhr === null && neu !== fehlgeschlagen) {
        await pumpe();
      }
    },
    offen: () => neu !== gespeichert,
    uebernehmen(text, erzwingen = false) {
      if (!erzwingen && (aktiv || uhr !== null || neu !== gespeichert)) return false;
      anhalten();
      neu = gespeichert = text;
      if (erzwingen) onZustand("gespeichert");
      return true;
    },
    ersetze(text) {
      anhalten();
      neu = gespeichert = text;
      onZustand("ruhe");
    },
  };
}

/** A quiet word next to the note; nothing while nothing changed. */
export function zustandText(z: SpeicherZustand): string {
  switch (z) {
    case "ungespeichert":
    case "speichert":
      return "Speichert …";
    case "gespeichert":
      return "Gespeichert";
    case "fehler":
      return "Nicht gespeichert";
    default:
      return "";
  }
}

/** Hint when further notes about only this topic exist (e.g. one from each of two devices). */
export function weitereHinweis(weitere: number): string | null {
  if (weitere <= 0) return null;
  const welche = weitere === 1 ? "eine weitere Notiz" : `${weitere} weitere Notizen`;
  return `Zu diesem Thema liegt noch ${welche} im Vault, etwa von einem zweiten Gerät. Hier steht die älteste.`;
}
