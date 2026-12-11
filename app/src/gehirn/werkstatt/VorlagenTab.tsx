import { useMemo, useState } from "react";
import { routeTop3Vorlagen, VORLAGEN_KATALOG, type VorlageGrundtyp } from "./daten";
import { EchteKachelVorschau } from "./EchteKachelVorschau";
import { KachelSkizze } from "./KachelSkizze";
import { renderVorlagenKachelA } from "./kacheln/VorlagenKachelnA";
import { renderVorlagenKachelB } from "./kacheln/VorlagenKachelnB";
import { renderVorlagenKachelErweitert } from "./kacheln/VorlagenKachelnErweitert";
import { eindeutigerVorlagenKey, speichereNeueVorlage, vorlageWunschZuGrundtyp } from "./kalibrierungStore";
import { geruestFuer } from "./vorlagenGeruest";

export function VorlagenTab({
  katalog,
  kalibriertKeys,
  onStarteAdminAb,
  onNeueVorlage,
}: {
  katalog: readonly VorlageGrundtyp[];
  kalibriertKeys: ReadonlySet<string>;
  onStarteAdminAb: (vorlageKey: string) => void;
  onNeueVorlage?: (vorlage: VorlageGrundtyp) => void;
}) {
  const [suchtext, setSuchtext] = useState("Konturintegral Polstelle komplexe Ebene Residuum");
  const [typKategorie, setTypKategorie] = useState<"alle" | "tafeln" | "3d" | "abfragen" | "struktur">("alle");
  const [sortierung, setSortierung] = useState<"standard" | "offen" | "az">("standard");
  const [gruppe, setGruppe] = useState<string>("alle");
  const [detailKey, setDetailKey] = useState<string>(katalog[0]?.key ?? "");
  const [probeWert, setProbeWert] = useState<number>(50);
  const [neuOffen, setNeuOffen] = useState(false);
  const [neuTitel, setNeuTitel] = useState("");
  const [neuGruppe, setNeuGruppe] = useState<VorlageGrundtyp["gruppe"]>("3D & Simulation");
  const [neuUntertypen, setNeuUntertypen] = useState("");
  const [neuBeschreibung, setNeuBeschreibung] = useState("");
  const [eigeneVorlagen, setEigeneVorlagen] = useState<VorlageGrundtyp[]>([]);
  const [neuStatus, setNeuStatus] = useState<string | null>(null);

  const gesamtKatalog = useMemo(() => {
    const bekannt = new Set(katalog.map((v) => v.key));
    return [...katalog, ...eigeneVorlagen.filter((v) => !bekannt.has(v.key))];
  }, [katalog, eigeneVorlagen]);
  const gruppen = useMemo(() => Array.from(new Set(gesamtKatalog.map((v) => v.gruppe))), [gesamtKatalog]);
  const top3 = useMemo(() => (suchtext.trim() ? routeTop3Vorlagen(suchtext, gesamtKatalog) : []), [suchtext, gesamtKatalog]);
  const top3Keys = useMemo(() => new Set(top3.map((t) => t.vorlage.key)), [top3]);
  const passtKategorie = (v: VorlageGrundtyp) => {
    if (typKategorie === "alle") return true;
    if (typKategorie === "3d") return v.gruppe === "3D & Simulation" || v.key === "3d-feld";
    if (typKategorie === "abfragen") return v.gruppe === "Abfrage & Überprüfen";
    if (typKategorie === "struktur") return v.gruppe === "Herleitung & Struktur";
    return v.gruppe !== "Abfrage & Überprüfen" && v.gruppe !== "3D & Simulation" && v.gruppe !== "Herleitung & Struktur";
  };
  const gefiltert = useMemo(() => {
    const basis = gesamtKatalog.filter((v) => passtKategorie(v) && (gruppe === "alle" || v.gruppe === gruppe));
    if (sortierung === "az") return [...basis].sort((a, b) => a.titel.localeCompare(b.titel, "de"));
    if (sortierung === "offen") {
      return [...basis].sort((a, b) => {
        const aOk = a.adminKalibriert || kalibriertKeys.has(a.key) ? 1 : 0;
        const bOk = b.adminKalibriert || kalibriertKeys.has(b.key) ? 1 : 0;
        return aOk - bOk;
      });
    }
    return basis;
  }, [gesamtKatalog, typKategorie, gruppe, sortierung, kalibriertKeys]);
  const detail = gesamtKatalog.find((v) => v.key === detailKey) ?? gesamtKatalog[0];

  const kalibriertGesamt = gesamtKatalog.filter((v) => v.adminKalibriert || kalibriertKeys.has(v.key)).length;

  async function speichereNeuenTyp() {
    const sauberTitel = neuTitel.trim();
    if (!sauberTitel) return;
    const belegteKeys = new Set([
      ...VORLAGEN_KATALOG.map((v) => v.key),
      ...gesamtKatalog.map((v) => v.key),
    ]);
    const key = eindeutigerVorlagenKey(sauberTitel, belegteKeys);
    const unter = neuUntertypen
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const wunsch = {
      key,
      titel: sauberTitel,
      gruppe: neuGruppe,
      untertypen: unter,
      beschreibung: neuBeschreibung.trim(),
      erstelltAm: new Date().toISOString(),
    };
    const eintrag = vorlageWunschZuGrundtyp(wunsch);
    setEigeneVorlagen((prev) => [...prev.filter((v) => v.key !== eintrag.key), eintrag]);
    onNeueVorlage?.(eintrag);
    setDetailKey(eintrag.key);
    const res = await speichereNeueVorlage(wunsch);
    setNeuTitel("");
    setNeuUntertypen("");
    setNeuBeschreibung("");
    setNeuOffen(false);
    setNeuStatus(
      res.repoGespeichert
        ? `✓ „${eintrag.titel}“ direkt in cortex/g2-kalibrierung.json gespeichert!`
        : `✓ „${eintrag.titel}“ lokal im Katalog angelegt.`,
    );
  }

  return (
    <div className="cw-stapel">
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Wachsender Vorlagen-Katalog: {gesamtKatalog.length} Grundtypen + Untertypen (O(1) Code-Router → Top 3)</h3>
            <p className="cw-klein cw-muted">
              Stabile Parent-Engines + beliebig wachsende Untertypen (z. B. 3D Bloch-/Poincaré-Kugel, Abfrage-Kacheln
              wie Sortieren, Regler-Abgleich &amp; Fehler-Finden). Der Code-Router schickt dem Tutor immer nur die Top 3
              (&lt; 3.000 Token — wächst ohne Prompt-Bloat).
            </p>
          </div>
          <div className="cw-aktionen">
            <span className="cw-pille cw-pille-ok">
              Kalibriert: {kalibriertGesamt} / {gesamtKatalog.length}
            </span>
            <button
              type="button"
              className="cw-knopf cw-knopf-primaer"
              onClick={() => setNeuOffen((v) => !v)}
            >
              {neuOffen ? "Abbrechen" : "+ Neue Vorlage / Untertyp"}
            </button>
          </div>
        </div>

        {neuStatus && (
          <div className="cw-subkarte cw-subkarte-fokus">
            <span className="cw-klein">{neuStatus}</span>
          </div>
        )}

        {neuOffen && (
          <div className="cw-subkarte">
            <strong className="cw-klein">Neue Vorlage / Untertyp direkt ins Repo (cortex/g2-kalibrierung.json)</strong>
            <div className="cw-spalten-2">
              <label className="cw-feld">
                <span className="cw-klein cw-muted">Name (z. B. Feynman-Diagramm, Molekül-3D, Bilanz-Waage)</span>
                <input
                  type="text"
                  value={neuTitel}
                  onChange={(e) => setNeuTitel(e.target.value)}
                  placeholder="z. B. 3D-Molekül & Orbitale"
                />
              </label>
              <label className="cw-feld">
                <span className="cw-klein cw-muted">Übergeordnete Gruppe</span>
                <select
                  value={neuGruppe}
                  onChange={(e) => setNeuGruppe(e.target.value as VorlageGrundtyp["gruppe"])}
                >
                  {gruppen.map((g) => (
                    <option key={g} value={g}>{g}</option>
                  ))}
                </select>
              </label>
            </div>
            <label className="cw-feld">
              <span className="cw-klein cw-muted">Untertypen (kommagetrennt, z. B. s/p/d-Orbital, Hybridisierung)</span>
              <input
                type="text"
                value={neuUntertypen}
                onChange={(e) => setNeuUntertypen(e.target.value)}
                placeholder="Untertyp 1, Untertyp 2 …"
              />
            </label>
            <label className="cw-feld">
              <span className="cw-klein cw-muted">Was soll die Kachel zeigen / abfragen?</span>
              <input
                type="text"
                value={neuBeschreibung}
                onChange={(e) => setNeuBeschreibung(e.target.value)}
                placeholder="Kurzbeschreibung für den Builder & Code-Router …"
              />
            </label>
            <div className="cw-aktionen">
              <button
                type="button"
                className="cw-knopf cw-knopf-primaer"
                disabled={!neuTitel.trim()}
                onClick={() => void speichereNeuenTyp()}
              >
                In Repo-Katalog aufnehmen
              </button>
            </div>
          </div>
        )}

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

        {/* Haupt-Typ-Filter (Tafeln · 3D · Abfragen · Struktur/Feedback) + Sortierung */}
        <div className="cw-zeile-abstand">
          <div className="cw-tags" role="group" aria-label="Vorlagen-Art">
            {(
              [
                ["alle", "Alle Arten"],
                ["tafeln", "Erklär-Tafeln"],
                ["3d", "3D & Simulation"],
                ["abfragen", "Abfragen & Checks"],
                ["struktur", "Struktur & Feedback"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                className={`cw-filter-chip${typKategorie === id ? " aktiv" : ""}`}
                onClick={() => {
                  setTypKategorie(id);
                  setGruppe("alle");
                }}
              >
                {label}
              </button>
            ))}
          </div>
          <label className="cw-tags">
            <span className="cw-klein cw-muted">Sortieren:</span>
            <select
              aria-label="Vorlagen sortieren"
              value={sortierung}
              onChange={(e) => setSortierung(e.target.value as "standard" | "offen" | "az")}
            >
              <option value="standard">Standard</option>
              <option value="offen">Offen zuerst</option>
              <option value="az">A–Z</option>
            </select>
          </label>
        </div>

        {/* Gruppen-Filter */}
        <div className="cw-tags" role="group" aria-label="Vorlagen-Gruppen">
          <button
            type="button"
            className={`cw-filter-chip${gruppe === "alle" ? " aktiv" : ""}`}
            onClick={() => setGruppe("alle")}
          >
            Alle ({gesamtKatalog.length})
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
              {detail.key === "geometrie-schnitt" ? (
                <EchteKachelVorschau typ="brewster" />
              ) : detail.key === "funktion-regler" ? (
                <EchteKachelVorschau typ="funktion" />
              ) : (
                (renderVorlagenKachelA(detail.key, "B", probeWert) ??
                  renderVorlagenKachelB(detail.key, "B", probeWert, {
                    thema: detail.key === "herleitung-fluss" ? "brewster" : undefined,
                  }) ??
                  renderVorlagenKachelErweitert(detail.key, "B", probeWert) ?? (
                    <>
                      <KachelSkizze art={detail.skizze} gross parameter={probeWert} />
                      {detail.reglerMax > 0 && (
                        <label className="cw-feld cw-regler-probe">
                          <span className="cw-klein cw-muted">
                            Live-Regler-Probe (PhET-Prinzip · max. {detail.reglerMax} Regler):{" "}
                            <strong>{probeWert} %</strong>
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
                    </>
                  ))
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
              {detail.untertypen && detail.untertypen.length > 0 && (
                <div className="cw-tags">
                  <span className="cw-klein cw-muted">Untertypen:</span>
                  {detail.untertypen.map((u) => (
                    <span key={u} className="cw-pille cw-pille-ok">{u}</span>
                  ))}
                </div>
              )}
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
              <div className="cw-subkarte" aria-label="Erklär-Ablauf für den Tutor">
                <h4>Erklär-Ablauf für den Tutor</h4>
                <ol className="cw-liste">
                  {geruestFuer(detail.key).schritte.map((schritt) => (
                    <li key={schritt.wo}>
                      <strong>{schritt.wo}:</strong> {schritt.tun}
                    </li>
                  ))}
                </ol>
                <p className="cw-klein">
                  <strong>Nie überspringen:</strong> {geruestFuer(detail.key).nieUeberspringen}
                </p>
                <p className="cw-klein">
                  <strong>Kontrollfrage:</strong> {geruestFuer(detail.key).kontrollfrage}
                </p>
              </div>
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
