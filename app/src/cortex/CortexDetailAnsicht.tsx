import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { CortexAngaben } from "../../../typen/CortexAngaben";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";
import type { CortexNotationsEintrag } from "../../../typen/CortexNotationsEintrag";
import type { LektionKapitel } from "../../../typen/LektionKapitel";
import { whiteboardOeffnen, whiteboardsListe } from "../brett/api";
import * as lektionModul from "../brett/lektion";
import { tutorBrett } from "../brett/seite";
import { SymbolBild } from "../design/SymbolBild";
import { Balken } from "../design/Tinte";
import { DATEIEN_GEAENDERT, explorerApi, type ExplorerApi } from "../explorer/api";
import { useNavigation } from "../layout/navigation";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { skriptCacheLesen } from "./befehle";
import { NotationsTabelle } from "./NotationsTabelle";
import { SteckbriefAssistent } from "./SteckbriefAssistent";
import {
  aufgespartUmschalten,
  berechneLuecken,
  bereinigeAngaben,
  cortexAuffrischenSicher,
  dateiName,
  dateiRolleLesen,
  hilfsmittelZusammenfassung,
  type SteckbriefSchritt,
} from "./steckbrief";
import {
  berechneCortexFortschritt,
  gruppiereAufgabenModus,
  gruppiereMultiQuellen,
  gruppiereNachKapiteln,
  multiQuellenTypLabel,
  ordneMaterialZuThema,
  type AufgabenModusEintrag,
  type CortexArbeitsModus,
  type CortexAufgabeEintrag,
  type CortexLektionRef,
  type CortexPruefungEintrag,
  type CortexThemaPunkt,
  type CortexWhiteboardRef,
  type MultiNotizEingabe,
  type MultiQuelleEingabe,
  type MultiVorlesungEingabe,
} from "./cortexZentrale";
import { WasFehltNochBanner } from "./WasFehltNochBanner";
import type { OrdnerCortex } from "./CortexUebersicht";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import "./cortex.css";

export interface VorabLektionAktion {
  id: string;
  titel: string;
  istUpdate: boolean;
  lektionId?: string;
  datei?: string | null;
}

export interface CortexZentraleProps {
  cortexName: string;
  hauptskriptPfad?: string | null;
  quellen?: readonly MultiQuelleEingabe[];
  themen?: readonly CortexThemaPunkt[];
  aufgaben?: readonly CortexAufgabeEintrag[];
  pruefungen?: readonly CortexPruefungEintrag[];
  whiteboards?: readonly CortexWhiteboardRef[];
  lektionen?: readonly CortexLektionRef[];
  notizen?: readonly MultiNotizEingabe[];
  vorlesungen?: readonly MultiVorlesungEingabe[];
  skriptToc?: readonly LektionKapitel[];
  wbOeffnet?: string | null;
  onVorabGenerieren: (aktion: VorabLektionAktion) => void;
  onWhiteboardOeffnen: (id: string) => void;
  onThemaOeffnen?: (id: string, titel: string) => void;
  onAufgabeOeffnen?: (aufgabe: CortexAufgabeEintrag) => void;
  onLektionOeffnen?: (lektion: CortexLektionRef, themaId?: string | null) => void;
  onPruefungStarten?: (eintrag: AufgabenModusEintrag, istProbe: boolean) => void;
}

/**
 * Reusable Cortex v2 Hub (progress bar, multi-source badges, chapter <-> exercises/exams switch,
 * RemNote-style chapters with per-chapter progress bars and clickable exercises, lessons & whiteboards).
 * Used in both `CortexDetailAnsicht` (folder-only Cortices) and `FachAnsicht` (all regular subjects).
 */
export function CortexZentrale({
  cortexName,
  hauptskriptPfad = null,
  quellen = [],
  themen = [],
  aufgaben = [],
  pruefungen = [],
  whiteboards = [],
  lektionen = [],
  notizen = [],
  vorlesungen = [],
  skriptToc = [],
  wbOeffnet = null,
  onVorabGenerieren,
  onWhiteboardOeffnen,
  onThemaOeffnen,
  onAufgabeOeffnen,
  onLektionOeffnen,
  onPruefungStarten,
}: CortexZentraleProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { geheZu } = useNavigation();
  const [modus, setModus] = useState<CortexArbeitsModus>("kapitel");

  const fortschritt = useMemo(
    () => berechneCortexFortschritt(themen, aufgaben, lektionen),
    [themen, aufgaben, lektionen],
  );

  const multiQuellen = useMemo(
    () => gruppiereMultiQuellen(quellen, notizen, vorlesungen, whiteboards),
    [quellen, notizen, vorlesungen, whiteboards],
  );

  const materialGruppen = useMemo(
    () => ordneMaterialZuThema(themen, whiteboards, lektionen, tr("Weitere", "More")),
    [themen, whiteboards, lektionen, sprache],
  );

  const materialNachId = useMemo(
    () => new Map(materialGruppen.filter((g) => !g.istFallback).map((g) => [g.id, g])),
    [materialGruppen],
  );

  const kapitelGruppen = useMemo(
    () =>
      gruppiereNachKapiteln(themen, aufgaben, whiteboards, lektionen, skriptToc, {
        ohneKapitelTitel: tr("Weitere Themen", "More topics"),
        fallbackTitel: tr("Weitere", "More"),
        kapitelWort: tr("Kapitel", "Chapter"),
      }),
    [themen, aufgaben, whiteboards, lektionen, skriptToc, sprache],
  );

  const aufgabenGruppen = useMemo(
    () => gruppiereAufgabenModus(pruefungen, aufgaben, themen, tr("Weitere Aufgaben", "More exercises")),
    [pruefungen, aufgaben, themen, sprache],
  );

  const pruefungArtText = (art: CortexPruefungEintrag["art"]) => {
    if (art === "probepruefung") return tr("Probeprüfung", "Mock exam");
    if (art === "altpruefung") return tr("Altprüfung", "Past exam");
    return tr("Übungsblatt", "Exercise sheet");
  };

  const lektionStatusText = (status?: CortexLektionRef["status"]) => {
    if (status === "bereit") return tr("Bereit", "Ready");
    if (status === "laeuft") return tr("Wird vorbereitet …", "Preparing …");
    if (status === "erledigt") return tr("Abgeschlossen", "Completed");
    if (status === "fehler") return tr("Fehler", "Error");
    return tr("Vorbereitet", "Prepared");
  };

  const oeffneAufgabe = (a: CortexAufgabeEintrag) => {
    if (onAufgabeOeffnen) {
      onAufgabeOeffnen(a);
      return;
    }
    lektionModul.lektionFenster.oeffne({
      uebung: true,
      cortex: cortexName,
      datei: hauptskriptPfad ?? undefined,
      pruefung: a.pruefung ?? null,
      aufgabe: a.nr ?? undefined,
      was: a.titel,
    });
    geheZu("tutor");
  };

  const kapitelUeberschrift = (nr: number | null, titel: string) => {
    if (nr === null) return titel;
    if (new RegExp(`^\\s*(?:kapitel|chapter|kap\\.?|ch\\.?)?\\s*${nr}\\b`, "i").test(titel)) return titel;
    return `${nr} · ${titel}`;
  };

  return (
    <>
      {/* Cortex v2: Calm overall progress bar & multi-source overview */}
      <section
        className="cortex-zentrale-ueberblick"
        aria-label={tr("Gesamtfortschritt und Multi-Quellen", "Overall progress and multi-sources")}
        data-testid="cortex-zentrale-ueberblick"
      >
        <div className="cortex-zentrale-fortschritt">
          <div className="cortex-zentrale-fortschritt-kopf">
            <span className="klein" data-testid="cortex-fortschritt-text">
              {fortschritt.gesamt > 0
                ? tr(
                    `Gesamtfortschritt: ${fortschritt.prozent} % (${fortschritt.erledigt} von ${fortschritt.gesamt} Punkten)`,
                    `Overall progress: ${fortschritt.prozent}% (${fortschritt.erledigt} of ${fortschritt.gesamt} items)`,
                  )
                : tr("Gesamtfortschritt: 0 % · Noch keine Lernpunkte offen", "Overall progress: 0% · No learning items yet")}
            </span>
          </div>
          <Balken
            anteil={fortschritt.anteil}
            name={tr(
              `Gesamtfortschritt ${cortexName}: ${fortschritt.prozent} Prozent`,
              `Overall progress ${cortexName}: ${fortschritt.prozent} percent`,
            )}
          />
        </div>
        <div
          className="cortex-zentrale-quellen"
          aria-label={tr("Verknüpfte Multi-Quellen", "Linked multi-sources")}
          data-testid="cortex-multi-quellen"
        >
          {multiQuellen.gruppen.length > 0 ? (
            multiQuellen.gruppen.map((g) => (
              <span key={g.typ} className="chip cortex-quelle-badge" data-testid={`cortex-quelle-typ-${g.typ}`}>
                <span>{multiQuellenTypLabel(g.typ, sprache)}</span>
                <strong className="cortex-zentrale-zahl">{g.anzahl}</strong>
              </span>
            ))
          ) : (
            <span className="klein gedaempft">{tr("Noch keine Quellen verknüpft", "No linked sources yet")}</span>
          )}
        </div>
      </section>

      {/* Cortex v2: Working mode switch (.auswahl) & RemNote-style chapters / exercises panels */}
      <section className="cortex-karte cortex-zentrale-bereich" aria-labelledby="cortex-zentrale-modus-titel">
        <div className="cortex-karte-kopf cortex-zentrale-modus-kopf">
          <h2 id="cortex-zentrale-modus-titel">
            {modus === "kapitel"
              ? tr("Kapitel, Themen & Material", "Chapters, topics & materials")
              : tr("Aufgaben & Probeprüfungen", "Exercises & mock exams")}
          </h2>
          <div
            className="auswahl"
            role="group"
            aria-label={tr("Arbeitsmodus wählen", "Choose working mode")}
            data-testid="cortex-arbeitsmodus"
          >
            <button
              type="button"
              aria-pressed={modus === "kapitel"}
              aria-label={tr("Arbeitsmodus: Nach Kapiteln", "Working mode: By chapters")}
              title={tr("Nach Kapiteln und Cortex-Punkten arbeiten", "Work by chapters and Cortex points")}
              data-testid="cortex-modus-kapitel"
              onClick={() => setModus("kapitel")}
            >
              {tr("Nach Kapiteln", "By chapters")}
            </button>
            <button
              type="button"
              aria-pressed={modus === "aufgaben"}
              aria-label={tr("Arbeitsmodus: Nach Aufgaben & Probeprüfungen", "Working mode: By exercises & mock exams")}
              title={tr(
                "Prüfungs- und Übungsblätter zuerst, darunter verknüpfte Unterpunkte",
                "Exams and exercise sheets first, with linked sub-topics below",
              )}
              data-testid="cortex-modus-aufgaben"
              onClick={() => setModus("aufgaben")}
            >
              {tr("Nach Aufgaben & Probeprüfungen", "By exercises & mock exams")}
            </button>
          </div>
        </div>

        {modus === "kapitel" ? (
          kapitelGruppen.length === 0 ? (
            <p className="klein gedaempft" data-testid="cortex-kapitel-leer">
              {tr(
                "Noch keine Themenpunkte, Whiteboards oder vorbereiteten Lektionen vorhanden. Starte eine Lektion oder ergänze Quellen im Ordner.",
                "No topic points, whiteboards or prepared lessons yet. Start a lesson or add sources to the folder.",
              )}
            </p>
          ) : (
            <div className="cortex-kapitel-gruppen" data-testid="cortex-kapitel-liste">
              {kapitelGruppen.map((kap) => (
                <section
                  key={kap.id}
                  className="cortex-kapitel-gruppe"
                  aria-label={kap.titel}
                  data-testid={`cortex-kapitel-gruppe-${kap.id}`}
                >
                  <div className="cortex-kapitel-kopf">
                    <div className="cortex-kapitel-titel">
                      <h3>{kapitelUeberschrift(kap.nr, kap.titel)}</h3>
                      {kap.seiteVon != null && kap.seiteBis != null && (
                        <span className="klein gedaempft cortex-zentrale-zahl">
                          {tr(`S. ${kap.seiteVon}–${kap.seiteBis}`, `p. ${kap.seiteVon}–${kap.seiteBis}`)}
                        </span>
                      )}
                    </div>
                    <div className="cortex-kapitel-meta">
                      {(kap.fortschritt.gesamt > 0 || !kap.istFallback) && (
                        <div className="cortex-kapitel-balken">
                          <Balken
                            anteil={kap.fortschritt.anteil}
                            name={tr(
                              `Fortschritt ${kap.titel}: ${kap.fortschritt.prozent} Prozent`,
                              `Progress ${kap.titel}: ${kap.fortschritt.prozent} percent`,
                            )}
                          />
                          <span
                            className="klein gedaempft cortex-zentrale-zahl"
                            data-testid={`cortex-kapitel-fortschritt-${kap.id}`}
                          >
                            {kap.fortschritt.prozent} % ({kap.fortschritt.erledigt}/{kap.fortschritt.gesamt})
                          </span>
                        </div>
                      )}
                      {kap.punkte.length === 0 && !kap.istFallback && (
                        <button
                          type="button"
                          aria-label={tr(`Vorab generieren für ${kap.titel}`, `Pre-generate for ${kap.titel}`)}
                          title={tr(
                            `Lektion für „${kap.titel}“ vorab vorbereiten`,
                            `Pre-generate a lesson for “${kap.titel}”`,
                          )}
                          data-testid={`cortex-kapitel-vorab-${kap.id}`}
                          onClick={() =>
                            onVorabGenerieren({
                              id: kap.id,
                              titel: kap.titel,
                              istUpdate: false,
                              datei: hauptskriptPfad ?? null,
                            })
                          }
                        >
                          {tr("Vorab generieren", "Pre-generate")}
                        </button>
                      )}
                    </div>
                  </div>

                  {kap.punkte.length > 0 ? (
                    <ul className="cortex-punkt-liste">
                      {kap.punkte.map((gruppe) => {
                        const vorhandeneLektion = gruppe.lektionen[0] ?? null;
                        const istFertig = Boolean(
                          gruppe.thema?.erledigt ||
                            gruppe.thema?.stand === "allein" ||
                            gruppe.thema?.kaestchen === "sitzt",
                        );
                        return (
                          <li
                            key={gruppe.id}
                            className="cortex-punkt-zeile"
                            data-testid={`cortex-punkt-${gruppe.id}`}
                          >
                            <div className="cortex-punkt-kopf">
                              <div className="cortex-punkt-titel">
                                {onThemaOeffnen && !gruppe.istFallback ? (
                                  <button
                                    type="button"
                                    className="verweis"
                                    aria-label={tr(`Lernpfad öffnen: ${gruppe.titel}`, `Open learning path: ${gruppe.titel}`)}
                                    title={tr(`Lernpfad für „${gruppe.titel}“ starten`, `Start learning path for “${gruppe.titel}”`)}
                                    onClick={() => onThemaOeffnen(gruppe.id, gruppe.titel)}
                                  >
                                    <strong>{gruppe.titel}</strong>
                                  </button>
                                ) : (
                                  <strong>{gruppe.titel}</strong>
                                )}
                                {istFertig && <span className="chip">{tr("Sitzt", "Mastered")}</span>}
                              </div>
                              {!gruppe.istFallback && (
                                <div className="cortex-punkt-aktionen">
                                  {vorhandeneLektion ? (
                                    <button
                                      type="button"
                                      aria-label={tr(`Lektion updaten für ${gruppe.titel}`, `Update lesson for ${gruppe.titel}`)}
                                      title={tr(
                                        `Vorhandene Lektion für „${gruppe.titel}“ aktualisieren`,
                                        `Update existing lesson for “${gruppe.titel}”`,
                                      )}
                                      data-testid={`cortex-punkt-update-${gruppe.id}`}
                                      onClick={() =>
                                        onVorabGenerieren({
                                          id: gruppe.id,
                                          titel: gruppe.titel,
                                          istUpdate: true,
                                          lektionId: vorhandeneLektion.id,
                                          datei: vorhandeneLektion.datei ?? gruppe.thema?.datei ?? null,
                                        })
                                      }
                                    >
                                      {tr("Lektion updaten", "Update lesson")}
                                    </button>
                                  ) : (
                                    <button
                                      type="button"
                                      aria-label={tr(`Vorab generieren für ${gruppe.titel}`, `Pre-generate for ${gruppe.titel}`)}
                                      title={tr(
                                        `Lektion für „${gruppe.titel}“ vorab vorbereiten`,
                                        `Pre-generate a lesson for “${gruppe.titel}”`,
                                      )}
                                      data-testid={`cortex-punkt-vorab-${gruppe.id}`}
                                      onClick={() =>
                                        onVorabGenerieren({
                                          id: gruppe.id,
                                          titel: gruppe.titel,
                                          istUpdate: false,
                                          datei: gruppe.thema?.datei ?? null,
                                        })
                                      }
                                    >
                                      {tr("Vorab generieren", "Pre-generate")}
                                    </button>
                                  )}
                                </div>
                              )}
                            </div>

                            {(gruppe.aufgaben.length > 0 ||
                              gruppe.whiteboards.length > 0 ||
                              gruppe.lektionen.length > 0) && (
                              <div className="cortex-punkt-material">
                                {gruppe.aufgaben.map((a, idx) => {
                                  const aKey = a.id ?? `${gruppe.id}-aufg-${idx}`;
                                  const aErledigt = Boolean(
                                    a.erledigt ||
                                      a.stand === "allein" ||
                                      a.uebung === "gerechnet" ||
                                      a.uebung === "erklaert",
                                  );
                                  return (
                                    <button
                                      key={aKey}
                                      type="button"
                                      className="verweis klein cortex-material-link"
                                      aria-label={tr(`Aufgabe öffnen: ${a.titel}`, `Open exercise: ${a.titel}`)}
                                      title={tr(`Aufgabe „${a.titel}“ direkt öffnen`, `Open exercise “${a.titel}” directly`)}
                                      data-testid={`cortex-aufgabe-${aKey}`}
                                      onClick={() => oeffneAufgabe(a)}
                                    >
                                      <span className="chip">{tr("Aufgabe", "Exercise")}</span>
                                      <span>
                                        {a.nr && !a.titel.includes(a.nr) ? `${a.nr} ` : ""}
                                        {a.titel}
                                      </span>
                                      {aErledigt && <span className="gedaempft">✓</span>}
                                    </button>
                                  );
                                })}
                                {gruppe.whiteboards.map((wb) => (
                                  <button
                                    key={wb.id}
                                    type="button"
                                    className="verweis klein cortex-material-link"
                                    disabled={wbOeffnet !== null}
                                    aria-label={tr(`Whiteboard öffnen: ${wb.titel}`, `Open whiteboard: ${wb.titel}`)}
                                    title={tr(
                                      `Whiteboard „${wb.titel}“ im Tutor öffnen`,
                                      `Open whiteboard “${wb.titel}” in Tutor`,
                                    )}
                                    data-testid={`cortex-wb-${wb.id}`}
                                    onClick={() => onWhiteboardOeffnen(wb.id)}
                                  >
                                    <span className="chip">{tr("Whiteboard", "Whiteboard")}</span>
                                    <span>{wb.titel}</span>
                                  </button>
                                ))}
                                {gruppe.lektionen.map((l) =>
                                  onLektionOeffnen ? (
                                    <button
                                      key={l.id}
                                      type="button"
                                      className="verweis klein cortex-material-lektion"
                                      aria-label={tr(`Lektion öffnen: ${l.titel}`, `Open lesson: ${l.titel}`)}
                                      title={tr(`Lektion „${l.titel}“ öffnen`, `Open lesson “${l.titel}”`)}
                                      data-testid={`cortex-lektion-${l.id}`}
                                      onClick={() => onLektionOeffnen(l, gruppe.istFallback ? null : gruppe.id)}
                                    >
                                      <span className="chip">{tr("Lektion", "Lesson")}</span>
                                      <span>{l.titel}</span>
                                      <span className="gedaempft">· {lektionStatusText(l.status)}</span>
                                    </button>
                                  ) : (
                                    <span
                                      key={l.id}
                                      className="cortex-material-lektion klein"
                                      data-testid={`cortex-lektion-${l.id}`}
                                    >
                                      <span className="chip">{tr("Lektion", "Lesson")}</span>
                                      <span>{l.titel}</span>
                                      <span className="gedaempft">· {lektionStatusText(l.status)}</span>
                                    </span>
                                  ),
                                )}
                              </div>
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  ) : kap.aufgaben.length > 0 ? (
                    <div className="cortex-punkt-material">
                      {kap.aufgaben.map((a, idx) => {
                        const aKey = a.id ?? `${kap.id}-aufg-${idx}`;
                        return (
                          <button
                            key={aKey}
                            type="button"
                            className="verweis klein cortex-material-link"
                            aria-label={tr(`Aufgabe öffnen: ${a.titel}`, `Open exercise: ${a.titel}`)}
                            title={tr(`Aufgabe „${a.titel}“ direkt öffnen`, `Open exercise “${a.titel}” directly`)}
                            data-testid={`cortex-aufgabe-${aKey}`}
                            onClick={() => oeffneAufgabe(a)}
                          >
                            <span className="chip">{tr("Aufgabe", "Exercise")}</span>
                            <span>{a.titel}</span>
                          </button>
                        );
                      })}
                    </div>
                  ) : null}
                </section>
              ))}
            </div>
          )
        ) : aufgabenGruppen.length === 0 ? (
          <p className="klein gedaempft" data-testid="cortex-aufgaben-leer">
            {tr(
              "Noch keine Übungsblätter oder Probeprüfungen zugeordnet. Ordne Dateien im Steckbrief zu oder starte eine Übung.",
              "No exercise sheets or mock exams linked yet. Assign files in the profile or start an exercise.",
            )}
          </p>
        ) : (
          <ul className="cortex-punkt-liste" data-testid="cortex-aufgaben-liste">
            {aufgabenGruppen.map((eintrag) => {
              const istProbe = eintrag.aufgespart || eintrag.art === "probepruefung";
              return (
                <li
                  key={eintrag.id}
                  className="cortex-punkt-zeile"
                  data-testid={`cortex-aufgabe-gruppe-${eintrag.id}`}
                >
                  <div className="cortex-punkt-kopf">
                    <div className="cortex-punkt-titel">
                      <span className="chip">{pruefungArtText(eintrag.art)}</span>
                      <strong>{eintrag.titel}</strong>
                      {eintrag.aufgespart && <span className="chip">{tr("Aufgespart", "Reserved")}</span>}
                      {(eintrag.offeneAufgaben.length > 0 || eintrag.erledigteAufgaben.length > 0) && (
                        <span className="klein gedaempft cortex-zentrale-zahl">
                          {tr(
                            `${eintrag.offeneAufgaben.length} offen · ${eintrag.erledigteAufgaben.length} erledigt`,
                            `${eintrag.offeneAufgaben.length} open · ${eintrag.erledigteAufgaben.length} done`,
                          )}
                        </span>
                      )}
                    </div>
                    <div className="cortex-punkt-aktionen">
                      <button
                        type="button"
                        aria-label={
                          istProbe
                            ? tr(`Probeprüfung starten: ${eintrag.titel}`, `Start mock exam: ${eintrag.titel}`)
                            : tr(`Übung starten: ${eintrag.titel}`, `Start exercise: ${eintrag.titel}`)
                        }
                        title={
                          istProbe
                            ? tr("Als Probeprüfung mit gespeicherten Hilfsmitteln starten", "Start as mock exam with saved aids")
                            : tr("Direkt als Übung öffnen", "Open directly as exercise")
                        }
                        data-testid={`cortex-aufgabe-start-${eintrag.id}`}
                        onClick={() => {
                          if (onPruefungStarten) {
                            onPruefungStarten(eintrag, istProbe);
                            return;
                          }
                          lektionModul.lektionFenster.oeffne({
                            uebung: true,
                            cortex: cortexName,
                            datei: eintrag.pfad,
                            pruefung: eintrag.id === "__weitere_aufgaben__" ? null : eintrag.id,
                          });
                          geheZu("tutor");
                        }}
                      >
                        {istProbe ? tr("Probeprüfung", "Mock exam") : tr("Üben", "Practice")}
                      </button>
                    </div>
                  </div>

                  {eintrag.offeneAufgaben.length > 0 && (
                    <div className="cortex-aufgaben-offen klein">
                      {eintrag.offeneAufgaben.map((a, idx) => (
                        <span key={a.id ?? `${eintrag.id}-offen-${idx}`} className="chip">
                          {a.nr ? `${a.nr} ` : ""}
                          {a.titel}
                        </span>
                      ))}
                    </div>
                  )}

                  {eintrag.verknuepfteThemen.length > 0 && (
                    <div className="cortex-unterpunkte">
                      <span className="klein gedaempft">
                        {tr("Verknüpfte Unterpunkte:", "Linked sub-topics:")}
                      </span>
                      {eintrag.verknuepfteThemen.map((t) => {
                        const vorhandene = materialNachId.get(t.id)?.lektionen[0] ?? null;
                        const hatLektion = Boolean(vorhandene);
                        return (
                          <button
                            key={t.id}
                            type="button"
                            className="verweis klein"
                            data-testid={`cortex-unterpunkt-${eintrag.id}-${t.id}`}
                            aria-label={
                              hatLektion
                                ? tr(`Lektion updaten für Unterpunkt ${t.titel}`, `Update lesson for sub-topic ${t.titel}`)
                                : tr(`Vorab generieren für Unterpunkt ${t.titel}`, `Pre-generate for sub-topic ${t.titel}`)
                            }
                            title={
                              hatLektion
                                ? tr(`Lektion für „${t.titel}“ aktualisieren`, `Update lesson for “${t.titel}”`)
                                : tr(`Lektion für „${t.titel}“ vorab generieren`, `Pre-generate lesson for “${t.titel}”`)
                            }
                            onClick={() =>
                              onVorabGenerieren({
                                id: t.id,
                                titel: t.titel,
                                istUpdate: hatLektion,
                                lektionId: vorhandene?.id,
                                datei: vorhandene?.datei ?? t.datei ?? null,
                              })
                            }
                          >
                            {t.titel} (
                            {hatLektion ? tr("Lektion updaten", "Update lesson") : tr("Vorab generieren", "Pre-generate")})
                          </button>
                        );
                      })}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

export interface CortexDetailAnsichtProps {
  cortex: OrdnerCortex;
  api?: Pick<ExplorerApi, "cortexDurchsehen" | "cortexEinrichten">;
  startSchritt?: SteckbriefSchritt;
  onZurueck: () => void;
  cortexWahl?: () => ReactNode;
  onGeaendert?: () => void;
  /** Optional topic points for Cortex v2 chapter mode & progress. */
  themen?: readonly CortexThemaPunkt[];
  /** Optional exercises for Cortex v2 progress & exercise/exam mode. */
  aufgaben?: readonly CortexAufgabeEintrag[];
  /** Optional exams/sheets overriding derived folder exams/sheets. */
  pruefungen?: readonly CortexPruefungEintrag[];
  /** Optional whiteboards (falls back to `whiteboardsListe()` filtered by Cortex). */
  whiteboards?: readonly CortexWhiteboardRef[];
  /** Optional prepared lessons (falls back to `lektionApi.offene()` filtered by Cortex). */
  lektionen?: readonly CortexLektionRef[];
  /** Optional linked notes for multi-source overview badges. */
  notizen?: readonly MultiNotizEingabe[];
  /** Optional linked lecture recordings for multi-source overview badges. */
  vorlesungen?: readonly MultiVorlesungEingabe[];
  /** Optional PDF TOC overriding `skriptCacheLesen(hauptskriptPfad)`. */
  skriptToc?: readonly LektionKapitel[];
  /** Optional callback for "Vorab generieren" / "Lektion updaten". */
  onVorabGenerieren?: (aktion: VorabLektionAktion) => void;
  /** Optional callback when opening a whiteboard directly from a Cortex point. */
  onWhiteboardOeffnen?: (id: string) => void;
}

/**
 * Unified Cortex Overview for a folder-bound Cortex (WF6 Step 5): plain paper surface without a
 * whiteboard toolbar, direct starts (Lesson / Exercise / Mock Exam with WF3 hilfsmittel),
 * KaTeX notation table, "Was fehlt noch" banner, `cortex_auffrischen`, and collapsible lists for
 * sources & past exams (including live `aufgespart` lock toggles).
 */
export function CortexDetailAnsicht({
  cortex,
  api = explorerApi,
  startSchritt,
  onZurueck,
  cortexWahl,
  onGeaendert,
  themen: propThemen,
  aufgaben: propAufgaben,
  pruefungen: propPruefungen,
  whiteboards: propWhiteboards,
  lektionen: propLektionen,
  notizen: propNotizen,
  vorlesungen: propVorlesungen,
  skriptToc: propSkriptToc,
  onVorabGenerieren,
  onWhiteboardOeffnen,
}: CortexDetailAnsichtProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { geheZu } = useNavigation();
  const [durchsicht, setDurchsicht] = useState<CortexDurchsicht | null>(null);
  const [assistentSchritt, setAssistentSchritt] = useState<SteckbriefSchritt | null>(startSchritt ?? null);
  const [auffrischt, setAuffrischt] = useState(false);
  const [statusMeldung, setStatusMeldung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [stand, setStand] = useState(0);
  const [geladeneWhiteboards, setGeladeneWhiteboards] = useState<CortexWhiteboardRef[]>([]);
  const [geladeneLektionen, setGeladeneLektionen] = useState<CortexLektionRef[]>([]);
  const [geladenesToc, setGeladenesToc] = useState<LektionKapitel[]>([]);
  const [wbOeffnet, setWbOeffnet] = useState<string | null>(null);
  const auffrischSperre = useRef(false);
  const wbSperreRef = useRef(false);
  const lebtRef = useRef(true);
  const angabenRef = useRef<CortexAngaben | null>(null);
  const speicherKetteRef = useRef<Promise<void>>(Promise.resolve());

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (startSchritt) setAssistentSchritt(startSchritt);
  }, [startSchritt]);

  useEffect(() => {
    let aktuell = true;
    api
      .cortexDurchsehen(cortex.vaultId, cortex.ordner)
      .then((d) => {
        if (!aktuell) return;
        angabenRef.current = d.angaben;
        setDurchsicht(d);
      })
      .catch((e) => {
        if (aktuell) setFehler(String(e));
      });
    return () => {
      aktuell = false;
    };
  }, [api, cortex.vaultId, cortex.ordner, stand]);

  useEffect(() => {
    if (propWhiteboards !== undefined && propLektionen !== undefined) return;
    let aktuell = true;
    const ordnerNorm = cortex.ordner.trim().toLowerCase();

    if (propWhiteboards === undefined) {
      whiteboardsListe()
        .then((liste) => {
          if (!aktuell) return;
          const passend = liste
            .filter((w) => w.cortex.trim().toLowerCase() === ordnerNorm)
            .map((w): CortexWhiteboardRef => ({
              id: w.id,
              titel: w.titel,
              cortex: w.cortex,
              zuletzt: w.zuletzt,
            }));
          setGeladeneWhiteboards(passend);
        })
        .catch(() => {});
    }

    if (propLektionen === undefined) {
      let offeneFn: (() => Promise<import("../../../typen/Vorbereitung").Vorbereitung[]>) | undefined;
      try {
        offeneFn = lektionModul.vorbereitungApi?.offene;
      } catch {
        offeneFn = undefined;
      }
      if (typeof offeneFn === "function") {
        offeneFn()
          .then((liste) => {
            if (!aktuell) return;
            const passend: CortexLektionRef[] = [];
            for (const v of liste) {
              const wunsch = (v.wunsch ?? {}) as { cortex?: string | null; was?: string; datei?: string | null };
              const wCortex = typeof wunsch.cortex === "string" ? wunsch.cortex.trim().toLowerCase() : "";
              if (!wCortex || wCortex !== ordnerNorm) continue;
              passend.push({
                id: v.id,
                titel: (typeof wunsch.was === "string" && wunsch.was.trim()) || v.id,
                status: v.fehler ? "fehler" : v.ergebnis ? "bereit" : "laeuft",
                datei: typeof wunsch.datei === "string" ? wunsch.datei : null,
              });
            }
            setGeladeneLektionen(passend);
          })
          .catch(() => {});
      }
    }

    return () => {
      aktuell = false;
    };
  }, [cortex.ordner, propWhiteboards, propLektionen, stand]);

  const angaben = durchsicht?.angaben ?? null;
  const dateien = durchsicht?.dateien ?? cortex.dateien;
  const luecken = berechneLuecken(angaben, dateien.length);
  const erlaubt = hilfsmittelZusammenfassung(angaben?.hilfsmittel);
  const aufgespartSet = new Set(angaben?.aufgespart ?? []);
  const alte = angaben?.altpruefungen ?? [];

  const kurzPfad = (pfad: string) =>
    pfad.startsWith(`${cortex.ordner}/`) ? pfad.slice(cortex.ordner.length + 1) : pfad;

  const hauptskriptPfad = angaben?.hauptskriptum
    ? (dateien.find((d) => d.kennung === angaben.hauptskriptum)?.pfad ?? null)
    : null;

  useEffect(() => {
    if (propSkriptToc !== undefined || !hauptskriptPfad) return;
    let aktuell = true;
    skriptCacheLesen(hauptskriptPfad)
      .then((cache) => {
        if (aktuell && cache?.toc && cache.toc.length > 0) setGeladenesToc(cache.toc);
      })
      .catch(() => {});
    return () => {
      aktuell = false;
    };
  }, [propSkriptToc, hauptskriptPfad, stand]);

  const effektiveThemen = propThemen ?? [];
  const effektiveAufgaben = propAufgaben ?? [];
  const effektiveWhiteboards = propWhiteboards ?? geladeneWhiteboards;
  const effektiveLektionen = propLektionen ?? geladeneLektionen;
  const effektivesToc = propSkriptToc ?? geladenesToc;

  const effektivePruefungen = useMemo<CortexPruefungEintrag[]>(() => {
    if (propPruefungen !== undefined) return [...propPruefungen];
    const liste: CortexPruefungEintrag[] = [];
    for (const d of dateien) {
      const rolle = angaben ? dateiRolleLesen(d, angaben) : null;
      const istAlt = rolle === "altpruefung_prof" || rolle === "altpruefung_fremd" || d.art === "altpruefung";
      const istBlatt =
        d.art === "uebungsblatt" ||
        (rolle === "uebungsblatt" && !/\.(md|markdown|txt|org|mp3|wav|m4a|ogg|flac|webm|opus|aac)$/i.test(d.pfad));
      if (!istAlt && !istBlatt) continue;
      liste.push({
        id: d.kennung,
        titel: dateiName(d.pfad),
        art: istAlt ? "altpruefung" : "uebung",
        aufgespart: aufgespartSet.has(d.kennung),
        pfad: d.pfad,
      });
    }
    return liste;
  }, [propPruefungen, dateien, angaben]);

  function vorabStarten(aktion: VorabLektionAktion) {
    if (onVorabGenerieren) {
      onVorabGenerieren(aktion);
      return;
    }
    lektionModul.lektionFenster.oeffne({
      cortex: cortex.ordner,
      datei: aktion.datei ?? hauptskriptPfad ?? undefined,
      was: aktion.istUpdate
        ? tr(`Lektion aktualisieren: ${aktion.titel}`, `Update lesson: ${aktion.titel}`)
        : aktion.titel,
    });
    geheZu("tutor");
  }

  async function oeffneWhiteboard(id: string) {
    if (onWhiteboardOeffnen) {
      onWhiteboardOeffnen(id);
      return;
    }
    if (wbSperreRef.current) return;
    wbSperreRef.current = true;
    setWbOeffnet(id);
    setFehler(null);
    const lies = <K extends keyof typeof lektionModul>(name: K): (typeof lektionModul)[K] | undefined => {
      try {
        return lektionModul[name];
      } catch {
        return undefined;
      }
    };
    try {
      const vorher = tutorBrett.zustand()?.brett;
      const halte = lies("halteBrett");
      if (vorher && vorher !== id && typeof halte === "function") halte(vorher);
      const starte = lies("starteBrett");
      if (typeof starte === "function") starte(id);
      const s = await whiteboardOeffnen(id);
      tutorBrett.setze({ art: "brett", brett: s.id, titel: s.titel });
      await freiSteuerung.frisch();
      const planApi = lies("plan");
      if (typeof planApi?.lies === "function") await planApi.lies(s.id);
      const lekApi = lies("lektionApi");
      const p =
        typeof planApi?.stand === "function"
          ? planApi.stand(s.id)
          : typeof lekApi?.stand === "function"
            ? await lekApi.stand(s.id).catch(() => null)
            : null;
      if (p && p.ablauf !== "frei") {
        tutorBrett.setze(
          { art: "brett", brett: s.id, titel: s.titel },
          { ablauf: p.ablauf === "uebung" ? "uebung" : "lektion", cortex: s.cortex ?? null },
        );
      }
      if (lebtRef.current) geheZu("tutor");
    } catch (e) {
      if (lebtRef.current) setFehler(String(e));
    } finally {
      wbSperreRef.current = false;
      if (lebtRef.current) setWbOeffnet(null);
    }
  }

  function direktStart(
    ziel: "lektion" | "uebung" | "probe",
    ueberschreibung?: { hilfsmittel?: string[]; hilfsmittelText?: string | null },
  ) {
    if (ziel === "lektion") {
      lektionModul.lektionFenster.oeffne({ cortex: cortex.ordner });
      geheZu("tutor");
      return;
    }
    if (ziel === "uebung") {
      lektionModul.lektionFenster.oeffne({ uebung: true, cortex: cortex.ordner });
      geheZu("tutor");
      return;
    }
    const mittel = ueberschreibung?.hilfsmittel ?? angabenRef.current?.hilfsmittel ?? angaben?.hilfsmittel ?? [];
    const mittelText =
      ueberschreibung && "hilfsmittelText" in ueberschreibung
        ? (ueberschreibung.hilfsmittelText ?? null)
        : hilfsmittelZusammenfassung(mittel);
    window.dispatchEvent(
      new CustomEvent("brainfog:probepruefung-starten", {
        detail: {
          cortex: cortex.ordner,
          hilfsmittel: mittel,
          hilfsmittelText: mittelText,
        },
      }),
    );
    geheZu("tutor");
  }

  function speichernTeil(aktualisiere: (alt: CortexAngaben) => CortexAngaben, meldung: string) {
    const basis = angabenRef.current ?? durchsicht?.angaben;
    if (!basis) return Promise.resolve();
    const naechste = bereinigeAngaben(aktualisiere(basis));
    // Update ref & optimistic UI synchronously before `await` so rapid consecutive edits never lose updates.
    angabenRef.current = naechste;
    setDurchsicht((alt) => (alt ? { ...alt, angaben: naechste } : alt));
    setFehler(null);

    const lauf = speicherKetteRef.current.then(async () => {
      try {
        await api.cortexEinrichten(cortex.vaultId, cortex.ordner, naechste);
        if (!lebtRef.current) return;
        setStatusMeldung(meldung);
        window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
        onGeaendert?.();
      } catch (e) {
        if (lebtRef.current) setFehler(String(e));
      }
    });
    speicherKetteRef.current = lauf;
    return lauf;
  }

  async function auffrischen() {
    if (auffrischSperre.current) return;
    auffrischSperre.current = true;
    setAuffrischt(true);
    setFehler(null);
    try {
      const vorher =
        durchsicht && angabenRef.current ? { ...durchsicht, angaben: angabenRef.current } : durchsicht;
      const res = await cortexAuffrischenSicher(api, cortex.vaultId, cortex.ordner, vorher);
      if (!lebtRef.current) return;
      if (res.durchsicht) {
        angabenRef.current = res.durchsicht.angaben;
        setDurchsicht(res.durchsicht);
      }
      const n = res.neueDateien.length;
      const namen = res.neueDateien.map((d) => dateiName(d.pfad)).join(", ");
      setStatusMeldung(
        n === 0
          ? tr(
              "Ordner neu geprüft: keine neuen Dateien gefunden. Manuelle Rollen blieben erhalten.",
              "Folder re-checked: no new files found. Manual roles were preserved.",
            )
          : tr(
              `Ordner neu geprüft: ${n} neue ${n === 1 ? "Datei" : "Dateien"} hinzugefügt (${namen}). Manuelle Rollen blieben erhalten.`,
              `Folder re-checked: added ${n} new ${n === 1 ? "file" : "files"} (${namen}). Manual roles were preserved.`,
            ),
      );
      window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
      onGeaendert?.();
    } catch (e) {
      if (lebtRef.current) setFehler(String(e));
    } finally {
      auffrischSperre.current = false;
      if (lebtRef.current) setAuffrischt(false);
    }
  }

  if (assistentSchritt !== null) {
    return (
      <section className="ansicht faecher cortex-seite" data-testid="cortex-detail-assistent">
        <SteckbriefAssistent
          api={api}
          vault={cortex.vaultId}
          ordner={cortex.ordner}
          startSchritt={assistentSchritt}
          onSchliessen={() => setAssistentSchritt(null)}
          onFertig={({ angaben: neu }) => {
            angabenRef.current = neu;
            setAssistentSchritt(null);
            setStand((n) => n + 1);
            window.dispatchEvent(new Event(DATEIEN_GEAENDERT));
            onGeaendert?.();
          }}
          onDirektStart={(ziel, _name, hilfsmittel, hilfsmittelText) => {
            setAssistentSchritt(null);
            direktStart(ziel, { hilfsmittel, hilfsmittelText });
          }}
        />
      </section>
    );
  }

  const meta = [
    angaben?.pruefer,
    angaben?.form,
    angaben?.dauer_min ? tr(`${angaben.dauer_min} Min.`, `${angaben.dauer_min} min`) : null,
    angaben?.termin,
    erlaubt ? tr(`Hilfsmittel: ${erlaubt}`, `Aids: ${erlaubt}`) : null,
  ].filter(Boolean);

  return (
    <section className="ansicht faecher cortex-seite" data-testid="cortex-detail-ansicht">
      <header className="ansicht-kopf cortex-detail-kopf">
        <div>
          <button
            type="button"
            className="verweis klein"
            aria-label={tr("Zurück zu allen Cortexen", "Back to all Cortices")}
            title={tr("Zurück zur Cortex-Übersicht", "Back to Cortex overview")}
            onClick={onZurueck}
          >
            {tr("← Alle Cortexe", "← All Cortices")}
          </button>
          <h1>{cortex.ordner}</h1>
          {meta.length > 0 && <p className="klein gedaempft">{meta.join(" · ")}</p>}
        </div>
        <div className="faecher-neu cortex-aktionen">
          {cortexWahl?.()}
          <button
            type="button"
            disabled={auffrischt}
            aria-label={tr("Cortex-Ordner auffrischen", "Refresh Cortex folder")}
            title={tr(
              "Neue Dateien im Ordner ergänzen, ohne bestehende Rollen zu überschreiben",
              "Add new files in the folder without overwriting existing roles",
            )}
            data-testid="cortex-auffrischen-btn"
            onClick={() => void auffrischen()}
          >
            {auffrischt ? tr("Frischt auf …", "Refreshing …") : tr("Auffrischen", "Refresh")}
          </button>
          <button
            type="button"
            aria-label={tr("Steckbrief bearbeiten", "Edit profile")}
            title={tr("5-Schritt-Steckbrief-Assistent öffnen", "Open 5-step profile wizard")}
            data-testid="cortex-steckbrief-bearbeiten"
            onClick={() => setAssistentSchritt(1)}
          >
            {tr("Steckbrief bearbeiten", "Edit profile")}
          </button>
          <button
            type="button"
            className="primaer"
            aria-label={tr("Lektion starten", "Start lesson")}
            title={tr("Direkt eine Lektion in diesem Cortex starten", "Start a lesson in this Cortex directly")}
            data-testid="cortex-direkt-lektion"
            onClick={() => direktStart("lektion")}
          >
            {tr("Lektion starten", "Start lesson")}
          </button>
          <button
            type="button"
            aria-label={tr("Übung starten", "Start exercise")}
            title={tr("Direkt eine Übung in diesem Cortex starten", "Start an exercise in this Cortex directly")}
            data-testid="cortex-direkt-uebung"
            onClick={() => direktStart("uebung")}
          >
            {tr("Übung starten", "Start exercise")}
          </button>
          <button
            type="button"
            aria-label={tr("Probeprüfung starten", "Start mock exam")}
            title={tr(
              "Direkt eine Probeprüfung mit den gespeicherten Hilfsmitteln starten",
              "Start a mock exam directly with the saved exam aids",
            )}
            data-testid="cortex-direkt-probe"
            onClick={() => direktStart("probe")}
          >
            {tr("Probeprüfung", "Mock exam")}
          </button>
          <button
            type="button"
            aria-label={tr("In Dateien öffnen", "Open in Files")}
            title={tr("Ordner in der Dateien-Ansicht öffnen", "Open folder in Files view")}
            onClick={() => geheZu("dateien")}
          >
            {tr("In Dateien öffnen", "Open in Files")}
          </button>
        </div>
      </header>

      {statusMeldung && (
        <div className="steckbrief-info-balken" role="status" data-testid="cortex-status-meldung">
          <span className="klein">{statusMeldung}</span>
          <button
            type="button"
            className="verweis klein"
            aria-label={tr("Statusmeldung ausblenden", "Dismiss status message")}
            title={tr("Hinweis schließen", "Close notice")}
            onClick={() => setStatusMeldung(null)}
          >
            <SymbolBild name="schliessen" groesse={12} />
          </button>
        </div>
      )}

      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}

      <WasFehltNochBanner luecken={luecken} onKlaeren={(schritt) => setAssistentSchritt(schritt)} />

      <CortexZentrale
        cortexName={cortex.ordner}
        hauptskriptPfad={hauptskriptPfad}
        quellen={dateien}
        themen={effektiveThemen}
        aufgaben={effektiveAufgaben}
        pruefungen={effektivePruefungen}
        whiteboards={effektiveWhiteboards}
        lektionen={effektiveLektionen}
        notizen={propNotizen}
        vorlesungen={propVorlesungen}
        skriptToc={effektivesToc}
        wbOeffnet={wbOeffnet}
        onVorabGenerieren={vorabStarten}
        onWhiteboardOeffnen={(id) => void oeffneWhiteboard(id)}
        onPruefungStarten={(eintrag, istProbe) => {
          if (istProbe) {
            direktStart("probe");
          } else {
            lektionModul.lektionFenster.oeffne({
              uebung: true,
              cortex: cortex.ordner,
              datei: eintrag.pfad,
              pruefung: eintrag.id === "__weitere_aufgaben__" ? null : eintrag.id,
            });
            geheZu("tutor");
          }
        }}
      />

      {/* KaTeX Notation Table — always visible & directly editable */}
      <section className="cortex-karte" aria-labelledby="cortex-notation-titel">
        <div className="cortex-karte-kopf">
          <h2 id="cortex-notation-titel">{tr("Verbindliche Notation (KaTeX)", "Binding notation (KaTeX)")}</h2>
          <span className="klein gedaempft">
            {hauptskriptPfad
              ? tr(`Quelle: ${kurzPfad(hauptskriptPfad)}`, `Source: ${kurzPfad(hauptskriptPfad)}`)
              : tr("Kein Hauptskriptum festgelegt", "No main script set")}
          </span>
        </div>
        <NotationsTabelle
          eintraege={angaben?.notation ?? []}
          onAendern={
            angaben
              ? (neu: CortexNotationsEintrag[]) =>
                  void speichernTeil(
                    (alt) => ({ ...alt, notation: neu }),
                    tr("Notationstabelle gespeichert.", "Notation table saved."),
                  )
              : undefined
          }
        />
      </section>

      {/* Collapsible Lists (WF6 Step 5) */}
      <details className="cortex-klapp" data-testid="cortex-klapp-quellen">
        <summary>
          <span>{tr("Quellen & Altprüfungen", "Sources & past exams")}</span>
          <span className="klein gedaempft">
            {tr(
              `${dateien.length} Dateien · ${alte.length} Altprüfungen (${aufgespartSet.size} aufgespart)`,
              `${dateien.length} files · ${alte.length} past exams (${aufgespartSet.size} reserved)`,
            )}
          </span>
        </summary>
        {dateien.length === 0 ? (
          <p className="klein gedaempft">{tr("Noch keine Dateien in diesem Cortex-Ordner.", "No files in this Cortex folder yet.")}</p>
        ) : (
          <ul className="cortex-quellen-liste">
            {dateien.map((d) => {
              const rolle = angaben ? dateiRolleLesen(d, angaben) : null;
              const istAlt = rolle === "altpruefung_prof" || rolle === "altpruefung_fremd";
              const istAufgespart = aufgespartSet.has(d.kennung);
              return (
                <li key={d.kennung} className="cortex-quellen-zeile">
                  <div>
                    <span className="klein">{kurzPfad(d.pfad)}</span>
                    {rolle && <span className="klein gedaempft"> · {rolle}</span>}
                  </div>
                  {istAlt && angaben && (
                    <button
                      type="button"
                      role="switch"
                      aria-checked={istAufgespart}
                      aria-label={tr(`Aufgespart für ${kurzPfad(d.pfad)}`, `Reserved for ${kurzPfad(d.pfad)}`)}
                      title={
                        istAufgespart
                          ? tr("Aufgespart aktiv: für Lektionen & Übungen gesperrt", "Reserved active: locked for lessons & exercises")
                          : tr("Für Probeprüfung aufsparen", "Reserve for mock exam")
                      }
                      className={istAufgespart ? "cortex-aufgespart-btn aktiv" : "cortex-aufgespart-btn"}
                      onClick={() =>
                        void speichernTeil(
                          (alt) => aufgespartUmschalten(alt, d.kennung, !istAufgespart),
                          istAufgespart
                            ? tr(
                                `„${kurzPfad(d.pfad)}“ wieder für Übungen freigegeben.`,
                                `“${kurzPfad(d.pfad)}” unlocked for exercises again.`,
                              )
                            : tr(
                                `„${kurzPfad(d.pfad)}“ aufgespart (für Lektionen & Übungen gesperrt).`,
                                `“${kurzPfad(d.pfad)}” reserved (locked for lessons & exercises).`,
                              ),
                        )
                      }
                    >
                      {istAufgespart ? tr("Aufgespart (gesperrt)", "Reserved (locked)") : tr("Aufsparen", "Reserve")}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </details>

      {(angaben?.vorwissen || (angaben?.verknuepft?.length ?? 0) > 0) && (
        <details className="cortex-klapp" data-testid="cortex-klapp-vorwissen">
          <summary>
            <span>{tr("Vorwissen & Verknüpfungen", "Prior knowledge & links")}</span>
            <span className="klein gedaempft">
              {tr(`${(angaben?.verknuepft ?? []).length} verknüpft`, `${(angaben?.verknuepft ?? []).length} linked`)}
            </span>
          </summary>
          {angaben?.vorwissen && (
            <p className="klein">
              <strong>{tr("Vorwissen:", "Prior knowledge:")}</strong> {angaben.vorwissen}
            </p>
          )}
          {(angaben?.verknuepft?.length ?? 0) > 0 && (
            <p className="klein gedaempft">
              <strong>{tr("Verknüpfte Cortexe:", "Linked Cortices:")}</strong> {angaben!.verknuepft!.join(", ")}
            </p>
          )}
        </details>
      )}
    </section>
  );
}
