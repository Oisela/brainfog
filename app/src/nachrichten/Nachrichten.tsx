import { useEffect, useRef, useState } from "react";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { enthaelt, normalisiere } from "../lernen/liste";
import { Formeltext } from "../markdown/Formeltext";
import {
  nachrichtenAktualisieren,
  nachrichtenAngebotWeg,
  nachrichtenAnSetzen,
  nachrichtenStand,
  nachrichtenThemaSetzen,
  nachrichtOeffnen,
  type NachrichtenMeldung,
  type NachrichtenStand,
  type NachrichtenThema,
} from "./befehle";
import "./nachrichten.css";

type NachrichtenFilter = "alle" | "ungelesen";

const GELESEN_SCHLUESSEL = "brainfog:nachrichten:gelesen";
const GELESEN_MAX = 200;

function ladeGelesen(): Set<string> {
  try {
    const roh = localStorage.getItem(GELESEN_SCHLUESSEL);
    if (!roh) return new Set();
    const liste: unknown = JSON.parse(roh);
    if (!Array.isArray(liste)) return new Set();
    return new Set(liste.filter((x): x is string => typeof x === "string"));
  } catch {
    return new Set();
  }
}

function speichereGelesen(gelesen: Set<string>) {
  try {
    localStorage.setItem(GELESEN_SCHLUESSEL, JSON.stringify([...gelesen].slice(-GELESEN_MAX)));
  } catch {
    // Storage full or unavailable: keep read markers in memory for this session.
  }
}

function passtZurSuche(m: NachrichtenMeldung, q: string): boolean {
  return enthaelt(normalisiere(m.titel), q) || enthaelt(normalisiere(m.grund), q);
}

/** Topics as chips; the same in the view and in the settings. */
export function ThemenChips({
  themen,
  onWechsel,
  id,
}: {
  themen: NachrichtenThema[];
  onWechsel: (thema: string, an: boolean) => void;
  id?: string;
}) {
  return (
    <div className="nachrichten-themen" id={id} role="group" aria-label="Themen der Nachrichten">
      {themen.map((t) => (
        <button
          key={t.name}
          type="button"
          className="nachrichten-chip"
          aria-pressed={t.an}
          onClick={() => onWechsel(t.name, !t.an)}
        >
          {t.name}
        </button>
      ))}
    </div>
  );
}

/**
 * The news line on "Heute". Titles and reasons are foreign text: they go in as React text, and
 * formulas in a title only through KaTeX, which escapes the rest. A network failure shows nothing, the line keeps the last state.
 */
export function Nachrichten() {
  const [stand, setStand] = useState<NachrichtenStand | null>(null);
  const [offen, setOffen] = useState(false);
  const [filter, setFilter] = useState<NachrichtenFilter>("alle");
  const [suche, setSuche] = useState("");
  const [gelesen, setGelesen] = useState<Set<string>>(ladeGelesen);
  const sucheRef = useRef<HTMLInputElement>(null);

  function holeNeu() {
    nachrichtenAktualisieren().then(setStand, () => undefined);
  }

  function oeffneMeldung(link: string) {
    setGelesen((alt) => {
      if (alt.has(link)) return alt;
      const neu = new Set(alt);
      neu.add(link);
      speichereGelesen(neu);
      return neu;
    });
    void nachrichtOeffnen(link).catch(() => undefined);
  }

  useEffect(() => {
    let aktiv = true;
    nachrichtenStand().then(
      (s) => {
        if (!aktiv) return;
        setStand(s);
        if (s.an) holeNeu();
      },
      () => undefined,
    );
    return () => {
      aktiv = false;
    };
  }, []);

  if (!stand) return null;

  if (!stand.an) {
    if (stand.angebot_weg) return null;
    return (
      <aside className="nachrichten-angebot" aria-label="Nachrichten einschalten">
        <p>Nachrichten aus Physik, Weltall und KI hier anzeigen? Erst dann ruft die App fremde Seiten ab.</p>
        <div className="nachrichten-angebot-knoepfe">
          <button
            type="button"
            onClick={() => {
              nachrichtenAnSetzen(true).then((s) => {
                setStand(s);
                holeNeu();
              }, () => undefined);
            }}
          >
            Einschalten
          </button>
          <button type="button" onClick={() => void nachrichtenAngebotWeg().then(setStand, () => undefined)}>
            Nein danke
          </button>
        </div>
      </aside>
    );
  }

  const meldungen = stand.meldungen.filter((m) => m.link.startsWith("https://"));
  const alleAus = stand.themen.length > 0 && stand.themen.every((t) => !t.an);
  const q = normalisiere(suche.trim());
  const suchTreffer = q ? meldungen.filter((m) => passtZurSuche(m, q)) : meldungen;
  const ungelesenAnzahl = suchTreffer.filter((m) => !gelesen.has(m.link)).length;
  const gefiltert = filter === "ungelesen" ? suchTreffer.filter((m) => !gelesen.has(m.link)) : suchTreffer;

  return (
    <section className="nachrichten" aria-label="Nachrichten">
      <div className="nachrichten-kopf">
        <h2>Nachrichten</h2>
        <button
          type="button"
          className="nachrichten-einstellen"
          aria-expanded={offen}
          aria-controls="nachrichten-themen"
          onClick={() => setOffen(!offen)}
        >
          Einstellen
        </button>
      </div>
      {offen && (
        <ThemenChips
          id="nachrichten-themen"
          themen={stand.themen}
          onWechsel={(thema, an) => {
            nachrichtenThemaSetzen(thema, an).then((s) => {
              setStand(s);
              if (an) holeNeu();
            }, () => undefined);
          }}
        />
      )}
      {meldungen.length > 0 ? (
        <>
          <FilterLeiste
            name="nachrichten"
            optionen={[
              { wert: "alle", label: "Alle", anzahl: suchTreffer.length },
              { wert: "ungelesen", label: "Ungelesen", anzahl: ungelesenAnzahl },
            ]}
            wahl={filter}
            onWahl={setFilter}
            wahlLabel="Nachrichten filtern"
            suche={suche}
            onSuche={setSuche}
            sucheLabel="Nachrichten durchsuchen"
            platzhalter="Suchen …"
            sucheRef={sucheRef}
          />
          {gefiltert.length > 0 ? (
            <div className="nachrichten-liste">
              {gefiltert.map((m) => (
                <button
                  key={m.link}
                  type="button"
                  data-gelesen={gelesen.has(m.link) ? "true" : "false"}
                  onClick={() => oeffneMeldung(m.link)}
                >
                  <span>
                    <Formeltext text={m.titel} vertrauen="keins" />
                  </span>
                  <small>{m.grund}</small>
                </button>
              ))}
            </div>
          ) : (
            <FilterLeerZustand
              name="nachrichten"
              was="Nachrichten"
              suche={suche}
              filter={filter === "ungelesen" ? "Ungelesen" : undefined}
              onZuruecksetzen={() => {
                setFilter("alle");
                setSuche("");
                // The button that was clicked disappears.
                sucheRef.current?.focus();
              }}
            />
          )}
        </>
      ) : (
        <p className="nachrichten-leer">{alleAus ? "Alle Themen sind aus." : "Noch keine Meldungen."}</p>
      )}
    </section>
  );
}
