import { useId, useState } from "react";
import { Dialog } from "../design/Dialog";
import { Hilfe } from "../design/Hilfe";
import { SymbolBild } from "../design/SymbolBild";
import type { ProbeSchreibAnsichtProps } from "./typen";
import "./pruefung.css";

function formatZeit(sekunden: number): string {
  const s = Math.max(0, Math.floor(sekunden));
  const std = Math.floor(s / 3600);
  const min = Math.floor((s % 3600) / 60);
  const sek = s % 60;
  const p = (n: number) => String(n).padStart(2, "0");
  return std > 0 ? `${p(std)}:${p(min)}:${p(sek)}` : `${p(min)}:${p(sek)}`;
}

/**
 * Written mock exam view with calm timer, split task sheet + answer/calculation editor,
 * task navigation with done/flagged marks, photo attachments, auto-save status, and submit dialog.
 */
export function ProbeSchreibAnsicht({
  zustand = "normal",
  pruefung,
  phase,
  uhr,
  antwortenMap,
  fotosMap = {},
  flaggen,
  aktiveAufgabeId,
  antwortModus = "app",
  entwurfStand,
  ladeText = "Bereitet Aufgabenblatt und Entwurf vor …",
  fehlerText,
  onAufgabeWaehlen,
  onAntwortAendern,
  onMarkierungAendern,
  onFotoAnhaengen,
  onFotoEntfernen,
  onPauseToggle,
  onZeitAnzeigeWechseln,
  onWeiterrechnen,
  onAbgeben,
  onNeuStarten,
  onFehlerAktion,
}: ProbeSchreibAnsichtProps) {
  const [blattAnsicht, setBlattAnsicht] = useState<"ausschnitt" | "text">("ausschnitt");
  const [editorAnsicht, setEditorAnsicht] = useState<"schreiben" | "vorschau">("schreiben");
  const [abgabeDialogOffen, setAbgabeDialogOffen] = useState(false);
  const abgabeTitelId = useId();

  if (zustand === "laden") {
    return (
      <section className="karte prf-zustand" role="status" aria-live="polite">
        <div className="prf-zustand-zeile">
          <span className="dreht" aria-hidden="true" />
          <span>{ladeText}</span>
        </div>
        <p className="klein gedaempft">
          Aufgaben-PDF und letzter lokaler Entwurf werden geladen. Die Uhr startet erst danach.
        </p>
      </section>
    );
  }

  if (zustand === "leer" || !pruefung) {
    return (
      <section className="karte prf-zustand">
        <h2>Keine aktive Probeprüfung</h2>
        <p className="klein gedaempft">
          Wähle eine importierte Altprüfung oder erzeuge eine KI-Probeprüfung, um direkt mit Uhr in
          der App zu schreiben.
        </p>
        {onNeuStarten && (
          <button type="button" className="primaer mit-symbol" onClick={onNeuStarten}>
            <SymbolBild name="weiter" groesse={16} />
            Probeprüfung starten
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
              "Das Aufgaben-PDF konnte nicht geöffnet werden. Dein bisheriger Entwurf ist lokal gesichert."}
          </span>
        </div>
        <div className="zeile-knoepfe">
          {onFehlerAktion && (
            <button type="button" className="primaer" onClick={onFehlerAktion}>
              Aufgabentext ohne PDF laden
            </button>
          )}
        </div>
      </section>
    );
  }

  const aufgaben = pruefung.aufgaben;
  const aktuelleAufgabe =
    aufgaben.find((a) => a.id === aktiveAufgabeId) ?? aufgaben[0] ?? null;

  const beantwortetAnzahl = aufgaben.filter((a) => {
    const text = (antwortenMap[a.id] ?? "").trim();
    const fotos = fotosMap[a.id] ?? [];
    return text.length > 0 || fotos.length > 0;
  }).length;
  const markiertAnzahl = aufgaben.filter((a) => flaggen[a.id]?.flagge).length;
  const fertigAnzahl = aufgaben.filter((a) => flaggen[a.id]?.fertig).length;

  const zeitKnapp = uhr.restSekunden > 0 && uhr.restSekunden <= 600;
  const minutenProPunkt =
    pruefung.gesamtpunkte > 0 ? (uhr.restSekunden / 60 / pruefung.gesamtpunkte).toFixed(1) : "0.0";

  if (phase === "abgegeben") {
    const gesamtFotos = Object.values(fotosMap).reduce((sum, list) => sum + list.length, 0);
    return (
      <section className="karte prf-seite">
        <div className="prf-kopf">
          <div className="prf-kopf-text">
            <span className="status status-geloest">Abgegeben</span>
            <h2>{pruefung.titel}</h2>
            <p className="prf-untertitel">
              {pruefung.fach} · {pruefung.pruefer} · {pruefung.gesamtpunkte} Punkte
            </p>
          </div>
          {onNeuStarten && (
            <button type="button" onClick={onNeuStarten}>
              Zurück zur Schreib-Ansicht
            </button>
          )}
        </div>
        <div className="zeile">
          <span className="chip">
            Beantwortet: {beantwortetAnzahl} / {aufgaben.length} Aufgaben
          </span>
          <span className="chip">Als fertig markiert: {fertigAnzahl}</span>
          <span className="chip">Angehängte Fotos: {gesamtFotos}</span>
          <span className="chip">Restzeit: {formatZeit(uhr.restSekunden)}</span>
        </div>
        <p className="klein gedaempft">
          Nächster Schritt: Eigene Punkteschätzung je Teilaufgabe abgeben, danach werden
          Musterlösung, 8 Fehlertypen und optionale Tutor-Korrektur freigeschaltet.
        </p>
      </section>
    );
  }

  const aktuelleAntwort = aktuelleAufgabe ? (antwortenMap[aktuelleAufgabe.id] ?? "") : "";
  const aktuelleFotos = aktuelleAufgabe ? (fotosMap[aktuelleAufgabe.id] ?? []) : [];
  const aktuelleMarkierung = aktuelleAufgabe
    ? (flaggen[aktuelleAufgabe.id] ?? { fertig: false, flagge: false })
    : { fertig: false, flagge: false };

  return (
    <div className="prf-probe-rahmen">
      <header className="prf-probe-kopf">
        <div className="prf-probe-titel">
          <div className="zeile">
            <h2>{pruefung.titel}</h2>
            <span className="chip">{pruefung.fach}</span>
            <Hilfe
              name="Prüfungssperre"
              text="Während die Uhr läuft, sind Musterlösungen, Hinweise und der Hilfs-Tutor gesperrt. Erst nach der Abgabe werden sie freigeschaltet."
            >
              <span className="chip">Prüfungsmodus · keine Hilfe</span>
            </Hilfe>
          </div>
          <p className="klein gedaempft">
            Hilfsmittel: {pruefung.hilfsmittel} · {pruefung.gesamtpunkte} Punkte
          </p>
        </div>

        <div className="prf-uhr-block">
          <button
            type="button"
            className={`prf-uhr-wert ${zeitKnapp ? "prf-uhr-knapp" : ""} ${uhr.pausiert ? "prf-uhr-pausiert" : ""}`}
            aria-label="Timer-Anzeige zwischen Restzeit und Zeit pro Punkt umschalten"
            onClick={onZeitAnzeigeWechseln}
          >
            <SymbolBild name="uhr" groesse={16} />
            {phase === "zeit_um" ? (
              <span>Zeit um</span>
            ) : uhr.zeigeZeitProPunkt ? (
              <span>{minutenProPunkt} min / P.</span>
            ) : (
              <span>{formatZeit(uhr.restSekunden)}</span>
            )}
          </button>

          <button
            type="button"
            className="mit-symbol"
            onClick={onPauseToggle}
            disabled={phase === "zeit_um"}
          >
            <SymbolBild name={uhr.pausiert ? "weiter" : "pause"} groesse={16} />
            {uhr.pausiert ? "Fortsetzen" : "Pause"}
          </button>

          <button
            type="button"
            className="primaer mit-symbol"
            onClick={() => setAbgabeDialogOffen(true)}
          >
            <SymbolBild name="haken" groesse={16} />
            Abgeben
          </button>
        </div>
      </header>

      {uhr.pausiert && (
        <div className="prf-hinweis-streifen" role="status">
          <span>Die Uhr ist pausiert. Aufgaben und Eingaben warten auf dich.</span>
          <button type="button" className="mit-symbol" onClick={onPauseToggle}>
            <SymbolBild name="weiter" groesse={15} />
            Prüfung fortsetzen
          </button>
        </div>
      )}

      {phase === "zeit_um" && (
        <div className="prf-hinweis-streifen prf-hinweis-warnung" role="status">
          <span className="warnung">
            Zeit um. Du kannst jetzt abgeben oder mit vermerkter Überzeit weiterrechnen.
          </span>
          <div className="zeile-knoepfe">
            {onWeiterrechnen && (
              <button type="button" onClick={onWeiterrechnen}>
                Weiterrechnen (Überzeit)
              </button>
            )}
            <button type="button" onClick={() => setAbgabeDialogOffen(true)}>
              Jetzt abgeben
            </button>
          </div>
        </div>
      )}

      <nav className="prf-aufgaben-leiste" aria-label="Teilaufgaben">
        {aufgaben.map((aufgabe) => {
          const aktiv = aktuelleAufgabe?.id === aufgabe.id;
          const m = flaggen[aufgabe.id] ?? { fertig: false, flagge: false };
          return (
            <button
              key={aufgabe.id}
              type="button"
              className="prf-aufgabe-knopf"
              aria-current={aktiv ? "step" : undefined}
              onClick={() => onAufgabeWaehlen?.(aufgabe.id)}
            >
              <span>
                {aufgabe.nr} · {aufgabe.punkte} P.
              </span>
              {m.fertig && (
                <span className="prf-aufgabe-fertig" aria-label="Fertig">
                  <SymbolBild name="haken" groesse={14} />
                </span>
              )}
              {m.flagge && (
                <span className="prf-aufgabe-flagge" aria-label="Später prüfen">
                  <SymbolBild name="pin" groesse={14} />
                </span>
              )}
            </button>
          );
        })}
      </nav>

      {aktuelleAufgabe && (
        <div className="prf-split">
          {/* Left column: task sheet / PDF crop */}
          <section className="karte prf-spalte" aria-label="Aufgabenblatt">
            <div className="prf-abschnitt-kopf">
              <div className="zeile">
                <h3>
                  Aufgabe {aktuelleAufgabe.nr}: {aktuelleAufgabe.titel}
                </h3>
                <span className="chip">{aktuelleAufgabe.punkte} Punkte</span>
              </div>

              <div className="auswahl" role="group" aria-label="Ansicht Aufgabenblatt">
                <button
                  type="button"
                  aria-pressed={blattAnsicht === "ausschnitt"}
                  onClick={() => setBlattAnsicht("ausschnitt")}
                >
                  PDF-Ausschnitt
                </button>
                <button
                  type="button"
                  aria-pressed={blattAnsicht === "text"}
                  onClick={() => setBlattAnsicht("text")}
                >
                  Aufgabentext
                </button>
              </div>
            </div>

            <div className="zeile">
              <span className="chip">
                <SymbolBild name="notizen" groesse={14} />
                {pruefung.pdfDateiName} · Seite {aktuelleAufgabe.seite}
              </span>
              <span className="chip">Thema: {aktuelleAufgabe.thema}</span>
            </div>

            <div className="prf-blatt-seite">
              {blattAnsicht === "ausschnitt" && (
                <p className="klein gedaempft">
                  {aktuelleAufgabe.rahmenHinweis ??
                    `Automatischer Sprung auf Seite ${aktuelleAufgabe.seite} des Prüfungs-PDFs`}
                </p>
              )}
              <div className={blattAnsicht === "ausschnitt" ? "prf-blatt-ausschnitt" : ""}>
                <p className="prf-aufgabe-text">{aktuelleAufgabe.aufgabenText}</p>
                {aktuelleAufgabe.formelHinweis && (
                  <div className="prf-formel-zeile">{aktuelleAufgabe.formelHinweis}</div>
                )}
              </div>
            </div>
          </section>

          {/* Right column: answer & calculation field */}
          <section className="karte prf-spalte" aria-label="Antwort- und Rechenfeld">
            <div className="prf-abschnitt-kopf">
              <div className="zeile">
                <h3>
                  {antwortModus === "app"
                    ? `Antwortfeld · Aufgabe ${aktuelleAufgabe.nr}`
                    : `Papier-Modus · Aufgabe ${aktuelleAufgabe.nr}`}
                </h3>
              </div>

              <div className="zeile-knoepfe">
                <button
                  type="button"
                  className="mit-symbol"
                  aria-pressed={aktuelleMarkierung.fertig}
                  onClick={() =>
                    onMarkierungAendern(aktuelleAufgabe.id, {
                      ...aktuelleMarkierung,
                      fertig: !aktuelleMarkierung.fertig,
                    })
                  }
                >
                  <SymbolBild name="haken" groesse={15} />
                  {aktuelleMarkierung.fertig ? "Fertig" : "Als fertig markieren"}
                </button>
                <button
                  type="button"
                  className="mit-symbol"
                  aria-pressed={aktuelleMarkierung.flagge}
                  onClick={() =>
                    onMarkierungAendern(aktuelleAufgabe.id, {
                      ...aktuelleMarkierung,
                      flagge: !aktuelleMarkierung.flagge,
                    })
                  }
                >
                  <SymbolBild name="pin" groesse={15} />
                  {aktuelleMarkierung.flagge ? "Markiert" : "Später prüfen"}
                </button>
              </div>
            </div>

            {antwortModus === "app" && (
              <>
                <div className="prf-abschnitt-kopf">
                  <span className="klein gedaempft">Markdown &amp; LaTeX-Rechenweg</span>
                  <div className="auswahl" role="group" aria-label="Editor-Ansicht">
                    <button
                      type="button"
                      aria-pressed={editorAnsicht === "schreiben"}
                      onClick={() => setEditorAnsicht("schreiben")}
                    >
                      Schreiben
                    </button>
                    <button
                      type="button"
                      aria-pressed={editorAnsicht === "vorschau"}
                      onClick={() => setEditorAnsicht("vorschau")}
                    >
                      Vorschau
                    </button>
                  </div>
                </div>

                {editorAnsicht === "schreiben" ? (
                  <textarea
                    className="prf-editor-feld"
                    aria-label={`Antwort zu Aufgabe ${aktuelleAufgabe.nr}`}
                    placeholder="Ansatz, Rechenschritte und Ergebnis (z. B. E_n = hbar * omega * (n + 1/2)) …"
                    value={aktuelleAntwort}
                    disabled={uhr.pausiert}
                    onChange={(e) => onAntwortAendern(aktuelleAufgabe.id, e.target.value)}
                  />
                ) : (
                  <div className="prf-vorschau-feld">
                    {aktuelleAntwort.trim()
                      ? aktuelleAntwort
                      : "Noch kein Text für diese Teilaufgabe eingetragen."}
                  </div>
                )}
              </>
            )}

            <div className="stapel">
              <div className="prf-abschnitt-kopf">
                <span className="etikett">Handgeschriebene Rechnung / Skizze</span>
                <div className="zeile-knoepfe">
                  <button
                    type="button"
                    className="mit-symbol"
                    disabled={uhr.pausiert}
                    onClick={() => onFotoAnhaengen(aktuelleAufgabe.id, "datei")}
                  >
                    <SymbolBild name="anhang" groesse={15} />
                    Foto anhängen
                  </button>
                  <button
                    type="button"
                    className="mit-symbol"
                    disabled={uhr.pausiert}
                    onClick={() => onFotoAnhaengen(aktuelleAufgabe.id, "tablet")}
                  >
                    <SymbolBild name="stift" groesse={15} />
                    Von Tablet holen
                  </button>
                </div>
              </div>

              {aktuelleFotos.length > 0 ? (
                <div className="prf-foto-liste">
                  {aktuelleFotos.map((foto) => (
                    <span key={foto.id} className="prf-foto-chip">
                      <SymbolBild name="anhang" groesse={14} />
                      <span>
                        {foto.dateiName} ({foto.groesseHinweis})
                      </span>
                      {onFotoEntfernen && (
                        <button
                          type="button"
                          className="symbol-knopf"
                          aria-label={`Foto ${foto.dateiName} entfernen`}
                          onClick={() => onFotoEntfernen(aktuelleAufgabe.id, foto.id)}
                        >
                          <SymbolBild name="schliessen" groesse={14} />
                        </button>
                      )}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="klein gedaempft">
                  Noch kein Foto angehängt. Skizzen oder Rechnungen auf Papier kannst du jederzeit
                  pro Teilaufgabe ergänzen.
                </p>
              )}
            </div>

            <div className="prf-entwurf-fuss">
              <span
                className={`status ${
                  entwurfStand?.status === "speichert"
                    ? "status-laeuft"
                    : entwurfStand?.status === "ungespeichert"
                      ? "status-hilfe"
                      : "status-geloest"
                }`}
              >
                {entwurfStand?.status === "speichert"
                  ? "Entwurf wird gespeichert …"
                  : entwurfStand?.status === "ungespeichert"
                    ? "Änderungen noch ungesichert"
                    : `Entwurf automatisch gesichert · ${entwurfStand?.zeitstempel ?? "gerade eben"}`}
              </span>
              <span className="klein gedaempft">
                {entwurfStand?.pfadHinweis ?? "Lokal absturzsicher zwischengespeichert"}
              </span>
            </div>
          </section>
        </div>
      )}

      {abgabeDialogOffen && (
        <Dialog
          onSchliessen={() => setAbgabeDialogOffen(false)}
          aria-labelledby={abgabeTitelId}
        >
          <div className="prf-seite">
            <h2 id={abgabeTitelId}>Probeprüfung jetzt abgeben?</h2>
            <p className="klein gedaempft">
              Nach der Abgabe stoppt die Uhr endgültig. Anschließend gibst du deine eigene
              Punkteschätzung ab, bevor die Musterlösung sichtbar wird.
            </p>
            <div className="zeile">
              <span className="chip">
                Beantwortet: {beantwortetAnzahl} / {aufgaben.length}
              </span>
              <span className="chip">Als fertig markiert: {fertigAnzahl}</span>
              {markiertAnzahl > 0 && (
                <span className="chip">
                  <SymbolBild name="pin" groesse={13} />
                  {markiertAnzahl} noch zum Prüfen markiert
                </span>
              )}
              <span className="chip">Restzeit: {formatZeit(uhr.restSekunden)}</span>
            </div>
            <div className="prf-fuss">
              <button type="button" onClick={() => setAbgabeDialogOffen(false)}>
                Weiterarbeiten
              </button>
              <button
                type="button"
                className="primaer mit-symbol"
                onClick={() => {
                  setAbgabeDialogOffen(false);
                  onAbgeben();
                }}
              >
                <SymbolBild name="haken" groesse={16} />
                Endgültig abgeben
              </button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}
