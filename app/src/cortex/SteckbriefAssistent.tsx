import { useEffect, useRef, useState } from "react";
import type { CortexAltpruefung } from "../../../typen/CortexAltpruefung";
import type { CortexAngaben } from "../../../typen/CortexAngaben";
import type { CortexAuffrischenErgebnis } from "../../../typen/CortexAuffrischenErgebnis";
import type { CortexDurchsicht } from "../../../typen/CortexDurchsicht";
import type { CortexNotationsEintrag } from "../../../typen/CortexNotationsEintrag";
import { tauriAnlegenApi } from "../anlegen/api";
import { hilfsmittelSetzen, prueferSetzen, pruefungsdatumSetzen } from "../api";
import { SymbolBild } from "../design/SymbolBild";
import type { ExplorerApi } from "../explorer/api";
import { NotationsTabelle } from "./NotationsTabelle";
import {
  ART_OPTIONEN,
  aufgespartUmschalten,
  berechneLuecken,
  bereinigeAngaben,
  cortexAuffrischenSicher,
  DATEI_ROLLEN_OPTIONEN,
  dateiName,
  dateiRolleLesen,
  dateiRolleSetzen,
  FORM_OPTIONEN,
  HILFSMITTEL_OPTIONEN,
  hilfsmittelFuerWF3,
  hilfsmittelZusammenfassung,
  mergeNeueDateienInAngaben,
  TIEFE_OPTIONEN,
  toggleHilfsmittel,
  type DateiRolle,
  type SteckbriefSchritt,
} from "./steckbrief";
import { WasFehltNochBanner } from "./WasFehltNochBanner";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";

function schrittTitel(sprache: AppSprache): readonly { nr: SteckbriefSchritt; kurz: string; lang: string }[] {
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  return [
    { nr: 1, kurz: tr("Fach & Ordner", "Subject & folder"), lang: tr("Fach anlegen & Ordner wählen", "Create subject & choose folder") },
    { nr: 2, kurz: tr("Quellen", "Sources"), lang: tr("Quellen & Altprüfungen klassifizieren", "Classify sources & past exams") },
    { nr: 3, kurz: tr("Prüfung", "Exam"), lang: tr("Prüfungsregeln & Hilfsmittel (WF3)", "Exam rules & aids (WF3)") },
    { nr: 4, kurz: tr("Notation", "Notation"), lang: tr("KaTeX-Notation, Vorwissen & Lücken", "KaTeX notation, prior knowledge & gaps") },
    { nr: 5, kurz: tr("Abschluss", "Finish"), lang: tr("Prüfen, speichern & loslegen", "Review, save & start") },
  ];
}

const ART_EN: Record<string, string> = {
  fach: "Subject (exam)",
  projekt: "Project",
  forschung: "Research area",
};

const TIEFE_EN: Record<string, string> = {
  verstehen: "Understand",
  rechnen: "Calculate",
  beweisen: "Prove",
  pruefung: "Exam-ready",
  ueberblick: "Overview",
};

const FORM_EN: Record<string, string> = {
  schriftlich: "Written",
  muendlich: "Oral",
  beides: "Written & oral",
  abgabe: "Submission",
};

const ROLLEN_EN: Record<string, string> = {
  hauptskriptum: "Main script",
  zweitskript: "Secondary script",
  uebungsblatt: "Exercise sheet",
  loesung: "Solution",
  altpruefung_prof: "Past exam (prof)",
  altpruefung_fremd: "Past exam (other)",
  relevant: "Relevant",
  ignorieren: "Ignore",
};

const HILFSMITTEL_EN: Record<string, string> = {
  keine: "None",
  formelsammlung: "Formula sheet",
  taschenrechner: "Calculator",
  notizen: "Notes",
  open_book: "Open book",
  computer: "Computer",
};

function optLabel(sprache: AppSprache, map: Record<string, string>, code: string, de: string): string {
  return sprache === "en" ? (map[code] ?? de) : de;
}

const STANDARD_ANGABEN: CortexAngaben = {
  art: "fach",
  hauptskriptum: null,
  zweitskript: [],
  loesung_zu: {},
  ignorieren: [],
  hilfsmittel: [],
  relevant: [],
  altpruefungen: [],
  aufgespart: [],
  notation: [],
  entwurf: false,
};

export interface SteckbriefAssistentProps {
  /** Explorer API for folder-bound Cortices (`cortexDurchsehen`, `cortexEinrichten`, `cortexAuffrischen`). */
  api?: Pick<ExplorerApi, "cortexDurchsehen" | "cortexEinrichten"> & {
    cortexAuffrischen?: (vault: string, ordner: string) => Promise<CortexAuffrischenErgebnis>;
  };
  /** Vault ID when bound to a file-vault folder. */
  vault?: string;
  /** Folder path (e.g. `Elektrostatik`) when bound to a file-vault folder. */
  ordner?: string;
  /** Optional subject ID to sync WF3 `hilfsmittelSetzen` / `pruefungsdatumSetzen` / `prueferSetzen`. */
  fachId?: string;
  /** Initial art when creating a new Cortex without a folder (`fach` | `projekt` | `forschung`). */
  startArt?: "fach" | "projekt" | "forschung";
  /** Initial step (1..5), e.g. from a "Was fehlt noch" banner jump. */
  startSchritt?: SteckbriefSchritt;
  /** Optional initial name when creating a new Cortex. */
  startName?: string;
  /** Optional list of available vault folders to pick from in Step 1. */
  ordnerOptionen?: readonly { vaultId: string; ordner: string }[];
  onSchliessen: () => void;
  onFertig: (ergebnis: { fachId?: string; ordner?: string; angaben: CortexAngaben }) => void;
  /** Optional direct-start handlers shown on Step 5. */
  onDirektStart?: (
    ziel: "lektion" | "uebung" | "probe",
    cortexName: string,
    hilfsmittel: string[],
    hilfsmittelText: string | null,
  ) => void;
}

/**
 * Unified 5-step WF6 Cortex Steckbrief wizard.
 * Serves all 4 entry points: Cortex tab, Brain click, Explorer ("Als Cortex einrichten"), and
 * "Was fehlt noch" banner jumps.
 */
export function SteckbriefAssistent({
  api,
  vault: startVault,
  ordner: startOrdner,
  fachId,
  startArt = "fach",
  startSchritt = 1,
  startName = "",
  ordnerOptionen = [],
  onSchliessen,
  onFertig,
  onDirektStart,
}: SteckbriefAssistentProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const schritte = schrittTitel(sprache);
  const [vault, setVault] = useState(startVault ?? "");
  const [ordner, setOrdner] = useState(startOrdner ?? "");
  const [name, setName] = useState(startName || startOrdner || "");
  const [schritt, setSchritt] = useState<SteckbriefSchritt>(startSchritt);
  const [durch, setDurch] = useState<CortexDurchsicht | null>(null);
  const [a, setA] = useState<CortexAngaben>(() => ({ ...STANDARD_ANGABEN, art: startArt }));
  const [laedtOrdner, setLaedtOrdner] = useState(Boolean(api && startVault && startOrdner));
  const [laeuft, setLaeuft] = useState(false);
  const [auffrischt, setAuffrischt] = useState(false);
  const [auffrischMeldung, setAuffrischMeldung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [infoOffen, setInfoOffen] = useState(false);
  const [jahrText, setJahrText] = useState<Record<string, string>>({});
  const [notenText, setNotenText] = useState("");
  const auffrischSperre = useRef(false);
  const lebtRef = useRef(true);
  const aRef = useRef(a);
  aRef.current = a;

  useEffect(() => {
    lebtRef.current = true;
    return () => {
      lebtRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (!api || !vault || !ordner) {
      setLaedtOrdner(false);
      return;
    }
    let lebt = true;
    setLaedtOrdner(true);
    setFehler(null);
    api.cortexDurchsehen(vault, ordner).then(
      (d) => {
        if (!lebt) return;
        setDurch(d);
        setA({
          ...STANDARD_ANGABEN,
          ...d.angaben,
          zweitskript: d.angaben.zweitskript ?? [],
          loesung_zu: d.angaben.loesung_zu ?? {},
          ignorieren: d.angaben.ignorieren ?? [],
          hilfsmittel: d.angaben.hilfsmittel ?? [],
          relevant: d.angaben.relevant ?? [],
          altpruefungen: d.angaben.altpruefungen ?? [],
          aufgespart: d.angaben.aufgespart ?? [],
          notation: d.angaben.notation ?? [],
        });
        if (d.angaben.notenschluessel?.length) {
          setNotenText(d.angaben.notenschluessel.join(", "));
        }
        setName((alt) => alt || ordner);
        setLaedtOrdner(false);
      },
      (e) => {
        if (!lebt) return;
        setFehler(String(e));
        setLaedtOrdner(false);
      },
    );
    return () => {
      lebt = false;
    };
  }, [api, vault, ordner]);

  const dateien = durch?.dateien ?? [];
  const istFach = a.art === "fach";
  const alte = a.altpruefungen ?? [];
  const aufgespartSet = new Set(a.aufgespart ?? []);
  const luecken = berechneLuecken(a, dateien.length);
  const uebungsblaetter = dateien.filter((d) => dateiRolleLesen(d, a) === "uebungsblatt");
  const hilfsmittelText = hilfsmittelZusammenfassung(a.hilfsmittel);

  const setze = (teil: Partial<CortexAngaben>) => setA((alt) => ({ ...alt, ...teil }));
  const setzeAlt = (dateiId: string, teil: Partial<CortexAltpruefung>) =>
    setze({
      altpruefungen: alte.map((p) => (p.datei === dateiId ? { ...p, ...teil } : p)),
    });

  // Live Info-Balken message per step (WF6 §2).
  const infoText = (() => {
    if (laedtOrdner) return tr("Ordner wird gescannt …", "Scanning folder …");
    if (auffrischMeldung) return auffrischMeldung;
    if (schritt === 1) {
      if (ordner && durch) {
        return tr(
          `Ordner gelesen: ${dateien.length} Dateien (${alte.length} Altprüfungen erkannt).`,
          `Folder loaded: ${dateien.length} files (${alte.length} past exams detected).`,
        );
      }
      return tr(
        "Lege Fachname & Art fest oder wähle einen Vault-Ordner.",
        "Set subject name & type or choose a vault folder.",
      );
    }
    if (schritt === 2) {
      const haupt = a.hauptskriptum
        ? dateiName(dateien.find((d) => d.kennung === a.hauptskriptum)?.pfad ?? a.hauptskriptum)
        : null;
      return haupt
        ? tr(
            `Hauptskriptum: ${haupt} · ${alte.length} Altprüfungen (${aufgespartSet.size} aufgespart).`,
            `Main script: ${haupt} · ${alte.length} past exams (${aufgespartSet.size} reserved).`,
          )
        : tr(
            `${dateien.length} Dateien · Wähle ein Hauptskriptum für einheitliche Notation.`,
            `${dateien.length} files · Choose a main script for consistent notation.`,
          );
    }
    if (schritt === 3) {
      return hilfsmittelText
        ? tr(
            `Hilfsmittel (gilt direkt für WF3 Probeprüfung): ${hilfsmittelText}.`,
            `Aids (applies directly to WF3 mock exam): ${hilfsmittelText}.`,
          )
        : tr(
            "Prüfungsregeln & Hilfsmittel festlegen – du kannst offene Felder jederzeit nachpflegen.",
            "Set exam rules & aids — you can fill in open fields anytime.",
          );
    }
    if (schritt === 4) {
      const nCount = a.notation?.length ?? 0;
      return tr(
        `Notation: ${nCount} ${nCount === 1 ? "Zeichen" : "Zeichen"} · Was fehlt noch: ${luecken.length} ${luecken.length === 1 ? "Lücke" : "Lücken"}.`,
        `Notation: ${nCount} ${nCount === 1 ? "symbol" : "symbols"} · Missing: ${luecken.length} ${luecken.length === 1 ? "gap" : "gaps"}.`,
      );
    }
    return tr(
      `Steckbrief bereit: ${name.trim() || ordner || "Neuer Cortex"} · ${aufgespartSet.size} aufgesparte Altprüfungen · ${luecken.length} offene Lücken.`,
      `Profile ready: ${name.trim() || ordner || "New Cortex"} · ${aufgespartSet.size} reserved past exams · ${luecken.length} open gaps.`,
    );
  })();

  async function auffrischen() {
    if (!api || !vault || !ordner || auffrischSperre.current) return;
    auffrischSperre.current = true;
    setAuffrischt(true);
    setFehler(null);
    try {
      // Pass current local unsaved state `aRef.current` so manual edits are never clobbered.
      const vorherMitLokal: CortexDurchsicht | null = durch
        ? { ...durch, angaben: bereinigeAngaben(aRef.current) }
        : null;
      const ergebnis = await cortexAuffrischenSicher(api, vault, ordner, vorherMitLokal);
      if (!lebtRef.current) return;
      if (ergebnis.durchsicht) {
        setDurch((alt) =>
          alt
            ? { ...ergebnis.durchsicht!, angaben: mergeNeueDateienInAngaben(aRef.current, ergebnis.neueDateien) }
            : ergebnis.durchsicht,
        );
      }
      if (ergebnis.neueDateien.length > 0) {
        setA((alt) => mergeNeueDateienInAngaben(alt, ergebnis.neueDateien));
      }
      const n = ergebnis.neueDateien.length;
      const namen = ergebnis.neueDateien.map((d) => dateiName(d.pfad)).join(", ");
      setAuffrischMeldung(
        n === 0
          ? tr(
              "Ordner neu geprüft: keine neuen Dateien gefunden. Bestehende Rollen bleiben erhalten.",
              "Folder re-checked: no new files found. Existing roles were preserved.",
            )
          : tr(
              `Ordner neu geprüft: ${n} neue ${n === 1 ? "Datei" : "Dateien"} ergänzt (${namen}). Bestehende Rollen blieben unverändert.`,
              `Folder re-checked: added ${n} new ${n === 1 ? "file" : "files"} (${namen}). Existing roles stayed unchanged.`,
            ),
      );
    } catch (e) {
      if (lebtRef.current) setFehler(String(e));
    } finally {
      auffrischSperre.current = false;
      if (lebtRef.current) setAuffrischt(false);
    }
  }

  async function speichern(alsEntwurf: boolean) {
    if (laeuft) return;
    setLaeuft(true);
    setFehler(null);
    const bereinigt: CortexAngaben = bereinigeAngaben({
      ...aRef.current,
      entwurf: alsEntwurf,
    });
    try {
      let zielFachId = fachId;
      if (api && vault && ordner) {
        await api.cortexEinrichten(vault, ordner, bereinigt);
      } else if (!alsEntwurf && !zielFachId) {
        // Minimal-Cortex without a file-vault folder: create subject only when none exists yet.
        const titel =
          name.trim() ||
          (bereinigt.art === "fach" ? tr("Neues Fach", "New subject") : tr("Neuer Bereich", "New area"));
        zielFachId = await tauriAnlegenApi.fachAnlegen(titel, bereinigt.art === "fach");
      }

      // Sync WF3 exam settings to the subject record when a subject ID is known.
      if (zielFachId && bereinigt.art === "fach") {
        if (bereinigt.termin) await pruefungsdatumSetzen(zielFachId, bereinigt.termin).catch(() => {});
        if (bereinigt.pruefer?.trim()) await prueferSetzen(zielFachId, bereinigt.pruefer.trim()).catch(() => {});
        if (bereinigt.hilfsmittel && bereinigt.hilfsmittel.length > 0) {
          const wf3 = hilfsmittelFuerWF3(bereinigt.hilfsmittel);
          await hilfsmittelSetzen(zielFachId, wf3.modus, wf3.text).catch(() => {});
        }
      }

      if (!lebtRef.current) return;
      if (alsEntwurf) {
        setAuffrischMeldung(
          tr(
            "Entwurf gespeichert – du kannst jederzeit genau hier weitermachen.",
            "Draft saved — you can continue right here anytime.",
          ),
        );
        setLaeuft(false);
      } else {
        onFertig({ fachId: zielFachId, ordner: ordner || undefined, angaben: bereinigt });
      }
    } catch (e) {
      if (lebtRef.current) {
        setFehler(String(e));
        setLaeuft(false);
      }
    }
  }

  function notenschluesselAendern(roh: string) {
    setNotenText(roh);
    const zahlen = roh
      .split(/[,;\s]+/)
      .map((s) => Number(s.trim()))
      .filter((n) => Number.isFinite(n) && n > 0 && n <= 100);
    setze({ notenschluessel: zahlen.length === 4 ? zahlen : null });
  }

  const anzeigeName = name.trim() || ordner || tr("Neuer Cortex", "New Cortex");
  const artEintrag = ART_OPTIONEN.find(([w]) => w === a.art);
  const artAnzeige = artEintrag ? optLabel(sprache, ART_EN, artEintrag[0], artEintrag[1]) : a.art;

  return (
    <div className="steckbrief-assistent" data-testid="steckbrief-assistent">
      <header className="steckbrief-kopf">
        <div>
          <p className="steckbrief-marke klein gedaempft">
            <span>{tr("Cortex-Steckbrief", "Cortex profile")}</span> · {tr(`Schritt ${schritt} / 5`, `Step ${schritt} / 5`)}
          </p>
          <h2>{ordner ? tr(`${ordner} einrichten`, `Set up ${ordner}`) : anzeigeName}</h2>
        </div>
        <button
          type="button"
          className="ende-zu"
          aria-label={tr("Steckbrief schließen", "Close profile")}
          title={tr("Steckbrief schließen", "Close profile")}
          onClick={onSchliessen}
        >
          <SymbolBild name="schliessen" />
        </button>
      </header>

      {/* Step progress navigation (1..5) */}
      <nav className="steckbrief-schritte" aria-label={tr("Steckbrief-Schritte", "Profile steps")}>
        {schritte.map((s) => (
          <button
            key={s.nr}
            type="button"
            className={s.nr === schritt ? "steckbrief-schritt aktiv" : "steckbrief-schritt"}
            aria-current={s.nr === schritt ? "step" : undefined}
            aria-label={tr(`Schritt ${s.nr}: ${s.lang}`, `Step ${s.nr}: ${s.lang}`)}
            title={tr(`Schritt ${s.nr}: ${s.lang}`, `Step ${s.nr}: ${s.lang}`)}
            onClick={() => setSchritt(s.nr)}
          >
            <span className="steckbrief-nr">{s.nr}</span>
            <span>{s.kurz}</span>
          </button>
        ))}
      </nav>

      {/* Live Tutor/System Info-Balken (WF6 §2) */}
      <div className="steckbrief-info-balken" role="status" data-testid="steckbrief-info-balken">
        <span className="klein">{infoText}</span>
        <button
          type="button"
          className="verweis klein steckbrief-info-knopf"
          aria-label={tr("Erklärung zum aktuellen Schritt anzeigen", "Show explanation for current step")}
          title={tr("Warum ist dieser Schritt wichtig?", "Why is this step important?")}
          aria-expanded={infoOffen}
          onClick={() => setInfoOffen((alt) => !alt)}
        >
          i
        </button>
      </div>
      {infoOffen && (
        <p className="klein gedaempft steckbrief-info-detail">
          {tr(
            "Das Hauptskript bestimmt die verbindliche Formel-Notation. Aufgesparte Altprüfungen werden im Code hart für normale Lektionen & Übungen gesperrt, und erlaubte Hilfsmittel gelten direkt in jeder Probeprüfung (WF3).",
            "The main script defines the binding formula notation. Reserved past exams are strictly locked in code for regular lessons & exercises, and allowed aids apply directly in every mock exam (WF3).",
          )}
        </p>
      )}

      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}

      {/* SCHRITT 1: Fach & Ordner */}
      {schritt === 1 && (
        <section className="steckbrief-teil" aria-label={tr("Schritt 1: Fach und Ordner", "Step 1: Subject and folder")}>
          <h3>
            <SymbolBild name="gehirn" /> {tr("1. Fach & Ordner", "1. Subject & folder")}
          </h3>
          {!ordner && (
            <label className="cortex-start-feld">
              {tr("Name des Fachs / Cortex", "Name of subject / Cortex")}
              <input
                aria-label={tr("Name des Fachs", "Subject name")}
                placeholder={tr("z. B. Elektrostatik", "e.g. Electrostatics")}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <div className="cortex-start-feld">
            {tr("Was ist das?", "What is this?")}
            <div className="cortex-start-chips" role="radiogroup" aria-label={tr("Art des Cortex", "Type of Cortex")}>
              {ART_OPTIONEN.map(([wert, titel]) => {
                const label = optLabel(sprache, ART_EN, wert, titel);
                return (
                  <button
                    key={wert}
                    type="button"
                    role="radio"
                    aria-checked={a.art === wert}
                    aria-label={tr(`Art: ${label}`, `Type: ${label}`)}
                    title={tr(`Art auf ${label} setzen`, `Set type to ${label}`)}
                    onClick={() => setze({ art: wert })}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="cortex-start-feld">
            {tr("Wie musst du es können?", "How well do you need to know it?")}
            <div className="cortex-start-chips" role="radiogroup" aria-label={tr("Lerntiefe", "Learning depth")}>
              {TIEFE_OPTIONEN.map(([wert, titel]) => {
                const label = optLabel(sprache, TIEFE_EN, wert, titel);
                return (
                  <button
                    key={wert}
                    type="button"
                    role="radio"
                    aria-checked={a.tiefe === wert}
                    aria-label={tr(`Tiefe: ${label}`, `Depth: ${label}`)}
                    title={tr(`Lerntiefe: ${label}`, `Learning depth: ${label}`)}
                    onClick={() => setze({ tiefe: wert })}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          {ordnerOptionen.length > 0 && !startOrdner && (
            <label className="cortex-start-feld">
              {tr("Vault-Ordner verknüpfen (optional)", "Link vault folder (optional)")}
              <select
                aria-label={tr("Vault-Ordner wählen", "Choose vault folder")}
                value={ordner ? `${vault}::${ordner}` : ""}
                onChange={(e) => {
                  const raw = e.target.value;
                  if (!raw) {
                    setVault("");
                    setOrdner("");
                    setDurch(null);
                    return;
                  }
                  const [v, ...rest] = raw.split("::");
                  const o = rest.join("::");
                  setVault(v);
                  setOrdner(o);
                  if (!name.trim()) setName(o);
                }}
              >
                <option value="">{tr("Ohne Dateien starten (Minimal-Cortex)", "Start without files (minimal Cortex)")}</option>
                {ordnerOptionen.map((opt) => (
                  <option key={`${opt.vaultId}::${opt.ordner}`} value={`${opt.vaultId}::${opt.ordner}`}>
                    {opt.ordner}
                  </option>
                ))}
              </select>
            </label>
          )}
          {durch && (
            <ul className="cortex-start-lauf">
              <li data-stand="fertig">
                <SymbolBild name="haken" groesse={14} />{" "}
                {tr(`Ordner gelesen: ${dateien.length} Dateien`, `Folder loaded: ${dateien.length} files`)}
              </li>
              {durch.gespeichert && (
                <li className="klein gedaempft">
                  {tr("Deine Angaben von früher sind bereits eingetragen.", "Your previous settings are already filled in.")}
                </li>
              )}
              {durch.hinweise.map((h) => (
                <li key={h} className="klein fehler">
                  {h}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {/* SCHRITT 2: Quellen & Altprüfungen */}
      {schritt === 2 && (
        <section className="steckbrief-teil" aria-label={tr("Schritt 2: Quellen und Altprüfungen", "Step 2: Sources and past exams")}>
          <h3>
            <SymbolBild name="buch" /> {tr("2. Quellen & Altprüfungen", "2. Sources & past exams")}
          </h3>
          {dateien.length === 0 ? (
            <p className="klein gedaempft">
              {tr(
                "Noch keine Dateien im Ordner. Du kannst trotzdem weitergehen und später über „Auffrischen“ Dateien ergänzen.",
                "No files in this folder yet. You can continue anyway and add files later via “Refresh”.",
              )}
            </p>
          ) : (
            <div className="cortex-tabelle-rahmen">
              <table className="cortex-tabelle" data-testid="steckbrief-quellen-tabelle">
                <thead>
                  <tr>
                    <th scope="col">{tr("Datei", "File")}</th>
                    <th scope="col">{tr("Rolle", "Role")}</th>
                    <th scope="col">{tr("Schutz / Bezug", "Protection / link")}</th>
                  </tr>
                </thead>
                <tbody>
                  {dateien.map((d) => {
                    const rolle = dateiRolleLesen(d, a);
                    const kurz = dateiName(d.pfad);
                    const istAlt = rolle === "altpruefung_prof" || rolle === "altpruefung_fremd";
                    const altEintrag = alte.find((p) => p.datei === d.kennung);
                    const istAufgespart = aufgespartSet.has(d.kennung);
                    return (
                      <tr key={d.kennung}>
                        <td className="cortex-datei-zelle">
                          <span>{kurz}</span>
                          {istAlt && altEintrag && (
                            <div className="cortex-alt-meta">
                              <input
                                className="cortex-start-jahr"
                                aria-label={tr(`Jahr von ${kurz}`, `Year of ${kurz}`)}
                                placeholder={tr("Jahr", "Year")}
                                inputMode="numeric"
                                maxLength={4}
                                value={
                                  jahrText[d.kennung] ??
                                  (altEintrag.jahr !== undefined && altEintrag.jahr !== null
                                    ? String(altEintrag.jahr)
                                    : "")
                                }
                                onChange={(e) => {
                                  const roh = e.target.value.replace(/\D/g, "").slice(0, 4);
                                  setJahrText((alt) => ({ ...alt, [d.kennung]: roh }));
                                  setzeAlt(d.kennung, { jahr: roh.length === 4 ? Number(roh) : undefined });
                                }}
                              />
                              <input
                                aria-label={tr(`Prof von ${kurz}`, `Professor of ${kurz}`)}
                                placeholder="Prof"
                                value={altEintrag.pruefer ?? ""}
                                onChange={(e) => setzeAlt(d.kennung, { pruefer: e.target.value || undefined })}
                              />
                            </div>
                          )}
                        </td>
                        <td>
                          <select
                            aria-label={tr(`Rolle für ${kurz}`, `Role for ${kurz}`)}
                            value={rolle}
                            onChange={(e) => setA((alt) => dateiRolleSetzen(alt, d.kennung, e.target.value as DateiRolle))}
                          >
                            {DATEI_ROLLEN_OPTIONEN.map(([wert, titel]) => (
                              <option key={wert} value={wert}>
                                {optLabel(sprache, ROLLEN_EN, wert, titel)}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td>
                          {istAlt && (
                            <div className="cortex-aufgespart-zelle">
                              <button
                                type="button"
                                role="switch"
                                aria-checked={istAufgespart}
                                aria-label={tr(`Aufgespart für ${kurz}`, `Reserved for ${kurz}`)}
                                title={
                                  istAufgespart
                                    ? tr("Aufgespart aktiv: für Lektionen & Übungen gesperrt", "Reserved active: locked for lessons & exercises")
                                    : tr("Für echte Probeprüfung aufsparen", "Reserve for real mock exam")
                                }
                                className={istAufgespart ? "cortex-aufgespart-btn aktiv" : "cortex-aufgespart-btn"}
                                data-testid={`aufgespart-${d.kennung}`}
                                onClick={() => setA((alt) => aufgespartUmschalten(alt, d.kennung, !istAufgespart))}
                              >
                                {istAufgespart ? tr("Aufgespart (gesperrt)", "Reserved (locked)") : tr("Aufsparen", "Reserve")}
                              </button>
                              {istAufgespart && (
                                <span className="klein gedaempft">
                                  {tr(
                                    "Geschützt: Aufgabentexte werden in Lektionen & Übungen nie verraten.",
                                    "Protected: problem texts are never revealed in lessons & exercises.",
                                  )}
                                </span>
                              )}
                            </div>
                          )}
                          {rolle === "loesung" && (
                            <select
                              aria-label={tr(`Lösung gehört zu Blatt (${kurz})`, `Solution belongs to sheet (${kurz})`)}
                              value={a.loesung_zu?.[d.kennung] ?? ""}
                              onChange={(e) =>
                                setze({
                                  loesung_zu: { ...(a.loesung_zu ?? {}), [d.kennung]: e.target.value },
                                })
                              }
                            >
                              <option value="">{tr("Blatt wählen …", "Choose sheet …")}</option>
                              {uebungsblaetter.map((b) => (
                                <option key={b.kennung} value={b.kennung}>
                                  {dateiName(b.pfad)}
                                </option>
                              ))}
                            </select>
                          )}
                          {rolle === "hauptskriptum" && (
                            <span className="klein gedaempft">{tr("Verbindlich für Notation", "Binding for notation")}</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}

      {/* SCHRITT 3: Prüfungsregeln & Hilfsmittel (WF3) */}
      {schritt === 3 && (
        <section className="steckbrief-teil" aria-label={tr("Schritt 3: Prüfungsregeln und Hilfsmittel", "Step 3: Exam rules and aids")}>
          <h3>
            <SymbolBild name="uhr" /> {tr("3. Prüfungsregeln & Hilfsmittel", "3. Exam rules & aids")}
          </h3>
          {!istFach ? (
            <p className="klein gedaempft">
              {tr(
                "Für Projekte und Research Areas sind keine Prüfungsregeln nötig. Du kannst direkt zu Schritt 4 weitergehen.",
                "No exam rules are needed for projects and research areas. You can go straight to step 4.",
              )}
            </p>
          ) : (
            <>
              <div className="cortex-start-feld">
                {tr("Prüfungsform", "Exam format")}
                <div className="cortex-start-chips" role="radiogroup" aria-label={tr("Prüfungsform", "Exam format")}>
                  {FORM_OPTIONEN.map(([wert, titel]) => {
                    const label = optLabel(sprache, FORM_EN, wert, titel);
                    return (
                      <button
                        key={wert}
                        type="button"
                        role="radio"
                        aria-checked={a.form === wert}
                        aria-label={tr(`Prüfungsform: ${label}`, `Exam format: ${label}`)}
                        title={tr(`Prüfungsform: ${label}`, `Exam format: ${label}`)}
                        onClick={() => setze({ form: wert })}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="steckbrief-zeile-2">
                <label className="cortex-start-feld">
                  {tr("Prüfungsdatum", "Exam date")}
                  <input
                    type="date"
                    aria-label={tr("Prüfungsdatum", "Exam date")}
                    value={a.termin ?? ""}
                    onChange={(e) => setze({ termin: e.target.value || null })}
                  />
                </label>
                <label className="cortex-start-feld">
                  {tr("Dauer (Minuten)", "Duration (minutes)")}
                  <input
                    type="number"
                    min={5}
                    max={600}
                    aria-label={tr("Prüfungsdauer in Minuten", "Exam duration in minutes")}
                    placeholder={tr("z. B. 90", "e.g. 90")}
                    value={a.dauer_min ?? ""}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setze({ dauer_min: Number.isFinite(n) && n > 0 ? n : null });
                    }}
                  />
                </label>
              </div>
              <div className="steckbrief-zeile-2">
                <label className="cortex-start-feld">
                  {tr("Prüferin / Prüfer", "Examiner")}
                  <input
                    aria-label={tr("Prüferin oder Prüfer", "Examiner")}
                    placeholder={tr("Name der Prüferin oder des Prüfers", "Name of examiner")}
                    value={a.pruefer ?? ""}
                    onChange={(e) => setze({ pruefer: e.target.value || null })}
                  />
                </label>
                <label className="cortex-start-feld">
                  {tr("Notenschlüssel (1–4 in %, optional)", "Grading scale (1–4 in %, optional)")}
                  <input
                    aria-label={tr("Notenschlüssel in Prozent", "Grading scale in percent")}
                    placeholder={tr("z. B. 88, 75, 63, 50", "e.g. 88, 75, 63, 50")}
                    value={notenText}
                    onChange={(e) => notenschluesselAendern(e.target.value)}
                  />
                </label>
              </div>
              <label className="cortex-start-feld">
                {tr("Prüfungsstil", "Exam style")}
                <input
                  aria-label={tr("Prüfungsstil", "Exam style")}
                  placeholder={tr("z. B. viel Rechnen, kurze Verständnisfragen", "e.g. heavy calculations, short conceptual questions")}
                  value={a.pruefungsstil ?? ""}
                  onChange={(e) => setze({ pruefungsstil: e.target.value || null })}
                />
              </label>
              <div className="cortex-start-feld">
                {tr(
                  "Erlaubte Hilfsmittel (gilt direkt für jede Probeprüfung in WF3 & Übungen)",
                  "Allowed aids (applies directly to every mock exam in WF3 & exercises)",
                )}
                <div className="cortex-start-chips" role="group" aria-label={tr("Erlaubte Hilfsmittel", "Allowed aids")}>
                  {HILFSMITTEL_OPTIONEN.map(([code, titel]) => {
                    const an = (a.hilfsmittel ?? []).includes(code);
                    const label = optLabel(sprache, HILFSMITTEL_EN, code, titel);
                    return (
                      <button
                        key={code}
                        type="button"
                        role="checkbox"
                        aria-checked={an}
                        aria-label={tr(`Hilfsmittel: ${label}`, `Aid: ${label}`)}
                        title={tr(`Hilfsmittel ${label} umschalten`, `Toggle aid ${label}`)}
                        data-testid={`hilfsmittel-${code}`}
                        onClick={() => setze({ hilfsmittel: toggleHilfsmittel(a.hilfsmittel, code) })}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}
        </section>
      )}

      {/* SCHRITT 4: Notation, Vorwissen & Was fehlt noch */}
      {schritt === 4 && (
        <section className="steckbrief-teil" aria-label={tr("Schritt 4: Notation, Vorwissen und Lücken", "Step 4: Notation, prior knowledge and gaps")}>
          <div className="steckbrief-zeile-kopf">
            <h3>
              <SymbolBild name="aufgaben" /> {tr("4. KaTeX-Notation & Vorwissen", "4. KaTeX notation & prior knowledge")}
            </h3>
            {api && vault && ordner && (
              <button
                type="button"
                disabled={auffrischt}
                aria-label={tr("Cortex-Ordner auffrischen", "Refresh Cortex folder")}
                title={tr(
                  "Ordner nach neuen Dateien durchsuchen, ohne manuelle Rollen zu überschreiben",
                  "Scan folder for new files without overwriting manual roles",
                )}
                data-testid="steckbrief-auffrischen"
                onClick={() => void auffrischen()}
              >
                {auffrischt ? tr("Frischt auf …", "Refreshing …") : tr("Auffrischen", "Refresh")}
              </button>
            )}
          </div>

          <NotationsTabelle
            eintraege={a.notation ?? []}
            onAendern={(neu: CortexNotationsEintrag[]) => setze({ notation: neu })}
          />

          <label className="cortex-start-feld">
            {tr("Vorwissen", "Prior knowledge")}
            <input
              aria-label={tr("Vorwissen", "Prior knowledge")}
              placeholder={tr("z. B. Mathe 1–2 sicher, Integralsätze wiederholen", "e.g. Math 1–2 solid, review integral theorems")}
              value={a.vorwissen ?? ""}
              onChange={(e) => setze({ vorwissen: e.target.value || null })}
            />
          </label>

          {(durch?.andere_cortexe?.length ?? 0) > 0 && (
            <div className="cortex-start-feld">
              {tr("Verknüpfte Cortexe", "Linked Cortices")}
              <div className="cortex-start-chips" role="group" aria-label={tr("Verknüpfte Cortexe", "Linked Cortices")}>
                {durch!.andere_cortexe!.map((c) => {
                  const an = (a.verknuepft ?? []).includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      role="checkbox"
                      aria-checked={an}
                      aria-label={tr(`Verknüpfter Cortex: ${c}`, `Linked Cortex: ${c}`)}
                      title={tr(`Verknüpfung mit ${c} umschalten`, `Toggle link to ${c}`)}
                      onClick={() =>
                        setze({
                          verknuepft: an
                            ? (a.verknuepft ?? []).filter((x) => x !== c)
                            : [...(a.verknuepft ?? []), c],
                        })
                      }
                    >
                      {c}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <WasFehltNochBanner luecken={luecken} onKlaeren={(ziel) => setSchritt(ziel)} />
        </section>
      )}

      {/* SCHRITT 5: Abschluss & Direktstart */}
      {schritt === 5 && (
        <section className="steckbrief-teil" aria-label={tr("Schritt 5: Abschluss und Direktstart", "Step 5: Finish and quick start")}>
          <h3>
            <SymbolBild name="haken" /> {tr("5. Zusammenfassung & Abschluss", "5. Summary & finish")}
          </h3>
          <dl className="steckbrief-zusammenfassung">
            <dt>Cortex</dt>
            <dd>
              <strong>{anzeigeName}</strong> ({artAnzeige})
            </dd>
            <dt>{tr("Quellen", "Sources")}</dt>
            <dd>
              {tr(
                `${dateien.length} Dateien · ${alte.length} Altprüfungen (${aufgespartSet.size} aufgespart)`,
                `${dateien.length} files · ${alte.length} past exams (${aufgespartSet.size} reserved)`,
              )}
            </dd>
            {istFach && (
              <>
                <dt>{tr("Prüfung", "Exam")}</dt>
                <dd>
                  {[a.form, a.dauer_min ? tr(`${a.dauer_min} Min.`, `${a.dauer_min} min`) : null, a.termin]
                    .filter(Boolean)
                    .join(" · ") || tr("Noch offen", "Not set yet")}
                </dd>
                <dt>{tr("Hilfsmittel (WF3)", "Aids (WF3)")}</dt>
                <dd>{hilfsmittelText ?? tr("Noch offen", "Not set yet")}</dd>
              </>
            )}
            <dt>{tr("Notation", "Notation")}</dt>
            <dd>
              {tr(
                `${(a.notation ?? []).length} Formelzeichen hinterlegt`,
                `${(a.notation ?? []).length} symbols saved`,
              )}
            </dd>
          </dl>

          <WasFehltNochBanner luecken={luecken} onKlaeren={(ziel) => setSchritt(ziel)} />

          {onDirektStart && (
            <div className="steckbrief-direktstarts">
              <button
                type="button"
                aria-label={tr("Lektion starten", "Start lesson")}
                title={tr("Direkt eine Lektion in diesem Cortex starten", "Start a lesson in this Cortex directly")}
                onClick={() => onDirektStart("lektion", anzeigeName, a.hilfsmittel ?? [], hilfsmittelText)}
              >
                {tr("Lektion starten", "Start lesson")}
              </button>
              <button
                type="button"
                aria-label={tr("Übung starten", "Start exercise")}
                title={tr("Direkt eine Übung in diesem Cortex starten", "Start an exercise in this Cortex directly")}
                onClick={() => onDirektStart("uebung", anzeigeName, a.hilfsmittel ?? [], hilfsmittelText)}
              >
                {tr("Übung starten", "Start exercise")}
              </button>
              <button
                type="button"
                aria-label={tr("Probeprüfung starten", "Start mock exam")}
                title={tr(
                  "Direkt eine Probeprüfung mit den gewählten Hilfsmitteln starten",
                  "Start a mock exam directly with the selected aids",
                )}
                data-testid="steckbrief-direkt-probe"
                onClick={() => onDirektStart("probe", anzeigeName, a.hilfsmittel ?? [], hilfsmittelText)}
              >
                {tr("Probeprüfung", "Mock exam")}
              </button>
            </div>
          )}
        </section>
      )}

      <footer className="ende-fuss steckbrief-fuss">
        <div className="steckbrief-fuss-links">
          {api && vault && ordner && schritt < 5 && (
            <button
              type="button"
              className="verweis klein"
              disabled={laeuft}
              aria-label={tr("Entwurf zwischenspeichern", "Save draft")}
              title={tr("Aktuellen Zwischenstand als Entwurf sichern", "Save current progress as a draft")}
              onClick={() => void speichern(true)}
            >
              {tr("Entwurf sichern", "Save draft")}
            </button>
          )}
        </div>
        <div className="steckbrief-fuss-rechts">
          {schritt > 1 && (
            <button
              type="button"
              aria-label={tr("Vorheriger Schritt", "Previous step")}
              title={tr("Zurück zum vorherigen Schritt", "Back to previous step")}
              onClick={() => setSchritt((s) => Math.max(1, s - 1) as SteckbriefSchritt)}
            >
              {tr("Zurück", "Back")}
            </button>
          )}
          <button
            type="button"
            className="primaer"
            disabled={laeuft || laedtOrdner}
            aria-label={
              schritt === 5
                ? tr("Cortex anlegen und speichern", "Create and save Cortex")
                : tr("Weiter zum nächsten Schritt", "Next step")
            }
            title={
              schritt === 5
                ? tr("Steckbrief speichern und abschließen", "Save profile and finish")
                : tr("Weiter zum nächsten Schritt", "Next step")
            }
            data-testid="steckbrief-weiter"
            onClick={() =>
              schritt === 5 ? void speichern(false) : setSchritt((s) => Math.min(5, s + 1) as SteckbriefSchritt)
            }
          >
            {schritt === 5
              ? durch?.gespeichert
                ? tr("Steckbrief speichern", "Save profile")
                : tr("Cortex anlegen", "Create Cortex")
              : tr("Weiter", "Next")}
          </button>
        </div>
      </footer>
    </div>
  );
}
