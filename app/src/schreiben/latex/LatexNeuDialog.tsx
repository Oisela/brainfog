import { useState, type FormEvent } from "react";
import { Dialog } from "../../design/Dialog";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import type { VorlageArt } from "./api";

/** The L1 templates (`lern_core::latex::vorlagen`) in the order of the core. */
const VORLAGEN_DE: { art: VorlageArt; name: string; text: string }[] = [
  { art: "minimal", name: "Leer", text: "Nur das Grundgerüst" },
  { art: "laborprotokoll", name: "Laborprotokoll", text: "Ziel, Aufbau, Messung, Auswertung, Literatur" },
  { art: "hausuebung", name: "Übungsabgabe", text: "Aufgaben mit Lösungen" },
  { art: "seminararbeit", name: "Wissenschaftliche Arbeit", text: "Abschlussarbeit mit Kapiteln und Literatur" },
];

const VORLAGEN_EN: { art: VorlageArt; name: string; text: string }[] = [
  { art: "minimal", name: "Empty", text: "Basic skeleton only" },
  { art: "laborprotokoll", name: "Lab report", text: "Goal, setup, measurement, analysis, references" },
  { art: "hausuebung", name: "Homework", text: "Exercises with solutions" },
  { art: "seminararbeit", name: "Academic paper", text: "Paper with chapters and references" },
];

function vorlagenFuer(sprache: AppSprache) {
  return sprache === "en" ? VORLAGEN_EN : VORLAGEN_DE;
}

interface Props {
  /** The folder it lands in, as shown in the tree (`""` the vault's top). */
  ort: string;
  /** Creates the folder with `main.tex` from the template; a rejection keeps the dialog open with the reason. */
  onAnlegen: (titel: string, vorlage: VorlageArt) => Promise<void>;
  onSchliessen: () => void;
}

/** „Neues LaTeX-Projekt“: name and template; the project folder gets the name. */
export function LatexNeuDialog({ ort, onAnlegen, onSchliessen }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [titel, setTitel] = useState("");
  const [vorlage, setVorlage] = useState<VorlageArt>("laborprotokoll");
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function anlegen(e: FormEvent) {
    e.preventDefault();
    if (!titel.trim()) return;
    setLaeuft(true);
    setFehler(null);
    try {
      await onAnlegen(titel.trim(), vorlage);
      onSchliessen();
    } catch (f) {
      setFehler(String(f));
      setLaeuft(false);
    }
  }

  return (
    <Dialog aria-labelledby="latex-neu-titel" onSchliessen={onSchliessen} portal>
      <form className="latex-neu" onSubmit={(e) => void anlegen(e)}>
        <h2 id="latex-neu-titel">{tr("Neues LaTeX-Projekt", "New LaTeX project")}</h2>
        <p className="klein gedaempft">
          {tr(`In ${ort || "der obersten Ebene"}`, `In ${ort || "top level"}`)}
        </p>
        <label>
          {tr("Projektname", "Project name")}
          <input
            type="text"
            autoFocus
            value={titel}
            onChange={(e) => setTitel(e.target.value)}
            placeholder={tr("z. B. Pendel-Protokoll", "e.g. Pendulum Lab Report")}
          />
        </label>
        <fieldset>
          <legend>{tr("Vorlage", "Template")}</legend>
          {vorlagenFuer(sprache).map((v) => (
            <label key={v.art} className="latex-neu-vorlage">
              <input type="radio" name="latex-vorlage" value={v.art} checked={vorlage === v.art} onChange={() => setVorlage(v.art)} />
              <span>
                {v.name} <span className="gedaempft klein">{v.text}</span>
              </span>
            </label>
          ))}
        </fieldset>
        {fehler && (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        )}
        <p className="latex-neu-knoepfe">
          <button type="button" onClick={onSchliessen}>
            {tr("Abbrechen", "Cancel")}
          </button>
          <button type="submit" className="primaer" disabled={!titel.trim() || laeuft}>
            {tr("Anlegen", "Create")}
          </button>
        </p>
      </form>
    </Dialog>
  );
}

/** The empty state: no `.tex` anywhere yet, and the way to the first project. */
export function LatexLeer({ onNeu }: { onNeu: () => void }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <div className="latex-leer">
      <p className="gedaempft">{tr("Noch keine LaTeX-Projekte.", "No LaTeX projects yet.")}</p>
      <button type="button" onClick={onNeu}>
        {tr("Neues LaTeX-Projekt", "New LaTeX project")}
      </button>
    </div>
  );
}
