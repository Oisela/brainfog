import { convertFileSrc } from "@tauri-apps/api/core";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  vorlesungAnsicht,
  vorlesungenListe,
  vorlesungGliedern,
  vorlesungLoeschen,
  vorlesungMarkerSetzen,
  vorlesungStelle,
  vorlesungSuche,
  vorlesungTonLoeschen,
} from "../api";
import type { VorlesungAnsicht } from "../../../typen/VorlesungAnsicht";
import type { VorlesungTreffer } from "../../../typen/VorlesungTreffer";
import type { VorlesungZeile } from "../../../typen/VorlesungZeile";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { enthaelt, normalisiere } from "../lernen/liste";
import { freiSteuerung } from "../tutor/frei/steuerung";
import {
  minute,
  spieleStelle,
  type Lauf,
  type SpielerBauer,
} from "../vorlesung/stelle";
import {
  VorlesungSuche,
  markiereText,
  zaehleVorlesungTreffer,
} from "../vorlesung/VorlesungSuche";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./vorlesungen.css";

/** What the button asks the tutor: the skill brings the flow, the code the stand and the limits. */
export const AUFARBEITEN_FRAGE = (titel: string) =>
  `Arbeite die Vorlesung „${titel}“ mit mir auf. Hol dir die Fähigkeit vorlesung-aufarbeiten und fang mit der Startkachel an.`;

const MARKER_NAMEN_DE: Record<string, string> = {
  nicht_verstanden: "nicht verstanden",
  nachdenken: "mehr nachdenken",
  spaeter_pruefen: "später prüfen",
  merken: "merken",
  notiz: "Notiz",
  todo: "Todo",
  idee: "Idee",
};

const MARKER_NAMEN_EN: Record<string, string> = {
  nicht_verstanden: "not understood",
  nachdenken: "think more",
  spaeter_pruefen: "check later",
  merken: "remember",
  notiz: "Note",
  todo: "To-do",
  idee: "Idea",
};

function markerNamen(sprache: AppSprache): Record<string, string> {
  return sprache === "en" ? MARKER_NAMEN_EN : MARKER_NAMEN_DE;
}

const kontext = (fach: string) => ({
  ansicht: "faecher" as const,
  fach,
  blatt: null,
  brett: null,
  datei: null,
  stift: null,
});

const echterSpieler: SpielerBauer = (url) => new Audio(url);

const FILTER = {
  alle: { label: "Alle", en: "All", passt: () => true },
  marker: { label: "Offene Marker", en: "Open markers", passt: (z: VorlesungZeile) => z.marker_offen > 0 },
  text: { label: "Mit Text", en: "With transcript", passt: (z: VorlesungZeile) => z.text },
};
type Filter = keyof typeof FILTER;

/**
 * VL6: the lectures of a subject. The list, then one lecture with its text in sections, the
 * markers where they were set, a search, the sound for a place (as long as it is there) and the
 * buttons to delete it. All of it comes from the core; this only draws.
 */
export function Vorlesungen({
  fachId,
  spieler = echterSpieler,
}: {
  fachId: string;
  spieler?: SpielerBauer;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [liste, setListe] = useState<VorlesungZeile[]>([]);
  const [offen, setOffen] = useState<string | null>(null);
  // Kept here, not in the bar: they outlive a visit to one lecture.
  const [suche, setSuche] = useState("");
  const [filter, setFilter] = useState<Filter>("alle");
  const sucheRef = useRef<HTMLInputElement>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const laden = useCallback(() => {
    void vorlesungenListe(fachId).then(
      (l) => {
        setListe(l);
        setFehler(null);
      },
      (e) => setFehler(String(e)),
    );
  }, [fachId]);
  useEffect(laden, [laden]);
  const aktuell = liste.find((z) => z.id === offen);
  if (aktuell) {
    return (
      <Eine
        key={aktuell.id}
        fachId={fachId}
        id={aktuell.id}
        spieler={spieler}
        onZurueck={() => {
          setOffen(null);
          laden();
        }}
      />
    );
  }
  const woerter = normalisiere(suche).split(/\s+/).filter(Boolean);
  const gefunden = liste.filter((z) => {
    const titel = normalisiere(z.titel);
    return woerter.every((w) => enthaelt(titel, w));
  });
  const treffer = gefunden.filter(FILTER[filter].passt);
  const filterLabel = (f: Filter) => tr(FILTER[f].label, FILTER[f].en);

  function setzeZurueck() {
    setFilter("alle");
    setSuche("");
    // The button that was clicked disappears.
    sucheRef.current?.focus();
  }

  return (
    <div role="tabpanel" aria-label={tr("Vorlesungen", "Lectures")} className="vorlesungen">
      {fehler && (
        <p className="klein fehler" role="alert">
          {tr(`Die Vorlesungen konnten nicht gelesen werden: ${fehler}`, `Could not load lectures: ${fehler}`)}
        </p>
      )}
      {liste.length === 0 && !fehler && (
        <p className="klein">{tr("Noch keine Vorlesung aufgenommen.", "No lecture recorded yet.")}</p>
      )}
      {liste.length > 0 && (
        <FilterLeiste
          name="vorlesungen"
          optionen={(Object.keys(FILTER) as Filter[]).map((f) => ({
            wert: f,
            label: filterLabel(f),
            anzahl: gefunden.filter(FILTER[f].passt).length,
          }))}
          wahl={filter}
          onWahl={setFilter}
          wahlLabel={tr("Vorlesungen filtern", "Filter lectures")}
          suche={suche}
          onSuche={setSuche}
          sucheLabel={tr("Vorlesungen durchsuchen", "Search lectures")}
          platzhalter={tr("Suchen …", "Search …")}
          sucheRef={sucheRef}
        />
      )}
      {liste.length > 0 && treffer.length === 0 && (
        <FilterLeerZustand
          name="vorlesungen"
          was={tr("Vorlesungen", "lectures")}
          suche={suche}
          filter={filter === "alle" ? undefined : filterLabel(filter)}
          onZuruecksetzen={setzeZurueck}
        />
      )}
      <ul className="vorlesungen-liste">
        {treffer.map((z) => (
          <li key={z.id}>
            <button
              type="button"
              className="vorlesungen-zeile"
              onClick={() => setOffen(z.id)}
            >
              <strong>{z.titel}</strong>
              <span>{minute(z.dauer)}</span>
              <span>{z.text ? tr("mit Text", "with transcript") : tr("ohne Text", "no transcript")}</span>
              <span>{z.ton ? tr("Ton da", "audio available") : tr("Ton gelöscht", "audio deleted")}</span>
              {z.marker_offen > 0 && (
                <span>
                  {tr(
                    `${z.marker_offen} offene Marker`,
                    `${z.marker_offen} open ${z.marker_offen === 1 ? "marker" : "markers"}`,
                  )}
                </span>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

export const SUCH_DEBOUNCE_MS = 150;

function Eine({
  fachId,
  id,
  spieler,
  onZurueck,
}: {
  fachId: string;
  id: string;
  spieler: SpielerBauer;
  onZurueck: () => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const markerMap = markerNamen(sprache);
  const [a, setA] = useState<VorlesungAnsicht | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [gesucht, setGesucht] = useState("");
  const [treffer, setTreffer] = useState<VorlesungTreffer[]>([]);
  const [aktivTreffer, setAktivTreffer] = useState(0);
  const [sicher, setSicher] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  // VL8: the place of the text a marker is being set at, and what it will say.
  const [markerBei, setMarkerBei] = useState<number | null>(null);
  const [markerArt, setMarkerArt] = useState("nicht_verstanden");
  const [markerText, setMarkerText] = useState("");
  const wurzelRef = useRef<HTMLDivElement>(null);
  const lauf = useRef<Lauf | null>(null);
  const aktivRef = useRef(true);
  const suchNrRef = useRef(0);
  const suchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tonNrRef = useRef(0);
  const laden = useCallback(() => {
    void vorlesungAnsicht(id).then(
      (v) => aktivRef.current && setA(v),
      (e) => aktivRef.current && setFehler(String(e)),
    );
  }, [id]);
  useEffect(() => {
    aktivRef.current = true;
    laden();
    return () => {
      aktivRef.current = false;
      ++suchNrRef.current;
      if (suchTimerRef.current !== null) {
        clearTimeout(suchTimerRef.current);
        suchTimerRef.current = null;
      }
      lauf.current?.stopp();
    };
  }, [laden]);

  const gesamtTreffer = useMemo(
    () => (a ? zaehleVorlesungTreffer(a.abschnitte, gesucht) : 0),
    [a, gesucht],
  );
  const sicherAktiv =
    gesamtTreffer > 0
      ? ((aktivTreffer % gesamtTreffer) + gesamtTreffer) % gesamtTreffer
      : 0;

  useEffect(() => {
    if (gesamtTreffer === 0) return;
    const el = wurzelRef.current?.querySelector<HTMLElement>(
      'mark[data-aktiv="true"]',
    );
    el?.scrollIntoView?.({ block: "nearest" });
  }, [gesucht, sicherAktiv, gesamtTreffer]);

  async function anhoeren(sekunde: number) {
    const nr = ++tonNrRef.current;
    lauf.current?.stopp();
    const s = await vorlesungStelle(id, sekunde).catch(() => null);
    if (!aktivRef.current || tonNrRef.current !== nr) return;
    if (!s) {
      setMeldung(tr("Der Ton dieser Vorlesung ist gelöscht.", "The audio for this lecture has been deleted."));
      return;
    }
    setMeldung(null);
    lauf.current = spieleStelle(convertFileSrc(s.pfad), s.von, s.bis, spieler);
  }

  async function markerSetzen() {
    if (markerBei === null) return;
    try {
      await vorlesungMarkerSetzen(id, markerArt, markerBei, markerText);
      const artName = markerMap[markerArt] ?? markerArt;
      setMeldung(
        tr(`${artName} bei ${minute(markerBei)} gesetzt.`, `${artName} set at ${minute(markerBei)}.`),
      );
      setMarkerBei(null);
      setMarkerText("");
      setFehler(null);
      laden();
    } catch (e) {
      setFehler(String(e));
    }
  }

  function suchen(text: string) {
    setGesucht(text);
    setAktivTreffer(0);
    if (suchTimerRef.current !== null) {
      clearTimeout(suchTimerRef.current);
      suchTimerRef.current = null;
    }
    const nr = ++suchNrRef.current;
    if (!text.trim()) {
      setTreffer([]);
      return;
    }
    suchTimerRef.current = setTimeout(() => {
      suchTimerRef.current = null;
      void vorlesungSuche(id, text)
        .catch(() => [])
        .then((erg) => {
          if (aktivRef.current && suchNrRef.current === nr) setTreffer(erg);
        });
    }, SUCH_DEBOUNCE_MS);
  }

  function sprung(delta: 1 | -1) {
    if (gesamtTreffer === 0) return;
    setAktivTreffer((i) => (i + delta + gesamtTreffer) % gesamtTreffer);
  }

  async function gliedern() {
    setLaeuft(true);
    try {
      const g = await vorlesungGliedern(id);
      setMeldung(
        g.ausweichen
          ? tr(`Abschnitte alle zehn Minuten: ${g.ausweichen}`, `Sections every ten minutes: ${g.ausweichen}`)
          : null,
      );
      laden();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(false);
    }
  }

  if (fehler && !a) {
    return (
      <div role="tabpanel" aria-label={tr("Vorlesung", "Lecture")} className="vorlesungen">
        <div className="vorlesungen-kopf">
          <button type="button" onClick={onZurueck}>
            {tr("Zurück", "Back")}
          </button>
        </div>
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      </div>
    );
  }
  if (!a) return null;
  const { zeile } = a;
  const geschnitten =
    a.abschnitte.length > 1 || a.abschnitte[0]?.titel !== "Die ganze Vorlesung";
  return (
    <div ref={wurzelRef} role="tabpanel" aria-label={tr("Vorlesung", "Lecture")} className="vorlesungen">
      <div className="vorlesungen-kopf">
        <button type="button" onClick={onZurueck}>
          {tr("Zurück", "Back")}
        </button>
        <h3>{zeile.titel}</h3>
        <span>
          {zeile.datum} · {minute(zeile.dauer)}
        </span>
      </div>
      <div className="vorlesungen-knoepfe">
        <button
          type="button"
          disabled={!zeile.text}
          onClick={() =>
            void freiSteuerung.frage(
              AUFARBEITEN_FRAGE(zeile.titel),
              kontext(fachId),
            )
          }
        >
          {tr("Mit dem Tutor aufarbeiten", "Review with tutor")}
        </button>
        {zeile.text && !geschnitten && (
          <button
            type="button"
            disabled={laeuft}
            onClick={() => void gliedern()}
          >
            {laeuft ? tr("Teile …", "Splitting …") : tr("In Abschnitte teilen", "Split into sections")}
          </button>
        )}
        {zeile.ton && (
          <button
            type="button"
            onClick={() =>
              void vorlesungTonLoeschen(id).then(
                () => {
                  lauf.current?.stopp();
                  laden();
                },
                (e) => aktivRef.current && setFehler(String(e)),
              )
            }
          >
            {tr("Ton jetzt löschen", "Delete audio now")}
          </button>
        )}
        {sicher ? (
          <button
            type="button"
            onClick={() =>
              void vorlesungLoeschen(id).then(onZurueck, (e) =>
                setFehler(String(e)),
              )
            }
          >
            {tr("Wirklich löschen? Text und Ton gehen", "Really delete? Transcript and audio will be lost")}
          </button>
        ) : (
          <button type="button" onClick={() => setSicher(true)}>
            {tr("Vorlesung löschen", "Delete lecture")}
          </button>
        )}
      </div>
      {meldung && (
        <p className="klein" role="status">
          {meldung}
        </p>
      )}
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      {zeile.text && (
        <VorlesungSuche
          wert={gesucht}
          gesamt={gesamtTreffer}
          aktiv={sicherAktiv}
          onChange={suchen}
          onSprung={sprung}
          onLeeren={() => suchen("")}
        />
      )}
      {treffer.length > 0 && (
        <ul className="vorlesungen-treffer" aria-label={tr("Treffer", "Matches")}>
          {treffer.map((t) => (
            <li key={t.sekunde}>
              <button
                type="button"
                onClick={() => void anhoeren(t.sekunde)}
                disabled={!zeile.ton}
              >
                {minute(t.sekunde)}
              </button>{" "}
              {tr(`Abschnitt ${t.abschnitt}`, `Section ${t.abschnitt}`)}: {t.auszug}
            </li>
          ))}
        </ul>
      )}
      {!zeile.text && (
        <p className="klein">{tr("Zu dieser Vorlesung gibt es noch keinen Text.", "There is no transcript for this lecture yet.")}</p>
      )}
      {(() => {
        let fundOffset = 0;
        const markiere = (text: string) => {
          const r = markiereText(text, gesucht, fundOffset, sicherAktiv);
          fundOffset += r.anzahl;
          return r.inhalt;
        };
        return a.abschnitte.map((ab) => (
          <section
            key={ab.nr}
            className="vorlesungen-abschnitt"
            aria-label={ab.titel}
          >
            <h4>
              {ab.nr}. {markiere(ab.titel)} <small>{tr("ab", "from")} {minute(ab.sekunde)}</small>
            </h4>
            {ab.marker.map((m) => (
              <p key={m.id} className="vorlesungen-marker">
                <strong>{markerMap[m.was] ?? m.was}</strong> {tr("bei", "at")}{" "}
                {minute(m.sekunde)}
                {m.text ? <>: {markiere(m.text)}</> : ""}
                {m.erledigt ? tr(" (erledigt)", " (done)") : ""}{" "}
                <button
                  type="button"
                  onClick={() => void anhoeren(m.sekunde)}
                  disabled={!zeile.ton}
                >
                  {tr("Stelle anhören", "Play clip")}
                </button>
              </p>
            ))}
            {ab.stuecke.map((s) => (
              <p key={s.sekunde} className="vorlesungen-stueck">
                <button
                  type="button"
                  className="vorlesungen-zeit"
                  onClick={() => void anhoeren(s.sekunde)}
                  disabled={!zeile.ton}
                  aria-label={tr(`Stelle ab ${minute(s.sekunde)} anhören`, `Play clip from ${minute(s.sekunde)}`)}
                >
                  {minute(s.sekunde)}
                </button>{" "}
                {markiere(s.text)}{" "}
              <button
                type="button"
                className="klein"
                aria-pressed={markerBei === s.sekunde}
                onClick={() =>
                  setMarkerBei((b) => (b === s.sekunde ? null : s.sekunde))
                }
              >
                {tr("Marker hier", "Add marker")}
              </button>
              {markerBei === s.sekunde && (
                <span className="vorlesungen-marker-neu" role="group" aria-label={tr("Marker setzen", "Set marker")}>
                  <select
                    aria-label={tr("Art des Markers", "Marker type")}
                    value={markerArt}
                    onChange={(e) => setMarkerArt(e.target.value)}
                  >
                    {Object.entries(markerMap).map(([w, n]) => (
                      <option key={w} value={w}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label={tr("Text des Markers", "Marker note")}
                    placeholder={tr("Kurz, was war hier?", "Brief note: what happened here?")}
                    value={markerText}
                    onChange={(e) => setMarkerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void markerSetzen();
                    }}
                  />
                  <button type="button" onClick={() => void markerSetzen()}>
                    {tr("Marker setzen", "Set marker")}
                  </button>
                </span>
              )}
            </p>
          ))}
          </section>
        ));
      })()}
      {!zeile.ton && zeile.text && (
        <p className="klein">{tr("Der Ton ist gelöscht, der Text bleibt.", "Audio is deleted; the transcript remains.")}</p>
      )}
    </div>
  );
}
