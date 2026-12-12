import type { KeyboardEvent } from "react";
import { Hilfe } from "../design/Hilfe";
import { SymbolBild } from "../design/SymbolBild";
import type { MuendlichSitzungProps, MuendlichStil } from "./typen";
import "./pruefung.css";

function formatZeit(sekunden: number): string {
  const s = Math.max(0, Math.floor(sekunden));
  const min = Math.floor(s / 60);
  const sek = s % 60;
  return `${String(min).padStart(2, "0")}:${String(sek).padStart(2, "0")}`;
}

const STIL_TEXT: Record<MuendlichStil, string> = {
  locker: "Locker",
  pruefer: "Prüfer",
  streng: "Streng",
};

/**
 * Live oral exam session view.
 * Shows examiner question, live transcript or typing box, voice/typing toggle,
 * "Weiter ohne Antwort", "Umformulieren", and "Prüfung beenden".
 */
export function MuendlichSitzung({
  zustand = "normal",
  fach,
  stil,
  modus,
  blindesLos = false,
  mitWhiteboard = false,
  restSekunden,
  pausiert,
  mikroAktiv,
  vorlesenAn,
  verlauf,
  aktuelleFrage,
  transkriptLive,
  prueferDenkt = false,
  fehler,
  onModusWechseln,
  onMikroToggle,
  onVorlesenToggle,
  onPauseToggle,
  onTranskriptAendern,
  onAntwortSenden,
  onWeiterOhneAntwort,
  onUmformulieren,
  onBeenden,
  onFehlerAktion,
}: MuendlichSitzungProps) {
  if (zustand === "laden") {
    return (
      <section className="karte prf-zustand" role="status" aria-live="polite">
        <div className="prf-zustand-zeile">
          <span className="dreht" aria-hidden="true" />
          <span>Prüfer denkt nach und formuliert die nächste Frage …</span>
        </div>
        <p className="klein gedaempft">
          Die Uhr pausiert kurz, bis die Frage vollständig steht.
        </p>
      </section>
    );
  }

  if (zustand === "leer" || !aktuelleFrage) {
    return (
      <section className="karte prf-zustand">
        <h2>Keine laufende mündliche Prüfung</h2>
        <p className="klein gedaempft">
          Starte eine neue mündliche Prüfung in der Konfiguration, um das Live-Gespräch zu öffnen.
        </p>
        <button type="button" className="primaer mit-symbol" onClick={onBeenden}>
          <SymbolBild name="weiter" groesse={16} />
          Zur Auswertung / Start
        </button>
      </section>
    );
  }

  if (zustand === "fehler") {
    const mikroFehler = !fehler || fehler.typ === "mikrofon";
    return (
      <section className="karte prf-zustand" role="alert">
        <div className="prf-hinweis-streifen prf-hinweis-fehler">
          <span className="fehler">
            {fehler?.meldung ??
              "Kein Mikrofon erreichbar oder stummgeschaltet. Du kannst die laufende Prüfung nahtlos per Tippen fortsetzen."}
          </span>
        </div>
        <div className="zeile-knoepfe">
          {mikroFehler ? (
            <button
              type="button"
              className="primaer mit-symbol"
              onClick={() => onModusWechseln("tippen")}
            >
              <SymbolBild name="text" groesse={16} />
              Auf Tippen wechseln
            </button>
          ) : (
            onFehlerAktion && (
              <button type="button" className="primaer mit-symbol" onClick={onFehlerAktion}>
                <SymbolBild name="verbindung" groesse={16} />
                Verbindungen prüfen
              </button>
            )
          )}
          <button type="button" onClick={onBeenden}>
            Prüfung beenden
          </button>
        </div>
      </section>
    );
  }

  function handleKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter" && transkriptLive.trim() && !prueferDenkt) {
      e.preventDefault();
      onAntwortSenden(transkriptLive.trim());
    }
  }

  return (
    <div className="prf-probe-rahmen">
      <header className="prf-probe-kopf">
        <div className="prf-probe-titel">
          <div className="zeile">
            <h2>Mündliche Prüfung · {fach}</h2>
            <span className="chip">
              Frage {aktuelleFrage.nr} / {aktuelleFrage.gesamt}
            </span>
            <span className="chip">
              {blindesLos ? "Thema verdeckt (Blindes Los)" : aktuelleFrage.thema}
            </span>
            <span className="chip">Modus: {STIL_TEXT[stil]}</span>
          </div>
          <p className="klein gedaempft">
            Keine Hilfe während des Gesprächs — Musterantworten erscheinen nach dem Beenden im
            Protokoll.
          </p>
        </div>

        <div className="prf-uhr-block">
          <span className={`prf-uhr-wert ${pausiert ? "prf-uhr-pausiert" : ""}`}>
            <SymbolBild name="uhr" groesse={16} />
            {restSekunden === null ? "Offen" : formatZeit(restSekunden)}
          </span>

          <button
            type="button"
            className="symbol-knopf"
            aria-label={vorlesenAn ? "Vorlesen ausschalten" : "Vorlesen einschalten"}
            aria-pressed={vorlesenAn}
            onClick={onVorlesenToggle}
          >
            <SymbolBild name={vorlesenAn ? "vorlesen" : "vorlesen_aus"} groesse={18} />
          </button>

          <button type="button" className="mit-symbol" onClick={onPauseToggle}>
            <SymbolBild name={pausiert ? "weiter" : "pause"} groesse={16} />
            {pausiert ? "Weiter" : "Pause"}
          </button>

          <button type="button" className="gefahr mit-symbol" onClick={onBeenden}>
            <SymbolBild name="haken" groesse={16} />
            Prüfung beenden
          </button>
        </div>
      </header>

      {pausiert && (
        <div className="prf-hinweis-streifen" role="status">
          <span>Gespräch pausiert. Mikrofon und Uhr ruhen.</span>
          <button type="button" className="mit-symbol" onClick={onPauseToggle}>
            <SymbolBild name="weiter" groesse={15} />
            Gespräch fortsetzen
          </button>
        </div>
      )}

      <div className={`prf-sitzung-raster ${mitWhiteboard ? "prf-mit-tafel" : ""}`}>
        <div className="prf-spalte">
          {/* Active examiner question */}
          <section className="karte prf-frage-karte" aria-label="Aktuelle Prüfer-Frage">
            <div className="prf-abschnitt-kopf">
              <div className="zeile">
                <span className="etikett">
                  Prüfer ·{" "}
                  {aktuelleFrage.nachfrageNr > 0
                    ? `Nachfrage ${aktuelleFrage.nachfrageNr} von ${aktuelleFrage.maxNachfragen}`
                    : "Hauptfrage"}
                </span>
                {prueferDenkt && (
                  <span className="prf-zustand-zeile" role="status">
                    <span className="dreht" aria-hidden="true" />
                    Prüfer denkt nach …
                  </span>
                )}
              </div>
              <Hilfe
                name="Prüfer-Regeln"
                text="Der Prüfer stellt Verständnis- und Nachbohr-Fragen ohne Tipps. Mit „Weiter ohne Antwort“ wird das Thema sachlich als Lücke vermerkt."
              />
            </div>

            <p className="prf-frage-text">{aktuelleFrage.frage}</p>

            <div className="zeile-knoepfe">
              <button
                type="button"
                className="mit-symbol"
                disabled={pausiert || prueferDenkt}
                onClick={onUmformulieren}
              >
                <SymbolBild name="wiederholen" groesse={15} />
                Umformulieren
              </button>
              <button
                type="button"
                className="mit-symbol"
                disabled={pausiert || prueferDenkt}
                onClick={onWeiterOhneAntwort}
              >
                <SymbolBild name="weiter" groesse={15} />
                Weiter ohne Antwort
              </button>
            </div>
          </section>

          {/* Conversation transcript */}
          <section className="karte prf-spalte" aria-label="Gesprächsverlauf">
            <div className="prf-abschnitt-kopf">
              <h3>Gesprächsverlauf</h3>
              <span className="klein gedaempft">{verlauf.length} Beiträge</span>
            </div>

            <div className="prf-verlauf">
              {verlauf.map((eintrag) => (
                <article
                  key={eintrag.id}
                  className={`prf-nachricht ${
                    eintrag.rolle === "lernender" ? "prf-nachricht-lernender" : ""
                  }`}
                >
                  <div className="prf-nachricht-kopf">
                    <span>
                      <strong>{eintrag.rolle === "pruefer" ? "Prüfer" : "Deine Antwort"}</strong>
                      {eintrag.art === "nachfrage" && " · Nachfrage"}
                      {eintrag.art === "umformuliert" && " · Umformuliert"}
                      {eintrag.art === "uebersprungen" && " · Weiter ohne Antwort"}
                    </span>
                    <span>{eintrag.zeitLabel}</span>
                  </div>
                  <p className="prf-nachricht-text">{eintrag.text}</p>
                </article>
              ))}
            </div>
          </section>

          {/* Input bar: voice live transcript or typing */}
          <section className="karte prf-spalte" aria-label="Deine Antwort">
            <div className="prf-mikro-zeile">
              <div className="auswahl" role="group" aria-label="Eingabe-Modus wechseln">
                <button
                  type="button"
                  className="mit-symbol"
                  aria-pressed={modus === "stimme"}
                  onClick={() => onModusWechseln("stimme")}
                >
                  <SymbolBild name="mikrofon" groesse={14} />
                  Stimme
                </button>
                <button
                  type="button"
                  className="mit-symbol"
                  aria-pressed={modus === "tippen"}
                  onClick={() => onModusWechseln("tippen")}
                >
                  <SymbolBild name="text" groesse={14} />
                  Tippen
                </button>
              </div>

              {modus === "stimme" && (
                <div className="zeile">
                  <button
                    type="button"
                    className="mit-symbol prf-mikro-knopf"
                    aria-pressed={mikroAktiv}
                    disabled={pausiert || prueferDenkt}
                    onClick={onMikroToggle}
                  >
                    <SymbolBild name={mikroAktiv ? "live" : "mikrofon"} groesse={16} />
                    {mikroAktiv ? "Hört zu · Aufnahme stoppen" : "Sprechen starten"}
                  </button>
                </div>
              )}
            </div>

            <textarea
              className="prf-eingabe-feld"
              aria-label={
                modus === "stimme"
                  ? "Live-Transkript deiner gesprochenen Antwort"
                  : "Schriftliche Antwort an den Prüfer"
              }
              placeholder={
                modus === "stimme"
                  ? "Live-Transkript erscheint hier beim Sprechen (kann vor dem Absenden kurz korrigiert werden) …"
                  : "Erkläre deinen Gedankengang klar und knapp …"
              }
              value={transkriptLive}
              disabled={pausiert || prueferDenkt}
              onChange={(e) => onTranskriptAendern(e.target.value)}
              onKeyDown={handleKeyDown}
            />

            <div className="prf-fuss">
              <span className="klein gedaempft">
                {modus === "stimme"
                  ? mikroAktiv
                    ? "Spracherkennung aktiv — Text-Transkript wird im Protokoll gespeichert, kein Audio."
                    : "Klicke auf „Sprechen starten“ oder wechsle auf „Tippen“."
                  : "Kein Audio aktiv · Absenden mit Strg+Enter"}
              </span>

              <button
                type="button"
                className="primaer mit-symbol"
                disabled={pausiert || prueferDenkt || !transkriptLive.trim()}
                onClick={() => onAntwortSenden(transkriptLive.trim())}
              >
                <SymbolBild name="weiter" groesse={16} />
                Antwort absenden
                <kbd>Strg+↵</kbd>
              </button>
            </div>
          </section>
        </div>

        {mitWhiteboard && (
          <aside className="karte prf-tafel-vorschau" aria-label="Begleit-Whiteboard">
            <div className="prf-abschnitt-kopf">
              <h3>Tafel / Skizze</h3>
              <span className="status status-laeuft">Prüfer sieht mit</span>
            </div>
            <div className="prf-tafel-flaeche">
              <div className="stapel">
                <span className="etikett">Kurz-Herleitung</span>
                <p className="mono">H = p²/(2m) + ½ m ω² x² = ℏω (a† a + ½)</p>
                <p className="klein gedaempft">
                  Skizzen und Gleichungen auf dem Whiteboard stehen dem Prüfer direkt als Kontext
                  zur Verfügung.
                </p>
              </div>
              <div className="zeile">
                <span className="chip">
                  <SymbolBild name="stift" groesse={14} />
                  Stift bereit
                </span>
                <span className="chip">
                  <SymbolBild name="formel" groesse={14} />
                  Formelblock
                </span>
              </div>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}
