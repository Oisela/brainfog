import { useCallback, useEffect, useState } from "react";
import { Schalter } from "../../design/Schalter";
import { pl, uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { hashFuer } from "../../einstellungen/seiten";
import { useNachVerzoegerung } from "../../sync/SyncPopover";
import { artenFuer } from "../abgleich";
import { ordnerVon } from "../baum";
import {
  sortierenApi,
  type AnwendenErgebnis,
  type SortierEintrag,
  type Sortierplan,
  type SortierenApi,
} from "./api";
import { RegelnListe } from "./RegelnListe";
import "./sortieren.css";

export interface UndoStand {
  ergebnis: AnwendenErgebnis;
  vault: string;
  rueckgaengigGemacht: boolean;
  entfernteOrdner?: string[];
}

interface RegelEntwurf {
  idx: number;
  muster: string;
}

const stammVon = (pfad: string) => {
  const name = pfad.slice(pfad.lastIndexOf("/") + 1);
  const punkt = name.lastIndexOf(".");
  return punkt > 0 ? name.slice(0, punkt) : name;
};

const topOrdner = (pfad: string) => {
  const o = ordnerVon(pfad);
  if (!o) return null;
  const i = o.indexOf("/");
  return i >= 0 ? o.slice(0, i) : o;
};

const fehlerText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Right-pane cleanup view in Explorer (0.9, D2): plan options, editable proposals, rules, and undo. */
export function AufraeumAnsicht({
  vault,
  vaultName,
  ordner,
  api = sortierenApi,
  undo: undoProp,
  onUndoChange,
  onGeaendert,
  onSchliessen,
}: {
  vault: string;
  vaultName: string;
  ordner: string;
  api?: SortierenApi;
  /** Session-scoped last applied run lifted into Explorer so undo survives closing or switching files. */
  undo?: UndoStand | null;
  onUndoChange?: (stand: UndoStand | null) => void;
  /** Called after applying or undoing moves so the Explorer tree refreshes. */
  onGeaendert?: () => void;
  onSchliessen?: () => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const arten = artenFuer(sprache);
  const [laedt, setLaedt] = useState(true);
  const [arbeitet, setArbeitet] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [plan, setPlan] = useState<Sortierplan | null>(null);
  const [auswahl, setAuswahl] = useState<Set<number>>(() => new Set());
  const [verschieben, setVerschieben] = useState(true);
  const [dateinamenSaeubern, setDateinamenSaeubern] = useState(false);
  const [vorschlagGelaufen, setVorschlagGelaufen] = useState(false);
  const [lokalesUndo, setLokalesUndo] = useState<UndoStand | null>(null);
  const undoAktuell = undoProp !== undefined ? undoProp : lokalesUndo;
  const undo = undoAktuell && undoAktuell.vault === vault ? undoAktuell : null;
  const setUndo = onUndoChange ?? setLokalesUndo;
  const [regelEntwurf, setRegelEntwurf] = useState<RegelEntwurf | null>(null);
  const [regelHinweis, setRegelHinweis] = useState<string | null>(null);
  const [regelnVersion, setRegelnVersion] = useState(0);
  const [regelnAnzahl, setRegelnAnzahl] = useState<number | null>(null);
  const zeigeLaden = useNachVerzoegerung(laedt || arbeitet, 200);

  const uebernehmePlan = useCallback((p: Sortierplan | null) => {
    if (!p || p.eintraege.length === 0) {
      setPlan(null);
      setAuswahl(new Set());
      return;
    }
    setPlan(p);
    setAuswahl(
      new Set(
        p.eintraege
          .map((e, i) => (e.freigabe_fehler ? -1 : i))
          .filter((i) => i >= 0),
      ),
    );
  }, []);

  const ladeOffenenPlan = useCallback(async () => {
    setLaedt(true);
    setFehler(null);
    try {
      const p = await api.planLesen();
      uebernehmePlan(p && p.vault === vault ? p : null);
    } catch (e) {
      setFehler(
        `${uebersetze(sprache, "Sortierplan konnte nicht geladen werden:", "Could not load sorting plan:")} ${fehlerText(e)}`,
      );
    } finally {
      setLaedt(false);
    }
  }, [api, sprache, uebernehmePlan, vault]);

  useEffect(() => {
    void ladeOffenenPlan();
  }, [ladeOffenenPlan]);

  async function vorschlagErstellen() {
    setArbeitet(true);
    setFehler(null);
    setRegelHinweis(null);
    setRegelEntwurf(null);
    try {
      const neu = await api.planErstellen({
        vault,
        ordner,
        verschieben,
        dateinamenSaeubern,
      });
      setVorschlagGelaufen(true);
      uebernehmePlan(neu);
    } catch (e) {
      setFehler(`${tr("Vorschlag konnte nicht erstellt werden:", "Could not create proposal:")} ${fehlerText(e)}`);
    } finally {
      setArbeitet(false);
    }
  }

  async function auswahlAnwenden() {
    if (!plan || auswahl.size === 0) return;
    setArbeitet(true);
    setFehler(null);
    setRegelHinweis(null);
    const indizes = [...auswahl].sort((a, b) => a - b);
    try {
      const ergebnis = await api.anwenden(plan, indizes);
      setUndo({ ergebnis, vault: plan.vault, rueckgaengigGemacht: false });
      const erledigt = new Set(indizes);
      const rest = plan.eintraege.filter((_, i) => !erledigt.has(i));
      if (rest.length === 0) setVorschlagGelaufen(false);
      uebernehmePlan(rest.length > 0 ? { ...plan, eintraege: rest } : null);
      setRegelEntwurf(null);
      onGeaendert?.();
    } catch (e) {
      setFehler(`${tr("Änderungen konnten nicht angewendet werden:", "Could not apply changes:")} ${fehlerText(e)}`);
    } finally {
      setArbeitet(false);
    }
  }

  async function allesRueckgaengig() {
    if (!undo || undo.rueckgaengigGemacht) return;
    setArbeitet(true);
    setFehler(null);
    try {
      const res = await api.rueckgaengig(undo.vault, undo.ergebnis.lauf_id);
      setUndo({
        ...undo,
        rueckgaengigGemacht: true,
        entfernteOrdner: res.entfernte_ordner,
      });
      onGeaendert?.();
    } catch (e) {
      setFehler(`${tr("Rückgängig fehlgeschlagen:", "Undo failed:")} ${fehlerText(e)}`);
    } finally {
      setArbeitet(false);
    }
  }

  async function abbrechen() {
    setArbeitet(true);
    setFehler(null);
    setRegelEntwurf(null);
    try {
      await api.planVerwerfen();
      setVorschlagGelaufen(false);
      uebernehmePlan(null);
    } catch (e) {
      setFehler(`${tr("Plan konnte nicht verworfen werden:", "Could not discard plan:")} ${fehlerText(e)}`);
    } finally {
      setArbeitet(false);
    }
  }

  function aendereEintrag(idx: number, teil: Partial<SortierEintrag>) {
    setPlan((alt) => {
      if (!alt) return alt;
      const eintraege = alt.eintraege.map((e, i) => (i === idx ? { ...e, ...teil } : e));
      return { ...alt, eintraege };
    });
  }

  function toggleAuswahl(idx: number) {
    setAuswahl((alt) => {
      const neu = new Set(alt);
      if (!neu.delete(idx)) neu.add(idx);
      return neu;
    });
  }

  function kollisionUebernehmen(idx: number, vorschlag: string) {
    aendereEintrag(idx, {
      ziel: vorschlag,
      freigabe_fehler: null,
      kollision_vorschlag: null,
    });
    setAuswahl((alt) => new Set(alt).add(idx));
  }

  async function regelSpeichern(eintrag: SortierEintrag) {
    if (!regelEntwurf) return;
    const muster = regelEntwurf.muster.trim();
    if (!muster) return;
    setArbeitet(true);
    setFehler(null);
    setRegelHinweis(null);
    try {
      const zielOrdner = ordnerVon(eintrag.ziel);
      await api.regelSpeichern({
        vault,
        muster,
        zielOrdner,
        art: eintrag.art ?? null,
        cortex: topOrdner(eintrag.ziel),
      });
      setRegelEntwurf(null);
      setRegelHinweis(
        tr(
          `Regel „${muster}“ für „${zielOrdner || "/"}“ gespeichert.`,
          `Rule "${muster}" saved for "${zielOrdner || "/"}".`,
        ),
      );
      setRegelnVersion((v) => v + 1);
    } catch (e) {
      setFehler(`${tr("Regel konnte nicht gespeichert werden:", "Could not save rule:")} ${fehlerText(e)}`);
    } finally {
      setArbeitet(false);
    }
  }

  const eintraege = plan?.eintraege ?? [];
  const hatPlan = eintraege.length > 0;
  const waehlbar = eintraege
    .map((e, i) => (e.freigabe_fehler ? -1 : i))
    .filter((i) => i >= 0);
  const bereich = ordner ? `${ordner}/` : `${vaultName} (${tr("gesamter Vault", "entire vault")})`;

  return (
    <div className="sortieren-ansicht">
      <header className="sortieren-kopf">
        <div className="sortieren-kopf-titel">
          <h2>{tr("Aufräumen:", "Clean up:")} <span className="mono">{bereich}</span></h2>
          {onSchliessen && (
            <button type="button" onClick={onSchliessen}>
              {tr("Schließen", "Close")}
            </button>
          )}
        </div>
        <div className="sortieren-optionen">
          <Schalter an={verschieben} disabled={arbeitet} onWechsel={setVerschieben}>
            {tr("Dateien verschieben", "Move files")}
          </Schalter>
          <Schalter an={dateinamenSaeubern} disabled={arbeitet} onWechsel={setDateinamenSaeubern}>
            {tr("Dateinamen säubern", "Clean up filenames")}
          </Schalter>
          <button
            type="button"
            className={hatPlan ? undefined : "primaer"}
            disabled={arbeitet}
            onClick={() => void vorschlagErstellen()}
          >
            {tr("Vorschlag erstellen", "Create proposal")}
          </button>
        </div>
      </header>

      {undo && (
        <div className="sortieren-undo" role="status" data-testid="sortieren-undo">
          <span>
            {undo.rueckgaengigGemacht
              ? `${undo.ergebnis.verschoben} ${pl(sprache, undo.ergebnis.verschoben, "Datei", "Dateien", "file", "files")} ${tr("rückgängig gemacht", "undone")}${undo.entfernteOrdner?.length ? `, ${undo.entfernteOrdner.length} ${pl(sprache, undo.entfernteOrdner.length, "leeren Ordner entfernt", "leere Ordner entfernt", "empty folder removed", "empty folders removed")}` : ""}.`
              : `${undo.ergebnis.verschoben} ${pl(sprache, undo.ergebnis.verschoben, "Datei", "Dateien", "file", "files")} ${tr("einsortiert", "sorted")}${undo.ergebnis.angelegte_ordner.length ? `, ${undo.ergebnis.angelegte_ordner.length} ${pl(sprache, undo.ergebnis.angelegte_ordner.length, "Ordner angelegt", "Ordner angelegt", "folder created", "folders created")}` : ""}.`}
          </span>
          {!undo.rueckgaengigGemacht && (
            <button
              type="button"
              disabled={arbeitet}
              onClick={() => void allesRueckgaengig()}
            >
              {tr("Alles rückgängig machen", "Undo all")}
            </button>
          )}
        </div>
      )}

      {regelHinweis && (
        <p className="sortieren-hinweis" role="status">
          {regelHinweis}
        </p>
      )}

      {fehler && (
        <div className="sortieren-meldung" role="alert">
          <p className="sortieren-fehler-text">{fehler}</p>
          <button
            type="button"
            disabled={arbeitet}
            onClick={() => void (hatPlan ? ladeOffenenPlan() : vorschlagErstellen())}
          >
            {tr("Erneut versuchen", "Try again")}
          </button>
        </div>
      )}

      {laedt ? (
        zeigeLaden ? (
          <p className="gedaempft">{tr("Sortierplan wird geladen …", "Loading sorting plan …")}</p>
        ) : null
      ) : arbeitet && zeigeLaden ? (
        <p className="gedaempft">{tr("Sortierplan wird verarbeitet …", "Processing sorting plan …")}</p>
      ) : !hatPlan ? (
        <div className="sortieren-leer">
          <p className="gedaempft">
            {vorschlagGelaufen ? (
              regelnAnzahl === 0 ? (
                tr(
                  "Keine Sortier-Regeln vorhanden. Lege erst eine Sortier-Regel an, bevor Dateien automatisch zugeordnet werden.",
                  "No sorting rules yet. Create a sorting rule before files can be assigned automatically.",
                )
              ) : (
                tr("Keine unsortierten Dateien in diesem Ordner.", "No unsorted files in this folder.")
              )
            ) : (
              sprache === "en" ? (
                <>
                  No open sorting proposals. Start with "Create proposal" above to check{" "}
                  <span className="mono">{bereich}</span> against your local rules and duplicates.
                </>
              ) : (
                <>
                  Keine offenen Sortier-Vorschläge. Starte oben mit „Vorschlag erstellen“, um{" "}
                  <span className="mono">{bereich}</span> anhand deiner lokalen Regeln und Duplikate
                  zu prüfen.
                </>
              )
            )}
          </p>
        </div>
      ) : (
        <>
          <ul className="sortieren-liste" aria-label={tr("Sortier-Vorschläge", "Sorting proposals")}>
            {eintraege.map((e, idx) => {
              const blockiert = Boolean(e.freigabe_fehler);
              const gewaehlt = auswahl.has(idx);
              const entwurfAktiv = regelEntwurf?.idx === idx;
              return (
                <li
                  key={`${e.quelle}-${idx}`}
                  className={blockiert ? "sortieren-zeile sortieren-zeile-blockiert" : "sortieren-zeile"}
                >
                  <div className="sortieren-zeile-haupt">
                    <label className="sortieren-check">
                      <input
                        type="checkbox"
                        checked={gewaehlt && !blockiert}
                        disabled={blockiert || arbeitet}
                        aria-label={tr(`${e.quelle} auswählen`, `Select ${e.quelle}`)}
                        onChange={() => toggleAuswahl(idx)}
                      />
                    </label>
                    <div className="sortieren-pfade">
                      <span className="mono sortieren-quelle">{e.quelle}</span>
                      <span className="gedaempft" aria-hidden="true">→</span>
                      <input
                        type="text"
                        className="sortieren-ziel-eingabe mono"
                        aria-label={tr(`Zielpfad für ${e.quelle}`, `Target path for ${e.quelle}`)}
                        value={e.ziel}
                        disabled={arbeitet}
                        onChange={(ev) => {
                          const ziel = ev.target.value;
                          aendereEintrag(idx, { ziel });
                        }}
                      />
                    </div>
                    <select
                      className="sortieren-art"
                      aria-label={tr(`Art für ${e.quelle}`, `Type for ${e.quelle}`)}
                      value={e.art ?? ""}
                      disabled={arbeitet}
                      onChange={(ev) =>
                        aendereEintrag(idx, { art: ev.target.value || null })
                      }
                    >
                      <option value="">{tr("Art behalten", "Keep type")}</option>
                      {Object.entries(arten).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div className="sortieren-zeile-meta">
                    {e.begruendung && (
                      <span className="gedaempft klein">{e.begruendung}</span>
                    )}
                    {e.neuer_ordner && (
                      <span className="chip sortieren-badge-info">{tr("+ neuer Ordner", "+ new folder")}</span>
                    )}
                    {e.duplikat_von && (
                      <span className="chip sortieren-badge-warnung">
                        {tr("Duplikat von", "Duplicate of")} {e.duplikat_von}
                      </span>
                    )}
                    {e.freigabe_fehler && (
                      <span className="chip sortieren-badge-fehler">
                        {e.freigabe_fehler}
                      </span>
                    )}
                    {e.freigabe_fehler?.includes("Schalter") && (
                      <a className="verweis klein" href={hashFuer("dateien")}>
                        {tr("Ordner-Rechte prüfen", "Check folder permissions")}
                      </a>
                    )}
                    {e.kollision_vorschlag && (
                      <button
                        type="button"
                        disabled={arbeitet}
                        onClick={() => kollisionUebernehmen(idx, e.kollision_vorschlag!)}
                      >
                        {tr("Vorschlag nutzen:", "Use suggestion:")} {e.kollision_vorschlag}
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={arbeitet}
                      aria-label={tr(`Als Regel merken für ${e.quelle}`, `Save as rule for ${e.quelle}`)}
                      onClick={() =>
                        setRegelEntwurf(
                          entwurfAktiv ? null : { idx, muster: stammVon(e.quelle) },
                        )
                      }
                    >
                      {tr("Als Regel merken", "Save as rule")}
                    </button>
                  </div>

                  {entwurfAktiv && regelEntwurf && (
                    <div className="sortieren-regel-entwurf">
                      <label className="klein">
                        {tr("Stichwort oder Endung", "Keyword or extension")}
                        <input
                          type="text"
                          aria-label={tr("Regel-Muster", "Rule pattern")}
                          value={regelEntwurf.muster}
                          onChange={(ev) =>
                            setRegelEntwurf({ ...regelEntwurf, muster: ev.target.value })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        disabled={arbeitet || !regelEntwurf.muster.trim()}
                        onClick={() => void regelSpeichern(e)}
                      >
                        {tr("Regel speichern", "Save rule")}
                      </button>
                      <button
                        type="button"
                        disabled={arbeitet}
                        onClick={() => setRegelEntwurf(null)}
                      >
                        {tr("Abbrechen", "Cancel")}
                      </button>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>

          <footer className="sortieren-aktionen">
            <div className="sortieren-auswahl-knoepfe">
              <button
                type="button"
                disabled={arbeitet || waehlbar.length === 0}
                onClick={() => setAuswahl(new Set(waehlbar))}
              >
                {tr("Alle wählen", "Select all")}
              </button>
              <button
                type="button"
                disabled={arbeitet || auswahl.size === 0}
                onClick={() => setAuswahl(new Set())}
              >
                {tr("Keine wählen", "Select none")}
              </button>
              <span className="gedaempft klein sortieren-zaehler">
                {tr(
                  `${auswahl.size} von ${waehlbar.length} wählbaren gewählt`,
                  `${auswahl.size} of ${waehlbar.length} selectable chosen`,
                )}
              </span>
            </div>
            <div className="sortieren-haupt-knoepfe">
              <button
                type="button"
                disabled={arbeitet}
                onClick={() => void abbrechen()}
              >
                {tr("Abbrechen", "Cancel")}
              </button>
              <button
                type="button"
                className="primaer"
                disabled={arbeitet || auswahl.size === 0}
                onClick={() => void auswahlAnwenden()}
              >
                {tr(`Ausgewählte anwenden (${auswahl.size})`, `Apply selected (${auswahl.size})`)}
              </button>
            </div>
          </footer>
        </>
      )}

      <RegelnListe
        vault={vault}
        api={api}
        version={regelnVersion}
        onAnzahl={setRegelnAnzahl}
      />
    </div>
  );
}
