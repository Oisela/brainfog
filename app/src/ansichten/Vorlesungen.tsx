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
import { normalisiere } from "../lernen/liste";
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
import "./vorlesungen.css";

/** What the button asks the tutor: the skill brings the flow, the code the stand and the limits. */
export const AUFARBEITEN_FRAGE = (titel: string) =>
  `Arbeite die Vorlesung „${titel}“ mit mir auf. Hol dir die Fähigkeit vorlesung-aufarbeiten und fang mit der Startkachel an.`;

const MARKER_NAMEN: Record<string, string> = {
  nicht_verstanden: "nicht verstanden",
  nachdenken: "mehr nachdenken",
  spaeter_pruefen: "später prüfen",
  merken: "merken",
  notiz: "Notiz",
  todo: "Todo",
  idee: "Idee",
};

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
  Alle: () => true,
  "Offene Marker": (z: VorlesungZeile) => z.marker_offen > 0,
  "Mit Text": (z: VorlesungZeile) => z.text,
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
  const [liste, setListe] = useState<VorlesungZeile[]>([]);
  const [offen, setOffen] = useState<string | null>(null);
  // Kept here, not in the bar: they outlive a visit to one lecture.
  const [suche, setSuche] = useState("");
  const [filter, setFilter] = useState<Filter>("Alle");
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
    return woerter.every((w) => titel.includes(w));
  });
  const treffer = gefunden.filter(FILTER[filter]);

  function leereSuche() {
    setSuche("");
    // The button that was clicked disappears.
    sucheRef.current?.focus();
  }

  return (
    <div role="tabpanel" aria-label="Vorlesungen" className="vorlesungen">
      {fehler && (
        <p className="klein fehler" role="alert">
          Die Vorlesungen konnten nicht gelesen werden: {fehler}
        </p>
      )}
      {liste.length === 0 && !fehler && (
        <p className="klein">Noch keine Vorlesung aufgenommen.</p>
      )}
      {liste.length > 0 && (
        <div className="vorlesungen-filter">
          <div
            className="auswahl"
            role="group"
            aria-label="Vorlesungen filtern"
          >
            {(Object.keys(FILTER) as Filter[]).map((f) => (
              <button
                key={f}
                type="button"
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                <span>{f}</span>
                <span className="vorlesungen-filter-zahl">
                  {gefunden.filter(FILTER[f]).length}
                </span>
              </button>
            ))}
          </div>
          <div className="vorlesungen-suche-feld">
            <input
              ref={sucheRef}
              type="search"
              className="vorlesungen-suche"
              aria-label="Vorlesungen durchsuchen"
              placeholder="Suchen …"
              autoComplete="off"
              value={suche}
              onChange={(e) => setSuche(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && suche) {
                  e.preventDefault();
                  e.stopPropagation();
                  setSuche("");
                }
              }}
            />
            {suche && (
              <button
                type="button"
                className="vorlesungen-suche-leeren"
                aria-label="Suche leeren"
                onClick={leereSuche}
              >
                ×
              </button>
            )}
          </div>
        </div>
      )}
      {liste.length > 0 && treffer.length === 0 && (
        <div className="vorlesungen-leer" role="status">
          <p>
            Keine Vorlesungen
            {suche.trim() && ` für „${suche.trim()}“`}
            {filter !== "Alle" && ` unter „${filter}“`}.
          </p>
          <button
            type="button"
            onClick={() => {
              setFilter("Alle");
              leereSuche();
            }}
          >
            Filter zurücksetzen
          </button>
        </div>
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
              <span>{z.text ? "mit Text" : "ohne Text"}</span>
              <span>{z.ton ? "Ton da" : "Ton gelöscht"}</span>
              {z.marker_offen > 0 && (
                <span>{z.marker_offen} offene Marker</span>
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
      setMeldung("Der Ton dieser Vorlesung ist gelöscht.");
      return;
    }
    setMeldung(null);
    lauf.current = spieleStelle(convertFileSrc(s.pfad), s.von, s.bis, spieler);
  }

  async function markerSetzen() {
    if (markerBei === null) return;
    try {
      await vorlesungMarkerSetzen(id, markerArt, markerBei, markerText);
      setMeldung(
        `${MARKER_NAMEN[markerArt] ?? markerArt} bei ${minute(markerBei)} gesetzt.`,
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
        g.ausweichen ? `Abschnitte alle zehn Minuten: ${g.ausweichen}` : null,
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
      <p className="klein fehler" role="alert">
        {fehler}
      </p>
    );
  }
  if (!a) return null;
  const { zeile } = a;
  const geschnitten =
    a.abschnitte.length > 1 || a.abschnitte[0]?.titel !== "Die ganze Vorlesung";
  return (
    <div ref={wurzelRef} role="tabpanel" aria-label="Vorlesung" className="vorlesungen">
      <div className="vorlesungen-kopf">
        <button type="button" onClick={onZurueck}>
          Zurück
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
          Mit dem Tutor aufarbeiten
        </button>
        {zeile.text && !geschnitten && (
          <button
            type="button"
            disabled={laeuft}
            onClick={() => void gliedern()}
          >
            {laeuft ? "Teile …" : "In Abschnitte teilen"}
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
            Ton jetzt löschen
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
            Wirklich löschen? Text und Ton gehen
          </button>
        ) : (
          <button type="button" onClick={() => setSicher(true)}>
            Vorlesung löschen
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
        <ul className="vorlesungen-treffer" aria-label="Treffer">
          {treffer.map((t) => (
            <li key={t.sekunde}>
              <button
                type="button"
                onClick={() => void anhoeren(t.sekunde)}
                disabled={!zeile.ton}
              >
                {minute(t.sekunde)}
              </button>{" "}
              Abschnitt {t.abschnitt}: {t.auszug}
            </li>
          ))}
        </ul>
      )}
      {!zeile.text && (
        <p className="klein">Zu dieser Vorlesung gibt es noch keinen Text.</p>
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
              {ab.nr}. {markiere(ab.titel)} <small>ab {minute(ab.sekunde)}</small>
            </h4>
            {ab.marker.map((m) => (
              <p key={m.id} className="vorlesungen-marker">
                <strong>{MARKER_NAMEN[m.was] ?? m.was}</strong> bei{" "}
                {minute(m.sekunde)}
                {m.text ? <>: {markiere(m.text)}</> : ""}
                {m.erledigt ? " (erledigt)" : ""}{" "}
                <button
                  type="button"
                  onClick={() => void anhoeren(m.sekunde)}
                  disabled={!zeile.ton}
                >
                  Stelle anhören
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
                  aria-label={`Stelle ab ${minute(s.sekunde)} anhören`}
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
                Marker hier
              </button>
              {markerBei === s.sekunde && (
                <span className="vorlesungen-marker-neu" role="group" aria-label="Marker setzen">
                  <select
                    aria-label="Art des Markers"
                    value={markerArt}
                    onChange={(e) => setMarkerArt(e.target.value)}
                  >
                    {Object.entries(MARKER_NAMEN).map(([w, n]) => (
                      <option key={w} value={w}>
                        {n}
                      </option>
                    ))}
                  </select>
                  <input
                    aria-label="Text des Markers"
                    placeholder="Kurz, was war hier?"
                    value={markerText}
                    onChange={(e) => setMarkerText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") void markerSetzen();
                    }}
                  />
                  <button type="button" onClick={() => void markerSetzen()}>
                    Marker setzen
                  </button>
                </span>
              )}
            </p>
          ))}
          </section>
        ));
      })()}
      {!zeile.ton && zeile.text && (
        <p className="klein">Der Ton ist gelöscht, der Text bleibt.</p>
      )}
    </div>
  );
}
