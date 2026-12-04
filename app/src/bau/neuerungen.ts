import { detectPlatform, findUpdate, type Platform } from "../update/release";
import type { CheckResult } from "../update/releaseCheck";

/** What Bau › Neuerungen says about updates. */
export type UpdateLage =
  | { art: "kein-kanal" }
  | { art: "nicht-gesucht" }
  | { art: "unbekannt" }
  | { art: "privat" }
  | { art: "aktuell"; version: string }
  | { art: "update"; version: string };

/**
 * `kanal`: whether this instance may update at all (`update_kanal`, false in a test build);
 * `ergebnis`: the last search, `null` before the first. A search that never reached GitHub has
 * no running version, so it says "unknown" instead of "up to date".
 */
export function updateLage(
  kanal: boolean | null,
  ergebnis: CheckResult | null,
  platform: Platform = detectPlatform(navigator.userAgent),
): UpdateLage {
  if (kanal === false) return { art: "kein-kanal" };
  if (!ergebnis) return { art: "nicht-gesucht" };
  if (ergebnis.stale) return { art: "unbekannt" };
  if (ergebnis.privateRepo) return { art: "privat" };
  if (!ergebnis.current) return { art: "unbekannt" };
  const update = findUpdate(ergebnis.releases, ergebnis.current, platform);
  return update ? { art: "update", version: update.version } : { art: "aktuell", version: ergebnis.current };
}
