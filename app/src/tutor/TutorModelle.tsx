import { useEffect, useState } from "react";
import { GespeichertMarke, useGespeichert } from "../einstellungen/gespeichert";
import { Zeile } from "../einstellungen/Zeile";
import { gemerkterGespraechsweg } from "../sprache/live";
import { freiSteuerung } from "./frei/steuerung";
import { AUFWAENDE, AUFWAND_AUTO, AUFWAND_TEXT, FREI_AUFWAENDE, STANDARD_AUFWAND } from "./gefuehrt/aufwand";
import {
  openrouterAuswahl,
  tauriVerbindungenApi,
  VERBINDUNGEN_GEAENDERT,
  type Verbindungen,
  type VerbindungenApi,
  type VerbindungenStand,
} from "./verbindungen";

/**
 * Settings › Tutor: default model and effort for free conversation and lesson preparation.
 * Stored in the same `verbindungen.json` the tutor panel reads and updates.
 */
export function TutorModelle({
  api = tauriVerbindungenApi,
  onVerbindungen,
  onLiveModus,
}: {
  api?: Pick<VerbindungenApi, "lesen" | "speichern">;
  onVerbindungen?: () => void;
  onLiveModus?: () => void;
}) {
  const [stand, setStand] = useState<VerbindungenStand | null>(null);
  // Gemini Live replaces only the spoken conversation; without this the model below looks unused (#1329).
  const [geminiLive] = useState(() => gemerkterGespraechsweg() === "gemini_live");
  const [fehler, setFehler] = useState<string | null>(null);
  const { melde } = useGespeichert();

  useEffect(() => {
    let aktiv = true;
    api.lesen().then(
      (s) => aktiv && setStand(s),
      (e) => aktiv && setFehler(String(e)),
    );
    return () => {
      aktiv = false;
    };
  }, [api]);

  if (!stand) {
    return (
      <section id="e-tutor-modelle" aria-labelledby="h-tutor-modelle" data-testid="tutor-modelle">
        <h2 id="h-tutor-modelle">Standard-Modell und Aufwand</h2>
        {fehler ? <p className="fehler klein">{fehler}</p> : <p className="gedaempft klein">Modelle werden gelesen …</p>}
      </section>
    );
  }

  if (stand.kaputt) {
    return (
      <section id="e-tutor-modelle" aria-labelledby="h-tutor-modelle" data-testid="tutor-modelle">
        <h2 id="h-tutor-modelle">Standard-Modell und Aufwand</h2>
        <p className="gedaempft klein">
          Die Datei mit deinen Verbindungen lässt sich nicht lesen.{" "}
          {onVerbindungen && (
            <button type="button" className="verweis" onClick={onVerbindungen}>
              Unter Verbindungen beheben
            </button>
          )}
        </p>
      </section>
    );
  }

  const { daten, arten } = stand;
  // Kinds without models (e.g. ElevenLabs voice) are never a tutor brain.
  const gehirnModelle = daten.verbindungen.flatMap((v) => {
    const a = arten.find((x) => x.art === v.art);
    if (!a || a.modelle.length === 0) return [];
    if (v.art === "openrouter") {
      return openrouterAuswahl(v).map((id) => {
        const label = a.modelle.find((m) => m.id === id)?.name ?? id;
        return { schluessel: `${v.id}\n${id}`, name: `${label} · ${v.name}` };
      });
    }
    const eintraege = a.modelle.map((m) => ({
      schluessel: `${v.id}\n${m.id}`,
      name: `${m.name} · ${v.name}`,
    }));
    for (const id of [v.modelle.normal, v.modelle.schnell]) {
      if (id && !eintraege.some((e) => e.schluessel === `${v.id}\n${id}`)) {
        eintraege.push({ schluessel: `${v.id}\n${id}`, name: `${id} · ${v.name}` });
      }
    }
    return eintraege;
  });

  if (gehirnModelle.length === 0) {
    return (
      <section id="e-tutor-modelle" aria-labelledby="h-tutor-modelle" data-testid="tutor-modelle">
        <h2 id="h-tutor-modelle">Standard-Modell und Aufwand</h2>
        <p className="gedaempft klein">
          Noch keine Verbindung mit Modell angelegt.{" "}
          {onVerbindungen && (
            <button type="button" className="verweis" onClick={onVerbindungen}>
              Unter Verbindungen anlegen
            </button>
          )}
        </p>
      </section>
    );
  }

  async function speichere(neu: Verbindungen, wo: string) {
    try {
      await api.speichern(neu);
      setStand((s) => s && { ...s, daten: neu });
      setFehler(null);
      melde(wo);
      void freiSteuerung.lade();
      window.dispatchEvent(new Event(VERBINDUNGEN_GEAENDERT));
    } catch (e) {
      setFehler(String(e));
    }
  }

  const modellWert = (id: string | undefined, zweck: "schnell" | "normal") => {
    if (!id) return "";
    const v = daten.verbindungen.find((x) => x.id === id);
    if (!v) return "";
    const k = `${v.id}\n${v.modelle[zweck]}`;
    return gehirnModelle.some((m) => m.schluessel === k) ? k : "";
  };
  const freiWert = modellWert(daten.tutoren.frei, "schnell");
  const vorbereitenWert = modellWert(daten.tutoren.vorbereiten ?? daten.tutoren.frei, "normal");
  const aufwandWert = (w: string | undefined) =>
    w && (AUFWAENDE as readonly string[]).includes(w) ? w : STANDARD_AUFWAND;
  const freiAufwandWert = (w: string | undefined) =>
    w && (FREI_AUFWAENDE as readonly string[]).includes(w) ? w : AUFWAND_AUTO;

  const setzeModell = (v: Verbindungen["verbindungen"][number], zweck: "schnell" | "normal", modell: string) => ({
    ...v,
    modelle:
      v.art === "openrouter"
        ? { ...v.modelle, auswahl: openrouterAuswahl(v), [zweck]: modell }
        : { ...v.modelle, [zweck]: modell },
  });

  const waehleGespraech = (wert: string) => {
    const [id, modell] = wert.split("\n");
    if (!id || !modell) return;
    const wechsel = id !== daten.tutoren.frei;
    const gefuehrt = wechsel ? (daten.tutoren.gefuehrt ?? daten.tutoren.frei) : daten.tutoren.gefuehrt;
    const vorbereiten = wechsel ? (daten.tutoren.vorbereiten ?? daten.tutoren.frei) : daten.tutoren.vorbereiten;
    const verbindungen = daten.verbindungen.map((v) => (v.id === id ? setzeModell(v, "schnell", modell) : v));
    void speichere(
      { ...daten, verbindungen, tutoren: { ...daten.tutoren, frei: id, gefuehrt, vorbereiten } },
      "t-frei",
    );
  };

  const waehleVorbereiten = (wert: string) => {
    const [id, modell] = wert.split("\n");
    if (!id || !modell) return;
    const verbindungen = daten.verbindungen.map((v) => (v.id === id ? setzeModell(v, "normal", modell) : v));
    void speichere({ ...daten, verbindungen, tutoren: { ...daten.tutoren, vorbereiten: id } }, "t-vorbereiten");
  };

  const setzeAufwand = (feld: "frei_aufwand" | "vorbereiten_aufwand", wert: string, zeile: string) =>
    void speichere({ ...daten, tutoren: { ...daten.tutoren, [feld]: wert } }, zeile);

  return (
    <section id="e-tutor-modelle" aria-labelledby="h-tutor-modelle" data-testid="tutor-modelle">
      <h2 id="h-tutor-modelle">Standard-Modell und Aufwand</h2>
      <Zeile
        name="Gespräch"
        hilfe="Freier Tutor neben dem Stoff. Standard-Modell und Aufwand („Automatisch“ wählt je Zug), im Tutor jederzeit änderbar."
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="t-frei" />
          <select aria-label="Standard-Modell für Gespräch" value={freiWert} onChange={(e) => waehleGespraech(e.target.value)}>
            {!freiWert && <option value="">Keine</option>}
            {gehirnModelle.map((m) => (
              <option key={m.schluessel} value={m.schluessel}>
                {m.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Standard-Aufwand für Gespräch"
            value={freiAufwandWert(daten.tutoren.frei_aufwand)}
            disabled={!freiWert}
            onChange={(e) => setzeAufwand("frei_aufwand", e.target.value, "t-frei")}
          >
            {FREI_AUFWAENDE.map((a) => (
              <option key={a} value={a}>
                {AUFWAND_TEXT[a] ?? a}
              </option>
            ))}
          </select>
        </span>
      </Zeile>
      {geminiLive && (
        <p className="klein gedaempft" data-testid="tutor-gemini-live-hinweis">
          Live (gesprochen) läuft über Gemini Live; getippt nimmt der Tutor dieses Modell.{" "}
          {onLiveModus && (
            <button type="button" className="verweis" onClick={onLiveModus}>
              Live-Modus
            </button>
          )}
        </p>
      )}
      <Zeile
        name="Lektion"
        hilfe="Vorbereiten von Lektionen und Übungen. Vorgabe für neue Lektionen; der Aufwand gilt auch für Korrektur und KI-Probeprüfung."
      >
        <span className="zeile-knoepfe">
          <GespeichertMarke zeile="t-vorbereiten" />
          <select aria-label="Standard-Modell für Lektion" value={vorbereitenWert} onChange={(e) => waehleVorbereiten(e.target.value)}>
            {!vorbereitenWert && <option value="">Keine</option>}
            {gehirnModelle.map((m) => (
              <option key={m.schluessel} value={m.schluessel}>
                {m.name}
              </option>
            ))}
          </select>
          <select
            aria-label="Standard-Aufwand für Lektion"
            value={aufwandWert(daten.tutoren.vorbereiten_aufwand)}
            disabled={!vorbereitenWert}
            onChange={(e) => setzeAufwand("vorbereiten_aufwand", e.target.value, "t-vorbereiten")}
          >
            {AUFWAENDE.map((a) => (
              <option key={a} value={a}>
                {AUFWAND_TEXT[a] ?? a}
              </option>
            ))}
          </select>
        </span>
      </Zeile>
      {fehler && (
        <p className="fehler klein" role="status">
          {fehler}
        </p>
      )}
    </section>
  );
}
