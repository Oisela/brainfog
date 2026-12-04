import { compareVersions, isNewer, parseVersion } from "./version";

// Releases come from brainfog since the bridge version (UM2). Releases up to the bridge stay in
// the old repo, which is kept as an archive, so the rollback list still finds them there; the
// bridge itself is in both. brainfog first: for a version in both, its assets win.
export const RELEASE_REPOS = ["Oisela/brainfog", "Oisela/lernplattform-releases"] as const;

// A page of 20 is enough for "newest stable" and for S2's rollback list, and stays well inside
// GitHub's unauthenticated rate limit (60 requests/hour) given the 6 h throttle.
export const RELEASE_QUELLEN = RELEASE_REPOS.map((repo) => ({
  liste: `https://api.github.com/repos/${repo}/releases?per_page=20`,
  latest: `https://api.github.com/repos/${repo}/releases/latest`,
}));

export type Platform = "windows" | "linux" | "macos" | "other";

export interface ReleaseInfo {
  /** Version without the `v` prefix. */
  version: string;
  /** Publication date as ISO string, or `null` if GitHub did not send one. */
  date: string | null;
  /** The release page on GitHub. */
  pageUrl: string;
  /** Direct installer downloads per platform; a key is missing if no matching asset exists. */
  assets: { windows?: string; linux?: string };
}

export interface UpdateInfo {
  /** Version without the `v` prefix. */
  version: string;
  /** Download of the matching installer, or the release page if none matches. */
  url: string;
}

/**
 * Only links into this project's GitHub releases may reach the browser. The opener capability is
 * scoped the same way; checking here as well means a manipulated API answer is dropped quietly.
 * Comparing with the normalised `href` rejects `..` and `%2e%2e` segments that `startsWith` alone would let through.
 */
export function isReleaseUrl(url: unknown): url is string {
  if (typeof url !== "string") return false;
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  return (
    u.origin === "https://github.com" &&
    u.username === "" &&
    u.password === "" &&
    RELEASE_REPOS.some((repo) => u.pathname.startsWith(`/${repo}/releases/`)) &&
    u.href === url
  );
}

export function detectPlatform(userAgent: string): Platform {
  if (/windows/i.test(userAgent)) return "windows";
  if (/macintosh|mac os x/i.test(userAgent)) return "macos";
  if (/linux/i.test(userAgent) && !/android/i.test(userAgent)) return "linux";
  return "other";
}

const ASSET_SUFFIX = { windows: ".exe", linux: ".appimage" } as const;

function parseRelease(raw: unknown): ReleaseInfo | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  if (r.draft === true || r.prerelease === true) return null;
  if (typeof r.tag_name !== "string") return null;
  const parsed = parseVersion(r.tag_name);
  if (!parsed || parsed.pre.length > 0) return null;
  if (!isReleaseUrl(r.html_url)) return null;

  const assets: ReleaseInfo["assets"] = {};
  if (Array.isArray(r.assets)) {
    for (const asset of r.assets) {
      const a = asset as Record<string, unknown> | null;
      if (typeof a?.name !== "string" || !isReleaseUrl(a.browser_download_url)) continue;
      const name = a.name.toLowerCase();
      for (const platform of ["windows", "linux"] as const) {
        if (name.endsWith(ASSET_SUFFIX[platform])) assets[platform] ??= a.browser_download_url;
      }
    }
  }
  return {
    version: r.tag_name.trim().replace(/^[vV]/, ""),
    date: typeof r.published_at === "string" ? r.published_at : null,
    pageUrl: r.html_url,
    assets,
  };
}

/**
 * Turns the GitHub releases list into the stable releases, newest first.
 * Drafts, pre-releases, malformed entries and foreign links are dropped, so a bad answer gives `[]`.
 */
export function parseReleases(response: unknown): ReleaseInfo[] {
  if (!Array.isArray(response)) return [];
  const byVersion = new Map<string, ReleaseInfo>();
  for (const raw of response) {
    const release = parseRelease(raw);
    if (!release) continue;
    const prev = byVersion.get(release.version);
    if (prev) {
      if (!prev.assets.windows && release.assets.windows) prev.assets.windows = release.assets.windows;
      if (!prev.assets.linux && release.assets.linux) prev.assets.linux = release.assets.linux;
      prev.date ??= release.date;
    } else {
      byVersion.set(release.version, release);
    }
  }
  return [...byVersion.values()].sort((a, b) => -(compareVersions(a.version, b.version) ?? 0));
}

/** Installer for the platform, or the release page if there is none. */
export function downloadUrl(release: ReleaseInfo, platform: Platform): string {
  if (platform === "windows" || platform === "linux") {
    return release.assets[platform] ?? release.pageUrl;
  }
  return release.pageUrl;
}

/** The newest stable release if it is newer than `current` and has an installer for `platform`, else `null`. `releases` must be newest first. */
export function findUpdate(releases: ReleaseInfo[], current: string, platform: Platform): UpdateInfo | null {
  const latest = releases[0];
  if (!latest || !isNewer(latest.version, current)) return null;
  // The in-place updater reads the newest release's latest.json; without an entry for this
  // platform it would fail after the click, so a release without our installer is no update.
  if ((platform === "windows" || platform === "linux") && !latest.assets[platform]) return null;
  return { version: latest.version, url: downloadUrl(latest, platform) };
}
