import { invoke } from "@tauri-apps/api/core";
import { useEffect, useState } from "react";
import { fuelle } from "../../design/steckplatz";
import { lies, loesche, schreib } from "../../einstellungen/speicher";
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

/** The model list of every brain connection; shared by the gear and the lesson window (MW1). */
function ModellListe({ wahl, wert, onWahl, name }: { wahl: FreiWahl; wert: FreiModell | null; onWahl: (m: FreiModell | undefined) => void; name: string }) {
  return (
    <select aria-label={name} value={wert ? schluessel(wert) : ""} onChange={(e) => onWahl(wahl.modelle.find((m) => schluessel(m) === e.target.value))}>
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
}

/** The thinking levels; off while no model is chosen. */
function Stufen({ wahl, wert, onWahl, name }: { wahl: FreiWahl; wert: string; onWahl: ((a: string) => void) | null; name: string }) {
  return (
    <select aria-label={name} value={wert} disabled={!onWahl} onChange={(e) => onWahl?.(e.target.value)}>
      {wahl.aufwaende.map((a) => (
        <option key={a} value={a}>
          {AUFWAND_TEXT[a] ?? a}
        </option>
      ))}
    </select>
  );
}

/** Model and thinking level for one preparation (0.8.22, MW1); mirrors `verbindungen.rs::LektionModell`. */
export interface LektionModell {
  verbindung: string;
  modell: string;
  aufwand: string;
}

const VORBEREITUNG_MODELL_KEY = "lern.lektion.vorbereitungsmodell";

function liesVorbereitungsmodell(): LektionModell | null {
  const roh = lies(VORBEREITUNG_MODELL_KEY);
  if (!roh) return null;
  try {
    const x = JSON.parse(roh) as Partial<LektionModell> | null;
    if (x && typeof x.verbindung === "string" && typeof x.modell === "string" && typeof x.aufwand === "string") {
      return { verbindung: x.verbindung, modell: x.modell, aufwand: x.aufwand };
    }
  } catch {
    // Ignore corrupt local setting and fall back to the gear default.
  }
  return null;
}

function merkeVorbereitungsmodell(m: LektionModell): void {
  schreib(VORBEREITUNG_MODELL_KEY, JSON.stringify(m));
}

/**
 * The choice of model and thinking level for one lesson (0.8.22, MW1; UI2017): remembers the
 * chosen preparation model locally and restores it on next open while still available, falling
 * back to the preparation default of the gear.
 */
export function LektionModellwahl({ wert, onWahl, was = "Lektion" }: { wert: LektionModell | null; onWahl: (w: LektionModell) => void; was?: "Lektion" | "Übung" }) {
  const [wahl, setWahl] = useState<FreiWahl | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  useEffect(() => {
    let aus = false;
    modellwahlApi.lies().then(
      (w) => {
        if (aus) return;
        setWahl(w);
        if (!wert && w) {
          const gemerkt = liesVorbereitungsmodell();
          const gueltig = gemerkt && w.modelle?.find((m) => m.verbindung === gemerkt.verbindung && m.modell === gemerkt.modell);
          if (gueltig) {
            const aufwand = w.aufwaende?.includes(gemerkt.aufwand) ? gemerkt.aufwand : w.vorbereiten_aufwand;
            onWahl({ verbindung: gueltig.verbindung, modell: gueltig.modell, aufwand });
          } else if (w.vorbereiten) {
            onWahl({ verbindung: w.vorbereiten.verbindung, modell: w.vorbereiten.modell, aufwand: w.vorbereiten_aufwand });
          }
        }
      },
      (e) => aus || setFehler(String(e)),
    );
    return () => {
      aus = true;
    };
  }, []);
  if (!wahl?.modelle) return fehler ? <p className="klein gedaempft" role="alert">{fehler}</p> : null;
  const modell = (wert && wahl.modelle.find((m) => m.verbindung === wert.verbindung && m.modell === wert.modell)) ?? null;
  const aufwand = wert?.aufwand ?? wahl.vorbereiten_aufwand;
  const hilfe = "Wird als Standard für die Vorbereitung gemerkt. Denkstufe: stärker = gründlicher, langsamer.";
  const waehle = (neu: LektionModell) => {
    merkeVorbereitungsmodell(neu);
    onWahl(neu);
  };
  return (
    <>
      <legend>
        Modell
        <span className="lektion-info" title={hilfe} aria-label={hilfe} tabIndex={0}>
          ⓘ
        </span>
      </legend>
      <div className="lektion-modell-zeile">
        <ModellListe
          wahl={wahl}
          wert={modell}
          onWahl={(m) => m && waehle({ verbindung: m.verbindung, modell: m.modell, aufwand })}
          name={`Modell für diese ${was}`}
        />
        <Stufen
          wahl={wahl}
          wert={aufwand}
          onWahl={modell ? (a) => waehle({ verbindung: modell.verbindung, modell: modell.modell, aufwand: a }) : null}
          name={`Denkstufe für diese ${was}`}
        />
      </div>
    </>
  );
}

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
  if (!wahl?.modelle) return fehler ? <p className="klein gedaempft" role="alert">{fehler}</p> : null;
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
      loesche(VORBEREITUNG_MODELL_KEY);
      setWahl({ ...wahl, vorbereiten: m, vorbereiten_aufwand: aufwand });
      setFehler(null);
      onGeaendert?.();
    } catch (e) {
      setFehler(String(e));
    }
  };
  const modellListe = (wert: FreiModell | null, waehle: (m: FreiModell | undefined) => void, name: string) => (
    <ModellListe wahl={wahl} wert={wert} onWahl={waehle} name={name} />
  );
  const stufen = (wert: string, waehle: ((a: string) => void) | null, name: string) => (
    <Stufen wahl={wahl} wert={wert} onWahl={waehle} name={name} />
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
