import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  notizVorschlaege,
  notizVorschlaegeAnnehmen,
  notizVorschlagAblehnen,
  notizVorschlagAntworten,
  notizVorschlagZuruecknehmen,
  type VorschlagEintrag,
  type VorschlagListe,
} from "../api";
import { leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import type { Markierung, Rueckweg, VorschlagSteuerung } from "./editor/vorschlaege";
import { Formeltext } from "../markdown/Formeltext";
import "./vorschlaege.css";

/** After typing: anchors may have gone, the list says so once the hand pauses. */
const NEU_LADEN_MS = 800;
/**
 * New suggestions from claude.ai arrive while the page is open: looked for at the pace the page
 * looks for changes of the note file (`AUSSEN_MS` in Seite.tsx), and on coming back to the window.
 * Reading the log is cheap; an unchanged answer changes nothing on screen.
 */
export const ABFRAGE_MS = 2000;

const SORTE_DE: Record<string, string> = {
  korrektur: "Korrektur",
  stil: "Stil",
  inhalt: "Inhalt",
  frage: "Frage",
};

const SORTE_EN: Record<string, string> = {
  korrektur: "Correction",
  stil: "Style",
  inhalt: "Content",
  frage: "Question",
};

/** Who wrote: the learner is "Du"/"You", the tutor of the app "Tutor", the bridge names its client if it said one. */
export function wer(von: string, client: string | null = null, sprache: AppSprache = leseAppSprache()): string {
  if (von === "nutzer") return uebersetze(sprache, "Du", "You");
  if (von === "tutor") return "Tutor";
  if (von === "mcp") {
    return client
      ? uebersetze(sprache, `KI (${client})`, `AI (${client})`)
      : uebersetze(sprache, "KI über MCP", "AI via MCP");
  }
  return von;
}

function etikett(e: VorschlagEintrag, sprache: AppSprache = leseAppSprache()): string {
  const sorte = sprache === "en" ? SORTE_EN : SORTE_DE;
  const art =
    e.art === "vorschlag"
      ? (sorte[e.sorte ?? ""] ?? uebersetze(sprache, "Vorschlag", "Suggestion"))
      : uebersetze(sprache, "Kommentar", "Comment");
  return `${art} · ${wer(e.von, e.client, sprache)}`;
}

/** The open entries with a place, as the editor marks them. */
export function markierungen(liste: VorschlagListe, sprache: AppSprache = leseAppSprache()): Markierung[] {
  return liste.eintraege.flatMap((e) =>
    e.status === "offen" && e.stelle
      ? [
          {
            id: e.id,
            art: e.art,
            von: e.stelle.von,
            bis: e.stelle.bis,
            ersatz: e.ersatz,
            text: e.text,
            titel: etikett(e, sprache),
          },
        ]
      : [],
  );
}

const STATUS_WORT_DE: Record<string, [string, string]> = {
  angenommen: ["angenommen", "status-geloest"],
  abgelehnt: ["abgelehnt", "status-fehler"],
  erledigt: ["erledigt", "status-geloest"],
  veraltet: ["veraltet", "status-offen"],
  offen: ["offen", "status-laeuft"],
};

const STATUS_WORT_EN: Record<string, [string, string]> = {
  angenommen: ["accepted", "status-geloest"],
  abgelehnt: ["declined", "status-fehler"],
  erledigt: ["resolved", "status-geloest"],
  veraltet: ["outdated", "status-offen"],
  offen: ["open", "status-laeuft"],
};

interface Props {
  notiz: string;
  /** The link to the editor of the page, see `editor/vorschlaege.ts`. */
  steuerung: VorschlagSteuerung;
}

/**
 * Suggestions and comments of an AI on this note: a counter beside the page and, opened, the
 * list with its reasons. Nothing here writes the note; taking one changes the editor's text,
 * and the page saves it as always.
 */
export function Vorschlaege({ notiz, steuerung }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [liste, setListe] = useState<VorschlagListe | null>(null);
  const [offen, setOffen] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [zuletzt, setZuletzt] = useState<{ ids: string[]; rueckweg: Rueckweg } | null>(null);
  const [antwortFuer, setAntwortFuer] = useState<string | null>(null);
  const [antwort, setAntwort] = useState("");
  const [arbeitet, setArbeitet] = useState(false);
  const lebt = useRef(true);
  // Only the newest question counts: a slow older answer must not undo a newer one.
  const frage = useRef(0);
  // What is on screen: the answer and the text its marks were placed in. Any change of the
  // editor forgets it, so that a new editor gets its marks again.
  const gezeigt = useRef<{ liste: string; text: string } | null>(null);

  const laden = useCallback(async () => {
    const s = steuerung.schnappschuss();
    // No editor yet (still loading) or any more: nothing to place the marks in.
    if (!s) return;
    const nr = ++frage.current;
    try {
      const l = await notizVorschlaege(notiz, s.text);
      if (!lebt.current || nr !== frage.current) return;
      // The same answer for the same text: marks and list stand, nothing flickers every tick.
      const roh = JSON.stringify(l);
      const g = gezeigt.current;
      if (g && g.liste === roh && g.text === s.text) return;
      // An error of the last action stays until the next one: it says what did not happen.
      setListe(l);
      steuerung.zeige(markierungen(l), s);
      gezeigt.current = { liste: roh, text: s.text };
    } catch (e) {
      if (lebt.current && nr === frage.current) setFehler(String(e));
    }
  }, [notiz, steuerung]);

  useEffect(() => {
    lebt.current = true;
    let uhr: ReturnType<typeof setTimeout> | undefined;
    gezeigt.current = null;
    const weg = steuerung.beiAenderung(() => {
      gezeigt.current = null;
      clearTimeout(uhr);
      uhr = setTimeout(() => void laden(), NEU_LADEN_MS);
    });
    const abfrage = setInterval(() => {
      if (document.visibilityState === "visible") void laden();
    }, ABFRAGE_MS);
    const zurueck = () => void laden();
    window.addEventListener("focus", zurueck);
    void laden();
    return () => {
      lebt.current = false;
      weg();
      clearTimeout(uhr);
      clearInterval(abfrage);
      window.removeEventListener("focus", zurueck);
    };
  }, [laden, steuerung]);

  const laeuftRef = useRef(false);

  async function tu(f: () => Promise<void>) {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setArbeitet(true);
    setFehler(null);
    try {
      await f();
    } catch (e) {
      if (lebt.current) setFehler(String(e));
    } finally {
      laeuftRef.current = false;
      if (lebt.current) setArbeitet(false);
      await laden();
    }
  }

  /** `ids` empty: all open suggestions. */
  function annehmen(ids: string[]) {
    return tu(async () => {
      setMeldung(null);
      const s = steuerung.schnappschuss();
      if (!s) {
        throw tr(
          "Der Text ist gerade nicht offen. Öffne die Notiz zum Schreiben.",
          "The text is not open right now. Open the note for editing.",
        );
      }
      const a = await notizVorschlaegeAnnehmen(notiz, ids, s.text);
      const genommen = a.ersetzungen.map((e) => e.id);
      let rueckweg: Rueckweg | null = null;
      try {
        rueckweg = steuerung.anwenden(a.ersetzungen, s);
      } catch {
        rueckweg = null;
      }
      if (genommen.length > 0 && !rueckweg) {
        // The editor went away or rejected the range: the text did not change, so the decision must not stay.
        await Promise.all(genommen.map((id) => notizVorschlagZuruecknehmen(notiz, id)));
        throw tr(
          "Der Text hat sich zu stark geändert. Bitte noch einmal annehmen.",
          "The text changed too much. Please accept again.",
        );
      }
      const teile = [];
      if (genommen.length === 1) teile.push(tr("Angenommen.", "Accepted."));
      else if (genommen.length > 1) teile.push(tr(`${genommen.length} angenommen.`, `${genommen.length} accepted.`));
      for (const u of a.uebersprungen) teile.push(u.grund);
      setMeldung(teile.join(" "));
      setZuletzt(rueckweg ? { ids: genommen, rueckweg } : null);
    });
  }

  function rueckgaengig() {
    const z = zuletzt;
    if (!z) return;
    return tu(async () => {
      setZuletzt(null);
      if (!steuerung.zuruecknehmen(z.rueckweg)) {
        throw tr(
          "Der alte Text lässt sich nicht mehr einsetzen, Strg+Z geht noch.",
          "The old text can no longer be restored; Ctrl+Z still works.",
        );
      }
      await Promise.all(z.ids.map((id) => notizVorschlagZuruecknehmen(notiz, id)));
      setMeldung(tr("Zurückgenommen.", "Undone."));
    });
  }

  function ablehnen(id: string) {
    return tu(() => notizVorschlagAblehnen(notiz, id));
  }

  function wiederOeffnen(id: string) {
    return tu(() => notizVorschlagZuruecknehmen(notiz, id));
  }

  function antwortSenden(e: FormEvent, id: string) {
    e.preventDefault();
    const text = antwort.trim();
    if (!text) return;
    return tu(async () => {
      await notizVorschlagAntworten(notiz, id, text);
      setAntwort("");
      setAntwortFuer(null);
    });
  }

  // The tooltip in the editor acts through the same functions as the list.
  function antworten(id: string) {
    setOffen(true);
    setAntwortFuer(id);
  }
  const aktionen = useRef({ annehmen, ablehnen, antworten });
  aktionen.current = { annehmen, ablehnen, antworten };
  useEffect(() => {
    steuerung.setzeAktionen({
      annehmen: (id) => void aktionen.current.annehmen([id]),
      ablehnen: (id) => void aktionen.current.ablehnen(id),
      antworten: (id) => aktionen.current.antworten(id),
    });
    return () => steuerung.setzeAktionen(null);
  }, [steuerung]);

  if (!liste || liste.eintraege.length === 0) return null;

  const offene = liste.eintraege.filter((e) => e.status === "offen");
  const veraltete = liste.eintraege.filter((e) => e.status === "veraltet");
  const entschieden = liste.eintraege.filter((e) => e.status !== "offen" && e.status !== "veraltet");
  const offeneVorschlaege = offene.filter((e) => e.art === "vorschlag");
  const statusMap = sprache === "en" ? STATUS_WORT_EN : STATUS_WORT_DE;

  function zeile(e: VorschlagEintrag) {
    const [wort, klasse] = statusMap[e.status] ?? ["", ""];
    const istOffen = e.status === "offen";
    return (
      <li key={e.id} className="vorschlag-eintrag" data-art={e.art} data-testid="vorschlag-eintrag">
        <p className="klein gedaempft vorschlag-etikett">
          <span>{etikett(e, sprache)}</span>
          {e.stelle && <span>{tr(`Zeile ${e.stelle.zeile}`, `Line ${e.stelle.zeile}`)}</span>}
          {!istOffen && <span className={`status ${klasse}`}>{wort}</span>}
        </p>
        {e.art === "vorschlag" && e.anker && (
          <button type="button" className="vorschlag-diff" onClick={() => steuerung.waehle(e.id)} disabled={!e.stelle}>
            <del>
              <Formeltext text={e.anker.text} />
            </del>{" "}
            <ins>{e.ersatz ? <Formeltext text={e.ersatz} /> : tr("(löschen)", "(delete)")}</ins>
          </button>
        )}
        {e.art === "kommentar" && e.anker && (
          <button type="button" className="vorschlag-diff" onClick={() => steuerung.waehle(e.id)} disabled={!e.stelle}>
            {sprache === "en" ? (
              <>
                "<Formeltext text={e.anker.text} />"
              </>
            ) : (
              <>
                „<Formeltext text={e.anker.text} />“
              </>
            )}
          </button>
        )}
        <p className="vorschlag-text">
          <Formeltext text={e.text} />
        </p>
        {e.antworten.map((a, i) => (
          <p key={i} className="klein vorschlag-antwort">
            <strong>{wer(a.von, null, sprache)}:</strong> <Formeltext text={a.text} />
          </p>
        ))}
        <div className="vorschlag-knoepfe">
          {istOffen && e.art === "vorschlag" && (
            <button type="button" disabled={arbeitet} onClick={() => void annehmen([e.id])}>
              {tr("Annehmen", "Accept")}
            </button>
          )}
          {(istOffen || e.status === "veraltet") && (
            <button type="button" disabled={arbeitet} onClick={() => void ablehnen(e.id)}>
              {e.art === "vorschlag" ? tr("Ablehnen", "Decline") : tr("Erledigt", "Resolve")}
            </button>
          )}
          {!istOffen && e.status !== "veraltet" && (
            <button type="button" disabled={arbeitet} onClick={() => void wiederOeffnen(e.id)}>
              {tr("Wieder öffnen", "Reopen")}
            </button>
          )}
          <button type="button" onClick={() => setAntwortFuer(antwortFuer === e.id ? null : e.id)}>
            {tr("Antworten", "Reply")}
          </button>
        </div>
        {antwortFuer === e.id && (
          <form className="vorschlag-antwort-form" onSubmit={(ev) => void antwortSenden(ev, e.id)}>
            <textarea
              aria-label={tr("Antwort", "Reply")}
              data-testid="vorschlag-antwort"
              rows={2}
              value={antwort}
              autoFocus
              onChange={(ev) => setAntwort(ev.target.value)}
            />
            <button type="submit" disabled={arbeitet || !antwort.trim()}>
              {tr("Senden", "Send")}
            </button>
          </form>
        )}
      </li>
    );
  }

  return (
    <div className="vorschlaege">
      <button
        type="button"
        className="vorschlaege-knopf"
        aria-expanded={offen}
        data-testid="vorschlaege-knopf"
        onClick={() => setOffen(!offen)}
      >
        {tr("Vorschläge", "Suggestions")}
        {liste.offen > 0 && (
          <span className="vorschlaege-zahl" data-testid="vorschlaege-zahl">
            {liste.offen}
          </span>
        )}
      </button>
      {offen && (
        <aside className="vorschlaege-panel" aria-label={tr("Vorschläge zur Notiz", "Suggestions for note")} data-testid="vorschlaege-panel">
          <div className="vorschlaege-kopf">
            <h2>{tr("Vorschläge", "Suggestions")}</h2>
            {offeneVorschlaege.length > 1 && (
              <button type="button" className="primaer" disabled={arbeitet} onClick={() => void annehmen([])}>
                {tr("Alle annehmen", "Accept all")}
              </button>
            )}
            <button type="button" aria-label={tr("Vorschläge schließen", "Close suggestions")} onClick={() => setOffen(false)}>
              {tr("Schließen", "Close")}
            </button>
          </div>
          {meldung && (
            <p className="klein" role="status" data-testid="vorschlaege-meldung">
              {meldung}{" "}
              {zuletzt && (
                <button type="button" className="verweis" onClick={() => void rueckgaengig()}>
                  {tr("Rückgängig", "Undo")}
                </button>
              )}
            </p>
          )}
          {fehler && (
            <p className="klein fehler" role="alert">
              {fehler}
            </p>
          )}
          {offene.length === 0 ? (
            <p className="klein gedaempft">{tr("Nichts offen.", "Nothing open.")}</p>
          ) : (
            <ul className="vorschlaege-liste">{offene.map(zeile)}</ul>
          )}
          {veraltete.length > 0 && (
            <details>
              <summary className="klein">{tr("Passen nicht mehr", "No longer match")} ({veraltete.length})</summary>
              <p className="klein gedaempft">
                {tr(
                  "Der Originaltext steht nicht mehr genau einmal in der Notiz.",
                  "The original text no longer appears exactly once in the note.",
                )}
              </p>
              <ul className="vorschlaege-liste">{veraltete.map(zeile)}</ul>
            </details>
          )}
          {entschieden.length > 0 && (
            <details>
              <summary className="klein">{tr("Entschieden", "Decided")} ({entschieden.length})</summary>
              <ul className="vorschlaege-liste">{entschieden.map(zeile)}</ul>
            </details>
          )}
        </aside>
      )}
    </div>
  );
}
