import { useCallback, useEffect, useState } from "react";
import { version as APP_VERSION } from "../../package.json";
import { Hilfe } from "../design/Hilfe";
import { Schalter } from "../design/Schalter";
import { Zeile } from "../einstellungen/Zeile";
import { EINSTELLUNGEN_EN, ORTE_EN, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import {
  baueOeffentlichenGithubLink,
  ermittleOs,
  feedbackTeilenAn,
  setzeFeedbackTeilen,
} from "../feedback/teilen";
import { ANSICHTEN } from "../layout/ansichten";
import { linkOeffnen } from "../link/oeffnen";
import { feedbackListe, type FeedbackEintrag } from "../einstellungen/befehle";
import { ansichtText, ART_NAME, fehlerText, STATUS, teileFeedbacks, zeitpunktText } from "../einstellungen/meldungen";
import { SEITEN } from "../einstellungen/seiten";
import { neuigkeitTitel } from "../neu/logik";
import { BAU_SEITEN, BAU_SEITEN_EN, type BauSeiteId } from "./seiten";
import { rang, SortKopf, sortiert, zeitwert, type Sortierung } from "./tabelle";
import "./bau.css";

const STATUS_EN: Record<string, string> = {
  offen: "Open",
  gesehen: "Seen",
  "in arbeit": "In progress",
  erledigt: "Done",
  geloest: "Resolved",
  verworfen: "Dismissed",
  abgelehnt: "Rejected",
  rueckfrage: "Needs info",
};

const ART_EN: Record<string, string> = {
  fehler: "Bug",
  bug: "Bug",
  idee: "Idea",
  frage: "Question",
  lob: "Praise",
  wunsch: "Request",
  sonstiges: "Other",
};

function titelVon(id: string, sprache: AppSprache): string | undefined {
  if (sprache === "en") {
    if (ORTE_EN[id]) return ORTE_EN[id];
    if (id in EINSTELLUNGEN_EN) return EINSTELLUNGEN_EN[id as keyof typeof EINSTELLUNGEN_EN].titel;
    if (id in BAU_SEITEN_EN) return BAU_SEITEN_EN[id as BauSeiteId].titel;
  }
  return ANSICHTEN.find((a) => a.id === id)?.titel ?? SEITEN.find((s) => s.id === id)?.titel ?? BAU_SEITEN.find((s) => s.id === id)?.titel;
}

// The workflow order of `FeedbackStatus`, for sorting by status.
const STATUS_REIHE = Object.keys(STATUS);

type Spalte = "datum" | "status";

/** Where a feedback points: the view, and a feature or novelty it is about. */
function bezugText(f: FeedbackEintrag, sprache: AppSprache): string {
  return [
    f.ansicht && ansichtText(f.ansicht, (id) => titelVon(id, sprache)),
    f.feature && `Feature ${f.unterpunkt ? `${f.feature} › ${f.unterpunkt}` : f.feature}`,
    f.neuerung && `${uebersetze(sprache, "Neuerung", "Release note")}: ${neuigkeitTitel(f.neuerung) ?? f.neuerung}`,
  ]
    .filter(Boolean)
    .join(" · ");
}

function FeedbackZeile({ f, jetzt }: { f: FeedbackEintrag; jetzt: Date }) {
  const [sprache] = useAppSprache();
  const status = STATUS[f.status];
  const statusName = sprache === "en" ? (STATUS_EN[f.status] ?? status.name) : status.name;
  const artName = f.art ? (sprache === "en" ? (ART_EN[f.art] ?? ART_NAME[f.art] ?? f.art) : (ART_NAME[f.art] ?? f.art)) : null;
  return (
    <tr className="mein-feedback" data-testid="mein-feedback" data-status={f.status}>
      <td className="bau-datum">{f.erstellt ? zeitpunktText(f.erstellt, jetzt) : uebersetze(sprache, "ohne Datum", "no date")}</td>
      <td className="bau-text">
        <details>
          <summary>
            {artName && <span className="art-chip">{artName}</span>}{" "}
            {f.extern && <span className="art-chip">{uebersetze(sprache, "Öffentlich", "Public")}</span>}{" "}
            {f.titel}
          </summary>
          <p>{f.text ?? f.titel}</p>
          {f.extern && (
            <p>
              <button
                type="button"
                className="verweis"
                data-testid="feedback-github-link"
                onClick={() => {
                  const url = baueOeffentlichenGithubLink({
                    art: f.art,
                    text: f.text ?? f.titel,
                    ansicht: f.ansicht,
                    version: APP_VERSION,
                    os: ermittleOs(),
                    sprache,
                  });
                  void linkOeffnen(url).catch(() => {});
                }}
              >
                {uebersetze(sprache, "Auf GitHub öffnen", "Open on GitHub")}
              </button>
            </p>
          )}
        </details>
      </td>
      <td className="klein gedaempft">{bezugText(f, sprache)}</td>
      <td>
        <span className={`status ${status.klasse}`}>{statusName}</span>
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
  const [sprache] = useAppSprache();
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
              {uebersetze(sprache, "Datum", "Date")}
            </SortKopf>
            <th scope="col">{uebersetze(sprache, "Text", "Text")}</th>
            <th scope="col">{uebersetze(sprache, "Bezug", "Context")}</th>
            <SortKopf spalte="status" sortierung={sortierung} onSortiere={onSortiere}>
              Status
            </SortKopf>
            <th scope="col">{uebersetze(sprache, "Antwort der Leitung", "Team reply")}</th>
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
  const [sprache] = useAppSprache();
  const [sortierung, setSortierung] = useState<Sortierung<Spalte>>({ spalte: "datum", ab: true });
  const { offen, archiv } = teileFeedbacks(liste);
  if (liste.length === 0) {
    return (
      <p className="gedaempft">
        {sprache === "en" ? (
          <>
            No feedback yet. Submit one via the round icon at the bottom right, with <kbd>Ctrl+Shift+M</kbd>, or with{" "}
            <code>/feedback</code> in the tutor bar.
          </>
        ) : (
          <>
            Noch keine Feedbacks. Schreib eines über das runde Symbol unten rechts, mit <kbd>Strg+Umschalt+M</kbd> oder mit{" "}
            <code>/feedback</code> in der Leiste des Tutors.
          </>
        )}
      </p>
    );
  }
  return (
    <>
      {offen.length > 0 ? (
        <FeedbackTabelle
          liste={offen}
          jetzt={jetzt}
          sortierung={sortierung}
          onSortiere={setSortierung}
          name={uebersetze(sprache, "Offene Feedbacks", "Open feedback")}
        />
      ) : (
        <p className="gedaempft">
          {uebersetze(
            sprache,
            "Alles abgehakt. Erledigte und verworfene Feedbacks stehen im Archiv.",
            "All checked off. Completed and dismissed feedback items are in the archive.",
          )}
        </p>
      )}
      {archiv.length > 0 && (
        <details className="feedback-archiv">
          <summary>
            {uebersetze(sprache, "Archiv", "Archive")} <span className="anzahl">{archiv.length}</span>
          </summary>
          <FeedbackTabelle
            liste={archiv}
            jetzt={jetzt}
            sortierung={sortierung}
            onSortiere={setSortierung}
            name={uebersetze(sprache, "Archiv", "Archive")}
          />
        </details>
      )}
    </>
  );
}

/** Device-local opt-in setting for public feedback sharing (off by default). */
export function FeedbackTeilenEinstellung() {
  const [sprache] = useAppSprache();
  const [teilen, setTeilen] = useState(feedbackTeilenAn);
  function wechseln(an: boolean) {
    setzeFeedbackTeilen(an);
    setTeilen(an);
  }
  return (
    <section aria-labelledby="h-feedback-teilen">
      <h2 id="h-feedback-teilen">{uebersetze(sprache, "Teilen", "Sharing")}</h2>
      <Zeile
        name={uebersetze(sprache, "Feedback mit Entwicklern teilen", "Share feedback with developers")}
        hilfe={uebersetze(
          sprache,
          "Aus (Standard): Alles bleibt lokal in deinem Vault, nichts geht nach außen. An: Du kannst im Feedback-Dialog einzelne Meldungen mit deutlichem Hinweis öffentlich auf GitHub markieren — bitte bleib anonym und hänge keine privaten Daten oder Notizen an.",
          "Off (default): Everything stays local in your vault, nothing is sent out. On: In the feedback dialog you can mark individual items as public on GitHub with a clear notice — please stay anonymous and do not attach private data or notes.",
        )}
      >
        <Schalter an={teilen} onWechsel={wechseln}>
          {uebersetze(sprache, "Mit Entwicklern teilen", "Share with developers")}
        </Schalter>
      </Zeile>
    </section>
  );
}

type Stand = { art: "laedt" } | { art: "fehler"; text: string } | { art: "da"; liste: FeedbackEintrag[] };

export function SeiteFeedback() {
  const [sprache] = useAppSprache();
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
            name={uebersetze(sprache, "Meine Feedbacks", "My feedback")}
            text={uebersetze(
              sprache,
              "Die Leitung trägt Status und Antwort beim Abarbeiten ein; nach einem Sync stehen sie hier. Abgehakte wandern ins Archiv.",
              "The team updates status and reply while processing; after a sync they appear here. Completed items move to the archive.",
            )}
          >
            {uebersetze(sprache, "Meine Feedbacks", "My feedback")}
          </Hilfe>
          {offen !== null && (
            <span className="anzahl">
              {offen} {uebersetze(sprache, "offen", "open")}
            </span>
          )}
          <button type="button" className="verweis" onClick={() => void lade()}>
            {uebersetze(sprache, "Neu lesen", "Reload")}
          </button>
        </h2>
        {stand.art === "laedt" && (
          <p className="gedaempft">{uebersetze(sprache, "Feedbacks werden gelesen …", "Reading feedback …")}</p>
        )}
        {stand.art === "fehler" && <p className="fehler">{stand.text}</p>}
        {stand.art === "da" && <FeedbackListe liste={stand.liste} jetzt={new Date()} />}
      </section>
    </>
  );
}
