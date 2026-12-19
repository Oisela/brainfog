import { useCallback, useEffect, useId, useState } from "react";
import { Dialog } from "../design/Dialog";
import {
  altpruefungImportSpeichern,
  altpruefungImportVorschau,
  ausblickMitLuecken,
  useVerzoegertesLaden,
  type AusblickLuecke,
  type ImportAufgabe,
  type ImportEntwurf,
} from "./api";
import "./pruefung.css";

function leereAufgabe(nr: string): ImportAufgabe {
  return { nr, titel: "", punkte: 10, thema: null, pdf_seite: null, text: null };
}

function lueckeStandText(l: AusblickLuecke): string {
  if (!l.koennen) return "noch kein Beleg";
  return l.gewissheit === "unsicher" ? `${l.koennen} (unsicher)` : l.koennen;
}

/**
 * Dialog for importing a past exam (PDF + structured metadata), previewing it
 * with spoiler-free "Aufgespart-Modus" (`unberuehrt: true`) and showing the
 * subject's outlook × brain-gap ranking before saving atomically.
 */
export function AltpruefungImportDialog({
  fachId,
  onImportiert,
  onSchliessen,
}: {
  fachId: string;
  onImportiert: () => void;
  onSchliessen: () => void;
}) {
  const titelId = useId();
  const [titel, setTitel] = useState("");
  const [datum, setDatum] = useState("");
  const [pruefer, setPruefer] = useState("");
  const [dauer, setDauer] = useState("90");
  const [hilfsmittel, setHilfsmittel] = useState("");
  const [pdfPfad, setPdfPfad] = useState("");
  const [aufgespart, setAufgespart] = useState(false);
  const [aufgaben, setAufgaben] = useState<ImportAufgabe[]>([leereAufgabe("1")]);

  const [vorschau, setVorschau] = useState<ImportEntwurf | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [speichert, setSpeichert] = useState(false);

  const [luecken, setLuecken] = useState<AusblickLuecke[] | null>(null);
  const [lueckenLaedt, setLueckenLaedt] = useState(true);
  const [lueckenFehler, setLueckenFehler] = useState<string | null>(null);
  const zeigeLueckenLaden = useVerzoegertesLaden(lueckenLaedt);

  const ladeLuecken = useCallback(() => {
    setLueckenLaedt(true);
    setLueckenFehler(null);
    ausblickMitLuecken(fachId)
      .then((daten) => {
        setLuecken(daten);
        setLueckenLaedt(false);
      })
      .catch((e) => {
        setLueckenFehler(String(e));
        setLueckenLaedt(false);
      });
  }, [fachId]);

  useEffect(() => {
    ladeLuecken();
  }, [ladeLuecken]);

  function baueEntwurf(): ImportEntwurf {
    const dauerNum = dauer.trim() ? Number(dauer) : null;
    return {
      fach: fachId,
      titel: titel.trim(),
      datum: datum.trim() || null,
      pruefer: pruefer.trim() || null,
      dauer_min: dauerNum && Number.isFinite(dauerNum) ? Math.round(dauerNum) : null,
      hilfsmittel: hilfsmittel
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean),
      pdf_pfad: pdfPfad.trim() || null,
      aufgespart,
      aufgaben: aufgaben.map((a) => ({
        nr: a.nr.trim(),
        titel: a.titel,
        punkte: Number(a.punkte),
        thema: a.thema?.trim() || null,
        pdf_seite: a.pdf_seite && a.pdf_seite > 0 ? Math.round(a.pdf_seite) : null,
        text: a.text?.trim() || null,
      })),
    };
  }

  function aendereAufgabe(index: number, patch: Partial<ImportAufgabe>) {
    setAufgaben((liste) => liste.map((a, i) => (i === index ? { ...a, ...patch } : a)));
    setVorschau(null);
  }

  async function ladeVorschau() {
    setFehler(null);
    try {
      const ergebnis = await altpruefungImportVorschau(baueEntwurf());
      setVorschau(ergebnis);
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function speichern() {
    if (speichert) return;
    setFehler(null);
    setSpeichert(true);
    try {
      await altpruefungImportSpeichern(baueEntwurf());
      onImportiert();
      onSchliessen();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setSpeichert(false);
    }
  }

  const gesamtPunkte = (vorschau?.aufgaben ?? aufgaben).reduce(
    (summe, a) => summe + (Number.isFinite(Number(a.punkte)) ? Number(a.punkte) : 0),
    0,
  );

  return (
    <Dialog className="pruefung-dialog" aria-labelledby={titelId} onSchliessen={onSchliessen} portal>
      <div className="pruefung-dialog-kopf">
        <div>
          <h2 id={titelId}>Altprüfung importieren</h2>
          <p className="gedaempft klein">
            PDF wählen, Angaben prüfen und optional für eine echte Generalprobe aufsparen.
          </p>
        </div>
        <button type="button" onClick={onSchliessen}>
          Schließen
        </button>
      </div>

      <div className="pruefung-raster">
        <label className="pruefung-feld">
          <span>PDF-Datei</span>
          <input
            type="file"
            accept=".pdf,application/pdf"
            aria-label="PDF-Datei auswählen"
            onChange={(e) => {
              const datei = e.target.files?.[0];
              if (datei) {
                setPdfPfad(datei.name);
                if (!titel.trim()) {
                  setTitel(datei.name.replace(/\.pdf$/i, ""));
                }
                setVorschau(null);
              }
            }}
          />
        </label>
        <label className="pruefung-feld">
          <span>Relativer PDF-Name</span>
          <input
            data-testid="import-pdf-pfad"
            placeholder="z. B. klausur_2026.pdf"
            value={pdfPfad}
            onChange={(e) => {
              setPdfPfad(e.target.value);
              setVorschau(null);
            }}
          />
        </label>
        <label className="pruefung-feld">
          <span>Titel</span>
          <input
            data-testid="import-titel"
            placeholder="z. B. Klausur SS 2026"
            value={titel}
            onChange={(e) => {
              setTitel(e.target.value);
              setVorschau(null);
            }}
          />
        </label>
        <label className="pruefung-feld">
          <span>Datum</span>
          <input
            type="date"
            value={datum}
            onChange={(e) => {
              setDatum(e.target.value);
              setVorschau(null);
            }}
          />
        </label>
        <label className="pruefung-feld">
          <span>Prüfer</span>
          <input
            value={pruefer}
            placeholder="Optional"
            onChange={(e) => {
              setPruefer(e.target.value);
              setVorschau(null);
            }}
          />
        </label>
        <label className="pruefung-feld">
          <span>Dauer (Minuten)</span>
          <input
            inputMode="numeric"
            value={dauer}
            onChange={(e) => {
              setDauer(e.target.value);
              setVorschau(null);
            }}
          />
        </label>
      </div>

      <label className="pruefung-feld">
        <span>Hilfsmittel (mit Komma getrennt)</span>
        <input
          placeholder="z. B. Formelsammlung, Taschenrechner"
          value={hilfsmittel}
          onChange={(e) => {
            setHilfsmittel(e.target.value);
            setVorschau(null);
          }}
        />
      </label>

      <label className="pruefung-zeile">
        <input
          data-testid="import-aufgespart"
          type="checkbox"
          checked={aufgespart}
          onChange={(e) => {
            setAufgespart(e.target.checked);
            setVorschau(null);
          }}
        />
        <span>Aufgespart-Modus (Aufgabentexte bleiben bis zur Generalprobe verdeckt)</span>
      </label>

      <section className="stapel" aria-label="Aufgaben">
        <div className="pruefung-zeile-abstand">
          <strong>Aufgaben</strong>
          <button
            type="button"
            onClick={() => {
              setAufgaben((liste) => [...liste, leereAufgabe(String(liste.length + 1))]);
              setVorschau(null);
            }}
          >
            Aufgabe hinzufügen
          </button>
        </div>
        {aufgaben.map((a, idx) => (
          <div key={idx} className="pruefung-aufgabe-zeile">
            <input
              aria-label={`Nummer Aufgabe ${idx + 1}`}
              placeholder="Nr."
              value={a.nr}
              onChange={(e) => aendereAufgabe(idx, { nr: e.target.value })}
            />
            <input
              aria-label={`Titel Aufgabe ${idx + 1}`}
              placeholder={aufgespart ? "wird in Vorschau verdeckt" : "Titel"}
              value={a.titel}
              onChange={(e) => aendereAufgabe(idx, { titel: e.target.value })}
            />
            <input
              aria-label={`Punkte Aufgabe ${idx + 1}`}
              inputMode="decimal"
              placeholder="Punkte"
              value={String(a.punkte)}
              onChange={(e) => aendereAufgabe(idx, { punkte: Number(e.target.value) })}
            />
            <input
              aria-label={`Thema Aufgabe ${idx + 1}`}
              placeholder="Thema (optional)"
              value={a.thema ?? ""}
              onChange={(e) => aendereAufgabe(idx, { thema: e.target.value || null })}
            />
            <input
              aria-label={`Seite Aufgabe ${idx + 1}`}
              inputMode="numeric"
              placeholder="Seite"
              value={a.pdf_seite ?? ""}
              onChange={(e) =>
                aendereAufgabe(idx, { pdf_seite: e.target.value ? Number(e.target.value) : null })
              }
            />
            <button
              type="button"
              disabled={aufgaben.length <= 1}
              onClick={() => {
                setAufgaben((liste) => liste.filter((_, i) => i !== idx));
                setVorschau(null);
              }}
            >
              Entfernen
            </button>
          </div>
        ))}
      </section>

      {vorschau && (
        <section className="pruefung-hinweis stapel" aria-label="Import-Vorschau">
          <div className="pruefung-zeile-abstand">
            <strong>Vorschau: {vorschau.titel}</strong>
            <span className="klein gedaempft">{gesamtPunkte} Punkte gesamt</span>
          </div>
          {vorschau.aufgespart && (
            <p className="klein">
              Aufgespart-Modus aktiv: Aufgabentitel und -texte bleiben verdeckt, bis du die Generalprobe startest.
            </p>
          )}
          <table className="pruefung-tabelle">
            <thead>
              <tr>
                <th scope="col">Nr.</th>
                <th scope="col">Titel</th>
                <th scope="col">Thema</th>
                <th scope="col">Punkte</th>
                <th scope="col">Seite</th>
              </tr>
            </thead>
            <tbody>
              {vorschau.aufgaben.map((a) => (
                <tr key={a.nr}>
                  <td className="mono">{a.nr}</td>
                  <td>{vorschau.aufgespart ? "verdeckt" : a.titel || "–"}</td>
                  <td>{a.thema ?? "–"}</td>
                  <td className="zahl">{a.punkte}</td>
                  <td className="zahl">{a.pdf_seite ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="stapel" aria-label="Ausblick und Gehirn-Lücken">
        <strong>Ausblick × Gehirn-Lücken</strong>
        {zeigeLueckenLaden && <p className="gedaempft klein">Lücken werden geladen …</p>}
        {lueckenFehler && (
          <div className="pruefung-fehler-box" role="alert">
            <span>Lücken konnten nicht geladen werden: {lueckenFehler}</span>
            <button type="button" onClick={ladeLuecken}>
              Erneut laden
            </button>
          </div>
        )}
        {!lueckenLaedt && !lueckenFehler && luecken && luecken.length === 0 && (
          <p className="gedaempft klein">
            Noch keine Ausblick-Daten für dieses Fach. Importiere mindestens eine offene Altprüfung.
          </p>
        )}
        {!lueckenLaedt && !lueckenFehler && luecken && luecken.length > 0 && (
          <table className="pruefung-tabelle">
            <thead>
              <tr>
                <th scope="col">Thema</th>
                <th scope="col">Häufigkeit</th>
                <th scope="col">Können</th>
                <th scope="col">Prüfungen</th>
              </tr>
            </thead>
            <tbody>
              {luecken.map((l) => (
                <tr key={l.thema}>
                  <td>
                    {l.titel}{" "}
                    {l.top_hebel && <span className="pruefung-chip-hebel">Top-Hebel</span>}
                  </td>
                  <td>{l.einordnung}</td>
                  <td>{lueckeStandText(l)}</td>
                  <td className="zahl">{l.pruefungen}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      {fehler && (
        <div className="pruefung-fehler-box" role="alert">
          <span>{fehler}</span>
        </div>
      )}

      <div className="pruefung-zeile-abstand">
        <button type="button" data-testid="import-vorschau-btn" onClick={() => void ladeVorschau()}>
          Vorschau prüfen
        </button>
        <div className="pruefung-zeile">
          <button type="button" onClick={onSchliessen}>
            Abbrechen
          </button>
          <button
            type="button"
            className="primaer"
            data-testid="import-speichern-btn"
            disabled={speichert}
            onClick={() => void speichern()}
          >
            {speichert ? "Wird gespeichert …" : "Altprüfung speichern"}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
