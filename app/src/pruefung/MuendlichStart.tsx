import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import type {
  MuendlichDauer,
  MuendlichEingabe,
  MuendlichStartProps,
  MuendlichStil,
  MuendlichThemenWahl,
} from "./typen";
import "./pruefung.css";

const STIL_OPTIONEN: { wert: MuendlichStil; label: string; hinweis: string }[] = [
  {
    wert: "locker",
    label: "Locker",
    hinweis: "Wohlwollend-nachfragend: gibt Raum zum Sortieren, hakt freundlich bei Unklarheiten nach.",
  },
  {
    wert: "pruefer",
    label: "Prüfer",
    hinweis: "Realistischer Uni-Standard: offene Verständnisfragen und 1–2 gezielte Nachbohr-Fragen ohne Hilfe.",
  },
  {
    wert: "streng",
    label: "Streng",
    hinweis: "Streng-bohrend: prüft Grenzfälle, Dimensionen und Gegenbeispiele konsequent bis zur Lücke.",
  },
];

const THEMEN_WAHL_OPTIONEN: { wert: MuendlichThemenWahl; label: string }[] = [
  { wert: "ganzes_fach", label: "Ganzes Fach" },
  { wert: "wahrscheinlich", label: "Prüfungswahrscheinlich" },
  { wert: "schwach", label: "Schwache Themen" },
  { wert: "eigene", label: "Eigene Auswahl" },
];

const DAUER_OPTIONEN: { wert: MuendlichDauer; label: string }[] = [
  { wert: 15, label: "15 min" },
  { wert: 30, label: "30 min" },
  { wert: 45, label: "45 min" },
  { wert: 0, label: "Offen" },
];

function mkKlasse(stand: "A" | "H" | "C" | "Offen"): string {
  if (stand === "A") return "mk mk-a";
  if (stand === "H") return "mk mk-h";
  if (stand === "C") return "mk mk-c";
  return "mk mk-offen";
}

/**
 * Configuration screen for the oral exam (Feynman examiner mode).
 * Selects subject, topic scope, examiner style (Locker / Prüfer / Streng), duration,
 * voice vs. typing input, and optional whiteboard / blind draw switches.
 */
export function MuendlichStart({
  zustand = "normal",
  verfuegbareFaecher,
  themenOptionen,
  konfig,
  fehlerText,
  onKonfigAendern,
  onStarten,
  onFehlerAktion,
}: MuendlichStartProps) {
  if (zustand === "laden") {
    return (
      <section className="karte prf-zustand" role="status" aria-live="polite">
        <div className="prf-zustand-zeile">
          <span className="dreht" aria-hidden="true" />
          <span>Lädt Themen und Lernstand für die mündliche Prüfung …</span>
        </div>
        <p className="klein gedaempft">
          Abgefragte Themen und aktuelle Stufen aus dem Gehirn werden zusammengestellt.
        </p>
      </section>
    );
  }

  if (zustand === "leer" || themenOptionen.length === 0) {
    return (
      <section className="karte prf-zustand">
        <h2>Noch keine Themen für eine mündliche Prüfung</h2>
        <p className="klein gedaempft">
          Lege zuerst ein Fach mit Themen oder eine Altprüfung an, damit der Prüfer gezielte
          Verständnisfragen ziehen kann.
        </p>
        {onFehlerAktion && (
          <button type="button" className="primaer mit-symbol" onClick={onFehlerAktion}>
            <SymbolBild name="faecher" groesse={16} />
            Zu den Fächern
          </button>
        )}
      </section>
    );
  }

  if (zustand === "fehler") {
    return (
      <section className="karte prf-zustand" role="alert">
        <div className="prf-hinweis-streifen prf-hinweis-fehler">
          <span className="fehler">
            {fehlerText ??
              "Keine aktive KI-Verbindung für das Prüfungsgespräch gefunden. Prüfe deine Verbindungen in den Einstellungen."}
          </span>
        </div>
        <div className="zeile-knoepfe">
          {onFehlerAktion && (
            <button type="button" className="primaer mit-symbol" onClick={onFehlerAktion}>
              <SymbolBild name="verbindung" groesse={16} />
              Verbindungen prüfen
            </button>
          )}
        </div>
      </section>
    );
  }

  const aktiverStil =
    STIL_OPTIONEN.find((s) => s.wert === konfig.stil) ?? STIL_OPTIONEN[1];

  function toggleThema(name: string) {
    const drin = konfig.ausgewaehlteThemen.includes(name);
    const naechste = drin
      ? konfig.ausgewaehlteThemen.filter((t) => t !== name)
      : [...konfig.ausgewaehlteThemen, name];
    onKonfigAendern({ ...konfig, themenWahl: "eigene", ausgewaehlteThemen: naechste });
  }

  const kannStarten =
    konfig.themenWahl !== "eigene" || konfig.ausgewaehlteThemen.length > 0;

  return (
    <section className="karte prf-muendlich-konfig">
      <div className="prf-kopf">
        <div className="prf-kopf-text">
          <h2>Mündliche Prüfung konfigurieren</h2>
          <p className="prf-untertitel">
            Offene Verständnisfragen ohne Hilfestellung während des Gesprächs. Auswertung und
            Musterantworten folgen im Abschluss-Protokoll.
          </p>
        </div>
      </div>

      <div className="prf-feld">
        <label htmlFor="prf-muendlich-fach">Fach</label>
        <select
          id="prf-muendlich-fach"
          value={konfig.fach}
          onChange={(e) => onKonfigAendern({ ...konfig, fach: e.target.value })}
        >
          {verfuegbareFaecher.map((fach) => (
            <option key={fach} value={fach}>
              {fach}
            </option>
          ))}
        </select>
      </div>

      <div className="prf-konfig-zeile">
        <span className="etikett">Themenbereich</span>
        <div className="auswahl" role="group" aria-label="Themenbereich">
          {THEMEN_WAHL_OPTIONEN.map((opt) => (
            <button
              key={opt.wert}
              type="button"
              aria-pressed={konfig.themenWahl === opt.wert}
              onClick={() => onKonfigAendern({ ...konfig, themenWahl: opt.wert })}
            >
              {opt.label}
            </button>
          ))}
        </div>

        <div className="prf-themen-liste">
          {themenOptionen.map((thema) => {
            const markiert =
              konfig.themenWahl !== "eigene" ||
              konfig.ausgewaehlteThemen.includes(thema.name);
            return (
              <div key={thema.name} className="prf-thema-eintrag">
                <label className="prf-thema-label">
                  {konfig.themenWahl === "eigene" && (
                    <input
                      type="checkbox"
                      checked={markiert}
                      onChange={() => toggleThema(thema.name)}
                    />
                  )}
                  <span className={mkKlasse(thema.standLabel)}>
                    {thema.standLabel === "Offen" ? "–" : thema.standLabel}
                  </span>
                  <span>{thema.name}</span>
                </label>
                <span className="klein gedaempft">{thema.wahrscheinlichkeit}</span>
              </div>
            );
          })}
        </div>
      </div>

      <div className="prf-konfig-zeile">
        <span className="etikett">Prüfer-Modus</span>
        <div className="auswahl" role="group" aria-label="Prüfer-Modus">
          {STIL_OPTIONEN.map((opt) => (
            <button
              key={opt.wert}
              type="button"
              aria-pressed={konfig.stil === opt.wert}
              onClick={() => onKonfigAendern({ ...konfig, stil: opt.wert })}
            >
              {opt.label}
            </button>
          ))}
        </div>
        <p className="klein gedaempft">{aktiverStil.hinweis}</p>
      </div>

      <div className="prf-meta-gitter">
        <div className="prf-konfig-zeile">
          <span className="etikett">Dauer</span>
          <div className="auswahl" role="group" aria-label="Prüfungsdauer">
            {DAUER_OPTIONEN.map((opt) => (
              <button
                key={opt.wert}
                type="button"
                aria-pressed={konfig.dauerMin === opt.wert}
                onClick={() => onKonfigAendern({ ...konfig, dauerMin: opt.wert })}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="prf-konfig-zeile">
          <span className="etikett">Antwort-Art</span>
          <div className="auswahl" role="group" aria-label="Sprache oder Tippen">
            {(
              [
                { wert: "stimme", label: "Stimme (Live)", symbol: "mikrofon" },
                { wert: "tippen", label: "Tippen", symbol: "text" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.wert}
                type="button"
                className="mit-symbol"
                aria-pressed={konfig.eingabe === opt.wert}
                onClick={() =>
                  onKonfigAendern({ ...konfig, eingabe: opt.wert as MuendlichEingabe })
                }
              >
                <SymbolBild name={opt.symbol} groesse={14} />
                {opt.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="stapel">
        <div className="zeile">
          <Schalter
            an={konfig.mitWhiteboard}
            onWechsel={(an) => onKonfigAendern({ ...konfig, mitWhiteboard: an })}
          >
            Mit Whiteboard (für Herleitungen &amp; Skizzen)
          </Schalter>
          <Hilfe
            name="Whiteboard in der mündlichen Prüfung"
            text="Blende neben dem Gespräch eine Tafelfläche ein. Der Prüfer sieht deine Herleitung und fragt gezielt zu einzelnen Schritten nach."
          />
        </div>
        <div className="zeile">
          <Schalter
            an={konfig.blindesLos}
            onWechsel={(an) => onKonfigAendern({ ...konfig, blindesLos: an })}
          >
            Blindes Los (Themenname während der Frage verdecken)
          </Schalter>
        </div>
      </div>

      <div className="prf-fuss">
        <span className="klein gedaempft">
          {konfig.themenWahl === "eigene"
            ? `${konfig.ausgewaehlteThemen.length} Thema/Themen gewählt`
            : `${themenOptionen.length} Themen im Pool`}
          {" · "}
          {konfig.eingabe === "stimme" ? "Stimme jederzeit auf Tippen wechselbar" : "Schriftlicher Modus (z. B. Bibliothek)"}
        </span>

        <button
          type="button"
          className="primaer mit-symbol"
          disabled={!kannStarten}
          onClick={() => onStarten(konfig)}
        >
          <SymbolBild name="weiter" groesse={16} />
          Mündliche Prüfung starten
        </button>
      </div>
    </section>
  );
}
