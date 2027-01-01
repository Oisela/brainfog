import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import type { DoppelteId, FachZeile, Kaputt, NotizListe, NotizZeile } from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { gedanken } from "../sprache/gedanke";
import { auszug, datumKurz, gliedere, neuesteZuerst, passt } from "./liste";

/** Delay before filtering the overview list while typing; clearing resets immediately. */
export const NOTIZ_SUCH_DEBOUNCE_MS = 160;

/** How the notes are arranged: in their real folders or by subject and topic. */
export type Sicht = "ordner" | "faecher";

/** The last pages written. A list of everything is what the tree in the sidebar is for. */
const ZULETZT = 30;

/** Where a new note goes: nowhere (a free note), into a subject or field, or to a topic. */
export interface NeuZiel {
  fach: string | null;
  thema: string | null;
}

interface Props {
  /** `null` while the notes are read. */
  liste: NotizListe | null;
  /** Subjects and fields with their topics; empty if unreadable, all notes are free notes then. */
  faecher: readonly FachZeile[];
  sicht: Sicht;
  onSicht: (s: Sicht) => void;
  onOeffne: (id: string) => void;
  onAnlegen: (titel: string, ziel: NeuZiel) => Promise<void>;
  onWiederherstellen: (id: string) => void;
  /** Messages of the view, right under the title. */
  children?: ReactNode;
}

const FREI: NeuZiel = { fach: null, thema: null };

function Zeile({ n, onOeffne }: { n: NotizZeile; onOeffne: (id: string) => void }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const text = auszug(n.text, undefined, n.titel);
  const datum = datumKurz(n.erstellt ?? n.geaendert, new Date(), sprache);
  return (
    <li>
      <button className="notiz-zeile" data-testid="notiz-zeile" onClick={() => onOeffne(n.id)}>
        <span className="notiz-zeile-titel">{n.titel || tr("Ohne Titel", "Untitled")}</span>
        {datum && <span className="notiz-zeile-datum klein gedaempft">{datum}</span>}
        <span className="notiz-zeile-auszug klein gedaempft">{text || tr("Noch leer", "Still empty")}</span>
      </button>
    </li>
  );
}

function Zeilen({ notizen, onOeffne }: { notizen: readonly NotizZeile[]; onOeffne: (id: string) => void }) {
  return (
    <ul className="notiz-zeilen">
      {notizen.map((n) => (
        // With the path: two files can claim one ID, and both have to show.
        <Zeile key={`${n.id}:${n.pfad}`} n={n} onOeffne={onOeffne} />
      ))}
    </ul>
  );
}

function NichtLesbar({ kaputt }: { kaputt: readonly Kaputt[] }) {
  const [sprache] = useAppSprache();
  if (kaputt.length === 0) return null;
  return (
    <details className="notiz-rand">
      <summary className="klein gedaempft">
        {uebersetze(sprache, "Nicht lesbar", "Unreadable")} <span className="anzahl">{kaputt.length}</span>
      </summary>
      <ul className="stapel">
        {kaputt.map((k) => (
          <li key={k.pfad} className="klein">
            <span className="mono">{k.pfad}</span> <span className="gedaempft">{k.grund}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Rule 1 says this cannot be; it comes from a merge that kept both sides, or from a copy. */
function Doppelte({ doppelte }: { doppelte: readonly DoppelteId[] }) {
  const [sprache] = useAppSprache();
  if (doppelte.length === 0) return null;
  return (
    <details className="notiz-rand" data-testid="notiz-doppelte" open>
      <summary className="klein">
        {uebersetze(sprache, "Doppelte IDs", "Duplicate IDs")} <span className="anzahl">{doppelte.length}</span>
      </summary>
      <p className="klein gedaempft">
        {uebersetze(
          sprache,
          "Dieselbe Notiz liegt mehrfach im Vault. Lösche eine der Dateien oder gib ihr eine neue ID.",
          "The same note exists multiple times in the vault. Delete one of the files or give it a new ID.",
        )}
      </p>
      <ul className="stapel">
        {doppelte.map((d) => (
          <li key={d.id} className="klein">
            {d.pfade.map((p) => (
              <div key={p} className="mono">
                {p}
              </div>
            ))}
          </li>
        ))}
      </ul>
    </details>
  );
}

/** Every note: in the tree's view the last ones written, else subjects and fields first, then the free notes, the bin at the foot. */
export function NotizenUebersicht(props: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const sichten: readonly [Sicht, string][] = [
    ["ordner", tr("Ordner", "Folders")],
    ["faecher", tr("Fächer", "Subjects")],
  ];
  const { liste, faecher, sicht, onSicht, onOeffne, onAnlegen, onWiederherstellen, children } = props;
  const [suche, setSuche] = useState("");
  const [gefilterteSuche, setGefilterteSuche] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  const sucheRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!suche.trim()) {
      setGefilterteSuche("");
      return;
    }
    const timer = setTimeout(() => setGefilterteSuche(suche), NOTIZ_SUCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [suche]);

  const treffer = useMemo(() => (liste?.notizen ?? []).filter((n) => passt(n, gefilterteSuche)), [liste, gefilterteSuche]);
  const gruppen = useMemo(() => gliedere(treffer, faecher), [treffer, faecher]);
  const zuletzt = useMemo(() => [...treffer].sort(neuesteZuerst), [treffer]);

  /** Made at once, no form in the middle (2. 11.): the page opens, its title is written there. */
  async function anlegen(ziel: NeuZiel, titel = "Ohne Titel") {
    setFehler(null);
    try {
      await onAnlegen(titel, ziel);
    } catch (f) {
      setFehler(String(f));
    }
  }

  function onSucheTaste(e: KeyboardEvent<HTMLInputElement>) {
    // The input method keeps the key (no preventDefault), but its Escape must not close anything around the field.
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) {
      if (e.key === "Escape") e.stopPropagation();
      return;
    }
    if (e.key === "Escape" && suche) {
      e.preventDefault();
      e.stopPropagation();
      e.nativeEvent.stopPropagation();
      setSuche("");
      setGefilterteSuche("");
    }
    // Exactly one match: Enter opens it, so search and writing need no mouse.
    if (e.key === "Enter") {
      const aktuell = suche === gefilterteSuche ? treffer : (liste?.notizen ?? []).filter((n) => passt(n, suche));
      if (aktuell.length === 1) onOeffne(aktuell[0].id);
    }
  }

  const ruft = gefilterteSuche.trim() !== "";

  return (
    <section className="ansicht notizen-liste" data-testid="notizen-liste">
      <header className="ansicht-kopf">
        <h1>{tr("Notizen", "Notes")}</h1>
        <div className="notiz-werkzeug">
          <span className="auswahl" role="group" aria-label={tr("Ordnung der Notizen", "Notes view")} data-testid="notiz-sicht">
            {sichten.map(([s, wort]) => (
              <button key={s} aria-pressed={s === sicht} data-sicht={s} onClick={() => onSicht(s)}>
                {wort}
              </button>
            ))}
          </span>
          <button
            data-testid="gedanke-sprechen"
            title={tr("Geht überall in der App", "Works anywhere in the app")}
            onClick={() => gedanken.umschalten()}
          >
            {tr("Gedanke sprechen", "Speak a thought")} <kbd>Alt+G</kbd>
          </button>
          <button className="primaer" data-testid="notiz-neu" onClick={() => void anlegen(FREI)}>
            {tr("Neue Notiz", "New note")}
          </button>
        </div>
      </header>
      {children}
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      {liste === null ? (
        <p className="gedaempft">{tr("Notizen werden gelesen …", "Loading notes …")}</p>
      ) : liste.notizen.length === 0 ? (
        <p className="gedaempft">
          {sprache === "en" ? (
            <>
              No notes yet. A note is a full page you write yourself, with formulas and links. It is stored as a
              Markdown file under <span className="mono">notizen/</span>.
            </>
          ) : (
            <>
              Noch keine Notiz. Eine Notiz ist eine ganze Seite, die du selbst schreibst, mit Formeln und Links. Sie
              liegt als Markdown-Datei unter <span className="mono">notizen/</span>.
            </>
          )}
        </p>
      ) : (
        <>
          <div className="lernen-werkzeug" role="search">
            <input
              ref={sucheRef}
              type="search"
              className="lernen-suche"
              data-testid="notiz-suche"
              aria-label={tr("Notiz suchen", "Search notes")}
              placeholder={tr("Suchen in Titel und Text", "Search title and text")}
              value={suche}
              onChange={(e) => setSuche(e.target.value)}
              onKeyDown={onSucheTaste}
            />
            <span className="lernen-zahl klein gedaempft" role="status">
              {ruft
                ? tr(`${treffer.length} von ${liste.notizen.length}`, `${treffer.length} of ${liste.notizen.length}`)
                : liste.notizen.length}
            </span>
          </div>
          {treffer.length === 0 && (
            <p className="gedaempft">
              {tr("Keine Notiz passt.", "No matching note.")}{" "}
              <button className="verweis" onClick={() => void anlegen(FREI, gefilterteSuche.trim())}>
                {tr(`Neue Notiz „${gefilterteSuche.trim()}“`, `New note "${gefilterteSuche.trim()}"`)}
              </button>
            </p>
          )}
          {sicht === "ordner" && treffer.length > 0 && (
            <section
              className="notiz-fach"
              data-testid="notiz-zuletzt"
              aria-label={ruft ? tr("Treffer", "Matches") : tr("Zuletzt geändert", "Recently modified")}
            >
              <header className="notiz-gruppe-kopf">
                <h2>{ruft ? tr("Treffer", "Matches") : tr("Zuletzt geändert", "Recently modified")}</h2>
              </header>
              <Zeilen notizen={ruft ? zuletzt : zuletzt.slice(0, ZULETZT)} onOeffne={onOeffne} />
            </section>
          )}
          {sicht === "faecher" && gruppen.gedanken.length > 0 && (
            <section className="notiz-fach" data-testid="notiz-gedanken" aria-label={tr("Gedanken", "Thoughts")}>
              <header className="notiz-gruppe-kopf">
                <h2>{tr("Gedanken", "Thoughts")}</h2>
              </header>
              <Zeilen notizen={gruppen.gedanken} onOeffne={onOeffne} />
            </section>
          )}
          {(sicht === "faecher" ? gruppen.faecher : []).map((f) => (
            <section key={f.id} className="notiz-fach" data-testid="notiz-fach" aria-label={f.titel}>
              <header className="notiz-gruppe-kopf">
                <h2>{f.titel}</h2>
                <button
                  className="verweis klein"
                  onClick={() => void anlegen({ fach: f.id, thema: null })}
                >
                  {tr("Neu hier", "New here")}
                </button>
              </header>
              {f.themen.map((t) => (
                <div key={t.id ?? "ohne"} className="notiz-thema">
                  <header className="notiz-gruppe-kopf">
                    <h3 className="etikett">{t.titel}</h3>
                    {t.id && (
                      <button
                        className="verweis klein"
                        onClick={() => void anlegen({ fach: f.id, thema: t.id })}
                      >
                        {tr("Neu hier", "New here")}
                      </button>
                    )}
                  </header>
                  <Zeilen notizen={t.notizen} onOeffne={onOeffne} />
                </div>
              ))}
            </section>
          ))}
          {sicht === "faecher" && gruppen.frei.length > 0 && (
            <section className="notiz-fach" data-testid="notiz-frei" aria-label={tr("Freie Notizen", "Free notes")}>
              <header className="notiz-gruppe-kopf">
                <h2>{tr("Freie Notizen", "Free notes")}</h2>
              </header>
              <Zeilen notizen={gruppen.frei} onOeffne={onOeffne} />
            </section>
          )}
        </>
      )}
      {liste && liste.papierkorb.length > 0 && (
        <details className="notiz-rand" data-testid="notiz-papierkorb">
          <summary className="klein gedaempft">
            {tr("Papierkorb", "Trash")} <span className="anzahl">{liste.papierkorb.length}</span>
          </summary>
          <ul className="stapel">
            {liste.papierkorb.map((n) => (
              <li key={n.id} className="notiz-weg klein">
                <span>{n.titel || tr("Ohne Titel", "Untitled")}</span>
                <button className="verweis" onClick={() => onWiederherstellen(n.id)}>
                  {tr("Zurückholen", "Restore")}
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
      {liste && <Doppelte doppelte={liste.doppelte} />}
      {liste && <NichtLesbar kaputt={liste.kaputt} />}
    </section>
  );
}
