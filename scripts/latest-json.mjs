// Writes the latest.json of one release (the manifest the Tauri updater reads) with the entry of
// one platform. Linux is built on the PC (scripts/release-lokal.sh), Windows later and only by hand
// (release.yml); each adds its own entry, so an entry already in the same release's file is kept.
// A file of another version is ignored: its URLs would install that version under this number.
//
//   node scripts/latest-json.mjs <ziel.json> <version> <notizen> <schluessel,…> <url> <sig-datei> [<bestehend.json>]
//
// <schluessel> are the updater targets, e.g. "linux-x86_64,linux-x86_64-appimage".
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

/** Pure: `bestehend` is the parsed old manifest or null. */
export function zusammenfuehren(bestehend, { version, notes, schluessel, url, signature, pubDate }) {
  const alt = bestehend?.version === version ? bestehend : null;
  const platforms = { ...(alt?.platforms ?? {}) };
  for (const k of schluessel) platforms[k] = { signature, url };
  const sortiert = Object.fromEntries(Object.keys(platforms).sort().map((k) => [k, platforms[k]]));
  return { version, notes: alt?.notes ?? notes, pub_date: pubDate, platforms: sortiert };
}

function istDirektaufruf() {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (istDirektaufruf()) {
  const [ziel, version, notes, schluessel, url, sigDatei, alt] = process.argv.slice(2);
  if (!sigDatei) {
    console.error("Aufruf: node scripts/latest-json.mjs <ziel.json> <version> <notizen> <schluessel,…> <url> <sig-datei> [<bestehend.json>]");
    process.exit(2);
  }
  const bestehend = alt && existsSync(alt) ? JSON.parse(readFileSync(alt, "utf8")) : null;
  if (bestehend && bestehend.version !== version) {
    console.error(`Hinweis: ${alt} gehört zu v${bestehend.version}, nicht übernommen.`);
  }
  const neu = zusammenfuehren(bestehend, {
    version,
    notes,
    schluessel: schluessel.split(","),
    url,
    signature: readFileSync(sigDatei, "utf8").trim(),
    pubDate: new Date().toISOString(),
  });
  writeFileSync(ziel, JSON.stringify(neu, null, 2) + "\n");
}
