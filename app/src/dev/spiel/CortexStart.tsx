import { useEffect, useState } from "react";
import { Dialog } from "../../design/Dialog";
import { SymbolBild } from "../../design/SymbolBild";
import { spiel } from "./spiel";
import "./spiel.css";

const melde = (text: string) => window.dispatchEvent(new CustomEvent("spiel-meldung", { detail: { text, bleibt: true } }));
const ART_WORT: Record<string, string> = { skript: "Skripten", uebungsblatt: "Übungsblätter", folien: "Folien", altpruefung: "Altprüfungen" };

/**
 * Dev proposal (8. 12. night): "make this folder a Cortex" from the right-click menu of a folder.
 * Played, writes nothing. Behind it: the tutor reads the folder, sorts every file into its kind,
 * builds the index, then asks what the planning cannot know (main script, examiner, how he has to
 * know it, what counts for the exam) and stores that with the Cortex.
 */
export function CortexStart({ name, dateien, onZu }: { name: string; dateien: { name: string; art?: string | null }[]; onZu: () => void }) {
  const [schritt, setSchritt] = useState(0);
  const [lauf, setLauf] = useState(0);
  const pdfs = dateien.filter((d) => /\.pdf$/i.test(d.name));
  const skripten = pdfs.filter((d) => d.art === "skript");
  const wahl = skripten.length ? skripten : pdfs;
  const [haupt, setHaupt] = useState(wahl[0]?.name ?? "");
  const [pruefer, setPruefer] = useState("");
  const [form, setForm] = useState("schriftlich");
  const [koennen, setKoennen] = useState("Formelsammlung erlaubt");
  const [wichtig, setWichtig] = useState(() => dateien.filter((d) => d.art !== "folien").map((d) => d.name));

  useEffect(() => {
    if (schritt !== 0 || lauf >= 3) return;
    const t = setTimeout(() => setLauf(lauf + 1), 900);
    return () => clearTimeout(t);
  }, [schritt, lauf]);

  // Inside the workflow "Cortex" the window moves its step list along.
  const imLauf = spiel.zustand()?.lauf === "Cortex";
  useEffect(() => {
    if (imLauf) spiel.setze({ lauf: "Cortex", schritt: schritt + 1 });
  }, [imLauf, schritt]);

  const zahl = Object.entries(ART_WORT)
    .map(([art, wort]) => [dateien.filter((d) => d.art === art).length, wort] as const)
    .filter(([n]) => n > 0)
    .map(([n, wort]) => `${n} ${wort}`);
  const zeilen = [`Ordner gelesen: ${dateien.length} Dateien`, `Einsortiert: ${zahl.join(", ") || "noch nichts erkannt"}`, "Index angelegt, Kapitel und Aufgaben erkannt"];
  const chips = (werte: string[], wert: string, setze: (w: string) => void) => (
    <div className="cortex-start-chips" role="radiogroup">
      {werte.map((w) => (
        <button key={w} type="button" role="radio" aria-checked={w === wert} onClick={() => setze(w)}>
          {w}
        </button>
      ))}
    </div>
  );
  const fertig = () => {
    melde(`Hier würde der Cortex „${name}“ angelegt: Hauptskriptum „${haupt || "keines"}“, Prüfer „${pruefer || "offen"}“, ${form}, ${koennen}, ${wichtig.length} Dateien prüfungsrelevant.`);
    if (imLauf) spiel.setze({ lauf: "Cortex", schritt: 4 });
    onZu();
  };

  return (
    <Dialog className="lektion-fenster spiel-fenster ende" label={`Cortex einrichten: ${name}`} onSchliessen={onZu} portal>
      <header className="ende-kopf">
        <div>
          <p className="ende-marke">
            <span>Cortex</span> Schritt {schritt + 1}/3
          </p>
          <h2>{name} einrichten</h2>
        </div>
        <button type="button" className="ende-zu" aria-label="Schließen" title="Schließen" onClick={onZu}>
          <SymbolBild name="schliessen" />
        </button>
      </header>
      {schritt === 0 && (
        <section className="ende-teil">
          <h3>
            <SymbolBild name="gehirn" /> Der Tutor sieht den Ordner durch
          </h3>
          <ul className="cortex-start-lauf">
            {zeilen.map((z, i) => (
              <li key={z} data-stand={i < lauf ? "fertig" : i === lauf ? "laeuft" : "wartet"}>
                {i < lauf ? <SymbolBild name="haken" groesse={14} /> : <i className={i === lauf ? "spiel-dreht" : undefined} />} {z}
              </li>
            ))}
          </ul>
        </section>
      )}
      {schritt === 1 && (
        <section className="ende-teil">
          <h3>
            <SymbolBild name="buch" /> Was der Tutor nicht wissen kann
          </h3>
          <label className="cortex-start-feld">
            Hauptskriptum (danach richten sich Schreibweise und Formeln)
            <select value={haupt} onChange={(e) => setHaupt(e.target.value)}>
              {wahl.length === 0 && <option value="">Kein PDF im Ordner</option>}
              {wahl.map((d) => (
                <option key={d.name}>{d.name}</option>
              ))}
            </select>
          </label>
          <label className="cortex-start-feld">
            Wer prüft?
            <input value={pruefer} onChange={(e) => setPruefer(e.target.value)} placeholder="Name der Prüferin oder des Prüfers" />
          </label>
          <div className="cortex-start-feld">
            Prüfung
            {chips(["schriftlich", "mündlich", "beides"], form, setForm)}
          </div>
          <div className="cortex-start-feld">
            Wie musst du es können?
            {chips(["auswendig", "Formelsammlung erlaubt", "nur nachschauen"], koennen, setKoennen)}
          </div>
        </section>
      )}
      {schritt === 2 && (
        <section className="ende-teil">
          <h3>
            <SymbolBild name="aufgaben" /> Prüfungsrelevant <code>{wichtig.length} gewählt</code>
          </h3>
          <p className="klein gedaempft">Der Tutor schlägt vor, du hakst ab. Später je Kapitel genauer.</p>
          <ul className="ende-karten cortex-start-liste">
            {dateien.map((d) => (
              <li key={d.name} data-nimm={wichtig.includes(d.name) ? "" : undefined}>
                <button type="button" className="ende-haken" role="checkbox" aria-checked={wichtig.includes(d.name)} aria-label={`Prüfungsrelevant: ${d.name}`} onClick={() => setWichtig(wichtig.includes(d.name) ? wichtig.filter((n) => n !== d.name) : [...wichtig, d.name])} />
                <span>{d.name}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <footer className="ende-fuss">
        <p>
          <SymbolBild name="uhr" /> {schritt === 0 ? "Läuft im Hintergrund weiter, wenn du das Fenster schließt." : "Alles lässt sich später im Cortex ändern."}
        </p>
        {schritt > 0 && (
          <button type="button" onClick={() => setSchritt(schritt - 1)}>
            Zurück
          </button>
        )}
        <button type="button" className="primaer" disabled={schritt === 0 && lauf < 3} onClick={() => (schritt < 2 ? setSchritt(schritt + 1) : fertig())}>
          {schritt < 2 ? "Weiter" : "Cortex anlegen"}
        </button>
      </footer>
    </Dialog>
  );
}
