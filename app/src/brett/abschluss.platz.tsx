import { SymbolBild } from "../design/SymbolBild";
import { useEffect, useState, useSyncExternalStore } from "react";
import { alteAnordnung, blattVon, confirmClosing, inPixeln, latestProposal, letzteRechnung, letzterAbschluss, readClosingProposal, loesungSpeichern, mindmap, raeumeAuf, schoeneLoesung, zugeklappt } from "./abschluss";
import { tauriBrettApi, useVerlauf } from "./api";
import { chat } from "./chat";
import { huelle, mitte, randpunkt } from "./geometrie";
import { Text } from "./karten";
import { pdfLeiste } from "./pdf-leiste";
import { tutorBrett } from "./seite";
import { fuelle, type Plaetze } from "../design/steckplatz";
import type { Vorschlag } from "../../../typen/AbschlussVorschlag";
import type { FormelMarke } from "../../../typen/FormelMarke";
import "./abschluss.css";

/** "Aufräumen" in the head of the whiteboard (0.7, A6): the mind map, and "Alte Anordnung" back to before it. */
export function AufraeumenKnopf({ brett }: Plaetze["kopf"]) {
  const an = useSyncExternalStore(mindmap.abonniere, mindmap.zustand)?.brett === brett;
  const [fehler, setFehler] = useState<string | null>(null);
  // One call at a time: a second press would log a tidying that moved nothing, and "Alte Anordnung" would take nothing back.
  const [laeuft, setLaeuft] = useState(false);
  if (!brett) return null;
  const klick = () => {
    setFehler(null);
    setLaeuft(true);
    (an ? alteAnordnung(brett) : raeumeAuf(brett)).catch((e) => setFehler(String(e))).finally(() => setLaeuft(false));
  };
  return (
    <div className="wb-kopf-teil wb-kopf-aufraeumen">
      <button type="button" className="wb-kopf-symbol mit-symbol" aria-pressed={an} title={an ? "Zurück zur Anordnung vor dem Aufräumen" : "Aufräumen: als Mindmap ordnen; nichts wird gelöscht"} disabled={laeuft} onClick={klick}>
        <SymbolBild name={an ? "zurueck" : "uebersicht"} />
        <span className="brett-wort">{an ? "Alte Anordnung" : "Aufräumen"}</span>
      </button>
      {fehler && (
        <span className="fehler klein" role="alert">
          {fehler}
        </span>
      )}
    </div>
  );
}

// Five colours as in the design (lehren/, Aufräumen), the theme's series colours.
const astfarbe = (i: number) => `var(--x${(i % 5) + 1})`;

/** The mind map above the tiles: the title in the middle, a line to every branch, what was discarded folded. */
function MindmapEbene({ stand, kisten }: Plaetze["ebene"]) {
  const z = useSyncExternalStore(mindmap.abonniere, mindmap.zustand);
  if (z?.brett !== stand.id) return null;
  const { karte, auf } = z;
  const kern = inPixeln(karte.kiste);
  const zu = zugeklappt(karte, auf);
  const klappe = (ids: string[]) => mindmap.setze({ ...z, auf: ids.some((id) => auf.includes(id)) ? auf.filter((id) => !ids.includes(id)) : [...auf, ...ids] });
  return (
    <>
      <svg className="mindmap-linien" aria-hidden="true">
        {karte.aeste.map((a, i) => {
          if (zu.includes(a)) return null;
          // Where the tiles are drawn (measured), else where the core guessed them.
          const k = huelle(a.ids.flatMap((id) => kisten.get(id) ?? [])) ?? inPixeln(a.kiste);
          const [x1, y1] = randpunkt(kern, mitte(k));
          const [x2, y2] = randpunkt(k, mitte(kern));
          return <line key={i} x1={x1} y1={y1} x2={x2} y2={y2} style={{ stroke: astfarbe(i) }} />;
        })}
      </svg>
      <div className="mindmap-mitte" style={{ left: kern.x, top: kern.y, minWidth: kern.b, minHeight: kern.h }}>
        {karte.mitte}
      </div>
      {karte.aeste.map((a, i) => {
        const verworfen = a.ids.filter((id) => karte.eingeklappt.includes(id));
        if (!verworfen.length) return null;
        const offen = !zu.includes(a);
        const k = inPixeln(a.kiste);
        return (
          <button
            key={i}
            type="button"
            className={`mindmap-verworfen${offen ? " offen" : ""}`}
            style={{ left: k.x, top: k.y }}
            aria-expanded={offen}
            // The click is the button's, not the start of a pan.
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => klappe(verworfen)}
          >
            Verworfen · {offen ? "einklappen ▾" : "eingeklappt ▸"}
          </button>
        );
      })}
    </>
  );
}

/** Tells the tiles which calculation is the clean solution (K5f); draws nothing. */
export function MerktLoesung({ stand }: Plaetze["ebene"]) {
  const kachel = letzteRechnung(stand, useVerlauf(stand.id));
  useEffect(() => schoeneLoesung.setze(stand.id, kachel), [stand.id, kachel]);
  return null;
}

/**
 * "Speichern" at the clean solution (0.7, A6, test point 30): as Markdown or PDF into the folder of
 * its sheet. Which sheet is looked up at the click, so no tile reads the log for it; an exercise's
 * own sheet the core knows (K5f).
 */
export function LoesungSpeichern({ el, brett }: Plaetze["kachel"]) {
  // Each format once: a second click would lay "… Lösung 2.md" beside it.
  const [fertig, setFertig] = useState<string[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const loesung = useSyncExternalStore(schoeneLoesung.abonniere, () => schoeneLoesung.zustand(brett));
  if (el.art !== "rechnung" || el.id !== loesung) return null;
  async function speichere(pdf: boolean) {
    setFehler(null);
    try {
      const blatt = blattVon(await tauriBrettApi.verlauf(brett), el.id, pdfLeiste.zustand().pdf?.kennung);
      const pfad = await loesungSpeichern(brett, el.id, blatt, pdf);
      setFertig((f) => [...f, pfad]);
    } catch (e) {
      setFehler(String(e));
    }
  }
  const zuletzt = fertig.at(-1);
  const knoepfe = [
    [false, "Markdown", ".md"],
    [true, "PDF", ".pdf"],
  ] as const;
  return (
    <>
      {knoepfe.map(
        ([pdf, name, endung]) =>
          !fertig.some((p) => p.endsWith(endung)) && (
            <button key={name} type="button" className="loesung-speichern" aria-label={`Schöne Lösung als ${name} speichern`} title={`Als ${name} in den Ordner des Blatts`} onClick={() => void speichere(pdf)}>
              ↓ {name}
            </button>
          ),
      )}
      {zuletzt && (
        <span className="loesung-gespeichert" role="status" title={zuletzt}>
          Gespeichert: {zuletzt.split("/").at(-1)}
        </span>
      )}
      {fehler && (
        <span className="loesung-gespeichert fehler" role="alert">
          {fehler}
        </span>
      )}
    </>
  );
}

const brettId = () => tutorBrett.zustand()?.brett ?? null;
const spielt = () => chat.zustand().spielt !== null;
const LISTEN = [
  ["allein", "Allein gewusst"],
  ["mit_hilfe", "Mit Hilfe"],
  ["offen", "Noch offen"],
] as const;

/**
 * Zusammenfassen in the tutor window (0.7, A6): what stuck, as the tutor wrote it into the log
 * (`wb_abschluss`): the three lists and the picture that helped. Until he goes on, or closed.
 */
export function WasHaengenBlieb({ ansicht }: Plaetze["inhalt"]) {
  const brett = useSyncExternalStore(tutorBrett.abonniere, brettId);
  const verlauf = useVerlauf(ansicht === "tutor" ? brett : null);
  const a = letzterAbschluss(verlauf);
  const proposal = latestProposal(verlauf);
  // Written in the same turn as the block that sums up: it waits until that is played.
  const wartet = useSyncExternalStore(chat.abonniere, spielt);
  // The map needs the room (design: the tutor window is small beside it); back on the board it shows again.
  const karte = useSyncExternalStore(mindmap.abonniere, mindmap.zustand)?.brett === brett;
  const [zu, setZu] = useState<unknown>(null);
  const [closedProposal, setClosedProposal] = useState<string | null>(null);
  if (ansicht !== "tutor" || wartet || karte) return null;
  if (brett && proposal && closedProposal !== proposal.revision) {
    return <ClosingProposal key={proposal.revision} board={brett} plan={proposal.plan} decided={proposal.decided} onClose={() => setClosedProposal(proposal.revision)} />;
  }
  if (!a || zu === a.t) return null;
  return (
    <div className="frage-offen abschluss" data-testid="abschluss">
      <p className="frage-kopf">
        <span>Was hängen blieb</span>
        <button type="button" className="abschluss-zu" aria-label="Schließen" title="Schließen" onClick={() => setZu(a.t)}>
          ✕
        </button>
      </p>
      <div className="abschluss-listen">
        {LISTEN.map(([feld, titel]) => (
          <section key={feld} className={`abschluss-${feld}`}>
            <h4>{titel}</h4>
            <ul>
              {(a[feld] as string[]).map((t, i) => (
                <li key={i}>
                  <Text text={t} />
                </li>
              ))}
              {!(a[feld] as string[]).length && <li className="gedaempft">–</li>}
            </ul>
          </section>
        ))}
      </div>
      {typeof a.gedankenbild === "string" && (
        <p className="abschluss-bild">
          <b>Gedankenbild</b> <Text text={a.gedankenbild} />
        </p>
      )}
    </div>
  );
}

const MARK_LABELS: Record<FormelMarke, string> = {
  auswendig: "Auswendig",
  formelblatt: "Formelblatt",
  hergeleitet: "Hergeleitet",
};

function ClosingProposal({ board, plan, decided, onClose }: { board: string; plan: string; decided: boolean; onClose: () => void }) {
  const [proposal, setProposal] = useState<Vorschlag | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (decided) return;
    let cancelled = false;
    readClosingProposal(board).then(
      (v) => { if (!cancelled && v?.plan === plan) setProposal(v); },
      (e) => { if (!cancelled) setError(String(e)); },
    );
    return () => { cancelled = true; };
  }, [board, plan, decided, attempt]);

  if (decided || proposal?.entschieden) {
    return (
      <div className="frage-offen abschluss">
        <p className="frage-kopf">
          <span role="status">Abschluss gespeichert.</span>
          <button type="button" className="abschluss-zu" aria-label="Schließen" onClick={onClose}>✕</button>
        </p>
      </div>
    );
  }
  if (error) {
    return (
      <div className="frage-offen abschluss">
        <p className="fehler klein" role="alert">{error}</p>
        <button type="button" onClick={() => { setError(null); setAttempt((n) => n + 1); }}>Vorschlag erneut laden</button>
      </div>
    );
  }
  return proposal && <ClosingDecision board={board} proposal={proposal} onSaved={() => setProposal({ ...proposal, entschieden: true })} />;
}

function ClosingDecision({ board, proposal, onSaved }: { board: string; proposal: Vorschlag; onSaved: () => void }) {
  const [memory, setMemory] = useState(() => proposal.merken.map((text) => ({ text, keep: true })));
  const [cards, setCards] = useState(() => proposal.karten.map((karte) => ({ ...karte, keep: true })));
  const [formulas, setFormulas] = useState(() => proposal.formeln.map(({ formel, marke }) => ({ formel, marke })));
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function confirm() {
    if (saving) return;
    setError(null);
    setSaving(true);
    try {
      await confirmClosing(board, proposal.plan, {
        merken: memory.filter((m) => m.keep).map((m) => m.text.trim()),
        karten: cards.filter((k) => k.keep).map(({ keep: _keep, ...karte }) => karte),
        formeln: formulas,
      });
      onSaved();
    } catch (e) {
      setError(String(e));
      setSaving(false);
    }
  }

  return (
    <form className="frage-offen abschluss closing-proposal" aria-busy={saving} onSubmit={(e) => { e.preventDefault(); void confirm(); }}>
      <h4 className="frage-kopf">Vorschläge zum Abschluss</h4>
      <fieldset disabled={saving}>
        {memory.length > 0 && <section>
          <h5>Merken</h5>
          {memory.map(({ text, keep }, i) => (
            <div className="closing-point" key={i}>
              <label>
                <input type="checkbox" aria-label={`Merkpunkt ${i + 1} behalten`} checked={keep}
                  onChange={(e) => setMemory(memory.map((m, j) => j === i ? { ...m, keep: e.target.checked } : m))} />
                {" "}Behalten
              </label>
              <textarea aria-label={`Merkpunkt ${i + 1}`} rows={2} required disabled={!keep} value={text}
                onChange={(e) => setMemory(memory.map((m, j) => j === i ? { ...m, text: e.target.value } : m))} />
            </div>
          ))}
        </section>}
        {cards.length > 0 && <section>
          <h5>Karten</h5>
          {cards.map(({ art, frage, loesung, warum, keep }, i) => (
            <div className="closing-point" key={i}>
              <label>
                <input type="checkbox" aria-label={`Karte ${i + 1} behalten`} checked={keep}
                  onChange={(e) => setCards(cards.map((k, j) => j === i ? { ...k, keep: e.target.checked } : k))} />
                {" "}{art === "mc" ? "Auswahlkarte" : "Formelkarte"} behalten
              </label>
              <label>
                Frage
                <textarea aria-label={`Frage der Karte ${i + 1}`} rows={art === "mc" ? 5 : 2} required disabled={!keep} value={frage}
                  onChange={(e) => setCards(cards.map((k, j) => j === i ? { ...k, frage: e.target.value } : k))} />
              </label>
              <label>
                Lösung
                <textarea aria-label={`Lösung der Karte ${i + 1}`} rows={2} required disabled={!keep} value={loesung}
                  onChange={(e) => setCards(cards.map((k, j) => j === i ? { ...k, loesung: e.target.value } : k))} />
              </label>
              {warum && <p><Text text={warum} /></p>}
            </div>
          ))}
        </section>}
        {formulas.length > 0 && <section>
          <h5>Formeln</h5>
          {formulas.map(({ formel, marke }, i) => (
            <div className="closing-point" key={formel}>
              <div><Text text={formel} /></div>
              <p><Text text={proposal.formeln[i].warum} /></p>
              <label>
                Einstufung
                <select aria-label={`Einstufung der Formel ${i + 1}`} value={marke}
                  onChange={(e) => setFormulas(formulas.map((f, j) => j === i ? { ...f, marke: e.target.value as FormelMarke } : f))}>
                  {Object.entries(MARK_LABELS).map(([wert, titel]) => <option key={wert} value={wert}>{titel}</option>)}
                </select>
              </label>
            </div>
          ))}
        </section>}
        <button type="submit" disabled={saving}>Abschluss bestätigen</button>
      </fieldset>
      {error && <p className="fehler klein" role="alert">{error}</p>}
    </form>
  );
}

fuelle("kopf", AufraeumenKnopf, 1);
fuelle("ebene", MindmapEbene);
fuelle("ebene", MerktLoesung);
fuelle("kachel", LoesungSpeichern);
fuelle("inhalt", WasHaengenBlieb);
