import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useVerlauf } from "../../brett/api";
import { offenesGespraech, type GestellteFrage } from "../../brett/block";
import { chat } from "../../brett/chat";
import { Text } from "../../brett/karten";
import { abonniereDran, abspielFrage, planDran, planWeiter, type AbspielFrageStand } from "../../brett/lektion";
import { tutorBrett } from "../../brett/seite";
import { fuelle, type Plaetze } from "../../design/steckplatz";
import { freiSteuerung } from "./steuerung";
import "./fragen.css";

const brettId = () => tutorBrett.zustand()?.brett ?? null;
const gesendet = () => freiSteuerung.zustand().frage;
const spielt = () => chat.zustand().spielt !== null;
const BUCHSTABEN = "ABCDE";

const ZEICHEN: Record<string, [string, string]> = {
  allein: ["✓", "allein gewusst"],
  nachfrage: ["✓", "nach Nachfrage"],
  korrigiert: ["↺", "korrigiert"],
};

function AbspielFrageKarte({ stand }: { stand: AbspielFrageStand }) {
  const [kleinerAktiv, setKleinerAktiv] = useState(false);
  const [gewaehlt, setGewaehlt] = useState<number | null>(null);
  const [daneben, setDaneben] = useState<number[]>([]);
  const [geloest, setGeloest] = useState(false);
  const aktuelle = kleinerAktiv && stand.frage.kleiner ? stand.frage.kleiner : stand.frage;

  const waehle = (i: number) => {
    if (geloest || daneben.includes(i)) return;
    setGewaehlt(i);
    if (aktuelle.richtig.includes(i)) setGeloest(true);
    else setDaneben((d) => [...d, i]);
  };

  const weissNicht = () => {
    if (stand.frage.kleiner) {
      setKleinerAktiv(true);
      setGewaehlt(null);
      setDaneben([]);
      setGeloest(false);
      return;
    }
    void planWeiter(stand.brett);
  };

  const erklaerung = gewaehlt !== null ? aktuelle.optionen[gewaehlt]?.erklaerung : undefined;

  return (
    <div className="chat-frage" data-testid="abspiel-frage" role="group" aria-label="Verständnisfrage">
      <p className="chat-frage-kopf">
        <span>{kleinerAktiv ? "Kleinere Frage" : "Verständnisfrage"}</span>
        {stand.gesamt > 1 && (
          <span>
            {stand.index + 1} von {stand.gesamt}
          </span>
        )}
      </p>
      <p className="chat-frage-text">
        <Text text={aktuelle.text} />
      </p>
      <div className="chat-frage-optionen">
        {aktuelle.optionen.map((o, i) => (
          <button
            key={i}
            type="button"
            className={daneben.includes(i) ? "chat-frage-knopf falsch" : "chat-frage-knopf"}
            disabled={geloest || daneben.includes(i)}
            onClick={() => waehle(i)}
          >
            <span className="chat-frage-nr">{BUCHSTABEN[i] ?? String(i + 1)}</span>{" "}
            <span className="chat-frage-antwort">
              <Text text={o.text} />
            </span>
            {daneben.includes(i) && <span className="chat-frage-falsch">✗</span>}
          </button>
        ))}
        {!geloest && !kleinerAktiv && (
          <button type="button" className="chat-frage-knopf" onClick={weissNicht}>
            <span className="chat-frage-antwort">Weiß ich nicht</span>
          </button>
        )}
        <button type="button" className="chat-frage-knopf" onClick={() => void planWeiter(stand.brett)}>
          <span className="chat-frage-antwort">{geloest ? "Weiter" : "Überspringen"}</span>
        </button>
      </div>
      {erklaerung ? (
        <p className={geloest ? "frage-du" : "chat-frage-hinweis"} aria-live="polite">
          <Text text={erklaerung} />
        </p>
      ) : (
        gewaehlt !== null &&
        !geloest && (
          <p className="chat-frage-hinweis" aria-live="polite">
            Nicht ganz. Versuch es nochmal.
          </p>
        )
      )}
      {geloest && aktuelle.nachhaken && (
        <p className="frage-du" data-testid="abspiel-frage-nachhaken" aria-live="polite">
          <Text text={aktuelle.nachhaken} />
        </p>
      )}
    </div>
  );
}

/**
 * The tutor's open questions in the tutor window (0.7, A4): In eigenen Worten with its empty,
 * connected points that fill with what he said, Feynman large with the talk on the left and the
 * questions with short answer and tick on the right, Was wäre wenn. All from the board's log.
 */
export function FragenImFenster({ ansicht }: Plaetze["inhalt"]) {
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  const g = offenesGespraech(useVerlauf(ansicht === "tutor" ? brett : null));
  const abFrage = useSyncExternalStore(
    abspielFrage.abonniere,
    () => (ansicht === "tutor" ? abspielFrage.stand(brett) : null),
  );
  const frage = useSyncExternalStore(freiSteuerung.abonniere, gesendet);
  // Asked in the same turn as the block before it, it waits until that is played (design).
  const wartet = useSyncExternalStore(chat.abonniere, spielt);
  // One thing in the tutor window (test Z2, Z-E3): his plan proposal is newer than the talk.
  const vorschlag = useSyncExternalStore(abonniereDran, () => !!brett && planDran(brett) === "vorschlag");
  // What he sends while a question stands is its transcript; the log keeps it only in short.
  const [mitschrift, setMitschrift] = useState<Record<string, string[]>>({});
  const jetzt = useRef<{ frage: string; form: string } | undefined>(undefined);
  const letzte = g?.fragen.at(-1);
  jetzt.current = g && letzte ? { frage: letzte.frage, form: g.form } : undefined;
  useEffect(() => {
    const akt = jetzt.current;
    // #1929: IN EIGENEN WORTEN fills only via evaluated points (`wb_frage_bewertet`), never by mirroring every chat message.
    if (akt && akt.form !== "eigene_worte" && frage) {
      setMitschrift((m) => ({ ...m, [akt.frage]: [...(m[akt.frage] ?? []), frage] }));
    }
  }, [frage]);
  if (abFrage && !wartet && !(vorschlag && !frage)) {
    return <AbspielFrageKarte key={`${abFrage.brett}-${abFrage.index}`} stand={abFrage} />;
  }
  if (!g || wartet || (vorschlag && !frage)) return null;
  // Every question of the talk judged and his turn over: the window is small again (A5, design "Lektion" 2.15).
  if (g.form === "feynman" && !frage && g.fragen.every((f) => f.urteil)) return null;

  const du = (f: GestellteFrage) =>
    (mitschrift[f.frage] ?? (f.kurz ? [f.kurz] : [])).map((t, i) => (
      <p key={i} className="frage-du">
        <b>Du</b> <Text text={t} />
      </p>
    ));

  if (g.form === "feynman")
    return (
      <div className="frage-offen frage-feynman" data-testid="frage-offen">
        <div className="frage-gespraech">
          <p className="frage-kopf">Gespräch</p>
          {g.fragen.map((f) => (
            <div key={f.frage}>
              <p className="frage-text">
                <Text text={f.text} />
              </p>
              {du(f)}
            </div>
          ))}
        </div>
        <div className="frage-liste">
          <p className="frage-kopf">Fragen</p>
          <ul>
            {g.fragen.map((f) => {
              const [zeichen, titel] = (f.urteil && ZEICHEN[f.urteil]) || ["○", "offen"];
              return (
                <li key={f.frage}>
                  <span className={`frage-zeichen ${f.urteil ?? "offen"}`} role="img" aria-label={titel} title={titel}>
                    {zeichen}
                  </span>
                  <span>
                    <Text text={f.text} />
                    {f.kurz && (
                      <small>
                        <Text text={f.kurz} />
                      </small>
                    )}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      </div>
    );

  const f = g.fragen[0];
  const voll = f.punkte?.filter((p) => p.gesagt !== null).length ?? 0;
  return (
    <div className="frage-offen" data-testid="frage-offen">
      <p className="frage-kopf">
        <span>{g.form === "eigene_worte" ? "In eigenen Worten" : "Was wäre wenn"}</span>
        {f.punkte && (
          <span>
            {voll} von {f.punkte.length}
          </span>
        )}
      </p>
      <p className="frage-text">
        <Text text={f.text} />
      </p>
      {f.punkte && (
        <ol className="frage-punkte">
          {f.punkte.map((p, i) => (
            <li key={i} className={p.gesagt === null ? "frage-punkt" : "frage-punkt voll"}>
              <span className="frage-punkt-kreis" aria-hidden="true" />
              {p.gesagt === null ? <span className="frage-punkt-offen">noch offen</span> : <Text text={p.gesagt || p.text} />}
            </li>
          ))}
        </ol>
      )}
      {g.form !== "eigene_worte" && du(f)}
    </div>
  );
}

fuelle("inhalt", FragenImFenster);
