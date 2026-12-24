import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Bearbeitfeld } from "../ansichten/Bearbeiten";
import { anzahl, erledigt, filtere, gliedere, istAufgabe, nachThema, type ThemaBlock, rollenWort, sagtNichtsNeues, sortiere, type Art, type Eintrag, type FachKern, type Sortierung } from "./liste";
import { laufText } from "./spieler-darstellung";
import type { Uebung } from "../steuerung/api";
import type { LektionKurz, Stand } from "./typen";
import { lies, schreib } from "../einstellungen/speicher";
import "../steuerung/steuerung.css";

interface Props {
  /** `null` while the lessons are read. */
  liste: LektionKurz[] | null;
  /** Subjects with their topics; `null` (not read or unreadable) shows one plain list. */
  faecher: FachKern[] | null;
  /** The lesson that was started and not finished. */
  laufend: Stand | null;
  onWaehle: (l: LektionKurz, e: Eintrag) => void;
  onWeiter: () => void;
  /** Renames a lesson; without it the list offers no renaming. */
  onUmbenennen?: (l: LektionKurz, titel: string) => Promise<void>;
  /** Tasks a result moved up, in the order of practice. */
  zuerst?: readonly Uebung[];
}

/** So many tasks stand above the list; the rest comes in its turn. */
const MAX_ZUERST = 3;

const ARTEN: readonly [Art, string][] = [
  ["alle", "Alle"],
  ["pfade", "Lernpfade"],
  ["aufgaben", "Aufgaben"],
  ["altaufgaben", "Altaufgaben"],
];

const SORTIERUNGEN: readonly [Sortierung, string][] = [
  ["kapitel", "Kapitel"],
  ["offen", "Offene zuerst"],
  ["titel", "Titel A–Z"],
];

interface Gemerkt {
  art: Art;
  nurOffen: boolean;
  sortierung: Sortierung;
}

/** The filter and the order stay as he left them. */
export const FILTER_KEY = "lernen.liste.filter";

function gespeichert(): Gemerkt {
  try {
    const f = JSON.parse(lies(FILTER_KEY) ?? "{}");
    const art = ARTEN.some(([a]) => a === f.art) ? (f.art as Art) : "alle";
    // Missing in values stored before the order existed.
    const sortierung = SORTIERUNGEN.find(([s]) => s === f.sortierung)?.[0] ?? "kapitel";
    return { art, nurOffen: f.nurOffen === true, sortierung };
  } catch {
    return { art: "alle", nurOffen: false, sortierung: "kapitel" };
  }
}

/** "Lernen" without a lesson open: where to continue, then every lesson by chapter. */
export function Lektionsliste({ liste, faecher, laufend, onWaehle, onWeiter, onUmbenennen, zuerst = [] }: Props) {
  const [suche, setSuche] = useState("");
  const [gemerkt, setGemerkt] = useState(gespeichert);
  const { art, nurOffen, sortierung } = gemerkt;
  const merke = (neu: Partial<Gemerkt>) => {
    const g = { ...gemerkt, ...neu };
    setGemerkt(g);
    schreib(FILTER_KEY, JSON.stringify(g));
  };
  const sucheRef = useRef<HTMLInputElement>(null);
  const gruppen = useMemo(() => gliedere(liste ?? [], faecher ?? []), [liste, faecher]);
  const gezeigt = useMemo(
    () => sortiere(filtere(gruppen, { suche, art, nurOffen }), sortierung),
    [gruppen, suche, art, nurOffen, sortierung],
  );
  const mitAufgaben = useMemo(() => (liste ?? []).some(istAufgabe), [liste]);
  const zahl = anzahl(gezeigt);
  const eintraege = useMemo(() => gruppen.flatMap((f) => f.kapitel.flatMap((k) => k.eintraege)), [gruppen]);
  const vorn = zuerst
    .flatMap((u) => eintraege.filter((e) => e.lektion.id === u.lektion).map((e) => ({ u, e })))
    .slice(0, MAX_ZUERST);
  const gefiltert = suche.trim() !== "" || art !== "alle" || nurOffen;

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
    }
    // Exactly one match: Enter opens it, so search and start need no mouse.
    if (e.key === "Enter" && zahl === 1) {
      const e1 = gezeigt[0].kapitel[0].eintraege[0];
      onWaehle(e1.lektion, e1);
    }
  }

  /** Filters only: the order hides nothing, so it stays. */
  function zuruecksetzen() {
    setSuche("");
    merke({ art: "alle", nurOffen: false });
    sucheRef.current?.focus();
  }

  if (liste === null) return <p className="gedaempft">Lektionen werden gelesen …</p>;
  if (liste.length === 0) {
    return (
      <p className="gedaempft">
        In diesem Vault gibt es noch keine Lektion. Lektionen liegen als Markdown unter{" "}
        <span className="mono">faecher/&lt;fach&gt;/lektionen/</span>.
      </p>
    );
  }

  return (
    <>
      {laufend && (
        <div className="weiterlernen">
          <div className="weiterlernen-text">
            <span className="status status-laeuft">Läuft gerade</span>
            <span className="weiterlernen-titel">{laufend.titel}</span>
            <span className="klein gedaempft">{laufText(laufend)}</span>
          </div>
          <button className="primaer" onClick={onWeiter}>
            Weiterlernen
          </button>
        </div>
      )}

      {vorn.length > 0 && !suche.trim() && art !== "pfade" && (
        <section className="zuerst-dran" aria-label="Zuerst dran" data-testid="zuerst-dran">
          <h2>Zuerst dran</h2>
          <ul>
            {vorn.map(({ u, e }) => (
              <li key={u.lektion}>
                <button className="verweis" onClick={() => onWaehle(e.lektion, e)}>
                  {u.titel}
                </button>
                {u.warum && <span className="klein gedaempft">{u.warum}</span>}
              </li>
            ))}
          </ul>
        </section>
      )}

      <div className="lernen-werkzeug" role="search">
        <div className="lernen-suche lernen-suche-feld">
          <input
            ref={sucheRef}
            type="search"
            data-testid="lektion-suche"
            aria-label="Lektion suchen"
            placeholder="Suchen nach Titel, Thema oder Nummer"
            value={suche}
            onChange={(e) => setSuche(e.target.value)}
            onKeyDown={onSucheTaste}
          />
          {suche && (
            <button
              className="lernen-suche-leeren"
              aria-label="Suche leeren"
              onClick={() => {
                setSuche("");
                sucheRef.current?.focus();
              }}
            >
              ×
            </button>
          )}
        </div>
        {mitAufgaben && (
          <span className="auswahl" role="group" aria-label="Art">
            {ARTEN.map(([a, wort]) => (
              <button key={a} aria-pressed={a === art} onClick={() => merke({ art: a })}>
                {wort}
              </button>
            ))}
          </span>
        )}
        <button aria-pressed={nurOffen} onClick={() => merke({ nurOffen: !nurOffen })}>
          Nur offen
        </button>
        <span className="auswahl" role="group" aria-label="Sortierung">
          {SORTIERUNGEN.map(([s, wort]) => (
            <button key={s} aria-pressed={s === sortierung} onClick={() => merke({ sortierung: s })}>
              {wort}
            </button>
          ))}
        </span>
        {gefiltert && (
          <button className="verweis" onClick={zuruecksetzen}>
            Filter zurücksetzen
          </button>
        )}
        <span className="klein gedaempft lernen-zahl" aria-live="polite">
          {gefiltert ? `${zahl} von ${liste.length}` : liste.length === 1 ? "1 Lektion" : `${liste.length} Lektionen`}
        </span>
      </div>

      {gezeigt.length === 0 ? (
        <p className="gedaempft">
          {suche.trim()
            ? `Keine Lektion passt zu „${suche.trim()}“.`
            : nurOffen
              ? "Alles in dieser Auswahl ist erledigt."
              : "In dieser Auswahl gibt es keine Lektion."}
        </p>
      ) : (
        gezeigt.map((f) => (
          <section key={f.id} className="lernen-fach" aria-label={f.titel}>
            {gezeigt.length > 1 && <h2 className="lernen-fach-titel">{f.titel}</h2>}
            {f.kapitel.map((k) => {
              const Kopf = gezeigt.length > 1 ? "h3" : "h2";
              return (
                <section key={k.schluessel} className="lernen-kapitel" aria-label={k.titel}>
                  <Kopf className="lernen-kapitel-titel">
                    {k.nr !== null && <span className="nr">{k.nr}</span>}
                    <span className="lernen-kapitel-name">{k.titel}</span>
                    <span className="klein gedaempft lernen-kapitel-zahl">
                      {k.eintraege.length === 1 ? "1 Lektion" : `${k.eintraege.length} Lektionen`}
                    </span>
                  </Kopf>
                  {sortierung !== "kapitel" ? (
                    <Zeilen
                      eintraege={k.eintraege}
                      laeuftId={laufend?.lektion}
                      onWaehle={onWaehle}
                      onUmbenennen={onUmbenennen}
                    />
                  ) : (
                    nachThema(k.eintraege).map((b) => (
                      <ThemaTeil
                        key={b.thema?.id ?? "ohne"}
                        b={b}
                        offenErzwungen={gefiltert}
                        aufgabenErzwungen={suche.trim() !== "" || art === "aufgaben" || art === "altaufgaben"}
                        laeuftId={laufend?.lektion}
                        onWaehle={onWaehle}
                        onUmbenennen={onUmbenennen}
                      />
                    ))
                  )}
                </section>
              );
            })}
          </section>
        ))
      )}
    </>
  );
}

interface ZeilenProps {
  eintraege: Eintrag[];
  laeuftId: string | undefined;
  onWaehle: (l: LektionKurz, e: Eintrag) => void;
  onUmbenennen?: (l: LektionKurz, titel: string) => Promise<void>;
}

function Zeilen({ eintraege, laeuftId, onWaehle, onUmbenennen }: ZeilenProps) {
  return (
    <ol className="lernen-liste">
      {eintraege.map((e) => (
        <Zeile
          key={e.lektion.id}
          e={e}
          laeuft={laeuftId === e.lektion.id}
          onWaehle={() => onWaehle(e.lektion, e)}
          onUmbenennen={onUmbenennen && ((titel) => onUmbenennen(e.lektion, titel))}
        />
      ))}
    </ol>
  );
}

interface ThemaTeilProps extends Omit<ZeilenProps, "eintraege"> {
  b: ThemaBlock;
  /** A search or a filter is on: nothing stays folded away from the result. */
  offenErzwungen: boolean;
  aufgabenErzwungen: boolean;
}

/**
 * A topic of a chapter: one line with its number once, title, count and how many are done, that
 * folds; below it the learning paths, then the exercises and old tasks as a folded group.
 */
function ThemaTeil({ b, offenErzwungen, aufgabenErzwungen, ...zeilen }: ThemaTeilProps) {
  const [zu, setZu] = useState(false);
  const [aufgabenOffen, setAufgabenOffen] = useState(false);
  const alle = [...b.pfade, ...b.aufgaben];
  const fertig = erledigt(alle);
  const liste = (eintraege: Eintrag[]) => <Zeilen eintraege={eintraege} {...zeilen} />;
  const aufgaben =
    b.aufgaben.length > 0 &&
    (() => {
      const offen = aufgabenOffen || aufgabenErzwungen;
      return (
        <div className="lernen-aufgaben">
          <button className="lernen-gruppe-kopf klein" aria-expanded={offen} onClick={() => setAufgabenOffen(!offen)}>
            <span aria-hidden="true">{offen ? "▾" : "▸"}</span>
            Übungen und Altaufgaben
            <span className="gedaempft">{b.aufgaben.length}</span>
          </button>
          {offen && liste(b.aufgaben)}
        </div>
      );
    })();
  if (!b.thema) {
    return (
      <>
        {liste(b.pfade)}
        {aufgaben}
      </>
    );
  }
  const offen = !zu || offenErzwungen;
  return (
    <div className="lernen-thema">
      <button className="lernen-gruppe-kopf lernen-thema-kopf" aria-expanded={offen} onClick={() => setZu(offen)}>
        <span aria-hidden="true">{offen ? "▾" : "▸"}</span>
        <span className="nr">{b.nummer}</span>
        <span className="lernen-thema-name">{b.thema.titel}</span>
        <span className="klein gedaempft lernen-kapitel-zahl">
          {alle.length === 1 ? "1 Lektion" : `${alle.length} Lektionen`}
          {fertig > 0 && `, ${fertig} erledigt`}
        </span>
      </button>
      {offen && (
        <>
          {b.pfade.length > 0 && liste(b.pfade)}
          {aufgaben}
        </>
      )}
    </div>
  );
}

interface ZeileProps {
  e: Eintrag;
  laeuft: boolean;
  onWaehle: () => void;
  onUmbenennen?: (titel: string) => Promise<void>;
}

/** A pencil drawn in the text color, for the quiet "change the title" button. */
function Stift() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M11.5 2.5l2 2L5 13H3v-2l8.5-8.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function Zeile({ e, laeuft, onWaehle, onUmbenennen }: ZeileProps) {
  const [aendern, setAendern] = useState(false);
  const stiftRef = useRef<HTMLButtonElement>(null);
  const fokusRafRef = useRef<number | null>(null);
  useEffect(
    () => () => {
      if (fokusRafRef.current !== null) cancelAnimationFrame(fokusRafRef.current);
    },
    [],
  );
  const l = e.lektion;
  // Imported lessons belong to their source and stay read-only in the app.
  const umbenennbar = onUmbenennen && !l.herkunft;
  const rolle = rollenWort(l);
  // The topic is named only where it says more than the lesson title.
  const ort = e.ort ?? (e.thema && !rolle && !sagtNichtsNeues(e.thema.titel, l.titel) ? e.thema.titel : null);
  return (
    <li className={laeuft ? "lektion-zeile laeuft" : "lektion-zeile"}>
      <span className="lektion-zeile-text">
        {aendern && umbenennbar ? (
          <Bearbeitfeld
            name={`Titel von ${l.titel}`}
            wert={l.titel}
            className="lektion-zeile-feld"
            autoFokus
            onSpeichern={onUmbenennen}
            onEnde={() => {
              setAendern(false);
              if (fokusRafRef.current !== null) cancelAnimationFrame(fokusRafRef.current);
              fokusRafRef.current = requestAnimationFrame(() => {
                fokusRafRef.current = null;
                stiftRef.current?.focus();
              });
            }}
          />
        ) : (
          <button
            className="lektion-zeile-titel"
            data-testid="lektion-waehlen"
            onClick={onWaehle}
            aria-current={laeuft ? "true" : undefined}
          >
            {l.titel}
          </button>
        )}
        {(rolle || ort || laeuft) && (
          <span className="klein gedaempft lektion-zeile-info">
            {laeuft && <span className="status status-laeuft">läuft gerade</span>}
            {[rolle, ort].filter(Boolean).join(", ")}
          </span>
        )}
      </span>
      <span className="lektion-zeile-ende">
        {l.abgeschlossen && (
          <span className="lektion-zeile-erledigt" aria-label="Erledigt" title="Erledigt">
            ✓
          </span>
        )}
        {umbenennbar && !aendern && (
          <button
            ref={stiftRef}
            className="lektion-stift"
            aria-label={`Titel von „${l.titel}“ ändern`}
            title="Titel ändern"
            onClick={() => setAendern(true)}
          >
            <Stift />
          </button>
        )}
        <span className="klein gedaempft lektion-zeile-dauer">{l.dauer_min !== null ? `${l.dauer_min} min` : ""}</span>
      </span>
    </li>
  );
}
