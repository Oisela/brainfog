import { useEffect, useRef, useState, type ReactNode } from "react";
import type { CortexAngaben } from "../../../typen/CortexAngaben";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";
import type { CortexNotationsEintrag } from "../../../typen/CortexNotationsEintrag";
import { lektionFenster } from "../brett/lektion";
import { SymbolBild } from "../design/SymbolBild";
import { DATEIEN_GEAENDERT, explorerApi, type ExplorerApi } from "../explorer/api";
import { useNavigation } from "../layout/navigation";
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
import { WasFehltNochBanner } from "./WasFehltNochBanner";
import type { OrdnerCortex } from "./CortexUebersicht";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";

export interface CortexDetailAnsichtProps {
  cortex: OrdnerCortex;
  api?: Pick<ExplorerApi, "cortexDurchsehen" | "cortexEinrichten">;
  startSchritt?: SteckbriefSchritt;
  onZurueck: () => void;
  cortexWahl?: () => ReactNode;
  onGeaendert?: () => void;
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
  const auffrischSperre = useRef(false);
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

  const angaben = durchsicht?.angaben ?? null;
  const dateien = durchsicht?.dateien ?? cortex.dateien;
  const luecken = berechneLuecken(angaben, dateien.length);
  const erlaubt = hilfsmittelZusammenfassung(angaben?.hilfsmittel);
  const aufgespartSet = new Set(angaben?.aufgespart ?? []);
  const alte = angaben?.altpruefungen ?? [];

  const kurzPfad = (pfad: string) =>
    pfad.startsWith(`${cortex.ordner}/`) ? pfad.slice(cortex.ordner.length + 1) : pfad;

  function direktStart(
    ziel: "lektion" | "uebung" | "probe",
    ueberschreibung?: { hilfsmittel?: string[]; hilfsmittelText?: string | null },
  ) {
    if (ziel === "lektion") {
      lektionFenster.oeffne({ cortex: cortex.ordner });
      geheZu("tutor");
      return;
    }
    if (ziel === "uebung") {
      lektionFenster.oeffne({ uebung: true, cortex: cortex.ordner });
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

  const hauptskriptPfad = angaben?.hauptskriptum
    ? (dateien.find((d) => d.kennung === angaben.hauptskriptum)?.pfad ?? null)
    : null;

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
