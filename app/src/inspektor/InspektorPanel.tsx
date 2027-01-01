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
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import { enthaelt, normalisiere } from "../lernen/liste";
import "./inspektor.css";

type InspektorTab = "trace" | "db" | "paket";

const TABS: readonly { id: InspektorTab; de: string; en: string }[] = [
  { id: "trace", de: "Live-Trace", en: "Live trace" },
  { id: "db", de: "DB/Speicher", en: "DB/Storage" },
  { id: "paket", de: "1-Klick-Paket", en: "1-click bundle" },
];

const KATEGORIEN: readonly ("alle" | TraceKategorie)[] = ["alle", "ipc", "llm", "db"];

type LadeStand<T> =
  | { art: "laedt" }
  | { art: "fehler"; text: string }
  | { art: "da"; wert: T };

function fehlerAlsText(e: unknown): string {
  return typeof e === "string" ? e : e instanceof Error ? e.message : String(e);
}

function statusLabel(status: TraceStatus, sprache: AppSprache): string {
  return status === "ok"
    ? "OK"
    : status === "fehler"
      ? uebersetze(sprache, "Fehler", "Error")
      : uebersetze(sprache, "Gesendet", "Sent");
}

function passtZurTraceSuche(e: TraceEintrag, q: string, sprache: AppSprache): boolean {
  return [e.ereignis, e.fehlercode, e.kategorie, statusLabel(e.status, sprache), zeitKurz(e.zeit)].some(
    (feld) => Boolean(feld && enthaelt(normalisiere(feld), q)),
  );
}

function TraceTab() {
  const [sprache] = useAppSprache();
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
  const q = normalisiere(suche.trim());
  const suchTreffer = q ? alleEintraege.filter((e) => passtZurTraceSuche(e, q, sprache)) : alleEintraege;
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

  const nurFehlerText = uebersetze(sprache, "Nur Fehler", "Errors only");
  const filterText =
    filter !== "alle" && nurFehler
      ? `${kategorieLabel(filter)} (${nurFehlerText})`
      : filter !== "alle"
        ? kategorieLabel(filter)
        : nurFehler
          ? nurFehlerText
          : undefined;

  return (
    <div>
      <div className="inspektor-werkzeuge">
        {stand.art === "da" && (
          <div className="inspektor-stats">
            <span>
              {uebersetze(sprache, "Ringpuffer", "Ring buffer")}: {stand.wert.statistik.eintraege} /{" "}
              {stand.wert.statistik.kapazitaet}
            </span>
            <span>
              {uebersetze(sprache, "Gesamt", "Total")}: {stand.wert.statistik.gesamt}
            </span>
            <span>
              {uebersetze(sprache, "Fehler", "Errors")}: {stand.wert.statistik.fehler}
            </span>
            <span>
              {stand.wert.statistik.verworfen} {uebersetze(sprache, "verworfen", "dropped")}
            </span>
          </div>
        )}
        <div className="inspektor-aktionen">
          <button type="button" onClick={() => void laden()}>
            {uebersetze(sprache, "Aktualisieren", "Refresh")}
          </button>
          <button type="button" onClick={() => void leeren()}>
            {uebersetze(sprache, "Leeren", "Clear")}
          </button>
        </div>
      </div>

      {aktionFehler && (
        <p className="inspektor-fehler" role="alert">
          {aktionFehler}
        </p>
      )}

      {stand.art === "laedt" && (
        <p className="inspektor-hinweis">{uebersetze(sprache, "Trace wird gelesen …", "Reading trace …")}</p>
      )}
      {stand.art === "fehler" && (
        <p className="inspektor-fehler" role="alert">
          {stand.text}
        </p>
      )}
      {stand.art === "da" &&
        (!hatEintraege ? (
          <p className="inspektor-hinweis">
            {uebersetze(sprache, "Noch keine Trace-Einträge.", "No trace entries yet.")}
          </p>
        ) : (
          <>
            <FilterLeiste
              name="inspektor"
              optionen={KATEGORIEN.map((k) => ({
                wert: k,
                label: k === "alle" ? uebersetze(sprache, "Alle", "All") : kategorieLabel(k),
                anzahl: kategorieZaehler[k],
              }))}
              wahl={filter}
              onWahl={setFilter}
              wahlLabel={uebersetze(sprache, "Trace nach Kategorie filtern", "Filter trace by category")}
              suche={suche}
              onSuche={setSuche}
              sucheLabel={uebersetze(sprache, "Live-Trace durchsuchen", "Search live trace")}
              platzhalter={uebersetze(sprache, "Trace durchsuchen …", "Search trace …")}
              sucheRef={sucheRef}
            >
              <button
                type="button"
                className="inspektor-fehler-filter"
                aria-pressed={nurFehler}
                data-testid="inspektor-filter-fehler"
                onClick={() => setNurFehler((v) => !v)}
              >
                <span>{nurFehlerText}</span>
                <span className="inspektor-filter-zahl">{fehlerAnzahl}</span>
              </button>
            </FilterLeiste>

            {gefiltert.length === 0 ? (
              <FilterLeerZustand
                name="inspektor"
                was={uebersetze(sprache, "Einträge", "entries")}
                suche={suche}
                filter={filterText}
                onZuruecksetzen={() => {
                  setFilter("alle");
                  setNurFehler(false);
                  setSuche("");
                  sucheRef.current?.focus();
                }}
              />
            ) : (
              <div className="inspektor-scroll">
                <table className="inspektor-tabelle">
                  <thead>
                    <tr>
                      <th scope="col">{uebersetze(sprache, "Zeit", "Time")}</th>
                      <th scope="col">{uebersetze(sprache, "Kategorie", "Category")}</th>
                      <th scope="col">{uebersetze(sprache, "Ereignis", "Event")}</th>
                      <th scope="col">{uebersetze(sprache, "Dauer", "Duration")}</th>
                      <th scope="col">{uebersetze(sprache, "Status", "Status")}</th>
                      <th scope="col">{uebersetze(sprache, "Fehlercode", "Error code")}</th>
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
                          {statusLabel(e.status, sprache)}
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
  const [sprache] = useAppSprache();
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
        <span className="chip">{uebersetze(sprache, "Schreibgeschützt", "Read-only")}</span>
        <div className="inspektor-aktionen">
          <button type="button" onClick={() => void laden()}>
            {uebersetze(sprache, "Aktualisieren", "Refresh")}
          </button>
        </div>
      </div>

      {stand.art === "laedt" && (
        <p className="inspektor-hinweis">
          {uebersetze(sprache, "Speicher-Kennzahlen werden gelesen …", "Reading storage metrics …")}
        </p>
      )}
      {stand.art === "fehler" && (
        <p className="inspektor-fehler" role="alert">
          {stand.text}
        </p>
      )}
      {stand.art === "da" && (
        <>
          <div className="inspektor-metriken">
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">{uebersetze(sprache, "Vault-Schema", "Vault schema")}</span>
              <span className="inspektor-metrik-wert">Schema {stand.wert.vault_schema_version}</span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">
                {uebersetze(sprache, "Suchindex (SQLite)", "Search index (SQLite)")}
              </span>
              <span className="inspektor-metrik-wert">
                {stand.wert.index_db.vorhanden
                  ? stand.wert.index_db.gueltig_header
                    ? `Schema ${stand.wert.index_db.schema_version ?? "—"}`
                    : uebersetze(sprache, "Header ungültig", "Invalid header")
                  : uebersetze(sprache, "Nicht vorhanden", "Not present")}
              </span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">Index / WAL / SHM</span>
              <span className="inspektor-metrik-wert">
                {formatiereBytes(stand.wert.index_db.datei_bytes, sprache)} /{" "}
                {formatiereBytes(stand.wert.index_db.wal_bytes, sprache)} /{" "}
                {formatiereBytes(stand.wert.index_db.shm_bytes, sprache)}
              </span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">
                {uebersetze(sprache, "Letzte Index-Zeit", "Last indexed")}
              </span>
              <span className="inspektor-metrik-wert">{stand.wert.index_db.letzte_index_zeit ?? "—"}</span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">
                {uebersetze(sprache, "KI-Aufrufe (gesamt / offen)", "AI calls (total / open)")}
              </span>
              <span className="inspektor-metrik-wert">
                {stand.wert.ki_aufrufe} / {stand.wert.ki_offen}
              </span>
            </div>
            <div className="inspektor-metrik">
              <span className="inspektor-metrik-name">
                {uebersetze(sprache, "Einblick-Hinweise", "Insight notices")}
              </span>
              <span className="inspektor-metrik-wert">{stand.wert.fehler_anzahl}</span>
            </div>
          </div>

          <div className="inspektor-block">
            <h3>{uebersetze(sprache, "Cache & Speicher", "Cache & storage")}</h3>
            <table className="inspektor-tabelle">
              <thead>
                <tr>
                  <th scope="col">{uebersetze(sprache, "Bereich", "Area")}</th>
                  <th scope="col">{uebersetze(sprache, "Größe", "Size")}</th>
                  <th scope="col">{uebersetze(sprache, "Dateien", "Files")}</th>
                </tr>
              </thead>
              <tbody>
                {stand.wert.speicher.map((s) => (
                  <tr key={s.bereich}>
                    <td className="inspektor-mono">{s.bereich}</td>
                    <td>{formatiereBytes(s.bytes, sprache)}</td>
                    <td>{s.gekappt ? `${s.dateien}+` : s.dateien}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="inspektor-block">
            <h3>{uebersetze(sprache, "Tabellen & Logs", "Tables & logs")}</h3>
            <div className="inspektor-scroll">
              <table className="inspektor-tabelle">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">{uebersetze(sprache, "Bereich", "Area")}</th>
                    <th scope="col">{uebersetze(sprache, "Einträge", "Entries")}</th>
                    <th scope="col">{uebersetze(sprache, "Unlesbar", "Unreadable")}</th>
                    <th scope="col">{uebersetze(sprache, "Zuletzt", "Last updated")}</th>
                  </tr>
                </thead>
                <tbody>
                  {stand.wert.tabellen.map((t) => (
                    <tr key={`${t.bereich}-${t.name}`}>
                      <td className="inspektor-mono">{t.name}</td>
                      <td>
                        {t.bereich === "objekte" ? uebersetze(sprache, "Objekte", "Objects") : "Log"}
                      </td>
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
  const [sprache] = useAppSprache();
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
          setMeldung(
            uebersetze(
              sprache,
              "Anonymisiertes Paket erzeugt und in die Zwischenablage kopiert.",
              "Anonymized bundle created and copied to clipboard.",
            ),
          );
        } catch {
          setMeldung(
            uebersetze(
              sprache,
              "Anonymisiertes Paket erzeugt. Kopieren ging nicht, nimm „Als JSON speichern“.",
              'Anonymized bundle created. Copying failed; use "Save as JSON".',
            ),
          );
        }
      } else {
        setMeldung(uebersetze(sprache, "Anonymisiertes Paket erzeugt.", "Anonymized bundle created."));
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
        {uebersetze(
          sprache,
          "Enthält App-Version, anonymisierten Live-Trace-Auszug und schreibgeschützte DB-/Speicher-Kennzahlen — keine API-Schlüssel, Tokens, Benutzerpfade oder private Lerntexte.",
          "Includes app version, anonymized live trace excerpt, and read-only DB/storage metrics — no API keys, tokens, user paths, or private learning text.",
        )}
      </p>
      <div className="inspektor-werkzeuge">
        <button type="button" className="primaer" disabled={laeuft} onClick={() => void erzeugen(true)}>
          {laeuft
            ? uebersetze(sprache, "Erzeugt …", "Creating …")
            : uebersetze(sprache, "Paket erzeugen & kopieren", "Create & copy bundle")}
        </button>
        <button type="button" disabled={!json} onClick={herunterladen}>
          {uebersetze(sprache, "Als JSON speichern", "Save as JSON")}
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
  const [sprache] = useAppSprache();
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
      <div
        className="reiter inspektor-reiter"
        role="tablist"
        aria-label={uebersetze(sprache, "Entwickler-Inspektor", "Developer inspector")}
        onKeyDown={onTabKey}
      >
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
            {uebersetze(sprache, t.de, t.en)}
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
