import { useEffect, useId, useRef, useState } from "react";
import { hashFuer } from "../einstellungen/seiten";
import { FeldDiktat } from "../sprache/DiktatKnopf";
import type { Aufnahme } from "../sprache/aufnahme";
import {
  muendlichFrageEintragen,
  muendlichKiZug,
  useVerzoegertesLaden,
  type MuendlichEingabe,
  type MuendlichFrage,
  type MuendlichKonfig,
  type MuendlichNachricht,
  type ThemaBewertung,
} from "./api";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import "./pruefung.css";

export interface MuendlichAbschluss {
  dauerS: number;
  fragen: MuendlichFrage[];
  haenger: string[];
  bewertungen: ThemaBewertung[];
  unbewertet?: boolean;
}

/**
 * Live oral-exam session in Feynman examiner mode. Shows conversation history,
 * current question, follow-ups, "Umformulieren", "Nächstes Thema",
 * "Weiter ohne Antwort" and clean fallback to typing without leaking hints.
 */
export function MuendlichSitzung({
  sitzungId,
  konfig,
  mikrofonDa,
  onBeenden,
  onVerbindungenOeffnen,
  aufnahme,
}: {
  sitzungId: string;
  konfig: MuendlichKonfig;
  mikrofonDa: boolean;
  onBeenden: (abschluss: MuendlichAbschluss) => void;
  onVerbindungenOeffnen?: () => void;
  aufnahme?: Aufnahme;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const antwortId = useId();
  const antwortFeldRef = useRef<HTMLTextAreaElement>(null);
  const [modus, setModus] = useState<MuendlichEingabe>(konfig.eingabe);
  const [themaIndex, setThemaIndex] = useState(0);
  const [verlauf, setVerlauf] = useState<MuendlichNachricht[]>([]);
  const [aktuelleFrage, setAktuelleFrage] = useState<string>("");
  const [antwort, setAntwort] = useState("");
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<{ text: string; verbindungen: boolean } | null>(null);
  const [verstrichenS, setVerstrichenS] = useState(0);
  const startZeit = useRef(Date.now());
  const themaIndexRef = useRef(0);
  const aktuelleFrageRef = useRef("");
  const nachfragenRef = useRef<string[]>([]);
  const fragenLogRef = useRef<MuendlichFrage[]>([]);
  const haengerRef = useRef<string[]>([]);
  const beendetRef = useRef(false);
  const lebtRef = useRef(true);
  const zeigeLaden = useVerzoegertesLaden(laedt);

  const themenListe = konfig.themen.length > 0 ? konfig.themen : [tr("Allgemein", "General")];
  const aktuellesThema = themenListe[themaIndex % themenListe.length];

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  useEffect(() => {
    const t = window.setInterval(() => {
      setVerstrichenS(Math.floor((Date.now() - startZeit.current) / 1000));
    }, 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    let lebt = true;
    setLaedt(true);
    setFehler(null);
    muendlichKiZug(konfig, [])
      .then((frage) => {
        if (!lebt || beendetRef.current) return;
        aktuelleFrageRef.current = frage;
        setAktuelleFrage(frage);
        setVerlauf([{ rolle: "pruefer", text: frage }]);
        setLaedt(false);
      })
      .catch((e) => {
        if (!lebt || beendetRef.current) return;
        setFehler({ text: String(e), verbindungen: true });
        setLaedt(false);
      });
    return () => {
      lebt = false;
    };
  }, [konfig]);

  async function sendeZug(nutzerText: string, istNachfrage: boolean) {
    if (laedt || beendetRef.current) return;
    const text = nutzerText.trim();
    if (!text) return;
    setFehler((bisher) => (bisher && !bisher.verbindungen ? bisher : null));
    setLaedt(true);
    const alterVerlauf = verlauf;
    const neuerVerlauf: MuendlichNachricht[] = [...alterVerlauf, { rolle: "nutzer", text }];
    setVerlauf(neuerVerlauf);
    if (istNachfrage) setAntwort("");
    try {
      const prueferAntwort = await muendlichKiZug(konfig, neuerVerlauf);
      if (!lebtRef.current || beendetRef.current) return;
      setVerlauf([...neuerVerlauf, { rolle: "pruefer", text: prueferAntwort }]);
      if (istNachfrage) {
        nachfragenRef.current = [...nachfragenRef.current, prueferAntwort];
      } else {
        aktuelleFrageRef.current = prueferAntwort;
        setAktuelleFrage(prueferAntwort);
      }
    } catch (e) {
      if (!lebtRef.current || beendetRef.current) return;
      setVerlauf(alterVerlauf);
      if (istNachfrage) setAntwort((alt) => alt || text);
      setFehler({ text: String(e), verbindungen: true });
    } finally {
      if (lebtRef.current && !beendetRef.current) {
        setLaedt(false);
      }
    }
  }

  async function frageAbschliessen(abgebrochen: boolean) {
    const restFrage = aktuelleFrageRef.current.trim();
    if (!restFrage && !abgebrochen) return;
    const eintrag: MuendlichFrage = {
      nr: fragenLogRef.current.length + 1,
      thema: themenListe[themaIndexRef.current % themenListe.length],
      frage: restFrage || tr("Frage übersprungen", "Question skipped"),
      nachfragen: nachfragenRef.current,
      abgebrochen,
    };
    // Clear before awaiting the log/next AI turn so a failure or end never double-logs.
    aktuelleFrageRef.current = "";
    nachfragenRef.current = [];
    setAktuelleFrage("");
    fragenLogRef.current = [...fragenLogRef.current, eintrag];
    await muendlichFrageEintragen(sitzungId, eintrag).catch((e) => {
      if (lebtRef.current && !beendetRef.current) {
        setFehler({ text: String(e), verbindungen: false });
      }
    });
  }

  async function naechstesThema() {
    if (laedt || beendetRef.current) return;
    setFehler(null);
    await frageAbschliessen(false);
    if (!lebtRef.current || beendetRef.current) return;
    themaIndexRef.current += 1;
    setThemaIndex(themaIndexRef.current);
    const zielThema = themenListe[themaIndexRef.current % themenListe.length];
    await sendeZug(
      `Stelle mir jetzt eine neue offene Feynman-Frage zum nächsten Thema (${zielThema}), ohne Hinweise zu geben.`,
      false,
    );
  }

  async function weiterOhneAntwort() {
    if (laedt || beendetRef.current) return;
    setFehler(null);
    const uebersprungenesThema = themenListe[themaIndexRef.current % themenListe.length];
    if (!haengerRef.current.includes(uebersprungenesThema)) {
      haengerRef.current = [...haengerRef.current, uebersprungenesThema];
    }
    await frageAbschliessen(true);
    if (!lebtRef.current || beendetRef.current) return;

    themaIndexRef.current += 1;
    setThemaIndex(themaIndexRef.current);
    const zielThema = themenListe[themaIndexRef.current % themenListe.length];
    await sendeZug(
      `Weiß ich nicht. Markiere das Thema als Lücke und wechsle ohne Hinweis direkt zum nächsten Thema (${zielThema}).`,
      false,
    );
  }

  async function umformulieren() {
    await sendeZug(
      "Bitte formuliere die aktuelle Frage anders, ohne irgendeinen Tipp oder Hinweis zu geben.",
      false,
    );
  }

  async function beenden() {
    if (beendetRef.current || laedt) return;
    beendetRef.current = true;
    await frageAbschliessen(false);
    if (!lebtRef.current) return;
    const dauerS = Math.max(1, verstrichenS || Math.floor((Date.now() - startZeit.current) / 1000));
    const bewertungen: ThemaBewertung[] = themenListe.map((thema) => ({
      thema,
      stand: haengerRef.current.includes(thema) ? "nicht" : "wacklig",
      grund: haengerRef.current.includes(thema)
        ? tr("Ohne Antwort weitergegangen.", "Skipped without answering.")
        : tr("Noch nicht automatisch bewertet – bitte selbst einschätzen.", "Not automatically rated yet — please rate yourself."),
      muster_antwort: null,
    }));
    onBeenden({
      dauerS,
      fragen: [...fragenLogRef.current],
      haenger: [...haengerRef.current],
      bewertungen,
      unbewertet: true,
    });
  }

  const minuten = Math.floor(verstrichenS / 60);
  const sekunden = String(verstrichenS % 60).padStart(2, "0");

  return (
    <div className="stapel" aria-label={tr("Laufende mündliche Prüfung", "Active oral exam")}>
      <div className="pruefung-zeile-abstand">
        <span className="klein gedaempft">
          {konfig.blindes_los ? tr("Blindes Los", "Blind draw") : tr(`Thema: ${aktuellesThema}`, `Topic: ${aktuellesThema}`)} · {tr("Stil:", "Style:")} {konfig.stil}
        </span>
        <span className="klein gedaempft mono">
          {minuten}:{sekunden}
          {konfig.dauer_min ? ` / ${konfig.dauer_min}:00` : ""}
        </span>
      </div>

      {modus === "stimme" && !mikrofonDa && (
        <div className="pruefung-hinweis pruefung-zeile-abstand" role="status">
          <span>
            {tr(
              "Mikrofon ist aus oder nicht erreichbar. Wechsle auf Tippen, um weiterzumachen.",
              "Microphone is off or unavailable. Switch to typing to continue.",
            )}
          </span>
          <button
            type="button"
            data-testid="muendlich-wechsel-tippen"
            onClick={() => setModus("tippen")}
          >
            {tr("Auf Tippen wechseln", "Switch to typing")}
          </button>
        </div>
      )}

      {zeigeLaden && <p className="gedaempft klein">{tr("Prüfer formuliert die nächste Frage …", "Examiner is preparing the next question …")}</p>}

      {aktuelleFrage && (
        <section className="muendlich-frage-box" aria-label={tr("Aktuelle Frage", "Current question")}>
          <span className="klein gedaempft">{tr("Aktuelle Frage", "Current question")}</span>
          <p>{aktuelleFrage}</p>
        </section>
      )}

      <div className="muendlich-verlauf" aria-label={tr("Verlauf", "History")}>
        {verlauf.length === 0 && !laedt && !fehler && (
          <p className="gedaempft klein">{tr("Noch keine Fragen im Verlauf.", "No questions in history yet.")}</p>
        )}
        {verlauf.map((eintrag, idx) => (
          <div
            key={idx}
            className={eintrag.rolle === "nutzer" ? "muendlich-nachricht nutzer" : "muendlich-nachricht"}
          >
            <span className="muendlich-nachricht-rolle">
              {eintrag.rolle === "nutzer" ? tr("Deine Antwort", "Your answer") : tr("Prüfer", "Examiner")}
            </span>
            <span>{eintrag.text}</span>
          </div>
        ))}
      </div>

      {fehler && (
        <div className="pruefung-fehler-box" role="alert">
          <span>{fehler.text}</span>
          {fehler.verbindungen && (
            <a className="verweis" href={hashFuer("verbindungen")} onClick={onVerbindungenOeffnen}>
              {tr("Zu Verbindungen", "Open connections")}
            </a>
          )}
        </div>
      )}

      {modus === "stimme" ? (
        <div className="pruefung-hinweis pruefung-zeile-abstand">
          <span className="klein">
            {tr(
              "Sprachaufnahme ist noch nicht angebunden. Wechsle auf Tippen, um zu antworten.",
              "Voice recording is not wired up yet. Switch to typing to answer.",
            )}
          </span>
          <button type="button" onClick={() => setModus("tippen")}>
            {tr("Tippen nutzen", "Use typing")}
          </button>
        </div>
      ) : (
        <div className="pruefung-feld">
          <div className="pruefung-zeile-abstand">
            <label htmlFor={antwortId}>{tr("Deine Antwort", "Your answer")}</label>
            <FeldDiktat
              feld={antwortFeldRef}
              wert={antwort}
              onWert={setAntwort}
              deaktiviert={laedt}
              aufnahme={aufnahme}
            />
          </div>
          <textarea
            id={antwortId}
            ref={antwortFeldRef}
            data-testid="muendlich-antwort"
            rows={3}
            placeholder={tr("Erkläre den Zusammenhang in eigenen Worten …", "Explain the concept in your own words …")}
            value={antwort}
            disabled={laedt}
            onChange={(e) => setAntwort(e.target.value)}
          />
        </div>
      )}

      <div className="pruefung-zeile-abstand">
        <div className="pruefung-zeile">
          <button
            type="button"
            data-testid="muendlich-umformulieren"
            disabled={laedt}
            onClick={() => void umformulieren()}
          >
            {tr("Umformulieren", "Rephrase")}
          </button>
          <button
            type="button"
            data-testid="muendlich-naechstes-thema"
            disabled={laedt}
            onClick={() => void naechstesThema()}
          >
            {tr("Nächstes Thema", "Next topic")}
          </button>
          <button
            type="button"
            data-testid="muendlich-weiter-ohne"
            disabled={laedt}
            onClick={() => void weiterOhneAntwort()}
          >
            {tr("Weiter ohne Antwort", "Skip without answer")}
          </button>
          <button
            type="button"
            data-testid="muendlich-beenden"
            disabled={laedt}
            onClick={() => void beenden()}
          >
            {tr("Prüfung beenden", "End exam")}
          </button>
        </div>
        <button
          type="button"
          className="primaer"
          data-testid="muendlich-senden"
          disabled={laedt || !antwort.trim()}
          onClick={() => void sendeZug(antwort, true)}
        >
          {tr("Antwort senden", "Send answer")}
        </button>
      </div>
    </div>
  );
}
