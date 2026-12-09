import { useState, useSyncExternalStore } from "react";
import { Dialog } from "../../design/Dialog";
import { Text } from "../karten";
import { messen, type OffeneMessung } from "./messen";
import type { EinstufungsAntwort } from "../../../../typen/EinstufungsAntwort";
import type { EinstufungsFrage } from "../../../../typen/EinstufungsFrage";
import "./messen.css";

type Antworten = Record<string, { gewaehlt?: number[]; eingabe?: string }>;

const beantwortet = (f: EinstufungsFrage, a: Antworten[string] | undefined) =>
  f.eingabe ? !!a?.eingabe?.trim() : (a?.gewaehlt?.length ?? 0) > 0;

function Frage({ f, a, setze }: { f: EinstufungsFrage; a: Antworten[string] | undefined; setze: (a: Antworten[string]) => void }) {
  const mehrere = f.richtig.length > 1;
  return (
    <fieldset className="messen-frage">
      <legend>
        <Text text={f.frage} />
      </legend>
      {f.eingabe ? (
        <input type="text" aria-label="Deine Antwort" value={a?.eingabe ?? ""} onChange={(e) => setze({ eingabe: e.target.value })} />
      ) : (
        f.optionen.map((o) => {
          const an = a?.gewaehlt?.includes(o.index) ?? false;
          return (
            <label key={o.index} className="messen-option">
              <input
                type={mehrere ? "checkbox" : "radio"}
                name={f.id}
                checked={an}
                onChange={() => {
                  const alt = a?.gewaehlt ?? [];
                  setze({ gewaehlt: mehrere ? (an ? alt.filter((i) => i !== o.index) : [...alt, o.index]) : [o.index] });
                }}
              />
              <Text text={o.text} />
            </label>
          );
        })
      )}
    </fieldset>
  );
}

function Fenster({ o }: { o: OffeneMessung }) {
  const [antworten, setAntworten] = useState<Antworten>({});
  const [fehler, setFehler] = useState<string | null>(null);
  const [sendet, setSendet] = useState(false);
  const fertig = o.messung.fragen.every((f) => beantwortet(f, antworten[f.id]));
  const abgeben = async () => {
    setSendet(true);
    setFehler(null);
    const liste: EinstufungsAntwort[] = o.messung.fragen.map((f) => ({ frage: f.id, ...antworten[f.id] }));
    try {
      await messen.abgeben(o.key, liste);
    } catch (e) {
      setFehler(String(e));
      setSendet(false);
    }
  };
  return (
    <Dialog className="messen-fenster" label="Messen" portal onSchliessen={() => messen.zeige(o.key, false)}>
      <div className="messen-kopf">
        <h2>Messen</h2>
        <button type="button" className="messen-zu" aria-label="Später" title="Später, die Marke oben holt es zurück" onClick={() => messen.zeige(o.key, false)}>
          ×
        </button>
      </div>
      <p className="gedaempft">
        {o.messung.thema.titel}: kurz prüfen, was schon sitzt. Danach passt der Tutor die Kacheln an.
      </p>
      {o.messung.fragen.map((f) => (
        <Frage key={f.id} f={f} a={antworten[f.id]} setze={(a) => setAntworten((x) => ({ ...x, [f.id]: a }))} />
      ))}
      {fehler && <p role="alert">{fehler}</p>}
      <div className="messen-fuss">
        <button type="button" className="primaer" disabled={!fertig || sendet} onClick={() => void abgeben()}>
          Abgeben
        </button>
      </div>
    </Dialog>
  );
}

/** The window „Messen“ (NO7), over every page; only one at a time, the others wait under their marks. */
export function MessenFenster() {
  const offene = useSyncExternalStore(messen.abonniere, messen.offene);
  const o = offene.find((x) => x.sichtbar);
  return o ? <Fenster key={o.key} o={o} /> : null;
}
