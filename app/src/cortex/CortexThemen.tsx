import { useCallback, useEffect, useState } from "react";
import { useNachVerlauf } from "../ansichten/nachVerlauf";
import { hilfsmittelSetzen, type FachZeile } from "../api";
import { Schalter } from "../design/Schalter";
import { cortexThemen, wichtigkeitSetzen, type CortexThema, type CortexThemen as Daten } from "./befehle";
import {
  bereitAnteil,
  bereitText,
  formelblattErlaubt,
  naechsteStufe,
  rateText,
  stufeName,
  STUFEN,
  tageText,
} from "./darstellung";
import "./cortex.css";

/** The ring "bereit": the share of important topics that sit, as a circle. */
function Ring({ anteil }: { anteil: number }) {
  const umfang = 2 * Math.PI * 16;
  return (
    <svg className="cortex-ring" viewBox="0 0 40 40" strokeWidth={4} fontSize={11} aria-hidden="true">
      <circle cx="20" cy="20" r="16" className="cortex-ring-bahn" />
      <circle
        cx="20"
        cy="20"
        r="16"
        className="cortex-ring-wert"
        strokeDasharray={`${anteil * umfang} ${umfang}`}
        transform="rotate(-90 20 20)"
      />
      <text x="20" y="20" className="cortex-ring-zahl">
        {Math.round(anteil * 100)}
      </text>
    </svg>
  );
}

/** The chain Σ ➤ ⟳ of a topic on "muss", filled means done; the others say what they get. */
function Kette({ t }: { t: CortexThema }) {
  if (t.wichtigkeit !== "muss") return <span className="gedaempft">{STUFEN.find((s) => s.wert === t.wichtigkeit)!.was}</span>;
  // shortcut: formula and variant are not counted by the core yet, greyed until 0.8.5 K4 delivers them.
  const offen = "zählt der Kern noch nicht";
  return (
    <span className="cortex-kette">
      <span className="formel offen" title={`Formel: ${offen}`} aria-label={`Formel: ${offen}`}>
        Σ
      </span>
      <span
        className={t.anfang ? "ansatz geschafft" : "ansatz"}
        title="Ansatz"
        aria-label={`Ansatz ${t.anfang ? "allein gefunden" : "noch nicht allein gefunden"}`}
      >
        ➤
      </span>
      <span className="variante offen" title={`Variante: ${offen}`} aria-label={`Variante: ${offen}`}>
        ⟳
      </span>
    </span>
  );
}

/**
 * The list "Cortex: Themen" of one subject: ring "bereit", formula sheet, and per topic its
 * importance (a click changes it), the state of the chain and how often it came up in past exams.
 */
export function CortexThemen({
  fach,
  onGeaendert,
  zeigeThemen = true,
  onThema,
  version = 0,
}: {
  fach: FachZeile;
  onGeaendert: () => void;
  zeigeThemen?: boolean;
  onThema?: (id: string, titel: string) => void;
  version?: number;
}) {
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState<string | null>(null);

  const lade = useCallback(
    () =>
      cortexThemen(fach.id).then(
        (d) => {
          setDaten(d);
          setFehler(null);
        },
        (e) => setFehler(String(e)),
      ),
    [fach.id],
  );
  useEffect(() => {
    void lade();
  }, [lade, version]);
  // The ring and the stages follow an exercise beside the list at once (PF1).
  useNachVerlauf(() => void lade());

  async function klick(t: CortexThema) {
    setLaeuft(t.thema);
    try {
      await wichtigkeitSetzen(t.thema, naechsteStufe(t.wichtigkeit));
      await lade();
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(null);
    }
  }

  const blatt = formelblattErlaubt(fach.angaben?.hilfsmittel);
  // A given sheet switched off comes back as given, not as one's own.
  // shortcut: remembered while the list is open, upgrade if the core keeps the sheet beside the aid mode.
  const [vorher, setVorher] = useState<"gestellt" | "eigene">("eigene");
  async function setzeBlatt(an: boolean) {
    const h = fach.angaben?.hilfsmittel;
    if (!an && h?.modus === "gestellt") setVorher("gestellt");
    try {
      // Switching off says no aids, the words stay.
      await hilfsmittelSetzen(fach.id, an ? vorher : "keine", h?.text ?? null);
      onGeaendert();
    } catch (e) {
      setFehler(String(e));
    }
  }

  if (!daten) {
    return fehler ? (
      <p className="klein fehler" role="alert">
        Die Stufen der Themen ließen sich nicht lesen: {fehler}
      </p>
    ) : (
      <p className="klein gedaempft">Stufen werden gelesen …</p>
    );
  }
  const b = daten.bereit;
  const tage = tageText(b.tage_bis);
  return (
    <section className="cortex-themen" aria-label="Cortex: Themen">
      <div className="cortex-kopf">
        <Ring anteil={bereitAnteil(b)} />
        <div className="cortex-kopf-text">
          <span data-testid="cortex-bereit">{bereitText(b)}</span>
          {tage && <span className="gedaempft">{tage}</span>}
        </div>
        {zeigeThemen && (
          <Schalter an={blatt} onWechsel={(an) => void setzeBlatt(an)}>
            Formelblatt erlaubt
          </Schalter>
        )}
      </div>
      {zeigeThemen && <ul className="cortex-legende klein" aria-label="Stufen und Ziel-Behaltensrate">
        {STUFEN.map((s) => (
          <li key={s.wert} className={`cortex-stufe s-${s.wert}`}>
            {s.name} <b>{rateText(daten.raten[s.wert])}</b>
          </li>
        ))}
      </ul>}
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      {zeigeThemen && (daten.themen.length === 0 ? (
        <p className="gedaempft">Dieses Fach hat noch keine Themen.</p>
      ) : (
        <table className="cortex-tabelle">
          <thead>
            <tr className="klein gedaempft">
              <th>Thema</th>
              <th>Stufe (Klick ändert)</th>
              <th>Kette</th>
              <th>In Altprüfungen</th>
            </tr>
          </thead>
          <tbody>
            {daten.themen.map((t) => (
              <tr key={t.thema} data-thema={t.thema}>
                <td>
                  {onThema ? (
                    <button className="verweis" onClick={() => onThema(t.thema, t.titel)}>{t.titel}</button>
                  ) : t.titel}
                  {t.hakte && (
                    <div className="klein gedaempft cortex-hakte" data-testid={`hakte-${t.thema}`}>
                      Hakte: {t.hakte}
                    </div>
                  )}
                </td>
                <td>
                  <button
                    className={`cortex-stufe s-${t.wichtigkeit}`}
                    disabled={laeuft !== null}
                    aria-label={`Stufe von ${t.titel}: ${stufeName(t.wichtigkeit)}. Klick ändert auf ${stufeName(naechsteStufe(t.wichtigkeit))}.`}
                    onClick={() => void klick(t)}
                  >
                    {stufeName(t.wichtigkeit)}
                  </button>
                  {t.gewaehlt === null && <span className="klein gedaempft"> Vorschlag</span>}
                  {t.gewaehlt === "tutor" && <span className="klein gedaempft"> vom Tutor</span>}
                </td>
                <td>
                  <Kette t={t} />
                </td>
                <td className="zahl">{t.pruefungen > 0 ? `${t.pruefungen}×` : "–"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ))}
    </section>
  );
}
