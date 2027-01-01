import { useEffect, useId, useMemo, useState, useSyncExternalStore, type KeyboardEvent } from "react";
import { Dialog } from "../design/Dialog";
import { notizSeiteAnlegen } from "../api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { normalisiere } from "../lernen/liste";
import { notizBestand, useNotizBestand } from "./bestand";
import { treffer } from "./wechsler";
import "./reiter.css";

/** Delay before filtering the quick switcher while typing; clearing resets immediately. */
export const WECHSLER_SUCH_DEBOUNCE_MS = 160;

/** Whether the quick switcher is open; Strg+O and the search button of the tree open it. */
export function neuerWechsler() {
  let offen = false;
  const hoerer = new Set<() => void>();
  const setze = (wert: boolean) => {
    if (wert === offen) return;
    offen = wert;
    for (const f of hoerer) f();
  };
  return {
    offen: () => offen,
    abonniere: (f: () => void) => {
      hoerer.add(f);
      return () => hoerer.delete(f);
    },
    oeffne: () => setze(true),
    schliesse: () => setze(false),
  };
}

export const notizWechsler = neuerWechsler();

interface Props {
  /** `neu`: in a tab of its own (Strg+Enter). */
  onOeffne: (id: string, neu: boolean) => void;
  /** Which switch opens it (defaults to the shared `notizWechsler`). */
  wechsler?: ReturnType<typeof neuerWechsler>;
}

/**
 * The quick switcher of Obsidian: type a few letters of a title, a slip included, and Enter
 * opens the note. Without a match, Enter makes a new note of that name.
 */
export function Schnellwechsler({ onOeffne, wechsler = notizWechsler }: Props) {
  const offen = useSyncExternalStore(wechsler.abonniere, wechsler.offen);
  if (!offen) return null;
  return <Wechsler onOeffne={onOeffne} wechsler={wechsler} />;
}

function Wechsler({ onOeffne, wechsler }: Required<Props>) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { liste } = useNotizBestand();
  const [suche, setSuche] = useState("");
  const [gefilterteSuche, setGefilterteSuche] = useState("");
  const [wahl, setWahl] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);
  const listeId = useId();
  useEffect(() => {
    // Notes may have come in from Obsidian or a sync since the list was read.
    void notizBestand.laden();
  }, []);
  useEffect(() => {
    if (!suche.trim()) {
      setGefilterteSuche("");
      return;
    }
    const timer = setTimeout(() => setGefilterteSuche(suche), WECHSLER_SUCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [suche]);

  const gefunden = useMemo(() => treffer(liste?.notizen ?? [], gefilterteSuche), [liste, gefilterteSuche]);
  const titel = gefilterteSuche.trim();
  // A new note of this name, unless one is called exactly so.
  const neu = titel !== "" && !gefunden.some((n) => normalisiere(n.titel) === normalisiere(titel));
  const anzahl = gefunden.length + (neu ? 1 : 0);
  const aktuell = Math.min(wahl, Math.max(anzahl - 1, 0));

  function zu() {
    wechsler.schliesse();
  }

  async function nimm(i: number, neuerTab: boolean, sofort = false) {
    const aktivSuche = sofort && suche !== gefilterteSuche ? suche : gefilterteSuche;
    const aktivGefunden = aktivSuche === gefilterteSuche ? gefunden : treffer(liste?.notizen ?? [], aktivSuche);
    const aktivTitel = aktivSuche.trim();
    const aktivNeu =
      aktivTitel !== "" && !aktivGefunden.some((n) => normalisiere(n.titel) === normalisiere(aktivTitel));
    const n = aktivGefunden[i];
    if (n) {
      zu();
      onOeffne(n.id, neuerTab);
      return;
    }
    if (!aktivNeu) return;
    try {
      const seite = await notizSeiteAnlegen(aktivTitel, null, [], []);
      zu();
      onOeffne(seite.id, neuerTab);
    } catch (e) {
      setFehler(String(e));
    }
  }

  function onTaste(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (anzahl === 0) return;
      setWahl((aktuell + (e.key === "ArrowDown" ? 1 : anzahl - 1)) % anzahl);
    } else if (e.key === "Enter") {
      e.preventDefault();
      void nimm(aktuell, e.ctrlKey || e.metaKey, true);
    }
  }

  const option = (i: number) => `${listeId}-${i}`;

  return (
    <Dialog
      schleier
      schleierKlasse="wechsler-schleier"
      className="wechsler"
      label={tr("Notiz öffnen", "Open note")}
      data-testid="wechsler"
      onSchliessen={zu}
    >
      <input
        autoFocus
        className="wechsler-feld"
        role="combobox"
        aria-expanded="true"
        aria-controls={listeId}
        aria-activedescendant={anzahl > 0 ? option(aktuell) : undefined}
        aria-autocomplete="list"
        aria-label={tr("Titel der Notiz", "Note title")}
        placeholder={tr("Notiz suchen …", "Search notes …")}
        data-testid="wechsler-feld"
        value={suche}
        onChange={(e) => {
          setSuche(e.target.value);
          setWahl(0);
          setFehler(null);
        }}
        onKeyDown={onTaste}
      />
      <ul className="wechsler-liste" id={listeId} role="listbox" aria-label={tr("Notizen", "Notes")}>
        {gefunden.map((n, i) => (
          <li
            key={`${n.id}:${n.pfad}`}
            id={option(i)}
            role="option"
            aria-selected={i === aktuell}
            data-testid="wechsler-treffer"
            onMouseMove={() => setWahl(i)}
            onClick={(e) => void nimm(i, e.ctrlKey || e.metaKey)}
          >
            <span className="wechsler-titel">{n.titel || tr("Ohne Titel", "Untitled")}</span>
            <span className="wechsler-pfad klein gedaempft">{n.pfad.replace(/^notizen\//, "").replace(/[^/]*$/, "")}</span>
          </li>
        ))}
        {neu && (
          <li
            id={option(gefunden.length)}
            role="option"
            aria-selected={aktuell === gefunden.length}
            data-testid="wechsler-neu"
            onMouseMove={() => setWahl(gefunden.length)}
            onClick={(e) => void nimm(gefunden.length, e.ctrlKey || e.metaKey)}
          >
            <span className="wechsler-titel">{tr(`Neue Notiz „${titel}“`, `New note "${titel}"`)}</span>
          </li>
        )}
      </ul>
      {liste && anzahl === 0 && (
        <p className="klein gedaempft wechsler-leer">{tr("Noch keine Notiz.", "No notes yet.")}</p>
      )}
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      <p className="wechsler-fuss klein gedaempft">
        <kbd>↑</kbd>
        <kbd>↓</kbd> {tr("wählen", "select")} · <kbd>Enter</kbd> {tr("öffnen", "open")} ·{" "}
        <kbd>{tr("Strg+Enter", "Ctrl+Enter")}</kbd> {tr("im neuen Tab", "in new tab")} · <kbd>Esc</kbd>{" "}
        {tr("schließen", "close")}
      </p>
    </Dialog>
  );
}
