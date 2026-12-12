import { useId, useState, type FormEvent } from "react";
import { Dialog } from "../../design/Dialog";
import { Hilfe } from "../../design/Hilfe";
import { SymbolBild } from "../../design/SymbolBild";
import type { LatexNeuEingabe, LatexVorlage, LatexVorlageId } from "./typen";

export const STANDARD_LATEX_VORLAGEN: readonly LatexVorlage[] = [
  {
    id: "leer",
    titel: "Leer",
    kurz: "Schlankes Grundgerüst mit article, UTF-8, Deutsch-Silbentrennung und amsmath.",
    dateien: ["main.tex", "literatur.bib", "bilder/"],
  },
  {
    id: "laborprotokoll",
    titel: "Laborprotokoll",
    kurz: "Gliederung für Praktika: Theorie, Versuchsaufbau, Messwerte, Fehlerrechnung und Diskussion.",
    dateien: ["main.tex", "messdaten.tex", "literatur.bib", "bilder/"],
  },
  {
    id: "uebungsabgabe",
    titel: "Übungsabgabe",
    kurz: "Aufgabenblöcke, Satz- und Beweisumgebungen sowie Kopfzeile für wöchentliche Abgaben.",
    dateien: ["main.tex", "literatur.bib", "bilder/"],
  },
  {
    id: "wissenschaftlich",
    titel: "Wissenschaftliche Arbeit",
    kurz: "Deckblatt, Abstract, mehrteilige Kapitelstruktur mit \\input und BibLaTeX-Vorlage.",
    dateien: ["main.tex", "kapitel/einleitung.tex", "literatur.bib", "bilder/"],
  },
];

export interface LatexNeuDialogProps {
  /** Additional user-saved templates shown beside the four standard templates. */
  eigeneVorlagen?: readonly LatexVorlage[];
  standardOrdner?: string;
  /** Name of the currently open project when saving it as a template is available. */
  aktuellesProjektName?: string | null;
  /** Render inline inside a view (e.g. tab/playground) instead of a modal overlay. */
  eingebettet?: boolean;
  onErstellen: (eingabe: LatexNeuEingabe) => void;
  onAlsVorlageSpeichern?: (vorlageTitel: string) => void;
  onAbbrechen: () => void;
}

/**
 * Dialog to create a new LaTeX project from the four standard templates (or a saved custom one)
 * and optionally save the currently open project as a reusable template.
 */
export function LatexNeuDialog({
  eigeneVorlagen = [],
  standardOrdner = "Physik/Praktikum",
  aktuellesProjektName = null,
  eingebettet = false,
  onErstellen,
  onAlsVorlageSpeichern,
  onAbbrechen,
}: LatexNeuDialogProps) {
  const titelId = useId();
  const nameId = useId();
  const ordnerId = useId();
  const vorlageNameId = useId();

  const alleVorlagen: readonly LatexVorlage[] = [...STANDARD_LATEX_VORLAGEN, ...eigeneVorlagen];
  const [name, setName] = useState("Laborprotokoll Fadenpendel");
  const [zielordner, setZielordner] = useState(standardOrdner);
  const [vorlageId, setVorlageId] = useState<LatexVorlageId>("laborprotokoll");
  const [fehler, setFehler] = useState<string | null>(null);

  const [speichernOffen, setSpeichernOffen] = useState(false);
  const [eigeneTitel, setEigeneTitel] = useState(
    aktuellesProjektName ? `${aktuellesProjektName} (Vorlage)` : "Eigene Protokoll-Vorlage",
  );
  const [vorlageHinweis, setVorlageHinweis] = useState<string | null>(null);

  const gewaehlteVorlage = alleVorlagen.find((v) => v.id === vorlageId) ?? alleVorlagen[0];

  function absenden(e: FormEvent) {
    e.preventDefault();
    const sauberName = name.trim();
    const sauberOrdner = zielordner.trim();
    if (!sauberName) {
      setFehler("Bitte einen Projektnamen eingeben.");
      return;
    }
    if (!sauberOrdner) {
      setFehler("Bitte einen Zielordner im Vault angeben.");
      return;
    }
    setFehler(null);
    onErstellen({
      name: sauberName,
      zielordner: sauberOrdner,
      vorlageId,
    });
  }

  function vorlageSichern() {
    const sauber = eigeneTitel.trim();
    if (!sauber || !onAlsVorlageSpeichern) return;
    onAlsVorlageSpeichern(sauber);
    setVorlageHinweis(`Vorlage „${sauber}“ gespeichert und oben auswählbar.`);
    setSpeichernOffen(false);
  }

  const inhalt = (
    <form className="latex-neu" onSubmit={absenden} noValidate data-testid="latex-neu-dialog">
      <div className="latex-neu-kopf">
        <div className="stapel">
          <h2 id={titelId}>Neues LaTeX-Projekt</h2>
          <p className="klein gedaempft">
            Legt einen sauberen Projektordner mit Hauptdatei, Literaturdatei und Bilder-Ordner im Vault an.
          </p>
        </div>
        {!eingebettet && (
          <button
            type="button"
            className="symbol-knopf"
            aria-label="Dialog schließen"
            onClick={onAbbrechen}
          >
            <SymbolBild name="schliessen" groesse={16} />
          </button>
        )}
      </div>

      <div className="latex-neu-felder">
        <label className="latex-feld" htmlFor={nameId}>
          <span className="etikett">Projektname</span>
          <input
            id={nameId}
            type="text"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (fehler) setFehler(null);
            }}
            placeholder="z. B. Protokoll Mechanik 02"
          />
        </label>

        <label className="latex-feld" htmlFor={ordnerId}>
          <span className="etikett">Zielordner</span>
          <input
            id={ordnerId}
            type="text"
            value={zielordner}
            onChange={(e) => {
              setZielordner(e.target.value);
              if (fehler) setFehler(null);
            }}
            placeholder="z. B. Physik/Praktikum"
          />
        </label>
      </div>

      <div className="latex-vorlagen-block">
        <div className="zeile">
          <span className="etikett">Vorlage wählen</span>
          <Hilfe
            name="LaTeX-Vorlagen"
            text="Vier Standard-Vorlagen sind immer enthalten. Eigene Vorlagen lassen sich direkt aus bestehenden Projekten speichern."
          />
        </div>

        <div className="latex-vorlagen-raster" role="radiogroup" aria-label="LaTeX-Vorlage">
          {alleVorlagen.map((v) => {
            const aktiv = v.id === vorlageId;
            return (
              <button
                key={v.id}
                type="button"
                role="radio"
                aria-checked={aktiv}
                className={aktiv ? "latex-vorlage-wahl aktiv" : "latex-vorlage-wahl"}
                onClick={() => setVorlageId(v.id)}
                data-testid={`latex-vorlage-${v.id}`}
              >
                <span className="latex-vorlage-kopf">
                  <strong>{v.titel}</strong>
                  {v.istEigen && <span className="chip">Eigene Vorlage</span>}
                </span>
                <span className="klein gedaempft">{v.kurz}</span>
              </button>
            );
          })}
        </div>

        <div className="latex-vorlage-vorschau">
          <span className="klein gedaempft">Wird angelegt:</span>
          <div className="latex-datei-chips">
            {gewaehlteVorlage.dateien.map((datei) => (
              <span key={datei} className="chip mono">
                {datei}
              </span>
            ))}
          </div>
        </div>
      </div>

      {onAlsVorlageSpeichern && (
        <div className="latex-eigene-vorlage">
          <div className="zeile">
            <button
              type="button"
              className="verweis"
              aria-expanded={speichernOffen}
              onClick={() => setSpeichernOffen((offen) => !offen)}
            >
              Aus aktuellem Projekt als Vorlage speichern
            </button>
            {aktuellesProjektName && (
              <span className="klein gedaempft">({aktuellesProjektName})</span>
            )}
          </div>

          {speichernOffen && (
            <div className="latex-eigene-zeile">
              <label className="unsichtbar" htmlFor={vorlageNameId}>
                Name der neuen Vorlage
              </label>
              <input
                id={vorlageNameId}
                type="text"
                value={eigeneTitel}
                onChange={(e) => setEigeneTitel(e.target.value)}
                placeholder="Name der Vorlage"
              />
              <button
                type="button"
                className="mit-symbol"
                disabled={!eigeneTitel.trim()}
                onClick={vorlageSichern}
              >
                <SymbolBild name="plus" groesse={16} />
                Als Vorlage speichern
              </button>
            </div>
          )}

          {vorlageHinweis && (
            <p className="klein erfolg" role="status">
              {vorlageHinweis}
            </p>
          )}
        </div>
      )}

      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}

      <div className="latex-neu-fuss">
        <button type="button" onClick={onAbbrechen}>
          Abbrechen
        </button>
        <button type="submit" className="primaer mit-symbol" data-testid="latex-projekt-erstellen">
          <SymbolBild name="plus" groesse={16} />
          Projekt erstellen
        </button>
      </div>
    </form>
  );

  if (eingebettet) {
    return <div className="karte latex-neu-eingebettet">{inhalt}</div>;
  }

  return (
    <Dialog onSchliessen={onAbbrechen} aria-labelledby={titelId} groesseMerken="latex-neu">
      {inhalt}
    </Dialog>
  );
}
