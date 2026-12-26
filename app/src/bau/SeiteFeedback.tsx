import { useCallback, useEffect, useState } from "react";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { Zeile } from "../einstellungen/Zeile";
import { feedbackTeilenAn, setzeFeedbackTeilen } from "../feedback/teilen";
import { ANSICHTEN } from "../layout/ansichten";
import { feedbackListe, type FeedbackEintrag } from "../einstellungen/befehle";
import { ansichtText, ART_NAME, fehlerText, STATUS, teileFeedbacks, zeitpunktText } from "../einstellungen/meldungen";
import { SEITEN } from "../einstellungen/seiten";
import { neuigkeitTitel } from "../neu/logik";
import { BAU_SEITEN } from "./seiten";
import { rang, SortKopf, sortiert, zeitwert, type Sortierung } from "./tabelle";
import "./bau.css";

function titelVon(id: string): string | undefined {
  return ANSICHTEN.find((a) => a.id === id)?.titel ?? SEITEN.find((s) => s.id === id)?.titel ?? BAU_SEITEN.find((s) => s.id === id)?.titel;
}

// The workflow order of `FeedbackStatus`, for sorting by status.
const STATUS_REIHE = Object.keys(STATUS);

type Spalte = "datum" | "status";

/** Where a feedback points: the view, and a feature or novelty it is about. */
function bezugText(f: FeedbackEintrag): string {
  return [
    f.ansicht && ansichtText(f.ansicht, titelVon),
    f.feature && `Feature ${f.unterpunkt ? `${f.feature} › ${f.unterpunkt}` : f.feature}`,
    f.neuerung && `Neuerung: ${neuigkeitTitel(f.neuerung) ?? f.neuerung}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function FeedbackZeile({ f, jetzt }: { f: FeedbackEintrag; jetzt: Date }) {
  const status = STATUS[f.status];
  return (
    <tr className="mein-feedback" data-testid="mein-feedback" data-status={f.status}>
      <td className="bau-datum">{f.erstellt ? zeitpunktText(f.erstellt, jetzt) : "ohne Datum"}</td>
      <td className="bau-text">
        <details>
          <summary>
            {f.art && <span className="art-chip">{ART_NAME[f.art] ?? f.art}</span>}{" "}
            {f.extern && <span className="art-chip">Öffentlich</span>}{" "}
            {f.titel}
          </summary>
          <p>{f.text ?? f.titel}</p>
        </details>
      </td>
      <td className="klein gedaempft">{bezugText(f)}</td>
      <td>
        <span className={`status ${status.klasse}`}>{status.name}</span>
      </td>
      <td className="bau-antwort">
        {f.antwort && (
          <>
            <p>{f.antwort}</p>
            {f.antwort_am && <span className="klein gedaempft">{zeitpunktText(f.antwort_am, jetzt)}</span>}
          </>
        )}
      </td>
    </tr>
  );
}

function FeedbackTabelle({ liste, jetzt, sortierung, onSortiere, name }: {
  liste: readonly FeedbackEintrag[];
  jetzt: Date;
  sortierung: Sortierung<Spalte>;
  onSortiere: (s: Sortierung<Spalte>) => void;
  name: string;
}) {
  const zeilen =
    sortierung.spalte === "datum"
      ? sortiert(liste, (f) => zeitwert(f.erstellt), sortierung.ab)
      : sortiert(liste, (f) => rang(STATUS_REIHE, f.status), sortierung.ab);
  return (
    <div className="bau-tabelle-huelle">
      <table className="blatt-tabelle bau-tabelle" aria-label={name}>
        <thead>
          <tr>
            <SortKopf spalte="datum" sortierung={sortierung} onSortiere={onSortiere}>
              Datum
            </SortKopf>
            <th scope="col">Text</th>
            <th scope="col">Bezug</th>
            <SortKopf spalte="status" sortierung={sortierung} onSortiere={onSortiere}>
              Status
            </SortKopf>
            <th scope="col">Antwort der Leitung</th>
          </tr>
        </thead>
        <tbody>
          {zeilen.map((f) => (
            <FeedbackZeile key={f.id} f={f} jetzt={jetzt} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The tables from data: open ones first, done and dropped ones in a closed archive. */
export function FeedbackListe({ liste, jetzt }: { liste: readonly FeedbackEintrag[]; jetzt: Date }) {
  const [sortierung, setSortierung] = useState<Sortierung<Spalte>>({ spalte: "datum", ab: true });
  const { offen, archiv } = teileFeedbacks(liste);
  if (liste.length === 0) {
    return (
      <p className="gedaempft">
        Noch keine Feedbacks. Schreib eines über das runde Symbol unten rechts, mit <kbd>Strg+Umschalt+M</kbd> oder mit <code>/feedback</code> in der Leiste des Tutors.
      </p>
    );
  }
  return (
    <>
      {offen.length > 0 ? (
        <FeedbackTabelle liste={offen} jetzt={jetzt} sortierung={sortierung} onSortiere={setSortierung} name="Offene Feedbacks" />
      ) : (
        <p className="gedaempft">Alles abgehakt. Erledigte und verworfene Feedbacks stehen im Archiv.</p>
      )}
      {archiv.length > 0 && (
        <details className="feedback-archiv">
          <summary>
            Archiv <span className="anzahl">{archiv.length}</span>
          </summary>
          <FeedbackTabelle liste={archiv} jetzt={jetzt} sortierung={sortierung} onSortiere={setSortierung} name="Archiv" />
        </details>
      )}
    </>
  );
}

/** Device-local opt-in setting for public feedback sharing (off by default). */
export function FeedbackTeilenEinstellung() {
  const [teilen, setTeilen] = useState(feedbackTeilenAn);
  function wechseln(an: boolean) {
    setzeFeedbackTeilen(an);
    setTeilen(an);
  }
  return (
    <section aria-labelledby="h-feedback-teilen">
      <h2 id="h-feedback-teilen">Teilen</h2>
      <Zeile
        name="Feedback mit Entwicklern teilen"
        hilfe="Aus (Standard): Alles bleibt lokal in deinem Vault, nichts geht nach außen. An: Du kannst im Feedback-Dialog einzelne Meldungen mit deutlichem Hinweis öffentlich auf GitHub markieren — bitte bleib anonym und hänge keine privaten Daten oder Notizen an."
      >
        <Schalter an={teilen} onWechsel={wechseln}>
          Mit Entwicklern teilen
        </Schalter>
      </Zeile>
    </section>
  );
}

type Stand = { art: "laedt" } | { art: "fehler"; text: string } | { art: "da"; liste: FeedbackEintrag[] };

export function SeiteFeedback() {
  const [stand, setStand] = useState<Stand>({ art: "laedt" });
  const lade = useCallback(() => {
    let aktiv = true;
    feedbackListe().then(
      (liste) => aktiv && setStand({ art: "da", liste }),
      (e) => aktiv && setStand({ art: "fehler", text: fehlerText(e) }),
    );
    return () => {
      aktiv = false;
    };
  }, []);
  useEffect(lade, [lade]);

  const offen = stand.art === "da" ? teileFeedbacks(stand.liste).offen.length : null;
  return (
    <>
      <FeedbackTeilenEinstellung />
      <section aria-labelledby="h-feedback">
        <h2 id="h-feedback" className="mit-aktion">
          <Hilfe
            name="Meine Feedbacks"
            text="Die Leitung trägt Status und Antwort beim Abarbeiten ein; nach einem Sync stehen sie hier. Abgehakte wandern ins Archiv."
          >
            Meine Feedbacks
          </Hilfe>
          {offen !== null && <span className="anzahl">{offen} offen</span>}
          <button type="button" className="verweis" onClick={() => void lade()}>
            Neu lesen
          </button>
        </h2>
        {stand.art === "laedt" && <p className="gedaempft">Feedbacks werden gelesen …</p>}
        {stand.art === "fehler" && <p className="fehler">{stand.text}</p>}
        {stand.art === "da" && <FeedbackListe liste={stand.liste} jetzt={new Date()} />}
      </section>
    </>
  );
}
