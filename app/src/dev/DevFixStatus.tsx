import { useState } from "react";

export interface DevFixEintrag {
  id: string;
  kurz: string;
  titel: string;
  stand: "drin" | "laeuft";
  hinweis?: string;
}

export const DEV_FIX_STAND = "v0.8.34-dev (c6c977b)";

export const DEV_FIX_LISTE: readonly DevFixEintrag[] = [
  {
    id: "fix-ue1806",
    kurz: "#383",
    titel: "Übung & Lektion in neuer Ansicht (StrukturArbeitsflaeche)",
    stand: "drin",
  },
  {
    id: "fix-ms1803",
    kurz: "#381",
    titel: "Messen: echte Fachfragen (MC + Feynman)",
    stand: "drin",
  },
  {
    id: "fix-design380",
    kurz: "#380",
    titel: "Design-System, Fokus-Pause (2 min + Pflanze) & Cortex-Kopf",
    stand: "drin",
  },
  {
    id: "fix-ui-live",
    kurz: "UI",
    titel: "Startkarte einzeilig & Punkte-Leiste schmal ohne Pfeile",
    stand: "drin",
  },
  {
    id: "fix-rekorder",
    kurz: "DEV",
    titel: "Sitzungsrekorder: REC, Live-Pegel & Auto-Pause",
    stand: "drin",
  },
  {
    id: "offen-fb1807",
    kurz: "#384",
    titel: "4 App-Feedbacks (Übung gen., Wochenplan, Dateien, Overlay)",
    stand: "laeuft",
    hinweis: "gemergt — kommt beim nächsten Reinziehen",
  },
  {
    id: "offen-1830",
    kurz: "Kacheln",
    titel: "Echte Tutor-Kacheln statt Optik-Demo + Probe + Tafel (1/3) + knapper Ton",
    stand: "laeuft",
    hinweis: "wartet auf Bau",
  },
  {
    id: "offen-1821",
    kurz: "Planer",
    titel: "4-Aufgaben-Abbruch („leer“), Vorab-Theorie & Dateien bleibt offen",
    stand: "laeuft",
    hinweis: "wartet auf Bau",
  },
  {
    id: "offen-1828",
    kurz: "Übung",
    titel: "Auto-Wechsel Blatt→Theorie, Prio-1-Notation, LaTeX-Aufgabe, Quellen abwählen",
    stand: "laeuft",
    hinweis: "wartet auf Bau",
  },
  {
    id: "offen-1829",
    kurz: "MC",
    titel: "MC-Engine: Mischen im Code + „War geraten / Unsicher“",
    stand: "laeuft",
    hinweis: "wartet auf Bau",
  },
];

const ABGEHAKT_KEY = "dev.fixStatus.abgehakt";

function ladeAbgehakt(): Set<string> {
  try {
    const roh = window.localStorage.getItem(ABGEHAKT_KEY);
    if (!roh) return new Set();
    const arr = JSON.parse(roh);
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === "string")) : new Set();
  } catch {
    return new Set();
  }
}

function speichereAbgehakt(ids: Set<string>) {
  try {
    window.localStorage.setItem(ABGEHAKT_KEY, JSON.stringify(Array.from(ids)));
  } catch {
    // Ignore storage errors in restricted contexts.
  }
}

/**
 * Compact DEV-only live tracker in the orange sidebar showing which fixes are already
 * pulled into the running app (checkable) vs. still building / pending merge.
 */
export function DevFixStatus() {
  const [abgehakt, setAbgehakt] = useState<Set<string>>(ladeAbgehakt);
  const [offen, setOffen] = useState(true);

  const drin = DEV_FIX_LISTE.filter((f) => f.stand === "drin");
  const laeuft = DEV_FIX_LISTE.filter((f) => f.stand === "laeuft");
  const erledigtAnzahl = drin.filter((f) => abgehakt.has(f.id)).length;

  function umschalten(id: string) {
    setAbgehakt((alt) => {
      const neu = new Set(alt);
      if (neu.has(id)) neu.delete(id);
      else neu.add(id);
      speichereAbgehakt(neu);
      return neu;
    });
  }

  return (
    <div className="dev-fix-status" role="region" aria-label="Fix-Status">
      <button
        type="button"
        className="dev-fix-kopf"
        aria-expanded={offen}
        onClick={() => setOffen((v) => !v)}
      >
        <span className="dev-fix-titel">
          {offen ? "▾" : "▸"} Fixes · {DEV_FIX_STAND}
        </span>
        <span className="dev-fix-zaehler">
          {erledigtAnzahl}/{drin.length} ✓ · {laeuft.length} ⏳
        </span>
      </button>

      {offen && (
        <div className="dev-fix-koerper">
          <div className="dev-fix-block">
            <span className="dev-fix-untertitel">✅ Drin — zum Prüfen &amp; Abhaken</span>
            <ul className="dev-fix-liste">
              {drin.map((f) => {
                const hak = abgehakt.has(f.id);
                return (
                  <li key={f.id} className={`dev-fix-punkt${hak ? " abgehakt" : ""}`}>
                    <label className="dev-fix-label">
                      <input
                        type="checkbox"
                        checked={hak}
                        onChange={() => umschalten(f.id)}
                      />
                      <span className="dev-fix-tag">{f.kurz}</span>
                      <span className="dev-fix-text">{f.titel}</span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="dev-fix-block">
            <span className="dev-fix-untertitel">⏳ Läuft noch (kommt beim nächsten Pull)</span>
            <ul className="dev-fix-liste">
              {laeuft.map((f) => (
                <li key={f.id} className="dev-fix-punkt laeuft">
                  <span className="dev-fix-tag">{f.kurz}</span>
                  <span className="dev-fix-text">
                    {f.titel}
                    {f.hinweis ? <em className="dev-fix-hinweis"> ({f.hinweis})</em> : null}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
    </div>
  );
}
