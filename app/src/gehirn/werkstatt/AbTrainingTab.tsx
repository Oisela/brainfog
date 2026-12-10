import { useMemo, useState } from "react";
import {
  AB_INDIVIDUELL_FAELLE,
  holeOderGeneriereAdminFall,
  VORLAGEN_KATALOG,
  type DeltaBaustein,
  type Modus,
} from "./daten";
import { KachelSkizze } from "./KachelSkizze";

const CONFIDENCE_SCHWELLE = 75;
const MAX_RUNDEN = 3;

export function AbTrainingTab({
  startModus,
  fokusVorlage,
  kalibriertKeys,
  onAdminAbgeschlossen,
  onIndividuellAbgeschlossen,
}: {
  startModus: "admin" | "individuell";
  fokusVorlage: string | null;
  kalibriertKeys: ReadonlySet<string>;
  onAdminAbgeschlossen: (info: {
    vorlageKey: string;
    titel: string;
    confidence: number;
    runde: number;
    codeFixNoetig: boolean;
    feedback: string;
  }) => void;
  onIndividuellAbgeschlossen: (
    regel: Omit<DeltaBaustein, "id" | "hilfreich" | "geschadet" | "erstellt">,
    confidence: number,
    feedback: string,
  ) => void;
}) {
  const [modus, setModus] = useState<"admin" | "individuell">(startModus);
  const [adminVorlageKey, setAdminVorlageKey] = useState<string>(fokusVorlage ?? "geometrie-schnitt");
  const [adminRunde, setAdminRunde] = useState(0);
  const [adminWahl, setAdminWahl] = useState<string | null>(null);
  const [adminConf, setAdminConf] = useState(80);
  const [adminFeedback, setAdminFeedback] = useState("");
  const [adminStatus, setAdminStatus] = useState<string | null>(null);

  const [indRunde, setIndRunde] = useState(0);
  const [indWahl, setIndWahl] = useState<"A" | "B" | null>(null);
  const [indConf, setIndConf] = useState(85);
  const [indFeedback, setIndFeedback] = useState("");
  const [indStatus, setIndStatus] = useState<string | null>(null);
  const [spieltId, setSpieltId] = useState<string | null>(null);
  const [diktatAktiv, setDiktatAktiv] = useState(false);

  const gewaehlteVorlage = useMemo(
    () => VORLAGEN_KATALOG.find((v) => v.key === adminVorlageKey) ?? VORLAGEN_KATALOG[0],
    [adminVorlageKey],
  );
  const adminFall = useMemo(() => holeOderGeneriereAdminFall(gewaehlteVorlage), [gewaehlteVorlage]);
  const adminVarianten = adminFall.runden[Math.min(adminRunde, adminFall.runden.length - 1)];

  const kalibriertGesamt = VORLAGEN_KATALOG.filter((v) => v.adminKalibriert || kalibriertKeys.has(v.key)).length;
  const kalibriertPct = Math.round((kalibriertGesamt / VORLAGEN_KATALOG.length) * 100);

  const indFall = AB_INDIVIDUELL_FAELLE[0];
  const indPaar = indFall.runden[Math.min(indRunde, indFall.runden.length - 1)];

  function wechselAdminVorlage(key: string) {
    setAdminVorlageKey(key);
    setAdminRunde(0);
    setAdminWahl(null);
    setAdminConf(80);
    setAdminFeedback("");
    setAdminStatus(null);
  }

  function adminAbsenden() {
    if (!adminWahl) return;
    const gewaehlt = adminVarianten.find((v) => v.id === adminWahl);
    const rundeNr = adminRunde + 1;

    if (adminConf < CONFIDENCE_SCHWELLE) {
      if (rundeNr < Math.min(MAX_RUNDEN, adminFall.runden.length)) {
        setAdminRunde(adminRunde + 1);
        setAdminWahl(null);
        setAdminStatus(
          `Confidence ${adminConf} % (< ${CONFIDENCE_SCHWELLE} %) → Runde ${rundeNr + 1}/${MAX_RUNDEN}: Gewinner „${gewaehlt?.titel}“ wird mit deinem Feedback direkt in der App nachgeschärft.`,
        );
        return;
      }
      onAdminAbgeschlossen({
        vorlageKey: adminFall.vorlageKey,
        titel: adminFall.titel,
        confidence: adminConf,
        runde: rundeNr,
        codeFixNoetig: true,
        feedback: adminFeedback || "Confidence blieb unter 75 %.",
      });
      setAdminStatus(
        `Nach ${rundeNr} Runden weiterhin ${adminConf} % → Sicherheits-Limit greift: Als „Code-/Vorlagen-Fix nötig“ im Reflector-Log markiert (kein Endlos-Loop).`,
      );
      return;
    }

    onAdminAbgeschlossen({
      vorlageKey: adminFall.vorlageKey,
      titel: adminFall.titel,
      confidence: adminConf,
      runde: rundeNr,
      codeFixNoetig: false,
      feedback: adminFeedback || `Gewinner: ${gewaehlt?.titel}`,
    });
    setAdminStatus(
      `✓ Standard kalibriert (${adminConf} % Confidence in Runde ${rundeNr}): „${gewaehlt?.titel}“ in Standard-Katalog & Reflector-Log übernommen!`,
    );
  }

  function indAbsenden() {
    if (!indWahl) return;
    const rundeNr = indRunde + 1;
    if (indConf < CONFIDENCE_SCHWELLE && indRunde + 1 < indFall.runden.length) {
      setIndRunde(indRunde + 1);
      setIndWahl(null);
      setIndStatus(
        `Confidence ${indConf} % (< ${CONFIDENCE_SCHWELLE} %) → Runde ${rundeNr + 1}: Variante ${indWahl} wird als Basis genommen und feiner angepasst.`,
      );
      return;
    }
    const vorlage = indWahl === "A" ? indFall.regelBeiA : indFall.regelBeiB;
    onIndividuellAbgeschlossen(
      {
        ebene: "persoenlich",
        modus: vorlage.modus as Modus,
        fach: vorlage.fach,
        modell: "alle",
        typ: "regel",
        titel: vorlage.titel,
        text: indFeedback.trim() ? `${vorlage.text} (Hinweis: ${indFeedback.trim()})` : vorlage.text,
        aktiv: true,
        quelle: `Individuelles A/B-Training (Variante ${indWahl}, ${indConf} % Confidence)`,
      },
      indConf,
      indFeedback,
    );
    setIndStatus(
      `✓ Persönlicher Cortex-Baustein angelegt: „${vorlage.titel}“ (überlebt App-Updates, ab sofort im Live-Assembler aktiv!).`,
    );
  }

  function simuliereDiktat(ziel: "admin" | "ind") {
    setDiktatAktiv(true);
    const beispiel =
      ziel === "admin"
        ? "Rechte Skizze ist viel klarer, aber den 90°-Winkel bitte noch stärker hervorheben."
        : "Erste Erklärung mit dem konkreten m=2 Beispiel hat bei mir sofort Klick gemacht.";
    if (ziel === "admin") setAdminFeedback((alt) => (alt ? `${alt} ${beispiel}` : beispiel));
    else setIndFeedback((alt) => (alt ? `${alt} ${beispiel}` : beispiel));
    setTimeout(() => setDiktatAktiv(false), 600);
  }

  return (
    <div className="cw-stapel">
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>A/B-Training direkt in der App (2 getrennte Modi)</h3>
            <p className="cw-klein cw-muted">
              Echte Kacheln &amp; Mini-Lektionen direkt in der App vergleichen statt abstrakte Prompts zu tippen — inkl.
              Confidence-Loop (unter {CONFIDENCE_SCHWELLE} % wird nachgeschärft, max. {MAX_RUNDEN} Runden).
            </p>
          </div>
          <div className="cw-tags" role="tablist" aria-label="A/B-Modus">
            <button
              type="button"
              role="tab"
              aria-selected={modus === "admin"}
              className={`cw-filter-chip${modus === "admin" ? " aktiv" : ""}`}
              onClick={() => setModus("admin")}
            >
              A · Allgemein (Admin / Standard → Repo)
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={modus === "individuell"}
              className={`cw-filter-chip${modus === "individuell" ? " aktiv" : ""}`}
              onClick={() => setModus("individuell")}
            >
              B · Individuell (Nutzer / Stil → Vault)
            </button>
          </div>
        </div>
      </section>

      {modus === "admin" ? (
        <section className="cw-karte">
          <div className="cw-budget-karte">
            <div className="cw-zeile-abstand cw-klein">
              <span><strong>Standard-Katalog Kalibrierungs-Fortschritt (Admin-Modus)</strong></span>
              <strong>{kalibriertGesamt} / {VORLAGEN_KATALOG.length} Grundtypen ({kalibriertPct} %)</strong>
            </div>
            <div className="cw-budget-spur">
              <div className="cw-budget-fuellung" style={{ width: `${kalibriertPct}%` }} />
            </div>
          </div>

          <div className="cw-kopf">
            <div>
              <span className="cw-pille cw-pille-info">
                Admin-Standard · Runde {adminRunde + 1} / {MAX_RUNDEN} · Vorlage: {adminFall.vorlageKey}
              </span>
              <h3>{adminFall.titel}</h3>
              <p className="cw-klein">{adminFall.aufgabe}</p>
              <p className="cw-klein cw-muted">
                <strong>Prüfkriterium:</strong> {adminFall.kriterium}
              </p>
            </div>
            <label className="cw-feld">
              <span className="cw-klein cw-muted">Vorlage aus den {VORLAGEN_KATALOG.length} Grundtypen wählen</span>
              <select value={adminVorlageKey} onChange={(e) => wechselAdminVorlage(e.target.value)}>
                {VORLAGEN_KATALOG.map((v) => {
                  const ok = v.adminKalibriert || kalibriertKeys.has(v.key);
                  return (
                    <option key={v.key} value={v.key}>
                      {ok ? "✓" : "○"} {v.titel} ({v.key})
                    </option>
                  );
                })}
              </select>
            </label>
          </div>

          <div className={`cw-ab-grid cw-ab-${adminVarianten.length}`}>
            {adminVarianten.map((v) => (
              <button
                key={v.id}
                type="button"
                className={`cw-ab-karte${adminWahl === v.id ? " aktiv" : ""}`}
                onClick={() => setAdminWahl(v.id)}
              >
                <div className="cw-zeile-abstand">
                  <strong>{v.label}</strong>
                  {v.istSchlechtBeispiel && <span className="cw-pille cw-pille-warn">Typisches Problem</span>}
                </div>
                <KachelSkizze art={v.skizze} gross />
                <strong>{v.titel}</strong>
                <code className="cw-code-chip">{v.formel}</code>
                <span className="cw-klein cw-muted">{v.reglerHinweis}</span>
                <ul className="cw-liste">
                  {v.merkmale.map((m) => <li key={m}>{m}</li>)}
                </ul>
              </button>
            ))}
          </div>

          <div className="cw-ab-kontrolle">
            <label className="cw-feld">
              <span className="cw-klein">
                <strong>Confidence-Level für die gewählte Variante: {adminConf} %</strong>{" "}
                {adminConf < CONFIDENCE_SCHWELLE ? (
                  <span className="cw-text-warn">(unter {CONFIDENCE_SCHWELLE} % → nächste Nachbesserungs-Runde!)</span>
                ) : (
                  <span className="cw-text-ok">(≥ {CONFIDENCE_SCHWELLE} % → als Standard übernehmen)</span>
                )}
              </span>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={adminConf}
                onChange={(e) => setAdminConf(Number(e.target.value))}
              />
            </label>

            <div className="cw-feedback-zeile">
              <input
                type="text"
                value={adminFeedback}
                onChange={(e) => setAdminFeedback(e.target.value)}
                placeholder="Optionales Feedback (was war gut, was fehlt noch?) …"
              />
              <button type="button" className="cw-knopf" onClick={() => simuliereDiktat("admin")}>
                {diktatAktiv ? "🎙️ Hört zu …" : "🎙️ Diktieren"}
              </button>
              <button
                type="button"
                className="cw-knopf cw-knopf-primaer"
                disabled={!adminWahl}
                onClick={adminAbsenden}
              >
                {adminConf < CONFIDENCE_SCHWELLE ? "Nachbessern (Runde weiter)" : "Als Standard speichern"}
              </button>
            </div>

            {adminStatus && (
              <div className="cw-status-meldung" role="status">
                {adminStatus}
              </div>
            )}
          </div>
        </section>
      ) : (
        <section className="cw-karte">
          <div className="cw-kopf">
            <div>
              <span className="cw-pille cw-pille-ok">
                Individuelles A/B · Runde {indRunde + 1} / {indFall.runden.length} · landet im Vault (überlebt Updates)
              </span>
              <h3>{indFall.thema}</h3>
              <p className="cw-klein cw-text-warn">{indFall.ausloeser}</p>
              <p className="cw-klein">{indFall.frage}</p>
            </div>
          </div>

          <div className="cw-ab-grid cw-ab-2">
            {(["A", "B"] as const).map((buchstabe, i) => {
              const v = indPaar[i];
              const spielt = spieltId === v.id;
              return (
                <div key={v.id} className={`cw-ab-karte cw-ab-karte-div${indWahl === buchstabe ? " aktiv" : ""}`}>
                  <div className="cw-zeile-abstand">
                    <strong>{v.label}</strong>
                    <button
                      type="button"
                      className="cw-mini-knopf"
                      onClick={() => setSpieltId(spielt ? null : v.id)}
                    >
                      {spielt ? "⏸ Pause" : "▶ Stimme + Schritte abspielen"}
                    </button>
                  </div>
                  <KachelSkizze art={v.skizze} gross />
                  <strong>{v.titel}</strong>
                  <code className="cw-code-chip">{v.formel}</code>
                  {v.sprecherSatz && (
                    <blockquote className={`cw-sprecher${spielt ? " aktiv" : ""}`}>
                      „{v.sprecherSatz}“
                    </blockquote>
                  )}
                  {v.schrittLabels && (
                    <div className="cw-tags">
                      {v.schrittLabels.map((s) => (
                        <span key={s} className="cw-pille cw-pille-neutral">{s}</span>
                      ))}
                    </div>
                  )}
                  <ul className="cw-liste">
                    {v.merkmale.map((m) => <li key={m}>{m}</li>)}
                  </ul>
                  <button
                    type="button"
                    className={`cw-knopf${indWahl === buchstabe ? " cw-knopf-primaer" : ""}`}
                    onClick={() => setIndWahl(buchstabe)}
                  >
                    {indWahl === buchstabe ? `✓ Variante ${buchstabe} gewählt` : `Variante ${buchstabe} hat mir mehr geholfen`}
                  </button>
                </div>
              );
            })}
          </div>

          <div className="cw-ab-kontrolle">
            <label className="cw-feld">
              <span className="cw-klein">
                <strong>Wie sicher hast du es damit verstanden? (Confidence): {indConf} %</strong>{" "}
                {indConf < CONFIDENCE_SCHWELLE ? (
                  <span className="cw-text-warn">(zu unsicher → Tutor probiert eine verfeinerte Mini-Lektion!)</span>
                ) : (
                  <span className="cw-text-ok">(passt → als persönlichen Cortex-Baustein merken)</span>
                )}
              </span>
              <input
                type="range"
                min={10}
                max={100}
                step={5}
                value={indConf}
                onChange={(e) => setIndConf(Number(e.target.value))}
              />
            </label>

            <div className="cw-feedback-zeile">
              <input
                type="text"
                value={indFeedback}
                onChange={(e) => setIndFeedback(e.target.value)}
                placeholder="Optional: Warum war diese Erklärung für dich besser? …"
              />
              <button type="button" className="cw-knopf" onClick={() => simuliereDiktat("ind")}>
                {diktatAktiv ? "🎙️ Hört zu …" : "🎙️ Diktieren"}
              </button>
              <button
                type="button"
                className="cw-knopf cw-knopf-primaer"
                disabled={!indWahl}
                onClick={indAbsenden}
              >
                {indConf < CONFIDENCE_SCHWELLE && indRunde + 1 < indFall.runden.length
                  ? "Verfeinerte Runde zeigen"
                  : "In meinen Cortex speichern"}
              </button>
            </div>

            {indStatus && (
              <div className="cw-status-meldung" role="status">
                {indStatus}
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
