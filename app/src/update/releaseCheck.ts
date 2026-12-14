import { getVersion } from "@tauri-apps/api/app";
import { RELEASE_QUELLEN, parseReleases, type ReleaseInfo } from "./release";

export const CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;
// After a failed check (offline, rate limit) try again sooner than 6 h, but not on every mount.
export const RETRY_INTERVAL_MS = 30 * 60 * 1000;
const FETCH_TIMEOUT_MS = 10_000;

export interface CheckResult {
  /** Version of the running app, `null` until a check has succeeded. */
  current: string | null;
  /** Stable releases, newest first. Keeps the last good answer if a later check fails. */
  releases: ReleaseInfo[];
  /** GitHub answered 404 for every releases repo: missing or private, so the app cannot see its releases (U11). */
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

/** The raw releases of one repository (list plus `/releases/latest`). */
async function fetchRepo(quelle: (typeof RELEASE_QUELLEN)[number], init: RequestInit): Promise<unknown[]> {
  const [listRes, latestRes] = await Promise.all([fetch(quelle.liste, init), fetch(quelle.latest, init)]);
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
  const list = Array.isArray(rawList) ? rawList : [];
  return rawLatest ? [...list, rawLatest] : list;
}

async function fetchReleases(): Promise<CheckResult> {
  const current = await getVersion();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
  const init: RequestInit = {
    headers: { Accept: "application/vnd.github+json" },
    cache: "no-store",
    signal: controller.signal,
  };
  try {
    const antworten = await Promise.allSettled(RELEASE_QUELLEN.map((q) => fetchRepo(q, init)));
    // One missing repository is fine (brainfog before its first release); private only if all are.
    const fehler = antworten.flatMap((a) => (a.status === "rejected" ? [a.reason as unknown] : []));
    const echt = fehler.find((e) => !(e instanceof PrivateRepo));
    if (echt !== undefined) throw echt;
    if (fehler.length === antworten.length) throw new PrivateRepo();
    const raw = antworten.flatMap((a) => (a.status === "fulfilled" ? a.value : []));
    return { current, releases: parseReleases(raw), privateRepo: false, stale: false };
  } finally {
    clearTimeout(timer);
  }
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
