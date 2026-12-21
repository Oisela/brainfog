import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BrettKopf } from "../../../typen/BrettKopf";
import { Dialog } from "../design/Dialog";
import { neueId, tauriBrettApi, useBrett, type BrettApi, type BrettEreignis } from "./api";
import { schreibeMessung } from "../layout/messung";
import { BEISPIEL, brettMit, grossesBrett, PROBE_STUFEN } from "./beispiel";
import { messreihe } from "./probeReihe";
import { BrettFlaeche } from "./BrettFlaeche";

// Probe of the board surface with test data (B2) and the real boards of the vault (B3), only in a
// test vault. It goes away once the board sits in the tutor.
export function BrettProbe({ api = tauriBrettApi }: { api?: BrettApi }) {
  const [offen, setOffen] = useState(false);
  const [bretter, setBretter] = useState<BrettKopf[] | null>(null);
  const [brett, setBrett] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [legtAn, setLegtAn] = useState(false);
  const legtAnRef = useRef(false);
  const aktiv = useRef(true);
  useEffect(() => {
    aktiv.current = true;
    return () => {
      aktiv.current = false;
    };
  }, []);
  const laden = useCallback(
    () =>
      api.liste().then(
        (l) => {
          if (aktiv.current) setBretter(l);
        },
        (e) => {
          if (aktiv.current) setFehler(String(e));
        },
      ),
    [api],
  );
  useEffect(() => void laden(), [laden]);

  const probeAnlegen = async () => {
    if (legtAnRef.current) return;
    legtAnRef.current = true;
    setLegtAn(true);
    setFehler(null);
    try {
      const kopf = await api.anlegen("Probe-Brett");
      if (!aktiv.current) return;
      await laden();
      if (!aktiv.current) return;
      setBrett(kopf.id);
      // One line after another, so the open board shows each one arriving through the watch.
      for (const e of probeEreignisse()) {
        await new Promise((r) => setTimeout(r, PAUSE_MS));
        if (!aktiv.current) return;
        await api.anhaengen(kopf.id, e);
      }
    } catch (e) {
      if (aktiv.current) setFehler(String(e));
    } finally {
      legtAnRef.current = false;
      if (aktiv.current) setLegtAn(false);
    }
  };

  return (
    <section aria-labelledby="h-brett-probe">
      <h2 id="h-brett-probe">Brett-Probe</h2>
      <p className="gedaempft">Probe der Brett-Fläche mit Testdaten und den Brettern dieses Vaults, nur im Test-Vault. Sie verschwindet, wenn das Brett im Tutor ist.</p>
      <button type="button" onClick={() => setOffen(true)}>
        Brett-Probe öffnen
      </button>
      <h3>Bretter in diesem Vault</h3>
      {bretter === null ? (
        <p className="gedaempft">lädt …</p>
      ) : bretter.length === 0 ? (
        <p className="gedaempft">Noch keine Bretter.</p>
      ) : (
        <ul className="brett-probe-liste">
          {bretter.map((b) => (
            <li key={b.id}>
              <button type="button" onClick={() => setBrett(b.id)}>
                {b.titel} öffnen
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={probeAnlegen} disabled={legtAn}>
        Probe-Brett anlegen
      </button>
      {fehler && (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      )}
      {offen && <ProbeFenster onSchliessen={() => setOffen(false)} />}
      {brett && <EchtesBrett api={api} id={brett} onSchliessen={() => setBrett(null)} />}
    </section>
  );
}

export const PAUSE_MS = 700;

/** A few lines as the app writes them, `wer: ich`, for the probe board. */
export function probeEreignisse(): BrettEreignis[] {
  const [titel, kasten, formel] = [neueId(), neueId(), neueId()];
  return [
    { art: "brett_lege", wer: "ich", schritt: 1, satz: "Ein Brett, das die Probe selbst beschreibt.", element: { art: "text", id: titel, groesse: "gross", text: "Probe-Brett", x: 4, y: 2 } },
    { art: "brett_lege", wer: "ich", schritt: 1, element: { art: "kasten", id: kasten, titel: "Ein Kasten", b: 50, h: 24, x: 2, y: 10 } },
    { art: "brett_lege", wer: "ich", schritt: 2, element: { art: "formel", id: formel, formel: "$E = mc^2$", x: 70, y: 18 } },
    { art: "brett_verbinde", wer: "ich", id: neueId(), von: formel, nach: kasten, text: "gehört dazu" },
  ];
}

/** A real board of the vault, live: what another process appends shows up here. */
function EchtesBrett({ api, id, onSchliessen }: { api: BrettApi; id: string; onSchliessen: () => void }) {
  const { stand, fehler } = useBrett(api, id);
  return (
    <Dialog className="dialog brett-probe" label="Brett" onSchliessen={onSchliessen} portal>
      <div className="brett-probe-kopf">
        <h2>
          {stand?.titel ?? "Brett"} <span className="chip">live</span>
        </h2>
        {stand && stand.gemeldet.length > 0 && (
          <span className="gedaempft">
            {stand.gemeldet.length} {stand.gemeldet.length === 1 ? "Zeile" : "Zeilen"} übersprungen
          </span>
        )}
        <button type="button" onClick={onSchliessen}>
          Schließen
        </button>
      </div>
      {fehler ? (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      ) : stand ? (
        <BrettFlaeche stand={stand} />
      ) : (
        <p className="gedaempft">lädt …</p>
      )}
    </Dialog>
  );
}

function ProbeFenster({ onSchliessen }: { onSchliessen: () => void }) {
  const [gross, setGross] = useState(false);
  // The series (TE4): the stage being drawn, `null` outside it.
  const [stufe, setStufe] = useState<number | null>(null);
  const stand = useMemo(() => (stufe !== null ? brettMit(stufe) : gross ? grossesBrett() : BEISPIEL), [gross, stufe]);
  const fertig = useRef<((ms: number) => void) | null>(null);
  const [reihe, setReihe] = useState<string | null>(null);

  // Time from the switch to the first painted frame, for the load measurement in the PR.
  const start = useRef(performance.now());
  const [ms, setMs] = useState<number | null>(null);
  const aktiv = useRef(true);
  useEffect(() => {
    aktiv.current = true;
    return () => {
      aktiv.current = false;
    };
  }, []);
  useLayoutEffect(() => {
    let f1 = 0;
    let f2 = 0;
    f1 = requestAnimationFrame(() => {
      f2 = requestAnimationFrame(() => {
        if (!aktiv.current) return;
        const dauer = performance.now() - start.current;
        setMs(Math.round(dauer));
        fertig.current?.(dauer);
        fertig.current = null;
      });
    });
    return () => {
      cancelAnimationFrame(f1);
      cancelAnimationFrame(f2);
    };
  }, [stand]);
  const messen = async () => {
    setReihe("misst …");
    const text = await messreihe(PROBE_STUFEN, (n) => {
      start.current = performance.now();
      return new Promise<number>((ok) => {
        fertig.current = ok;
        setStufe(n);
      });
    });
    if (!aktiv.current) return;
    setStufe(null);
    setReihe(text);
    void schreibeMessung("Brett-Probe", text);
  };
  const wechsle = (g: boolean) => {
    start.current = performance.now();
    setMs(null);
    setGross(g);
  };

  return (
    <Dialog className="dialog brett-probe" label="Brett-Probe" onSchliessen={onSchliessen} portal>
      <div className="brett-probe-kopf">
        <h2>
          Brett-Probe <span className="chip">Probe</span>
        </h2>
        <span className="auswahl" role="group" aria-label="Brett">
          <button type="button" aria-pressed={!gross} onClick={() => wechsle(false)}>
            Beispiel-Brett
          </button>
          <button type="button" aria-pressed={gross} onClick={() => wechsle(true)}>
            300 Elemente
          </button>
        </span>
        <button type="button" onClick={() => void messen()} disabled={reihe === "misst …"}>
          Messreihe 50/200/500
        </button>
        {reihe && (
          <span className="gedaempft" data-testid="brett-reihe">
            {reihe}
          </span>
        )}
        <span className="gedaempft" data-testid="brett-erstes-bild">
          {ms === null ? "zeichnet …" : `erstes Bild nach ${ms} ms`}
        </span>
        <button type="button" onClick={onSchliessen}>
          Schließen
        </button>
      </div>
      {/* The whole board for the load measurement; steps play in the tutor window (BrettAbspielen). */}
      <BrettFlaeche stand={stand} />
    </Dialog>
  );
}
