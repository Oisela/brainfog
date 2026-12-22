import { useCallback, useEffect, useState, type KeyboardEvent } from "react";
import {
  dbSpeicherLesen,
  feedbackPaketErstellen,
  formatiereBytes,
  kategorieLabel,
  traceLeeren,
  traceLesen,
  zeitKurz,
  type DbSpeicherBericht,
  type TraceKategorie,
  type TraceSnapshot,
} from "./api";
import "./inspektor.css";

type InspektorTab = "trace" | "db" | "paket";

const TABS: readonly { id: InspektorTab; label: string }[] = [
  { id: "trace", label: "Live-Trace" },
  { id: "db", label: "DB/Speicher" },
  { id: "paket", label: "1-Klick-Paket" },
];

type LadeStand<T> =
  | { art: "laedt" }
  | { art: "fehler"; text: string }
  | { art: "da"; wert: T };

function fehlerAlsText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}

function TraceTab() {
  const [filter, setFilter] = useState<"alle" | TraceKategorie>("alle");
  const [nurFehler, setNurFehler] = useState(false);
  const [stand, setStand] = useState<LadeStand<TraceSnapshot>>({ art: "laedt" });
  const [aktionFehler, setAktionFehler] = useState<string | null>(null);

  const laden = useCallback(async () => {
    setAktionFehler(null);
    try {
      const snap = await traceLesen({
        kategorie: filter === "alle" ? undefined : filter,
        nurFehler,
      });
      setStand({ art: "da", wert: snap });
    } catch (e) {
      setStand({ art: "fehler", text: fehlerAlsText(e) });
    }
  }, [filter, nurFehler]);

  useEffect(() => {
    void laden();
  }, [laden]);

  async function leeren() {
    setAktionFehler(null);
    try {
      await traceLeeren();
      await laden();
    } catch (e) {
      setAktionFehler(fehlerAlsText(e));
    }
  }

  return (
    <div>
      <div className="inspektor-werkzeuge">
        <span className="auswahl" role="group" aria-label="Trace-Kategorie">
          {(["alle", "ipc", "llm", "db"] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={filter === k}
              title={`Filter: ${k === "alle" ? "Alle" : kategorieLabel(k)}`}
              onClick={() => setFilter(k)}
            >
              {k === "alle" ? "Alle" : kategorieLabel(k)}
            </button>
          ))}
        </span>
        <button
          type="button"
          className="chip"
          aria-pressed={nurFehler}
          title="Nur Fehler-Ereignisse anzeigen"
          onClick={() => setNurFehler((v) => !v)}
        >
          {nurFehler ? "Nur Fehler: an" : "Nur Fehler"}
        </button>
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
      {stand.art === "da" && (
        <>
          <div className="inspektor-stats">
            <span>
              Ringpuffer: {stand.wert.statistik.eintraege} / {stand.wert.statistik.kapazitaet}
            </span>
            <span>Gesamt: {stand.wert.statistik.gesamt}</span>
            <span>Fehler: {stand.wert.statistik.fehler}</span>
            <span>{stand.wert.statistik.verworfen} verworfen</span>
          </div>
          {stand.wert.eintraege.length === 0 ? (
            <p className="inspektor-hinweis">Noch keine Trace-Einträge.</p>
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
                  {stand.wert.eintraege.map((e) => (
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
                        {e.status === "ok" ? "OK" : e.status === "fehler" ? "Fehler" : "Gesendet"}
                      </td>
                      <td className="inspektor-mono">{e.fehlercode ?? "—"}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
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
