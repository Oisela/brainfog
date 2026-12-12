import { useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { SymbolBild } from "../design/SymbolBild";
import type { MuendlichProtokollProps, MuendlichStand, MuendlichStil } from "./typen";
import "./pruefung.css";

const STAND_OPTIONEN: { wert: MuendlichStand; label: string }[] = [
  { wert: "sitzt", label: "Sitzt" },
  { wert: "wacklig", label: "Wacklig" },
  { wert: "nicht", label: "Sitzt nicht" },
];

const STIL_TEXT: Record<MuendlichStil, string> = {
  locker: "Locker",
  pruefer: "Prüfer",
  streng: "Streng",
};

function formatDauer(sekunden: number): string {
  const min = Math.max(1, Math.round(sekunden / 60));
  return `${min} min`;
}

function statusKlasse(stand: MuendlichStand): string {
  if (stand === "sitzt") return "status status-geloest";
  if (stand === "wacklig") return "status status-hilfe";
  return "status status-fehler";
}

function standLabel(stand: MuendlichStand): string {
  if (stand === "sitzt") return "Sitzt";
  if (stand === "wacklig") return "Wacklig";
  return "Sitzt nicht";
}

/**
 * Post-exam oral evaluation protocol.
 * Every topic rating ("sitzt / wacklig / sitzt nicht") is directly editable before saving
 * to the brain log ("Ins Gehirn übernehmen").
 */
export function MuendlichProtokoll({
  zustand = "normal",
  fach,
  stil,
  dauerSekunden,
  datumLabel,
  fazit,
  bewertungen,
  verlauf = [],
  uebernommen = false,
  lueckenEingeplant = false,
  fehlerText,
  onStandAendern,
  onUebernehmen,
  onLueckenEinplanen,
  onNeuePruefung,
  onFehlerAktion,
}: MuendlichProtokollProps) {
  const [offeneMuster, setOffeneMuster] = useState<Record<string, boolean>>({});

  if (zustand === "laden") {
    return (
      <section className="karte prf-zustand" role="status" aria-live="polite">
        <div className="prf-zustand-zeile">
          <span className="dreht" aria-hidden="true" />
          <span>Erstellt Prüfungs-Protokoll und Musterantworten …</span>
        </div>
        <p className="klein gedaempft">
          Alle abgefragten Themen werden nach Stärken und Hängern ausgewertet.
        </p>
      </section>
    );
  }

  if (zustand === "leer" || bewertungen.length === 0) {
    return (
      <section className="karte prf-zustand">
        <h2>Noch kein Protokoll vorhanden</h2>
        <p className="klein gedaempft">
          Schließe zuerst eine mündliche Prüfung ab, um Bewertungen, Musterantworten und den
          Abgleich mit deinem Gehirn zu sehen.
        </p>
        <button type="button" className="primaer mit-symbol" onClick={onNeuePruefung}>
          <SymbolBild name="weiter" groesse={16} />
          Mündliche Prüfung starten
        </button>
      </section>
    );
  }

  if (zustand === "fehler") {
    return (
      <section className="karte prf-zustand" role="alert">
        <div className="prf-hinweis-streifen prf-hinweis-fehler">
          <span className="fehler">
            {fehlerText ??
              "Das Protokoll konnte nicht ins Lern-Log geschrieben werden. Deine Anpassungen bleiben erhalten."}
          </span>
        </div>
        <div className="zeile-knoepfe">
          {onFehlerAktion && (
            <button type="button" className="primaer" onClick={onFehlerAktion}>
              Erneut speichern
            </button>
          )}
          <button type="button" onClick={onNeuePruefung}>
            Neue Prüfung starten
          </button>
        </div>
      </section>
    );
  }

  const anzahlSitzt = bewertungen.filter((b) => b.stand === "sitzt").length;
  const anzahlWacklig = bewertungen.filter((b) => b.stand === "wacklig").length;
  const anzahlNicht = bewertungen.filter((b) => b.stand === "nicht").length;
  const geaendertAnzahl = bewertungen.filter((b) => b.stand !== b.urspruenglicherStand).length;

  return (
    <section className="karte prf-seite">
      <div className="prf-kopf">
        <div className="prf-kopf-text">
          <h2>Prüfungs-Protokoll · {fach}</h2>
          <p className="prf-untertitel">
            {datumLabel} · Dauer {formatDauer(dauerSekunden)} · Modus: {STIL_TEXT[stil]}
          </p>
        </div>
        <div className="zeile">
          <span className="status status-geloest">{anzahlSitzt} sitzen</span>
          <span className="status status-hilfe">{anzahlWacklig} wacklig</span>
          <span className="status status-fehler">{anzahlNicht} sitzt nicht</span>
        </div>
      </div>

      <p className="prf-aufgabe-text">{fazit}</p>

      {uebernommen && (
        <div className="prf-hinweis-streifen prf-hinweis-erfolg" role="status" aria-live="polite">
          <span className="status status-geloest">
            Ergebnisse ins Gehirn übernommen ({bewertungen.length} Themen als Beleg vermerkt)
          </span>
          {lueckenEingeplant && (
            <span className="chip">Lücken zur Nacharbeit vorgemerkt</span>
          )}
        </div>
      )}

      <div className="prf-abschnitt-kopf">
        <div className="zeile">
          <h3>Bewertung je Thema</h3>
          <Hilfe
            name="Bewertung korrigierbar"
            text="Falls der Prüfer eine Antwort zu streng oder zu mild bewertet hat, kannst du jedes Thema vor dem Übernehmen direkt umstellen."
          />
        </div>
        {geaendertAnzahl > 0 && (
          <span className="chip">{geaendertAnzahl} selbst angepasst</span>
        )}
      </div>

      <div className="prf-protokoll-liste">
        {bewertungen.map((eintrag) => {
          const angepasst = eintrag.stand !== eintrag.urspruenglicherStand;
          const musterOffen = Boolean(offeneMuster[eintrag.id]);
          return (
            <article key={eintrag.id} className="prf-protokoll-zeile">
              <div className="prf-protokoll-zeile-kopf">
                <div className="zeile">
                  <strong>{eintrag.thema}</strong>
                  {eintrag.vorherStand && (
                    <span className="chip">Vorher: {eintrag.vorherStand}</span>
                  )}
                  <span className={statusKlasse(eintrag.stand)}>
                    {standLabel(eintrag.stand)}
                  </span>
                  {angepasst && <span className="chip">angepasst</span>}
                </div>

                <div
                  className="auswahl"
                  role="group"
                  aria-label={`Bewertung für ${eintrag.thema}`}
                >
                  {STAND_OPTIONEN.map((opt) => (
                    <button
                      key={opt.wert}
                      type="button"
                      aria-pressed={eintrag.stand === opt.wert}
                      disabled={uebernommen}
                      onClick={() => onStandAendern(eintrag.id, opt.wert)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="prf-protokoll-details">
                <div>
                  <span className="etikett">Stärke: </span>
                  <span>{eintrag.staerke}</span>
                </div>
                <div>
                  <span className="etikett">Lücke: </span>
                  <span>{eintrag.luecke}</span>
                </div>
              </div>

              {eintrag.musterAntwort && (
                <div>
                  <button
                    type="button"
                    className="verweis"
                    aria-expanded={musterOffen}
                    onClick={() =>
                      setOffeneMuster((alt) => ({ ...alt, [eintrag.id]: !alt[eintrag.id] }))
                    }
                  >
                    {musterOffen ? "Muster-Antwort ausblenden" : "Kurze Muster-Antwort anzeigen"}
                  </button>
                  {musterOffen && (
                    <div className="prf-muster-box">{eintrag.musterAntwort}</div>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </div>

      {verlauf.length > 0 && (
        <details className="prf-transkript-klapp">
          <summary>Gesprächs-Transkript einblenden ({verlauf.length} Beiträge)</summary>
          <div className="prf-verlauf">
            {verlauf.map((eintrag) => (
              <div
                key={eintrag.id}
                className={`prf-nachricht ${
                  eintrag.rolle === "lernender" ? "prf-nachricht-lernender" : ""
                }`}
              >
                <div className="prf-nachricht-kopf">
                  <strong>{eintrag.rolle === "pruefer" ? "Prüfer" : "Deine Antwort"}</strong>
                  <span>{eintrag.zeitLabel}</span>
                </div>
                <p className="prf-nachricht-text">{eintrag.text}</p>
              </div>
            ))}
          </div>
        </details>
      )}

      <div className="prf-fuss">
        <div className="zeile-knoepfe">
          <button
            type="button"
            className="mit-symbol"
            disabled={anzahlWacklig + anzahlNicht === 0 || lueckenEingeplant}
            onClick={onLueckenEinplanen}
          >
            <SymbolBild name="aufgaben" groesse={16} />
            {lueckenEingeplant ? "Lücken eingeplant" : "Lücken nacharbeiten"}
          </button>
          <button type="button" className="mit-symbol" onClick={onNeuePruefung}>
            <SymbolBild name="wiederholen" groesse={16} />
            Neue Prüfung starten
          </button>
        </div>

        <button
          type="button"
          className="primaer mit-symbol"
          disabled={uebernommen}
          onClick={onUebernehmen}
        >
          <SymbolBild name="gehirn" groesse={16} />
          {uebernommen ? "Ins Gehirn übernommen" : "Ins Gehirn übernehmen"}
        </button>
      </div>
    </section>
  );
}
