import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { ChronikZiel } from "../../../typen/ChronikZiel";
import type { GehirnAnsicht } from "../../../typen/GehirnAnsicht";
import type { GehirnKnoten } from "../../../typen/GehirnKnoten";
import { gehirnAnsicht, gehirnThemaAendern } from "../api";
import { themaNummer } from "../ansichten/faecher-darstellung";
import { Hilfe } from "../design/Hilfe";
import { lies, schreib } from "../einstellungen/speicher";
import { ansichtCache } from "../layout/ansichtCache";
import { useNavigation, useNotizNavigation } from "../layout/navigation";
import { useVault } from "../vault";
import { Chronik } from "./Chronik";
import {
  BEHERRSCHUNG,
  istThemaStern,
  ortVon,
  STERN_FARBE,
  STERN_STUFEN,
  sternFarbeVon,
  STUFEN,
  themaSterneVon,
  themaSternFarbe,
  themenWahlFuer,
  umfeldVon,
  zaehle,
  zaehleSterne,
} from "./darstellung";
import { GehirnDetails } from "./GehirnDetails";
import { GehirnGraph } from "./GehirnGraph";
import { ALLE, OHNE_FACH, rechneLayout } from "./layout";
import { useSprung } from "./sprung";
import { Sternbild } from "./Sternbild";
import { OhneThemaTafel } from "./SternbildTafel";
import "./gehirn.css";

const FACH_KEY = "lern.gehirn.fach";
const REITER_KEY = "lern.gehirn.reiter";

type Reiter = "wolke" | "liste" | "zuletzt";

const REITER: readonly { id: Reiter; name: string }[] = [
  { id: "wolke", name: "Sternbild" },
  { id: "liste", name: "Liste" },
  { id: "zuletzt", name: "Was ist passiert" },
];

function gemerkterReiter(): Reiter {
  return REITER.find((r) => r.id === lies(REITER_KEY))?.id ?? "wolke";
}

interface FachWahl {
  id: string;
  name: string;
}

/** Only subjects that have nodes or topics: an empty one would show an empty graph. */
function fachWahl(a: GehirnAnsicht): FachWahl[] {
  const da = new Set(a.knoten.map((k) => k.fach ?? OHNE_FACH));
  const liste = a.faecher.filter((f) => da.has(f.id) || f.themen.length > 0).map((f) => ({ id: f.id, name: f.kurz ?? f.titel }));
  return da.has(OHNE_FACH) ? [...liste, { id: OHNE_FACH, name: "Ohne Fach" }] : liste;
}

interface ThemaWahl {
  id: string;
  name: string;
}

/** The topics that have statements, in the order of the overview. */
function themaWahl(a: GehirnAnsicht, fach: string): ThemaWahl[] {
  const da = new Set(a.knoten.map((k) => k.thema));
  const mehrere = fach === ALLE && a.faecher.length > 1;
  return a.faecher
    .filter((f) => fach === ALLE || f.id === fach)
    .flatMap((f) =>
      f.themen
        .filter((t) => da.has(t.id))
        .map((t) => {
          const name = `${themaNummer(t)} ${t.titel}`.trim();
          return { id: t.id, name: mehrere ? `${f.kurz ?? f.titel} · ${name}` : name };
        }),
    );
}

/**
 * "Gehirn": real knowledge constellation backed by vault data (`gehirnAnsicht`),
 * graph, chronicle, and direct node navigation (`knotenZiel`).
 * The experimental Cortex-Werkstatt stays accessible under Einstellungen › Tutor-Werkstatt.
 */
export function Gehirn() {
  const { vault } = useVault();
  const cacheKey = `gehirn:${vault.id}:${vault.root}`;
  const { lernpfad, geheZu, knotenZiel, oeffneFach } = useNavigation();
  const { oeffneNotiz } = useNotizNavigation();
  const { springe, fehler: sprungFehler, setFehler: setSprungFehler } = useSprung();
  const [daten, setDaten] = useState<GehirnAnsicht | null>(() => ansichtCache.lies<GehirnAnsicht>(cacheKey) ?? null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [gemerkt, setGemerkt] = useState(() => lies(FACH_KEY) ?? ALLE);
  const [thema, setThema] = useState(ALLE);
  const [reiter, setReiter] = useState<Reiter>(gemerkterReiter);
  const [auswahl, setAuswahl] = useState<string | null>(null);
  /** All of a node over the constellation, beyond what its panel shows. */
  const [alles, setAlles] = useState(false);
  const [ohneThemaOffen, setOhneThemaOffen] = useState(false);
  const [filterOffen, setFilterOffen] = useState(false);
  const [themaFehler, setThemaFehler] = useState<string | null>(null);
  const flaeche = useRef<HTMLDivElement>(null);
  const filterWrap = useRef<HTMLDivElement>(null);
  const letzterKey = useRef(cacheKey);
  const hatDatenRef = useRef(daten !== null);
  hatDatenRef.current = daten !== null;

  useEffect(() => {
    if (!filterOffen) return;
    const zu = (e: PointerEvent) => {
      if (!filterWrap.current?.contains(e.target as Node)) setFilterOffen(false);
    };
    const esc = (e: KeyboardEvent | globalThis.KeyboardEvent) => {
      if (e.key === "Escape") setFilterOffen(false);
    };
    document.addEventListener("pointerdown", zu, true);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("pointerdown", zu, true);
      document.removeEventListener("keydown", esc);
    };
  }, [filterOffen]);

  useEffect(() => {
    let aktuell = true;
    if (letzterKey.current !== cacheKey) {
      letzterKey.current = cacheKey;
      setDaten(ansichtCache.lies<GehirnAnsicht>(cacheKey) ?? null);
      setAuswahl(null);
      setOhneThemaOffen(false);
      setThemaFehler(null);
    }
    setFehler(null);
    gehirnAnsicht().then(
      (a) => {
        if (!aktuell) return;
        const { geaendert, wert } = ansichtCache.speichere(cacheKey, a);
        if (geaendert || !hatDatenRef.current) setDaten(wert);
      },
      (e) => {
        if (aktuell && !hatDatenRef.current) setFehler(String(e));
      },
    );
    return () => {
      aktuell = false;
    };
  }, [cacheKey]);

  // Opened for one node (a link in a note): no filter may hide it, and the cloud has no exercises.
  useEffect(() => {
    const k = knotenZiel && daten?.knoten.find((k) => k.id.toUpperCase() === knotenZiel.toUpperCase());
    if (k) zeigeKnoten(k);
  }, [daten, knotenZiel]);

  function zeigeKnoten(k: GehirnKnoten) {
    setGemerkt((g) => (g === ALLE || g === (k.fach ?? OHNE_FACH) ? g : ALLE));
    setThema(ALLE);
    setReiter((r) => (!k.wissen ? "liste" : r === "zuletzt" ? "wolke" : r));
    waehle(k.id);
  }

  const faecher = useMemo(() => (daten ? fachWahl(daten) : []), [daten]);
  // A subject remembered from another vault, or one without nodes by now, filters nothing.
  const fach = faecher.some((f) => f.id === gemerkt) ? gemerkt : ALLE;
  const themen = useMemo(() => (daten ? themaWahl(daten, fach) : []), [daten, fach]);
  // A topic of another subject, or one without statements by now, filters nothing.
  const themaFilter = themen.some((t) => t.id === thema) ? thema : ALLE;
  const layout = useMemo(() => {
    if (!daten) return null;
    const knoten = daten.knoten.filter((k) => themaFilter === ALLE || k.thema === themaFilter);
    return rechneLayout({ ...daten, knoten }, fach);
  }, [daten, fach, themaFilter]);
  const alle = useMemo(() => new Map(daten?.knoten.map((k) => [k.id, k])), [daten]);
  const sichtbar = useMemo(
    () => daten?.knoten.filter((k) => layout?.punkte.has(k.id)) ?? [],
    [daten, layout],
  );
  const zahlen = useMemo(() => zaehle(sichtbar), [sichtbar]);
  // The cloud shows what is known, exercises stay in the list, plus pale/whiteboard topic stars.
  const aussagen = useMemo(() => sichtbar.filter((k) => k.wissen), [sichtbar]);
  const themenStand = useMemo(() => new Map(daten?.themen.map((t) => [t.thema, t])), [daten]);
  const sterne = useMemo(() => {
    if (!daten) return [];
    const vorhanden = new Set(aussagen.flatMap((k) => (k.thema ? [k.thema] : [])));
    return [...aussagen, ...themaSterneVon(daten, fach, themaFilter, vorhanden, ALLE)];
  }, [daten, aussagen, fach, themaFilter]);
  const sternZahlen = useMemo(
    () =>
      zaehleSterne(
        sterne.map((k) => {
          const ts = k.thema ? themenStand.get(k.thema) : null;
          return istThemaStern(k.id) ? themaSternFarbe(ts) : sternFarbeVon(k, ts);
        }),
      ),
    [sterne, themenStand],
  );
  const wahlFuer = useMemo(() => (f: string | null) => (daten ? themenWahlFuer(daten, f) : []), [daten]);
  const hatThemen = useMemo(() => daten?.faecher.some((f) => f.themen.length > 0) ?? false, [daten]);
  const ohneThema = useMemo(() => daten?.eintraege.filter((e) => !e.thema) ?? [], [daten]);
  const gewaehlt = auswahl ? (alle.get(auswahl) ?? null) : null;
  const gewaehltThemaStand = gewaehlt?.thema ? (themenStand.get(gewaehlt.thema) ?? null) : null;
  const gewaehltEintraege = useMemo(
    () => (gewaehlt?.thema ? (daten?.eintraege.filter((e) => e.thema === gewaehlt.thema) ?? []) : []),
    [daten, gewaehlt],
  );
  const umfeld = useMemo(() => (gewaehlt ? umfeldVon(gewaehlt) : null), [gewaehlt]);
  const verbindungen = useMemo(
    () => (auswahl ? (daten?.kanten.filter((l) => l.von === auswahl || l.nach === auswahl) ?? []) : []),
    [daten, auswahl],
  );

  function waehle(id: string | null) {
    setSprungFehler(null);
    setThemaFehler(null);
    setAlles(false);
    if (id) setOhneThemaOffen(false);
    setAuswahl(id);
  }

  async function aendereThema(plan: string, neuesThema: string | null) {
    setThemaFehler(null);
    try {
      await gehirnThemaAendern(plan, neuesThema);
      const neu = await gehirnAnsicht();
      ansichtCache.speichere(cacheKey, neu);
      setDaten(neu);
      if (neu.eintraege.every((e) => e.thema !== null)) setOhneThemaOffen(false);
    } catch (e) {
      setThemaFehler(String(e));
    }
  }

  /** The panel goes away with the focus in it: the keyboard returns to the graph. */
  function schliesse() {
    waehle(null);
    flaeche.current?.focus({ preventScroll: true });
  }

  function waehleFach(id: string) {
    setGemerkt(id);
    setThema(ALLE);
    schreib(FACH_KEY, id);
    const k = auswahl ? alle.get(auswahl) : null;
    if (k && id !== ALLE && (k.fach ?? OHNE_FACH) !== id) waehle(null);
  }

  function waehleThema(id: string) {
    setThema(id);
    const k = auswahl ? alle.get(auswahl) : null;
    if (k && id !== ALLE && k.thema !== id) waehle(null);
  }

  function waehleReiter(r: Reiter) {
    setReiter(r);
    schreib(REITER_KEY, r);
    setAlles(false);
    if (r === "wolke" && gewaehlt && !gewaehlt.wissen) waehle(null);
  }

  /** A click in "Was ist passiert": everything there leads to the place of what happened. */
  function folge(z: ChronikZiel) {
    if (z.art === "knoten") {
      const k = alle.get(z.id);
      if (k) zeigeKnoten(k);
    } else if (z.art === "lektion") lernpfad({ thema: z.thema ?? "", titel: z.titel, lektion: z.lektion });
    else if (z.art === "notiz") oeffneNotiz(z.id);
    else if (z.art === "fach") {
      oeffneFach({ fach: z.fach, thema: z.thema ?? undefined, reiter: z.probe ? "probe" : undefined });
    } else if (z.art === "karten") geheZu("wiederholen");
    else if (z.art === "tutor") geheZu("tutor");
    else if (z.art === "eingang") geheZu("eingang");
  }

  function onTaste(e: KeyboardEvent) {
    if (e.key === "Escape" && auswahl) {
      // Taken here, or the shell would also end the focus mode.
      e.preventDefault();
      schliesse();
    }
  }

  if (fehler) {
    return (
      <section className="ansicht">
        <header className="ansicht-kopf">
          <h1>Gehirn</h1>
        </header>
        <p className="fehler" role="alert">
          {fehler}
        </p>
      </section>
    );
  }
  if (!daten || !layout) {
    return (
      <section className="ansicht">
        <header className="ansicht-kopf">
          <h1>Gehirn</h1>
        </header>
        <p className="gedaempft" role="status">
          Gehirn wird geladen …
        </p>
      </section>
    );
  }
  if (daten.knoten.length === 0 && !hatThemen && daten.eintraege.length === 0) {
    return (
      <section className="ansicht" data-testid="gehirn-leer">
        <header className="ansicht-kopf">
          <h1>Gehirn</h1>
        </header>
        <div className="karte stapel gehirn-leer-karte">
          <p>Hier wächst dein Wissensgraph, sobald es Knoten gibt.</p>
          <p className="klein gedaempft">
            Dieser Vault hat noch keine. Knoten entstehen aus Lektionen und Sitzungen; bestätigte Vorschläge erscheinen dann hier.
          </p>
        </div>
      </section>
    );
  }

  const istNacht = reiter === "wolke" && sterne.length > 0;
  const aktiverFilter =
    fach !== ALLE
      ? faecher.find((f) => f.id === fach)?.name ?? null
      : themaFilter !== ALLE
        ? themen.find((t) => t.id === themaFilter)?.name ?? null
        : null;
  const hatFilter = fach !== ALLE || themaFilter !== ALLE;

  return (
    <section className={`gehirn${istNacht ? " gehirn-nacht" : ""}`} onKeyDown={onTaste}>
      <header className="gehirn-kopf">
        <div className="gehirn-kopf-links">
          <h1 className="gehirn-titel">Gehirn</h1>
          <div className="reiter gehirn-reiter" role="tablist" aria-label="Darstellung">
            {REITER.map((r) => (
              <button key={r.id} role="tab" aria-selected={reiter === r.id} onClick={() => waehleReiter(r.id)}>
                {r.name}
              </button>
            ))}
          </div>
        </div>

        <div className="gehirn-kopf-rechts">
          {ohneThema.length > 0 && (
            <button
              type="button"
              className="gehirn-ohne-thema"
              aria-pressed={ohneThemaOffen}
              data-testid="gehirn-ohne-thema"
              onClick={() => {
                setAuswahl(null);
                setOhneThemaOffen((o) => !o);
              }}
            >
              Ohne Thema ({ohneThema.length})
            </button>
          )}

          {reiter !== "zuletzt" && (
            <div className="gehirn-filter-anker" ref={filterWrap}>
              <button
                type="button"
                className={`gehirn-filter-knopf${hatFilter ? " aktiv" : ""}`}
                aria-expanded={filterOffen}
                aria-haspopup="dialog"
                data-testid="gehirn-filter-knopf"
                onClick={() => setFilterOffen((o) => !o)}
              >
                <span className="gehirn-filter-icon" aria-hidden="true">
                  <i />
                  <i />
                  <i />
                </span>
                <span>Filter</span>
                {aktiverFilter && <span className="gehirn-filter-marke">{aktiverFilter}</span>}
              </button>

              <div className="gehirn-filter-feld" role="region" aria-label="Filter" hidden={!filterOffen}>
                <div className="gehirn-filter-kopf">
                  <span className="klein gedaempft">Fach</span>
                  {hatFilter && (
                    <button
                      type="button"
                      className="verweis klein"
                      onClick={() => {
                        waehleFach(ALLE);
                        waehleThema(ALLE);
                      }}
                    >
                      Zurücksetzen
                    </button>
                  )}
                </div>
                <div className="auswahl" role="group" aria-label="Fach">
                  <button aria-pressed={fach === ALLE} onClick={() => waehleFach(ALLE)}>
                    Alle
                  </button>
                  {faecher.map((f) => (
                    <button key={f.id} aria-pressed={fach === f.id} onClick={() => waehleFach(f.id)}>
                      {f.name}
                    </button>
                  ))}
                </div>
                {themen.length > 0 && (
                  <label className="gehirn-filter-thema">
                    <span className="klein gedaempft">Thema</span>
                    <select aria-label="Thema" value={themaFilter} onChange={(e) => waehleThema(e.target.value)}>
                      <option value={ALLE}>Alle Themen</option>
                      {themen.map((t) => (
                        <option key={t.id} value={t.id}>
                          {t.name}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {daten.zirkel.length > 0 && (
                  <p className="klein gehirn-zirkel">
                    {daten.zirkel.length === 1 ? "1 Zirkel" : `${daten.zirkel.length} Zirkel`} in den Begründungen
                  </p>
                )}
              </div>
            </div>
          )}
        </div>
      </header>

      <div className="gehirn-koerper">
        {reiter === "zuletzt" ? (
          <Chronik onZiel={folge} />
        ) : reiter === "liste" ? (
          <GehirnGraph layout={layout} alle={alle} auswahl={auswahl} umfeld={umfeld} onWaehle={waehle} flaeche={flaeche} />
        ) : sterne.length === 0 ? (
          <div className="gehirn-flaeche gehirn-leer" data-testid="gehirn-keine-aussagen">
            <p className="gedaempft">In dieser Auswahl gibt es noch keine Aussagen.</p>
          </div>
        ) : (
          <div className="gehirn-himmel">
            <Sternbild
              daten={daten}
              knoten={sterne}
              auswahl={auswahl}
              onWaehle={waehle}
              flaeche={flaeche}
              ohneTafel={alles}
              mehr={{ text: "Alle Details", onKlick: () => setAlles(true) }}
              onThemaAendern={(plan, t) => void aendereThema(plan, t)}
              themaFehler={themaFehler}
            />
          </div>
        )}
        {ohneThemaOffen && ohneThema.length > 0 && (
          <OhneThemaTafel
            eintraege={ohneThema}
            themenWahlFuer={wahlFuer}
            onThemaAendern={(plan, t) => void aendereThema(plan, t)}
            fehler={themaFehler}
            onSchliesse={() => setOhneThemaOffen(false)}
          />
        )}
        {gewaehlt && (reiter !== "wolke" || alles) && (
          <GehirnDetails
            knoten={gewaehlt}
            ort={ortVon(gewaehlt, daten)}
            alle={alle}
            kanten={verbindungen}
            themaStand={gewaehltThemaStand}
            eintraege={gewaehltEintraege}
            themenWahlFuer={wahlFuer}
            onThemaAendern={(plan, t) => void aendereThema(plan, t)}
            themaFehler={themaFehler}
            fehler={sprungFehler}
            onWaehle={waehle}
            onSpringe={(v) => void springe(v)}
            onNotiz={oeffneNotiz}
            onSchliesse={schliesse}
          />
        )}
      </div>

      {/* Floating bottom-right legend + help, calm and out of the way. */}
      {reiter !== "zuletzt" && (
        <div className="gehirn-legende-schwebend">
          {reiter === "wolke" ? (
            <ul className="gehirn-legende" aria-label="Können">
              {STERN_STUFEN.map((s) => (
                <li key={s} className="gehirn-legende-punkt" data-testid={`stern-${s}`}>
                  <i className={`gehirn-dot dot-${s}`} aria-hidden="true" />
                  {STERN_FARBE[s].wort} <b>{sternZahlen[s]}</b>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="gehirn-legende" aria-label="Beherrschung">
              {STUFEN.map((s) => (
                <li key={s} className={`status ${BEHERRSCHUNG[s].status}`} data-testid={`legende-${s}`}>
                  {BEHERRSCHUNG[s].wort} <b>{zahlen[s]}</b>
                </li>
              ))}
            </ul>
          )}
          <Hilfe
            name="Bedienung"
            text={
              reiter === "wolke" ? (
                <>
                  Größe: Zahl der Verbindungen · Hell: neu · Blass: lange nicht gesehen · Punkte lassen sich ziehen und bleiben dort liegen ·
                  Rad oder <kbd>+</kbd> <kbd>−</kbd> zoomen · <kbd>0</kbd> alles · <kbd>Pfeile</kbd> von Punkt zu Punkt
                </>
              ) : (
                <>
                  Ziehen oder <kbd>Pfeile</kbd> verschieben · Rad oder <kbd>+</kbd> <kbd>−</kbd> zoomen · <kbd>0</kbd> alles ·{" "}
                  <kbd>Umschalt</kbd>+<kbd>Pfeile</kbd> von Knoten zu Knoten
                </>
              )
            }
          >
            <span className="unsichtbar">Bedienung</span>
          </Hilfe>
        </div>
      )}
    </section>
  );
}
