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
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";

const HILFSMITTEL_MODI_EN: Record<string, string> = {
  keine: "None",
  formelblatt: "Formula sheet",
  buch: "Open book",
  alles: "Anything",
};

/** Under the title of a subject; a subject without an exam shows nothing here. */
export function AngabenZeile({ angaben }: { angaben: FachAngaben | undefined }) {
  const [sprache] = useAppSprache();
  const tx = (de: string, en: string) => uebersetze(sprache, de, en);
  if (!angaben) return null;
  const erlaubt = hilfsmittelText(angaben.hilfsmittel);
  const termine = angaben.termine.map((t) => [datumText(t.datum), t.text].filter(Boolean).join(", ")).join(" · ");
  return (
    <dl className="fach-angaben klein">
      {angaben.prof && (
        <div>
          <dt>{tx("Erster Prüfer", "First examiner")}</dt>
          <dd>{angaben.prof}</dd>
        </div>
      )}
      {erlaubt && (
        <div>
          <dt>{tx("Erlaubt", "Allowed")}</dt>
          <dd>{erlaubt}</dd>
        </div>
      )}
      {termine && (
        <div>
          <dt>{tx("Weitere Termine", "More dates")}</dt>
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
  const [sprache] = useAppSprache();
  const tx = (de: string, en: string) => uebersetze(sprache, de, en);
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
    if (!/^\d+$/.test(s)) throw new Error(tx("Bitte eine ganze Zahl ab 1.", "Please enter a whole number ≥ 1."));
    const n = Number(s);
    if (!Number.isSafeInteger(n) || n > 4_294_967_295) throw new Error(tx("Die Zahl ist zu groß.", "The number is too large."));
    if (n < 1) throw new Error(tx("Bitte eine ganze Zahl ab 1.", "Please enter a whole number ≥ 1."));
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
      <summary>{tx("Prüfungsangaben", "Exam details")}</summary>
      <div className="pruefungsangaben-felder">
        <label>
          <span className="etikett">{tx("Prüfungstermin", "Exam date")}</span>
          <Bearbeitfeld
            name={tx("Prüfungstermin", "Exam date")}
            art="date"
            wert={fach.datum ?? ""}
            onSpeichern={async (d) => {
              await pruefungsdatumSetzen(fach.id, d);
              onGeaendert();
            }}
          />
        </label>
        <label>
          <span className="etikett">{tx("Erster Prüfer", "First examiner")}</span>
          <Bearbeitfeld
            name={tx("Erster Prüfer", "First examiner")}
            wert={a?.prof ?? ""}
            onSpeichern={async (name) => {
              await prueferSetzen(fach.id, name);
              onGeaendert();
            }}
          />
        </label>
        <label>
          <span className="etikett">{tx("Was du benutzen darfst", "Allowed aids")}</span>
          <select aria-label={tx("Art der Hilfsmittel", "Type of aids")} value={h?.modus ?? ""} onChange={(e) => void setzeModus(e.target.value)}>
            <option value="">{tx("Nicht angegeben", "Not specified")}</option>
            {HILFSMITTEL_MODI.map((m) => (
              <option key={m.modus} value={m.modus}>
                {sprache === "en" ? (HILFSMITTEL_MODI_EN[m.modus] ?? m.text) : m.text}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="etikett">{tx("Genauer", "Details")}</span>
          <Bearbeitfeld
            name={tx("Hilfsmittel genauer", "Aid details")}
            wert={h?.text ?? ""}
            platzhalter={tx("z. B. A4 handschriftlich, Taschenrechner", "e.g. handwritten A4 sheet, calculator")}
            onSpeichern={async (text) => {
              await hilfsmittelSetzen(fach.id, h?.modus ?? null, text || null);
              onGeaendert();
            }}
          />
        </label>
        <label>
          <span className="etikett">{tx("Taschenrechner", "Calculator")}</span>
          <select
            aria-label={tx("Taschenrechner", "Calculator")}
            value={tr === null ? "" : tr ? "ja" : "nein"}
            onChange={(e) => void setze(() => taschenrechnerSetzen(fach.id, e.target.value ? e.target.value === "ja" : null))}
          >
            <option value="">{tx("Nicht angegeben", "Not specified")}</option>
            <option value="ja">{tx("erlaubt", "allowed")}</option>
            <option value="nein">{tx("nicht erlaubt", "not allowed")}</option>
          </select>
        </label>
        <label>
          <span className="etikett">{tx("Form", "Format")}</span>
          <select aria-label={tx("Form der Prüfung", "Exam format")} value={form.art ?? ""} onChange={(e) => void setzeForm({ art: e.target.value || null })}>
            <option value="">{tx("Nicht angegeben", "Not specified")}</option>
            <option value="schriftlich">{tx("schriftlich", "written")}</option>
            <option value="muendlich">{tx("mündlich", "oral")}</option>
          </select>
        </label>
        <label>
          <span className="etikett">{tx("Minuten", "Minutes")}</span>
          <Bearbeitfeld name={tx("Dauer in Minuten", "Duration in minutes")} wert={form.dauer?.toString() ?? ""} onSpeichern={(t) => setze(() => formSetzen(fach.id, { ...form, dauer: zahl(t) }), true)} />
        </label>
        <label>
          <span className="etikett">{tx("Punkte", "Points")}</span>
          <Bearbeitfeld name={tx("Punkte", "Points")} wert={form.punkte?.toString() ?? ""} onSpeichern={(t) => setze(() => formSetzen(fach.id, { ...form, punkte: zahl(t) }), true)} />
        </label>
        <label>
          <span className="etikett">{tx("Aufgaben", "Problems")}</span>
          <Bearbeitfeld
            name={tx("Form genauer", "Format details")}
            wert={form.text ?? ""}
            platzhalter={tx("z. B. fünf Rechenaufgaben", "e.g. five calculation problems")}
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
        <span className="etikett">{tx("Weitere Termine", "More dates")}</span>
        <ul className="liste-schlicht">
          {termine.map((t, i) => (
            <li key={`${t.datum}-${i}`}>
              <Bearbeitfeld
                name={tx(`Termin ${datumText(t.datum)}`, `Date ${datumText(t.datum)}`)}
                art="date"
                wert={t.datum}
                onSpeichern={(d) =>
                  setzeTermine(d ? termine.map((x, k) => (k === i ? { ...x, datum: d } : x)) : termine.filter((_, k) => k !== i))
                }
              />
              <Bearbeitfeld
                name={tx(`Notiz zu ${datumText(t.datum)}`, `Note for ${datumText(t.datum)}`)}
                wert={t.text ?? ""}
                platzhalter={tx("z. B. 2. Antritt", "e.g. 2nd attempt")}
                onSpeichern={(text) => setzeTermine(termine.map((x, k) => (k === i ? { ...x, text: text || null } : x)))}
              />
              <button
                aria-label={tx(`Termin ${datumText(t.datum)} entfernen`, `Remove date ${datumText(t.datum)}`)}
                onClick={() => void setzeTermine(termine.filter((_, k) => k !== i)).catch((e) => setFehler(String(e)))}
              >
                {tx("Entfernen", "Remove")}
              </button>
            </li>
          ))}
        </ul>
        {/* A new key per entry empties the field again once a date went in. */}
        <Bearbeitfeld
          key={termine.length}
          name={tx("Neuer Termin", "New date")}
          art="date"
          wert=""
          onSpeichern={(d) => (d ? setzeTermine([...termine, { datum: d, text: null }]) : Promise.resolve())}
        />
      </div>
    </details>
  );
}
