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
export function CortexStart({ name, dateien, onZu, start = 0 }: { name: string; dateien: { name: string; art?: string | null }[]; onZu: () => void; start?: number }) {
  const [schritt, setSchritt] = useState(start);
  const [lauf, setLauf] = useState(start > 0 ? 4 : 0);
  const pdfs = dateien.filter((d) => /\.pdf$/i.test(d.name));
  const skripten = pdfs.filter((d) => d.art === "skript");
  const wahl = skripten.length ? skripten : pdfs;
  const [haupt, setHaupt] = useState(wahl[0]?.name ?? "");
  const [pruefer, setPruefer] = useState("");
  const [form, setForm] = useState("schriftlich");
  const [koennen, setKoennen] = useState("verstehen und herleiten");
  const [was, setWas] = useState("Fach mit Prüfung");
  const [mittel, setMittel] = useState<string[]>(["Taschenrechner"]);
  const [kapitel, setKapitel] = useState<Record<string, string>>({});
  // Played guess of the tutor: the newest old exam is from the same examiner.
  // He corrects the tutor's find: which files are old exams, their year, who set them.
  const [alteNamen, setAlteNamen] = useState(() => dateien.filter((d) => d.art === "altpruefung").map((d) => d.name));
  const [jahre, setJahre] = useState<Record<string, string>>({});
  const [nurAufgaben, setNurAufgaben] = useState<Record<string, string>>({});
  const [anmerkung, setAnmerkung] = useState<Record<string, string>>({});
  const [profName, setProfName] = useState<Record<string, string>>({});
  const alte = dateien.filter((d) => alteNamen.includes(d.name));
  const [vonWem, setVonWem] = useState<Record<string, string>>(() => Object.fromEntries(alte.map((d, i) => [d.name, i === 0 ? "gleicher Prof" : "weiß nicht"])));
  const [wichtig, setWichtig] = useState(() => dateien.filter((d) => d.art !== "folien").map((d) => d.name));

  useEffect(() => {
    if (schritt !== 0 || lauf >= 4) return;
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
  const zeilen = [`Ordner gelesen: ${dateien.length} Dateien`, `Einsortiert: ${zahl.join(", ") || "noch nichts erkannt"}`, "Index angelegt, Kapitel und Aufgaben erkannt", `Altprüfungen gefunden: ${alte.length}`];
  const LETZTER = 3;
  const jahr = (n: string) => n.match(/(?:19|20)\d\d/)?.[0] ?? "";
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
    melde(`Hier würde der Cortex „${name}“ angelegt: Hauptskriptum „${haupt || "keines"}“, Prüfer „${pruefer || "offen"}“, ${was}, ${form}, ${koennen}, erlaubt: ${mittel.join(" und ") || "nichts"}, ${alte.length} Altprüfungen, ${wichtig.length} Dateien prüfungsrelevant.`);
    if (imLauf) spiel.setze({ lauf: "Cortex", schritt: 5 });
    onZu();
  };

  return (
    <Dialog className="lektion-fenster spiel-fenster ende" label={`Cortex einrichten: ${name}`} onSchliessen={onZu} portal>
      <header className="ende-kopf">
        <div>
          <p className="ende-marke">
            <span>Cortex</span> Schritt {schritt + 1}/{LETZTER + 1}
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
          <div className="cortex-start-feld">
            Was ist das?
            {chips(["Fach mit Prüfung", "Projekt", "Research Area"], was, setWas)}
          </div>
          <label className="cortex-start-feld">
            Hauptskriptum (danach richten sich Schreibweise und Formeln)
            <select value={haupt} onChange={(e) => setHaupt(e.target.value)}>
              {wahl.length === 0 && <option value="">Kein PDF im Ordner</option>}
              {wahl.map((d) => (
                <option key={d.name}>{d.name}</option>
              ))}
            </select>
          </label>
          {was === "Fach mit Prüfung" && (
            <>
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
            {chips(["auswendig", "verstehen und herleiten", "nur nachschauen"], koennen, setKoennen)}
          </div>
              <div className="cortex-start-feld">
                Was darfst du in der Prüfung verwenden? (Der Tutor verlangt dann nicht, dass du es im Kopf kannst.)
                <div className="cortex-start-chips">
                  {["Taschenrechner", "Cheat Sheet", "Formelsammlung"].map((m) => (
                    <button key={m} type="button" role="checkbox" aria-checked={mittel.includes(m)} onClick={() => setMittel(mittel.includes(m) ? mittel.filter((x) => x !== m) : [...mittel, m])}>
                      {m}
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </section>
      )}
      {schritt === 2 && (
        <section className="ende-teil">
          <h3>
            <SymbolBild name="aufgaben" /> Altprüfungen <code>{alte.length} gefunden</code>
          </h3>
          <p className="klein gedaempft">Vom gleichen Prof und neu zählt am meisten. Der Tutor rät, du stellst richtig: Jahr, von wem, ob es überhaupt eine ist, nur einzelne Aufgaben, und was daran anders ist.</p>
          {alte.length === 0 && <p className="klein">In diesem Ordner hat der Tutor keine Altprüfung erkannt. Du kannst später welche dazulegen.</p>}
          <ul className="ende-karten cortex-start-liste">
            {alte.map((d) => (
              <li key={d.name}>
                <span>
                  {d.name}
                  <input className="cortex-start-jahr" aria-label={`Jahr von ${d.name}`} placeholder="Jahr" value={jahre[d.name] ?? jahr(d.name)} onChange={(e) => setJahre({ ...jahre, [d.name]: e.target.value })} />
                  <button type="button" className="cortex-start-weg" aria-label={`${d.name} ist keine Altprüfung`} title="Ist keine Altprüfung" onClick={() => setAlteNamen(alteNamen.filter((n) => n !== d.name))}>
                    <SymbolBild name="schliessen" groesse={12} />
                  </button>
                </span>
                {chips(["gleicher Prof", "anderer Prof", "weiß nicht"], vonWem[d.name] ?? "weiß nicht", (w) => setVonWem({ ...vonWem, [d.name]: w }))}
                <span className="cortex-start-genauer">
                  <input aria-label={`Prof von ${d.name}`} placeholder="Prof" value={profName[d.name] ?? (vonWem[d.name] === "gleicher Prof" ? pruefer : "")} onChange={(e) => setProfName({ ...profName, [d.name]: e.target.value })} />
                  <input aria-label={`Nur diese Aufgaben aus ${d.name}`} placeholder="alle Aufgaben, oder z. B. 2, 4" value={nurAufgaben[d.name] ?? ""} onChange={(e) => setNurAufgaben({ ...nurAufgaben, [d.name]: e.target.value })} />
                  <input aria-label={`Anmerkung zu ${d.name}`} placeholder="Anmerkung, z. B. anderer Stil" value={anmerkung[d.name] ?? ""} onChange={(e) => setAnmerkung({ ...anmerkung, [d.name]: e.target.value })} />
                </span>
              </li>
            ))}
          </ul>
          <select className="cortex-start-dazu" aria-label="Weitere Datei als Altprüfung" value="" onChange={(e) => e.target.value && setAlteNamen([...alteNamen, e.target.value])}>
            <option value="">＋ Der Tutor hat eine übersehen …</option>
            {dateien.filter((d) => !alteNamen.includes(d.name)).map((d) => (
              <option key={d.name}>{d.name}</option>
            ))}
          </select>
        </section>
      )}
      {schritt === 3 && (
        <section className="ende-teil">
          <h3>
            <SymbolBild name="aufgaben" /> Prüfungsrelevant <code>{wichtig.length} gewählt</code>
          </h3>
          <p className="klein gedaempft">Der Tutor schlägt vor, du hakst ab. Bei einem PDF kannst du es auf Kapitel einschränken.</p>
          <ul className="ende-karten cortex-start-liste">
            {dateien.map((d) => (
              <li key={d.name} data-nimm={wichtig.includes(d.name) ? "" : undefined}>
                <button type="button" className="ende-haken" role="checkbox" aria-checked={wichtig.includes(d.name)} aria-label={`Prüfungsrelevant: ${d.name}`} onClick={() => setWichtig(wichtig.includes(d.name) ? wichtig.filter((n) => n !== d.name) : [...wichtig, d.name])} />
                <span>{d.name}</span>
                {wichtig.includes(d.name) && /\.pdf$/i.test(d.name) && <input className="cortex-start-kapitel" aria-label={`Nur diese Kapitel aus ${d.name}`} placeholder="alle Kapitel, oder z. B. 1–4, 6" value={kapitel[d.name] ?? ""} onChange={(e) => setKapitel({ ...kapitel, [d.name]: e.target.value })} />}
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
        <button type="button" className="primaer" disabled={schritt === 0 && lauf < 4} onClick={() => (schritt < LETZTER ? setSchritt(schritt + 1) : fertig())}>
          {schritt < LETZTER ? "Weiter" : "Cortex anlegen"}
        </button>
      </footer>
    </Dialog>
  );
}
