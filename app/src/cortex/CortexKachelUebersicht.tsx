import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { enthaelt, normalisiere } from "../lernen/liste";
import { kaestchenWort } from "./bloecke";
import type { ThemenBlock } from "./fachApi";
import "./cortex.css";

/** Debounce interval (ms) for the Cortex tile search input. */
export const SUCHE_ENTPRELL_MS = 180;

export type CortexKachelArt = "whiteboard" | "thema";
export type CortexKachelSortierung = "zuletzt" | "name" | "anzahl";

export interface CortexKachelEintrag {
  id: string;
  titel: string;
  art: CortexKachelArt;
  /** Group name, e.g. chapter title or category. Blank values fall back to "Ohne Gruppe". */
  gruppe: string;
  /** Optional short status/context hint shown under the title. */
  hinweis?: string;
  /** Optional ISO timestamp or date string of the last activity. */
  zuletzt?: string;
  /** Optional read-only preview labels (e.g. tile types or titles inside a whiteboard). */
  vorschau?: readonly string[];
  /** Optional total tile count for sorting and `+N` overflow calculation. */
  kachelAnzahl?: number;
}

export interface CortexKachelGruppe {
  name: string;
  eintraege: CortexKachelEintrag[];
}

export interface CortexKachelUebersichtProps {
  /** Optional name of the current Cortex/subject for heading and ARIA label. */
  cortexTitel?: string;
  /** Pre-built entries (whiteboards and topic tiles). */
  eintraege?: readonly CortexKachelEintrag[];
  /** Optional read-only core blocks (`ThemenBlock[]`) to derive entries from. */
  bloecke?: readonly ThemenBlock[];
  /** Optional read-only whiteboard list (`Whiteboard[]`) to enrich timestamps or standalone boards. */
  whiteboards?: readonly Whiteboard[];
  /** Optional read-only preview labels keyed by entry ID when deriving from `bloecke`/`whiteboards`. */
  vorschauNachId?: Readonly<Record<string, readonly string[]>>;
  /** Called when the user selects a tile to open the whiteboard or jump to the topic. */
  onAuswahl: (eintrag: CortexKachelEintrag) => void;
}

/** Formats an ISO date prefix (`YYYY-MM-DD…`) as `D. M. YYYY`; returns the raw text otherwise. */
function datumKurz(wert: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(wert.trim());
  return m ? `${Number(m[3])}. ${Number(m[2])}. ${m[1]}` : wert.trim();
}

function vergleicheDatumAb(a?: string, b?: string): number {
  const za = a?.trim() ?? "";
  const zb = b?.trim() ?? "";
  if (za === zb) return 0;
  if (!za) return 1;
  if (!zb) return -1;
  return zb.localeCompare(za);
}

function vergleicheName(a: string, b: string, sprache: AppSprache): number {
  return a.localeCompare(b, sprache, { sensitivity: "base", numeric: true });
}

function neuestesDatum(eintraege: readonly CortexKachelEintrag[]): string {
  let neustes = "";
  for (const e of eintraege) {
    const z = e.zuletzt?.trim() ?? "";
    if (z && z > neustes) neustes = z;
  }
  return neustes;
}

function kachelMenge(e: CortexKachelEintrag): number {
  return e.kachelAnzahl ?? e.vorschau?.length ?? 0;
}

/** Groups entries stably by trimmed group name, falling back to `fallback` for blank names. */
export function gruppiereKacheln(
  eintraege: readonly CortexKachelEintrag[],
  fallback = "Ohne Gruppe",
): CortexKachelGruppe[] {
  const map = new Map<string, CortexKachelEintrag[]>();
  for (const e of eintraege) {
    const name = e.gruppe.trim() || fallback;
    const liste = map.get(name);
    if (liste) liste.push(e);
    else map.set(name, [e]);
  }
  return [...map.entries()].map(([name, liste]) => ({ name, eintraege: liste }));
}

/** Filters entries case-, umlaut- and ß-insensitively by title or effective group name (including fallback). */
export function filtereKacheln(
  eintraege: readonly CortexKachelEintrag[],
  suche: string,
  fallback = "Ohne Gruppe",
): CortexKachelEintrag[] {
  const nadel = normalisiere(suche.trim());
  if (!nadel) return [...eintraege];
  return eintraege.filter((e) => {
    const gruppe = e.gruppe.trim() || fallback;
    return enthaelt(normalisiere(e.titel), nadel) || enthaelt(normalisiere(gruppe), nadel);
  });
}

/** Sorts groups and their entries deterministically for the chosen sort mode with stable tie-breakers. */
export function sortiereGruppen(
  gruppen: readonly CortexKachelGruppe[],
  sortierung: CortexKachelSortierung,
  sprache: AppSprache = "de",
): CortexKachelGruppe[] {
  const sortierte = gruppen.map((g) => {
    const eintraege = [...g.eintraege].sort((a, b) => {
      if (sortierung === "name") return vergleicheName(a.titel, b.titel, sprache);
      if (sortierung === "anzahl") {
        return (
          kachelMenge(b) - kachelMenge(a) ||
          vergleicheDatumAb(a.zuletzt, b.zuletzt) ||
          vergleicheName(a.titel, b.titel, sprache)
        );
      }
      return vergleicheDatumAb(a.zuletzt, b.zuletzt);
    });
    return { name: g.name, eintraege };
  });

  return sortierte.sort((a, b) => {
    if (sortierung === "name") return vergleicheName(a.name, b.name, sprache);
    if (sortierung === "anzahl") {
      return (
        b.eintraege.length - a.eintraege.length ||
        vergleicheDatumAb(neuestesDatum(a.eintraege), neuestesDatum(b.eintraege)) ||
        vergleicheName(a.name, b.name, sprache)
      );
    }
    return vergleicheDatumAb(neuestesDatum(a.eintraege), neuestesDatum(b.eintraege));
  });
}

/** Returns at most `max` trimmed preview labels plus the overflow count (`+N`). */
export function kachelVorschauTeile(
  vorschau?: readonly string[],
  gesamt?: number,
  max = 3,
): { sichtbar: string[]; rest: number } {
  const bereinigt = (vorschau ?? []).map((s) => s.trim()).filter(Boolean);
  const sichtbar = bereinigt.slice(0, max);
  const total = Math.max(bereinigt.length, gesamt ?? 0);
  return { sichtbar, rest: Math.max(0, total - sichtbar.length) };
}

/** Returns the newest formatted `zuletzt` date across all entries, or `null` if none carry a date. */
export function letzterStand(eintraege: readonly CortexKachelEintrag[]): string | null {
  const neustes = neuestesDatum(eintraege);
  return neustes ? datumKurz(neustes) : null;
}

/** Derives read-only grouped tile entries from existing `ThemenBlock` and `Whiteboard` records. */
export function eintraegeAusBloecken(
  bloecke: readonly ThemenBlock[],
  whiteboards: readonly Whiteboard[] = [],
  sprache: AppSprache = "de",
  vorschauNachId?: Readonly<Record<string, readonly string[]>>,
): CortexKachelEintrag[] {
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const wbNachId = new Map(whiteboards.map((w) => [w.id, w]));
  const gesehen = new Set<string>();
  const out: CortexKachelEintrag[] = [];

  for (const b of bloecke) {
    const kap = b.kapitel_titel?.trim();
    const gruppe =
      b.kapitel !== null && kap
        ? `${b.kapitel} · ${kap}`
        : kap || (b.kapitel !== null ? t(`Kapitel ${b.kapitel}`, `Chapter ${b.kapitel}`) : t("Allgemein", "General"));
    out.push({
      id: b.id,
      titel: b.titel,
      art: "thema",
      gruppe,
      hinweis: kaestchenWort(b.kaestchen, sprache),
    });
    for (const w of b.whiteboards) {
      gesehen.add(w.id);
      const voll = wbNachId.get(w.id);
      const vorschau = vorschauNachId?.[w.id];
      out.push({
        id: w.id,
        titel: w.titel,
        art: "whiteboard",
        gruppe,
        hinweis: w.ordner || undefined,
        zuletzt: voll?.zuletzt || undefined,
        ...(vorschau && vorschau.length > 0 ? { vorschau } : {}),
      });
    }
  }

  const restGruppe = bloecke.length > 0 ? t("Weitere Whiteboards", "Other whiteboards") : "Whiteboards";
  for (const w of whiteboards) {
    if (gesehen.has(w.id)) continue;
    const vorschau = vorschauNachId?.[w.id];
    out.push({
      id: w.id,
      titel: w.titel,
      art: "whiteboard",
      gruppe: restGruppe,
      zuletzt: w.zuletzt || undefined,
      ...(vorschau && vorschau.length > 0 ? { vorschau } : {}),
    });
  }
  return out;
}

/** Moves focus across sibling buttons with Arrow/Home/End keys and activates on Enter/Space. */
function behandleLeistenTaste(e: KeyboardEvent<HTMLButtonElement>, onAktiv: () => void) {
  if (e.key === "Enter" || e.key === " ") {
    e.preventDefault();
    onAktiv();
    return;
  }
  const liste = [...(e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>("button") ?? [])];
  if (liste.length === 0) return;
  const idx = liste.indexOf(e.currentTarget);
  if (idx < 0) return;
  let ziel: number | null = null;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") ziel = (idx + 1) % liste.length;
  else if (e.key === "ArrowLeft" || e.key === "ArrowUp") ziel = (idx - 1 + liste.length) % liste.length;
  else if (e.key === "Home") ziel = 0;
  else if (e.key === "End") ziel = liste.length - 1;
  if (ziel !== null) {
    e.preventDefault();
    liste[ziel].focus();
  }
}

/**
 * Grouped whiteboard and topic tile overview for a Cortex (#2643, #2655).
 * Read-only view over existing data with group filter chips, 3-mode sorting,
 * instant title/group filtering, compact tile previews, and direct jump callback.
 */
export function CortexKachelUebersicht({
  cortexTitel,
  eintraege,
  bloecke,
  whiteboards,
  vorschauNachId,
  onAuswahl,
}: CortexKachelUebersichtProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [suche, setSuche] = useState("");
  const [sucheAktiv, setSucheAktiv] = useState("");
  const [aktiveGruppe, setAktiveGruppe] = useState<string | null>(null);
  const [sortierung, setSortierung] = useState<CortexKachelSortierung>("zuletzt");
  const sucheRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (suche.trim() === "") {
      setSucheAktiv("");
      return;
    }
    const timer = window.setTimeout(() => setSucheAktiv(suche), SUCHE_ENTPRELL_MS);
    return () => window.clearTimeout(timer);
  }, [suche]);

  const ohneGruppe = t("Ohne Gruppe", "Ungrouped");
  const alle = useMemo(
    () =>
      eintraege
        ? [...eintraege]
        : eintraegeAusBloecken(bloecke ?? [], whiteboards ?? [], sprache, vorschauNachId),
    [eintraege, bloecke, whiteboards, sprache, vorschauNachId],
  );
  const alleGruppen = useMemo(() => gruppiereKacheln(alle, ohneGruppe), [alle, ohneGruppe]);
  const effektiveGruppe = useMemo(
    () => (aktiveGruppe && alleGruppen.some((g) => g.name === aktiveGruppe) ? aktiveGruppe : null),
    [aktiveGruppe, alleGruppen],
  );

  const gefiltert = useMemo(() => {
    const nachGruppe = effektiveGruppe
      ? alle.filter((e) => (e.gruppe.trim() || ohneGruppe) === effektiveGruppe)
      : alle;
    return filtereKacheln(nachGruppe, sucheAktiv, ohneGruppe);
  }, [alle, effektiveGruppe, sucheAktiv, ohneGruppe]);

  const gruppen = useMemo(
    () => sortiereGruppen(gruppiereKacheln(gefiltert, ohneGruppe), sortierung, sprache),
    [gefiltert, ohneGruppe, sortierung, sprache],
  );
  const stand = useMemo(() => letzterStand(alle), [alle]);
  const aktivFilter = suche.trim().length > 0 || sucheAktiv.trim().length > 0 || effektiveGruppe !== null;
  const ergebnisGefiltert = sucheAktiv.trim().length > 0 || effektiveGruppe !== null;

  const filterZuruecksetzen = () => {
    setSuche("");
    setSucheAktiv("");
    setAktiveGruppe(null);
    // Keep focus on the search field instead of dropping it to body when the reset button unmounts.
    sucheRef.current?.focus();
  };

  const onSucheTaste = (e: KeyboardEvent<HTMLInputElement>) => {
    // The input method keeps the key (no preventDefault), but its Escape must not close anything around the field.
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
      if (e.key === "Escape") e.stopPropagation();
      return;
    }
    if (e.key === "Escape" && suche.length > 0) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      setSuche("");
      setSucheAktiv("");
    }
  };

  const kachelWort = (n: number) => (n === 1 ? t("Kachel", "tile") : t("Kacheln", "tiles"));
  const anzahlText = ergebnisGefiltert
    ? t(
        `${gefiltert.length} von ${alle.length} ${kachelWort(alle.length)}`,
        `${gefiltert.length} of ${alle.length} ${kachelWort(alle.length)}`,
      )
    : `${alle.length} ${kachelWort(alle.length)}`;

  const ueberschrift = cortexTitel
    ? t(`Whiteboards & Themen · ${cortexTitel}`, `Whiteboards & Topics · ${cortexTitel}`)
    : t("Whiteboards & Themen", "Whiteboards & Topics");

  const sortierOptionen = useMemo<Array<{ id: CortexKachelSortierung; kurz: string; tipp: string }>>(
    () => [
      {
        id: "zuletzt",
        kurz: uebersetze(sprache, "Zuletzt", "Recent"),
        tipp: uebersetze(sprache, "Nach zuletzt geändert sortieren", "Sort by last updated"),
      },
      {
        id: "name",
        kurz: uebersetze(sprache, "Name A–Z", "Name A–Z"),
        tipp: uebersetze(sprache, "Alphabetisch nach Name A–Z sortieren", "Sort alphabetically by name A–Z"),
      },
      {
        id: "anzahl",
        kurz: uebersetze(sprache, "Kachelanzahl", "Tile count"),
        tipp: uebersetze(sprache, "Nach Kachelanzahl sortieren", "Sort by tile count"),
      },
    ],
    [sprache],
  );

  const leerFilterText = (() => {
    const q = sucheAktiv.trim();
    if (q && effektiveGruppe) {
      return t(
        `Keine Treffer für „${q}“ in „${effektiveGruppe}“.`,
        `No matches for "${q}" in "${effektiveGruppe}".`,
      );
    }
    if (q) return t(`Keine Treffer für „${q}“.`, `No matches for "${q}".`);
    return t(`Keine Kacheln in „${effektiveGruppe ?? ""}“.`, `No tiles in "${effektiveGruppe ?? ""}".`);
  })();

  return (
    <section className="cortex-kachel-uebersicht" aria-label={ueberschrift} data-testid="cortex-kachel-uebersicht">
      <div className="cortex-kachel-kopf">
        <div className="cortex-kachel-titelzeile">
          <h3>{ueberschrift}</h3>
          <span className="klein gedaempft" data-testid="cortex-kachel-status">
            {anzahlText}
            {stand ? ` · ${t("Letzter Stand", "Last updated")}: ${stand}` : ""}
          </span>
        </div>
        {alle.length > 0 && (
          <div className="cortex-kachel-filter">
            <input
              ref={sucheRef}
              type="search"
              value={suche}
              onChange={(e) => setSuche(e.target.value)}
              onKeyDown={onSucheTaste}
              placeholder={t("Titel oder Gruppe filtern …", "Filter by title or group …")}
              aria-label={t("Whiteboards und Themen filtern", "Filter whiteboards and topics")}
              data-testid="cortex-kachel-filter"
            />
            {aktivFilter && (
              <button
                type="button"
                className="klein"
                data-testid="cortex-kachel-filter-reset"
                aria-label={t("Filter zurücksetzen", "Reset filter")}
                title={t("Filter zurücksetzen", "Reset filter")}
                onClick={filterZuruecksetzen}
              >
                {t("Zurücksetzen", "Reset")}
              </button>
            )}
          </div>
        )}
      </div>

      {alle.length > 0 && (
        <div className="cortex-kachel-werkzeuge">
          <div
            className="cortex-kachel-chips"
            role="group"
            aria-label={t("Nach Gruppe filtern", "Filter by group")}
            data-testid="cortex-kachel-chips"
          >
            <button
              type="button"
              className="cortex-kachel-chip"
              aria-pressed={effektiveGruppe === null}
              data-testid="cortex-kachel-chip-alle"
              aria-label={t(`Alle Gruppen anzeigen (${alle.length})`, `Show all groups (${alle.length})`)}
              title={t("Alle Gruppen anzeigen", "Show all groups")}
              onClick={() => setAktiveGruppe(null)}
              onKeyDown={(ev) => behandleLeistenTaste(ev, () => setAktiveGruppe(null))}
            >
              <span>{t("Alle", "All")}</span>
              <span className="cortex-kachel-chip-zahl">{alle.length}</span>
            </button>
            {alleGruppen.map((g, idx) => {
              const aktiv = effektiveGruppe === g.name;
              const umschalten = () => setAktiveGruppe((bisher) => (bisher === g.name ? null : g.name));
              return (
                <button
                  key={g.name}
                  type="button"
                  className="cortex-kachel-chip"
                  aria-pressed={aktiv}
                  data-testid={`cortex-kachel-chip-${idx}`}
                  data-gruppe={g.name}
                  aria-label={t(
                    `Gruppe „${g.name}“ filtern (${g.eintraege.length})`,
                    `Filter group "${g.name}" (${g.eintraege.length})`,
                  )}
                  title={t(`Nur Gruppe „${g.name}“ anzeigen`, `Show only group "${g.name}"`)}
                  onClick={umschalten}
                  onKeyDown={(ev) => behandleLeistenTaste(ev, umschalten)}
                >
                  <span>{g.name}</span>
                  <span className="cortex-kachel-chip-zahl">{g.eintraege.length}</span>
                </button>
              );
            })}
          </div>

          <div
            className="auswahl cortex-kachel-sortierung"
            role="group"
            aria-label={t("Sortierung", "Sort order")}
            data-testid="cortex-kachel-sortierung"
          >
            {sortierOptionen.map((opt) => (
              <button
                key={opt.id}
                type="button"
                aria-pressed={sortierung === opt.id}
                data-testid={`cortex-kachel-sort-${opt.id}`}
                aria-label={opt.tipp}
                title={opt.tipp}
                onClick={() => setSortierung(opt.id)}
                onKeyDown={(ev) => behandleLeistenTaste(ev, () => setSortierung(opt.id))}
              >
                {opt.kurz}
              </button>
            ))}
          </div>
        </div>
      )}

      {alle.length === 0 ? (
        <p className="klein gedaempft" data-testid="cortex-kachel-leer">
          {t(
            "Noch keine Whiteboards oder Themen-Kacheln in diesem Cortex.",
            "No whiteboards or topic tiles in this Cortex yet.",
          )}
        </p>
      ) : gefiltert.length === 0 ? (
        <div
          className="cortex-kachel-leerzeile"
          role="status"
          aria-live="polite"
          data-testid="cortex-kachel-keine-treffer"
        >
          <p className="klein gedaempft">{leerFilterText}</p>
          <button
            type="button"
            className="klein"
            data-testid="cortex-kachel-filter-reset-leer"
            aria-label={t("Filter zurücksetzen", "Reset filter")}
            title={t("Filter zurücksetzen", "Reset filter")}
            onClick={filterZuruecksetzen}
          >
            {t("Filter zurücksetzen", "Reset filter")}
          </button>
        </div>
      ) : (
        <div className="cortex-kachel-gruppen">
          {gruppen.map((g) => (
            <section
              key={g.name}
              className="cortex-kachel-gruppe"
              aria-label={g.name}
              data-testid="cortex-kachel-gruppe"
            >
              <header className="cortex-kachel-gruppe-kopf">
                <h4>{g.name}</h4>
                <span className="klein gedaempft">{g.eintraege.length}</span>
              </header>
              <div className="cortex-kachel-netz">
                {g.eintraege.map((e) => {
                  const artWort = e.art === "whiteboard" ? "Whiteboard" : t("Thema", "Topic");
                  const zielLabel = t(
                    `${artWort}: ${e.titel} (${g.name}) öffnen`,
                    `Open ${artWort}: ${e.titel} (${g.name})`,
                  );
                  const tipp = t(`${artWort} „${e.titel}“ öffnen`, `Open ${artWort} "${e.titel}"`);
                  const vorschau = kachelVorschauTeile(e.vorschau, e.kachelAnzahl);
                  return (
                    <button
                      key={`${e.art}-${e.id}`}
                      type="button"
                      className="cortex-kachel"
                      data-testid={`cortex-kachel-${e.id}`}
                      aria-label={zielLabel}
                      title={tipp}
                      onClick={() => onAuswahl(e)}
                    >
                      <span className="chip cortex-kachel-art">{artWort}</span>
                      <strong className="cortex-kachel-titel">{e.titel}</strong>
                      {(e.hinweis || e.zuletzt) && (
                        <span className="klein gedaempft cortex-kachel-meta">
                          {[e.hinweis, e.zuletzt ? datumKurz(e.zuletzt) : null].filter(Boolean).join(" · ")}
                        </span>
                      )}
                      {(vorschau.sichtbar.length > 0 || vorschau.rest > 0) && (
                        <span
                          className="cortex-kachel-vorschau"
                          data-testid={`cortex-kachel-vorschau-${e.id}`}
                        >
                          {vorschau.sichtbar.map((punkt, i) => (
                            <span key={`${i}-${punkt}`} className="chip cortex-kachel-vorschau-chip">
                              {punkt}
                            </span>
                          ))}
                          {vorschau.rest > 0 && (
                            <span
                              className="chip cortex-kachel-vorschau-rest"
                              data-testid={`cortex-kachel-vorschau-rest-${e.id}`}
                            >
                              +{vorschau.rest}
                            </span>
                          )}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      )}
    </section>
  );
}
