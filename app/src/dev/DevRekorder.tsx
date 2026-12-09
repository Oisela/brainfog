import { useEffect, useState, useSyncExternalStore, type FormEvent } from "react";
import { chat } from "../brett/chat";
import { sprachAufnahme } from "../sprache/aufnahme";
import { liveModus } from "../sprache/live";
import {
  darfMetaMikroStarten,
  DEV_META_BESITZER,
  devRekorder,
  findeSnapshotFuerFrage,
  istTutorMikroAktiv,
  leseMikrofonLage,
  RUECKKANAL_EVENT,
  type DevFrage,
  type DevRekorder as DevRekorderSteuerung,
  type MikrofonLage,
} from "./rekorder";

export interface DevRekorderProps {
  rekorder?: DevRekorderSteuerung;
  mikroLage?: () => MikrofonLage;
  metaMikroUmschalten?: (onText: (text: string) => void) => Promise<void>;
}

/**
 * DEV-only session recorder & local feedback channel inside the orange Test-Vault bar (DR1).
 */
export function DevRekorder({
  rekorder = devRekorder,
  mikroLage = leseMikrofonLage,
  metaMikroUmschalten = (onText) => sprachAufnahme.umschalte(DEV_META_BESITZER, onText),
}: DevRekorderProps) {
  if (!import.meta.env.DEV) return null;

  const z = useSyncExternalStore(rekorder.abonniere, rekorder.zustand, rekorder.zustand);
  const [kommentarText, setKommentarText] = useState("");
  const [offeneFrage, setOffeneFrage] = useState<DevFrage | null>(null);
  const [, setMikroTick] = useState(0);

  // Re-render when the tutor voice or shared microphone changes, so the mic guard stays live.
  useEffect(() => {
    const neu = () => setMikroTick((n) => n + 1);
    const a = sprachAufnahme.abonniere(neu);
    const b = liveModus.abonniere(neu);
    const c = chat.abonniere(neu);
    const onRueckkanal = () => rekorder.ladeRueckkanal();
    window.addEventListener(RUECKKANAL_EVENT, onRueckkanal);
    return () => {
      a();
      b();
      c();
      window.removeEventListener(RUECKKANAL_EVENT, onRueckkanal);
    };
  }, [rekorder]);

  const lage = mikroLage();
  const tutorAktiv = istTutorMikroAktiv(lage);
  const metaMikro = darfMetaMikroStarten(lage);
  const metaNimmtAuf = lage.aufnahmePhase === "hoert" && lage.aufnahmeBesitzer === DEV_META_BESITZER;
  const laeuft = z.phase === "laeuft";

  const hatRueckkanal = z.rueckkanal.fixes.length > 0 || z.rueckkanal.fragen.length > 0 || z.letztesPaket !== null;
  const vorschau = offeneFrage ? findeSnapshotFuerFrage(offeneFrage, z.snapshots, z.letztesPaket) : null;

  function sendeTextKommentar(e: FormEvent) {
    e.preventDefault();
    const sauber = kommentarText.trim();
    if (!sauber) return;
    setKommentarText("");
    void rekorder.kommentarHinzufuegen(sauber, "text", "meta");
  }

  function starteOderStoppeMetaMikro() {
    if (!metaMikro.erlaubt) return;
    void metaMikroUmschalten((text) => {
      void rekorder.kommentarHinzufuegen(text, "sprache", "meta");
    });
  }

  function allesLoeschen() {
    setOffeneFrage(null);
    rekorder.erledigeUndLoesche();
  }

  return (
    <div className="dev-rekorder" role="region" aria-label="Sitzungsrekorder">
      <div className="dev-gruppe">
        <h4>Sitzungsrekorder</h4>
        {!laeuft ? (
          <button
            type="button"
            className="varianten-knopf"
            data-aktion="start"
            onClick={() => void rekorder.starte()}
            title="Aufzeichnung lokal starten (Event-Snapshots, Tutor-Chat, Logs, Kommentare)"
          >
            ▶ Start
          </button>
        ) : (
          <>
            <button
              type="button"
              className="varianten-knopf"
              data-aktion="senden"
              onClick={() => void rekorder.sende()}
              title="Aktuelles Paket lokal speichern und Aufnahme weiterlaufen lassen"
            >
              ↗ Senden
            </button>
            <button
              type="button"
              className="varianten-knopf"
              data-aktion="stopp"
              onClick={() => void rekorder.stoppe()}
              title="Aufzeichnung beenden und Paket lokal speichern"
            >
              ■ Stopp
            </button>
          </>
        )}
      </div>

      <p className="dev-rekorder-status">
        {laeuft
          ? `● Läuft · ${z.snapshots.length} Snapshots · ${z.kommentare.length} Komm. · ${z.gesendet}× gesendet`
          : z.letztesPaket
            ? `Bereit · Paket #${z.letztesPaket.paketNr} lokal (${z.letztesPaket.snapshots.length} Snapshots)`
            : "Bereit (nur lokal, DEV)"}
      </p>

      <div className="dev-rekorder-kommentar">
        <span className="dev-rekorder-mikro">
          {tutorAktiv ? "Mikro: an Tutor (Meta per Text)" : metaNimmtAuf ? "Mikro: Meta-Kommentar aktiv" : "Mikro: frei für Meta"}
        </span>
        <div className="dev-gruppe">
          <button
            type="button"
            className="varianten-knopf"
            data-aktion="meta-mikro"
            aria-pressed={metaNimmtAuf}
            disabled={!metaMikro.erlaubt}
            title={metaMikro.grund ?? "Sprachkommentar als Meta-Feedback aufnehmen (blockiert nie das Tutor-Mikro)"}
            onClick={starteOderStoppeMetaMikro}
          >
            {metaNimmtAuf ? "■ Meta stoppen" : "🎤 Meta-Kommentar"}
          </button>
        </div>
        <form className="dev-kommentar-form" onSubmit={sendeTextKommentar}>
          <input
            type="text"
            className="dev-kommentar-eingabe"
            data-feld="kommentar"
            value={kommentarText}
            onChange={(e) => setKommentarText(e.target.value)}
            placeholder="Meta-Kommentar…"
            aria-label="Meta-Kommentar"
          />
          <button type="submit" className="varianten-knopf" title="Kommentar mit Zeitstempel und Snapshot merken">
            +
          </button>
        </form>
      </div>

      {z.meldung && (
        <p className="dev-rekorder-meldung" role="status">
          {z.meldung}
        </p>
      )}

      {hatRueckkanal && (
        <div className="dev-rueckkanal">
          <h4>Rückkanal</h4>
          {z.rueckkanal.fixes.length > 0 && (
            <ul className="dev-liste" aria-label="Fixes">
              {z.rueckkanal.fixes.map((fix) => (
                <li key={fix.id} className="dev-fix-zeile">
                  <strong>Fix:</strong> {fix.titel}
                  {fix.beschreibung ? ` – ${fix.beschreibung}` : ""}
                </li>
              ))}
            </ul>
          )}

          {z.rueckkanal.fragen.length > 0 && (
            <ul className="dev-liste" aria-label="Fragen">
              {z.rueckkanal.fragen.map((frage) => (
                <li key={frage.id}>
                  <button
                    type="button"
                    className="varianten-knopf dev-frage-knopf"
                    data-frage-id={frage.id}
                    onClick={() => setOffeneFrage(frage)}
                    title="Zugehörigen Snapshot öffnen"
                  >
                    ? {frage.text}
                  </button>
                </li>
              ))}
            </ul>
          )}

          <button
            type="button"
            className="varianten-knopf"
            data-aktion="loeschen"
            onClick={allesLoeschen}
            title="Lokales Aufzeichnungspaket und Rückkanal vollständig löschen"
          >
            Erledigt / Löschen
          </button>
        </div>
      )}

      {offeneFrage && vorschau && (
        <div className="dev-vorschau" role="dialog" aria-label="Snapshot zur Frage">
          <div className="dev-vorschau-kopf">
            <strong>Frage</strong>
            <button type="button" className="varianten-knopf" onClick={() => setOffeneFrage(null)}>
              Schließen
            </button>
          </div>
          <p className="dev-vorschau-text">{offeneFrage.text}</p>
          {vorschau.snapshot && (
            <p className="dev-vorschau-meta">
              {vorschau.snapshot.zeit} · {vorschau.snapshot.ausloeser} · {vorschau.snapshot.ansicht}
            </p>
          )}
          {vorschau.bildUrl ? (
            <img className="dev-vorschau-bild" src={vorschau.bildUrl} alt={`Snapshot zu: ${offeneFrage.text}`} />
          ) : (
            <p className="dev-vorschau-meta">Kein Bild für diesen Snapshot vorhanden.</p>
          )}
        </div>
      )}
    </div>
  );
}
