import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { notizLaden, notizSchreiben, notizSeiteAnlegen, notizSeiteSpeichern } from "../api";
import { useNotizNavigation } from "../layout/navigation";
import { Markdown } from "../markdown/Markdown";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import type { Aufnahme } from "../sprache/aufnahme";
import { fensterSchliesst, notizOeffnen, offenesSchreiben } from "./notiz-offen";
import {
  notizSpeicher,
  weitereHinweis,
  zustandText,
  type NotizSpeicher,
  type SpeicherZustand,
} from "./notiz-speicher";
import "./thema-notiz.css";

interface Props {
  themaId: string;
  titel: string;
  /** Replaceable for tests; defaults to the Tauri commands. */
  laden?: typeof notizLaden;
  schreiben?: typeof notizSchreiben;
  anlegen?: typeof notizSeiteAnlegen;
  seiteSpeichern?: typeof notizSeiteSpeichern;
  aufnahme?: Aufnahme;
}

/**
 * The learner's own words about a topic: Markdown with formulas as in the reading text.
 * Saved while typing (after a short pause) and when leaving; a click or Enter edits it.
 * Writing carries the state of the text it started from: if a sync (or Obsidian, or the bridge)
 * changed the note meanwhile, nothing is overwritten and the learner decides, as on the page.
 */
export function ThemaNotiz({
  themaId,
  titel,
  laden = notizLaden,
  schreiben = notizSchreiben,
  anlegen = notizSeiteAnlegen,
  seiteSpeichern = notizSeiteSpeichern,
  aufnahme,
}: Props) {
  const { oeffneNotiz } = useNotizNavigation();
  const [text, setText] = useState<string | null>(null);
  const [weitere, setWeitere] = useState(0);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [bearbeiten, setBearbeiten] = useState(false);
  const [zustand, setZustand] = useState<SpeicherZustand>("ruhe");
  const [fehler, setFehler] = useState<string | null>(null);
  const [seitenFehler, setSeitenFehler] = useState<string | null>(null);
  // Another text stands in the file: the learner decides, nothing is overwritten by itself.
  const [konflikt, setKonflikt] = useState<{ text: string; stand: string } | null>(null);
  const speicher = useRef<NotizSpeicher | null>(null);
  const stand = useRef("");
  const vorschau = useRef<HTMLDivElement>(null);
  const feld = useRef<HTMLTextAreaElement>(null);
  const schreibenRef = useRef(schreiben);
  schreibenRef.current = schreiben;
  const kopieRef = useRef({ anlegen, seiteSpeichern, titel });
  kopieRef.current = { anlegen, seiteSpeichern, titel };

  useEffect(() => {
    let lebt = true;
    let schliessen: (() => void) | null = null;

    async function schreibeText(t: string) {
      const r = await schreibenRef.current(themaId, t, stand.current);
      if (r.art === "ok") {
        stand.current = r.stand;
        if (lebt) setKonflikt(null);
        return;
      }
      if (lebt && !fensterSchliesst()) {
        setKonflikt({ text: r.text, stand: r.stand });
        throw "Die Notiz wurde außerhalb der App geändert.";
      }
      // Left or closing: nobody is there to decide, so the text goes into a note of its own.
      const k = kopieRef.current;
      const kopie = await k.anlegen(`Notiz: ${k.titel} (Konfliktkopie)`, null, [], []);
      await k.seiteSpeichern(kopie.id, t, kopie.stand);
    }
    // Closed and opened again quickly: the last write first, or this reads the old text.
    offenesSchreiben(themaId)
      .then(() => laden(themaId))
      .then(
        (n) => {
          if (!lebt) return;
          stand.current = n.stand;
          setText(n.text);
          setWeitere(n.weitere);
          setBearbeiten(n.text.trim() === "");
          speicher.current = notizSpeicher(schreibeText, {
            anfang: n.text,
            onZustand: (z, f) => {
              // After leaving, a late answer must not touch the unmounted view.
              if (!lebt) return;
              setZustand(z);
              setFehler(f ?? null);
            },
          });
          schliessen = notizOeffnen(themaId, speicher.current);
        },
        (e) => lebt && setLadeFehler(String(e)),
      );
    return () => {
      lebt = false;
      // Leaving the topic or the view: write what is still open.
      schliessen?.();
      speicher.current = null;
    };
  }, [themaId, laden]);

  function eigeneFassung() {
    if (!konflikt) return;
    stand.current = konflikt.stand;
    setKonflikt(null);
    void speicher.current?.sofort();
  }

  /** The other text in the field, taken over as saved without writing the file again. */
  function andereFassung() {
    if (!konflikt) return;
    stand.current = konflikt.stand;
    setText(konflikt.text);
    speicher.current?.ersetze(konflikt.text);
    setKonflikt(null);
  }

  function fertig() {
    void speicher.current?.sofort();
    setBearbeiten(false);
  }

  /** The same file as a whole page: what is typed goes first, a note without text is created now. */
  async function alsSeite() {
    await speicher.current?.sofort();
    if (speicher.current?.offen()) return;
    const n = await laden(themaId);
    oeffneNotiz(n.id ?? (await anlegen(`Notiz: ${titel}`, null, [themaId], [])).id);
  }

  function onFeldTaste(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
      if (e.key === "Escape") {
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
      }
      return;
    }
    if (e.key === "Escape" || (e.key === "Enter" && (e.ctrlKey || e.metaKey))) {
      e.preventDefault();
      if (e.key === "Escape") {
        e.stopPropagation();
        e.nativeEvent.stopPropagation();
      }
      fertig();
      requestAnimationFrame(() => vorschau.current?.focus());
    }
  }

  function onVorschauTaste(e: KeyboardEvent<HTMLDivElement>) {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      setBearbeiten(true);
    }
  }

  if (ladeFehler) {
    return (
      <div className="thema-notiz">
        <p className="klein fehler">Die Notiz konnte nicht gelesen werden: {ladeFehler}</p>
      </div>
    );
  }
  if (text === null) {
    return (
      <div className="thema-notiz">
        <p className="klein gedaempft">Notiz wird gelesen …</p>
      </div>
    );
  }

  const hinweis = weitereHinweis(weitere);
  const zeige = bearbeiten || text.trim() === "";

  return (
    // Arrow keys in the field move the cursor, not the focus through the topic list around it.
    <div className="thema-notiz" data-testid="thema-notiz" onKeyDown={(e) => e.stopPropagation()}>
      <div className="thema-notiz-kopf">
        <span className="etikett">Deine Notiz</span>
        {zustand !== "ruhe" && (
          <span className={zustand === "fehler" ? "klein fehler" : "klein gedaempft"} role="status">
            {zustandText(zustand)}
            {fehler && `: ${fehler}`}
          </span>
        )}
        {/* In the head, not at the field: the field goes when it loses the focus, a recording must not. */}
        <FeldDiktat
          feld={feld}
          wert={text}
          aufnahme={aufnahme}
          onWert={(t) => {
            setText(t);
            speicher.current?.aendern(t);
            setBearbeiten(true);
          }}
        />
        <button
          type="button"
          className="verweis klein thema-notiz-seite"
          data-testid="notiz-als-seite"
          title="Notiz als eigene Seite öffnen"
          aria-label={`Notiz zu ${titel} als Seite öffnen`}
          onClick={() => {
            alsSeite().catch((e) => setSeitenFehler(String(e)));
          }}
        >
          Als Seite öffnen
        </button>
      </div>
      {konflikt && (
        <div className="thema-notiz-konflikt" role="alert" data-testid="thema-notiz-konflikt">
          <p className="klein">
            Die Notiz hat sich außerhalb der App geändert, etwa durch einen Sync von einem anderen Gerät. Es wurde
            nichts überschrieben.
          </p>
          <button
            type="button"
            title="Eigene Fassung behalten und erneut speichern"
            aria-label="Meine Fassung behalten"
            onClick={eigeneFassung}
          >
            Meine Fassung behalten
          </button>
          <button
            type="button"
            title="Geänderte Fassung aus der Datei übernehmen"
            aria-label="Andere Fassung laden"
            onClick={andereFassung}
          >
            Andere Fassung laden
          </button>
        </div>
      )}
      {seitenFehler && (
        <p className="klein fehler" role="alert">
          {seitenFehler}
        </p>
      )}
      {zeige ? (
        <textarea
          ref={feld}
          className="thema-notiz-feld"
          // Saves itself: no unsent text the tutor's stage has to wait for (`buehne/vorrang`).
          data-gesendet=""
          aria-label={`Notiz zu ${titel}`}
          placeholder="In eigenen Worten: Was ist der Kern? Formeln mit $…$."
          value={text}
          rows={Math.max(3, Math.min(12, text.split("\n").length + 1))}
          autoFocus={bearbeiten}
          onChange={(e) => {
            setText(e.target.value);
            speicher.current?.aendern(e.target.value);
          }}
          onBlur={fertig}
          onKeyDown={onFeldTaste}
        />
      ) : (
        <div
          ref={vorschau}
          className="thema-notiz-vorschau"
          role="button"
          tabIndex={0}
          aria-label={`Notiz zu ${titel} bearbeiten`}
          title="Klicken oder Enter zum Bearbeiten"
          onClick={() => setBearbeiten(true)}
          onKeyDown={onVorschauTaste}
        >
          <Markdown text={text} />
        </div>
      )}
      {hinweis && <p className="klein gedaempft">{hinweis}</p>}
    </div>
  );
}
