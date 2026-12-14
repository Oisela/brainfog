import { Fragment, useEffect, useRef, useState, type ReactNode } from "react";
import {
  einstufungAuswerten,
  einstufungEingabePruefen,
  einstufungFragen,
  type EingabeGeprueft,
  type Einstufung,
  type EinstufungsAntwort,
  type EinstufungsErgebnis,
  type EinstufungsUrteil,
} from "../api";
import { Markdown } from "../markdown/Markdown";
import "./thema-einstufung.css";

interface Verweis {
  id: string;
  titel: string;
}

interface Props {
  themaId: string;
  titel: string;
  /** Opens a learning path (a lesson) by ID and title. */
  onLernpfad: (pfad: Verweis) => void;
  /** Replaceable for tests; defaults to the Tauri commands. */
  laden?: typeof einstufungFragen;
  pruefen?: typeof einstufungEingabePruefen;
  auswerten?: typeof einstufungAuswerten;
}

const WORT: Record<EinstufungsUrteil, string> = { gekonnt: "Gekonnt", unsicher: "Unsicher", fehlt: "Fehlt" };
const STATUS: Record<EinstufungsUrteil, string> = {
  gekonnt: "status-geloest",
  unsicher: "status-hilfe",
  fehlt: "status-fehler",
};

function Urteil({ u }: { u: EinstufungsUrteil }) {
  return <span className={`status ${STATUS[u]}`}>{WORT[u]}</span>;
}

/**
 * A short test before learning a topic: existing cards and tasks, one at a time. Choices and typed
 * numbers or formulas are checked by the core, the rest is the learner's own judgement after seeing
 * the answer. The core evaluates and recommends; this only asks and shows.
 */
export function ThemaEinstufung({
  themaId,
  titel,
  onLernpfad,
  laden = einstufungFragen,
  pruefen = einstufungEingabePruefen,
  auswerten = einstufungAuswerten,
}: Props) {
  const [e, setE] = useState<Einstufung | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [nr, setNr] = useState(0);
  const [antworten, setAntworten] = useState<EinstufungsAntwort[]>([]);
  // The attempt at the current question; `gezeigt` once the answer is on screen.
  const [gewaehlt, setGewaehlt] = useState<number[]>([]);
  const [eingabe, setEingabe] = useState("");
  const [geprueft, setGeprueft] = useState<EingabeGeprueft | null>(null);
  const [gezeigt, setGezeigt] = useState(false);
  const [ergebnis, setErgebnis] = useState<EinstufungsErgebnis | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [ladeVersuch, setLadeVersuch] = useState(0);
  const laufId = useRef(0);
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  useEffect(() => {
    let lebt = true;
    laufId.current += 1;
    setE(null);
    setFehler(null);
    setNr(0);
    setAntworten([]);
    setGewaehlt([]);
    setEingabe("");
    setGeprueft(null);
    setGezeigt(false);
    setErgebnis(null);
    setLaeuft(false);
    laden(themaId).then(
      (x) => lebt && setE(x),
      (x) => lebt && setFehler(String(x)),
    );
    return () => {
      lebt = false;
    };
  }, [themaId, laden, ladeVersuch]);

  const fragen = e?.fragen ?? [];
  const f = fragen[nr];
  const fertig = e !== null && nr >= fragen.length;

  function weiter(a: EinstufungsAntwort | null) {
    const neueAntworten = a ? [...antworten, a] : antworten;
    if (a) setAntworten(neueAntworten);
    setGewaehlt([]);
    setEingabe("");
    setGeprueft(null);
    setGezeigt(false);
    setFehler(null);
    setNr((n) => n + 1);

    if (nr + 1 >= fragen.length && neueAntworten.length > 0) {
      const id = ++laufId.current;
      auswerten(themaId, neueAntworten).then(
        (r) => lebtRef.current && laufId.current === id && setErgebnis(r),
        (x) => lebtRef.current && laufId.current === id && setFehler(String(x)),
      );
    }
  }

  async function eingabePruefen() {
    if (!f || eingabe.trim() === "" || laeuft) return;
    const id = laufId.current;
    setLaeuft(true);
    try {
      const g = await pruefen(themaId, f.id, eingabe);
      if (!lebtRef.current || laufId.current !== id) return;
      setGeprueft(g);
      // Unreadable: the message says why, the learner types again.
      if (g.ergebnis) setGezeigt(true);
    } catch (x) {
      if (lebtRef.current && laufId.current === id) setFehler(String(x));
    } finally {
      if (lebtRef.current && laufId.current === id) setLaeuft(false);
    }
  }

  function neu() {
    laufId.current += 1;
    setAntworten([]);
    setGewaehlt([]);
    setEingabe("");
    setGeprueft(null);
    setGezeigt(false);
    setErgebnis(null);
    setFehler(null);
    setNr(0);
    if (!e) setLadeVersuch((v) => v + 1);
  }

  const rahmen = (inhalt: ReactNode) => (
    // Keys inside are for the test, not for moving through the topic list around it.
    <section
      className="thema-einstufung"
      data-testid="thema-einstufung"
      aria-label={`Einstufung zu ${titel}`}
      onKeyDown={(x) => x.stopPropagation()}
    >
      {inhalt}
    </section>
  );

  if (fehler && !f) {
    return rahmen(
      <>
        <p className="klein fehler" role="alert">{fehler}</p>
        <button onClick={neu}>Neu beginnen</button>
      </>,
    );
  }
  if (!e) return rahmen(<p className="klein gedaempft">Fragen werden gesucht …</p>);
  if (fragen.length === 0) {
    return rahmen(
      <p className="klein gedaempft">
        Zu diesem Thema gibt es noch keine Karten oder Aufgaben zum Einstufen.
      </p>,
    );
  }

  if (fertig) {
    if (antworten.length === 0) {
      return rahmen(
        <>
          <p className="klein gedaempft">Keine Frage beantwortet, es wurde nichts eingetragen.</p>
          <button onClick={neu}>Neu beginnen</button>
        </>,
      );
    }
    if (!ergebnis) return rahmen(<p className="klein gedaempft">Wird ausgewertet …</p>);
    const { lernpfade, ueberspringen, grundlagen } = ergebnis.empfehlung;
    const pfad = (p: Verweis, primaer = false) => (
      <li key={p.id}>
        <button className={primaer ? "primaer" : "verweis"} onClick={() => onLernpfad(p)}>
          {p.titel}
        </button>
      </li>
    );
    return rahmen(
      <div role="status">
        <span className="etikett">Ergebnis</span>
        <ul className="einstufung-knoten">
          {ergebnis.knoten.map((k) => (
            <li key={k.id}>
              <span>{k.titel}</span>
              <Urteil u={k.ergebnis} />
              <span className="klein gedaempft">{k.geprueft ? "geprüft" : "selbst eingeschätzt"}</span>
            </li>
          ))}
        </ul>
        {grundlagen.length > 0 && (
          <>
            <span className="etikett">Zuerst die Grundlagen</span>
            <ul className="einstufung-pfade">
              {grundlagen.map((g) => (
                <li key={g.id}>
                  {g.titel}
                  {g.lernpfade.length > 0 && <ul>{g.lernpfade.map((p) => pfad(p))}</ul>}
                </li>
              ))}
            </ul>
          </>
        )}
        {lernpfade.length > 0 && (
          <>
            <span className="etikett">Lernen</span>
            <ul className="einstufung-pfade">{lernpfade.map((p, i) => pfad(p, i === 0 && grundlagen.length === 0))}</ul>
          </>
        )}
        {ueberspringen.length > 0 && (
          <>
            <span className="etikett">Kannst du überspringen</span>
            <ul className="einstufung-pfade">{ueberspringen.map((p) => pfad(p))}</ul>
          </>
        )}
        {lernpfade.length === 0 && grundlagen.length === 0 && ueberspringen.length === 0 && (
          <p className="klein gedaempft">Zu den eingestuften Knoten gibt es keine Lernpfade.</p>
        )}
        {e.ohne_frage.length > 0 && (
          <p className="klein gedaempft">Ohne Frage: {e.ohne_frage.map((k) => k.titel).join(", ")}</p>
        )}
        <button onClick={neu}>Neu einstufen</button>
      </div>,
    );
  }

  const mitOptionen = f.optionen.length > 0;

  return rahmen(
    <Fragment key={f.id}>
      <div className="einstufung-kopf">
        <span className="etikett">Einstufung</span>
        <span className="klein gedaempft">
          Frage {nr + 1} von {fragen.length}
        </span>
      </div>
      <div className="einstufung-frage">
        <Markdown text={f.frage} />
      </div>
      {mitOptionen && (
        <fieldset className="einstufung-optionen" disabled={gezeigt}>
          <legend className="klein gedaempft">Alle richtigen wählen</legend>
          {f.optionen.map((o) => (
            <label key={o.index}>
              <input
                type="checkbox"
                checked={gewaehlt.includes(o.index)}
                onChange={(x) =>
                  setGewaehlt((g) => (x.target.checked ? [...g, o.index] : g.filter((i) => i !== o.index)))
                }
              />
              <Markdown text={o.text} />
            </label>
          ))}
        </fieldset>
      )}
      {f.eingabe && (
        <form
          className="einstufung-eingabe"
          onSubmit={(x) => {
            x.preventDefault();
            void eingabePruefen();
          }}
        >
          <input
            aria-label="Dein Ergebnis"
            placeholder="Ergebnis mit Einheit, z. B. 2 m"
            value={eingabe}
            disabled={gezeigt}
            autoFocus
            onChange={(x) => {
              setEingabe(x.target.value);
              setGeprueft(null);
            }}
          />
          {!gezeigt && (
            <button type="submit" className="primaer" disabled={eingabe.trim() === "" || laeuft}>
              Prüfen
            </button>
          )}
        </form>
      )}
      {geprueft && !geprueft.ergebnis && (
        <p className="klein fehler" role="alert">
          {geprueft.meldung ?? "Die Eingabe ist nicht lesbar."}
        </p>
      )}
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      {gezeigt && (
        <div className="einstufung-antwort" role="status">
          {geprueft?.ergebnis && <Urteil u={geprueft.ergebnis} />}
          {geprueft?.meldung && <span className="klein">{geprueft.meldung}</span>}
          {f.antwort && <Markdown text={f.antwort} />}
        </div>
      )}
      <div className="einstufung-knoepfe">
        {!gezeigt && !f.eingabe && (
          <button className="primaer" autoFocus={!mitOptionen} onClick={() => setGezeigt(true)}>
            {mitOptionen ? "Prüfen" : "Antwort zeigen"}
          </button>
        )}
        {gezeigt && mitOptionen && (
          <button className="primaer" autoFocus onClick={() => weiter({ frage: f.id, gewaehlt })}>
            Weiter
          </button>
        )}
        {gezeigt && f.eingabe && (
          <button className="primaer" autoFocus onClick={() => weiter({ frage: f.id, eingabe })}>
            Weiter
          </button>
        )}
        {gezeigt && !mitOptionen && !f.eingabe && (
          <div role="group" aria-label="Wie gut konntest du es?" className="einstufung-urteil">
            {(["gekonnt", "unsicher", "fehlt"] as const).map((u, i) => (
              <button key={u} autoFocus={i === 0} onClick={() => weiter({ frage: f.id, einschaetzung: u })}>
                {WORT[u]}
              </button>
            ))}
          </div>
        )}
        {!gezeigt && (
          <button className="verweis" onClick={() => weiter(null)}>
            Überspringen
          </button>
        )}
      </div>
    </Fragment>,
  );
}
