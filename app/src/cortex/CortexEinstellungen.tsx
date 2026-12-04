import { useEffect, useState, type FormEvent } from "react";
import { Hilfe } from "../design/Hilfe";
import {
  behaltensratenLesen,
  behaltensratenSetzen,
  grenzeJeTagLesen,
  grenzeTagSetzen,
  type Behaltensraten,
  type Wichtigkeit,
} from "./befehle";
import { rateAusEingabe, rateText, STUFEN, tagAusEingabe, WOCHENTAGE } from "./darstellung";

type Meldung = { text: string; fehler: boolean } | null;

/** The target retention of the three importances, saved together. */
export function StufenZahlen() {
  const [eingabe, setEingabe] = useState<Record<Wichtigkeit, string> | null>(null);
  const [meldung, setMeldung] = useState<Meldung>(null);

  useEffect(() => {
    let aktiv = true;
    behaltensratenLesen().then(
      (r) =>
        aktiv && setEingabe({ muss: rateText(r.muss), behalten: rateText(r.behalten), nicht_vergessen: rateText(r.nicht_vergessen) }),
      (e) => aktiv && setMeldung({ text: String(e), fehler: true }),
    );
    return () => {
      aktiv = false;
    };
  }, []);

  async function speichere(e: FormEvent) {
    e.preventDefault();
    if (!eingabe) return;
    const raten: Partial<Behaltensraten> = {};
    for (const s of STUFEN) {
      const g = rateAusEingabe(eingabe[s.wert]);
      if ("fehler" in g) {
        setMeldung({ text: `${s.name}: ${g.fehler}`, fehler: true });
        return;
      }
      raten[s.wert] = g.rate;
    }
    try {
      await behaltensratenSetzen(raten as Behaltensraten);
      setMeldung({ text: "Gespeichert.", fehler: false });
    } catch (err) {
      setMeldung({ text: String(err), fehler: true });
    }
  }

  return (
    <form onSubmit={(e) => void speichere(e)} data-testid="stufen-zahlen">
      {STUFEN.map((s) => (
        <div className="einstellung" key={s.wert}>
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor={`rate-${s.wert}`}>
              {s.name}
            </label>
          </div>
          <div className="einstellung-wert">
            <input
              id={`rate-${s.wert}`}
              inputMode="decimal"
              autoComplete="off"
              size={5}
              value={eingabe?.[s.wert] ?? ""}
              disabled={!eingabe}
              onChange={(e) => {
                setEingabe((alt) => alt && { ...alt, [s.wert]: e.target.value });
                setMeldung(null);
              }}
            />
          </div>
        </div>
      ))}
      <div className="zeile-knoepfe">
        <button type="submit" disabled={!eingabe}>
          Speichern
        </button>
        <span className={meldung?.fehler ? "klein fehler" : "klein gedaempft"} aria-live="polite">
          {meldung?.text}
        </span>
      </div>
    </form>
  );
}

/** One limit per weekday, saved on leaving a field; empty means the daily limit. */
export function LernzeitJeTag() {
  const [eingabe, setEingabe] = useState<string[] | null>(null);
  const [gespeichert, setGespeichert] = useState<(number | null)[]>([]);
  const [meldung, setMeldung] = useState<Meldung>(null);

  useEffect(() => {
    let aktiv = true;
    grenzeJeTagLesen().then(
      (t) => {
        if (!aktiv) return;
        setGespeichert(t);
        setEingabe(t.map((m) => (m === null ? "" : String(m))));
      },
      (e) => aktiv && setMeldung({ text: String(e), fehler: true }),
    );
    return () => {
      aktiv = false;
    };
  }, []);

  async function speichere(tag: number, text: string) {
    const g = tagAusEingabe(text);
    if ("fehler" in g) {
      setMeldung({ text: `${WOCHENTAGE[tag]}: ${g.fehler}`, fehler: true });
      return;
    }
    if (g.minuten === gespeichert[tag]) return;
    try {
      await grenzeTagSetzen(tag, g.minuten);
      setGespeichert((alt) => alt.map((m, i) => (i === tag ? g.minuten : m)));
      setMeldung({ text: `${WOCHENTAGE[tag]} gespeichert.`, fehler: false });
    } catch (err) {
      setMeldung({ text: String(err), fehler: true });
    }
  }

  return (
    <div className="stapel" data-testid="lernzeit-je-tag">
      <Hilfe name="Lernzeit je Wochentag" text="Minuten für diesen Wochentag, für alle Geräte. Leer: es gilt die Tagesobergrenze. 0: ein freier Tag.">
        <span className="einstellung-name">Lernzeit je Wochentag</span>
      </Hilfe>
      <div className="cortex-wochentage">
        {WOCHENTAGE.map((name, i) => (
          <label key={name}>
            <span className="klein">{name}</span>
            <span className="minuten-feld">
              <input
                inputMode="numeric"
                autoComplete="off"
                placeholder="–"
                aria-label={`Lernzeit am ${name} in Minuten`}
                value={eingabe?.[i] ?? ""}
                disabled={!eingabe}
                onChange={(e) => {
                  const wert = e.target.value;
                  setEingabe((alt) => alt && alt.map((x, k) => (k === i ? wert : x)));
                  setMeldung(null);
                }}
                onBlur={(e) => void speichere(i, e.target.value)}
              />
              <span className="gedaempft">min</span>
            </span>
          </label>
        ))}
      </div>
      <p className={meldung?.fehler ? "klein fehler" : "klein gedaempft"} aria-live="polite">
        {meldung?.text}
      </p>
    </div>
  );
}
