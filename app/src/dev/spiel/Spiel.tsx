import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createPortal } from "react-dom";
import { chat } from "../../brett/chat";
import { tutorBrett } from "../../brett/seite";
import { Dialog } from "../../design/Dialog";
import { schreib } from "../../einstellungen/speicher";
import { useNavigation } from "../../layout/navigation";
import { useStatusPlatz } from "../../layout/statusPlatz";
import { freiSteuerung } from "../../tutor/frei/steuerung";
import { waehleVariante } from "../Variante";
import { DURCHLAEUFE, VERSIONEN, SPIEL_BRETT, spiel, type Fenster } from "./spiel";
import "./spiel.css";

// Dev walk-throughs with the real view (see spiel.ts): the strip chooses and steps, the shell part
// hands each step to the real building blocks. Dev only.

/** In the test-vault strip, right: which walk-through (a list, so many kinds fit), back and on. */
export function SpielSteuer() {
  const s = useSyncExternalStore(spiel.abonniere, spiel.zustand);
  if (!import.meta.env.DEV) return null;
  const schritte = s ? DURCHLAEUFE[s.lauf] : [];
  return (
    <div className="spiel-leiste" role="group" aria-label="Durchläufe">
      <select aria-label="Durchlauf" value={s?.lauf ?? ""} onChange={(e) => spiel.setze(e.target.value ? { lauf: e.target.value, schritt: 0 } : null)}>
        <option value="">Durchlauf wählen …</option>
        {Object.keys(DURCHLAEUFE).map((lauf) => (
          <option key={lauf} value={lauf}>
            {lauf} · v{VERSIONEN[lauf] ?? 1}
          </option>
        ))}
      </select>
      {s && (
        <>
          <button type="button" className="varianten-knopf" disabled={!s.weg?.length} onClick={spiel.zurueck}>
            ‹ Zurück
          </button>
          <span className="spiel-wo">
            {s.schritt + 1}/{schritte.length} · {schritte[s.schritt].name}
          </span>
          <button type="button" className="varianten-knopf" onClick={() => spiel.weiter()}>
            Weiter ›
          </button>
          <button type="button" className="varianten-knopf" onClick={() => spiel.setze(null)}>
            Beenden
          </button>
        </>
      )}
    </div>
  );
}

/** In the test-vault strip, below: what the step is about and what runs behind it. */
export function SpielInfo() {
  const s = useSyncExternalStore(spiel.abonniere, spiel.zustand);
  const schritt = spiel.schritt();
  if (!import.meta.env.DEV || !s || !schritt) return null;
  return (
    <div className="spiel-info">
      <span>
        {schritt.hinweis}
        {schritt.wege && " Hier verzweigt es: Klick die Antwort in der App an."}
      </span>
      {schritt.dahinter && (
        <span>
          <strong>Dahinter läuft:</strong> {schritt.dahinter.join(" · ")}
        </span>
      )}
    </div>
  );
}

const weiter = () => spiel.weiter();

function Zeile({ gut, name, was }: { gut: boolean; name: string; was: string }) {
  return (
    <li>
      <span className={gut ? "spiel-gut" : "spiel-offen"}>{gut ? "✓" : "◐"}</span> <strong>{name}</strong> <span className="gedaempft">{was}</span>
    </li>
  );
}

/** The windows the app does not have yet, as real dialogs: what stands in them is played. */
function SpielFenster({ art }: { art: Fenster }) {
  const [zu, setZu] = useState(false);
  const [wahl, setWahl] = useState<number | null>(null);
  if (zu) return null;
  const rahmen = (titel: string, inhalt: React.ReactNode, knopf: string) => (
    <Dialog className="lektion-fenster spiel-fenster" label={titel} onSchliessen={() => setZu(true)} portal>
      <header className="lektion-kopf">
        <h2>{titel}</h2>
      </header>
      <div className="spiel-inhalt">{inhalt}</div>
      <footer className="lektion-fuss">
        <button type="button" className="primaer" onClick={weiter}>
          {knopf}
        </button>
      </footer>
    </Dialog>
  );
  if (art === "messen")
    return rahmen(
      "Kurz nachgeprüft · Frage 1 von 2",
      <>
        <p>Licht geht von Luft in Glas. Wohin knickt der Strahl?</p>
        <div className="spiel-optionen">
          {["Zum Lot hin", "Vom Lot weg", "Gar nicht", "Weiß ich nicht"].map((o, i) => (
            <button key={o} type="button" aria-pressed={wahl === i} onClick={() => setWahl(i)}>
              {"ABCD"[i]} · {o}
            </button>
          ))}
        </div>
        <input type="text" placeholder="oder sagen, oder schreiben …" aria-label="Antwort in eigenen Worten" />
      </>,
      "Abgeben",
    );
  if (art === "bereit")
    return rahmen(
      "Lektion bereit · Polarisation durch Reflexion",
      <>
        <p>Fünf Kacheln, etwa 25 Minuten.</p>
        <ul className="spiel-liste">
          <Zeile gut name="Snellius" was="kannst du noch, wird nur kurz gezeigt" />
          <Zeile gut={false} name="Tangens" was="war unsicher, kommt als Nebenkachel dazu" />
        </ul>
      </>,
      "Los",
    );
  const lektion = art === "abschluss-lektion";
  return rahmen(
    lektion ? "Lektion fertig · Polarisation durch Reflexion" : "Übung fertig · Blatt 7, Aufgabe 3",
    <>
      <ul className="spiel-liste">
        {lektion ? (
          <>
            <Zeile gut name="1 · Snellius" was="sitzt" />
            <Zeile gut={false} name="2 · Brewster-Winkel" was="3 Versionen gebraucht, kommt morgen wieder" />
            <Zeile gut name="3 · Polarisation" was="sitzt" />
          </>
        ) : (
          <>
            <Zeile gut name="3a" was="allein gelöst" />
            <Zeile gut={false} name="3b" was="Schritt 3 mit Hilfe" />
            <Zeile gut name="3c" was="allein gelöst" />
          </>
        )}
      </ul>
      <h3>Neue Karten</h3>
      <ul className="spiel-liste">
        <li>{lektion ? "Warum fehlt beim Brewster-Winkel der parallele Anteil?" : "Senkrecht und parallel unterscheiden"}</li>
      </ul>
      <h3>Im Cortex geändert</h3>
      <ul className="spiel-liste">
        <li>{lektion ? "Snellius: wieder sicher · Tangens: neu dazu" : "Fresnel-Formeln: anwenden geht, Schritt 3 wackelt"}</li>
      </ul>
    </>,
    "Eintragen",
  );
}

/** In the shell: hands the running step to the real page, board, talk and question. */
export function SpielWirkung() {
  const s = useSyncExternalStore(spiel.abonniere, spiel.zustand);
  const { geheZu } = useNavigation();
  const an = s !== null;
  const vorher = useRef<string | null>(null);
  useEffect(() => {
    if (!an) return;
    // The concept has the tutor as a column on the right on every page.
    schreib("lern.tutorSeite.ueberall", "ja");
    schreib("lern.tutorSeite.alle", "seite");
    // And the places on the left with the history below.
    waehleVariante("reiter", 1);
    return () => {
      freiSteuerung.spiele(null);
      chat.setze({ frage: null });
      tutorBrett.setze(null);
    };
  }, [an]);
  useEffect(() => {
    const schritt = spiel.schritt();
    if (!schritt) return;
    // Only when the step leaves the page of the step before: where he went himself in between, he stays.
    if (vorher.current !== schritt.ansicht) geheZu(schritt.ansicht);
    vorher.current = schritt.ansicht;
    tutorBrett.setze(schritt.brett ? { art: "brett", brett: SPIEL_BRETT, titel: schritt.brett.titel } : null);
    freiSteuerung.beiGespielt = (text) => spiel.weiter(text);
    freiSteuerung.spiele({ bereit: true, grund: null, budget: null, verlauf: schritt.verlauf, laeuft: false, verbindung: "Durchlauf · gespielt" });
    chat.setze({ frage: schritt.frage ? { ...schritt.frage, brett: SPIEL_BRETT } : null, satz: null, spielt: null, weiter: null });
  }, [s]);
  const schritt = spiel.schritt();
  const platz = useStatusPlatz();
  const TEXT = { laeuft: "wird vorbereitet", bereit: "ist fertig, öffnen", wartet: "wartet auf dich" };
  return (
    <>
      {/* The real dots of the header (Statusleiste), played: several things can run at once. */}
      {platz &&
        schritt?.symbole &&
        createPortal(
          schritt.symbole.map((art, i) => (
            <button key={i} type="button" className="kopf-punkt" data-art={art} title={`${i === 0 ? "Lektion" : "Übung"} ${i + 1} ${TEXT[art]}`}>
              {i + 1}
            </button>
          )),
          platz,
        )}
      {schritt?.fenster && <SpielFenster key={`${s?.lauf}${s?.schritt}`} art={schritt.fenster} />}
    </>
  );
}
