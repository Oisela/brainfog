import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { fuelle } from "../../design/steckplatz";
import { AUFWAND_TEXT } from "../gefuehrt/aufwand";
import { freiSteuerung } from "./steuerung";

/** Mirrors `verbindungen.rs::FreiModell`: a model on a connection, "Claude Opus 5.5 · Claude-Abo". */
export interface FreiModell {
  verbindung: string;
  modell: string;
  name: string;
}

/** Mirrors `verbindungen.rs::FreiWahl`. */
export interface FreiWahl {
  modelle: FreiModell[];
  gewaehlt: FreiModell | null;
  vorbereiten: FreiModell | null;
  aufwand: string;
  /** The thinking level for preparing, its own since 0.8.18. */
  vorbereiten_aufwand: string;
  aufwaende: string[];
}

export const modellwahlApi = {
  lies: () => invoke<FreiWahl>("tutor_frei_wahl"),
  setze: (m: FreiModell, aufwand: string) =>
    invoke<void>("tutor_frei_waehlen", { verbindung: m.verbindung, modell: m.modell, aufwand }),
  setzeVorbereiten: (m: FreiModell, aufwand: string) =>
    invoke<void>("tutor_vorbereiten_waehlen", { verbindung: m.verbindung, modell: m.modell, aufwand }),
};

const schluessel = (m: FreiModell) => `${m.verbindung}\n${m.modell}`;

/**
 * The gear of the tutor window (0.7, K8; split in 0.8, S2): conversation (fast) and preparation
 * (strong) models, and the effort, across every brain connection (subscription and API). Read anew
 * each time the gear opens, so a change under Einstellungen › Verbindungen shows. Settings
 * › Verbindungen shows the same choice (0.8.22, MR1) and passes `onGeaendert` to read again.
 */
export function Modellwahl({ onGeaendert }: { onGeaendert?: () => void } = {}) {
  const [wahl, setWahl] = useState<FreiWahl | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    let aus = false;
    modellwahlApi.lies().then(
      (w) => aus || setWahl(w),
      (e) => aus || setFehler(String(e)),
    );
    return () => {
      aus = true;
    };
  }, []);
  if (!wahl) return fehler ? <p className="klein gedaempft" role="alert">{fehler}</p> : null;
  const setze = async (m: FreiModell | undefined, aufwand: string) => {
    if (!m) return;
    try {
      await modellwahlApi.setze(m, aufwand);
      setWahl({ ...wahl, gewaehlt: m, aufwand });
      setFehler(null);
      // The line of the bar names the connection and model it runs on.
      void freiSteuerung.lade();
      onGeaendert?.();
    } catch (e) {
      setFehler(String(e));
    }
  };
  const setzeVorbereiten = async (m: FreiModell | undefined, aufwand: string) => {
    if (!m) return;
    try {
      await modellwahlApi.setzeVorbereiten(m, aufwand);
      setWahl({ ...wahl, vorbereiten: m, vorbereiten_aufwand: aufwand });
      setFehler(null);
      onGeaendert?.();
    } catch (e) {
      setFehler(String(e));
    }
  };
  const finde = (wert: string) => wahl.modelle.find((m) => schluessel(m) === wert);
  const modellListe = (wert: FreiModell | null, waehle: (m: FreiModell | undefined) => void, name: string) => (
    <select aria-label={name} value={wert ? schluessel(wert) : ""} onChange={(e) => waehle(finde(e.target.value))}>
      {!wert && (
        <option value="" disabled>
          Keine Verbindung
        </option>
      )}
      {wahl.modelle.map((m) => (
        <option key={schluessel(m)} value={schluessel(m)}>
          {m.name}
        </option>
      ))}
    </select>
  );
  const stufen = (wert: string, waehle: ((a: string) => void) | null, name: string) => (
    <select aria-label={name} value={wert} disabled={!waehle} onChange={(e) => waehle?.(e.target.value)}>
      {wahl.aufwaende.map((a) => (
        <option key={a} value={a}>
          {AUFWAND_TEXT[a] ?? a}
        </option>
      ))}
    </select>
  );
  // One line per job: model, then thinking level (3. 12.).
  return (
    <div className="modellwahl">
      <span className="modellwahl-kopf" />
      <span className="modellwahl-kopf">Modell</span>
      <span className="modellwahl-kopf">Denkstufe</span>
      <span>Gespräch</span>
      {modellListe(wahl.gewaehlt, (m) => void setze(m, wahl.aufwand), "Modell fürs Gespräch")}
      {stufen(wahl.aufwand, wahl.gewaehlt ? (a) => void setze(wahl.gewaehlt ?? undefined, a) : null, "Denkstufe fürs Gespräch")}
      <span>Vorbereitung</span>
      {modellListe(wahl.vorbereiten, (m) => void setzeVorbereiten(m, wahl.vorbereiten_aufwand), "Modell für die Vorbereitung")}
      {stufen(
        wahl.vorbereiten_aufwand,
        wahl.vorbereiten ? (a) => void setzeVorbereiten(wahl.vorbereiten ?? undefined, a) : null,
        "Denkstufe für die Vorbereitung",
      )}
      {fehler && (
        <p className="klein gedaempft modellwahl-fehler" role="alert">
          {fehler}
        </p>
      )}
    </div>
  );
}

// Before the tempo's neighbours: model and effort come first in the gear (design `ablaeufe/`, Frei).
fuelle("zahnrad", () => <Modellwahl />, -1);
