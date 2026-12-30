import { useEffect, useState, type FormEvent } from "react";
import { Schalter } from "../design/Schalter";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
            {t("Nachrichten auf „Heute“", 'News on "Home"')}
          </Schalter>
        </div>
      </div>
      {stand && stand.themen.length > 0 && (
        <ThemenChips
          themen={stand.themen}
          onWechsel={(th, an) => void aendere(nachrichtenThemaSetzen(th, an))}
        />
      )}
      <ul className="nachrichten-quellen" aria-label={t("Quellen", "Sources")}>
        {stand?.quellen.map((q) => (
          <li key={q.adresse}>
            <span className="nachrichten-quelle-text">
              <span className="einstellung-name">{q.name}</span>
              <span className="klein gedaempft">
                {q.thema} · {q.adresse}
              </span>
              {stand.an && q.hakt && (
                <span className="klein gedaempft">
                  {t("Zuletzt kam von hier kein Feed an.", "No feed arrived from here recently.")}
                </span>
              )}
            </span>
            <button type="button" onClick={() => void aendere(nachrichtenQuelleEntfernen(q.adresse))}>
              {t("Entfernen", "Remove")}
            </button>
          </li>
        ))}
      </ul>
      <form className="nachrichten-neu" onSubmit={(e) => void fuegeHinzu(e)} data-testid="nachrichten-neu">
        <input
          aria-label={t("Name der Quelle", "Source name")}
          autoComplete="off"
          placeholder={t("Name", "Name")}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <input
          aria-label={t("Adresse des Feeds", "Feed URL")}
          autoComplete="off"
          spellCheck={false}
          placeholder="https://…"
          value={adresse}
          onChange={(e) => setAdresse(e.target.value)}
        />
        <input
          aria-label={t("Thema", "Topic")}
          autoComplete="off"
          placeholder={t("Thema", "Topic")}
          list="nachrichten-themenliste"
          value={thema}
          onChange={(e) => setThema(e.target.value)}
        />
        <datalist id="nachrichten-themenliste">
          {stand?.themen.map((th) => <option key={th.name} value={th.name} />)}
        </datalist>
        <button type="submit" disabled={!stand || !name.trim() || !adresse.trim() || !thema.trim()}>
          {t("Hinzufügen", "Add")}
        </button>
      </form>
      <p className="klein gedaempft" aria-live="polite">
        {meldung ?? ""}
      </p>
    </div>
  );
}
