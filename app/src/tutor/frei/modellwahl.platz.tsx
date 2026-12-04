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
  aufwaende: string[];
}

export const modellwahlApi = {
  lies: () => invoke<FreiWahl>("tutor_frei_wahl"),
  setze: (m: FreiModell, aufwand: string) =>
    invoke<void>("tutor_frei_waehlen", { verbindung: m.verbindung, modell: m.modell, aufwand }),
  setzeVorbereiten: (m: FreiModell) =>
    invoke<void>("tutor_vorbereiten_waehlen", { verbindung: m.verbindung, modell: m.modell }),
};

const schluessel = (m: FreiModell) => `${m.verbindung}\n${m.modell}`;

/**
 * The gear of the tutor window (0.7, K8; split in 0.8, S2): conversation (fast) and preparation
 * (strong) models, and the effort, across every brain connection (subscription and API). Read anew
 * each time the gear opens, so a change under Einstellungen › Verbindungen shows.
 */
export function Modellwahl() {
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
    } catch (e) {
      setFehler(String(e));
    }
  };
  const setzeVorbereiten = async (m: FreiModell | undefined) => {
    if (!m) return;
    try {
      await modellwahlApi.setzeVorbereiten(m);
      setWahl({ ...wahl, vorbereiten: m });
      setFehler(null);
    } catch (e) {
      setFehler(String(e));
    }
  };
  const finde = (wert: string) => wahl.modelle.find((m) => schluessel(m) === wert);
  return (
    <>
      <label className="tempo-regler gedaempft">
        Gespräch
        <select
          value={wahl.gewaehlt ? schluessel(wahl.gewaehlt) : ""}
          onChange={(e) => void setze(finde(e.target.value), wahl.aufwand)}
        >
          {!wahl.gewaehlt && (
            <option value="" disabled>
              Keine Verbindung gewählt
            </option>
          )}
          {wahl.modelle.map((m) => (
            <option key={schluessel(m)} value={schluessel(m)}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <label className="tempo-regler gedaempft">
        Vorbereiten
        <select
          value={wahl.vorbereiten ? schluessel(wahl.vorbereiten) : ""}
          onChange={(e) => void setzeVorbereiten(finde(e.target.value))}
        >
          {!wahl.vorbereiten && (
            <option value="" disabled>
              Keine Verbindung gewählt
            </option>
          )}
          {wahl.modelle.map((m) => (
            <option key={schluessel(m)} value={schluessel(m)}>
              {m.name}
            </option>
          ))}
        </select>
      </label>
      <label className="tempo-regler gedaempft">
        Denkstufe
        <select
          value={wahl.aufwand}
          disabled={!wahl.gewaehlt}
          onChange={(e) => void setze(wahl.gewaehlt ?? undefined, e.target.value)}
        >
          {wahl.aufwaende.map((a) => (
            <option key={a} value={a}>
              {AUFWAND_TEXT[a] ?? a}
            </option>
          ))}
        </select>
      </label>
      {fehler && (
        <p className="klein gedaempft" role="alert">
          {fehler}
        </p>
      )}
    </>
  );
}

// Before the tempo's neighbours: model and effort come first in the gear (design `ablaeufe/`, Frei).
fuelle("zahnrad", Modellwahl, -1);
