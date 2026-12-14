import { useEffect, useState } from "react";
import { Formeltext } from "../markdown/Formeltext";
import {
  nachrichtenAktualisieren,
  nachrichtenAngebotWeg,
  nachrichtenAnSetzen,
  nachrichtenStand,
  nachrichtenThemaSetzen,
  nachrichtOeffnen,
  type NachrichtenStand,
  type NachrichtenThema,
} from "./befehle";
import "./nachrichten.css";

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

  function holeNeu() {
    nachrichtenAktualisieren().then(setStand, () => undefined);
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
        <div className="nachrichten-liste">
          {meldungen.map((m) => (
            <button key={m.link} type="button" onClick={() => void nachrichtOeffnen(m.link).catch(() => undefined)}>
              <span>
                <Formeltext text={m.titel} vertrauen="keins" />
              </span>
              <small>{m.grund}</small>
            </button>
          ))}
        </div>
      ) : (
        <p className="nachrichten-leer">{alleAus ? "Alle Themen sind aus." : "Noch keine Meldungen."}</p>
      )}
    </section>
  );
}
