/** Maximum length of a single file or folder name segment. */
export const MAX_DATEINAME_LAENGE = 200;

export type DateinameErgebnis = { ok: true; name: string } | { ok: false; fehler: string };

// Windows rejects these device names case-insensitively, even with any extension (e.g. CON.txt, nul.md).
const RESERVIERT_WINDOWS = /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])$/i;
// ASCII control characters (0x00–0x1F and 0x7F).
// eslint-disable-next-line no-control-regex
const STEUERZEICHEN = /[\u0000-\u001f\u007f]/;
// Characters forbidden in Windows file names (path separators are checked separately for clearer messages).
const UNZULAESSIGE_ZEICHEN = /[<>:"|?*]/;
const PFADTRENNER = /[\\/]/;
const RAND_PUNKT_ODER_LEERZEICHEN = /^[\s.]|[\s.]$/;

/**
 * Validates a single file or folder name against Windows, path-traversal and length rules.
 * Returns a short German user-facing error message on failure.
 */
export function pruefeDateiname(roh: string): DateinameErgebnis {
  if (roh.trim().length === 0) {
    return { ok: false, fehler: "Ungültiger Dateiname: Der Name darf nicht leer sein." };
  }
  if (roh === "." || roh === ".." || PFADTRENNER.test(roh)) {
    return {
      ok: false,
      fehler: "Ungültiger Dateiname: Pfadtrenner (/ oder \\) sowie „.“ und „..“ sind nicht erlaubt.",
    };
  }
  if (STEUERZEICHEN.test(roh)) {
    return { ok: false, fehler: "Ungültiger Dateiname: Enthält unzulässige Steuerzeichen." };
  }
  if (RAND_PUNKT_ODER_LEERZEICHEN.test(roh)) {
    return {
      ok: false,
      fehler: "Ungültiger Dateiname: Darf nicht mit Leerzeichen oder Punkt beginnen oder enden.",
    };
  }
  if (UNZULAESSIGE_ZEICHEN.test(roh)) {
    return {
      ok: false,
      fehler: 'Ungültiger Dateiname: Die Zeichen < > : " | ? * sind nicht erlaubt.',
    };
  }
  const basis = roh.split(".")[0].trimEnd();
  if (RESERVIERT_WINDOWS.test(basis)) {
    return {
      ok: false,
      fehler: `Ungültiger Dateiname: „${basis}“ ist unter Windows ein reservierter Systemname.`,
    };
  }
  if (roh.length > MAX_DATEINAME_LAENGE) {
    return {
      ok: false,
      fehler: `Ungültiger Dateiname: Maximal ${MAX_DATEINAME_LAENGE} Zeichen erlaubt.`,
    };
  }
  return { ok: true, name: roh };
}

/**
 * Validates a `/`-separated relative vault path segment by segment.
 */
export function pruefeRelativenPfad(pfad: string): DateinameErgebnis {
  if (pfad.trim().length === 0) {
    return { ok: false, fehler: "Ungültiger Pfad: Der Pfad darf nicht leer sein." };
  }
  if (pfad.includes("\\") || pfad.startsWith("/") || pfad.endsWith("/") || pfad.includes("//")) {
    return {
      ok: false,
      fehler: "Ungültiger Pfad: Führende, abschließende oder doppelte Pfadtrenner und Backslashes sind nicht erlaubt.",
    };
  }
  for (const segment of pfad.split("/")) {
    const res = pruefeDateiname(segment);
    if (!res.ok) return res;
  }
  return { ok: true, name: pfad };
}
