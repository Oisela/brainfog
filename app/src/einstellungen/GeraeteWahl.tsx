import { useEffect, useRef, useState } from "react";
import {
  AUSGABE_KEY,
  geraeteAnwenden,
  geraeteListe,
  geraeteTestton,
  gemerktesGeraet,
  merkeGeraet,
  MIKROFON_KEY,
  pegelLesen,
  pegelStart,
  pegelStopp,
  type Geraete,
} from "../sprache/api";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
import { fehlerText } from "./meldungen";

const PEGEL_MS = 100;

export interface GeraeteApi {
  liste: typeof geraeteListe;
  anwenden: typeof geraeteAnwenden;
  testton: typeof geraeteTestton;
  pegelStart: typeof pegelStart;
  pegel: typeof pegelLesen;
  pegelStopp: typeof pegelStopp;
}

export const TAURI_GERAETE: GeraeteApi = {
  liste: geraeteListe,
  anwenden: geraeteAnwenden,
  testton: geraeteTestton,
  pegelStart,
  pegel: pegelLesen,
  pegelStopp,
};

function Wahl({
  id,
  titel,
  namen,
  standard,
  gewaehlt,
  onWahl,
}: {
  id: string;
  titel: string;
  namen: string[];
  standard: string | null;
  gewaehlt: string | null;
  onWahl: (name: string | null) => void;
}) {
  const fehlt = gewaehlt !== null && !namen.includes(gewaehlt);
  return (
    <select
      id={id}
      aria-label={titel}
      value={gewaehlt ?? ""}
      onChange={(e) => onWahl(e.target.value || null)}
      data-testid={id}
    >
      <option value="">{standard ? `Systemstandard (${standard})` : "Systemstandard"}</option>
      {fehlt && <option value={gewaehlt}>{gewaehlt} (nicht angeschlossen)</option>}
      {namen.map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </select>
  );
}

/** Microphone and output for dictation, live mode and reading aloud; the choice stays on this device. */
export function GeraeteWahl({ api = TAURI_GERAETE }: { api?: GeraeteApi }) {
  const { melde } = useGespeichert();
  const [liste, setListe] = useState<Geraete | null>(null);
  const [mikrofon, setMikrofon] = useState(() => gemerktesGeraet(MIKROFON_KEY));
  const [ausgabe, setAusgabe] = useState(() => gemerktesGeraet(AUSGABE_KEY));
  const [pegel, setPegel] = useState(0);
  const [fehler, setFehler] = useState<string | null>(null);
  const [pegelFehler, setPegelFehler] = useState<string | null>(null);
  const [toent, setToent] = useState(false);
  const pegelKette = useRef<Promise<void>>(Promise.resolve());
  const ausgabeSeqRef = useRef(0);
  const testtonRef = useRef(false);
  const lebtRef = useRef(true);

  useEffect(() => {
    lebtRef.current = true;
    let lebt = true;
    api.liste().then(
      (l) => lebt && setListe(l),
      (e) => lebt && setFehler(fehlerText(e)),
    );
    return () => {
      lebt = false;
      lebtRef.current = false;
    };
  }, [api]);

  // The meter listens on the chosen microphone while this page is open and again after each change.
  useEffect(() => {
    let lebt = true;
    let gestartet = false;
    let uhr: ReturnType<typeof setInterval> | undefined;

    pegelKette.current = pegelKette.current
      .catch(() => {})
      .then(async () => {
        if (!lebt) return;
        await api.anwenden();
        if (!lebt) return;
        await api.pegelStart();
        gestartet = true;
        if (!lebt) {
          gestartet = false;
          await api.pegelStopp().catch(() => {});
          return;
        }
        setPegelFehler(null);
        uhr = setInterval(() => {
          api.pegel().then(
            (p) => lebt && setPegel(p),
            () => {},
          );
        }, PEGEL_MS);
      })
      .catch((e) => {
        if (lebt) setPegelFehler(fehlerText(e));
      });

    return () => {
      lebt = false;
      if (uhr) clearInterval(uhr);
      setPegel(0);
      pegelKette.current = pegelKette.current
        .catch(() => {})
        .then(async () => {
          if (gestartet) {
            gestartet = false;
            await api.pegelStopp().catch(() => {});
          }
        });
    };
  }, [api, mikrofon]);

  function waehleMikrofon(name: string | null) {
    setMikrofon(name);
    merkeGeraet(MIKROFON_KEY, name);
    melde("geraet-mikrofon");
  }

  async function waehleAusgabe(name: string | null) {
    const seq = ++ausgabeSeqRef.current;
    setAusgabe(name);
    merkeGeraet(AUSGABE_KEY, name);
    setFehler(null);
    try {
      await api.anwenden();
      if (lebtRef.current && seq === ausgabeSeqRef.current) melde("geraet-ausgabe");
    } catch (e) {
      if (lebtRef.current && seq === ausgabeSeqRef.current) setFehler(fehlerText(e));
    }
  }

  async function testton() {
    if (testtonRef.current) return;
    testtonRef.current = true;
    setFehler(null);
    setToent(true);
    try {
      await api.anwenden();
      if (!lebtRef.current) return;
      await api.testton();
    } catch (e) {
      if (lebtRef.current) setFehler(fehlerText(e));
    } finally {
      testtonRef.current = false;
      if (lebtRef.current) setToent(false);
    }
  }

  const mikrofonFehlt = mikrofon !== null && liste !== null && !liste.eingaenge.includes(mikrofon);
  const ausgabeFehlt = ausgabe !== null && liste !== null && !liste.ausgaenge.includes(ausgabe);

  return (
    <section id="e-sprache-geraete" aria-labelledby="h-sprache-geraete">
      <h2 id="h-sprache-geraete">Mikrofon und Ausgabe</h2>
      <div className="einstellung">
        <div className="einstellung-text">
          <label className="einstellung-name" htmlFor="geraet-mikrofon">
            Mikrofon
          </label>
          <span className="einstellung-beschreibung">
            Gilt für Diktat und Live-Modus. Wird nur auf diesem Gerät gespeichert.
          </span>
        </div>
        <div className="einstellung-wert zeile-knoepfe">
          <GespeichertMarke zeile="geraet-mikrofon" />
          <Wahl
            id="geraet-mikrofon"
            titel="Mikrofon"
            namen={liste?.eingaenge ?? []}
            standard={liste?.standard_eingang ?? null}
            gewaehlt={mikrofon}
            onWahl={waehleMikrofon}
          />
        </div>
      </div>
      <div className="geraet-pegel">
        <span className="pegel" role="meter" aria-label="Mikrofonpegel" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(pegel * 100)} data-testid="geraet-pegel">
          <span className="pegel-fuellung" style={{ width: `${Math.round(pegel * 100)}%` }} />
        </span>
        <span className="klein gedaempft">Sprich kurz: Der Balken sollte ausschlagen.</span>
      </div>
      {pegelFehler && (
        <p className="fehler" role="alert" data-testid="geraet-pegel-fehler">
          {pegelFehler}
        </p>
      )}
      {mikrofonFehlt && (
        <p className="klein gedaempft" role="status" data-testid="geraet-mikrofon-fehlt">
          „{mikrofon}“ ist nicht angeschlossen. Die App nimmt den Systemstandard.
        </p>
      )}
      <div className="einstellung">
        <div className="einstellung-text">
          <label className="einstellung-name" htmlFor="geraet-ausgabe">
            Ausgabe
          </label>
          <span className="einstellung-beschreibung">
            Gilt für Live-Modus und Vorlesen. Mit Kopfhörer hört das Mikrofon die Stimme nicht mit.
          </span>
        </div>
        <div className="einstellung-wert zeile-knoepfe">
          <GespeichertMarke zeile="geraet-ausgabe" />
          <Wahl
            id="geraet-ausgabe"
            titel="Ausgabe"
            namen={liste?.ausgaenge ?? []}
            standard={liste?.standard_ausgang ?? null}
            gewaehlt={ausgabe}
            onWahl={(n) => void waehleAusgabe(n)}
          />
          <button type="button" disabled={toent} onClick={() => void testton()} data-testid="geraet-testton">
            Testton
          </button>
        </div>
      </div>
      {ausgabeFehlt && (
        <p className="klein gedaempft" role="status" data-testid="geraet-ausgabe-fehlt">
          „{ausgabe}“ ist nicht angeschlossen. Die App nimmt den Systemstandard.
        </p>
      )}
      {fehler && (
        <p className="fehler" role="alert" data-testid="geraet-fehler">
          {fehler}
        </p>
      )}
    </section>
  );
}
