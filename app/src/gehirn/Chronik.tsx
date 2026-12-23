import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ChronikArt } from "../../../typen/ChronikArt";
import type { ChronikEintrag } from "../../../typen/ChronikEintrag";
import type { ChronikZiel } from "../../../typen/ChronikZiel";
import { gehirnChronik } from "../api";
import { ansichtCache } from "../layout/ansichtCache";
import { VaultContext } from "../vault";
import { chronikSatz, nachTagen, tagTitel, tagVonZeit, uhrzeit } from "./chronik-text";

type ChronikFilter = "alle" | ChronikArt;

const ARTEN: Record<ChronikArt, string> = {
  lektion: "Lektion",
  aufgabe: "Aufgabe",
  tutor: "Tutor",
  karten: "Karten",
  probe: "Probeprüfung",
  notiz: "Notiz",
  bruecke: "Brücke",
  bestaetigt: "Bestätigt",
};

const ART_REIHENFOLGE = Object.keys(ARTEN) as ChronikArt[];

function artLabel(wert: ChronikFilter): string {
  return wert === "alle" ? "Alle" : ARTEN[wert];
}

function zielText(z: ChronikZiel): string {
  switch (z.art) {
    case "fach":
      return `${z.fach} ${z.thema ?? ""}`;
    case "lektion":
      return z.titel;
    case "knoten":
    case "notiz":
      return z.id;
    default:
      return "";
  }
}

function passtZurSuche(e: ChronikEintrag, q: string, jetzt: Date): boolean {
  return (
    e.titel.toLowerCase().includes(q) ||
    chronikSatz(e).toLowerCase().includes(q) ||
    artLabel(e.art).toLowerCase().includes(q) ||
    e.art.toLowerCase().includes(q) ||
    (e.wer?.toLowerCase().includes(q) ?? false) ||
    (e.aktion?.toLowerCase().includes(q) ?? false) ||
    zielText(e.ziel).toLowerCase().includes(q) ||
    tagTitel(tagVonZeit(e.t), jetzt).toLowerCase().includes(q)
  );
}

function Zeile({ e, onZiel }: { e: ChronikEintrag; onZiel: (z: ChronikZiel) => void }) {
  const satz = chronikSatz(e);
  const inhalt = (
    <>
      <span className="chronik-zeit klein gedaempft">{uhrzeit(e.t)}</span>
      <span className="chronik-satz">{satz}</span>
      {e.titel && <span className="chronik-titel klein gedaempft">{e.titel}</span>}
    </>
  );
  return (
    <li>
      {e.ziel.art === "keins" ? (
        <div className="chronik-zeile">{inhalt}</div>
      ) : (
        <button type="button" className="chronik-zeile" onClick={() => onZiel(e.ziel)}>
          {inhalt}
        </button>
      )}
    </li>
  );
}

/**
 * "Was ist passiert": what was done, renewed or added lately. Read anew each time it opens, and
 * everything on it comes from what the vault holds anyway.
 */
export function Chronik({ onZiel, jetzt = new Date() }: { onZiel: (z: ChronikZiel) => void; jetzt?: Date }) {
  const vaultRoot = useContext(VaultContext)?.vault.root ?? "";
  const cacheKey = `gehirn-chronik:${vaultRoot}`;
  const [liste, setListe] = useState<ChronikEintrag[] | null>(() => ansichtCache.lies<ChronikEintrag[]>(cacheKey) ?? null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [artFilter, setArtFilter] = useState<ChronikFilter>("alle");
  const [suche, setSuche] = useState("");
  const letzterKey = useRef(cacheKey);
  const sucheRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let aktuell = true;
    const gecacht = ansichtCache.lies<ChronikEintrag[]>(cacheKey) ?? null;
    if (letzterKey.current !== cacheKey) {
      letzterKey.current = cacheKey;
      setListe(gecacht);
      setArtFilter("alle");
      setSuche("");
    }
    setFehler(null);
    const hatStartDaten = gecacht !== null;
    gehirnChronik().then(
      (l) => {
        if (!aktuell) return;
        const { wert } = ansichtCache.speichere(cacheKey, l);
        setListe((alt) => (alt === wert ? alt : wert));
      },
      (e) => {
        if (aktuell && !hatStartDaten) setFehler(String(e));
      },
    );
    return () => {
      aktuell = false;
    };
  }, [cacheKey]);

  const eintraege = liste ?? [];
  const q = suche.trim().toLowerCase();
  const suchTreffer = useMemo(
    () => (q ? eintraege.filter((e) => passtZurSuche(e, q, jetzt)) : eintraege),
    [eintraege, q, jetzt],
  );
  const filterOptionen = useMemo<ChronikFilter[]>(() => {
    const vorhanden = new Set(eintraege.map((e) => e.art));
    return ["alle", ...ART_REIHENFOLGE.filter((a) => vorhanden.has(a) || artFilter === a)];
  }, [eintraege, artFilter]);
  const zaehler = useMemo(() => {
    const z: Record<string, number> = { alle: suchTreffer.length };
    for (const e of suchTreffer) z[e.art] = (z[e.art] ?? 0) + 1;
    return z;
  }, [suchTreffer]);
  const gefiltert = useMemo(
    () => (artFilter === "alle" ? suchTreffer : suchTreffer.filter((e) => e.art === artFilter)),
    [suchTreffer, artFilter],
  );
  const tage = useMemo(() => nachTagen(gefiltert), [gefiltert]);

  const sucheTrim = suche.trim();
  const leerMeldung = sucheTrim
    ? artFilter === "alle"
      ? `Keine Treffer für „${sucheTrim}“.`
      : `Keine Treffer für „${sucheTrim}“ in ${artLabel(artFilter)}.`
    : `Keine Treffer für „${artLabel(artFilter)}“.`;

  return (
    <div className="gehirn-flaeche chronik" data-testid="gehirn-chronik">
      <div className="chronik-innen">
        <h2>Was ist passiert</h2>
        {fehler && <p className="fehler">{fehler}</p>}
        {!liste && !fehler && <p className="gedaempft">Wird gelesen …</p>}
        {liste?.length === 0 && <p className="gedaempft">Noch ist nichts passiert. Sobald du lernst, steht es hier.</p>}
        {liste && liste.length > 0 && (
          <>
            <div className="chronik-filter" data-testid="chronik-filter">
              <div className="auswahl chronik-filter-wahl" role="group" aria-label="Chronik nach Art filtern">
                {filterOptionen.map((wert) => (
                  <button
                    key={wert}
                    type="button"
                    aria-pressed={artFilter === wert}
                    data-testid={`chronik-filter-${wert}`}
                    onClick={() => setArtFilter(wert)}
                  >
                    <span>{artLabel(wert)}</span>
                    <span className="chronik-filter-zahl">{zaehler[wert] ?? 0}</span>
                  </button>
                ))}
              </div>
              <div className="chronik-suche-feld">
                <input
                  ref={sucheRef}
                  type="search"
                  className="chronik-suche"
                  data-testid="chronik-suche"
                  aria-label="Chronik durchsuchen"
                  placeholder="Suchen …"
                  autoComplete="off"
                  value={suche}
                  onChange={(ev) => setSuche(ev.target.value)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Escape" && suche) {
                      ev.preventDefault();
                      ev.stopPropagation();
                      ev.nativeEvent.stopPropagation();
                      setSuche("");
                    }
                  }}
                />
                {suche && (
                  <button
                    type="button"
                    className="chronik-suche-leeren"
                    data-testid="chronik-suche-leeren"
                    aria-label="Suche leeren"
                    title="Suche leeren"
                    onClick={() => {
                      setSuche("");
                      sucheRef.current?.focus();
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            </div>

            {gefiltert.length === 0 ? (
              <div className="chronik-leer" data-testid="chronik-leer" role="status">
                <p>{leerMeldung}</p>
                <button
                  type="button"
                  data-testid="chronik-filter-reset"
                  onClick={() => {
                    setArtFilter("alle");
                    setSuche("");
                  }}
                >
                  Filter zurücksetzen
                </button>
              </div>
            ) : (
              tage.map((t) => (
                <section key={t.tag} className="chronik-tag" aria-label={tagTitel(t.tag, jetzt)}>
                  <h3 className="etikett">{tagTitel(t.tag, jetzt)}</h3>
                  <ul className="chronik-liste">
                    {t.eintraege.map((e, i) => (
                      <Zeile key={`${e.t}-${e.art}-${i}`} e={e} onZiel={onZiel} />
                    ))}
                  </ul>
                </section>
              ))
            )}
          </>
        )}
      </div>
    </div>
  );
}
