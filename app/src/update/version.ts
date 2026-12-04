// Pure semver helpers for the update check. No dependency on purpose: the app
// only needs ordering, and a tiny parser is easier to audit than a package.

export interface Version {
  major: number;
  minor: number;
  patch: number;
  /** Pre-release identifiers (`0.2.0-rc.1` -> `["rc", "1"]`); empty for a release. */
  pre: string[];
}

const NUMERIC = "(0|[1-9]\\d*)";
const IDENT = "[0-9A-Za-z-]+";
const SEMVER = new RegExp(
  `^[vV]?${NUMERIC}\\.${NUMERIC}\\.${NUMERIC}(?:-(${IDENT}(?:\\.${IDENT})*))?(?:\\+${IDENT}(?:\\.${IDENT})*)?$`,
);

/** Parses `1.2.3`, `v1.2.3` and `1.2.3-rc.1`. Build metadata is ignored; anything else gives `null`. */
export function parseVersion(text: string): Version | null {
  const m = SEMVER.exec(text.trim());
  if (!m) return null;
  return {
    major: Number(m[1]),
    minor: Number(m[2]),
    patch: Number(m[3]),
    pre: m[4] ? m[4].split(".") : [],
  };
}

const isNumeric = (s: string) => /^\d+$/.test(s);

function comparePre(a: string[], b: string[]): number {
  // A release (no pre-release part) is newer than any of its pre-releases.
  if (a.length === 0 && b.length === 0) return 0;
  if (a.length === 0) return 1;
  if (b.length === 0) return -1;
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    if (a[i] === b[i]) continue;
    const an = isNumeric(a[i]);
    const bn = isNumeric(b[i]);
    if (an && bn) return Number(a[i]) < Number(b[i]) ? -1 : 1;
    if (an) return -1; // numeric identifiers rank below alphanumeric ones
    if (bn) return 1;
    return a[i] < b[i] ? -1 : 1;
  }
  return Math.sign(a.length - b.length);
}

/** Negative, zero or positive like a comparator; `null` if either side is not a valid version. */
export function compareVersions(a: string, b: string): number | null {
  const va = parseVersion(a);
  const vb = parseVersion(b);
  if (!va || !vb) return null;
  return (
    Math.sign(va.major - vb.major) ||
    Math.sign(va.minor - vb.minor) ||
    Math.sign(va.patch - vb.patch) ||
    comparePre(va.pre, vb.pre)
  );
}

/** True only if `candidate` is strictly newer than `current`. Unparsable input counts as "not newer". */
export function isNewer(candidate: string, current: string): boolean {
  const c = compareVersions(candidate, current);
  return c !== null && c > 0;
}
