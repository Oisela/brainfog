import { getVersion } from "@tauri-apps/api/app";
import { RELEASES_API, RELEASES_API_LATEST, parseReleases, type ReleaseInfo } from "./release";

export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
// After a failed check (offline, rate limit) try again sooner than 6 h, but not on every mount.
export const RETRY_INTERVAL_MS = 30 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

export interface CheckResult {
  /** Version of the running app, `null` until a check has succeeded. */
  current: string | null;
  /** Stable releases, newest first. Keeps the last good answer if a later check fails. */
  releases: ReleaseInfo[];
  /** GitHub answered 404: the releases repo is missing or private, so the app cannot see its releases (U11). */
  privateRepo: boolean;
  /** The last check failed; kept fields are from an earlier good answer. */
  stale: boolean;
}

class PrivateRepo extends Error {}

// Module-level on purpose: every mount of the notice (e.g. leaving focus mode) goes through here,
// so the 6 h throttle and the shared in-flight request hold no matter how often components remount.
let result: CheckResult = { current: null, releases: [], privateRepo: false, stale: false };
let nextCheckAt = 0;
let inflight: Promise<CheckResult> | null = null;

async function fetchReleases(): Promise<CheckResult> {
  const current = await getVersion();
  const init: RequestInit = {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store",
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  };
  const [listRes, latestRes] = await Promise.all([
    fetch(RELEASES_API, init),
    fetch(RELEASES_API_LATEST, init),
  ]);
  // A public repository without releases answers 200 with `[]`; 404 means it is missing or GitHub hides it from us.
  if (listRes.status === 404) throw new PrivateRepo();
  // 403/429 (rate limit) and server errors: treated like being offline.
  if (!listRes.ok) throw new Error(`GitHub answered ${listRes.status}`);
  const rawList: unknown = await listRes.json();
  // GitHub's list can lag behind `/releases/latest`; merge it in, ignoring 404 on an empty repo.
  let rawLatest: unknown = null;
  if (latestRes.ok) {
    rawLatest = await latestRes.json();
  } else if (latestRes.status !== 404) {
    throw new Error(`GitHub latest answered ${latestRes.status}`);
  }
  const raw = Array.isArray(rawList) ? (rawLatest ? [...rawList, rawLatest] : rawList) : rawLatest ? [rawLatest] : [];
  return { current, releases: parseReleases(raw), privateRepo: false, stale: false };
}

/**
 * Returns the last result, asking GitHub only if the throttle allows it or `sofort` is set (the
 * learner pressed "Nach Update suchen"). Never rejects.
 */
export function checkReleases(sofort = false): Promise<CheckResult> {
  if (inflight) return inflight;
  if (!sofort && Date.now() < nextCheckAt) return Promise.resolve(result);
  inflight = fetchReleases()
    .then((fresh) => {
      result = fresh;
      nextCheckAt = Date.now() + CHECK_INTERVAL_MS;
      return result;
    })
    .catch((e: unknown) => {
      // A failed check must stay invisible and must not wipe a good earlier answer.
      if (e instanceof PrivateRepo) {
        // The repository will not turn public within 30 min; retrying sooner would only repeat
        // the 404 that the webview logs to its console.
        result = { ...result, privateRepo: true, stale: false };
        nextCheckAt = Date.now() + CHECK_INTERVAL_MS;
      } else {
        result = { ...result, stale: true };
        nextCheckAt = Date.now() + RETRY_INTERVAL_MS;
      }
      return result;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Test helper: forget everything. */
export function resetReleaseCheck() {
  result = { current: null, releases: [], privateRepo: false, stale: false };
  nextCheckAt = 0;
  inflight = null;
}
