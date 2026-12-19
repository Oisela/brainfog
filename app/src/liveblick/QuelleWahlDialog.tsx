import { Dialog } from "../design/Dialog";
import { useNachVerzoegerung } from "../sync/SyncPopover";
import type { Quelle, QuelleInfo } from "./api";
import "./liveblick.css";

export const QUELLEN_TEXT: Record<Quelle, { name: string; text: string }> = {
  fenster: { name: "App-Fenster", text: "Nur das gewählte Fenster, alle anderen bleiben unsichtbar" },
  bereich: { name: "Bildschirm-Ausschnitt", text: "Einen Rahmen auf dem Bildschirm ziehen" },
  blatt: { name: "Brainfog-Schreibblatt", text: "Mit dem Stift direkt in Brainfog schreiben" },
  boox: { name: "Boox-Ordner", text: "Neue Bildschirmfotos aus dem Handschrift-Ordner" },
};

interface Props {
  /** The sources from the backend; `null` while they are asked for. */
  quellen: QuelleInfo[] | null;
  /** Optional saved default source shown with a subtle label. */
  standardQuelle?: Quelle | null;
  /** A start that failed (e.g. screen sharing refused); the dialog stays open with a way out. */
  fehler?: string | null;
  onWaehlen: (quelle: Quelle) => void;
  onSchliessen: () => void;
}

/** Start of the live view: exactly one source the tutor watches. */
export function QuelleWahlDialog({ quellen, standardQuelle = null, fehler, onWaehlen, onSchliessen }: Props) {
  const ladenSichtbar = useNachVerzoegerung(quellen === null);
  return (
    <Dialog aria-labelledby="liveblick-wahl-titel" onSchliessen={onSchliessen} portal>
      <div className="liveblick-wahl">
        <h2 id="liveblick-wahl-titel">Was soll der Tutor sehen?</h2>
        <p className="klein gedaempft">Wähle ein Fenster, einen Bereich oder das Schreibblatt.</p>
        {fehler && (
          <div className="liveblick-fehler">
            <p className="fehler" role="alert">
              {fehler}
            </p>
            <button type="button" onClick={() => onWaehlen("blatt")}>
              Schreibblatt nutzen
            </button>
          </div>
        )}
        {quellen === null ? (
          ladenSichtbar && <p className="gedaempft">Sucht Quellen …</p>
        ) : (
          <ul className="liveblick-quellen">
            {quellen.map((q) => (
              <li key={q.quelle}>
                <button type="button" disabled={!q.verfuegbar} onClick={() => onWaehlen(q.quelle)}>
                  <span className="liveblick-quelle-name">
                    {QUELLEN_TEXT[q.quelle].name}
                    {standardQuelle === q.quelle && <span className="klein gedaempft"> · Standard</span>}
                  </span>
                  <span className="klein gedaempft">{q.hinweis ?? QUELLEN_TEXT[q.quelle].text}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <p className="liveblick-knoepfe">
          <button type="button" onClick={onSchliessen}>
            Abbrechen
          </button>
        </p>
      </div>
    </Dialog>
  );
}
