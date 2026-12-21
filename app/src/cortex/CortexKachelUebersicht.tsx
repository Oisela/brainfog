import { useMemo, useState } from "react";
import type { Whiteboard } from "../../../typen/Whiteboard";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { kaestchenWort } from "./bloecke";
import type { ThemenBlock } from "./fachApi";
import "./cortex.css";

export type CortexKachelArt = "whiteboard" | "thema";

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
  /** Called when the user selects a tile to open the whiteboard or jump to the topic. */
  onAuswahl: (eintrag: CortexKachelEintrag) => void;
}

/** Formats an ISO date prefix (`YYYY-MM-DD…`) as `D. M. YYYY`; returns the raw text otherwise. */
function datumKurz(wert: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(wert.trim());
  return m ? `${Number(m[3])}. ${Number(m[2])}. ${m[1]}` : wert.trim();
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

/** Filters entries case-insensitively by title or effective group name (including fallback). */
export function filtereKacheln(
  eintraege: readonly CortexKachelEintrag[],
  suche: string,
  fallback = "Ohne Gruppe",
): CortexKachelEintrag[] {
  const nadel = suche.trim().toLocaleLowerCase();
  if (!nadel) return [...eintraege];
  return eintraege.filter((e) => {
    const gruppe = e.gruppe.trim() || fallback;
    return e.titel.toLocaleLowerCase().includes(nadel) || gruppe.toLocaleLowerCase().includes(nadel);
  });
}

/** Returns the newest formatted `zuletzt` date across all entries, or `null` if none carry a date. */
export function letzterStand(eintraege: readonly CortexKachelEintrag[]): string | null {
  let neustes = "";
  for (const e of eintraege) {
    const z = e.zuletzt?.trim() ?? "";
    if (z && z > neustes) neustes = z;
  }
  return neustes ? datumKurz(neustes) : null;
}

/** Derives read-only grouped tile entries from existing `ThemenBlock` and `Whiteboard` records. */
export function eintraegeAusBloecken(
  bloecke: readonly ThemenBlock[],
  whiteboards: readonly Whiteboard[] = [],
  sprache: AppSprache = "de",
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
      out.push({
        id: w.id,
        titel: w.titel,
        art: "whiteboard",
        gruppe,
        hinweis: w.ordner || undefined,
        zuletzt: voll?.zuletzt || undefined,
      });
    }
  }

  const restGruppe = bloecke.length > 0 ? t("Weitere Whiteboards", "Other whiteboards") : "Whiteboards";
  for (const w of whiteboards) {
    if (gesehen.has(w.id)) continue;
    out.push({
      id: w.id,
      titel: w.titel,
      art: "whiteboard",
      gruppe: restGruppe,
      zuletzt: w.zuletzt || undefined,
    });
  }
  return out;
}

/**
 * Grouped whiteboard and topic tile overview for a Cortex (#2643).
 * Read-only view over existing data with instant title/group filtering, compact status summary,
 * and direct jump callback.
 */
export function CortexKachelUebersicht({
  cortexTitel,
  eintraege,
  bloecke,
  whiteboards,
  onAuswahl,
}: CortexKachelUebersichtProps) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [suche, setSuche] = useState("");

  const ohneGruppe = t("Ohne Gruppe", "Ungrouped");
  const alle = useMemo(
    () => (eintraege ? [...eintraege] : eintraegeAusBloecken(bloecke ?? [], whiteboards ?? [], sprache)),
    [eintraege, bloecke, whiteboards, sprache],
  );
  const gefiltert = useMemo(() => filtereKacheln(alle, suche, ohneGruppe), [alle, suche, ohneGruppe]);
  const gruppen = useMemo(() => gruppiereKacheln(gefiltert, ohneGruppe), [gefiltert, ohneGruppe]);
  const stand = useMemo(() => letzterStand(alle), [alle]);
  const aktivFilter = suche.trim().length > 0;

  const kachelWort = (n: number) => (n === 1 ? t("Kachel", "tile") : t("Kacheln", "tiles"));
  const anzahlText = aktivFilter
    ? t(`${gefiltert.length} von ${alle.length} ${kachelWort(alle.length)}`, `${gefiltert.length} of ${alle.length} ${kachelWort(alle.length)}`)
    : `${alle.length} ${kachelWort(alle.length)}`;

  const ueberschrift = cortexTitel
    ? t(`Whiteboards & Themen · ${cortexTitel}`, `Whiteboards & Topics · ${cortexTitel}`)
    : t("Whiteboards & Themen", "Whiteboards & Topics");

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
              type="search"
              value={suche}
              onChange={(e) => setSuche(e.target.value)}
              placeholder={t("Titel oder Gruppe filtern …", "Filter by title or group …")}
              aria-label={t("Whiteboards und Themen filtern", "Filter whiteboards and topics")}
              data-testid="cortex-kachel-filter"
            />
            {aktivFilter && (
              <button
                type="button"
                className="klein"
                data-testid="cortex-kachel-filter-reset"
                aria-label={t("Schnellfilter leeren", "Clear quick filter")}
                title={t("Schnellfilter leeren", "Clear quick filter")}
                onClick={() => setSuche("")}
              >
                {t("Zurücksetzen", "Reset")}
              </button>
            )}
          </div>
        )}
      </div>

      {alle.length === 0 ? (
        <p className="klein gedaempft" data-testid="cortex-kachel-leer">
          {t(
            "Noch keine Whiteboards oder Themen-Kacheln in diesem Cortex.",
            "No whiteboards or topic tiles in this Cortex yet.",
          )}
        </p>
      ) : gefiltert.length === 0 ? (
        <div className="cortex-kachel-leerzeile" data-testid="cortex-kachel-keine-treffer">
          <p className="klein gedaempft">
            {t(`Keine Treffer für „${suche.trim()}“.`, `No matches for "${suche.trim()}".`)}
          </p>
          <button
            type="button"
            className="klein"
            data-testid="cortex-kachel-filter-reset-leer"
            aria-label={t("Filter zurücksetzen", "Reset filter")}
            title={t("Filter zurücksetzen", "Reset filter")}
            onClick={() => setSuche("")}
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
                  const zielLabel = t(`${artWort}: ${e.titel} (${g.name}) öffnen`, `Open ${artWort}: ${e.titel} (${g.name})`);
                  const tipp = t(`${artWort} „${e.titel}“ öffnen`, `Open ${artWort} "${e.titel}"`);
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
