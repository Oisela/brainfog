import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { BrettKopf } from "../../../typen/BrettKopf";
import { Dialog } from "../design/Dialog";
import { pl, uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { neueId, tauriBrettApi, useBrett, type BrettApi, type BrettEreignis } from "./api";
import { schreibeMessung } from "../layout/messung";
import { BEISPIEL, brettMit, grossesBrett, PROBE_STUFEN } from "./beispiel";
import { messreihe } from "./probeReihe";
import { BrettFlaeche } from "./BrettFlaeche";

// Probe of the board surface with test data (B2) and the real boards of the vault (B3), only in a
// test vault. It goes away once the board sits in the tutor.
export function BrettProbe({ api = tauriBrettApi }: { api?: BrettApi }) {
  const [sprache] = useAppSprache();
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
      <h2 id="h-brett-probe">{uebersetze(sprache, "Brett-Probe", "Board probe")}</h2>
      <p className="gedaempft">
        {uebersetze(
          sprache,
          "Probe der Brett-Fläche mit Testdaten und den Brettern dieses Vaults, nur im Test-Vault. Sie verschwindet, wenn das Brett im Tutor ist.",
          "Board surface probe with test data and boards from this vault, only in a test vault.",
        )}
      </p>
      <button type="button" onClick={() => setOffen(true)}>
        {uebersetze(sprache, "Brett-Probe öffnen", "Open board probe")}
      </button>
      <h3>{uebersetze(sprache, "Bretter in diesem Vault", "Boards in this vault")}</h3>
      {bretter === null ? (
        <p className="gedaempft">{uebersetze(sprache, "lädt …", "loading …")}</p>
      ) : bretter.length === 0 ? (
        <p className="gedaempft">{uebersetze(sprache, "Noch keine Bretter.", "No boards yet.")}</p>
      ) : (
        <ul className="brett-probe-liste">
          {bretter.map((b) => (
            <li key={b.id}>
              <button type="button" onClick={() => setBrett(b.id)}>
                {uebersetze(sprache, `${b.titel} öffnen`, `Open ${b.titel}`)}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" onClick={probeAnlegen} disabled={legtAn}>
        {uebersetze(sprache, "Probe-Brett anlegen", "Create probe board")}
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
  const [sprache] = useAppSprache();
  const { stand, fehler } = useBrett(api, id);
  return (
    <Dialog className="dialog brett-probe" label={uebersetze(sprache, "Brett", "Board")} onSchliessen={onSchliessen} portal>
      <div className="brett-probe-kopf">
        <h2>
          {stand?.titel ?? uebersetze(sprache, "Brett", "Board")} <span className="chip">live</span>
        </h2>
        {stand && stand.gemeldet.length > 0 && (
          <span className="gedaempft">
            {stand.gemeldet.length}{" "}
            {pl(sprache, stand.gemeldet.length, "Zeile übersprungen", "Zeilen übersprungen", "line skipped", "lines skipped")}
          </span>
        )}
        <button type="button" onClick={onSchliessen}>
          {uebersetze(sprache, "Schließen", "Close")}
        </button>
      </div>
      {fehler ? (
        <p className="fehler" role="alert">
          {fehler}
        </p>
      ) : stand ? (
        <BrettFlaeche stand={stand} />
      ) : (
        <p className="gedaempft">{uebersetze(sprache, "lädt …", "loading …")}</p>
      )}
    </Dialog>
  );
}

function ProbeFenster({ onSchliessen }: { onSchliessen: () => void }) {
  const [sprache] = useAppSprache();
  const [gross, setGross] = useState(false);
  // The series (TE4): the stage being drawn, `null` outside it.
  const [stufe, setStufe] = useState<number | null>(null);
  const stand = useMemo(() => (stufe !== null ? brettMit(stufe) : gross ? grossesBrett() : BEISPIEL), [gross, stufe]);
  const fertig = useRef<((ms: number) => void) | null>(null);
  const [reihe, setReihe] = useState<string | null>(null);
  const [misst, setMisst] = useState(false);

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
    setMisst(true);
    setReihe(uebersetze(sprache, "misst …", "measuring …"));
    const text = await messreihe(PROBE_STUFEN, (n) => {
      start.current = performance.now();
      return new Promise<number>((ok) => {
        fertig.current = ok;
        setStufe(n);
      });
    });
    if (!aktiv.current) return;
    setStufe(null);
    setMisst(false);
    setReihe(text);
    void schreibeMessung("Brett-Probe", text);
  };
  const wechsle = (g: boolean) => {
    start.current = performance.now();
    setMs(null);
    setGross(g);
  };

  return (
    <Dialog className="dialog brett-probe" label={uebersetze(sprache, "Brett-Probe", "Board probe")} onSchliessen={onSchliessen} portal>
      <div className="brett-probe-kopf">
        <h2>
          {uebersetze(sprache, "Brett-Probe", "Board probe")} <span className="chip">{uebersetze(sprache, "Probe", "Probe")}</span>
        </h2>
        <span className="auswahl" role="group" aria-label={uebersetze(sprache, "Brett", "Board")}>
          <button type="button" aria-pressed={!gross} onClick={() => wechsle(false)}>
            {uebersetze(sprache, "Beispiel-Brett", "Sample board")}
          </button>
          <button type="button" aria-pressed={gross} onClick={() => wechsle(true)}>
            {uebersetze(sprache, "300 Elemente", "300 elements")}
          </button>
        </span>
        <button type="button" onClick={() => void messen()} disabled={misst}>
          {uebersetze(sprache, "Messreihe 50/200/500", "Benchmark 50/200/500")}
        </button>
        {reihe && (
          <span className="gedaempft" data-testid="brett-reihe">
            {reihe}
          </span>
        )}
        <span className="gedaempft" data-testid="brett-erstes-bild">
          {ms === null ? uebersetze(sprache, "zeichnet …", "drawing …") : uebersetze(sprache, `erstes Bild nach ${ms} ms`, `first frame after ${ms} ms`)}
        </span>
        <button type="button" onClick={onSchliessen}>
          {uebersetze(sprache, "Schließen", "Close")}
        </button>
      </div>
      {/* The whole board for the load measurement; steps play in the tutor window (BrettAbspielen). */}
      <BrettFlaeche stand={stand} />
    </Dialog>
  );
}
