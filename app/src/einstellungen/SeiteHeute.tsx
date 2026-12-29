import { useEffect, useRef, useState, type FormEvent } from "react";
import { Hilfe } from "../design/Hilfe";
import { uebersetze, useAppSprache, type AppSprache } from "./appSprache";
import { aussenEinstellung, kalenderSetzen, wetterOrtSetzen, type AussenEinstellung } from "./befehle";
import { bereinige } from "../feedback/konsole";
import { fehlerText } from "./meldungen";

/** Weather on "Heute": off until a place is set. The place is looked up once, on saving. */
export function WetterEinstellung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [ort, setOrt] = useState<string | null | undefined>(undefined);
  const [eingabe, setEingabe] = useState("");
  const [meldung, setMeldung] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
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
      lebtRef.current = false;
    };
  }, []);

  const geaendert = ort !== undefined && eingabe.trim() !== (ort ?? "");

  async function speichere(e: FormEvent) {
    e.preventDefault();
    if (!geaendert || laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setMeldung(null);
    try {
      const neu = await wetterOrtSetzen(eingabe.trim());
      if (!lebtRef.current) return;
      setOrt(neu.wetter_ort);
      setEingabe(neu.wetter_ort ?? "");
      setMeldung(neu.wetter_ort ? t("Gespeichert.", "Saved.") : t("Wetter ist aus.", "Weather is off."));
    } catch (err) {
      // No alarm: without a connection the setting just waits for the next try.
      if (lebtRef.current) setMeldung(fehlerText(err, sprache));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  return (
    <>
      <form className="einstellung" onSubmit={(e) => void speichere(e)} data-testid="wetter">
        <div className="einstellung-text">
          <Hilfe
            name={t("Wetter", "Weather")}
            text={t(
              "Dein Ort, zum Beispiel eine Stadt. Leer lassen für kein Wetter. Die Daten kommen von Open-Meteo, ohne Konto.",
              "Your location, for example a city. Leave empty for no weather. Data comes from Open-Meteo, no account needed.",
            )}
          >
            <label className="einstellung-name" htmlFor="wetter-ort">
              {t("Wetter", "Weather")}
            </label>
          </Hilfe>
        </div>
        <div className="einstellung-wert zeile-knoepfe">
          <input
            id="wetter-ort"
            autoComplete="off"
            placeholder={t("aus", "off")}
            value={eingabe}
            disabled={ort === undefined || laeuft}
            aria-describedby="wetter-meldung"
            onChange={(e) => {
              setEingabe(e.target.value);
              setMeldung(null);
            }}
          />
          <button type="submit" disabled={!geaendert || laeuft}>
            {t("Speichern", "Save")}
          </button>
        </div>
      </form>
      <p id="wetter-meldung" className="klein gedaempft" role="status" aria-live="polite">
        {meldung ?? ""}
      </p>
    </>
  );
}

function kalenderSatz(e: AussenEinstellung, sprache: AppSprache): string {
  return e.kalender === "datei"
    ? uebersetze(sprache, "Aus einer Datei auf diesem Gerät.", "From a file on this device.")
    : uebersetze(
        sprache,
        "Aus einer Adresse, die nur dieses Gerät kennt.",
        "From an address only this device knows.",
      );
}

/**
 * Calendar on "Heute": off until a source is set. The address is a secret: the field shows it as
 * dots, it is emptied right after saving, and the shell never hands it back.
 */
export function KalenderEinstellung() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const [stand, setStand] = useState<AussenEinstellung | null>(null);
  const [eingabe, setEingabe] = useState("");
  const [meldung, setMeldung] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const laeuftRef = useRef(false);
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    let aktiv = true;
    aussenEinstellung().then(
      (e) => aktiv && setStand(e),
      (err) => aktiv && setMeldung(bereinige(fehlerText(err, sprache))),
    );
    return () => {
      aktiv = false;
      lebtRef.current = false;
    };
  }, [sprache]);

  async function speichere(e: FormEvent) {
    e.preventDefault();
    const quelle = eingabe;
    if (!quelle.trim() || laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setMeldung(null);
    try {
      const neu = await kalenderSetzen(quelle);
      if (!lebtRef.current) return;
      setStand(neu);
      setEingabe("");
      setMeldung(
        t(
          "Gespeichert. „Heute“ zeigt die Termine, sobald der Kalender geladen ist.",
          "Saved. Home will show events once the calendar has loaded.",
        ),
      );
    } catch (err) {
      if (lebtRef.current) setMeldung(bereinige(fehlerText(err, sprache)));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  async function entferne() {
    if (laeuftRef.current) return;
    laeuftRef.current = true;
    setLaeuft(true);
    setMeldung(null);
    try {
      const neu = await kalenderSetzen("");
      if (!lebtRef.current) return;
      setStand(neu);
      setMeldung(t("Kalender ist aus.", "Calendar is off."));
    } catch (err) {
      if (lebtRef.current) setMeldung(bereinige(fehlerText(err, sprache)));
    } finally {
      laeuftRef.current = false;
      if (lebtRef.current) setLaeuft(false);
    }
  }

  return (
    <>
      {stand?.kalender ? (
        <div className="einstellung" data-testid="kalender">
          <div className="einstellung-text">
            <span className="einstellung-name">{t("Kalender", "Calendar")}</span>
            <span className="klein gedaempft">{kalenderSatz(stand, sprache)}</span>
          </div>
          <div className="einstellung-wert">
            <button type="button" disabled={laeuft} onClick={() => void entferne()}>
              {t("Entfernen", "Remove")}
            </button>
          </div>
        </div>
      ) : (
        <form className="einstellung" onSubmit={(e) => void speichere(e)} data-testid="kalender">
          <div className="einstellung-text">
            <Hilfe
              name={t("Kalender", "Calendar")}
              text={t(
                "Die ICS-Adresse deines Kalenders (https oder webcal) oder der Pfad einer ICS-Datei. Sie bleibt auf diesem Gerät und kommt nie in Git.",
                "Your calendar's ICS address (https or webcal) or the path to an ICS file. It stays on this device and is never committed to Git.",
              )}
            >
              <label className="einstellung-name" htmlFor="kalender-quelle">
                {t("Kalender", "Calendar")}
              </label>
            </Hilfe>
          </div>
          <div className="einstellung-wert zeile-knoepfe">
            <input
              id="kalender-quelle"
              type="password"
              autoComplete="off"
              spellCheck={false}
              placeholder={t("aus", "off")}
              value={eingabe}
              disabled={!stand || laeuft}
              aria-describedby="kalender-meldung"
              onChange={(e) => {
                setEingabe(e.target.value);
                setMeldung(null);
              }}
            />
            <button type="submit" disabled={!eingabe.trim() || laeuft}>
              {t("Speichern", "Save")}
            </button>
          </div>
        </form>
      )}
      <p id="kalender-meldung" className="klein gedaempft" role="status" aria-live="polite">
        {meldung ?? ""}
      </p>
    </>
  );
}
