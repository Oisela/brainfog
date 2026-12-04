import type { Altpruefungen, Blatt, FachZeile } from "../api";
import { Hilfe } from "../design/Hilfe";
import { Formeltext } from "../markdown/Formeltext";
import type { SteuerZiel, Uebung } from "../steuerung/api";
import { useZielOeffnen } from "../steuerung/ziel";
import { Blaetter } from "./Blaetter";
import { nieGefragt, themaNummer } from "./faecher-darstellung";
import { artText, datumText, einschaetzungText, punkteText } from "./pruefungen-darstellung";

interface Props {
  fach: FachZeile;
  /** Past exams, once they are read. */
  daten: Altpruefungen | null;
  blaetter: readonly Blatt[];
  /** The sheet that is open. */
  blattOffen: string | null;
  onBlattOffen: (blatt: string | null) => void;
  onBlattGeaendert: () => void;
  /** All tasks of the subject in the order of practice. */
  uebungen: readonly Uebung[];
  /** The tasks that may come today, topics taking turns: the first one starts the mix. */
  gemischt: readonly SteuerZiel[];
  onLektion: (lektion: string, titel: string, thema: string | null) => void;
}

/** One place for everything to calculate: the sheets on top, then all tasks, then past exams. */
export function Aufgaben({
  fach,
  daten,
  blaetter,
  blattOffen,
  onBlattOffen,
  onBlattGeaendert,
  uebungen,
  gemischt,
  onLektion,
}: Props) {
  const { oeffne, fehler } = useZielOeffnen();
  // Generated exams and sheets are no past tasks: they have their own place.
  const pruefungen = (daten?.pruefungen ?? []).filter(
    (p) => p.art !== "ki_probe" && p.art !== "uebung" && p.teilaufgaben && p.teilaufgaben.length > 0,
  );
  const titelVon = new Map<string, string>();
  for (const t of fach.themen) {
    titelVon.set(t.id.toLowerCase(), `${themaNummer(t)} ${t.titel}`.trim());
    titelVon.set(t.titel.toLowerCase(), `${themaNummer(t)} ${t.titel}`.trim());
  }
  const gefragt = pruefungen.flatMap((p) => p.teilaufgaben!.flatMap((a) => a.themen));
  const nie = pruefungen.length > 0 ? nieGefragt(fach.themen, gefragt) : [];

  return (
    <div className="aufgaben stapel">
      {blaetter.length > 0 && (
        <Blaetter
          blaetter={blaetter}
          offen={blattOffen}
          onOffen={onBlattOffen}
          onLektion={(l, t) => onLektion(l, t, null)}
          onGeaendert={onBlattGeaendert}
        />
      )}
      {uebungen.length > 0 && (
        <section className="stapel" aria-labelledby="alle-aufgaben" data-testid="alle-aufgaben">
          <div className="aufgaben-kopf">
            <h3 id="alle-aufgaben">
              <Hilfe name="Alle Aufgaben" text="Die Reihenfolge kommt aus deinen Ergebnissen. Gemischt wechseln sich die Themen ab.">
                Alle Aufgaben
              </Hilfe>
            </h3>
            {gemischt[0] && (
              <button data-testid="gemischt-starten" onClick={() => void oeffne(gemischt[0])}>
                Gemischt starten
              </button>
            )}
          </div>
          <table className="aufgaben-liste">
            <tbody>
              {uebungen.map((u) => (
                <tr key={u.lektion}>
                  <td>
                    <button className="verweis" onClick={() => onLektion(u.lektion, u.titel, u.thema)}>
                      <Formeltext text={u.titel} />
                    </button>
                  </td>
                  <td className="klein gedaempft">{u.rolle === "altaufgabe" ? "Altaufgabe" : "Übung"}</td>
                  <td className="klein gedaempft">{u.warum ?? (u.dran ? "" : "wartet")}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}
      {nie.length > 0 && (
        <p className="nie-gefragt klein">
          <span className="etikett">Nie gefragt</span>{" "}
          {nie.map((t) => `${themaNummer(t)} ${t.titel}`.trim()).join(", ")}
        </p>
      )}
      {pruefungen.map((p) => (
        <section key={p.id} className="aufgaben-block" aria-label={p.titel}>
          <h3>
            {p.titel}
            <span className="klein gedaempft">
              {datumText(p.datum)}, {artText(p.art)}, {punkteText(p.max)}
            </span>
          </h3>
          <p className="klein gedaempft aufgaben-einschaetzung">{einschaetzungText(p)}</p>
          <ol>
            {p.teilaufgaben!.map((a) => (
              <li key={a.nr}>
                <span className="nr">{a.nr}</span>
                <span className="aufgabe-themen">
                  {a.themen.length === 0 && <span className="gedaempft klein">ohne Thema</span>}
                  {a.themen.map((th) => (
                    <span key={th} className="chip">
                      {titelVon.get(th.trim().toLowerCase()) ?? th}
                    </span>
                  ))}
                </span>
                <span className="punkte klein">{punkteText(a.punkte)}</span>
              </li>
            ))}
          </ol>
        </section>
      ))}
    </div>
  );
}
