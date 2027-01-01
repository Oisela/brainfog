import type { KeyboardEvent, ReactNode } from "react";
import { flushSync } from "react-dom";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { Zeichen } from "./Zeichen";
import "./reiter.css";

interface Props {
  tabs: readonly string[];
  aktiv: string | null;
  titelVon: (id: string) => string;
  onWaehle: (id: string) => void;
  onSchliesse: (id: string) => void;
  status?: ReactNode;
  /** Before the tabs: the button for the folders. */
  links?: ReactNode;
  aktionen?: ReactNode;
}

/**
 * The open notes above the page, as in Obsidian: a click shows one, the cross or the middle
 * button closes it. Arrow keys move between them, Delete closes the one with the focus.
 * On the right it shows the save status and the actions of the page (entwuerfe/gesamt, UI-G-8).
 */
export function TabLeiste({ tabs, aktiv, titelVon, onWaehle, onSchliesse, status, links, aktionen }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  function onTaste(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const zu = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : null;
    if (zu !== null) {
      e.preventDefault();
      const id = tabs[(zu + tabs.length) % tabs.length];
      // The bar sits in the page, which is rebuilt for each tab: render it now, then focus the new one.
      flushSync(() => onWaehle(id));
      const ziel = Array.from(document.querySelectorAll<HTMLElement>('[role="tablist"] [data-tab]')).find(
        (el) => el.dataset.tab === id,
      );
      ziel?.querySelector<HTMLElement>('[role="tab"]')?.focus();
    } else if (e.key === "Delete") {
      e.preventDefault();
      onSchliesse(tabs[i]);
    }
  }

  return (
    <div className="tab-leiste">
      {links && <div className="tab-rand-links">{links}</div>}
      <div className="tabs" role="tablist" aria-label={tr("Offene Notizen", "Open notes")} data-testid="notiz-tabs">
        {tabs.map((id, i) => {
          const titel = titelVon(id);
          const an = id === aktiv;
          return (
            <div
              key={id}
              className="tab"
              data-tab={id}
              data-aktiv={an ? "" : undefined}
              // The middle button closes, as in every browser; on mouse down it would scroll.
              onMouseDown={(e) => {
                if (e.button === 1) e.preventDefault();
              }}
              onAuxClick={(e) => {
                if (e.button === 1) onSchliesse(id);
              }}
            >
              <button
                className="tab-name"
                role="tab"
                aria-selected={an}
                tabIndex={an || (aktiv === null && i === 0) ? 0 : -1}
                title={titel}
                data-testid="notiz-tab"
                onClick={() => onWaehle(id)}
                onKeyDown={(e) => onTaste(e, i)}
              >
                {titel}
              </button>
              <button
                className="tab-zu"
                aria-label={tr(`${titel} schließen`, `Close ${titel}`)}
                title={tr("Schließen", "Close")}
                tabIndex={-1}
                data-testid="notiz-tab-zu"
                onClick={() => onSchliesse(id)}
              >
                <Zeichen name="zu" groesse={14} />
              </button>
            </div>
          );
        })}
      </div>
      {(status || aktionen) && (
        <div className="tab-rand-aktionen">
          {status}
          {aktionen}
        </div>
      )}
    </div>
  );
}
