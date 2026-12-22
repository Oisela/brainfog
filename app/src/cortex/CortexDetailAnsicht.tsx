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
      setStatusMeldung(
        n === 0
          ? "Ordner neu geprüft: keine neuen Dateien gefunden. Manuelle Rollen blieben erhalten."
          : `Ordner neu geprüft: ${n} neue ${n === 1 ? "Datei" : "Dateien"} hinzugefügt (${res.neueDateien.map((d) => dateiName(d.pfad)).join(", ")}). Manuelle Rollen blieben erhalten.`,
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
    angaben?.dauer_min ? `${angaben.dauer_min} Min.` : null,
    angaben?.termin,
    erlaubt ? `Hilfsmittel: ${erlaubt}` : null,
  ].filter(Boolean);

  return (
    <section className="ansicht faecher cortex-seite" data-testid="cortex-detail-ansicht">
      <header className="ansicht-kopf cortex-detail-kopf">
        <div>
          <button
            type="button"
            className="verweis klein"
            aria-label="Zurück zu allen Cortexen"
            title="Zurück zur Cortex-Übersicht"
            onClick={onZurueck}
          >
            ← Alle Cortexe
          </button>
          <h1>{cortex.ordner}</h1>
          {meta.length > 0 && <p className="klein gedaempft">{meta.join(" · ")}</p>}
        </div>
        <div className="faecher-neu cortex-aktionen">
          {cortexWahl?.()}
          <button
            type="button"
            disabled={auffrischt}
            aria-label="Cortex-Ordner auffrischen"
            title="Neue Dateien im Ordner ergänzen, ohne bestehende Rollen zu überschreiben"
            data-testid="cortex-auffrischen-btn"
            onClick={() => void auffrischen()}
          >
            {auffrischt ? "Frischt auf …" : "Auffrischen"}
          </button>
          <button
            type="button"
            aria-label="Steckbrief bearbeiten"
            title="5-Schritt-Steckbrief-Assistent öffnen"
            data-testid="cortex-steckbrief-bearbeiten"
            onClick={() => setAssistentSchritt(1)}
          >
            Steckbrief bearbeiten
          </button>
          <button
            type="button"
            className="primaer"
            aria-label="Lektion starten"
            title="Direkt eine Lektion in diesem Cortex starten"
            data-testid="cortex-direkt-lektion"
            onClick={() => direktStart("lektion")}
          >
            Lektion starten
          </button>
          <button
            type="button"
            aria-label="Übung starten"
            title="Direkt eine Übung in diesem Cortex starten"
            data-testid="cortex-direkt-uebung"
            onClick={() => direktStart("uebung")}
          >
            Übung starten
          </button>
          <button
            type="button"
            aria-label="Probeprüfung starten"
            title="Direkt eine Probeprüfung mit den gespeicherten Hilfsmitteln starten"
            data-testid="cortex-direkt-probe"
            onClick={() => direktStart("probe")}
          >
            Probeprüfung
          </button>
          <button
            type="button"
            aria-label="In Dateien öffnen"
            title="Ordner in der Dateien-Ansicht öffnen"
            onClick={() => geheZu("dateien")}
          >
            In Dateien öffnen
          </button>
        </div>
      </header>

      {statusMeldung && (
        <div className="steckbrief-info-balken" role="status" data-testid="cortex-status-meldung">
          <span className="klein">{statusMeldung}</span>
          <button
            type="button"
            className="verweis klein"
            aria-label="Statusmeldung ausblenden"
            title="Hinweis schließen"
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
          <h2 id="cortex-notation-titel">Verbindliche Notation (KaTeX)</h2>
          <span className="klein gedaempft">
            {hauptskriptPfad ? `Quelle: ${kurzPfad(hauptskriptPfad)}` : "Kein Hauptskriptum festgelegt"}
          </span>
        </div>
        <NotationsTabelle
          eintraege={angaben?.notation ?? []}
          onAendern={
            angaben
              ? (neu: CortexNotationsEintrag[]) =>
                  void speichernTeil((alt) => ({ ...alt, notation: neu }), "Notationstabelle gespeichert.")
              : undefined
          }
        />
      </section>

      {/* Collapsible Lists (WF6 Step 5) */}
      <details className="cortex-klapp" data-testid="cortex-klapp-quellen">
        <summary>
          <span>Quellen &amp; Altprüfungen</span>
          <span className="klein gedaempft">
            {dateien.length} Dateien · {alte.length} Altprüfungen ({aufgespartSet.size} aufgespart)
          </span>
        </summary>
        {dateien.length === 0 ? (
          <p className="klein gedaempft">Noch keine Dateien in diesem Cortex-Ordner.</p>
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
                      aria-label={`Aufgespart für ${kurzPfad(d.pfad)}`}
                      title={
                        istAufgespart
                          ? "Aufgespart aktiv: für Lektionen & Übungen gesperrt"
                          : "Für Probeprüfung aufsparen"
                      }
                      className={istAufgespart ? "cortex-aufgespart-btn aktiv" : "cortex-aufgespart-btn"}
                      onClick={() =>
                        void speichernTeil(
                          (alt) => aufgespartUmschalten(alt, d.kennung, !istAufgespart),
                          istAufgespart
                            ? `„${kurzPfad(d.pfad)}“ wieder für Übungen freigegeben.`
                            : `„${kurzPfad(d.pfad)}“ aufgespart (für Lektionen & Übungen gesperrt).`,
                        )
                      }
                    >
                      {istAufgespart ? "Aufgespart (gesperrt)" : "Aufsparen"}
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
            <span>Vorwissen &amp; Verknüpfungen</span>
            <span className="klein gedaempft">{(angaben?.verknuepft ?? []).length} verknüpft</span>
          </summary>
          {angaben?.vorwissen && (
            <p className="klein">
              <strong>Vorwissen:</strong> {angaben.vorwissen}
            </p>
          )}
          {(angaben?.verknuepft?.length ?? 0) > 0 && (
            <p className="klein gedaempft">
              <strong>Verknüpfte Cortexe:</strong> {angaben!.verknuepft!.join(", ")}
            </p>
          )}
        </details>
      )}
    </section>
  );
}
