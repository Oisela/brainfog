import type { KeyboardEvent } from "react";
import { Dialog } from "../design/Dialog";
import { leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { useNachVerzoegerung } from "../sync/SyncPopover";
import type { Quelle, QuelleInfo } from "./api";
import "./liveblick.css";

export const QUELLEN_TEXT: Record<Quelle, { name: string; text: string }> = {
  fenster: { name: "App-Fenster", text: "Nur das gewählte Fenster, alle anderen bleiben unsichtbar" },
  bereich: { name: "Bildschirm-Ausschnitt", text: "Einen Rahmen auf dem Bildschirm ziehen" },
  blatt: { name: "Brainfog-Schreibblatt", text: "Mit dem Stift direkt in Brainfog schreiben" },
  boox: { name: "Boox-Ordner", text: "Neue Bildschirmfotos aus dem Handschrift-Ordner" },
};

const QUELLEN_TEXT_EN: Record<Quelle, { name: string; text: string }> = {
  fenster: { name: "App window", text: "Only the chosen window; all others stay hidden" },
  bereich: { name: "Screen region", text: "Draw a frame on the screen" },
  blatt: { name: "Brainfog writing pad", text: "Write with your stylus directly in Brainfog" },
  boox: { name: "Boox folder", text: "New screenshots from the handwriting folder" },
};

export function quellenTextFuer(
  sprache: AppSprache = leseAppSprache(),
): Record<Quelle, { name: string; text: string }> {
  return sprache === "en" ? QUELLEN_TEXT_EN : QUELLEN_TEXT;
}

interface Props {
  /** The sources from the backend; `null` while they are asked for. */
  quellen: QuelleInfo[] | null;
  /** The source being watched right now, when the dialog is opened to switch. */
  aktiveQuelle?: Quelle | null;
  /** Optional saved default source shown with a subtle label. */
  standardQuelle?: Quelle | null;
  /** A start that failed (e.g. screen sharing refused); the dialog stays open with a way out. */
  fehler?: string | null;
  onWaehlen: (quelle: Quelle) => void;
  onSchliessen: () => void;
}

/** Arrow keys, Home and End move over the available sources; Tab and Enter stay native. */
function pfeiltasten(e: KeyboardEvent<HTMLUListElement>) {
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  const knoepfe = [...e.currentTarget.querySelectorAll<HTMLButtonElement>("button:not(:disabled)")];
  const i = knoepfe.indexOf(e.target as HTMLButtonElement);
  const ziel = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: -1 }[e.key];
  if (ziel === undefined) return;
  e.preventDefault();
  // React bubbles portal events on to the tutor bar, which has its own arrow keys.
  e.stopPropagation();
  knoepfe.at(ziel % knoepfe.length)?.focus();
}

/** Start of the live view: exactly one source the tutor watches. */
export function QuelleWahlDialog({ quellen, aktiveQuelle = null, standardQuelle = null, fehler, onWaehlen, onSchliessen }: Props) {
  const [sprache] = useAppSprache();
  const quellenText = quellenTextFuer(sprache);
  const ladenSichtbar = useNachVerzoegerung(quellen === null);
  const verfuegbar = quellen?.filter((q) => q.verfuegbar).map((q) => q.quelle) ?? [];
  const vorgewaehlt = [aktiveQuelle, standardQuelle].find((q) => q && verfuegbar.includes(q)) ?? verfuegbar[0];
  return (
    <Dialog aria-labelledby="liveblick-wahl-titel" onSchliessen={onSchliessen} portal>
      <div className="liveblick-wahl">
        <h2 id="liveblick-wahl-titel">{uebersetze(sprache, "Was soll der Tutor sehen?", "What should the tutor see?")}</h2>
        <p className="klein gedaempft">
          {uebersetze(
            sprache,
            "Wähle ein Fenster, einen Bereich oder das Schreibblatt.",
            "Choose a window, a screen region, or the writing pad.",
          )}
        </p>
        {fehler && (
          <div className="liveblick-fehler">
            <p className="fehler" role="alert">
              {fehler}
            </p>
            <button type="button" onClick={() => onWaehlen("blatt")}>
              {uebersetze(sprache, "Schreibblatt nutzen", "Use writing pad")}
            </button>
          </div>
        )}
        {quellen === null ? (
          ladenSichtbar && <p className="gedaempft">{uebersetze(sprache, "Sucht Quellen …", "Looking for sources …")}</p>
        ) : (
          <ul className="liveblick-quellen" onKeyDown={pfeiltasten}>
            {quellen.map((q) => (
              <li key={q.quelle}>
                <button
                  type="button"
                  autoFocus={q.quelle === vorgewaehlt}
                  aria-current={aktiveQuelle === q.quelle || undefined}
                  disabled={!q.verfuegbar}
                  onClick={() => onWaehlen(q.quelle)}
                >
                  <span className="liveblick-quelle-name">
                    {quellenText[q.quelle].name}
                    {aktiveQuelle === q.quelle && (
                      <span className="chip liveblick-badge aktiv">{uebersetze(sprache, "Aktiv", "Active")}</span>
                    )}
                    {standardQuelle === q.quelle && (
                      <span className="chip">{uebersetze(sprache, "Standard", "Default")}</span>
                    )}
                  </span>
                  <span className="klein gedaempft">{q.hinweis ?? quellenText[q.quelle].text}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="liveblick-knoepfe">
          <button type="button" onClick={onSchliessen}>
            {uebersetze(sprache, "Abbrechen", "Cancel")}
          </button>
        </p>
      </div>
    </Dialog>
  );
}
