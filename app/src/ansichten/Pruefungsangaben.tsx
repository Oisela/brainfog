import { useState } from "react";
import {
  hilfsmittelSetzen,
  pruefungsdatumSetzen,
  prueferSetzen,
  termineSetzen,
  type FachAngaben,
  type FachZeile,
  type Termin,
} from "../api";
import { formSetzen, taschenrechnerSetzen, type Form } from "../cortex/fachApi";
import { Bearbeitfeld } from "./Bearbeiten";
import { datumText } from "./faecher-darstellung";
import { HILFSMITTEL_MODI, hilfsmittelText } from "./pruefungen-darstellung";

/** Under the title of a subject; a subject without an exam shows nothing here. */
export function AngabenZeile({ angaben }: { angaben: FachAngaben | undefined }) {
  if (!angaben) return null;
  const erlaubt = hilfsmittelText(angaben.hilfsmittel);
  const termine = angaben.termine.map((t) => [datumText(t.datum), t.text].filter(Boolean).join(", ")).join(" · ");
  return (
    <dl className="fach-angaben klein">
      {angaben.prof && (
        <div>
          <dt>Erster Prüfer</dt>
          <dd>{angaben.prof}</dd>
        </div>
      )}
      {erlaubt && (
        <div>
          <dt>Erlaubt</dt>
          <dd>{erlaubt}</dd>
        </div>
      )}
      {termine && (
        <div>
          <dt>Weitere Termine</dt>
          <dd>{termine}</dd>
        </div>
      )}
    </dl>
  );
}

/**
 * The exam details of a subject in edit mode: folded while empty, because a subject outside
 * university has no use for them.
 */
export function Pruefungsangaben({
  fach,
  onGeaendert,
  immerOffen = false,
}: {
  fach: FachZeile;
  onGeaendert: () => void;
  /** In the tab "Prüfung" (0.8.20, S5) the details are what the page is about. */
  immerOffen?: boolean;
}) {
  const a = fach.angaben;
  const [offen] = useState(immerOffen || Boolean(fach.datum || a));
  const form = a?.form ?? {};
  const [fehler, setFehler] = useState<string | null>(null);
  const termine = a?.termine ?? [];
  const h = a?.hilfsmittel ?? null;

  async function setzeTermine(neu: readonly Termin[]) {
    await termineSetzen(fach.id, neu);
    onGeaendert();
  }

  /** Calculator and form log their change in the core like every exam detail. */
  async function setze(tu: () => Promise<void>, durchreichen = false) {
    try {
      await tu();
      setFehler(null);
      onGeaendert();
    } catch (e) {
      if (durchreichen) {
        setFehler(null);
        throw e;
      }
      setFehler(e instanceof Error ? e.message : String(e));
    }
  }

  const setzeForm = (teil: Partial<Form>, durchreichen = false) =>
    setze(() => formSetzen(fach.id, { ...form, ...teil }), durchreichen);
  /** Only positive whole numbers without suffixes fit the core's `dauer` (> 0) and `punkte` (> 0). */
  const zahl = (t: string) => {
    const s = t.trim();
    if (!s) return null;
    if (!/^\d+$/.test(s)) throw new Error("Bitte eine ganze Zahl ab 1.");
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n > 4_294_967_295) throw new Error("Die Zahl ist zu groß.");
    if (n < 1) throw new Error("Bitte eine ganze Zahl ab 1.");
    return n;
  };
  const tr = a?.taschenrechner ?? null;

  async function setzeModus(modus: string) {
    try {
      await hilfsmittelSetzen(fach.id, modus || null, h?.text ?? null);
      setFehler(null);
      onGeaendert();
    } catch (e) {
      setFehler(String(e));
    }
  }

  return (
    <details className="pruefungsangaben" open={offen}>
      <summary>Prüfungsangaben</summary>
      <div className="pruefungsangaben-felder">
        <label>
          <span className="etikett">Prüfungstermin</span>
          <Bearbeitfeld
            name="Prüfungstermin"
            art="date"
            wert={fach.datum ?? ""}
            onSpeichern={async (d) => {
              await pruefungsdatumSetzen(fach.id, d);
              onGeaendert();
            }}
          />
        </label>
        <label>
          <span className="etikett">Erster Prüfer</span>
          <Bearbeitfeld
            name="Erster Prüfer"
            wert={a?.prof ?? ""}
            onSpeichern={async (name) => {
              await prueferSetzen(fach.id, name);
              onGeaendert();
            }}
          />
        </label>
        <label>
          <span className="etikett">Was du benutzen darfst</span>
          <select aria-label="Art der Hilfsmittel" value={h?.modus ?? ""} onChange={(e) => void setzeModus(e.target.value)}>
            <option value="">Nicht angegeben</option>
            {HILFSMITTEL_MODI.map((m) => (
              <option key={m.modus} value={m.modus}>
                {m.text}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="etikett">Genauer</span>
          <Bearbeitfeld
            name="Hilfsmittel genauer"
            wert={h?.text ?? ""}
            platzhalter="z. B. A4 handschriftlich, Taschenrechner"
            onSpeichern={async (text) => {
              await hilfsmittelSetzen(fach.id, h?.modus ?? null, text || null);
              onGeaendert();
            }}
          />
        </label>
        <label>
          <span className="etikett">Taschenrechner</span>
          <select
            aria-label="Taschenrechner"
            value={tr === null ? "" : tr ? "ja" : "nein"}
            onChange={(e) => void setze(() => taschenrechnerSetzen(fach.id, e.target.value ? e.target.value === "ja" : null))}
          >
            <option value="">Nicht angegeben</option>
            <option value="ja">erlaubt</option>
            <option value="nein">nicht erlaubt</option>
          </select>
        </label>
        <label>
          <span className="etikett">Form</span>
          <select aria-label="Form der Prüfung" value={form.art ?? ""} onChange={(e) => void setzeForm({ art: e.target.value || null })}>
            <option value="">Nicht angegeben</option>
            <option value="schriftlich">schriftlich</option>
            <option value="muendlich">mündlich</option>
          </select>
        </label>
        <label>
          <span className="etikett">Minuten</span>
          <Bearbeitfeld name="Dauer in Minuten" wert={form.dauer?.toString() ?? ""} onSpeichern={(t) => setze(() => formSetzen(fach.id, { ...form, dauer: zahl(t) }), true)} />
        </label>
        <label>
          <span className="etikett">Punkte</span>
          <Bearbeitfeld name="Punkte" wert={form.punkte?.toString() ?? ""} onSpeichern={(t) => setze(() => formSetzen(fach.id, { ...form, punkte: zahl(t) }), true)} />
        </label>
        <label>
          <span className="etikett">Aufgaben</span>
          <Bearbeitfeld
            name="Form genauer"
            wert={form.text ?? ""}
            platzhalter="z. B. fünf Rechenaufgaben"
            onSpeichern={(t) => setzeForm({ text: t || null }, true)}
          />
        </label>
      </div>
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      <div className="termine">
        <span className="etikett">Weitere Termine</span>
        <ul className="liste-schlicht">
          {termine.map((t, i) => (
            <li key={`${t.datum}-${i}`}>
              <Bearbeitfeld
                name={`Termin ${datumText(t.datum)}`}
                art="date"
                wert={t.datum}
                onSpeichern={(d) =>
                  setzeTermine(d ? termine.map((x, k) => (k === i ? { ...x, datum: d } : x)) : termine.filter((_, k) => k !== i))
                }
              />
              <Bearbeitfeld
                name={`Notiz zu ${datumText(t.datum)}`}
                wert={t.text ?? ""}
                platzhalter="z. B. 2. Antritt"
                onSpeichern={(text) => setzeTermine(termine.map((x, k) => (k === i ? { ...x, text: text || null } : x)))}
              />
              <button
                aria-label={`Termin ${datumText(t.datum)} entfernen`}
                onClick={() => void setzeTermine(termine.filter((_, k) => k !== i)).catch((e) => setFehler(String(e)))}
              >
                Entfernen
              </button>
            </li>
          ))}
        </ul>
        {/* A new key per entry empties the field again once a date went in. */}
        <Bearbeitfeld
          key={termine.length}
          name="Neuer Termin"
          art="date"
          wert=""
          onSpeichern={(d) => (d ? setzeTermine([...termine, { datum: d, text: null }]) : Promise.resolve())}
        />
      </div>
    </details>
  );
}
