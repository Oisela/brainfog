import { useEffect, useRef } from "react";
import type { Altpruefungen, Blatt, FachZeile } from "../api";
import { Hilfe } from "../design/Hilfe";
import { Formeltext } from "../markdown/Formeltext";
import type { SteuerZiel, Uebung } from "../steuerung/api";
import { useZielOeffnen } from "../steuerung/ziel";
import { Blaetter } from "./Blaetter";
import { nieGefragt, themaNummer, themenNamen } from "./faecher-darstellung";
import { Pruefungsmix } from "./Pruefungsmix";
import { artText, datumText, einschaetzungText, punkteText } from "./pruefungen-darstellung";

interface Props {
  fach: FachZeile;
  /** Past exams, once they are read. */
  daten: Altpruefungen | null;
  blaetter: readonly Blatt[];
  /** The sheet or past exam that is open/targeted. */
  blattOffen: string | null;
  /** Optional task number inside `blattOffen`. */
  teilZiel?: string | null;
  /** Increments on each explicit jump so repeated clicks scroll again. */
  teilTick?: number;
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
  teilZiel = null,
  teilTick = 0,
  onBlattOffen,
  onBlattGeaendert,
  uebungen,
  gemischt,
  onLektion,
}: Props) {
  const { oeffneGemischt, fehler } = useZielOeffnen();
  const wurzelRef = useRef<HTMLDivElement>(null);
  const gesprungen = useRef<string | null>(null);
  // Generated exams and sheets are no past tasks: they have their own place.
  const pruefungen = (daten?.pruefungen ?? []).filter(
    (p) => p.art !== "ki_probe" && p.art !== "uebung" && p.teilaufgaben && p.teilaufgaben.length > 0,
  );
  const titelVon = themenNamen(fach.themen);
  const gefragt = pruefungen.flatMap((p) => p.teilaufgaben!.flatMap((a) => a.themen));
  const nie = pruefungen.length > 0 ? nieGefragt(fach.themen, gefragt) : [];

  const sprungSchluessel = blattOffen ? `${blattOffen}\0${teilZiel ?? ""}\0${teilTick}` : null;
  useEffect(() => {
    if (!sprungSchluessel || !blattOffen || gesprungen.current === sprungSchluessel) return;
    const block = wurzelRef.current?.querySelector<HTMLElement>(`[data-pruefung="${CSS.escape(blattOffen)}"]`);
    if (!block) return;
    const ziel = teilZiel
      ? (block.querySelector<HTMLElement>(`[data-nr="${CSS.escape(teilZiel)}"]`) ?? block)
      : block;
    gesprungen.current = sprungSchluessel;
    ziel.scrollIntoView?.({ block: "center" });
    ziel.focus?.({ preventScroll: true });
  }, [sprungSchluessel, blattOffen, teilZiel, pruefungen]);

  return (
    <div ref={wurzelRef} className="aufgaben stapel">
      {blaetter.length > 0 && (
        <Blaetter
          blaetter={blaetter}
          themen={fach.themen}
          offen={blattOffen}
          onOffen={onBlattOffen}
          teil={teilZiel}
          teilTick={teilTick}
          onLektion={(l, t) => onLektion(l, t, null)}
          onGeaendert={onBlattGeaendert}
        />
      )}
      <Pruefungsmix fachId={fach.id} themen={fach.themen} />
      {uebungen.length > 0 && (
        <section className="stapel" aria-labelledby="alle-aufgaben" data-testid="alle-aufgaben">
          <div className="aufgaben-kopf">
            <h3 id="alle-aufgaben">
              <Hilfe name="Alle Aufgaben" text="Die Reihenfolge kommt aus deinen Ergebnissen. Gemischt wechseln sich die Themen ab.">
                Alle Aufgaben
              </Hilfe>
            </h3>
            {gemischt[0] && (
              <button data-testid="gemischt-starten" onClick={() => void oeffneGemischt(gemischt)}>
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
      {pruefungen.map((p) => {
        const blockMarkiert = p.id === blattOffen && !teilZiel;
        return (
          <section
            key={p.id}
            className={blockMarkiert ? "aufgaben-block teil-markiert" : "aufgaben-block"}
            data-pruefung={p.id}
            data-markiert={blockMarkiert ? "1" : undefined}
            tabIndex={blockMarkiert ? -1 : undefined}
            aria-label={p.titel}
          >
            <h3>
              {p.titel}
              <span className="klein gedaempft">
                {datumText(p.datum)}, {artText(p.art)}, {punkteText(p.max)}
              </span>
            </h3>
            <p className="klein gedaempft aufgaben-einschaetzung">{einschaetzungText(p)}</p>
            <ol>
              {p.teilaufgaben!.map((a) => {
                const teilMarkiert = p.id === blattOffen && a.nr === teilZiel;
                return (
                  <li
                    key={a.nr}
                    className={teilMarkiert ? "teil-markiert" : undefined}
                    data-nr={a.nr}
                    data-markiert={teilMarkiert ? "1" : undefined}
                    tabIndex={teilMarkiert ? -1 : undefined}
                  >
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
                );
              })}
            </ol>
          </section>
        );
      })}
    </div>
  );
}
