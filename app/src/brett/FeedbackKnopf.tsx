import { SymbolBild } from "../design/SymbolBild";
import { useState } from "react";
import type { BrettLiegend } from "../../../typen/BrettLiegend";
import { sendeAnTutor } from "../tutor/anfrage";
import { feedbackKnopf } from "./api";
import { ueberarbeiteKachel } from "./ueberarbeiten";
import "./feedback-knopf.css";

// The small feedback button (0.7, I1, design `ablaeufe/`, tab "Feedback an der Kachel"): gut or
// nicht gut, Darstellung or Erklärung, a sentence if he likes. The core logs the judgement and
// keeps the rule for the kind of the block (not after „gut“ without a sentence); the big feedback button stays for everything else.

type Betrifft = "darstellung" | "erklaerung";
const WAHL: [Betrifft, string][] = [
  ["darstellung", "Darstellung"],
  ["erklaerung", "Erklärung"],
];

const URTEIL: [boolean, string][] = [
  [true, "gut"],
  [false, "nicht gut"],
];

/** Arts drawn without a frame: there the button sits outside at the top right, not on the content. A sketch (`pfad`) has its frame. */
const OHNE_RAHMEN = new Set(["text", "formel", "zeile", "strich"]);
/** `gerahmt`: the formulas and notes `rahmenTitel` puts on a tile with frame and title. */
export const frei = (el: BrettLiegend, gerahmt: ReadonlyMap<string, string>) => OHNE_RAHMEN.has(el.art) && !gerahmt.has(el.id);

/** After „gut“ without a sentence: no rule, the click is only kept in the history (18. 11.). */
export const GESAMMELT = "Danke, im Verlauf gesammelt.";

/** Where the rule now holds, in words. */
export const gemerktBei = (art?: string) => (art ? `Gemerkt für Blöcke der Art „${art.replace(/_/g, " ")}“.` : "Gemerkt für alle Blöcke.");

/**
 * `brett` is read when the button opens: in the tutor window the board on screen changes. Without
 * one there is nothing to log at, so the panel points to the big button.
 */
export function FeedbackKnopf({ brett, kachel, aussen = false }: { brett: () => string | null; kachel: string | null; aussen?: boolean }) {
  const [offen, setOffen] = useState<{ brett: string | null } | null>(null);
  const [gut, setGut] = useState<boolean | null>(null);
  const [betrifft, setBetrifft] = useState<Betrifft | null>(null);
  // The rule after "nicht gut" at a tile: he offers to redraw it with that rule (design).
  const [neu, setNeu] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [meldung, setMeldung] = useState<string | null>(null);
  const [schickt, setSchickt] = useState(false);
  const wofuer = kachel ? "zu dieser Kachel" : "zu dem, was der Tutor sagt";

  const zu = () => {
    setOffen(null);
    setGut(null);
    setBetrifft(null);
    setText("");
    setMeldung(null);
    setNeu(null);
  };
  const neuZeichnen = () => {
    // Sent like a question in Hans' bar; without an open bar he hears nothing, so say so.
    // KU1: the tile is logged as "in work" (blurred) until his round ends.
    const bei = offen?.brett ?? brett();
    const auftrag = `Zeichne die Kachel ${kachel} bitte gleich neu, nach der neuen Regel: ${neu}`;
    const ok = bei && kachel ? ueberarbeiteKachel(bei, kachel, auftrag) : sendeAnTutor({ aktion: "weiter", text: auftrag });
    setNeu(null);
    if (!ok) setMeldung("Der Tutor ist gerade nicht offen.");
  };
  const senden = async () => {
    if (!offen?.brett || gut === null || !betrifft || schickt) return;
    setSchickt(true);
    try {
      const r = await feedbackKnopf(offen.brett, kachel, gut, betrifft, text);
      setText("");
      setGut(null);
      setBetrifft(null);
      setMeldung(r ? gemerktBei(r.erklaerart) : GESAMMELT);
      setNeu(r && kachel && !gut ? r.regel : null);
    } catch (f) {
      setMeldung(String(f));
    } finally {
      setSchickt(false);
    }
  };

  return (
    // In the tutor window it looks like the buttons beside it and opens upwards.
    <span className={kachel ? (aussen ? "feedback-knopf aussen" : "feedback-knopf") : "feedback-knopf im-fenster"}>
      <button
        type="button"
        className={kachel ? "feedback-knopf-auf" : "tutor-symbol"}
        aria-label={`Feedback ${wofuer}`}
        title={`Feedback ${wofuer}`}
        aria-expanded={!!offen}
        onClick={() => (offen ? zu() : setOffen({ brett: brett() }))}
      >
        <SymbolBild name="feedback" groesse={16} />
      </button>
      {offen && (
        <div
          className="feedback-feld"
          role="dialog"
          aria-label={`Feedback ${wofuer}`}
          // Keys typed here are the panel's, not the board's (Enter would go on, Esc leave the board).
          onKeyDown={(e) => {
            e.stopPropagation();
            if (e.key === "Escape") zu();
          }}
        >
          {offen.brett ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void senden();
              }}
            >
              <div className="feedback-wahl">
                {URTEIL.map(([k, wort]) => (
                  <button key={wort} type="button" aria-pressed={gut === k} onClick={() => setGut(k)}>
                    {wort}
                  </button>
                ))}
              </div>
              <div className="feedback-wahl">
                {WAHL.map(([k, wort]) => (
                  <button key={k} type="button" aria-pressed={betrifft === k} onClick={() => setBetrifft(k)}>
                    {wort}
                  </button>
                ))}
              </div>
              <input
                aria-label="Was genau?"
                placeholder="Was genau? (ein Satz, wenn du willst)"
                value={text}
                maxLength={280}
                autoFocus
                onChange={(e) => setText(e.target.value)}
              />
              <div className="feedback-senden">
                <button type="submit" className="primaer" disabled={gut === null || !betrifft || schickt}>
                  Senden
                </button>
              </div>
            </form>
          ) : (
            <p className="gedaempft">Kein Whiteboard offen. Für alles andere gibt es den großen Feedback-Knopf.</p>
          )}
          {meldung && (
            <p className="feedback-meldung" role="status">
              {meldung}
            </p>
          )}
          {neu && (
            <div className="feedback-neu">
              <p>Soll ich die Kachel gleich neu zeichnen?</p>
              <div className="feedback-wahl">
                <button type="button" className="primaer" onClick={neuZeichnen}>
                  Ja
                </button>
                <button type="button" onClick={() => setNeu(null)}>
                  Später
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </span>
  );
}
