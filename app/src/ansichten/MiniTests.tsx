import { useEffect, useRef, useState } from "react";
import {
  miniAntworten,
  miniBeenden,
  miniStarten,
  type MiniErgebnis,
  type MiniRueckmeldung,
  type MiniStand,
  type MiniTest,
} from "../api";
import { obersterDialog } from "../design/Dialog";
import { Hilfe } from "../design/Hilfe";
import { Markdown } from "../markdown/Markdown";
import { istTextEingabeAktiv } from "../tastatur/kuerzelSchutz";
import { datumText, miniText } from "./pruefungen-darstellung";

/** A running test, one question at a time. The answer and its right options come from the core. */
function Durchlauf({
  test,
  onEnde,
}: {
  test: MiniTest;
  onEnde: (e: MiniErgebnis | null) => void;
}) {
  const [i, setI] = useState(0);
  const [gewaehlt, setGewaehlt] = useState<number[]>([]);
  const [antwort, setAntwort] = useState<MiniRueckmeldung | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  // The ref blocks a second click before React has drawn the disabled button; it holds until the next question.
  const [prueft, setPrueft] = useState(false);
  const prueftRef = useRef(false);
  const endetRef = useRef(false);
  const wurzel = useRef<HTMLDivElement>(null);
  const frage = test.fragen[i];

  const taste = useRef(onTaste);
  taste.current = onTaste;
  useEffect(() => {
    // On document, not window: Faecher switches its tabs on plain digits there, which would drop the test.
    const onKey = (e: KeyboardEvent) => taste.current(e);
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  // The focused button is gone or disabled: keep the focus here, so Tab goes on from this question.
  useEffect(() => {
    const aktiv = document.activeElement;
    if (!aktiv || aktiv === document.body || aktiv.matches(":disabled")) wurzel.current?.focus({ preventScroll: true });
  }, [i, antwort, prueft]);

  if (!frage) return null;

  function onTaste(e: KeyboardEvent) {
    if (!frage || e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
    if (istTextEingabeAktiv(e) || obersterDialog()) return;
    if (/^[1-9]$/.test(e.key)) {
      e.preventDefault();
      const option = frage.optionen[Number(e.key) - 1];
      if (!option || e.repeat) return;
      waehle(option.index);
      // Off the button focused before, or Enter would press that one instead of checking.
      wurzel.current?.focus({ preventScroll: true });
      return;
    }
    if (e.key !== "Enter") return;
    const knopf = e.target instanceof Element ? e.target.closest("button, a, input, summary") : null;
    if (e.repeat) {
      // A held Enter clicks a focused button again and again.
      if (!knopf || wurzel.current?.contains(knopf)) e.preventDefault();
      return;
    }
    // Buttons keep their Enter. Only on an option already chosen it checks (Space still unpicks it).
    if (knopf && !knopf.matches('.mini-option[aria-pressed="true"]')) return;
    e.preventDefault();
    if (antwort) weiter();
    else if (gewaehlt.length > 0) void pruefen(false);
  }

  function waehle(index: number) {
    if (prueftRef.current) return;
    setGewaehlt((alt) => {
      if (!frage?.mehrfach) return [index];
      return alt.includes(index) ? alt.filter((x) => x !== index) : [...alt, index];
    });
  }

  async function pruefen(weissNicht: boolean) {
    if (!frage || prueftRef.current || endetRef.current) return;
    prueftRef.current = true;
    setPrueft(true);
    try {
      setAntwort(await miniAntworten(test.sitzung, frage.karte, weissNicht ? [] : gewaehlt, weissNicht));
      setFehler(null);
    } catch (e) {
      setFehler(String(e));
      prueftRef.current = false;
    } finally {
      setPrueft(false);
    }
  }

  async function ende() {
    if (endetRef.current) return;
    endetRef.current = true;
    try {
      onEnde(await miniBeenden(test.sitzung));
    } catch (e) {
      setFehler(String(e));
      endetRef.current = false;
    }
  }

  function weiter() {
    if (i + 1 >= test.fragen.length) {
      void ende();
      return;
    }
    prueftRef.current = false;
    setI(i + 1);
    setGewaehlt([]);
    setAntwort(null);
  }

  return (
    <div className="mini-frage stapel" aria-live="polite" ref={wurzel} tabIndex={-1} role="group" aria-label="Mini-Test">
      <span
        className="kritzel"
        role="progressbar"
        aria-label="Fortschritt im Mini-Test"
        aria-valuemin={0}
        aria-valuemax={test.fragen.length}
        aria-valuenow={i + 1}
        aria-valuetext={`Frage ${i + 1} von ${test.fragen.length}`}
      >
        <i style={{ width: `${((i + 1) / test.fragen.length) * 100}%` }} />
      </span>
      <p className="gedaempft klein">
        Frage {i + 1} von {test.fragen.length}
        {frage.thema_titel && ` · ${frage.thema_titel}`}
        {frage.mehrfach && " · mehrere richtig"}
      </p>
      <Markdown text={frage.frage} />
      <ul className="mini-optionen">
        {frage.optionen.map((o, nr) => {
          const istGewaehlt = gewaehlt.includes(o.index);
          const richtig = antwort ? antwort.richtige.includes(o.index) : false;
          const klasse = `mini-option${antwort ? (richtig ? " richtig" : istGewaehlt ? " falsch" : "") : ""}`;
          return (
            <li key={o.index}>
              <button
                className={klasse}
                aria-pressed={istGewaehlt}
                disabled={Boolean(antwort)}
                onClick={() => waehle(o.index)}
              >
                {antwort && (richtig || istGewaehlt) && (
                  <span className="mini-option-symbol" aria-hidden="true">
                    {richtig ? "✓" : "✗"}
                  </span>
                )}
                {nr < 9 && <kbd>{nr + 1}</kbd>}
                <Markdown text={o.text} />
              </button>
              {antwort && (richtig || istGewaehlt) && (
                <span className={richtig ? "status status-geloest" : "status status-fehler"}>
                  {richtig ? (istGewaehlt ? "richtig" : "richtig, nicht gewählt") : "falsch gewählt"}
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {antwort && (
        <div className="stapel">
          <p>{antwort.richtig ? "Richtig." : "Nicht ganz."}</p>
          {antwort.erklaerung && <Markdown text={antwort.erklaerung} />}
        </div>
      )}
      <div className="mini-aktionen">
        {antwort ? (
          <button className="primaer" onClick={weiter}>
            {i + 1 < test.fragen.length ? "Weiter" : "Auswertung"}
          </button>
        ) : (
          <>
            <button className="primaer" disabled={prueft || gewaehlt.length === 0} onClick={() => void pruefen(false)}>
              Prüfen
            </button>
            <button disabled={prueft} onClick={() => void pruefen(true)}>
              Weiß ich nicht
            </button>
          </>
        )}
        <button onClick={() => void ende()}>Beenden</button>
        <span className="mini-kuerzel gedaempft klein">
          {!antwort && `1–${Math.min(frage.optionen.length, 9)} wählen · `}Enter weiter
        </span>
      </div>
      {fehler && <p className="fehler">{fehler}</p>}
    </div>
  );
}

/** Mini-tests: a step of their own before the big exams. Free topics come from the core. */
export function MiniTests({
  fachId,
  stand,
  onFertig,
}: {
  fachId: string;
  stand: MiniStand;
  onFertig: () => void;
}) {
  const [test, setTest] = useState<MiniTest | null>(null);
  const [thema, setThema] = useState("");
  const [ergebnis, setErgebnis] = useState<MiniErgebnis | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  if (stand.frei.length === 0 && stand.warten.length === 0) return null;

  async function starte() {
    try {
      setErgebnis(null);
      setFehler(null);
      setTest(await miniStarten(fachId, thema || null));
    } catch (e) {
      setFehler(String(e));
    }
  }

  const zuletzt = ergebnis ?? stand.zuletzt;

  return (
    <section className="stapel mini-tests" aria-label="Einzelne Aufgaben">
      <h3>
        <Hilfe name="Einzelne Aufgaben" text="Kurz Multiple Choice, bevor du eine ganze Prüfung rechnest. Die Ergebnisse zählen wie Karten.">
          Einzelne Aufgaben
        </Hilfe>
      </h3>
      {test ? (
        <Durchlauf
          test={test}
          onEnde={(e) => {
            setTest(null);
            setErgebnis(e);
            onFertig();
          }}
        />
      ) : (
        <>
          {zuletzt && (
            <p className="klein">
              {ergebnis ? "Dieser Test" : `Zuletzt (${datumText(zuletzt.am)})`}: {miniText(zuletzt)}
              {zuletzt.haken.length > 0 && `. Hakt bei: ${zuletzt.haken.join(", ")}`}
            </p>
          )}
          {stand.frei.length > 0 && (
            <div className="mini-start">
              {stand.frei.length > 1 && (
                <select aria-label="Thema des Mini-Tests" value={thema} onChange={(e) => setThema(e.target.value)}>
                  <option value="">Alle freien Themen</option>
                  {stand.frei.map((t) => (
                    <option key={t.thema} value={t.thema}>
                      {t.titel}
                    </option>
                  ))}
                </select>
              )}
              <button onClick={() => void starte()}>Mini-Test starten</button>
            </div>
          )}
          {stand.warten.length > 0 && (
            <p className="gedaempft klein">
              Multiple Choice gibt es nur zu einem bekannten Thema. Noch nicht:{" "}
              {stand.warten.map((t) => t.titel).join(", ")}
            </p>
          )}
        </>
      )}
      {fehler && <p className="fehler">{fehler}</p>}
    </section>
  );
}
