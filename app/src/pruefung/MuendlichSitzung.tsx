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

  const themenListe = konfig.themen.length > 0 ? konfig.themen : ["Allgemein"];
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
      frage: restFrage || "Frage übersprungen",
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
        ? "Ohne Antwort weitergegangen."
        : "Noch nicht automatisch bewertet – bitte selbst einschätzen.",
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
    <div className="stapel" aria-label="Laufende mündliche Prüfung">
      <div className="pruefung-zeile-abstand">
        <span className="klein gedaempft">
          {konfig.blindes_los ? "Blindes Los" : `Thema: ${aktuellesThema}`} · Stil: {konfig.stil}
        </span>
        <span className="klein gedaempft mono">
          {minuten}:{sekunden}
          {konfig.dauer_min ? ` / ${konfig.dauer_min}:00` : ""}
        </span>
      </div>

      {modus === "stimme" && !mikrofonDa && (
        <div className="pruefung-hinweis pruefung-zeile-abstand" role="status">
          <span>Mikrofon ist aus oder nicht erreichbar. Wechsle auf Tippen, um weiterzumachen.</span>
          <button
            type="button"
            data-testid="muendlich-wechsel-tippen"
            onClick={() => setModus("tippen")}
          >
            Auf Tippen wechseln
          </button>
        </div>
      )}

      {zeigeLaden && <p className="gedaempft klein">Prüfer formuliert die nächste Frage …</p>}

      {aktuelleFrage && (
        <section className="muendlich-frage-box" aria-label="Aktuelle Frage">
          <span className="klein gedaempft">Aktuelle Frage</span>
          <p>{aktuelleFrage}</p>
        </section>
      )}

      <div className="muendlich-verlauf" aria-label="Verlauf">
        {verlauf.length === 0 && !laedt && !fehler && (
          <p className="gedaempft klein">Noch keine Fragen im Verlauf.</p>
        )}
        {verlauf.map((eintrag, idx) => (
          <div
            key={idx}
            className={eintrag.rolle === "nutzer" ? "muendlich-nachricht nutzer" : "muendlich-nachricht"}
          >
            <span className="muendlich-nachricht-rolle">
              {eintrag.rolle === "nutzer" ? "Deine Antwort" : "Prüfer"}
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
              Zu Verbindungen
            </a>
          )}
        </div>
      )}

      {modus === "stimme" ? (
        <div className="pruefung-hinweis pruefung-zeile-abstand">
          <span className="klein">
            Sprachaufnahme ist noch nicht angebunden. Wechsle auf Tippen, um zu antworten.
          </span>
          <button type="button" onClick={() => setModus("tippen")}>
            Tippen nutzen
          </button>
        </div>
      ) : (
        <div className="pruefung-feld">
          <div className="pruefung-zeile-abstand">
            <label htmlFor={antwortId}>Deine Antwort</label>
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
            placeholder="Erkläre den Zusammenhang in eigenen Worten …"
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
            Umformulieren
          </button>
          <button
            type="button"
            data-testid="muendlich-naechstes-thema"
            disabled={laedt}
            onClick={() => void naechstesThema()}
          >
            Nächstes Thema
          </button>
          <button
            type="button"
            data-testid="muendlich-weiter-ohne"
            disabled={laedt}
            onClick={() => void weiterOhneAntwort()}
          >
            Weiter ohne Antwort
          </button>
          <button
            type="button"
            data-testid="muendlich-beenden"
            disabled={laedt}
            onClick={() => void beenden()}
          >
            Prüfung beenden
          </button>
        </div>
        <button
          type="button"
          className="primaer"
          data-testid="muendlich-senden"
          disabled={laedt || !antwort.trim()}
          onClick={() => void sendeZug(antwort, true)}
        >
          Antwort senden
        </button>
      </div>
    </div>
  );
}
