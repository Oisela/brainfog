import { useState, type FormEvent } from "react";
import { Schalter } from "../design/Schalter";
import { SymbolBild } from "../design/SymbolBild";
import { useNachVerzoegerung } from "../sync/SyncPopover";
import { TutorAntwort } from "../tutor/TutorAntwort";
import type { LiveStatus, Modus, Quelle } from "./api";
import "./liveblick.css";

const STATUS: Record<LiveStatus, { wort: string; klasse: string }> = {
  still: { wort: "Aktiv", klasse: "status-laeuft" },
  schreibt: { wort: "Schreibt …", klasse: "status-laeuft" },
  neu_bereit: { wort: "Neu bereit", klasse: "status-geloest" },
  pause: { wort: "Pausiert", klasse: "status-hilfe" },
};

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
  const [vorschauOffen, setVorschauOffen] = useState(false);
  const [frage, setFrage] = useState("");
  const ladenSichtbar = useNachVerzoegerung(!!p.laden);
  const pausiert = p.pausiert || p.status === "pause";
  const status = p.fehler ? { wort: "Gestört", klasse: "status-fehler" } : pausiert ? STATUS.pause : STATUS[p.status];
  const sieht = !pausiert && !p.fehler;

  if (!p.quelle) {
    return (
      <section className="liveblick-streifen" aria-label="Live-Blick">
        <p className="gedaempft">Keine Live-Quelle aktiv</p>
        <button type="button" className="primaer" onClick={p.onQuelleWaehlen}>
          Quelle wählen
        </button>
      </section>
    );
  }

  const badgeText = `${sieht ? "Sieht" : "Quelle"}: ${p.quelleTitel}`;
  const kopf = (
    <div className="liveblick-kopf">
      <span className={sieht ? "chip liveblick-badge aktiv" : "chip liveblick-badge"} title={badgeText}>
        {badgeText}
      </span>
      <button type="button" className="liveblick-symbol" aria-label="Quelle wechseln" onClick={p.onQuelleWaehlen}>
        <SymbolBild name="seitenwechsel" />
      </button>
      <span className={`status ${status.klasse}`}>{status.wort}</span>
      <button type="button" className="liveblick-symbol" aria-label="Mikrofon" aria-pressed={p.mikroAn} onClick={p.onMikroToggle}>
        <SymbolBild name="mikrofon" />
      </button>
      <button
        type="button"
        className="liveblick-symbol"
        aria-label={p.eingeklappt ? "Ausklappen" : "Einklappen"}
        onClick={() => p.onEinklappen(!p.eingeklappt)}
      >
        <SymbolBild name={p.eingeklappt ? "ausklappen" : "einklappen"} />
      </button>
    </div>
  );

  if (p.eingeklappt) {
    return (
      <section className="liveblick-streifen eingeklappt" aria-label="Live-Blick">
        {kopf}
        <button type="button" className="primaer" disabled={pausiert} onClick={p.onSchau}>
          Jetzt schauen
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
    <section className="liveblick-streifen" aria-label="Live-Blick">
      {kopf}
      {p.fehler ? (
        <div className="liveblick-fehler">
          <p className="fehler" role="alert">
            {p.fehler}
          </p>
          {p.onErneut && (
            <button type="button" onClick={p.onErneut}>
              Erneut prüfen
            </button>
          )}
          <button type="button" onClick={p.onSchreibblatt}>
            Schreibblatt nutzen
          </button>
          <button type="button" className="verweis" onClick={p.onQuelleWaehlen}>
            Neue Quelle wählen
          </button>
        </div>
      ) : (
        <>
          <div className="auswahl" role="group" aria-label="Modus">
            <button type="button" aria-pressed={p.modus === "zuruf"} onClick={() => p.onModus("zuruf")}>
              Auf Zuruf
            </button>
            <button type="button" aria-pressed={p.modus === "aufmerksam"} onClick={() => p.onModus("aufmerksam")}>
              Aufmerksam
            </button>
          </div>
          <div className="liveblick-zeile">
            <button type="button" className="primaer" disabled={pausiert} onClick={p.onSchau}>
              Jetzt schauen
            </button>
            <button type="button" aria-pressed={pausiert} onClick={() => p.onPause(!pausiert)}>
              <SymbolBild name="pause" /> {pausiert ? "Fortsetzen" : "Pause"}
            </button>
            <Schalter an={p.vorlesenAn} onWechsel={p.onVorlesen}>
              Vorlesen
            </Schalter>
          </div>
          {ladenSichtbar && <p className="gedaempft">{p.laden}</p>}
          <div className="liveblick-zeile">
            <button type="button" aria-expanded={vorschauOffen} onClick={() => setVorschauOffen((v) => !v)}>
              <SymbolBild name="zeigen" /> Was sieht er?
            </button>
            <button type="button" disabled={!p.vorschauUrl} onClick={p.onAufWhiteboard}>
              Aufs Whiteboard übernehmen
            </button>
          </div>
          {vorschauOffen && (
            <div className="liveblick-vorschau">
              {p.vorschauUrl ? (
                <img src={p.vorschauUrl} alt="Ausschnitt, den der Tutor sieht" />
              ) : (
                <p className="klein gedaempft">Noch kein Blick. Drück „Jetzt schauen“.</p>
              )}
              <Schalter an={p.vertikalDrehen} onWechsel={p.onVertikalDrehen}>
                Vertikal drehen
              </Schalter>
            </div>
          )}
          {p.antwort && (
            <div className="liveblick-antwort">
              <TutorAntwort text={p.antwort} />
            </div>
          )}
          <form className="liveblick-zeile" onSubmit={fragen}>
            <input type="text" aria-label="Rückfrage an den Tutor" placeholder="Kurz nachfragen …" value={frage} onChange={(e) => setFrage(e.target.value)} />
            <button type="submit" disabled={!frage.trim()}>
              Fragen
            </button>
          </form>
        </>
      )}
      <p className="liveblick-knoepfe">
        {p.onLoesen && (
          <button type="button" onClick={p.onLoesen}>
            <SymbolBild name="oeffnen" /> Eigenes Fenster
          </button>
        )}
        <button type="button" className="gefahr" onClick={p.onBeenden}>
          <SymbolBild name="schliessen" /> Beenden
        </button>
      </p>
    </section>
  );
}
