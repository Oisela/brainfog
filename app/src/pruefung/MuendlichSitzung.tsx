import { useEffect, useRef, useState } from "react";
import { hashFuer } from "../einstellungen/seiten";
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
}

/**
 * Live oral-exam session in Feynman examiner mode. Shows conversation history,
 * current question, follow-ups, "Umformulieren", "Weiter ohne Antwort" and
 * clean fallback from microphone to typing without leaking hints or solutions.
 */
export function MuendlichSitzung({
  sitzungId,
  konfig,
  mikrofonDa,
  onBeenden,
}: {
  sitzungId: string;
  konfig: MuendlichKonfig;
  mikrofonDa: boolean;
  onBeenden: (abschluss: MuendlichAbschluss) => void;
}) {
  const [modus, setModus] = useState<MuendlichEingabe>(konfig.eingabe);
  const [themaIndex, setThemaIndex] = useState(0);
  const [verlauf, setVerlauf] = useState<MuendlichNachricht[]>([]);
  const [aktuelleFrage, setAktuelleFrage] = useState<string>("");
  const [nachfragen, setNachfragen] = useState<string[]>([]);
  const [fragenLog, setFragenLog] = useState<MuendlichFrage[]>([]);
  const [haenger, setHaenger] = useState<string[]>([]);
  const [antwort, setAntwort] = useState("");
  const [laedt, setLaedt] = useState(true);
  const [fehler, setFehler] = useState<string | null>(null);
  const [verstrichenS, setVerstrichenS] = useState(0);
  const startZeit = useRef(Date.now());
  const zeigeLaden = useVerzoegertesLaden(laedt);

  const themenListe = konfig.themen.length > 0 ? konfig.themen : ["Allgemein"];
  const aktuellesThema = themenListe[themaIndex % themenListe.length];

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
        if (!lebt) return;
        setAktuelleFrage(frage);
        setVerlauf([{ rolle: "pruefer", text: frage }]);
        setLaedt(false);
      })
      .catch((e) => {
        if (!lebt) return;
        setFehler(String(e));
        setLaedt(false);
      });
    return () => {
      lebt = false;
    };
  }, [konfig]);

  async function sendeZug(nutzerText: string, istNachfrage: boolean) {
    if (laedt) return;
    const text = nutzerText.trim();
    if (!text) return;
    setFehler(null);
    setLaedt(true);
    const neuerVerlauf: MuendlichNachricht[] = [...verlauf, { rolle: "nutzer", text }];
    setVerlauf(neuerVerlauf);
    setAntwort("");
    try {
      const prueferAntwort = await muendlichKiZug(konfig, neuerVerlauf);
      setVerlauf([...neuerVerlauf, { rolle: "pruefer", text: prueferAntwort }]);
      if (istNachfrage) {
        setNachfragen((bisher) => [...bisher, prueferAntwort]);
      } else {
        setAktuelleFrage(prueferAntwort);
      }
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaedt(false);
    }
  }

  async function weiterOhneAntwort() {
    if (laedt) return;
    setFehler(null);
    const nr = fragenLog.length + 1;
    const eintrag: MuendlichFrage = {
      nr,
      thema: aktuellesThema,
      frage: aktuelleFrage || "Frage übersprungen",
      nachfragen,
      abgebrochen: true,
    };
    setFragenLog((bisher) => [...bisher, eintrag]);
    setHaenger((bisher) => (bisher.includes(aktuellesThema) ? bisher : [...bisher, aktuellesThema]));
    setNachfragen([]);
    await muendlichFrageEintragen(sitzungId, eintrag).catch((e) => setFehler(String(e)));

    setThemaIndex((i) => i + 1);
    const naechstesThema = themenListe[(themaIndex + 1) % themenListe.length];
    await sendeZug(
      `Weiß ich nicht. Markiere das Thema als Lücke und wechsle ohne Hinweis direkt zum nächsten Thema (${naechstesThema}).`,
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
    const finaleFragen = [...fragenLog];
    const restFrage = (aktuelleFrage ?? "").trim();
    if (restFrage) {
      const letzterEintrag: MuendlichFrage = {
        nr: finaleFragen.length + 1,
        thema: aktuellesThema,
        frage: restFrage,
        nachfragen,
        abgebrochen: false,
      };
      finaleFragen.push(letzterEintrag);
      await muendlichFrageEintragen(sitzungId, letzterEintrag).catch(() => {});
    }
    const dauerS = Math.max(1, verstrichenS || Math.floor((Date.now() - startZeit.current) / 1000));
    const bewertungen: ThemaBewertung[] = themenListe.map((thema) => ({
      thema,
      stand: haenger.includes(thema) ? "nicht" : "wacklig",
      grund: haenger.includes(thema)
        ? "Ohne Antwort weitergegangen."
        : "Bitte im Protokoll selbst prüfen und ins Gehirn übernehmen.",
      muster_antwort: null,
    }));
    onBeenden({ dauerS, fragen: finaleFragen, haenger, bewertungen });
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
          <span>{fehler}</span>
          <a className="verweis" href={hashFuer("verbindungen")}>
            Zu Verbindungen
          </a>
        </div>
      )}

      {modus === "stimme" ? (
        <div className="pruefung-hinweis pruefung-zeile-abstand">
          <span className="klein">
            Sprachmodus aktiv. Du kannst jederzeit zum Tippen wechseln.
          </span>
          <button type="button" onClick={() => setModus("tippen")}>
            Tippen nutzen
          </button>
        </div>
      ) : (
        <label className="pruefung-feld">
          <span>Deine Antwort</span>
          <textarea
            data-testid="muendlich-antwort"
            rows={3}
            placeholder="Erkläre den Zusammenhang in eigenen Worten …"
            value={antwort}
            disabled={laedt}
            onChange={(e) => setAntwort(e.target.value)}
          />
        </label>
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
            data-testid="muendlich-weiter-ohne"
            disabled={laedt}
            onClick={() => void weiterOhneAntwort()}
          >
            Weiter ohne Antwort
          </button>
          <button
            type="button"
            data-testid="muendlich-beenden"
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
