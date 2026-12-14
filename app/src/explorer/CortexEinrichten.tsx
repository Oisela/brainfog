import { useEffect, useState } from "react";
import type { CortexAltpruefung } from "../../../typen/CortexAltpruefung";
import type { CortexAngaben } from "../../../typen/CortexAngaben";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";
import { Dialog } from "../design/Dialog";
import { SymbolBild } from "../design/SymbolBild";
import type { ExplorerApi } from "./api";
import "../brett/abschluss.css";
import "./cortex-einrichten.css";

const ART_WORT: Record<string, string> = { skript: "Skripten", uebungsblatt: "Übungsblätter", altpruefung: "Altprüfungen" };
const ARTEN: [string, string][] = [
  ["fach", "Fach mit Prüfung"],
  ["projekt", "Projekt"],
  ["forschung", "Research Area"],
];
const FORMEN: [string, string][] = [
  ["schriftlich", "schriftlich"],
  ["muendlich", "mündlich"],
  ["beides", "beides"],
];
const TIEFEN: [string, string][] = [
  ["auswendig", "auswendig"],
  ["herleiten", "verstehen und herleiten"],
  ["nachschauen", "nur nachschauen"],
];
const MITTEL: [string, string][] = [
  ["taschenrechner", "Taschenrechner"],
  ["cheatsheet", "Cheat Sheet"],
  ["formelsammlung", "Formelsammlung"],
];
const VON: [string, string][] = [
  ["gleich", "gleicher Prof"],
  ["anders", "anderer Prof"],
  ["unbekannt", "weiß nicht"],
];

const nameVon = (pfad: string) => pfad.slice(pfad.lastIndexOf("/") + 1);

/**
 * Setting up a Cortex (NO6): the look-through by rules in the core, then what the app cannot
 * know, the past exams and what counts for the exam. Nothing is stored before "Cortex anlegen";
 * then `cortex_einrichten` switches the folder on and keeps the answers with it.
 */
export function CortexEinrichten({ api, vault, ordner, onZu, onFertig }: { api: ExplorerApi; vault: string; ordner: string; onZu: () => void; onFertig: () => void }) {
  const [durch, setDurch] = useState<CortexDurchsicht | null>(null);
  const [a, setA] = useState<CortexAngaben | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [schritt, setSchritt] = useState(0);
  const [laeuft, setLaeuft] = useState(false);
  const [jahrText, setJahrText] = useState<Record<string, string>>({});

  useEffect(() => {
    let lebt = true;
    api.cortexDurchsehen(vault, ordner).then(
      (d) => {
        if (!lebt) return;
        setDurch(d);
        setA(d.angaben);
      },
      (e) => lebt && setFehler(String(e)),
    );
    return () => {
      lebt = false;
    };
  }, [api, vault, ordner]);

  const dateien = durch?.dateien ?? [];
  const fach = a?.art === "fach";
  // Past exams only for a subject: a project or research area skips that step.
  const schritte = fach ? [0, 1, 2, 3] : [0, 1, 3];
  const stelle = schritte.indexOf(schritt);
  const letzter = stelle === schritte.length - 1;
  const setze = (teil: Partial<CortexAngaben>) => setA((alt) => (alt ? { ...alt, ...teil } : alt));
  const alte = a?.altpruefungen ?? [];
  const setzeAlte = (i: number, teil: Partial<CortexAltpruefung>) => setze({ altpruefungen: alte.map((p, j) => (j === i ? { ...p, ...teil } : p)) });
  const pdfs = dateien.filter((d) => /\.pdf$/i.test(d.pfad));
  const skripten = pdfs.filter((d) => d.art === "skript");
  const wahl = skripten.length ? skripten : pdfs;

  const chips = (werte: [string, string][], wert: string | null | undefined, setzeWert: (w: string) => void, name: string) => (
    <div className="cortex-start-chips" role="radiogroup" aria-label={name}>
      {werte.map(([w, t]) => (
        <button key={w} type="button" role="radio" aria-checked={w === wert} onClick={() => setzeWert(w)}>
          {t}
        </button>
      ))}
    </div>
  );

  async function anlegen() {
    if (!a) return;
    setLaeuft(true);
    setFehler(null);
    try {
      await api.cortexEinrichten(vault, ordner, a);
      onFertig();
    } catch (e) {
      setFehler(String(e));
      setLaeuft(false);
    }
  }

  const zahl = Object.entries(ART_WORT)
    .map(([art, wort]) => [dateien.filter((d) => d.art === art).length, wort] as const)
    .filter(([n]) => n > 0)
    .map(([n, wort]) => `${n} ${wort}`);

  return (
    <Dialog className="lektion-fenster ende" label={`Cortex einrichten: ${ordner}`} onSchliessen={onZu} portal>
      <header className="ende-kopf">
        <div>
          <p className="ende-marke">
            <span>Cortex</span> Schritt {stelle + 1}/{schritte.length}
          </p>
          <h2>{ordner} einrichten</h2>
        </div>
        <button type="button" className="ende-zu" aria-label="Schließen" title="Schließen" onClick={onZu}>
          <SymbolBild name="schliessen" />
        </button>
      </header>
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      {schritt === 0 && (
        <section className="ende-teil">
          <h3>
            <SymbolBild name="gehirn" /> Der Ordner ist durchgesehen
          </h3>
          {!durch ? (
            <p className="klein gedaempft">Liest den Ordner …</p>
          ) : (
            <ul className="cortex-start-lauf">
              {[`Ordner gelesen: ${dateien.length} Dateien`, `Einsortiert: ${zahl.join(", ") || "noch nichts erkannt"}`, `Altprüfungen gefunden: ${alte.length}`].map((z) => (
                <li key={z} data-stand="fertig">
                  <SymbolBild name="haken" groesse={14} /> {z}
                </li>
              ))}
              {durch.gespeichert && <li className="klein gedaempft">Deine Angaben von früher sind eingetragen.</li>}
              {durch.hinweise.map((h) => (
                <li key={h} className="klein fehler">
                  {h}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {schritt === 1 && a && (
        <section className="ende-teil">
          <h3>
            <SymbolBild name="buch" /> Was die App nicht wissen kann
          </h3>
          <div className="cortex-start-feld">
            Was ist das?
            {chips(ARTEN, a.art, (art) => setze({ art }), "Was ist das?")}
          </div>
          <label className="cortex-start-feld">
            Hauptskriptum (danach richten sich Schreibweise und Formeln)
            <select value={a.hauptskriptum ?? ""} onChange={(e) => setze({ hauptskriptum: e.target.value || undefined })}>
              <option value="">{wahl.length === 0 ? "Kein PDF im Ordner" : "Keines"}</option>
              {wahl.map((d) => (
                <option key={d.kennung} value={d.kennung}>
                  {nameVon(d.pfad)}
                </option>
              ))}
            </select>
          </label>
          <div className="cortex-start-feld">
            Wie musst du es können?
            {chips(TIEFEN, a.tiefe, (tiefe) => setze({ tiefe }), "Wie musst du es können?")}
          </div>
          {fach && (
            <>
              <label className="cortex-start-feld">
                Wer prüft?
                <input value={a.pruefer ?? ""} onChange={(e) => setze({ pruefer: e.target.value || undefined })} placeholder="Name der Prüferin oder des Prüfers" />
              </label>
              <div className="cortex-start-feld">
                Prüfung
                {chips(FORMEN, a.form, (form) => setze({ form }), "Prüfung")}
              </div>
              <label className="cortex-start-feld">
                Prüfungsstil
                <input value={a.pruefungsstil ?? ""} onChange={(e) => setze({ pruefungsstil: e.target.value || undefined })} placeholder="z. B. viel Rechnen, kurze Verständnisfragen" />
              </label>
              <div className="cortex-start-feld">
                Was darfst du in der Prüfung verwenden? (Der Tutor verlangt dann nicht, dass du es im Kopf kannst.)
                <div className="cortex-start-chips">
                  {MITTEL.map(([m, t]) => {
                    const an = (a.hilfsmittel ?? []).includes(m);
                    return (
                      <button key={m} type="button" role="checkbox" aria-checked={an} onClick={() => setze({ hilfsmittel: an ? a.hilfsmittel!.filter((x) => x !== m) : [...(a.hilfsmittel ?? []), m] })}>
                        {t}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
          <label className="cortex-start-feld">
            Vorwissen
            <input value={a.vorwissen ?? ""} onChange={(e) => setze({ vorwissen: e.target.value || undefined })} placeholder="z. B. Mathe 1–2 sicher, Tensorrechnung unsicher" />
          </label>
          {(durch?.andere_cortexe?.length ?? 0) > 0 && (
            <div className="cortex-start-feld">
              Verknüpfte Cortices
              <div className="cortex-start-chips">
                {durch!.andere_cortexe!.map((c) => {
                  const an = (a.verknuepft ?? []).includes(c);
                  return (
                    <button key={c} type="button" role="checkbox" aria-checked={an} onClick={() => setze({ verknuepft: an ? a.verknuepft!.filter((x) => x !== c) : [...(a.verknuepft ?? []), c] })}>
                      {c}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </section>
      )}
      {schritt === 2 && a && (
        <section className="ende-teil">
          <h3>
            <SymbolBild name="aufgaben" /> Altprüfungen <code>{alte.length} gefunden</code>
          </h3>
          <p className="klein gedaempft">Vom gleichen Prof und neu zählt am meisten. Die App rät aus dem Dateinamen, du stellst richtig: Jahr, von wem, ob es überhaupt eine ist, nur einzelne Aufgaben, und was daran anders ist.</p>
          {alte.length === 0 && <p className="klein">In diesem Ordner ist keine Altprüfung erkannt. Du kannst unten eine dazunehmen.</p>}
          <ul className="ende-karten cortex-start-liste">
            {alte.map((p, i) => {
              const name = nameVon(dateien.find((d) => d.kennung === p.datei)?.pfad ?? p.datei);
              return (
                <li key={p.datei}>
                  <span>
                    {name}
                    <input
                      className="cortex-start-jahr"
                      aria-label={`Jahr von ${name}`}
                      placeholder="Jahr"
                      inputMode="numeric"
                      maxLength={4}
                      value={jahrText[p.datei] ?? (p.jahr !== undefined ? String(p.jahr) : "")}
                      onChange={(e) => {
                        const roh = e.target.value.replace(/\D/g, "").slice(0, 4);
                        setJahrText((alt) => ({ ...alt, [p.datei]: roh }));
                        setzeAlte(i, { jahr: roh.length === 4 ? Number(roh) : undefined });
                      }}
                    />
                    <button type="button" className="cortex-start-weg" aria-label={`${name} ist keine Altprüfung`} title="Ist keine Altprüfung" onClick={() => setze({ altpruefungen: alte.filter((_, j) => j !== i) })}>
                      <SymbolBild name="schliessen" groesse={12} />
                    </button>
                  </span>
                  {chips(VON, p.von, (von) => setzeAlte(i, { von }), `Von wem ist ${name}?`)}
                  <span className="cortex-start-genauer">
                    <input aria-label={`Prof von ${name}`} placeholder="Prof" value={p.pruefer ?? ""} onChange={(e) => setzeAlte(i, { pruefer: e.target.value || undefined })} />
                    <input
                      aria-label={`Nur diese Aufgaben aus ${name}`}
                      placeholder="alle Aufgaben, oder z. B. 2, 4"
                      defaultValue={(p.aufgaben ?? []).join(", ")}
                      onChange={(e) => setzeAlte(i, { aufgaben: e.target.value.split(/[,;\s]+/).filter(Boolean) })}
                    />
                    <input aria-label={`Anmerkung zu ${name}`} placeholder="Anmerkung, z. B. anderer Stil" value={p.anmerkung ?? ""} onChange={(e) => setzeAlte(i, { anmerkung: e.target.value || undefined })} />
                  </span>
                </li>
              );
            })}
          </ul>
          <select
            className="cortex-start-dazu"
            aria-label="Weitere Datei als Altprüfung"
            value=""
            onChange={(e) => e.target.value && setze({ altpruefungen: [...alte, { datei: e.target.value, von: "unbekannt", aufgaben: [] }] })}
          >
            <option value="">＋ Eine wurde übersehen …</option>
            {dateien
              .filter((d) => !alte.some((p) => p.datei === d.kennung))
              .map((d) => (
                <option key={d.kennung} value={d.kennung}>
                  {nameVon(d.pfad)}
                </option>
              ))}
          </select>
        </section>
      )}
      {schritt === 3 && a && (
        <section className="ende-teil">
          <h3>
            <SymbolBild name="aufgaben" /> Prüfungsrelevant <code>{(a.relevant ?? []).length} gewählt</code>
          </h3>
          <p className="klein gedaempft">Die App schlägt vor, du hakst ab. Je Kapitel kommt später.</p>
          <ul className="ende-karten cortex-start-liste">
            {dateien.map((d) => {
              const an = (a.relevant ?? []).includes(d.kennung);
              return (
                <li key={d.kennung} data-nimm={an ? "" : undefined}>
                  <button
                    type="button"
                    className="ende-haken"
                    role="checkbox"
                    aria-checked={an}
                    aria-label={`Prüfungsrelevant: ${nameVon(d.pfad)}`}
                    onClick={() => setze({ relevant: an ? a.relevant!.filter((k) => k !== d.kennung) : [...(a.relevant ?? []), d.kennung] })}
                  />
                  <span>{nameVon(d.pfad)}</span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <footer className="ende-fuss">
        <p>
          <SymbolBild name="uhr" /> Alles lässt sich später über den Rechtsklick auf den Ordner ändern.
        </p>
        {stelle > 0 && (
          <button type="button" onClick={() => setSchritt(schritte[stelle - 1])}>
            Zurück
          </button>
        )}
        <button type="button" className="primaer" disabled={!a || laeuft} onClick={() => (letzter ? void anlegen() : setSchritt(schritte[stelle + 1]))}>
          {letzter ? "Cortex anlegen" : "Weiter"}
        </button>
      </footer>
    </Dialog>
  );
}
