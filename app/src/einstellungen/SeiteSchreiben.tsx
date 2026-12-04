import { useEffect, useState, type ReactNode } from "react";
import {
  hinweisStufe,
  merkeHinweisStufe,
  merkeSchweizerSs,
  merkeSprungTaste,
  schweizerSs,
  sprungTaste,
  tasteErlaubt,
  type Hinweis,
  type Taste,
} from "../schreiben/reparatur";
import { merkeStartStufe, startStufe, STUFEN, type Stufe } from "../schreiben/stufe";
import { GespeichertMarke, useGespeichert } from "./gespeichert";

const HINWEISE: readonly { id: Hinweis; titel: string }[] = [
  { id: "aus", titel: "nur Farbe" },
  { id: "grob", titel: "grob" },
  { id: "genau", titel: "genau" },
  { id: "frage", titel: "Frage" },
];

const SCHREIBUNGEN: readonly { id: "ss-nein" | "ss-ja"; titel: string }[] = [
  { id: "ss-nein", titel: "ß" },
  { id: "ss-ja", titel: "ss" },
];

/** The key as the jump key: what it types („§“), else its name („F2“). */
export function tasteAus(e: Pick<KeyboardEvent, "code" | "key">): Taste {
  return { code: e.code, label: e.key.length === 1 ? e.key : e.code };
}

/** Einstellungen › Schreiben (0.8.30, feature 8): all per device, stored at once. */
export function SeiteSchreiben() {
  const { melde } = useGespeichert();
  const [taste, setTaste] = useState(sprungTaste);
  const [wartet, setWartet] = useState(false);
  const [tasteFehler, setTasteFehler] = useState<string | null>(null);
  const [hinweis, setHinweis] = useState(hinweisStufe);
  const [stufe, setStufe] = useState(startStufe);
  const [ss, setSs] = useState(schweizerSs);

  // While waiting, the next key belongs to this row only: no shortcut of the app may fire.
  useEffect(() => {
    if (!wartet) return;
    function fang(e: KeyboardEvent) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setWartet(false);
        return;
      }
      if (!tasteErlaubt(e.code, e.key) || e.ctrlKey || e.metaKey || e.altKey) {
        setTasteFehler("Diese Taste tippt oder bewegt den Cursor. Nimm eine andere.");
        return;
      }
      const neu = tasteAus(e);
      merkeSprungTaste(neu);
      setTaste(neu);
      setWartet(false);
      setTasteFehler(null);
      melde("sprungtaste");
    }
    window.addEventListener("keydown", fang, true);
    return () => window.removeEventListener("keydown", fang, true);
  }, [wartet, melde]);

  return (
    <section id="e-schreiben" aria-labelledby="h-schreiben">
      <h2 id="h-schreiben">Schreib-Coach</h2>
      <Reihe zeile="sprungtaste" name="Taste zum Springen" hilfe="Springt zur nächsten Marke.">
        {wartet ? (
          <span className="gedaempft" role="status" data-testid="sprungtaste-wartet">
            Drück die neue Taste (Esc bricht ab)
          </span>
        ) : (
          <kbd data-testid="sprungtaste">{taste.label}</kbd>
        )}
        <button
          type="button"
          onClick={() => {
            setTasteFehler(null);
            setWartet((w) => !w);
          }}
        >
          {wartet ? "Abbrechen" : "Ändern"}
        </button>
      </Reihe>
      {tasteFehler && (
        <p className="klein gedaempft" role="alert">
          {tasteFehler}
        </p>
      )}
      <Reihe zeile="hinweis" name="Hinweis beim Sprung" hilfe="Die Lösung kommt immer erst beim zweiten Mal.">
        <Wahl
          name="Hinweis beim Sprung"
          wahl={HINWEISE}
          an={hinweis}
          onWahl={(h) => {
            setHinweis(h);
            merkeHinweisStufe(h);
            melde("hinweis");
          }}
        />
      </Reihe>
      <Reihe zeile="stufe" name="Coach beim Öffnen" hilfe="Mit welcher Stufe ein Text startet.">
        <Wahl
          name="Coach beim Öffnen"
          wahl={STUFEN}
          an={stufe}
          onWahl={(s: Stufe) => {
            setStufe(s);
            merkeStartStufe(s);
            melde("stufe");
          }}
        />
      </Reihe>
      <Reihe zeile="ss" name="ß oder ss" hilfe="Ob „Straße“ oder „Strasse“ richtig ist.">
        <Wahl
          name="ß oder ss"
          wahl={SCHREIBUNGEN}
          an={ss ? "ss-ja" : "ss-nein"}
          onWahl={(w) => {
            const an = w === "ss-ja";
            setSs(an);
            merkeSchweizerSs(an);
            melde("ss");
          }}
        />
      </Reihe>
    </section>
  );
}

function Reihe({ zeile, name, hilfe, children }: { zeile: string; name: string; hilfe: string; children: ReactNode }) {
  return (
    <div className="einstellung">
      <div className="einstellung-text">
        <span className="einstellung-name">{name}</span>
        <span className="einstellung-beschreibung">{hilfe}</span>
      </div>
      <div className="einstellung-wert zeile-knoepfe">
        <GespeichertMarke zeile={zeile} />
        {children}
      </div>
    </div>
  );
}

function Wahl<T extends string>({
  name,
  wahl,
  an,
  onWahl,
}: {
  name: string;
  wahl: readonly { id: T; titel: string }[];
  an: T;
  onWahl: (id: T) => void;
}) {
  return (
    <span className="auswahl" role="group" aria-label={name}>
      {wahl.map((w) => (
        <button key={w.id} type="button" aria-pressed={an === w.id} onClick={() => onWahl(w.id)}>
          {w.titel}
        </button>
      ))}
    </span>
  );
}
