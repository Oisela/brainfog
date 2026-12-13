import { useEffect, useState, type FormEvent } from "react";
import { Hilfe } from "../design/Hilfe";
import { aussenEinstellung, kalenderSetzen, wetterOrtSetzen, type AussenEinstellung } from "./befehle";
import { bereinige } from "../feedback/konsole";
import { fehlerText } from "./meldungen";

/** Weather on "Heute": off until a place is set. The place is looked up once, on saving. */
export function WetterEinstellung() {
  const [ort, setOrt] = useState<string | null | undefined>(undefined);
  const [eingabe, setEingabe] = useState("");
  const [meldung, setMeldung] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  useEffect(() => {
    let aktiv = true;
    aussenEinstellung().then(
      (e) => {
        if (!aktiv) return;
        setOrt(e.wetter_ort);
        setEingabe(e.wetter_ort ?? "");
      },
      () => aktiv && setOrt(null),
    );
    return () => {
      aktiv = false;
    };
  }, []);

  const geaendert = ort !== undefined && eingabe.trim() !== (ort ?? "");

  async function speichere(e: FormEvent) {
    e.preventDefault();
    if (!geaendert) return;
    setLaeuft(true);
    setMeldung(null);
    try {
      const neu = await wetterOrtSetzen(eingabe.trim());
      setOrt(neu.wetter_ort);
      setEingabe(neu.wetter_ort ?? "");
      setMeldung(neu.wetter_ort ? "Gespeichert." : "Wetter ist aus.");
    } catch (err) {
      // No alarm: without a connection the setting just waits for the next try.
      setMeldung(fehlerText(err));
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <>
      <form className="einstellung" onSubmit={(e) => void speichere(e)} data-testid="wetter">
        <div className="einstellung-text">
          <Hilfe name="Wetter" text="Dein Ort, zum Beispiel eine Stadt. Leer lassen für kein Wetter. Die Daten kommen von Open-Meteo, ohne Konto.">
            <label className="einstellung-name" htmlFor="wetter-ort">
              Wetter
            </label>
          </Hilfe>
        </div>
        <div className="einstellung-wert zeile-knoepfe">
          <input
            id="wetter-ort"
            autoComplete="off"
            placeholder="aus"
            value={eingabe}
            disabled={ort === undefined}
            aria-describedby="wetter-meldung"
            onChange={(e) => {
              setEingabe(e.target.value);
              setMeldung(null);
            }}
          />
          <button type="submit" disabled={!geaendert || laeuft}>
            Speichern
          </button>
        </div>
      </form>
      <p id="wetter-meldung" className="klein gedaempft" aria-live="polite">
        {meldung ?? ""}
      </p>
    </>
  );
}

function kalenderSatz(e: AussenEinstellung): string {
  return e.kalender === "datei" ? "Aus einer Datei auf diesem Gerät." : "Aus einer Adresse, die nur dieses Gerät kennt.";
}

/**
 * Calendar on "Heute": off until a source is set. The address is a secret: the field shows it as
 * dots, it is emptied right after saving, and the shell never hands it back.
 */
export function KalenderEinstellung() {
  const [stand, setStand] = useState<AussenEinstellung | null>(null);
  const [eingabe, setEingabe] = useState("");
  const [meldung, setMeldung] = useState<string | null>(null);

  useEffect(() => {
    let aktiv = true;
    aussenEinstellung().then(
      (e) => aktiv && setStand(e),
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, []);

  async function speichere(e: FormEvent) {
    e.preventDefault();
    const quelle = eingabe;
    if (!quelle.trim()) return;
    try {
      setStand(await kalenderSetzen(quelle));
      setEingabe("");
      setMeldung("Gespeichert. „Heute“ zeigt die Termine, sobald der Kalender geladen ist.");
    } catch (err) {
      setMeldung(bereinige(fehlerText(err)));
    }
  }

  async function entferne() {
    try {
      setStand(await kalenderSetzen(""));
      setMeldung("Kalender ist aus.");
    } catch (err) {
      setMeldung(bereinige(fehlerText(err)));
    }
  }

  return (
    <>
      {stand?.kalender ? (
        <div className="einstellung" data-testid="kalender">
          <div className="einstellung-text">
            <span className="einstellung-name">Kalender</span>
            <span className="klein gedaempft">{kalenderSatz(stand)}</span>
          </div>
          <div className="einstellung-wert">
            <button onClick={() => void entferne()}>Entfernen</button>
          </div>
        </div>
      ) : (
        <form className="einstellung" onSubmit={(e) => void speichere(e)} data-testid="kalender">
          <div className="einstellung-text">
            <Hilfe name="Kalender" text="Die ICS-Adresse deines Kalenders (https oder webcal) oder der Pfad einer ICS-Datei. Sie bleibt auf diesem Gerät und kommt nie in Git.">
              <label className="einstellung-name" htmlFor="kalender-quelle">
                Kalender
              </label>
            </Hilfe>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <input
              id="kalender-quelle"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder="aus"
              value={eingabe}
              disabled={!stand}
              aria-describedby="kalender-meldung"
              onChange={(e) => {
                setEingabe(e.target.value);
                setMeldung(null);
              }}
            />
            <button type="submit" disabled={!eingabe.trim()}>
              Speichern
            </button>
          </div>
        </form>
      )}
      <p id="kalender-meldung" className="klein gedaempft" aria-live="polite">
        {meldung ?? ""}
      </p>
    </>
  );
}
