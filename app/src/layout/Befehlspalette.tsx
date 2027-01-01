import { Fragment, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Dialog, obersterDialog } from "../design/Dialog";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { lokalisiereTaste } from "../tastatur/TastaturHilfe";
import {
  befehlTitel,
  gruppenTitel,
  sucheBefehle,
  type BefehlEintrag,
} from "./befehlspalette.logik";
import { aktionFuer, istImeKomposition } from "./tastatur";
import "./befehlspalette.css";

export interface BefehlspaletteProps {
  offen: boolean;
  befehle: readonly BefehlEintrag[];
  onAusfuehren: (befehl: BefehlEintrag) => void;
  onSchliessen: () => void;
  fallbackFokus?: () => HTMLElement | null;
}

/** Global quick-launch command palette (Strg+K / Cmd+K). */
export function Befehlspalette({
  offen,
  befehle,
  onAusfuehren,
  onSchliessen,
  fallbackFokus,
}: BefehlspaletteProps) {
  if (!offen) return null;
  return (
    <BefehlspaletteInhalt
      befehle={befehle}
      onAusfuehren={onAusfuehren}
      onSchliessen={onSchliessen}
      fallbackFokus={fallbackFokus}
    />
  );
}

function BefehlspaletteInhalt({
  befehle,
  onAusfuehren,
  onSchliessen,
  fallbackFokus,
}: Omit<BefehlspaletteProps, "offen">) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [suche, setSuche] = useState("");
  const [wahl, setWahl] = useState(0);
  const dialogRef = useRef<HTMLDivElement>(null);
  const eingabeRef = useRef<HTMLInputElement>(null);
  const aktivRef = useRef<HTMLLIElement | null>(null);
  const listeId = useId();

  const treffer = useMemo(() => sucheBefehle(befehle, suche, sprache), [befehle, suche, sprache]);
  const anzahl = treffer.length;
  const aktuell = anzahl > 0 ? Math.min(wahl, anzahl - 1) : 0;
  const sucht = suche.trim() !== "";

  useEffect(() => {
    aktivRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [aktuell, anzahl]);

  // Toggle closed on Ctrl+K / Cmd+K while this dialog is topmost.
  useEffect(() => {
    function onKey(e: KeyboardEvent | globalThis.KeyboardEvent) {
      if (e.defaultPrevented || e.repeat || istImeKomposition(e)) return;
      if (obersterDialog() !== dialogRef.current) return;
      if (aktionFuer(e)?.art === "befehlspalette") {
        e.preventDefault();
        onSchliessen();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onSchliessen]);

  function ausfuehren(befehl: BefehlEintrag) {
    onSchliessen();
    onAusfuehren(befehl);
  }

  function onTaste(e: KeyboardEvent<HTMLInputElement>) {
    if (istImeKomposition(e)) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (anzahl === 0) return;
      setWahl((aktuell + (e.key === "ArrowDown" ? 1 : anzahl - 1)) % anzahl);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const eintrag = treffer[aktuell];
      if (eintrag) ausfuehren(eintrag);
    }
  }

  const optionId = (i: number) => `${listeId}-${i}`;

  return (
    <Dialog
      ref={dialogRef}
      schleier
      schleierKlasse="befehlspalette-schleier"
      className="befehlspalette"
      label={t("Befehlspalette", "Command palette")}
      data-testid="befehlspalette"
      fokusAuf={eingabeRef}
      fallbackFokus={fallbackFokus}
      onSchliessen={onSchliessen}
      portal
    >
      <input
        ref={eingabeRef}
        autoFocus
        type="search"
        className="befehlspalette-feld"
        role="combobox"
        aria-expanded="true"
        aria-controls={listeId}
        aria-activedescendant={anzahl > 0 ? optionId(aktuell) : undefined}
        aria-autocomplete="list"
        aria-label={t("Befehl suchen", "Search commands")}
        placeholder={t("Ansicht oder Aktion suchen …", "Search views or actions …")}
        data-testid="befehlspalette-feld"
        value={suche}
        onChange={(e) => {
          setSuche(e.target.value);
          setWahl(0);
        }}
        onKeyDown={onTaste}
      />
      {anzahl > 0 ? (
        <ul
          className="befehlspalette-liste"
          id={listeId}
          role="listbox"
          aria-label={t("Befehle", "Commands")}
        >
          {treffer.map((eintrag, i) => {
            const zeigeGruppe = !sucht && (i === 0 || treffer[i - 1].gruppe !== eintrag.gruppe);
            return (
              <Fragment key={eintrag.id}>
                {zeigeGruppe && (
                  <li className="befehlspalette-gruppe" role="presentation">
                    {gruppenTitel(eintrag.gruppe, sprache)}
                  </li>
                )}
                <li
                  ref={i === aktuell ? aktivRef : undefined}
                  id={optionId(i)}
                  className="befehlspalette-eintrag"
                  role="option"
                  aria-selected={i === aktuell}
                  data-testid="befehlspalette-eintrag"
                  data-befehl-id={eintrag.id}
                  onMouseMove={() => setWahl(i)}
                  onClick={() => ausfuehren(eintrag)}
                >
                  <span className="befehlspalette-titel">{befehlTitel(eintrag, sprache)}</span>
                  {sucht && (
                    <span className="befehlspalette-gruppe-etikett">
                      {gruppenTitel(eintrag.gruppe, sprache)}
                    </span>
                  )}
                  {eintrag.kuerzel && (
                    <kbd className="befehlspalette-kuerzel">
                      {lokalisiereTaste(eintrag.kuerzel, sprache)}
                    </kbd>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ul>
      ) : (
        <p className="klein gedaempft befehlspalette-leer" data-testid="befehlspalette-leer">
          {t("Kein passender Befehl gefunden.", "No matching command found.")}
        </p>
      )}
      <p className="befehlspalette-fuss klein gedaempft">
        <kbd>↑</kbd>
        <kbd>↓</kbd> {t("wählen", "select")} · <kbd>Enter</kbd> {t("ausführen", "run")} ·{" "}
        <kbd>Esc</kbd> {t("schließen", "close")}
      </p>
    </Dialog>
  );
}
