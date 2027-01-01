import type { Datei } from "../../../typen/Datei";
import type { VerweisZiel } from "../api";
import { leseAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { artWort as dateiArtWort } from "../explorer/ArtZeichen";
import { falte, normalisiere } from "../lernen/liste";
import { linkZiel } from "../markdown/link-ziel";

const ART_WORT_DE: Record<string, string> = {
  notiz: "Notiz",
  lektion: "Lektion",
  knoten: "Knoten",
  thema: "Thema",
};

const ART_WORT_EN: Record<string, string> = {
  notiz: "Note",
  lektion: "Lesson",
  knoten: "Node",
  thema: "Topic",
};

export function artWort(art: string, sprache: AppSprache = leseAppSprache()): string {
  return (sprache === "en" ? ART_WORT_EN[art] : ART_WORT_DE[art]) ?? art;
}

const nameVon = (pfad: string) => pfad.slice(pfad.lastIndexOf("/") + 1);
const stammVon = (pfad: string) => nameVon(pfad).replace(/\.md$/i, "");

/** Turns the vault's files into link targets; duplicate names carry their relative path. */
export function dateiVerweisZiele(dateien: readonly Datei[]): VerweisZiel[] {
  const anzahl = new Map<string, number>();
  for (const d of dateien) {
    const k = stammVon(d.pfad).toLowerCase();
    anzahl.set(k, (anzahl.get(k) ?? 0) + 1);
  }
  return dateien.map((d) => {
    const titel = stammVon(d.pfad);
    const link = (anzahl.get(titel.toLowerCase()) ?? 0) > 1 ? d.pfad.replace(/\.md$/i, "") : titel;
    return { id: d.kennung, link, art: d.art ? dateiArtWort(d.art) : "", titel, aussage: null, fach: null, thema: null };
  });
}

/**
 * Where the search of an open `[[` starts in the text before the cursor; `null` without one.
 * A `|` or `]` means the link already has its target, a line break ends it.
 */
export function offenerVerweis(vor: string): number | null {
  const anfang = vor.lastIndexOf("[[");
  if (anfang < 0) return null;
  return /[\]|\n]/.test(vor.slice(anfang + 2)) ? null : anfang + 2;
}

/**
 * 0 for the start of the title, 1 for the start of a word, 2 anywhere; `null` for no match. Both
 * already through `normalisiere`; "ue" for "ü" counts as in `enthaelt`.
 */
export function stellenRang(titel: string, suche: string): number | null {
  for (const [t, s] of [[titel, suche], [falte(titel), falte(suche)]]) {
    const i = t.indexOf(s);
    if (i === 0) return 0;
    if (i > 0) return /[\s\-(/]/.test(t[i - 1]) ? 1 : 2;
  }
  return null;
}

/** The targets for what was typed after `[[`, best first; the note itself is left out. */
export function vorschlaege(
  ziele: readonly VerweisZiel[],
  suche: string,
  eigeneId: string,
  max = 40,
): VerweisZiel[] {
  const gesucht = normalisiere(suche.trim());
  const treffer: { ziel: VerweisZiel; rang: number }[] = [];
  for (const ziel of ziele) {
    // A link to a topic still opens, it is just not suggested.
    if (ziel.id === eigeneId || ziel.art === "thema") continue;
    const r = stellenRang(normalisiere(ziel.titel), gesucht);
    if (r !== null) treffer.push({ ziel, rang: r });
  }
  // Sort keeps the order of the core (by title) within one rank.
  return treffer
    .sort((a, b) => a.rang - b.rang)
    .slice(0, max)
    .map((t) => t.ziel);
}

/**
 * The link as it goes into the text: `[[<id>-<slug>|Titel]]`, or `[[link]]` when title and link
 * match (plain files in the Explorer). A title must not break the form.
 */
export function verweisText(ziel: Pick<VerweisZiel, "link" | "titel">): string {
  const titel = ziel.titel.replace(/[\]|[\s]+/g, " ").trim();
  return titel && titel !== ziel.link ? `[[${ziel.link}|${titel}]]` : `[[${ziel.link}]]`;
}

/** The target of a link in any of its forms; IDs in the text may be in lower case. */
export function zielVon(ziele: readonly VerweisZiel[], id: string): VerweisZiel | undefined {
  const gesucht = (linkZiel(id) ?? id.trim()).toUpperCase();
  return ziele.find((z) => z.id.toUpperCase() === gesucht);
}
