import { useEffect, useState } from "react";
import { meldeStartseite } from "../buehne/zustand";
import { laufText, stufenName, stufenSatz } from "./spieler-darstellung";
import type { Voraussetzung } from "../../../typen/Voraussetzung";
import { Markdown } from "../markdown/Markdown";
import type { LektionKurz, Stand, Stufe, Tiefe, TiefeVorschlag } from "./typen";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";

const STUFEN: readonly Stufe[] = ["C", "H", "A"];

/** How deep the hour goes: name and one sentence (the same words the tutor gets, `Tiefe::satz`). */
function tiefenOptionen(sprache: AppSprache): readonly { tiefe: Tiefe; name: string; satz: string }[] {
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  return [
    { tiefe: "voll", name: tr("Voll", "Full"), satz: tr("Alles mit Herleitung.", "Everything with derivations.") },
    { tiefe: "knapp", name: tr("Knapp", "Concise"), satz: tr("Nur die Kernideen.", "Core ideas only.") },
    {
      tiefe: "wichtigstes",
      name: tr("Nur das Wichtigste", "Essentials only"),
      satz: tr("Was eine Prüfung verlangt, ohne Herleitung.", "What an exam requires, without derivations."),
    },
  ];
}

interface Props {
  lektion: LektionKurz;
  /** Where the lesson sits, e.g. "1.2 in Kristallstruktur"; `null` without a topic. */
  ort: string | null;
  /** The lesson that was started and not finished, if any. */
  laufend: Stand | null;
  /** The core's reason when a start was refused. */
  zeile?: string | null;
  /** Prerequisites that do not sit yet (`lernen::unsichere_voraussetzungen`). */
  voraussetzungen?: readonly Voraussetzung[];
  /** Opens a node in "Gehirn". */
  onKnoten?: (id: string) => void;
  /** What the plan suggests for the depth (an exam is near); the choice starts on it. */
  tiefeVorschlag?: TiefeVorschlag | null;
  onStart: (stufe: Stufe, tiefe: Tiefe) => void;
  onWeiter: () => void;
  onZurueck: () => void;
}

/**
 * Before a lesson starts: how to learn it. Three plain choices, one sentence each; the usual
 * level (from the progress log) is the main button. No stage colors: the letter names the mask,
 * the stages themselves are kept by the Lernzentrale for now.
 */
export function StartWahl({ lektion, ort, laufend, zeile = null, voraussetzungen = [], onKnoten, tiefeVorschlag = null, onStart, onWeiter, onZurueck }: Props) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const tiefen = tiefenOptionen(sprache);
  const selbst = laufend?.lektion === lektion.id;
  const andere = laufend && !selbst ? laufend : null;
  useEffect(() => {
    meldeStartseite(lektion.id);
    return () => meldeStartseite(null);
  }, [lektion.id]);
  // The suggestion arrives after the first render; until he picks himself it decides.
  const [eigene, setEigene] = useState<Tiefe | null>(null);
  useEffect(() => setEigene(null), [lektion.id]);
  const tiefe: Tiefe = eigene ?? tiefeVorschlag?.tiefe ?? "voll";
  const meta = [
    ort,
    lektion.dauer_min !== null ? tr(`etwa ${lektion.dauer_min} min`, `about ${lektion.dauer_min} min`) : null,
  ]
    .filter(Boolean)
    .join(", ");

  return (
    <section className="ansicht startwahl" data-testid="startwahl" aria-labelledby="startwahl-titel">
      <nav className="brotkrumen klein" aria-label={tr("Pfad", "Breadcrumb")}>
        <button className="verweis" onClick={onZurueck}>
          {tr("Lektionen", "Lessons")}
        </button>
        <span aria-hidden="true">/</span>
        <span aria-current="page">{lektion.titel}</span>
      </nav>
      <header className="startwahl-kopf">
        <h1 id="startwahl-titel">{lektion.titel}</h1>
        {meta && <p className="klein gedaempft">{meta}</p>}
      </header>

      {selbst && laufend && (
        <div className="weiterlernen">
          <div className="weiterlernen-text">
            <span className="etikett">{tr("Läuft gerade", "In progress")}</span>
            <span className="klein gedaempft">{laufText(laufend, sprache)}</span>
          </div>
          <button className="primaer" onClick={onWeiter} autoFocus>
            {tr("Weiterlernen", "Continue")}
          </button>
        </div>
      )}

      {andere && (
        <p className="startwahl-hinweis klein">
          <span>
            {tr(
              `„${andere.titel}“ läuft noch. Startest du hier, endet sie, offene Schritte bleiben einfach offen.`,
              `“${andere.titel}” is still running. Starting here ends it; open steps simply remain open.`,
            )}
          </span>{" "}
          <button className="verweis" onClick={onWeiter}>
            {tr(`Zurück zu „${andere.titel}“`, `Back to “${andere.titel}”`)}
          </button>
        </p>
      )}
      {voraussetzungen.length > 0 && (
        <section className="startwahl-hinweis klein" data-testid="voraussetzungen" aria-labelledby="voraussetzungen-titel">
          <h2 id="voraussetzungen-titel" className="etikett">
            {tr("Erst auffrischen", "Refresh first")}
          </h2>
          <p>{tr("Dieser Lernpfad setzt das voraus, und es sitzt noch nicht:", "This learning path builds on these, and they are not solid yet:")}</p>
          <ul>
            {voraussetzungen.map((v) => (
              <li key={v.knoten}>
                <strong>{v.titel}</strong>
                {onKnoten && (
                  <>
                    {" "}
                    <button className="verweis" onClick={() => onKnoten(v.knoten)}>
                      {tr("Im Gehirn ansehen", "View in Brain")}
                    </button>
                  </>
                )}
                {v.aussage && <Markdown text={v.aussage} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      <h2 className="startwahl-frage">{selbst ? tr("Neu beginnen", "Start over") : tr("Wie willst du lernen?", "How do you want to learn?")}</h2>
      <div className="startwahl-tiefe" role="group" aria-label={tr("Tiefe wählen", "Choose depth")}>
        <span className="etikett">{tr("Wie tief?", "How deep?")}</span>
        <span className="auswahl">
          {tiefen.map((t) => (
            <button key={t.tiefe} aria-pressed={t.tiefe === tiefe} title={t.satz} onClick={() => setEigene(t.tiefe)}>
              {t.name}
            </button>
          ))}
        </span>
        <span className="klein gedaempft" data-testid="tiefe-satz">
          {tiefen.find((t) => t.tiefe === tiefe)?.satz}
          {tiefeVorschlag &&
            tiefeVorschlag.tiefe === tiefe &&
            eigene === null &&
            ` ${tiefeVorschlag.grund} ${tr("Der Plan schlägt das vor.", "Suggested by the plan.")}`}
        </span>
      </div>
      <div className="startwahl-optionen" role="group" aria-label={tr("Stufe wählen", "Choose stage")}>
        {STUFEN.map((s) => {
          const haupt = !selbst && s === lektion.stufe;
          return (
            <button
              key={s}
              className={haupt ? "startwahl-option primaer" : "startwahl-option"}
              data-testid={`stufe-${s}`}
              onClick={() => onStart(s, tiefe)}
              autoFocus={haupt}
            >
              <span className="modus-zeichen" aria-hidden="true">
                {s}
              </span>
              <span className="startwahl-text">
                <span className="startwahl-name">{stufenName(s, sprache)}</span>
                <span className="startwahl-satz">{stufenSatz(s, sprache)}</span>
              </span>
            </button>
          );
        })}
      </div>

      {zeile && (
        <p className="gedaempft" role="status">
          {zeile}
        </p>
      )}
    </section>
  );
}
