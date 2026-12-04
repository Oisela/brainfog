import { useState, type FormEvent } from "react";
import { HILFSMITTEL_MODI } from "../ansichten/pruefungen-darstellung";
import { Hilfe } from "../design/Hilfe";
import { dateiRolle, frage, schritte, standardTitel, type AnlegeArt } from "./ablauf";
import { tauriAnlegenApi, type AnlegenApi, type DateiAufgenommen } from "./api";
import { Bestand } from "./Bestand";
import "./anlegen.css";

interface Rueckschritt {
  /** What happened, as the line above „Rückgängig“ says it. */
  text: string;
  /** The question to return to. */
  index: number;
  zurueck: () => Promise<void>;
}

const LEER = { titel: "", termin: "", prof: "", modus: "", hilfsmittel: "", lernbeginn: "" };

/**
 * Sets up an exam or a field, one question at a time. Every answer is written at once, so leaving
 * loses nothing, and every answer can be taken back: no dialog asks before anything happens.
 */
export function Anlegen({
  art,
  api = tauriAnlegenApi,
  onFertig,
  onAbbrechen,
}: {
  art: AnlegeArt;
  api?: AnlegenApi;
  /** The subject stands, open it. */
  onFertig: (fach: string) => void;
  /** Nothing was left behind. */
  onAbbrechen: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [fach, setFach] = useState<string | null>(null);
  const [werte, setWerte] = useState(LEER);
  const [dateien, setDateien] = useState<DateiAufgenommen[]>([]);
  const [verlauf, setVerlauf] = useState<Rueckschritt[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  const liste = schritte(art);
  const schritt = liste[index];
  const rolle = dateiRolle(schritt);
  const letzte = verlauf[verlauf.length - 1];

  async function gesichert(tue: () => Promise<void>) {
    if (laeuft) return;
    setLaeuft(true);
    try {
      await tue();
      setFehler(null);
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(false);
    }
  }

  const weiter = () => setIndex((i) => Math.min(i + 1, liste.length - 1));

  function merke(text: string, zurueck: () => Promise<void>) {
    setVerlauf((v) => [...v, { text, index, zurueck }]);
  }

  /** Writes the answer to the question on screen, if there is one, and goes on. */
  function antworten(ohneAntwort = false) {
    return gesichert(async () => {
      if (schritt === "titel") {
        const titel = (ohneAntwort ? "" : werte.titel).trim() || standardTitel(art);
        const id = await api.fachAnlegen(titel, art === "pruefung");
        setFach(id);
        merke(`„${titel}“ ist angelegt.`, async () => {
          await api.fachZuruecknehmen(id);
          setFach(null);
        });
      } else if (fach && !ohneAntwort) {
        await antwortSchreiben(fach);
      }
      weiter();
    });
  }

  async function antwortSchreiben(f: string) {
    if (schritt === "termin" && werte.termin) {
      await api.terminSetzen(f, werte.termin);
      merke("Der Termin ist eingetragen.", () => api.terminSetzen(f, ""));
    } else if (schritt === "prof" && werte.prof.trim()) {
      await api.prueferSetzen(f, werte.prof.trim());
      merke("Der Prüfer ist eingetragen.", () => api.prueferSetzen(f, ""));
    } else if (schritt === "hilfsmittel" && (werte.modus || werte.hilfsmittel.trim())) {
      await api.hilfsmittelSetzen(f, werte.modus || null, werte.hilfsmittel.trim() || null);
      merke("Die Hilfsmittel sind eingetragen.", () => api.hilfsmittelSetzen(f, null, null));
    } else if (schritt === "lernbeginn" && werte.lernbeginn) {
      await api.lernbeginnSetzen(f, werte.lernbeginn);
      merke("Der Lernbeginn ist eingetragen.", () => api.lernbeginnSetzen(f, ""));
    }
  }

  function dateienHolen() {
    return gesichert(async () => {
      if (!fach || !rolle) return;
      const neu: DateiAufgenommen[] = [];
      try {
        for (const pfad of await api.dateienWaehlen()) {
          const d = await api.dateiAufnehmen(fach, rolle, pfad);
          if (d.neu) neu.push(d);
        }
      } finally {
        // What came in before a broken file stays, and stays undoable.
        if (neu.length > 0) {
          setDateien((alt) => [...alt, ...neu]);
          merke(neu.length === 1 ? `${neu[0].datei} ist dabei.` : `${neu.length} Dateien sind dabei.`, async () => {
            for (const d of neu) await api.dateiZuruecknehmen(d.quelle, d.kopiert);
            setDateien((alt) => alt.filter((d) => !neu.includes(d)));
          });
        }
      }
    });
  }

  function rueckgaengig() {
    return gesichert(async () => {
      if (!letzte) return;
      await letzte.zurueck();
      setVerlauf((v) => v.slice(0, -1));
      setIndex(letzte.index);
    });
  }

  function absenden(e: FormEvent) {
    e.preventDefault();
    void antworten();
  }

  const feld = (name: keyof typeof LEER) => ({
    value: werte[name],
    onChange: (e: { target: { value: string } }) => setWerte((w) => ({ ...w, [name]: e.target.value })),
  });

  return (
    <section className="ansicht anlegen" data-testid="anlegen">
      <header className="ansicht-kopf">
        <h1>{art === "pruefung" ? "Neue Prüfung" : "Neuer Bereich"}</h1>
        <span className="klein gedaempft">
          {index + 1} von {liste.length}
        </span>
      </header>

      {schritt === "bestand" ? (
        <div className="anlegen-schritt">
          <h2>{frage(schritt, art)}</h2>
          {fach && <Bestand fachId={fach} pruefung={art === "pruefung"} api={api} />}
          <div className="anlegen-knoepfe">
            <button className="primaer" onClick={() => fach && onFertig(fach)}>
              {art === "pruefung" ? "Zum Fach" : "Zum Bereich"}
            </button>
          </div>
        </div>
      ) : rolle ? (
        <div className="anlegen-schritt">
          <Hilfe
            name="Dateien"
            text={
              <>
                PDFs bleiben außerhalb von Git. Liegt eine Datei schon in deinem PDF-Ordner, bleibt sie dort, sonst kommt
                eine Kopie nach <span className="mono">quellen/dateien/</span>.
              </>
            }
          >
            <h2>{frage(schritt, art)}</h2>
          </Hilfe>
          <ul className="liste-schlicht" aria-label="Dateien">
            {dateien.map((d) => (
              <li key={d.quelle}>{d.datei}</li>
            ))}
          </ul>
          <div className="anlegen-knoepfe">
            <button disabled={laeuft} onClick={() => void dateienHolen()}>
              Dateien wählen
            </button>
            <button className="primaer" disabled={laeuft} onClick={weiter}>
              Weiter
            </button>
          </div>
        </div>
      ) : (
        <form className="anlegen-schritt" onSubmit={absenden}>
          <h2>{frage(schritt, art)}</h2>
          {schritt === "titel" && <input aria-label={frage(schritt, art)} autoFocus {...feld("titel")} />}
          {schritt === "termin" && <input type="date" aria-label="Prüfungstermin" {...feld("termin")} />}
          {schritt === "prof" && <input aria-label="Erster Prüfer" {...feld("prof")} />}
          {schritt === "lernbeginn" && <input type="date" aria-label="Lernbeginn" {...feld("lernbeginn")} />}
          {schritt === "hilfsmittel" && (
            <>
              <select aria-label="Art der Hilfsmittel" {...feld("modus")}>
                <option value="">Nicht angegeben</option>
                {HILFSMITTEL_MODI.map((m) => (
                  <option key={m.modus} value={m.modus}>
                    {m.text}
                  </option>
                ))}
              </select>
              <input
                aria-label="Hilfsmittel genauer"
                placeholder="z. B. A4 handschriftlich, Taschenrechner"
                {...feld("hilfsmittel")}
              />
            </>
          )}
          <div className="anlegen-knoepfe">
            <button type="submit" className="primaer" disabled={laeuft}>
              Weiter
            </button>
            <button type="button" disabled={laeuft} onClick={() => void antworten(true)}>
              Überspringen
            </button>
          </div>
        </form>
      )}

      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
      {letzte && (
        <p className="anlegen-zuletzt klein" role="status">
          <span>{letzte.text}</span>
          <button className="verweis" disabled={laeuft} onClick={() => void rueckgaengig()}>
            Rückgängig
          </button>
        </p>
      )}
      {verlauf.length === 0 && (
        <button className="verweis klein" onClick={onAbbrechen}>
          Abbrechen
        </button>
      )}
      {verlauf.length > 0 && fach && schritt !== "bestand" && (
        <button className="verweis klein" onClick={() => onFertig(fach)}>
          Später weiter
        </button>
      )}
    </section>
  );
}
