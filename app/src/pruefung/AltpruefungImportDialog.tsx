import { useCallback, useEffect, useId, useState } from "react";
import { Dialog } from "../design/Dialog";
import {
  altpruefungImportSpeichern,
  altpruefungImportVorschau,
  ausblickMitLuecken,
  useVerzoegertesLaden,
  type AusblickLuecke,
  type ImportEntwurf,
} from "./api";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./pruefung.css";

interface ImportAufgabeZeile {
  nr: string;
  titel: string;
  punkteText: string;
  thema: string | null;
  pdfSeiteText: string;
  text: string | null;
}

function parseImportPunkte(text: string): number | null {
  const normalisiert = text.trim().replace(",", ".");
  if (!/^\d+(\.\d+)?$/.test(normalisiert)) return null;
  const wert = Number(normalisiert);
  return Number.isFinite(wert) ? wert : null;
}

function leereAufgabe(nr: string): ImportAufgabeZeile {
  return { nr, titel: "", punkteText: "10", thema: null, pdfSeiteText: "", text: null };
}

function lueckeStandText(l: AusblickLuecke, sprache: AppSprache): string {
  if (!l.koennen) return uebersetze(sprache, "noch kein Beleg", "no evidence yet");
  return l.gewissheit === "unsicher"
    ? uebersetze(sprache, `${l.koennen} (unsicher)`, `${l.koennen} (uncertain)`)
    : l.koennen;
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
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const titelId = useId();
  const [titel, setTitel] = useState("");
  const [datum, setDatum] = useState("");
  const [pruefer, setPruefer] = useState("");
  const [dauer, setDauer] = useState("90");
  const [hilfsmittel, setHilfsmittel] = useState("");
  const [pdfPfad, setPdfPfad] = useState("");
  const [aufgespart, setAufgespart] = useState(false);
  const [aufgaben, setAufgaben] = useState<ImportAufgabeZeile[]>([leereAufgabe("1")]);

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

  function baueEntwurf(): ImportEntwurf | null {
    const geparsteAufgaben = [];
    for (const [idx, a] of aufgaben.entries()) {
      const punkte = parseImportPunkte(a.punkteText);
      const aufgabeLabel = a.nr.trim() || String(idx + 1);
      if (punkte === null) {
        setFehler(
          tr(
            `Bitte gültige Punkte für Aufgabe ${aufgabeLabel} eingeben.`,
            `Please enter valid points for problem ${aufgabeLabel}.`,
          ),
        );
        return null;
      }
      const seiteText = a.pdfSeiteText.trim();
      if (seiteText && !/^[1-9]\d*$/.test(seiteText)) {
        setFehler(
          tr(
            `Bitte eine positive Seitenzahl für Aufgabe ${aufgabeLabel} eingeben.`,
            `Please enter a positive page number for problem ${aufgabeLabel}.`,
          ),
        );
        return null;
      }
      geparsteAufgaben.push({
        nr: a.nr.trim(),
        titel: a.titel,
        punkte,
        thema: a.thema?.trim() || null,
        pdf_seite: seiteText ? Number(seiteText) : null,
        text: a.text?.trim() || null,
      });
    }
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
      aufgaben: geparsteAufgaben,
    };
  }

  function aendereAufgabe(index: number, patch: Partial<ImportAufgabeZeile>) {
    setAufgaben((liste) => liste.map((a, i) => (i === index ? { ...a, ...patch } : a)));
    setVorschau(null);
  }

  async function ladeVorschau() {
    setFehler(null);
    const entwurf = baueEntwurf();
    if (!entwurf) return;
    try {
      const ergebnis = await altpruefungImportVorschau(entwurf);
      setVorschau(ergebnis);
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function speichern() {
    if (speichert) return;
    setFehler(null);
    const entwurf = baueEntwurf();
    if (!entwurf) return;
    setSpeichert(true);
    try {
      await altpruefungImportSpeichern(entwurf);
      onImportiert();
      onSchliessen();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setSpeichert(false);
    }
  }

  const gesamtPunkte = vorschau
    ? vorschau.aufgaben.reduce((summe, a) => summe + a.punkte, 0)
    : aufgaben.reduce((summe, a) => summe + (parseImportPunkte(a.punkteText) ?? 0), 0);

  return (
    <Dialog className="pruefung-dialog" aria-labelledby={titelId} onSchliessen={onSchliessen} portal>
      <div className="pruefung-dialog-kopf">
        <div>
          <h2 id={titelId}>{tr("Altprüfung importieren", "Import past exam")}</h2>
          <p className="gedaempft klein">
            {tr(
              "PDF wählen, Angaben prüfen und optional für eine echte Generalprobe aufsparen.",
              "Choose a PDF, check details, and optionally reserve it for a real mock exam.",
            )}
          </p>
        </div>
        <button type="button" onClick={onSchliessen}>
          {tr("Schließen", "Close")}
        </button>
      </div>

      <div className="pruefung-raster">
        <label className="pruefung-feld">
          <span>{tr("PDF-Datei", "PDF file")}</span>
          <input
            type="file"
            accept=".pdf,application/pdf"
            aria-label={tr("PDF-Datei auswählen", "Choose PDF file")}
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
          <span>{tr("Relativer PDF-Name", "Relative PDF name")}</span>
          <input
            data-testid="import-pdf-pfad"
            placeholder={tr("z. B. klausur_2026.pdf", "e.g. exam_2026.pdf")}
            value={pdfPfad}
            onChange={(e) => {
              setPdfPfad(e.target.value);
              setVorschau(null);
            }}
          />
        </label>
        <label className="pruefung-feld">
          <span>{tr("Titel", "Title")}</span>
          <input
            data-testid="import-titel"
            placeholder={tr("z. B. Klausur SS 2026", "e.g. Exam Summer 2026")}
            value={titel}
            onChange={(e) => {
              setTitel(e.target.value);
              setVorschau(null);
            }}
          />
        </label>
        <label className="pruefung-feld">
          <span>{tr("Datum", "Date")}</span>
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
          <span>{tr("Prüfer", "Examiner")}</span>
          <input
            value={pruefer}
            placeholder={tr("Optional", "Optional")}
            onChange={(e) => {
              setPruefer(e.target.value);
              setVorschau(null);
            }}
          />
        </label>
        <label className="pruefung-feld">
          <span>{tr("Dauer (Minuten)", "Duration (minutes)")}</span>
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
        <span>{tr("Hilfsmittel (mit Komma getrennt)", "Aids (comma-separated)")}</span>
        <input
          placeholder={tr("z. B. Formelsammlung, Taschenrechner", "e.g. Formula sheet, calculator")}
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
        <span>
          {tr(
            "Aufgespart-Modus (Aufgabentexte bleiben bis zur Generalprobe verdeckt)",
            "Reserved mode (problem texts stay hidden until the mock exam)",
          )}
        </span>
      </label>

      <section className="stapel" aria-label={tr("Aufgaben", "Problems")}>
        <div className="pruefung-zeile-abstand">
          <strong>{tr("Aufgaben", "Problems")}</strong>
          <button
            type="button"
            onClick={() => {
              setAufgaben((liste) => [...liste, leereAufgabe(String(liste.length + 1))]);
              setVorschau(null);
            }}
          >
            {tr("Aufgabe hinzufügen", "Add problem")}
          </button>
        </div>
        {aufgaben.map((a, idx) => (
          <div key={idx} className="pruefung-aufgabe-zeile">
            <input
              aria-label={tr(`Nummer Aufgabe ${idx + 1}`, `Number problem ${idx + 1}`)}
              placeholder={tr("Nr.", "No.")}
              value={a.nr}
              onChange={(e) => aendereAufgabe(idx, { nr: e.target.value })}
            />
            <input
              aria-label={tr(`Titel Aufgabe ${idx + 1}`, `Title problem ${idx + 1}`)}
              placeholder={aufgespart ? tr("wird in Vorschau verdeckt", "hidden in preview") : tr("Titel", "Title")}
              value={a.titel}
              onChange={(e) => aendereAufgabe(idx, { titel: e.target.value })}
            />
            <input
              aria-label={tr(`Punkte Aufgabe ${idx + 1}`, `Points problem ${idx + 1}`)}
              inputMode="decimal"
              placeholder={tr("Punkte", "Points")}
              value={a.punkteText}
              onChange={(e) => aendereAufgabe(idx, { punkteText: e.target.value })}
            />
            <input
              aria-label={tr(`Thema Aufgabe ${idx + 1}`, `Topic problem ${idx + 1}`)}
              placeholder={tr("Thema (optional)", "Topic (optional)")}
              value={a.thema ?? ""}
              onChange={(e) => aendereAufgabe(idx, { thema: e.target.value || null })}
            />
            <input
              aria-label={tr(`Seite Aufgabe ${idx + 1}`, `Page problem ${idx + 1}`)}
              inputMode="numeric"
              placeholder={tr("Seite", "Page")}
              value={a.pdfSeiteText}
              onChange={(e) => aendereAufgabe(idx, { pdfSeiteText: e.target.value })}
            />
            <button
              type="button"
              disabled={aufgaben.length <= 1}
              onClick={() => {
                setAufgaben((liste) => liste.filter((_, i) => i !== idx));
                setVorschau(null);
              }}
            >
              {tr("Entfernen", "Remove")}
            </button>
          </div>
        ))}
      </section>

      {vorschau && (
        <section className="pruefung-hinweis stapel" aria-label={tr("Import-Vorschau", "Import preview")}>
          <div className="pruefung-zeile-abstand">
            <strong>{tr("Vorschau:", "Preview:")} {vorschau.titel}</strong>
            <span className="klein gedaempft">{tr(`${gesamtPunkte} Punkte gesamt`, `${gesamtPunkte} points total`)}</span>
          </div>
          {vorschau.aufgespart && (
            <p className="klein">
              {tr(
                "Aufgespart-Modus aktiv: Aufgabentitel und -texte bleiben verdeckt, bis du die Generalprobe startest.",
                "Reserved mode active: problem titles and texts stay hidden until you start the mock exam.",
              )}
            </p>
          )}
          <table className="pruefung-tabelle">
            <thead>
              <tr>
                <th scope="col">{tr("Nr.", "No.")}</th>
                <th scope="col">{tr("Titel", "Title")}</th>
                <th scope="col">{tr("Thema", "Topic")}</th>
                <th scope="col">{tr("Punkte", "Points")}</th>
                <th scope="col">{tr("Seite", "Page")}</th>
              </tr>
            </thead>
            <tbody>
              {vorschau.aufgaben.map((a) => (
                <tr key={a.nr}>
                  <td className="mono">{a.nr}</td>
                  <td>{vorschau.aufgespart ? tr("verdeckt", "hidden") : a.titel || "–"}</td>
                  <td>{a.thema ?? "–"}</td>
                  <td className="zahl">{a.punkte}</td>
                  <td className="zahl">{a.pdf_seite ?? "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="stapel" aria-label={tr("Ausblick und Gehirn-Lücken", "Outlook and brain gaps")}>
        <strong>{tr("Ausblick × Gehirn-Lücken", "Outlook × brain gaps")}</strong>
        {zeigeLueckenLaden && <p className="gedaempft klein">{tr("Lücken werden geladen …", "Loading gaps …")}</p>}
        {lueckenFehler && (
          <div className="pruefung-fehler-box" role="alert">
            <span>{tr(`Lücken konnten nicht geladen werden: ${lueckenFehler}`, `Could not load gaps: ${lueckenFehler}`)}</span>
            <button type="button" onClick={ladeLuecken}>
              {tr("Erneut laden", "Reload")}
            </button>
          </div>
        )}
        {!lueckenLaedt && !lueckenFehler && luecken && luecken.length === 0 && (
          <p className="gedaempft klein">
            {tr(
              "Noch keine Ausblick-Daten für dieses Fach. Importiere mindestens eine offene Altprüfung.",
              "No outlook data for this subject yet. Import at least one open past exam.",
            )}
          </p>
        )}
        {!lueckenLaedt && !lueckenFehler && luecken && luecken.length > 0 && (
          <table className="pruefung-tabelle">
            <thead>
              <tr>
                <th scope="col">{tr("Thema", "Topic")}</th>
                <th scope="col">{tr("Häufigkeit", "Frequency")}</th>
                <th scope="col">{tr("Können", "Mastery")}</th>
                <th scope="col">{tr("Prüfungen", "Exams")}</th>
              </tr>
            </thead>
            <tbody>
              {luecken.map((l) => (
                <tr key={l.thema}>
                  <td>
                    {l.titel}{" "}
                    {l.top_hebel && <span className="pruefung-chip-hebel">{tr("Top-Hebel", "Top lever")}</span>}
                  </td>
                  <td>{l.einordnung}</td>
                  <td>{lueckeStandText(l, sprache)}</td>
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
          {tr("Vorschau prüfen", "Check preview")}
        </button>
        <div className="pruefung-zeile">
          <button type="button" onClick={onSchliessen}>
            {tr("Abbrechen", "Cancel")}
          </button>
          <button
            type="button"
            className="primaer"
            data-testid="import-speichern-btn"
            disabled={speichert}
            onClick={() => void speichern()}
          >
            {speichert ? tr("Wird gespeichert …", "Saving …") : tr("Altprüfung speichern", "Save past exam")}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
