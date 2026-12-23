import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";
import {
  dbSpeicherLesen,
  feedbackPaketErstellen,
  formatiereBytes,
  kategorieLabel,
  traceLeeren,
  traceLesen,
  zeitKurz,
  type DbSpeicherBericht,
  type TraceEintrag,
  type TraceKategorie,
  type TraceSnapshot,
  type TraceStatus,
} from "./api";
import "./inspektor.css";

type InspektorTab = "trace" | "db" | "paket";

const TABS: readonly { id: InspektorTab; label: string }[] = [
  { id: "trace", label: "Live-Trace" },
  { id: "db", label: "DB/Speicher" },
  { id: "paket", label: "1-Klick-Paket" },
];

const KATEGORIEN: readonly ("alle" | TraceKategorie)[] = ["alle", "ipc", "llm", "db"];

type LadeStand<T> =
  | { art: "laedt" }
  | { art: "fehler"; text: string }
  | { art: "da"; wert: T };

function fehlerAlsText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}

function statusLabel(status: TraceStatus): string {
  return status === "ok" ? "OK" : status === "fehler" ? "Fehler" : "Gesendet";
}

function passtZurTraceSuche(e: TraceEintrag, q: string): boolean {
  return (
    e.ereignis.toLowerCase().includes(q) ||
    (e.fehlercode?.toLowerCase().includes(q) ?? false) ||
    e.kategorie.toLowerCase().includes(q) ||
    statusLabel(e.status).toLowerCase().includes(q) ||
    zeitKurz(e.zeit).toLowerCase().includes(q)
  );
}

function TraceTab() {
  const [filter, setFilter] = useState<"alle" | TraceKategorie>("alle");
  const [nurFehler, setNurFehler] = useState(false);
  const [suche, setSuche] = useState("");
  const [stand, setStand] = useState<LadeStand<TraceSnapshot>>({ art: "laedt" });
  const [aktionFehler, setAktionFehler] = useState<string | null>(null);
  const sucheRef = useRef<HTMLInputElement | null>(null);

  const laden = useCallback(async () => {
    setAktionFehler(null);
    try {
      const snap = await traceLesen();
      setStand({ art: "da", wert: snap });
    } catch (e) {
      setStand({ art: "fehler", text: fehlerAlsText(e) });
    }
  }, []);

  useEffect(() => {
    void laden();
  }, [laden]);

  async function leeren() {
    setAktionFehler(null);
    try {
      await traceLeeren();
      setFilter("alle");
      setNurFehler(false);
      setSuche("");
      await laden();
    } catch (e) {
      setAktionFehler(fehlerAlsText(e));
    }
  }

  const alleEintraege = stand.art === "da" ? stand.wert.eintraege : [];
  const hatEintraege = alleEintraege.length > 0;
  const sucheTrim = suche.trim();
  const q = sucheTrim.toLowerCase();
  const suchTreffer = q ? alleEintraege.filter((e) => passtZurTraceSuche(e, q)) : alleEintraege;
  const basisFuerKategorie = nurFehler ? suchTreffer.filter((e) => e.status === "fehler") : suchTreffer;
  const kategorieZaehler: Record<"alle" | TraceKategorie, number> = {
    alle: basisFuerKategorie.length,
    ipc: 0,
    llm: 0,
    db: 0,
  };
  for (const e of basisFuerKategorie) {
    kategorieZaehler[e.kategorie] += 1;
  }
  const basisFuerFehler = filter === "alle" ? suchTreffer : suchTreffer.filter((e) => e.kategorie === filter);
  const fehlerAnzahl = basisFuerFehler.filter((e) => e.status === "fehler").length;
  const gefiltert = filter === "alle" ? basisFuerKategorie : basisFuerKategorie.filter((e) => e.kategorie === filter);

  const filterText =
    filter !== "alle" && nurFehler
      ? `${kategorieLabel(filter)} (Nur Fehler)`
      : filter !== "alle"
        ? kategorieLabel(filter)
        : nurFehler
          ? "Nur Fehler"
          : null;
  const leerMeldung = sucheTrim
    ? filterText
      ? `Keine Einträge für „${sucheTrim}“ in ${filterText}.`
      : `Keine Einträge für „${sucheTrim}“.`
    : `Keine Einträge für „${filterText ?? ""}“.`;

  return (
    <div>
      <div className="inspektor-werkzeuge">
        {stand.art === "da" && (
          <div className="inspektor-stats">
            <span>
              Ringpuffer: {stand.wert.statistik.eintraege} / {stand.wert.statistik.kapazitaet}
            </span>
            <span>Gesamt: {stand.wert.statistik.gesamt}</span>
            <span>Fehler: {stand.wert.statistik.fehler}</span>
            <span>{stand.wert.statistik.verworfen} verworfen</span>
          </div>
        )}
        <div className="inspektor-aktionen">
          <button type="button" onClick={() => void laden()}>
            Aktualisieren
          </button>
          <button type="button" onClick={() => void leeren()}>
            Leeren
          </button>
        </div>
      </div>

      {aktionFehler && (
        <p className="inspektor-fehler" role="alert">
          {aktionFehler}
        </p>
      )}

      {stand.art === "laedt" && <p className="inspektor-hinweis">Trace wird gelesen …</p>}
      {stand.art === "fehler" && (
        <p className="inspektor-fehler" role="alert">
          {stand.text}
        </p>
      )}
      {stand.art === "da" &&
        (!hatEintraege ? (
          <p className="inspektor-hinweis">Noch keine Trace-Einträge.</p>
        ) : (
          <>
            <div className="inspektor-filter" data-testid="inspektor-trace-filter">
              <div className="auswahl inspektor-filter-wahl" role="group" aria-label="Trace nach Kategorie filtern">
                {KATEGORIEN.map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={filter === k}
                    data-testid={`inspektor-filter-${k}`}
                    onClick={() => setFilter(k)}
                  >
                    <span>{k === "alle" ? "Alle" : kategorieLabel(k)}</span>
                    <span className="inspektor-filter-zahl">{kategorieZaehler[k]}</span>
                  </button>
                ))}
              </div>
              <button
                type="button"
                className="inspektor-fehler-filter"
                aria-pressed={nurFehler}
                data-testid="inspektor-filter-fehler"
                onClick={() => setNurFehler((v) => !v)}
              >
                <span>Nur Fehler</span>
                <span className="inspektor-filter-zahl">{fehlerAnzahl}</span>
              </button>
              <div className="inspektor-suche-feld">
                <input
                  ref={sucheRef}
                  type="search"
                  className="inspektor-suche"
                  data-testid="inspektor-suche"
                  aria-label="Live-Trace durchsuchen"
                  placeholder="Trace durchsuchen …"
                  value={suche}
                  onChange={(ev) => setSuche(ev.target.value)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Escape" && suche) {
                      ev.preventDefault();
                      ev.stopPropagation();
                      ev.nativeEvent.stopPropagation();
                      setSuche("");
                    }
                  }}
                />
                {suche && (
                  <button
                    type="button"
                    className="inspektor-suche-leeren"
                    data-testid="inspektor-suche-leeren"
                    aria-label="Suche leeren"
                    onClick={() => {
                      setSuche("");
                      sucheRef.current?.focus();
                    }}
                  >
                    ×
                  </button>
                )}
              </div>
            </div>

            {gefiltert.length === 0 ? (
              <div className="inspektor-leer" data-testid="inspektor-leer" role="status">
                <p>{leerMeldung}</p>
                <button
                  type="button"
                  data-testid="inspektor-filter-reset"
                  onClick={() => {
                    setFilter("alle");
                    setNurFehler(false);
                    setSuche("");
                  }}
                >
                  Filter zurücksetzen
                </button>
              </div>
            ) : (
              <div className="inspektor-scroll">
                <table className="inspektor-tabelle">
                  <thead>
                    <tr>
                      <th scope="col">Zeit</th>
                      <th scope="col">Kategorie</th>
                      <th scope="col">Ereignis</th>
                      <th scope="col">Dauer</th>
                      <th scope="col">Status</th>
                      <th scope="col">Fehlercode</th>
                    </tr>
                  </thead>
                  <tbody>
                    {gefiltert.map((e) => (
                      <tr key={e.seq}>
                        <td className="inspektor-mono">{zeitKurz(e.zeit)}</td>
                        <td>{kategorieLabel(e.kategorie)}</td>
                        <td className="inspektor-mono">{e.ereignis}</td>
                        <td>{e.dauer_ms === undefined ? "—" : `${e.dauer_ms} ms`}</td>
                        <td
                          className={
                            e.status === "ok"
                              ? "inspektor-status-ok"
                              : e.status === "fehler"
                                ? "inspektor-status-fehler"
                                : "inspektor-status-gesendet"
                          }
                        >
                          {statusLabel(e.status)}
                        </td>
                        <td className="inspektor-mono">{e.fehlercode ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        ))}
    </div>
  );
}

function DbSpeicherTab() {
  const [stand, setStand] = useState<LadeStand<DbSpeicherBericht>>({ art: "laedt" });

  const laden = useCallback(async () => {
    setStand({ art: "laedt" });
    try {
      setStand({ art: "da", wert: await dbSpeicherLesen() });
    } catch (e) {
      setStand({ art: "fehler", text: fehlerAlsText(e) });
    }
  }, []);

  useEffect(() => {
    void laden();
  }, [laden]);

  return (
    <div>
      <div className="inspektor-werkzeuge">
        <span className="chip">Schreibgeschützt</span>
        <div className="inspektor-aktionen">
          <button type="button" onClick={() => void laden()}>
            Aktualisieren
          </button>
        </div>
      </div>

      {stand.art === "laedt" && <p className="inspektor-hinweis">Speicher-Kennzahlen werden gelesen …</p>}
      {stand.art === "fehler" && (
        <p className="inspektor-fehler" role="alert">
          {stand.text}
        </p>
      )}
      {stand.art === "da" && (
        <>
          <div className="inspektor-metriken">
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">Vault-Schema</span>
              <span className="inspektor-metrik-wert">Schema {stand.wert.vault_schema_version}</span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">Suchindex (SQLite)</span>
              <span className="inspektor-metrik-wert">
                {stand.wert.index_db.vorhanden
                  ? stand.wert.index_db.gueltig_header
                    ? `Schema ${stand.wert.index_db.schema_version ?? "—"}`
                    : "Header ungültig"
                  : "Nicht vorhanden"}
              </span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">Index / WAL / SHM</span>
              <span className="inspektor-metrik-wert">
                {formatiereBytes(stand.wert.index_db.datei_bytes)} / {formatiereBytes(stand.wert.index_db.wal_bytes)} /{" "}
                {formatiereBytes(stand.wert.index_db.shm_bytes)}
              </span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">Letzte Index-Zeit</span>
              <span className="inspektor-metrik-wert">{stand.wert.index_db.letzte_index_zeit ?? "—"}</span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">KI-Aufrufe (gesamt / offen)</span>
              <span className="inspektor-metrik-wert">
                {stand.wert.ki_aufrufe} / {stand.wert.ki_offen}
              </span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">Einblick-Hinweise</span>
              <span className="inspektor-metrik-wert">{stand.wert.fehler_anzahl}</span>
            </div>
          </div>

          <div className="inspektor-block">
            <h3>Cache & Speicher</h3>
            <table className="inspektor-tabelle">
              <thead>
                <tr>
                  <th scope="col">Bereich</th>
                  <th scope="col">Größe</th>
                  <th scope="col">Dateien</th>
                </tr>
              </thead>
              <tbody>
                {stand.wert.speicher.map((s) => (
                  <tr key={s.bereich}>
                    <td className="inspektor-mono">{s.bereich}</td>
                    <td>{formatiereBytes(s.bytes)}</td>
                    <td>{s.gekappt ? `${s.dateien}+` : s.dateien}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="inspektor-block">
            <h3>Tabellen & Logs</h3>
            <div className="inspektor-scroll">
              <table className="inspektor-tabelle">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Bereich</th>
                    <th scope="col">Einträge</th>
                    <th scope="col">Unlesbar</th>
                    <th scope="col">Zuletzt</th>
                  </tr>
                </thead>
                <tbody>
                  {stand.wert.tabellen.map((t) => (
                    <tr key={`${t.bereich}-${t.name}`}>
                      <td className="inspektor-mono">{t.name}</td>
                      <td>{t.bereich === "objekte" ? "Objekte" : "Log"}</td>
                      <td>{t.anzahl}</td>
                      <td>{t.unlesbar}</td>
                      <td className="inspektor-mono">{t.zuletzt ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

function PaketTab() {
  const [json, setJson] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);

  async function erzeugen(kopieren: boolean) {
    setLaeuft(true);
    setFehler(null);
    setMeldung(null);
    try {
      const paket = await feedbackPaketErstellen();
      const text = JSON.stringify(paket, null, 2);
      setJson(text);
      if (kopieren && typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
        try {
          await navigator.clipboard.writeText(text);
          setMeldung("Anonymisiertes Paket erzeugt und in die Zwischenablage kopiert.");
        } catch {
          setMeldung("Anonymisiertes Paket erzeugt. Kopieren ging nicht, nimm „Als JSON speichern“.");
        }
      } else {
        setMeldung("Anonymisiertes Paket erzeugt.");
      }
    } catch (e) {
      setFehler(fehlerAlsText(e));
    } finally {
      setLaeuft(false);
    }
  }

  function herunterladen() {
    if (!json) return;
    const blob = new Blob([json], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "brainfog-diagnose-paket.json";
    a.click();
    // WebKitGTK may still be reading the blob right after click().
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div>
      <p className="inspektor-hinweis">
        Enthält App-Version, anonymisierten Live-Trace-Auszug und schreibgeschützte DB-/Speicher-Kennzahlen — keine
        API-Schlüssel, Tokens, Benutzerpfade oder private Lerntexte.
      </p>
      <div className="inspektor-werkzeuge">
        <button type="button" className="primaer" disabled={laeuft} onClick={() => void erzeugen(true)}>
          {laeuft ? "Erzeugt …" : "Paket erzeugen & kopieren"}
        </button>
        <button type="button" disabled={!json} onClick={herunterladen}>
          Als JSON speichern
        </button>
        {meldung && (
          <span className="inspektor-ok" role="status">
            {meldung}
          </span>
        )}
      </div>
      {fehler && (
        <p className="inspektor-fehler" role="alert">
          {fehler}
        </p>
      )}
      {json && <pre className="inspektor-vorschau">{json}</pre>}
    </div>
  );
}

/** Compact developer inspector panel with live trace, read-only DB metrics, and 1-click JSON export. */
export function InspektorPanel() {
  const [tab, setTab] = useState<InspektorTab>("trace");

  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const idx = TABS.findIndex((t) => t.id === tab);
    let next: InspektorTab | null = null;
    if (e.key === "ArrowRight") next = TABS[(idx + 1) % TABS.length].id;
    else if (e.key === "ArrowLeft") next = TABS[(idx - 1 + TABS.length) % TABS.length].id;
    else if (e.key === "Home") next = TABS[0].id;
    else if (e.key === "End") next = TABS[TABS.length - 1].id;
    if (!next) return;
    e.preventDefault();
    setTab(next);
    document.getElementById(`inspektor-tab-${next}`)?.focus();
  }

  return (
    <div className="inspektor-panel" data-testid="inspektor-panel">
      <div className="reiter inspektor-reiter" role="tablist" aria-label="Entwickler-Inspektor" onKeyDown={onTabKey}>
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`inspektor-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls={`inspektor-inhalt-${t.id}`}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`inspektor-inhalt-${tab}`} aria-labelledby={`inspektor-tab-${tab}`}>
        {tab === "trace" && <TraceTab />}
        {tab === "db" && <DbSpeicherTab />}
        {tab === "paket" && <PaketTab />}
      </div>
    </div>
  );
}
