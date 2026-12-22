import { useEffect, useState } from "react";
import { updateKanal } from "../einstellungen/befehle";
import { detectPlatform, findUpdate, type ReleaseInfo, type UpdateInfo } from "./release";
import { checkReleases, type CheckResult } from "./releaseCheck";

// The shared check throttles itself, so ticking hourly only guarantees that a long-running
// session picks up a new release soon after the 6 h window has passed.
const TICK_MS = 60 * 60 * 1000;

function useCheckResult(): CheckResult | null {
  const [result, setResult] = useState<CheckResult | null>(null);

  useEffect(() => {
    let alive = true;
    let runde = 0;
    const run = () => {
      const seq = ++runde;
      void checkReleases().then((r) => {
        if (alive && seq === runde) setResult(r);
      });
    };
    run();
    const timer = setInterval(run, TICK_MS);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, []);

  return result;
}

/**
 * Newer stable release than the running app, or `null` (also when offline, and in a test build
 * without update channel, `update_kanal`). Checks at most every 6 hours.
 */
export function useUpdateCheck(): UpdateInfo | null {
  const result = useCheckResult();
  const [kanal, setKanal] = useState(false);
  useEffect(() => {
    let alive = true;
    // An older shell without the command cannot say: treat it like a test build, never update it.
    updateKanal().then(
      (k) => alive && setKanal(k),
      () => undefined,
    );
    return () => {
      alive = false;
    };
  }, []);
  if (!kanal || !result?.current) return null;
  return findUpdate(result.releases, result.current, detectPlatform(navigator.userAgent));
}

/** GitHub does not show the releases repo (missing or private), so no update can be found (U11). */
export function usePrivateRepo(): boolean {
  return useCheckResult()?.privateRepo ?? false;
}

/** Stable releases, newest first (empty until known). For S2's "back to an older release". */
export function useReleases(): ReleaseInfo[] {
  return useCheckResult()?.releases ?? [];
}
