import { useId } from "react";
import { Dialog } from "../design/Dialog";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import type { AltpruefungAufgabeEntwurf, AltpruefungImportDialogProps } from "./typen";
import "./pruefung.css";

/**
 * PDF import assistant for past exams (Altprüfungen).
 * Detects page numbers automatically; optional 1-click frame marking per task.
 * Pure props component — data and persistence live in the parent / backend layer.
 */
export function AltpruefungImportDialog({
  zustand = "normal",
  entwurf,
  verfuegbareFaecher,
  verfuegbareThemen,
  ladeText = "Liest Altprüfung aus PDF …",
  fehler,
  gespeichertHinweis,
  alsDialog = false,
  onPdfWaehlen,
  onEntwurfAendern,
  onRahmenMarkieren,
  onSpeichern,
  onAbbrechen,
  onFehlerAktion,
}: AltpruefungImportDialogProps) {
  const titelId = useId();

  function feldAendern<K extends keyof NonNullable<typeof entwurf>>(
    schluessel: K,
    wert: NonNullable<typeof entwurf>[K],
  ) {
    if (!entwurf) return;
    onEntwurfAendern({ ...entwurf, [schluessel]: wert });
  }

  function aufgabeAendern(
    aufgabeId: string,
    teil: Partial<AltpruefungAufgabeEntwurf>,
  ) {
    if (!entwurf) return;
    const aufgaben = entwurf.aufgaben.map((a) =>
      a.id === aufgabeId ? { ...a, ...teil } : a,
    );
    const gesamtpunkte = aufgaben.reduce((sum, a) => sum + (Number.isFinite(a.punkte) ? a.punkte : 0), 0);
    onEntwurfAendern({ ...entwurf, aufgaben, gesamtpunkte });
  }

  function aufgabeHinzufuegen() {
    if (!entwurf) return;
    const nr = String(entwurf.aufgaben.length + 1);
    const neueAufgabe: AltpruefungAufgabeEntwurf = {
      id: `aufgabe-${Date.now()}-${entwurf.aufgaben.length + 1}`,
      nr,
      titel: entwurf.aufgespart ? `Teilaufgabe ${nr} (verdeckt)` : "",
      punkte: 5,
      thema: verfuegbareThemen[0] ?? "",
      seite: Math.min(entwurf.seitenAnzahl, entwurf.aufgaben.length + 1),
      rahmenGesetzt: false,
    };
    const aufgaben = [...entwurf.aufgaben, neueAufgabe];
    const gesamtpunkte = aufgaben.reduce((sum, a) => sum + a.punkte, 0);
    onEntwurfAendern({ ...entwurf, aufgaben, gesamtpunkte });
  }

  function aufgabeEntfernen(aufgabeId: string) {
    if (!entwurf) return;
    const aufgaben = entwurf.aufgaben.filter((a) => a.id !== aufgabeId);
    const gesamtpunkte = aufgaben.reduce((sum, a) => sum + a.punkte, 0);
    onEntwurfAendern({ ...entwurf, aufgaben, gesamtpunkte });
  }

  const punkteSumme = entwurf
    ? entwurf.aufgaben.reduce((sum, a) => sum + (Number.isFinite(a.punkte) ? a.punkte : 0), 0)
    : 0;
  const rahmenAnzahl = entwurf
    ? entwurf.aufgaben.filter((a) => a.rahmenGesetzt).length
    : 0;

  const inhalt = (
    <section className="karte prf-import-karte" aria-labelledby={titelId}>
      <div className="prf-kopf">
        <div className="prf-kopf-text">
          <h2 id={titelId}>Altprüfung aus PDF importieren</h2>
          <p className="prf-untertitel">
            Seitennummern werden automatisch erkannt. Rahmen für Ausschnitte kannst du pro Aufgabe
            optional mit einem Klick setzen.
          </p>
        </div>
        {entwurf && zustand === "normal" && (
          <div className="zeile-knoepfe">
            <span className="chip">
              <SymbolBild name="notizen" groesse={14} />
              {entwurf.dateiName} · {entwurf.seitenAnzahl} S.
            </span>
            <button type="button" className="mit-symbol" onClick={onPdfWaehlen}>
              <SymbolBild name="ordner" groesse={16} />
              Andere PDF wählen
            </button>
          </div>
        )}
      </div>

      {zustand === "laden" && (
        <div className="prf-zustand" role="status" aria-live="polite">
          <div className="prf-zustand-zeile">
            <span className="dreht" aria-hidden="true" />
            <span>{ladeText}</span>
          </div>
          <p className="klein gedaempft">
            Prüfungsdaten, Punkteverteilung und PDF-Seitennummern werden ausgelesen. Du kannst alles
            vor dem Speichern anpassen.
          </p>
          <button type="button" onClick={onAbbrechen}>
            Abbrechen
          </button>
        </div>
      )}

      {zustand === "leer" && (
        <div className="prf-zustand">
          <h3>Noch keine Altprüfung gewählt</h3>
          <p className="klein gedaempft">
            Wähle ein Altprüfungs-PDF aus deinen Dateien oder lege eine externe PDF hinein.
            Metadaten, Punkte und Seitennummern werden automatisch erkannt.
          </p>
          <div className="zeile-knoepfe">
            <button type="button" className="primaer mit-symbol" onClick={onPdfWaehlen}>
              <SymbolBild name="ordner" groesse={16} />
              PDF wählen
            </button>
            <button type="button" onClick={onAbbrechen}>
              Schließen
            </button>
          </div>
        </div>
      )}

      {zustand === "fehler" && (
        <div className="prf-zustand" role="alert">
          <div className="prf-hinweis-streifen prf-hinweis-fehler">
            <span className="fehler">
              {fehler?.meldung ??
                "Kein KI-Zugang für das automatische Auslesen eingerichtet. Du kannst eine Verbindung aktivieren oder die Aufgaben von Hand eintragen."}
            </span>
          </div>
          <div className="zeile-knoepfe">
            {onFehlerAktion && (
              <button type="button" className="primaer mit-symbol" onClick={onFehlerAktion}>
                <SymbolBild name="verbindung" groesse={16} />
                {fehler?.aktionLabel ?? "Verbindungen öffnen"}
              </button>
            )}
            <button type="button" onClick={onPdfWaehlen}>
              Andere PDF wählen
            </button>
          </div>
        </div>
      )}

      {zustand === "normal" && entwurf && (
        <>
          {gespeichertHinweis && (
            <div className="prf-hinweis-streifen prf-hinweis-erfolg" role="status" aria-live="polite">
              <span className="status status-geloest">{gespeichertHinweis}</span>
            </div>
          )}

          <div className="prf-meta-gitter">
            <div className="prf-feld">
              <label htmlFor="prf-import-fach">Fach</label>
              <select
                id="prf-import-fach"
                value={entwurf.fach}
                onChange={(e) => feldAendern("fach", e.target.value)}
              >
                {verfuegbareFaecher.map((f) => (
                  <option key={f} value={f}>
                    {f}
                  </option>
                ))}
              </select>
            </div>

            <div className="prf-feld">
              <label htmlFor="prf-import-titel">Prüfungstitel</label>
              <input
                id="prf-import-titel"
                type="text"
                value={entwurf.titel}
                onChange={(e) => feldAendern("titel", e.target.value)}
              />
            </div>

            <div className="prf-feld">
              <label htmlFor="prf-import-pruefer">Prüfer</label>
              <input
                id="prf-import-pruefer"
                type="text"
                value={entwurf.pruefer}
                onChange={(e) => feldAendern("pruefer", e.target.value)}
              />
            </div>

            <div className="prf-feld">
              <label htmlFor="prf-import-datum">Datum</label>
              <input
                id="prf-import-datum"
                type="text"
                value={entwurf.datum}
                onChange={(e) => feldAendern("datum", e.target.value)}
              />
            </div>

            <div className="prf-feld">
              <label htmlFor="prf-import-dauer">Dauer (min)</label>
              <input
                id="prf-import-dauer"
                type="number"
                min={15}
                max={300}
                value={entwurf.dauerMin}
                onChange={(e) => feldAendern("dauerMin", Math.max(0, Number(e.target.value) || 0))}
              />
            </div>

            <div className="prf-feld">
              <label htmlFor="prf-import-punkte">Gesamtpunkte</label>
              <input
                id="prf-import-punkte"
                type="number"
                min={1}
                max={500}
                value={entwurf.gesamtpunkte}
                onChange={(e) =>
                  feldAendern("gesamtpunkte", Math.max(0, Number(e.target.value) || 0))
                }
              />
            </div>

            <div className="prf-feld prf-feld-breit">
              <label htmlFor="prf-import-hilfsmittel">Erlaubte Hilfsmittel</label>
              <input
                id="prf-import-hilfsmittel"
                type="text"
                value={entwurf.hilfsmittel}
                onChange={(e) => feldAendern("hilfsmittel", e.target.value)}
              />
            </div>
          </div>

          <div className="prf-hinweis-streifen">
            <div className="zeile">
              <Schalter
                an={entwurf.aufgespart}
                onWechsel={(an) => feldAendern("aufgespart", an)}
              >
                Als aufgespart (unberührt) anlegen
              </Schalter>
              <Hilfe
                name="Aufgesparte Altprüfung"
                text="Metadaten, Punkte, Themen und PDF-Seiten werden eingelesen, die eigentlichen Aufgabentexte bleiben bis zum Start der Probeprüfung verborgen."
              />
            </div>
            {entwurf.aufgespart && (
              <span className="status status-laeuft">Aufgabentexte bleiben verdeckt</span>
            )}
          </div>

          <div className="prf-abschnitt-kopf">
            <h3>Erkannte Teilaufgaben ({entwurf.aufgaben.length})</h3>
            <div className="zeile">
              <span className="chip">
                Summe: {punkteSumme} / {entwurf.gesamtpunkte} P.
              </span>
              <span className="chip">
                Rahmen markiert: {rahmenAnzahl} / {entwurf.aufgaben.length}
              </span>
            </div>
          </div>

          <div className="prf-tabelle-huelle">
            <table className="tabelle">
              <thead>
                <tr>
                  <th>Nr.</th>
                  <th>Aufgabe</th>
                  <th>Thema</th>
                  <th>Punkte</th>
                  <th>PDF-Seite</th>
                  <th>Ausschnitt</th>
                  <th aria-label="Entfernen" />
                </tr>
              </thead>
              <tbody>
                {entwurf.aufgaben.map((aufgabe) => (
                  <tr key={aufgabe.id}>
                    <td>
                      <input
                        type="text"
                        aria-label={`Nummer Aufgabe ${aufgabe.nr}`}
                        className="prf-nr-eingabe"
                        value={aufgabe.nr}
                        onChange={(e) => aufgabeAendern(aufgabe.id, { nr: e.target.value })}
                      />
                    </td>
                    <td>
                      {entwurf.aufgespart ? (
                        <span className="klein gedaempft">
                          Aufgabentext verborgen (aufgespart)
                        </span>
                      ) : (
                        <input
                          type="text"
                          aria-label={`Titel Aufgabe ${aufgabe.nr}`}
                          className="prf-tabelle-eingabe"
                          value={aufgabe.titel}
                          onChange={(e) => aufgabeAendern(aufgabe.id, { titel: e.target.value })}
                        />
                      )}
                    </td>
                    <td>
                      <select
                        aria-label={`Thema Aufgabe ${aufgabe.nr}`}
                        className="prf-tabelle-eingabe"
                        value={aufgabe.thema}
                        onChange={(e) => aufgabeAendern(aufgabe.id, { thema: e.target.value })}
                      >
                        {verfuegbareThemen.map((t) => (
                          <option key={t} value={t}>
                            {t}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td>
                      <input
                        type="number"
                        min={0}
                        max={200}
                        aria-label={`Punkte Aufgabe ${aufgabe.nr}`}
                        className="prf-zahl-eingabe"
                        value={aufgabe.punkte}
                        onChange={(e) =>
                          aufgabeAendern(aufgabe.id, {
                            punkte: Math.max(0, Number(e.target.value) || 0),
                          })
                        }
                      />
                    </td>
                    <td>
                      <div className="zeile">
                        <input
                          type="number"
                          min={1}
                          max={entwurf.seitenAnzahl}
                          aria-label={`PDF-Seite Aufgabe ${aufgabe.nr}`}
                          className="prf-zahl-eingabe"
                          value={aufgabe.seite}
                          onChange={(e) =>
                            aufgabeAendern(aufgabe.id, {
                              seite: Math.max(1, Number(e.target.value) || 1),
                            })
                          }
                        />
                        <span className="klein gedaempft">auto</span>
                      </div>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="mit-symbol prf-rahmen-knopf"
                        aria-pressed={aufgabe.rahmenGesetzt}
                        onClick={() => onRahmenMarkieren(aufgabe.id)}
                      >
                        <SymbolBild name={aufgabe.rahmenGesetzt ? "haken" : "ausschnitt"} groesse={15} />
                        {aufgabe.rahmenGesetzt ? "Rahmen gesetzt" : "Rahmen setzen"}
                      </button>
                    </td>
                    <td>
                      <button
                        type="button"
                        className="symbol-knopf"
                        aria-label={`Aufgabe ${aufgabe.nr} entfernen`}
                        onClick={() => aufgabeEntfernen(aufgabe.id)}
                      >
                        <SymbolBild name="papierkorb" groesse={16} />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="prf-fuss">
            <button type="button" className="mit-symbol" onClick={aufgabeHinzufuegen}>
              <SymbolBild name="plus" groesse={16} />
              Teilaufgabe hinzufügen
            </button>

            <div className="zeile-knoepfe">
              <button type="button" onClick={onAbbrechen}>
                Abbrechen
              </button>
              <button
                type="button"
                className="primaer mit-symbol"
                disabled={entwurf.aufgaben.length === 0}
                onClick={() => onSpeichern(entwurf)}
              >
                <SymbolBild name="haken" groesse={16} />
                Altprüfung speichern
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );

  if (alsDialog) {
    return (
      <Dialog onSchliessen={onAbbrechen} aria-labelledby={titelId}>
        {inhalt}
      </Dialog>
    );
  }

  return inhalt;
}
