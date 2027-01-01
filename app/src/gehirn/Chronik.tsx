import { useContext, useEffect, useMemo, useRef, useState } from "react";
import type { ChronikArt } from "../../../typen/ChronikArt";
import type { ChronikEintrag } from "../../../typen/ChronikEintrag";
import type { ChronikZiel } from "../../../typen/ChronikZiel";
import { gehirnChronik } from "../api";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { appLocale, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { ansichtCache } from "../layout/ansichtCache";
import { enthaelt, normalisiere } from "../lernen/liste";
import { VaultContext } from "../vault";
import { chronikSatz, nachTagen, tagTitel, tagVonZeit, uhrzeit } from "./chronik-text";

type ChronikFilter = "alle" | ChronikArt;

const ARTEN: Record<ChronikArt, { de: string; en: string }> = {
  lektion: { de: "Lektion", en: "Lesson" },
  aufgabe: { de: "Aufgabe", en: "Exercise" },
  tutor: { de: "Tutor", en: "Tutor" },
  karten: { de: "Karten", en: "Cards" },
  probe: { de: "Probeprüfung", en: "Mock exam" },
  notiz: { de: "Notiz", en: "Note" },
  bruecke: { de: "Brücke", en: "Bridge" },
  bestaetigt: { de: "Bestätigt", en: "Confirmed" },
};

const ART_REIHENFOLGE = Object.keys(ARTEN) as ChronikArt[];

function artLabel(wert: ChronikFilter, sprache: AppSprache): string {
  return wert === "alle" ? uebersetze(sprache, "Alle", "All") : uebersetze(sprache, ARTEN[wert].de, ARTEN[wert].en);
}

function chronikSatzLokal(e: ChronikEintrag, sprache: AppSprache): string {
  if (sprache !== "en") return chronikSatz(e);
  switch (e.art) {
    case "lektion":
      return "Lesson studied";
    case "aufgabe":
      return "Exercise solved";
    case "tutor":
      return "Studied with tutor";
    case "karten":
      return e.anzahl === 1 ? "1 card reviewed" : `${e.anzahl} cards reviewed`;
    case "probe":
      return e.aktion === "abgegeben" ? "Mock exam submitted" : "Mock exam started";
    case "notiz":
      return "New note";
    case "bruecke": {
      const was = e.aktion === "neu" ? "added" : e.aktion === "geantwortet" ? "replied" : "updated";
      const wer = e.wer ? ` (${e.wer})` : "";
      return `Via bridge ${e.anzahl === 1 ? "" : `${e.anzahl} `}${was}${wer}`;
    }
    case "bestaetigt":
      return "Proposal confirmed";
  }
}

function tagTitelLokal(tag: string, jetzt: Date, sprache: AppSprache): string {
  const de = tagTitel(tag, jetzt);
  if (sprache !== "en") return de;
  if (de === "Heute") return "Today";
  if (de === "Gestern") return "Yesterday";
  const [j, m, t] = tag.split("-").map(Number);
  if (j && m && t) {
    return new Intl.DateTimeFormat(appLocale("en"), { month: "short", day: "numeric", year: "numeric" }).format(
      new Date(j, m - 1, t),
    );
  }
  return de;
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

function passtZurSuche(e: ChronikEintrag, q: string, jetzt: Date, sprache: AppSprache): boolean {
  return [
    e.titel,
    chronikSatzLokal(e, sprache),
    artLabel(e.art, sprache),
    e.art,
    e.wer ?? "",
    e.aktion ?? "",
    zielText(e.ziel),
    tagTitelLokal(tagVonZeit(e.t), jetzt, sprache),
  ].some((feld) => enthaelt(normalisiere(feld), q));
}

function Zeile({ e, onZiel, sprache }: { e: ChronikEintrag; onZiel: (z: ChronikZiel) => void; sprache: AppSprache }) {
  const satz = chronikSatzLokal(e, sprache);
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
  const [sprache] = useAppSprache();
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
  const q = normalisiere(suche.trim());
  const suchTreffer = useMemo(
    () => (q ? eintraege.filter((e) => passtZurSuche(e, q, jetzt, sprache)) : eintraege),
    [eintraege, q, jetzt, sprache],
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

  function setzeZurueck() {
    setArtFilter("alle");
    setSuche("");
    // The button that was clicked disappears.
    sucheRef.current?.focus();
  }

  return (
    <div className="gehirn-flaeche chronik" data-testid="gehirn-chronik">
      <div className="chronik-innen">
        <h2>{uebersetze(sprache, "Was ist passiert", "Activity")}</h2>
        {fehler && <p className="fehler">{fehler}</p>}
        {!liste && !fehler && (
          <p className="gedaempft">{uebersetze(sprache, "Wird gelesen …", "Loading …")}</p>
        )}
        {liste?.length === 0 && (
          <p className="gedaempft">
            {uebersetze(
              sprache,
              "Noch ist nichts passiert. Sobald du lernst, steht es hier.",
              "Nothing has happened yet. As soon as you study, it appears here.",
            )}
          </p>
        )}
        {liste && liste.length > 0 && (
          <>
            <FilterLeiste
              name="chronik"
              optionen={filterOptionen.map((wert) => ({ wert, label: artLabel(wert, sprache), anzahl: zaehler[wert] ?? 0 }))}
              wahl={artFilter}
              onWahl={setArtFilter}
              wahlLabel={uebersetze(sprache, "Chronik nach Art filtern", "Filter activity by type")}
              suche={suche}
              onSuche={setSuche}
              sucheLabel={uebersetze(sprache, "Chronik durchsuchen", "Search activity")}
              platzhalter={uebersetze(sprache, "Suchen …", "Search …")}
              sucheRef={sucheRef}
            />

            {gefiltert.length === 0 ? (
              <FilterLeerZustand
                name="chronik"
                was={uebersetze(sprache, "Treffer", "matches")}
                suche={suche}
                filter={artFilter === "alle" ? undefined : artLabel(artFilter, sprache)}
                onZuruecksetzen={setzeZurueck}
              />
            ) : (
              tage.map((t) => (
                <section key={t.tag} className="chronik-tag" aria-label={tagTitelLokal(t.tag, jetzt, sprache)}>
                  <h3 className="etikett">{tagTitelLokal(t.tag, jetzt, sprache)}</h3>
                  <ul className="chronik-liste">
                    {t.eintraege.map((e, i) => (
                      <Zeile key={`${e.t}-${e.art}-${i}`} e={e} onZiel={onZiel} sprache={sprache} />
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
