import { useEffect, useMemo, useRef, useState } from "react";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { ablageVon, baue, ziele } from "./baum";
import { useNotizBestand } from "./bestand";
import { Zeichen } from "./Zeichen";

interface Props {
  /** A conflict is open: the note must not go to the bin behind the question. */
  konflikt: boolean;
  quelltext: boolean;
  onQuelltext: (an: boolean) => void;
  /** The finished page only, with images and tables as in a lesson. */
  lesen: boolean;
  onLesen: (an: boolean) => void;
  /** Asks where to: the page shows `NotizVerschieben`. */
  onUmbenennen: () => void;
  onVerschieben: () => void;
  onSuche: () => void;
  onAlle: () => void;
  onLoeschen: () => void;
}

/**
 * The three dots in the tab row: the rare actions of the open note, so the row itself stays
 * quiet (entwuerfe/gesamt, Notizen). Arrow keys walk the items, Esc closes and returns the focus.
 */
export function NotizMenue(props: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { konflikt, quelltext, onQuelltext, lesen, onLesen, onUmbenennen, onVerschieben, onSuche, onAlle, onLoeschen } = props;
  const [offen, setOffen] = useState(false);
  const huelle = useRef<HTMLDivElement>(null);
  const knopf = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!offen) return;
    const punkte = () =>
      Array.from(huelle.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not([disabled])') ?? []);
    punkte()[0]?.focus();

    function onTaste(e: KeyboardEvent) {
      if (e.key === "Escape") {
        e.preventDefault();
        setOffen(false);
        knopf.current?.focus();
      } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        const p = punkte();
        if (p.length === 0) return;
        e.preventDefault();
        const i = p.indexOf(document.activeElement as HTMLElement);
        p[(i + (e.key === "ArrowDown" ? 1 : -1) + p.length) % p.length]?.focus();
      }
    }
    function onKlick(e: MouseEvent) {
      if (!huelle.current?.contains(e.target as Node)) setOffen(false);
    }
    document.addEventListener("keydown", onTaste);
    document.addEventListener("mousedown", onKlick);
    return () => {
      document.removeEventListener("keydown", onTaste);
      document.removeEventListener("mousedown", onKlick);
    };
  }, [offen]);

  /** Closes first: what the item does may move the focus (the title field). */
  const tu = (f: () => void) => () => {
    setOffen(false);
    f();
  };

  return (
    <div className="notiz-mehr-behaelter" ref={huelle}>
      <button
        ref={knopf}
        type="button"
        className="notiz-mehr-knopf"
        aria-label={tr("Mehr zu dieser Notiz", "More for this note")}
        aria-haspopup="menu"
        aria-expanded={offen}
        data-testid="notiz-mehr"
        title={tr("Mehr", "More")}
        onClick={() => setOffen((o) => !o)}
      >
        <Zeichen name="mehr" groesse={20} />
      </button>
      <div className="notiz-mehr-menue" role="menu" aria-label={tr("Mehr zu dieser Notiz", "More for this note")} hidden={!offen}>
        <button type="button" role="menuitem" className="notiz-menue-punkt" onClick={tu(onUmbenennen)}>
          {tr("Umbenennen …", "Rename …")}
        </button>
        <button type="button" role="menuitem" className="notiz-menue-punkt" onClick={tu(onVerschieben)}>
          {tr("Verschieben …", "Move …")}
        </button>
        <button type="button" role="menuitem" className="notiz-menue-punkt" onClick={tu(onSuche)}>
          {tr("Notiz suchen", "Search notes")} <kbd>{tr("Strg O", "Ctrl O")}</kbd>
        </button>
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={quelltext}
          className="notiz-menue-punkt"
          data-testid="notiz-quelltext"
          onClick={tu(() => onQuelltext(!quelltext))}
        >
          {quelltext
            ? tr("Wieder als fertige Seite zeigen", "Show as rendered page again")
            : tr("Ganzen Quelltext zeigen", "Show full source")}
        </button>
        <button
          type="button"
          role="menuitemcheckbox"
          aria-checked={lesen}
          className="notiz-menue-punkt"
          data-testid="notiz-lesen"
          onClick={tu(() => onLesen(!lesen))}
        >
          {lesen ? tr("Zurück zum Schreiben", "Back to writing") : tr("Lesen", "Read")} {lesen && <kbd>Esc</kbd>}
        </button>
        <button type="button" role="menuitem" className="notiz-menue-punkt" onClick={tu(onAlle)}>
          {tr("Alle Notizen", "All notes")}
        </button>
        <div className="notiz-menue-trenner" />
        <button
          type="button"
          role="menuitem"
          className="notiz-menue-punkt gefahr"
          data-testid="notiz-loeschen"
          disabled={konflikt}
          title={tr("Die Datei wandert in den Papierkorb des Vaults.", "The file moves to the vault's Trash.")}
          onClick={tu(onLoeschen)}
        >
          {tr("Löschen", "Delete")}
        </button>
      </div>
    </div>
  );
}

/**
 * Where the note goes, under its title. Nothing moves on choosing: arrow keys change a select at
 * once, so only the button moves the note.
 */
export function NotizVerschieben({
  id,
  onVerschieben,
  onAbbrechen,
}: {
  id: string;
  /** `ablage` as in the tree: a folder below `notizen/`, or a subject's folder still to make. */
  onVerschieben: (ablage: string, wohin: string) => void;
  onAbbrechen: () => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { liste, faecher } = useNotizBestand();
  const [wahl, setWahl] = useState<string | null>(null);
  // The same folders the tree offers, without the one the note is in.
  const hier = liste?.notizen.find((n) => n.id === id);
  const moegliche = useMemo(() => (liste ? ziele(baue(liste, faecher)) : []), [liste, faecher]);
  const orte = hier ? moegliche.filter((o) => o.pfad !== ablageVon(hier.pfad)) : moegliche;
  const ziel = orte.find((o) => o.pfad === wahl);

  return (
    <form
      className="notiz-verschieben klein"
      data-testid="notiz-verschieben"
      onSubmit={(e) => {
        e.preventDefault();
        if (ziel) onVerschieben(ziel.pfad, ziel.titel);
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onAbbrechen();
        }
      }}
    >
      <label>
        <span>{tr("Verschieben nach", "Move to")}</span>
        <select
          autoFocus
          aria-label={tr("Verschieben nach", "Move to")}
          value={wahl === null ? "" : `ziel:${wahl}`}
          onChange={(e) => setWahl(e.target.value ? e.target.value.slice("ziel:".length) : null)}
        >
          <option value="">{tr("Ordner wählen", "Choose folder")}</option>
          {orte.map((o) => (
            <option key={o.pfad} value={`ziel:${o.pfad}`}>
              {o.titel}
            </option>
          ))}
        </select>
      </label>
      <button type="submit" disabled={!ziel}>
        {tr("Verschieben", "Move")}
      </button>
      <button type="button" onClick={onAbbrechen}>
        {tr("Abbrechen", "Cancel")}
      </button>
    </form>
  );
}
