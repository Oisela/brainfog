import type { VaultSummary } from "./api";
import { leseAppSprache, uebersetze, type AppSprache } from "./einstellungen/appSprache";

export interface StartQuellen {
  /** Vault the Rust side already holds (e.g. after a webview reload). */
  info(): Promise<VaultSummary | null>;
  open(path: string): Promise<VaultSummary>;
  letzterPfad(): string | null;
  vergiss(): void;
  /**
   * True once the user picked a vault themselves. The start then must neither
   * overwrite that choice nor forget the remembered path, which is already the new one.
   */
  ueberholt?(): boolean;
}

export interface StartErgebnis {
  vault: VaultSummary | null;
  hinweis: string | null;
}

/**
 * Reopens the vault from the last run. A vault that moved or whose drive is missing
 * is forgotten, so the hint shows once instead of on every start.
 * Returns null if the user picked a vault meanwhile; the caller then keeps their choice.
 */
export async function starteVault(
  q: StartQuellen,
  sprache: AppSprache = leseAppSprache(),
): Promise<StartErgebnis | null> {
  const ueberholt = () => q.ueberholt?.() ?? false;
  const aktuell = await q.info().catch(() => null);
  if (ueberholt()) return null;
  if (aktuell) return { vault: aktuell, hinweis: null };
  const pfad = q.letzterPfad();
  if (!pfad) return { vault: null, hinweis: null };
  try {
    const vault = await q.open(pfad);
    return ueberholt() ? null : { vault, hinweis: null };
  } catch {
    if (ueberholt()) return null;
    q.vergiss();
    return {
      vault: null,
      hinweis: uebersetze(
        sprache,
        `Zuletzt geöffneter Vault nicht gefunden: ${pfad}`,
        `Last opened vault not found: ${pfad}`,
      ),
    };
  }
}

export function fehlerText(e: unknown, sprache: AppSprache = leseAppSprache()): string {
  return uebersetze(
    sprache,
    `Vault konnte nicht geöffnet werden: ${String(e)}`,
    `Could not open vault: ${String(e)}`,
  );
}
