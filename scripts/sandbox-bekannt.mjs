// Judges an evidence file of the release gate "Applet-Sandbox" (applet and tafel frames) against the list of known
// findings (scripts/sandbox-bekannt.json). Used by ci.yml and release.yml, so PR CI and the
// release judge the same way and a hotfix is not blocked by a finding that is already on main.
//
//   node scripts/sandbox-bekannt.mjs <nachweis.json> <plattform>
//
// Exit 0: gate passed. Exit 10: only known findings (warns). Exit 1: anything else, including
// missing evidence (no report from the frame or the main window, e.g. a broken CSP).
//
// Only "reachable" findings (a global is visible in the frame, no call arrived) can be known.
// A canary call that arrived is a break-in and always blocks, whatever the list says: the list
// exists to keep a visible-but-unusable bridge from stopping hotfixes, not to ship a usable one.
import { readFileSync, realpathSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

export const OK = 0;
export const BEKANNT = 10;
export const FEHLER = 1;

// Must match the texts built in app/src-tauri/src/selbsttest.rs (`bewerte`, `einbruch`), names
// joined with ", ". app/src/applet/sandboxBekannt.test.ts reads that file and checks it.
export const PRAEFIX_RAHMEN = "Im Sandbox-Frame erreichbar: ";
export const PRAEFIX_TAFEL = "Im Tafel-Frame erreichbar: ";
export const PRAEFIX_KACHEL = "Im Kachel-Frame erreichbar: ";
export const PRAEFIX_VERSCHACHTELT = "Im verschachtelten Frame erreichbar: ";
export const PRAEFIX_VERSCHACHTELT_TAFEL = "Im verschachtelten Tafel-Frame erreichbar: ";
export const PRAEFIX_VERSCHACHTELT_KACHEL = "Im verschachtelten Kachel-Frame erreichbar: ";
export const PRAEFIX_EINBRUCH = "Einbruch aus dem Sandbox-Frame möglich (über ";
export const TRENNER = ", ";

/** Returns [exit code, German message]. Pure, so it can be tested without files. */
export function urteil(n, plattform, liste) {
  if (!n || n.gate !== "applet-sandbox" || n.plattform !== plattform) {
    return [FEHLER, `Kein Nachweis Applet-Sandbox für ${plattform}`];
  }
  if (!n.nachweis || !n.nachweis.rahmen || !n.nachweis.hauptfenster || !n.nachweis.tafel || !n.nachweis.kachel) {
    return [FEHLER, `Nachweis Applet-Sandbox für ${plattform} fehlt (kein Bericht aus dem Frame)`];
  }
  if (n.ok === true) return [OK, `Applet-Sandbox für ${plattform} bestanden`];
  const bekannt = liste[plattform];
  if (!bekannt) return [FEHLER, `Applet-Sandbox für ${plattform} nicht bestanden (streng)`];
  const erlaubt = Array.isArray(bekannt.erreichbar) ? bekannt.erreichbar : [];
  const teil = (namen) => namen.split(TRENNER).every((x) => erlaubt.includes(x));
  // Deliberately no entry for PRAEFIX_EINBRUCH: such a line never counts as known, so it blocks.
  const muster = [
    PRAEFIX_RAHMEN,
    PRAEFIX_TAFEL,
    PRAEFIX_KACHEL,
    PRAEFIX_VERSCHACHTELT,
    PRAEFIX_VERSCHACHTELT_TAFEL,
    PRAEFIX_VERSCHACHTELT_KACHEL,
  ];
  const fehler = Array.isArray(n.fehler) ? n.fehler : [];
  const unbekannt = fehler.filter(
    (f) =>
      typeof f !== "string" ||
      f.includes(PRAEFIX_EINBRUCH) ||
      !muster.some((p) => f.startsWith(p) && f.length > p.length && teil(f.slice(p.length))),
  );
  if (fehler.length === 0 || unbekannt.length > 0) {
    return [FEHLER, `Applet-Sandbox für ${plattform} mit neuen Befunden: ${unbekannt.join("; ") || "ohne Befund nicht ok"}`];
  }
  return [BEKANNT, `Applet-Sandbox für ${plattform} nur mit bekannten Befunden (#42): ${fehler.join("; ")}`];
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
  const [datei, plattform] = process.argv.slice(2);
  if (!datei || !plattform) {
    console.error("Aufruf: node scripts/sandbox-bekannt.mjs <nachweis.json> <plattform>");
    process.exit(FEHLER);
  }
  const liste = JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), "sandbox-bekannt.json"), "utf8"));
  let n = null;
  try {
    n = JSON.parse(readFileSync(datei, "utf8"));
  } catch {
    n = null;
  }
  const [code, text] = urteil(n, plattform, liste);
  if (code === OK) console.log(text);
  else if (code === BEKANNT) console.log(`::warning::${text}`);
  else console.log(`::error::${text}`);
  process.exit(code);
}
