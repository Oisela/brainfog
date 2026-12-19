import { convertFileSrc } from "@tauri-apps/api/core";
import { useCallback, useEffect, useRef, useState } from "react";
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
import { freiSteuerung } from "../tutor/frei/steuerung";
import {
  minute,
  spieleStelle,
  sprungStelle,
  zeitmarkeLabel,
  type Lauf,
  type SpielerBauer,
} from "../vorlesung/stelle";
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
      <ul className="vorlesungen-liste">
        {liste.map((z) => (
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
  const [sicher, setSicher] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  // VL8: the place of the text a marker is being set at, and what it will say.
  const [markerBei, setMarkerBei] = useState<number | null>(null);
  const [markerArt, setMarkerArt] = useState("nicht_verstanden");
  const [markerText, setMarkerText] = useState("");
  const [markerReferenz, setMarkerReferenz] = useState("");
  const lauf = useRef<Lauf | null>(null);
  const aktivRef = useRef(true);
  const suchNrRef = useRef(0);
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
      lauf.current?.stopp();
    };
  }, [laden]);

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

  async function abMarke(m: { sekunde: number; ton_ms?: number }) {
    if (!a) return;
    const sprung = sprungStelle(m, a.zeile.dauer);
    if (!sprung) {
      setFehler("Ungültige Zeitmarke.");
      return;
    }
    const nr = ++tonNrRef.current;
    lauf.current?.stopp();
    const s = await vorlesungStelle(id, Math.floor(sprung.von)).catch(() => null);
    if (!aktivRef.current || tonNrRef.current !== nr) return;
    if (!s) {
      setMeldung("Der Ton dieser Vorlesung ist gelöscht.");
      return;
    }
    setMeldung(null);
    setFehler(null);
    lauf.current = spieleStelle(
      convertFileSrc(s.pfad),
      sprung.von,
      Math.max(sprung.von, sprung.bis, s.bis),
      spieler,
    );
  }

  async function markerSetzen() {
    if (markerBei === null) return;
    try {
      const ref = markerReferenz.trim();
      await (ref
        ? vorlesungMarkerSetzen(id, markerArt, markerBei, markerText, { referenz: ref })
        : vorlesungMarkerSetzen(id, markerArt, markerBei, markerText));
      setMeldung(
        `${MARKER_NAMEN[markerArt] ?? markerArt} bei ${minute(markerBei)} gesetzt.`,
      );
      setMarkerBei(null);
      setMarkerText("");
      setMarkerReferenz("");
      setFehler(null);
      laden();
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function suchen(text: string) {
    setGesucht(text);
    const nr = ++suchNrRef.current;
    if (!text.trim()) {
      setTreffer([]);
      return;
    }
    const erg = await vorlesungSuche(id, text).catch(() => []);
    if (aktivRef.current && suchNrRef.current === nr) setTreffer(erg);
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
    <div role="tabpanel" aria-label="Vorlesung" className="vorlesungen">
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
        <input
          type="search"
          aria-label="Text durchsuchen"
          placeholder="Im Text suchen"
          value={gesucht}
          onChange={(e) => void suchen(e.target.value)}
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
      {a.abschnitte.map((ab) => (
        <section
          key={ab.nr}
          className="vorlesungen-abschnitt"
          aria-label={ab.titel}
        >
          <h4>
            {ab.nr}. {ab.titel} <small>ab {minute(ab.sekunde)}</small>
          </h4>
          {ab.marker.map((m) => (
            <p key={m.id} className="vorlesungen-marker">
              <strong>{MARKER_NAMEN[m.was] ?? m.was}</strong> bei{" "}
              {zeitmarkeLabel(m) || minute(m.sekunde)}
              {m.text ? `: ${m.text}` : ""}
              {m.referenz ? ` · ${m.referenz}` : ""}
              {m.erledigt ? " (erledigt)" : ""}{" "}
              {(m.ton_ms !== undefined || m.referenz !== undefined) && (
                <>
                  <button
                    type="button"
                    onClick={() => void abMarke(m)}
                    disabled={!zeile.ton}
                  >
                    Ab Marke
                  </button>{" "}
                </>
              )}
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
              {s.text}{" "}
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
                  <input
                    aria-label="Referenz (optional)"
                    placeholder="z. B. Skript S. 4, Notiz"
                    value={markerReferenz}
                    onChange={(e) => setMarkerReferenz(e.target.value)}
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
      ))}
      {!zeile.ton && zeile.text && (
        <p className="klein">Der Ton ist gelöscht, der Text bleibt.</p>
      )}
    </div>
  );
}
