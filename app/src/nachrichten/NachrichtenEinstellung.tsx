import { useEffect, useState, type FormEvent } from "react";
import { Schalter } from "../design/Schalter";
import { fehlerText } from "../einstellungen/meldungen";
import {
  nachrichtenAnSetzen,
  nachrichtenQuelleEntfernen,
  nachrichtenQuelleHinzufuegen,
  nachrichtenStand,
  nachrichtenThemaSetzen,
  type NachrichtenStand,
} from "./befehle";
import { ThemenChips } from "./Nachrichten";
import "./nachrichten.css";

/** On and off, topics and sources. The sources show while off too: the yes says what it opens. */
export function NachrichtenEinstellung() {
  const [stand, setStand] = useState<NachrichtenStand | null>(null);
  const [name, setName] = useState("");
  const [adresse, setAdresse] = useState("");
  const [thema, setThema] = useState("");
  const [meldung, setMeldung] = useState<string | null>(null);

  useEffect(() => {
    let aktiv = true;
    nachrichtenStand().then(
      (s) => aktiv && setStand(s),
      (e) => aktiv && setMeldung(fehlerText(e)),
    );
    return () => {
      aktiv = false;
    };
  }, []);

  async function aendere(schritt: Promise<NachrichtenStand>) {
    setMeldung(null);
    try {
      setStand(await schritt);
      return true;
    } catch (e) {
      setMeldung(fehlerText(e));
      return false;
    }
  }

  async function fuegeHinzu(e: FormEvent) {
    e.preventDefault();
    if (await aendere(nachrichtenQuelleHinzufuegen(name, adresse, thema))) {
      setName("");
      setAdresse("");
      setThema("");
    }
  }

  return (
    <div className="nachrichten-einstellung" data-testid="nachrichten-einstellung">
      <div className="einstellung">
        <div className="einstellung-text">
          <Schalter
            an={stand?.an ?? false}
            disabled={!stand}
            onWechsel={(an) => void aendere(nachrichtenAnSetzen(an))}
          >
            Nachrichten auf „Heute“
          </Schalter>
        </div>
      </div>
      {stand && stand.themen.length > 0 && (
        <ThemenChips
          themen={stand.themen}
          onWechsel={(t, an) => void aendere(nachrichtenThemaSetzen(t, an))}
        />
      )}
      <ul className="nachrichten-quellen" aria-label="Quellen">
        {stand?.quellen.map((q) => (
          <li key={q.adresse}>
            <span className="nachrichten-quelle-text">
              <span className="einstellung-name">{q.name}</span>
              <span className="klein gedaempft">
                {q.thema} · {q.adresse}
              </span>
              {stand.an && q.hakt && <span className="klein gedaempft">Zuletzt kam von hier kein Feed an.</span>}
            </span>
            <button type="button" onClick={() => void aendere(nachrichtenQuelleEntfernen(q.adresse))}>
              Entfernen
            </button>
          </li>
        ))}
      </ul>
      <form className="nachrichten-neu" onSubmit={(e) => void fuegeHinzu(e)} data-testid="nachrichten-neu">
        <input
          aria-label="Name der Quelle"
          autoComplete="off"
          placeholder="Name"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label="Adresse des Feeds"
          autoComplete="off"
          spellCheck={false}
          placeholder="https://…"
          value={adresse}
          onChange={(e) => setAdresse(e.target.value)}
        />
        <input
          aria-label="Thema"
          autoComplete="off"
          placeholder="Thema"
          list="nachrichten-themenliste"
          value={thema}
          onChange={(e) => setThema(e.target.value)}
        />
        <datalist id="nachrichten-themenliste">
          {stand?.themen.map((t) => <option key={t.name} value={t.name} />)}
        </datalist>
        <button type="submit" disabled={!stand || !name.trim() || !adresse.trim() || !thema.trim()}>
          Hinzufügen
        </button>
      </form>
      <p className="klein gedaempft" aria-live="polite">
        {meldung ?? ""}
      </p>
    </div>
  );
}
