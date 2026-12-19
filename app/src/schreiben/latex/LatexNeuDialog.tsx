import { useState, type FormEvent } from "react";
import { Dialog } from "../../design/Dialog";
import type { VorlageArt } from "./api";

/** The L1 templates (`lern_core::latex::vorlagen`) in the order of the core. */
const VORLAGEN: { art: VorlageArt; name: string; text: string }[] = [
  { art: "minimal", name: "Leer", text: "Nur das Grundgerüst" },
  { art: "laborprotokoll", name: "Laborprotokoll", text: "Ziel, Aufbau, Messung, Auswertung, Literatur" },
  { art: "hausuebung", name: "Übungsabgabe", text: "Aufgaben mit Lösungen" },
  { art: "seminararbeit", name: "Wissenschaftliche Arbeit", text: "Abschlussarbeit mit Kapiteln und Literatur" },
];

interface Props {
  /** The folder it lands in, as shown in the tree (`""` the vault's top). */
  ort: string;
  /** Creates the folder with `main.tex` from the template; a rejection keeps the dialog open with the reason. */
  onAnlegen: (titel: string, vorlage: VorlageArt) => Promise<void>;
  onSchliessen: () => void;
}

/** „Neues LaTeX-Projekt“: name and template; the project folder gets the name. */
export function LatexNeuDialog({ ort, onAnlegen, onSchliessen }: Props) {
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
        <h2 id="latex-neu-titel">Neues LaTeX-Projekt</h2>
        <p className="klein gedaempft">In {ort || "der obersten Ebene"}</p>
        <label>
          Projektname
          <input type="text" autoFocus value={titel} onChange={(e) => setTitel(e.target.value)} placeholder="z. B. Pendel-Protokoll" />
        </label>
        <fieldset>
          <legend>Vorlage</legend>
          {VORLAGEN.map((v) => (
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
            Abbrechen
          </button>
          <button type="submit" className="primaer" disabled={!titel.trim() || laeuft}>
            Anlegen
          </button>
        </p>
      </form>
    </Dialog>
  );
}

/** The empty state: no `.tex` anywhere yet, and the way to the first project. */
export function LatexLeer({ onNeu }: { onNeu: () => void }) {
  return (
    <div className="latex-leer">
      <p className="gedaempft">Noch keine LaTeX-Projekte.</p>
      <button type="button" onClick={onNeu}>
        Neues LaTeX-Projekt
      </button>
    </div>
  );
}
