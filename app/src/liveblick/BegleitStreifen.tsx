import { useState, type FormEvent } from "react";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { useNachVerzoegerung } from "../sync/SyncPopover";
import { TutorAntwort } from "../tutor/TutorAntwort";
import type { LiveStatus, Modus, Quelle } from "./api";
import "./liveblick.css";

function statusFuer(sprache: AppSprache, s: LiveStatus): { wort: string; klasse: string } {
  switch (s) {
    case "still":
      return { wort: uebersetze(sprache, "Aktiv", "Active"), klasse: "status-laeuft" };
    case "schreibt":
      return { wort: uebersetze(sprache, "Schreibt …", "Writing …"), klasse: "status-laeuft" };
    case "neu_bereit":
      return { wort: uebersetze(sprache, "Neu bereit", "Update ready"), klasse: "status-geloest" };
    case "pause":
      return { wort: uebersetze(sprache, "Pausiert", "Paused"), klasse: "status-hilfe" };
  }
}

interface Props {
  /** The watched source; `null` is the empty state. */
  quelle: Quelle | null;
  /** What the badge says, e.g. „Xournal++“ or „Schreibblatt“. */
  quelleTitel: string;
  /** A calm sentence while something runs (shown only after 200 ms). */
  laden?: string | null;
  /** A German sentence; the strip then offers „Erneut prüfen“ and „Schreibblatt nutzen“. */
  fehler?: string | null;
  eingeklappt: boolean;
  modus: Modus;
  status: LiveStatus;
  vorlesenAn: boolean;
  pausiert: boolean;
  mikroAn: boolean;
  vertikalDrehen: boolean;
  /** The tutor's last answer (1–4 lines). */
  antwort: string | null;
  /** Exactly the crop that goes to the tutor. */
  vorschauUrl: string | null;
  onEinklappen: (eingeklappt: boolean) => void;
  onModus: (modus: Modus) => void;
  onSchau: () => void;
  onMikroToggle: () => void;
  onVorlesen: (an: boolean) => void;
  onPause: (pausiert: boolean) => void;
  onVertikalDrehen: (an: boolean) => void;
  onAufWhiteboard: () => void;
  onFrage: (text: string) => void;
  onQuelleWaehlen: () => void;
  onSchreibblatt: () => void;
  onErneut?: () => void;
  onLoesen?: () => void;
  onBeenden: () => void;
}

/** The compact tutor strip beside the writing app: watch one source, look on demand, answer briefly. */
export function BegleitStreifen(p: Props) {
  const [sprache] = useAppSprache();
  const [vorschauOffen, setVorschauOffen] = useState(false);
  const [frage, setFrage] = useState("");
  const ladenSichtbar = useNachVerzoegerung(!!p.laden);
  const pausiert = p.pausiert || p.status === "pause";
  const status = p.fehler
    ? { wort: uebersetze(sprache, "Gestört", "Error"), klasse: "status-fehler" }
    : pausiert
      ? statusFuer(sprache, "pause")
      : statusFuer(sprache, p.status);
  const sieht = !pausiert && !p.fehler;
  const liveBlickLabel = uebersetze(sprache, "Live-Blick", "Live View");

  if (!p.quelle) {
    return (
      <section className="liveblick-streifen" aria-label={liveBlickLabel}>
        <p className="gedaempft">{uebersetze(sprache, "Keine Live-Quelle aktiv", "No live source active")}</p>
        <button type="button" className="primaer" onClick={p.onQuelleWaehlen}>
          {uebersetze(sprache, "Quelle wählen", "Choose source")}
        </button>
      </section>
    );
  }

  const badgeText = `${sieht ? uebersetze(sprache, "Sieht", "Watching") : uebersetze(sprache, "Quelle", "Source")}: ${p.quelleTitel}`;
  const kopf = (
    <div className="liveblick-kopf">
      <span className={sieht ? "chip liveblick-badge aktiv" : "chip liveblick-badge"} title={badgeText}>
        {badgeText}
      </span>
      <button
        type="button"
        className="liveblick-symbol"
        aria-label={uebersetze(sprache, "Quelle wechseln", "Switch source")}
        onClick={p.onQuelleWaehlen}
      >
        <SymbolBild name="seitenwechsel" />
      </button>
      <span className={`status ${status.klasse}`}>{status.wort}</span>
      <button
        type="button"
        className="liveblick-symbol"
        aria-label={uebersetze(sprache, "Mikrofon", "Microphone")}
        aria-pressed={p.mikroAn}
        onClick={p.onMikroToggle}
      >
        <SymbolBild name="mikrofon" />
      </button>
      <button
        type="button"
        className="liveblick-symbol"
        aria-label={p.eingeklappt ? uebersetze(sprache, "Ausklappen", "Expand") : uebersetze(sprache, "Einklappen", "Collapse")}
        onClick={() => p.onEinklappen(!p.eingeklappt)}
      >
        <SymbolBild name={p.eingeklappt ? "ausklappen" : "einklappen"} />
      </button>
    </div>
  );

  if (p.eingeklappt) {
    return (
      <section className="liveblick-streifen eingeklappt" aria-label={liveBlickLabel}>
        {kopf}
        <button type="button" className="primaer" disabled={pausiert} onClick={p.onSchau}>
          {uebersetze(sprache, "Jetzt schauen", "Look now")}
        </button>
      </section>
    );
  }

  function fragen(e: FormEvent) {
    e.preventDefault();
    if (!frage.trim()) return;
    p.onFrage(frage.trim());
    setFrage("");
  }

  return (
    <section className="liveblick-streifen" aria-label={liveBlickLabel}>
      {kopf}
      {p.fehler ? (
        <div className="liveblick-fehler">
          <p className="fehler" role="alert">
            {p.fehler}
          </p>
          {p.onErneut && (
            <button type="button" onClick={p.onErneut}>
              {uebersetze(sprache, "Erneut prüfen", "Check again")}
            </button>
          )}
          <button type="button" onClick={p.onSchreibblatt}>
            {uebersetze(sprache, "Schreibblatt nutzen", "Use writing pad")}
          </button>
          <button type="button" className="verweis" onClick={p.onQuelleWaehlen}>
            {uebersetze(sprache, "Neue Quelle wählen", "Choose new source")}
          </button>
        </div>
      ) : (
        <>
          <div className="auswahl" role="group" aria-label={uebersetze(sprache, "Modus", "Mode")}>
            <button type="button" aria-pressed={p.modus === "zuruf"} onClick={() => p.onModus("zuruf")}>
              {uebersetze(sprache, "Auf Zuruf", "On demand")}
            </button>
            <button type="button" aria-pressed={p.modus === "aufmerksam"} onClick={() => p.onModus("aufmerksam")}>
              {uebersetze(sprache, "Aufmerksam", "Attentive")}
            </button>
          </div>
          <div className="liveblick-zeile">
            <button type="button" className="primaer" disabled={pausiert} onClick={p.onSchau}>
              {uebersetze(sprache, "Jetzt schauen", "Look now")}
            </button>
            <button type="button" aria-pressed={pausiert} onClick={() => p.onPause(!pausiert)}>
              <SymbolBild name="pause" /> {pausiert ? uebersetze(sprache, "Fortsetzen", "Resume") : uebersetze(sprache, "Pause", "Pause")}
            </button>
            <Schalter an={p.vorlesenAn} onWechsel={p.onVorlesen}>
              {uebersetze(sprache, "Vorlesen", "Read aloud")}
            </Schalter>
          </div>
          {ladenSichtbar && <p className="gedaempft">{p.laden}</p>}
          <div className="liveblick-zeile">
            <button type="button" aria-expanded={vorschauOffen} onClick={() => setVorschauOffen((v) => !v)}>
              <SymbolBild name="zeigen" /> {uebersetze(sprache, "Was sieht er?", "What does it see?")}
            </button>
            <button type="button" disabled={!p.vorschauUrl} onClick={p.onAufWhiteboard}>
              {uebersetze(sprache, "Aufs Whiteboard übernehmen", "Copy to whiteboard")}
            </button>
          </div>
          {vorschauOffen && (
            <div className="liveblick-vorschau">
              {p.vorschauUrl ? (
                <img
                  src={p.vorschauUrl}
                  alt={uebersetze(sprache, "Ausschnitt, den der Tutor sieht", "Area seen by the tutor")}
                />
              ) : (
                <p className="klein gedaempft">
                  {uebersetze(sprache, "Noch kein Blick. Drück „Jetzt schauen“.", "No snapshot yet. Press “Look now”.")}
                </p>
              )}
              <Schalter an={p.vertikalDrehen} onWechsel={p.onVertikalDrehen}>
                {uebersetze(sprache, "Vertikal drehen", "Flip vertically")}
              </Schalter>
            </div>
          )}
          {p.antwort && (
            <div className="liveblick-antwort">
              <TutorAntwort text={p.antwort} />
            </div>
          )}
          <form className="liveblick-zeile" onSubmit={fragen}>
            <input
              type="text"
              aria-label={uebersetze(sprache, "Rückfrage an den Tutor", "Follow-up question for the tutor")}
              placeholder={uebersetze(sprache, "Kurz nachfragen …", "Ask a quick question …")}
              value={frage}
              onChange={(e) => setFrage(e.target.value)}
            />
            <button type="submit" disabled={!frage.trim()}>
              {uebersetze(sprache, "Fragen", "Ask")}
            </button>
          </form>
        </>
      )}
      <p className="liveblick-knoepfe">
        {p.onLoesen && (
          <button type="button" onClick={p.onLoesen}>
            <SymbolBild name="oeffnen" /> {uebersetze(sprache, "Eigenes Fenster", "Pop out window")}
          </button>
        )}
        <button type="button" className="gefahr" onClick={p.onBeenden}>
          <SymbolBild name="schliessen" /> {uebersetze(sprache, "Beenden", "End")}
        </button>
      </p>
    </section>
  );
}
