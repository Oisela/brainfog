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

const SCHRITT_TITEL: readonly { nr: SteckbriefSchritt; kurz: string; lang: string }[] = [
  { nr: 1, kurz: "Fach & Ordner", lang: "Fach anlegen & Ordner wählen" },
  { nr: 2, kurz: "Quellen", lang: "Quellen & Altprüfungen klassifizieren" },
  { nr: 3, kurz: "Prüfung", lang: "Prüfungsregeln & Hilfsmittel (WF3)" },
  { nr: 4, kurz: "Notation", lang: "KaTeX-Notation, Vorwissen & Lücken" },
  { nr: 5, kurz: "Abschluss", lang: "Prüfen, speichern & loslegen" },
];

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
    if (laedtOrdner) return "Ordner wird gescannt …";
    if (auffrischMeldung) return auffrischMeldung;
    if (schritt === 1) {
      if (ordner && durch) {
        return `Ordner gelesen: ${dateien.length} Dateien (${alte.length} Altprüfungen erkannt).`;
      }
      return "Lege Fachname & Art fest oder wähle einen Vault-Ordner.";
    }
    if (schritt === 2) {
      const haupt = a.hauptskriptum
        ? dateiName(dateien.find((d) => d.kennung === a.hauptskriptum)?.pfad ?? a.hauptskriptum)
        : null;
      return haupt
        ? `Hauptskriptum: ${haupt} · ${alte.length} Altprüfungen (${aufgespartSet.size} aufgespart).`
        : `${dateien.length} Dateien · Wähle ein Hauptskriptum für einheitliche Notation.`;
    }
    if (schritt === 3) {
      return hilfsmittelText
        ? `Hilfsmittel (gilt direkt für WF3 Probeprüfung): ${hilfsmittelText}.`
        : "Prüfungsregeln & Hilfsmittel festlegen – du kannst offene Felder jederzeit nachpflegen.";
    }
    if (schritt === 4) {
      const nCount = a.notation?.length ?? 0;
      return `Notation: ${nCount} ${nCount === 1 ? "Zeichen" : "Zeichen"} · Was fehlt noch: ${luecken.length} ${luecken.length === 1 ? "Lücke" : "Lücken"}.`;
    }
    return `Steckbrief bereit: ${name.trim() || ordner || "Neuer Cortex"} · ${aufgespartSet.size} aufgesparte Altprüfungen · ${luecken.length} offene Lücken.`;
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
      setAuffrischMeldung(
        n === 0
          ? "Ordner neu geprüft: keine neuen Dateien gefunden. Bestehende Rollen bleiben erhalten."
          : `Ordner neu geprüft: ${n} neue ${n === 1 ? "Datei" : "Dateien"} ergänzt (${ergebnis.neueDateien.map((d) => dateiName(d.pfad)).join(", ")}). Bestehende Rollen blieben unverändert.`,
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
        const titel = name.trim() || (bereinigt.art === "fach" ? "Neues Fach" : "Neuer Bereich");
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
        setAuffrischMeldung("Entwurf gespeichert – du kannst jederzeit genau hier weitermachen.");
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

  const anzeigeName = name.trim() || ordner || "Neuer Cortex";

  return (
    <div className="steckbrief-assistent" data-testid="steckbrief-assistent">
      <header className="steckbrief-kopf">
        <div>
          <p className="steckbrief-marke klein gedaempft">
            <span>Cortex-Steckbrief</span> · Schritt {schritt} / 5
          </p>
          <h2>{ordner ? `${ordner} einrichten` : anzeigeName}</h2>
        </div>
        <button
          type="button"
          className="ende-zu"
          aria-label="Steckbrief schließen"
          title="Steckbrief schließen"
          onClick={onSchliessen}
        >
          <SymbolBild name="schliessen" />
        </button>
      </header>

      {/* Step progress navigation (1..5) */}
      <nav className="steckbrief-schritte" aria-label="Steckbrief-Schritte">
        {SCHRITT_TITEL.map((s) => (
          <button
            key={s.nr}
            type="button"
            className={s.nr === schritt ? "steckbrief-schritt aktiv" : "steckbrief-schritt"}
            aria-current={s.nr === schritt ? "step" : undefined}
            aria-label={`Schritt ${s.nr}: ${s.lang}`}
            title={`Schritt ${s.nr}: ${s.lang}`}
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
          aria-label="Erklärung zum aktuellen Schritt anzeigen"
          title="Warum ist dieser Schritt wichtig?"
          aria-expanded={infoOffen}
          onClick={() => setInfoOffen((alt) => !alt)}
        >
          i
        </button>
      </div>
      {infoOffen && (
        <p className="klein gedaempft steckbrief-info-detail">
          Das Hauptskript bestimmt die verbindliche Formel-Notation. Aufgesparte Altprüfungen werden im Code hart für
          normale Lektionen &amp; Übungen gesperrt, und erlaubte Hilfsmittel gelten direkt in jeder Probeprüfung (WF3).
        </p>
      )}

      {fehler && (
        <p className="fehler klein" role="alert">
          {fehler}
        </p>
      )}

      {/* SCHRITT 1: Fach & Ordner */}
      {schritt === 1 && (
        <section className="steckbrief-teil" aria-label="Schritt 1: Fach und Ordner">
          <h3>
            <SymbolBild name="gehirn" /> 1. Fach &amp; Ordner
          </h3>
          {!ordner && (
            <label className="cortex-start-feld">
              Name des Fachs / Cortex
              <input
                aria-label="Name des Fachs"
                placeholder="z. B. Elektrostatik"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
          )}
          <div className="cortex-start-feld">
            Was ist das?
            <div className="cortex-start-chips" role="radiogroup" aria-label="Art des Cortex">
              {ART_OPTIONEN.map(([wert, titel]) => (
                <button
                  key={wert}
                  type="button"
                  role="radio"
                  aria-checked={a.art === wert}
                  aria-label={`Art: ${titel}`}
                  title={`Art auf ${titel} setzen`}
                  onClick={() => setze({ art: wert })}
                >
                  {titel}
                </button>
              ))}
            </div>
          </div>
          <div className="cortex-start-feld">
            Wie musst du es können?
            <div className="cortex-start-chips" role="radiogroup" aria-label="Lerntiefe">
              {TIEFE_OPTIONEN.map(([wert, titel]) => (
                <button
                  key={wert}
                  type="button"
                  role="radio"
                  aria-checked={a.tiefe === wert}
                  aria-label={`Tiefe: ${titel}`}
                  title={`Lerntiefe: ${titel}`}
                  onClick={() => setze({ tiefe: wert })}
                >
                  {titel}
                </button>
              ))}
            </div>
          </div>
          {ordnerOptionen.length > 0 && !startOrdner && (
            <label className="cortex-start-feld">
              Vault-Ordner verknüpfen (optional)
              <select
                aria-label="Vault-Ordner wählen"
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
                <option value="">Ohne Dateien starten (Minimal-Cortex)</option>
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
                <SymbolBild name="haken" groesse={14} /> Ordner gelesen: {dateien.length} Dateien
              </li>
              {durch.gespeichert && (
                <li className="klein gedaempft">Deine Angaben von früher sind bereits eingetragen.</li>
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
        <section className="steckbrief-teil" aria-label="Schritt 2: Quellen und Altprüfungen">
          <h3>
            <SymbolBild name="buch" /> 2. Quellen &amp; Altprüfungen
          </h3>
          {dateien.length === 0 ? (
            <p className="klein gedaempft">
              Noch keine Dateien im Ordner. Du kannst trotzdem weitergehen und später über „Auffrischen“ Dateien
              ergänzen.
            </p>
          ) : (
            <div className="cortex-tabelle-rahmen">
              <table className="cortex-tabelle" data-testid="steckbrief-quellen-tabelle">
                <thead>
                  <tr>
                    <th scope="col">Datei</th>
                    <th scope="col">Rolle</th>
                    <th scope="col">Schutz / Bezug</th>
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
                                aria-label={`Jahr von ${kurz}`}
                                placeholder="Jahr"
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
                                aria-label={`Prof von ${kurz}`}
                                placeholder="Prof"
                                value={altEintrag.pruefer ?? ""}
                                onChange={(e) => setzeAlt(d.kennung, { pruefer: e.target.value || undefined })}
                              />
                            </div>
                          )}
                        </td>
                        <td>
                          <select
                            aria-label={`Rolle für ${kurz}`}
                            value={rolle}
                            onChange={(e) => setA((alt) => dateiRolleSetzen(alt, d.kennung, e.target.value as DateiRolle))}
                          >
                            {DATEI_ROLLEN_OPTIONEN.map(([wert, titel]) => (
                              <option key={wert} value={wert}>
                                {titel}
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
                                aria-label={`Aufgespart für ${kurz}`}
                                title={
                                  istAufgespart
                                    ? "Aufgespart aktiv: für Lektionen & Übungen gesperrt"
                                    : "Für echte Probeprüfung aufsparen"
                                }
                                className={istAufgespart ? "cortex-aufgespart-btn aktiv" : "cortex-aufgespart-btn"}
                                data-testid={`aufgespart-${d.kennung}`}
                                onClick={() => setA((alt) => aufgespartUmschalten(alt, d.kennung, !istAufgespart))}
                              >
                                {istAufgespart ? "Aufgespart (gesperrt)" : "Aufsparen"}
                              </button>
                              {istAufgespart && (
                                <span className="klein gedaempft">
                                  Geschützt: Aufgabentexte werden in Lektionen &amp; Übungen nie verraten.
                                </span>
                              )}
                            </div>
                          )}
                          {rolle === "loesung" && (
                            <select
                              aria-label={`Lösung gehört zu Blatt (${kurz})`}
                              value={a.loesung_zu?.[d.kennung] ?? ""}
                              onChange={(e) =>
                                setze({
                                  loesung_zu: { ...(a.loesung_zu ?? {}), [d.kennung]: e.target.value },
                                })
                              }
                            >
                              <option value="">Blatt wählen …</option>
                              {uebungsblaetter.map((b) => (
                                <option key={b.kennung} value={b.kennung}>
                                  {dateiName(b.pfad)}
                                </option>
                              ))}
                            </select>
                          )}
                          {rolle === "hauptskriptum" && (
                            <span className="klein gedaempft">Verbindlich für Notation</span>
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
        <section className="steckbrief-teil" aria-label="Schritt 3: Prüfungsregeln und Hilfsmittel">
          <h3>
            <SymbolBild name="uhr" /> 3. Prüfungsregeln &amp; Hilfsmittel
          </h3>
          {!istFach ? (
            <p className="klein gedaempft">
              Für Projekte und Research Areas sind keine Prüfungsregeln nötig. Du kannst direkt zu Schritt 4 weitergehen.
            </p>
          ) : (
            <>
              <div className="cortex-start-feld">
                Prüfungsform
                <div className="cortex-start-chips" role="radiogroup" aria-label="Prüfungsform">
                  {FORM_OPTIONEN.map(([wert, titel]) => (
                    <button
                      key={wert}
                      type="button"
                      role="radio"
                      aria-checked={a.form === wert}
                      aria-label={`Prüfungsform: ${titel}`}
                      title={`Prüfungsform: ${titel}`}
                      onClick={() => setze({ form: wert })}
                    >
                      {titel}
                    </button>
                  ))}
                </div>
              </div>
              <div className="steckbrief-zeile-2">
                <label className="cortex-start-feld">
                  Prüfungsdatum
                  <input
                    type="date"
                    aria-label="Prüfungsdatum"
                    value={a.termin ?? ""}
                    onChange={(e) => setze({ termin: e.target.value || null })}
                  />
                </label>
                <label className="cortex-start-feld">
                  Dauer (Minuten)
                  <input
                    type="number"
                    min={5}
                    max={600}
                    aria-label="Prüfungsdauer in Minuten"
                    placeholder="z. B. 90"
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
                  Prüferin / Prüfer
                  <input
                    aria-label="Prüferin oder Prüfer"
                    placeholder="Name der Prüferin oder des Prüfers"
                    value={a.pruefer ?? ""}
                    onChange={(e) => setze({ pruefer: e.target.value || null })}
                  />
                </label>
                <label className="cortex-start-feld">
                  Notenschlüssel (1–4 in %, optional)
                  <input
                    aria-label="Notenschlüssel in Prozent"
                    placeholder="z. B. 88, 75, 63, 50"
                    value={notenText}
                    onChange={(e) => notenschluesselAendern(e.target.value)}
                  />
                </label>
              </div>
              <label className="cortex-start-feld">
                Prüfungsstil
                <input
                  aria-label="Prüfungsstil"
                  placeholder="z. B. viel Rechnen, kurze Verständnisfragen"
                  value={a.pruefungsstil ?? ""}
                  onChange={(e) => setze({ pruefungsstil: e.target.value || null })}
                />
              </label>
              <div className="cortex-start-feld">
                Erlaubte Hilfsmittel (gilt direkt für jede Probeprüfung in WF3 &amp; Übungen)
                <div className="cortex-start-chips" role="group" aria-label="Erlaubte Hilfsmittel">
                  {HILFSMITTEL_OPTIONEN.map(([code, titel]) => {
                    const an = (a.hilfsmittel ?? []).includes(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        role="checkbox"
                        aria-checked={an}
                        aria-label={`Hilfsmittel: ${titel}`}
                        title={`Hilfsmittel ${titel} umschalten`}
                        data-testid={`hilfsmittel-${code}`}
                        onClick={() => setze({ hilfsmittel: toggleHilfsmittel(a.hilfsmittel, code) })}
                      >
                        {titel}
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
        <section className="steckbrief-teil" aria-label="Schritt 4: Notation, Vorwissen und Lücken">
          <div className="steckbrief-zeile-kopf">
            <h3>
              <SymbolBild name="aufgaben" /> 4. KaTeX-Notation &amp; Vorwissen
            </h3>
            {api && vault && ordner && (
              <button
                type="button"
                disabled={auffrischt}
                aria-label="Cortex-Ordner auffrischen"
                title="Ordner nach neuen Dateien durchsuchen, ohne manuelle Rollen zu überschreiben"
                data-testid="steckbrief-auffrischen"
                onClick={() => void auffrischen()}
              >
                {auffrischt ? "Frischt auf …" : "Auffrischen"}
              </button>
            )}
          </div>

          <NotationsTabelle
            eintraege={a.notation ?? []}
            onAendern={(neu: CortexNotationsEintrag[]) => setze({ notation: neu })}
          />

          <label className="cortex-start-feld">
            Vorwissen
            <input
              aria-label="Vorwissen"
              placeholder="z. B. Mathe 1–2 sicher, Integralsätze wiederholen"
              value={a.vorwissen ?? ""}
              onChange={(e) => setze({ vorwissen: e.target.value || null })}
            />
          </label>

          {(durch?.andere_cortexe?.length ?? 0) > 0 && (
            <div className="cortex-start-feld">
              Verknüpfte Cortexe
              <div className="cortex-start-chips" role="group" aria-label="Verknüpfte Cortexe">
                {durch!.andere_cortexe!.map((c) => {
                  const an = (a.verknuepft ?? []).includes(c);
                  return (
                    <button
                      key={c}
                      type="button"
                      role="checkbox"
                      aria-checked={an}
                      aria-label={`Verknüpfter Cortex: ${c}`}
                      title={`Verknüpfung mit ${c} umschalten`}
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
        <section className="steckbrief-teil" aria-label="Schritt 5: Abschluss und Direktstart">
          <h3>
            <SymbolBild name="haken" /> 5. Zusammenfassung &amp; Abschluss
          </h3>
          <dl className="steckbrief-zusammenfassung">
            <dt>Cortex</dt>
            <dd>
              <strong>{anzeigeName}</strong> ({ART_OPTIONEN.find(([w]) => w === a.art)?.[1] ?? a.art})
            </dd>
            <dt>Quellen</dt>
            <dd>
              {dateien.length} Dateien · {alte.length} Altprüfungen ({aufgespartSet.size} aufgespart)
            </dd>
            {istFach && (
              <>
                <dt>Prüfung</dt>
                <dd>
                  {[a.form, a.dauer_min ? `${a.dauer_min} Min.` : null, a.termin].filter(Boolean).join(" · ") ||
                    "Noch offen"}
                </dd>
                <dt>Hilfsmittel (WF3)</dt>
                <dd>{hilfsmittelText ?? "Noch offen"}</dd>
              </>
            )}
            <dt>Notation</dt>
            <dd>{(a.notation ?? []).length} Formelzeichen hinterlegt</dd>
          </dl>

          <WasFehltNochBanner luecken={luecken} onKlaeren={(ziel) => setSchritt(ziel)} />

          {onDirektStart && (
            <div className="steckbrief-direktstarts">
              <button
                type="button"
                aria-label="Lektion starten"
                title="Direkt eine Lektion in diesem Cortex starten"
                onClick={() => onDirektStart("lektion", anzeigeName, a.hilfsmittel ?? [], hilfsmittelText)}
              >
                Lektion starten
              </button>
              <button
                type="button"
                aria-label="Übung starten"
                title="Direkt eine Übung in diesem Cortex starten"
                onClick={() => onDirektStart("uebung", anzeigeName, a.hilfsmittel ?? [], hilfsmittelText)}
              >
                Übung starten
              </button>
              <button
                type="button"
                aria-label="Probeprüfung starten"
                title="Direkt eine Probeprüfung mit den gewählten Hilfsmitteln starten"
                data-testid="steckbrief-direkt-probe"
                onClick={() => onDirektStart("probe", anzeigeName, a.hilfsmittel ?? [], hilfsmittelText)}
              >
                Probeprüfung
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
              aria-label="Entwurf zwischenspeichern"
              title="Aktuellen Zwischenstand als Entwurf sichern"
              onClick={() => void speichern(true)}
            >
              Entwurf sichern
            </button>
          )}
        </div>
        <div className="steckbrief-fuss-rechts">
          {schritt > 1 && (
            <button
              type="button"
              aria-label="Vorheriger Schritt"
              title="Zurück zum vorherigen Schritt"
              onClick={() => setSchritt((s) => Math.max(1, s - 1) as SteckbriefSchritt)}
            >
              Zurück
            </button>
          )}
          <button
            type="button"
            className="primaer"
            disabled={laeuft || laedtOrdner}
            aria-label={schritt === 5 ? "Cortex anlegen und speichern" : "Weiter zum nächsten Schritt"}
            title={schritt === 5 ? "Steckbrief speichern und abschließen" : "Weiter zum nächsten Schritt"}
            data-testid="steckbrief-weiter"
            onClick={() =>
              schritt === 5 ? void speichern(false) : setSchritt((s) => Math.min(5, s + 1) as SteckbriefSchritt)
            }
          >
            {schritt === 5 ? (durch?.gespeichert ? "Steckbrief speichern" : "Cortex anlegen") : "Weiter"}
          </button>
        </div>
      </footer>
    </div>
  );
}
