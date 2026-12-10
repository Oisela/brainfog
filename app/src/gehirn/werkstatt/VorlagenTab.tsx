import { useMemo, useState } from "react";
import { routeTop3Vorlagen, type VorlageGrundtyp } from "./daten";
import { KachelSkizze } from "./KachelSkizze";

export function VorlagenTab({
  katalog,
  kalibriertKeys,
  onStarteAdminAb,
}: {
  katalog: readonly VorlageGrundtyp[];
  kalibriertKeys: ReadonlySet<string>;
  onStarteAdminAb: (vorlageKey: string) => void;
}) {
  const [suchtext, setSuchtext] = useState("Konturintegral Polstelle komplexe Ebene Residuum");
  const [gruppe, setGruppe] = useState<string>("alle");
  const [detailKey, setDetailKey] = useState<string>(katalog[0]?.key ?? "");
  const [probeWert, setProbeWert] = useState<number>(50);

  const gruppen = useMemo(() => Array.from(new Set(katalog.map((v) => v.gruppe))), [katalog]);
  const top3 = useMemo(() => (suchtext.trim() ? routeTop3Vorlagen(suchtext, katalog) : []), [suchtext, katalog]);
  const top3Keys = useMemo(() => new Set(top3.map((t) => t.vorlage.key)), [top3]);
  const gefiltert = katalog.filter((v) => gruppe === "alle" || v.gruppe === gruppe);
  const detail = katalog.find((v) => v.key === detailKey) ?? katalog[0];

  const kalibriertGesamt = katalog.filter((v) => v.adminKalibriert || kalibriertKeys.has(v.key)).length;

  return (
    <div className="cw-stapel">
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Vorlagen-Katalog: {katalog.length} kognitive Grundmuster (Code-Router → Top 3)</h3>
            <p className="cw-klein cw-muted">
              Statt 100 fachspezifische Sonderfälle zu sammeln, decken {katalog.length} scharf getrennte visuelle Grundtypen
              fast alle Uni-Vorlesungen ab (Mayer · Ainsworth DeFT · PhET).
            </p>
          </div>
          <span className="cw-pille cw-pille-ok">
            Admin-kalibriert: {kalibriertGesamt} / {katalog.length}
          </span>
        </div>

        {/* Live Top-3-Router-Test */}
        <div className="cw-router-test">
          <label className="cw-feld cw-feld-breit">
            <span className="cw-klein cw-muted">Top-3-Code-Router live testen (tippe, was der Tutor erklären soll):</span>
            <input
              type="text"
              value={suchtext}
              onChange={(e) => setSuchtext(e.target.value)}
              placeholder="z. B. Brewster-Winkel, Potentialtopf, Eigenvektoren, Volumenelement …"
            />
          </label>
          {top3.length > 0 && (
            <div className="cw-tags">
              <span className="cw-klein cw-muted">App liefert dem Tutor nur diese Top 3:</span>
              {top3.map((r, i) => (
                <button
                  key={r.vorlage.key}
                  type="button"
                  className="cw-pille cw-pille-info cw-klick-pille"
                  onClick={() => setDetailKey(r.vorlage.key)}
                >
                  #{i + 1} {r.vorlage.titel} (Score {r.score})
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Gruppen-Filter */}
        <div className="cw-tags" role="group" aria-label="Vorlagen-Gruppen">
          <button
            type="button"
            className={`cw-filter-chip${gruppe === "alle" ? " aktiv" : ""}`}
            onClick={() => setGruppe("alle")}
          >
            Alle ({katalog.length})
          </button>
          {gruppen.map((g) => (
            <button
              key={g}
              type="button"
              className={`cw-filter-chip${gruppe === g ? " aktiv" : ""}`}
              onClick={() => setGruppe(g)}
            >
              {g}
            </button>
          ))}
        </div>
      </section>

      {/* Detail-Inspector der gewählten Vorlage mit Live-Regler */}
      {detail && (
        <section className="cw-karte cw-vorlage-detail">
          <div className="cw-spalten-2">
            <div className="cw-stapel-eng">
              <KachelSkizze art={detail.skizze} gross parameter={probeWert} />
              {detail.reglerMax > 0 && (
                <label className="cw-feld cw-regler-probe">
                  <span className="cw-klein cw-muted">
                    Live-Regler-Probe (PhET-Prinzip · max. {detail.reglerMax} Regler): <strong>{probeWert} %</strong>
                  </span>
                  <input
                    type="range"
                    min={0}
                    max={100}
                    value={probeWert}
                    onChange={(e) => setProbeWert(Number(e.target.value))}
                  />
                </label>
              )}
            </div>
            <div className="cw-stapel-eng">
              <div className="cw-zeile-abstand">
                <div>
                  <span className="cw-klein cw-muted">{detail.gruppe}</span>
                  <h3>
                    {detail.titel} <code>{detail.key}</code>
                  </h3>
                </div>
                <span
                  className={`cw-pille ${detail.adminKalibriert || kalibriertKeys.has(detail.key) ? "cw-pille-ok" : "cw-pille-warn"}`}
                >
                  {detail.adminKalibriert || kalibriertKeys.has(detail.key) ? "Standard kalibriert" : "Noch nicht kalibriert"}
                </span>
              </div>
              <p>{detail.wann}</p>
              <p className="cw-klein">
                <strong>DeFT-Kopplung:</strong> {detail.kopplung}
              </p>
              <p className="cw-klein">
                <strong>Max. Regler:</strong> {detail.reglerMax} · <strong>Probe bestanden:</strong> {detail.probeQuote} % ·{" "}
                <strong>Feedback gut:</strong> {detail.feedbackGut} %
              </p>
              <div className="cw-tags">
                {detail.prinzipien.map((p) => (
                  <span key={p} className="cw-pille cw-pille-info">{p}</span>
                ))}
              </div>
              <div className="cw-tags">
                {detail.stichwoerter.map((s) => (
                  <span key={s} className="cw-pille cw-pille-neutral">#{s}</span>
                ))}
              </div>
              <p className="cw-klein cw-muted">
                <strong>Beispiel-Auftrag:</strong> „{detail.beispielAuftrag}“
              </p>
              <div>
                <button type="button" className="cw-knopf cw-knopf-primaer" onClick={() => onStarteAdminAb(detail.key)}>
                  Im Admin-A/B-Training kalibrieren →
                </button>
              </div>
            </div>
          </div>
        </section>
      )}

      {/* Katalog-Raster */}
      <div className="cw-vorlagen-grid">
        {gefiltert.map((v) => {
          const istTop = top3Keys.has(v.key);
          const istKalibriert = v.adminKalibriert || kalibriertKeys.has(v.key);
          return (
            <button
              key={v.key}
              type="button"
              className={`cw-vorlage-karte${detail?.key === v.key ? " aktiv" : ""}${istTop ? " top-treffer" : ""}`}
              onClick={() => {
                setDetailKey(v.key);
                setProbeWert(50);
              }}
            >
              <div className="cw-zeile-abstand">
                <span className="cw-klein cw-muted">{v.gruppe}</span>
                {istTop && <span className="cw-pille cw-pille-info">Top 3</span>}
              </div>
              <KachelSkizze art={v.skizze} />
              <strong>{v.titel}</strong>
              <span className="cw-klein cw-muted">{v.wann}</span>
              <div className="cw-zeile-abstand cw-klein">
                <span>Probe {v.probeQuote}% · 👍 {v.feedbackGut}%</span>
                <span className={istKalibriert ? "cw-text-ok" : "cw-text-warn"}>
                  {istKalibriert ? "✓ kalibriert" : "○ offen"}
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
