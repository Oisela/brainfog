// A ULID: Crockford's Base32 without I, L, O and U, and the first character only holds three bits.
const ID = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/i;

/**
 * The object a link points at, in upper case; `inhalt` is what stands between `[[` and `]]`. The
 * same rule as `link_ziel` in `crates/lern-core/src/notizen.rs`, both are held to
 * `docs/format/link-ziele.json`: `<id>|Titel` and `<id>-<slug>|Titel`, each also with a path in
 * front. The ID is the first 26 characters of the last path part. `null` for anything else.
 */
export function linkZiel(inhalt: string): string | null {
  const ziel = inhalt.split("|")[0].trim();
  const teil = ziel.slice(ziel.lastIndexOf("/") + 1);
  const id = teil.slice(0, 26);
  // A word that merely starts like an ID goes on after it.
  if (!ID.test(id) || /^[\p{L}\p{N}]/u.test(teil.slice(26))) return null;
  return id.toUpperCase();
}
