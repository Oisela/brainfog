import { useCallback, useEffect, useMemo, useState } from "react";
import { useNachVerlauf } from "../ansichten/nachVerlauf";
import { hilfsmittelSetzen, type FachZeile } from "../api";
import { lektionFenster } from "../brett/lektion";
import { Schalter } from "../design/Schalter";
import { Balken } from "../design/Tinte";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { cortexThemen, wichtigkeitSetzen, type CortexThema, type CortexThemen as Daten } from "./befehle";
import {
  berechneCortexFortschritt,
  ordneMaterialZuThema,
  type CortexLektionRef,
  type CortexThemaPunkt,
  type CortexWhiteboardRef,
} from "./cortexZentrale";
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
 * The list "Cortex: Themen" of one subject: ring "bereit", calm overall progress bar,
 * formula sheet, and per topic its importance (a click changes it), the state of the chain,
 * how often it came up in past exams, and directly attached whiteboards/lessons + pre-generate/update.
 */
export function CortexThemen({
  fach,
  onGeaendert,
  zeigeThemen = true,
  onThema,
  version = 0,
  whiteboards = [],
  lektionen = [],
  onVorabGenerieren,
  onWhiteboardOeffnen,
}: {
  fach: FachZeile;
  onGeaendert: () => void;
  zeigeThemen?: boolean;
  onThema?: (id: string, titel: string) => void;
  version?: number;
  whiteboards?: readonly CortexWhiteboardRef[];
  lektionen?: readonly CortexLektionRef[];
  onVorabGenerieren?: (aktion: { id: string; titel: string; istUpdate: boolean; lektionId?: string }) => void;
  onWhiteboardOeffnen?: (id: string) => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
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

  const fortschritt = useMemo(
    () => berechneCortexFortschritt(daten?.themen ?? [], [], lektionen),
    [daten, lektionen],
  );

  const materialNachThema = useMemo(() => {
    const punkte: CortexThemaPunkt[] = (daten?.themen ?? []).map((t) => ({
      id: t.thema,
      titel: t.titel,
      anfang: t.anfang,
      wichtigkeit: t.wichtigkeit,
      pruefungen: t.pruefungen,
      hakte: t.hakte,
    }));
    return ordneMaterialZuThema(punkte, whiteboards, lektionen, tr("Weitere", "More"));
  }, [daten, whiteboards, lektionen, sprache]);

  const materialMap = useMemo(
    () => new Map(materialNachThema.filter((g) => !g.istFallback).map((g) => [g.id, g])),
    [materialNachThema],
  );
  const fallbackGruppe = materialNachThema.find((g) => g.istFallback) ?? null;

  function starteVorab(id: string, titel: string, istUpdate: boolean, lektionId?: string) {
    if (onVorabGenerieren) {
      onVorabGenerieren({ id, titel, istUpdate, lektionId });
      return;
    }
    lektionFenster.oeffne({
      cortex: fach.titel,
      was: istUpdate ? tr(`Lektion aktualisieren: ${titel}`, `Update lesson: ${titel}`) : titel,
    });
  }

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
          {fortschritt.gesamt > 0 && (
            <div className="cortex-themen-fortschritt">
              <Balken
                anteil={fortschritt.anteil}
                name={tr(
                  `Gesamtfortschritt ${fach.titel}: ${fortschritt.prozent} Prozent`,
                  `Overall progress ${fach.titel}: ${fortschritt.prozent} percent`,
                )}
              />
              <span className="klein gedaempft cortex-zentrale-zahl" data-testid="cortex-themen-fortschritt">
                {fortschritt.prozent} % ({fortschritt.erledigt}/{fortschritt.gesamt})
              </span>
            </div>
          )}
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
        <>
          <table className="cortex-tabelle">
            <thead>
              <tr className="klein gedaempft">
                <th>{tr("Thema", "Topic")}</th>
                <th>{tr("Stufe (Klick ändert)", "Level (click changes)")}</th>
                <th>{tr("Kette", "Chain")}</th>
                <th>{tr("In Altprüfungen", "In past exams")}</th>
                <th>{tr("Whiteboards & Lektion", "Whiteboards & lesson")}</th>
              </tr>
            </thead>
            <tbody>
              {daten.themen.map((t) => {
                const mat = materialMap.get(t.thema);
                const vorhandene = mat?.lektionen[0] ?? null;
                return (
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
                    <td>
                      <div className="cortex-thema-material-zelle">
                        {mat?.whiteboards.map((wb) =>
                          onWhiteboardOeffnen ? (
                            <button
                              key={wb.id}
                              type="button"
                              className="verweis klein"
                              aria-label={tr(`Whiteboard öffnen: ${wb.titel}`, `Open whiteboard: ${wb.titel}`)}
                              title={tr(`Whiteboard „${wb.titel}“ öffnen`, `Open whiteboard “${wb.titel}”`)}
                              onClick={() => onWhiteboardOeffnen(wb.id)}
                            >
                              {wb.titel}
                            </button>
                          ) : (
                            <span key={wb.id} className="chip">
                              {wb.titel}
                            </span>
                          ),
                        )}
                        {vorhandene ? (
                          <button
                            type="button"
                            className="verweis klein"
                            data-testid={`thema-update-${t.thema}`}
                            aria-label={tr(`Lektion updaten für ${t.titel}`, `Update lesson for ${t.titel}`)}
                            title={tr(`Vorhandene Lektion für „${t.titel}“ aktualisieren`, `Update existing lesson for “${t.titel}”`)}
                            onClick={() => starteVorab(t.thema, t.titel, true, vorhandene.id)}
                          >
                            {tr("Lektion updaten", "Update lesson")}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className="verweis klein"
                            data-testid={`thema-vorab-${t.thema}`}
                            aria-label={tr(`Vorab generieren für ${t.titel}`, `Pre-generate for ${t.titel}`)}
                            title={tr(`Lektion für „${t.titel}“ vorab vorbereiten`, `Pre-generate a lesson for “${t.titel}”`)}
                            onClick={() => starteVorab(t.thema, t.titel, false)}
                          >
                            {tr("Vorab generieren", "Pre-generate")}
                          </button>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {fallbackGruppe && (
            <div className="cortex-fallback-leiste klein" data-testid="cortex-themen-weitere">
              <span className="gedaempft">{fallbackGruppe.titel}:</span>
              {fallbackGruppe.whiteboards.map((wb) =>
                onWhiteboardOeffnen ? (
                  <button
                    key={wb.id}
                    type="button"
                    className="verweis klein"
                    aria-label={tr(`Whiteboard öffnen: ${wb.titel}`, `Open whiteboard: ${wb.titel}`)}
                    title={tr(`Whiteboard „${wb.titel}“ öffnen`, `Open whiteboard “${wb.titel}”`)}
                    onClick={() => onWhiteboardOeffnen(wb.id)}
                  >
                    {wb.titel}
                  </button>
                ) : (
                  <span key={wb.id} className="chip">
                    {wb.titel}
                  </span>
                ),
              )}
              {fallbackGruppe.lektionen.map((l) => (
                <span key={l.id} className="chip">{l.titel}</span>
              ))}
            </div>
          )}
        </>
      ))}
    </section>
  );
}
