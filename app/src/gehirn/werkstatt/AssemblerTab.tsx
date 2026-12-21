import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { modellwahlApi, type FreiModell, type FreiWahl } from "../../tutor/frei/modellwahl.platz";
import {
  baueMinitestAnfrage,
  demoVaultFallback,
  FALLBACK_MODELLE,
  ladeAssemblerVaultDaten,
  modellSchluessel,
  modellZuFamilie,
  MODUS_TEXT,
  REDEMENGE_TEXT,
  type AssemblerVaultDaten,
} from "./assemblerVault";
import {
  assembleCortexBriefing,
  baue5FragenCheck,
  BEISPIEL_WUENSCHE,
  type AssemblerAuftrag,
  type CortexThemaStand,
  type DeltaBaustein,
  type Modus,
  type RedemengeWahl,
  type VorlageGrundtyp,
} from "./daten";
import { EchteKachelVorschau, LiveKachelFrame } from "./EchteKachelVorschau";
import { KachelSkizze } from "./KachelSkizze";
import {
  erzeugeLiveAbVarianten,
  hatTauriBackend,
  waehleDecisionRouterVorlage,
  type LiveAbVariante,
} from "./kalibrierungStore";
import { renderVorlagenKachelA } from "./kacheln/VorlagenKachelnA";
import { renderVorlagenKachelB } from "./kacheln/VorlagenKachelnB";
import { renderVorlagenKachelErweitert } from "./kacheln/VorlagenKachelnErweitert";
import { geruestAlsText } from "./vorlagenGeruest";

const MODI: readonly { id: Exclude<Modus, "alle">; name: string }[] = [
  { id: "lektion", name: "Lektion" },
  { id: "uebung", name: "Übung" },
  { id: "vorlesung", name: "Vorlesung aufarbeiten" },
  { id: "zwischenfrage", name: "Zwischenfrage („hä?“)" },
];

const REDEMENGEN: readonly { id: RedemengeWahl; name: string }[] = [
  { id: "knapp", name: REDEMENGE_TEXT.knapp },
  { id: "normal", name: REDEMENGE_TEXT.normal },
  { id: "ausfuehrlich", name: REDEMENGE_TEXT.ausfuehrlich },
];

type MinitestErgebnis =
  | {
      art: "live";
      modell: string;
      kostenUsd: number;
      vorlageKey: string;
      zusammenfassung: string;
      kacheln: [LiveAbVariante, LiveAbVariante];
    }
  | {
      art: "lokal";
      modell: string;
      zusammenfassung: string;
      kacheln: { key: string; titel: string; kopplung: string; score: number }[];
    };

function renderLokaleKachel(key: string): ReactNode {
  if (key === "funktion-regler") return <EchteKachelVorschau typ="funktion" />;
  return (
    renderVorlagenKachelA(key, "B", 56) ??
    renderVorlagenKachelB(key, "B", 56, {
      thema: key === "herleitung-fluss" ? "residuum" : undefined,
    }) ??
    renderVorlagenKachelErweitert(key, "B", 56) ?? <EchteKachelVorschau typ="funktion" />
  );
}

export function AssemblerTab({
  auftrag,
  onAuftrag,
  bausteine,
  katalog,
  themen,
}: {
  auftrag: AssemblerAuftrag;
  onAuftrag: (neu: AssemblerAuftrag) => void;
  bausteine: readonly DeltaBaustein[];
  katalog: readonly VorlageGrundtyp[];
  themen: readonly CortexThemaStand[];
}) {
  const [vaultDaten, setVaultDaten] = useState<AssemblerVaultDaten>(() => demoVaultFallback(themen));
  const [freiWahl, setFreiWahl] = useState<FreiWahl | null>(null);
  const [minitestLaedt, setMinitestLaedt] = useState(false);
  const [minitestFehler, setMinitestFehler] = useState<string | null>(null);
  const [minitestErgebnis, setMinitestErgebnis] = useState<MinitestErgebnis | null>(null);

  const auftragRef = useRef(auftrag);
  auftragRef.current = auftrag;
  const onAuftragRef = useRef(onAuftrag);
  onAuftragRef.current = onAuftrag;

  useEffect(() => {
    let aktiv = true;
    void ladeAssemblerVaultDaten(themen).then((daten) => {
      if (!aktiv) return;
      setVaultDaten(daten);
      const akt = auftragRef.current;
      if (
        daten.quelle === "vault" &&
        daten.cortexe.length > 0 &&
        !daten.cortexe.some((c) => c.id === akt.themaId) &&
        akt.wunsch === BEISPIEL_WUENSCHE[akt.themaId]
      ) {
        const erster = daten.cortexe[0];
        onAuftragRef.current({
          ...akt,
          themaId: erster.id,
          skriptumDatei: daten.skripteJeCortex[erster.id]?.[0]?.pfad ?? "",
          wunsch: "",
        });
      }
    });
    void modellwahlApi.lies().then(
      (w) => {
        if (!aktiv || !w?.modelle?.length) return;
        setFreiWahl(w);
      },
      () => {},
    );
    return () => {
      aktiv = false;
    };
  }, [themen]);

  const aktiveThemen = vaultDaten.cortexe.length > 0 ? vaultDaten.cortexe : themen;
  const gewaehlterCortex = aktiveThemen.find((t) => t.id === auftrag.themaId) ?? aktiveThemen[0];

  const verfuegbareModelle: readonly FreiModell[] =
    freiWahl && freiWahl.modelle.length > 0 ? freiWahl.modelle : FALLBACK_MODELLE;

  const aktModell: FreiModell = useMemo(() => {
    if (auftrag.modellKey) {
      const exakt = verfuegbareModelle.find((m) => modellSchluessel(m) === auftrag.modellKey);
      if (exakt) return exakt;
    }
    const perFamilie = verfuegbareModelle.find((m) => modellZuFamilie(m.modell) === auftrag.modell);
    return perFamilie ?? freiWahl?.vorbereiten ?? freiWahl?.gewaehlt ?? verfuegbareModelle[0];
  }, [auftrag.modellKey, auftrag.modell, verfuegbareModelle, freiWahl]);

  const cortexSkripte = vaultDaten.skripteJeCortex[gewaehlterCortex.id] ?? [];
  const andereSkripte = useMemo(() => {
    const eigen = new Set(cortexSkripte.map((s) => s.pfad.toLowerCase()));
    return vaultDaten.alleSkripte.filter((s) => !eigen.has(s.pfad.toLowerCase()));
  }, [cortexSkripte, vaultDaten.alleSkripte]);

  const effektiverAuftrag = useMemo<AssemblerAuftrag>(
    () => ({
      ...auftrag,
      themaId: gewaehlterCortex.id,
      modell: modellZuFamilie(aktModell.modell),
      modellKey: modellSchluessel(aktModell),
      modellName: aktModell.name,
      redemenge: auftrag.redemenge ?? "normal",
    }),
    [auftrag, gewaehlterCortex.id, aktModell],
  );

  const briefing = useMemo(
    () => assembleCortexBriefing(effektiverAuftrag, bausteine, katalog, aktiveThemen),
    [effektiverAuftrag, bausteine, katalog, aktiveThemen],
  );
  const denkSchritte = useMemo(
    () => baue5FragenCheck(briefing, effektiverAuftrag.modus),
    [briefing, effektiverAuftrag.modus],
  );

  const aktRedemenge: RedemengeWahl = effektiverAuftrag.redemenge ?? "normal";
  const skriptLabel = effektiverAuftrag.skriptumDatei?.trim() || "Kein Skriptum (frei)";
  const minitestZusammenfassung = `${briefing.thema.fachName} · ${briefing.thema.titel} · ${MODUS_TEXT[effektiverAuftrag.modus]} · ${REDEMENGE_TEXT[aktRedemenge]}${effektiverAuftrag.skriptumDatei ? ` · ${effektiverAuftrag.skriptumDatei}` : ""}`;

  function renderLokaleVorschau() {
    setMinitestFehler(null);
    setMinitestErgebnis({
      art: "lokal",
      modell: aktModell.name,
      zusammenfassung: minitestZusammenfassung,
      kacheln: briefing.top3.slice(0, 2).map((r) => ({
        key: r.vorlage.key,
        titel: r.vorlage.titel,
        kopplung: r.vorlage.kopplung,
        score: r.score,
      })),
    });
  }

  async function starteMinitest() {
    setMinitestFehler(null);
    if (!hatTauriBackend()) {
      renderLokaleVorschau();
      return;
    }

    setMinitestLaedt(true);
    try {
      const routerAnfrage =
        [effektiverAuftrag.freiesThema?.trim(), effektiverAuftrag.wunsch.trim()]
          .filter(Boolean)
          .join(" ") || `${briefing.thema.titel} ${briefing.thema.fachName}`;
      const routerWahl = await waehleDecisionRouterVorlage(routerAnfrage);
      const routerVorlage =
        routerWahl &&
        routerWahl.vorlage !== "neutral" &&
        Number.isFinite(routerWahl.konfidenz) &&
        routerWahl.konfidenz >= 0.7
          ? katalog.find((v) => v.key === routerWahl.vorlage)
          : undefined;
      const effektivesBriefing = routerVorlage
        ? {
            ...briefing,
            top3: [
              {
                vorlage: routerVorlage,
                score: Math.round(routerWahl!.konfidenz * 100),
                treffer: [routerWahl!.quelle === "decision" ? "Decision-Router" : "Heuristik"],
              },
              ...briefing.top3.filter((r) => r.vorlage.key !== routerVorlage.key).slice(0, 2),
            ],
          }
        : briefing;
      const anfrage = baueMinitestAnfrage({
        auftrag: effektiverAuftrag,
        briefing: effektivesBriefing,
        modell: aktModell,
        aufwand: freiWahl?.vorbereiten_aufwand || freiWahl?.aufwand || "mittel",
      });
      const res = await erzeugeLiveAbVarianten(anfrage);
      setMinitestErgebnis({
        art: "live",
        modell: res.modell || aktModell.name,
        kostenUsd: res.kosten_usd,
        vorlageKey: anfrage.vorlage_key,
        zusammenfassung: minitestZusammenfassung,
        kacheln: [res.variante_a, res.variante_b],
      });
    } catch (err) {
      setMinitestFehler(`Minitest fehlgeschlagen: ${err instanceof Error ? err.message : String(err)}`);
    } finally {
      setMinitestLaedt(false);
    }
  }

  const tokenBalken = [
    { name: "G1 Gold-Kern", wert: briefing.tokens.gold, klasse: "cw-balken-gold" },
    { name: "Modus", wert: briefing.tokens.modus, klasse: "cw-balken-modus" },
    { name: `G4 Fach (${briefing.thema.fachName})`, wert: briefing.tokens.fach, klasse: "cw-balken-fach" },
    { name: "G3 Persönlich", wert: briefing.tokens.persoenlich, klasse: "cw-balken-pers" },
    { name: `Modell (${aktModell.name})`, wert: briefing.tokens.modell, klasse: "cw-balken-mod" },
    { name: "G5 Themen-Stand", wert: briefing.tokens.themenStand, klasse: "cw-balken-stand" },
    { name: "G2 Top-3-Index", wert: briefing.tokens.top3Index, klasse: "cw-balken-top3" },
  ];

  const maxTokenBudget = 3000;
  const auslastung = Math.min(100, Math.round((briefing.tokens.gesamt / maxTokenBudget) * 100));

  return (
    <div className="cw-stapel">
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Live-Cortex-Assembler &amp; Kachel-Minitest</h3>
            <p className="cw-klein cw-muted">
              Wähle einen echten Vault-Cortex, gib ein freies Wunsch-Thema, Modus, Modell, Redemenge und optional ein
              Skriptum an — und teste in Sekunden echte, fachlich passende Kacheln.
            </p>
          </div>
          <div className="cw-metrik-gruppe">
            <span className={`cw-pille ${vaultDaten.quelle === "vault" ? "cw-pille-ok" : "cw-pille-neutral"}`}>
              {vaultDaten.quelle === "vault"
                ? `Vault · ${aktiveThemen.length} ${aktiveThemen.length === 1 ? "Cortex" : "Cortexe"}`
                : `Demo-Fallback · ${aktiveThemen.length} Themen`}
            </span>
            <span className="cw-pille cw-pille-ok">
              Gesamt: ~{briefing.tokens.gesamt} / {maxTokenBudget} Token ({auslastung} %)
            </span>
          </div>
        </div>

        <div className="cw-assembler-form">
          <label className="cw-feld">
            <span className="cw-klein cw-muted">Cortex / Fach (G4 + G5)</span>
            <select
              aria-label="Cortex / Fach"
              value={gewaehlterCortex.id}
              onChange={(e) => {
                const id = e.target.value;
                const zielSkripte = vaultDaten.skripteJeCortex[id] ?? [];
                onAuftrag({
                  ...effektiverAuftrag,
                  themaId: id,
                  skriptumDatei: zielSkripte[0]?.pfad ?? "",
                  wunsch: BEISPIEL_WUENSCHE[id] ?? effektiverAuftrag.wunsch,
                });
              }}
            >
              {aktiveThemen.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.fachName}
                </option>
              ))}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Freies Wunsch-Thema</span>
            <input
              type="text"
              aria-label="Freies Wunsch-Thema"
              value={auftrag.freiesThema ?? ""}
              onChange={(e) => {
                const wert = e.target.value;
                const istDemoWunsch = effektiverAuftrag.wunsch === BEISPIEL_WUENSCHE[effektiverAuftrag.themaId];
                onAuftrag({
                  ...effektiverAuftrag,
                  freiesThema: wert,
                  ...(wert.trim() && istDemoWunsch ? { wunsch: "" } : {}),
                });
              }}
              placeholder={`z. B. Hilbertraum, Kurvenintegrale, Fock-Zustände (Standard: ${gewaehlterCortex.titel})`}
            />
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Modus</span>
            <select
              aria-label="Modus"
              value={effektiverAuftrag.modus}
              onChange={(e) =>
                onAuftrag({ ...effektiverAuftrag, modus: e.target.value as AssemblerAuftrag["modus"] })
              }
            >
              {MODI.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Modell</span>
            <select
              aria-label="Modell"
              value={modellSchluessel(aktModell)}
              onChange={(e) => {
                const gefunden = verfuegbareModelle.find((m) => modellSchluessel(m) === e.target.value);
                if (!gefunden) return;
                onAuftrag({
                  ...effektiverAuftrag,
                  modell: modellZuFamilie(gefunden.modell),
                  modellKey: modellSchluessel(gefunden),
                  modellName: gefunden.name,
                });
              }}
            >
              {verfuegbareModelle.map((m) => (
                <option key={modellSchluessel(m)} value={modellSchluessel(m)}>
                  {m.name}
                </option>
              ))}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Redemenge</span>
            <select
              aria-label="Redemenge"
              value={aktRedemenge}
              onChange={(e) =>
                onAuftrag({ ...effektiverAuftrag, redemenge: e.target.value as RedemengeWahl })
              }
            >
              {REDEMENGEN.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Eigenes Skriptum (PDF / Quelle)</span>
            <select
              aria-label="Eigenes Skriptum"
              value={auftrag.skriptumDatei ?? ""}
              onChange={(e) => onAuftrag({ ...effektiverAuftrag, skriptumDatei: e.target.value })}
            >
              <option value="">Kein Skriptum (frei)</option>
              {cortexSkripte.length > 0 && (
                <optgroup label={`Quellen in ${gewaehlterCortex.fachName}`}>
                  {cortexSkripte.map((s) => (
                    <option key={s.id} value={s.pfad}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {andereSkripte.length > 0 && (
                <optgroup label="Weitere Quellen im Vault">
                  {andereSkripte.map((s) => (
                    <option key={s.id} value={s.pfad}>
                      {s.pfad}
                    </option>
                  ))}
                </optgroup>
              )}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Lektions-Tiefe (Sitzung)</span>
            <select
              aria-label="Lektions-Tiefe"
              value={auftrag.tiefe ?? "auto"}
              onChange={(e) =>
                onAuftrag({ ...effektiverAuftrag, tiefe: e.target.value as AssemblerAuftrag["tiefe"] })
              }
            >
              <option value="auto">Auto (Standard · aus G5)</option>
              <option value="knapp">Knapp (Override)</option>
              <option value="standard">Standard (Override)</option>
              <option value="ausfuehrlich">Ausführlich (Override)</option>
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">Skriptum-Niveau (Sitzung)</span>
            <select
              aria-label="Skriptum-Niveau"
              value={auftrag.skriptum ?? "auto"}
              onChange={(e) =>
                onAuftrag({ ...effektiverAuftrag, skriptum: e.target.value as AssemblerAuftrag["skriptum"] })
              }
            >
              <option value="auto">Auto (Standard · G4 + G5)</option>
              <option value="unter">Unter Skriptum (Intuition)</option>
              <option value="genau">Genau Skriptum</option>
              <option value="ueber">Über Skriptum (Vertiefung)</option>
            </select>
          </label>

          <label className="cw-feld cw-feld-breit">
            <span className="cw-klein cw-muted">Erklärwunsch / Aufgabe (füttert Top-3-Router &amp; Minitest)</span>
            <input
              type="text"
              aria-label="Erklärwunsch"
              value={auftrag.wunsch}
              onChange={(e) => onAuftrag({ ...effektiverAuftrag, wunsch: e.target.value })}
              placeholder="z. B. Zeige mir Konturintegral, Strahlengang oder Hilbertraum-Projektion …"
            />
          </label>
        </div>

        {/* Schneller Minitest-Auslöser */}
        <div className="cw-subkarte cw-minitest-leiste">
          <div className="cw-zeile-abstand">
            <div className="cw-minitest-meta">
              <strong className="cw-klein">Schneller Kachel-Minitest</strong>
              <span className="cw-klein cw-muted">
                {minitestZusammenfassung} · Modell: {aktModell.name}
              </span>
            </div>
            <div className="cw-aktionen">
              <button
                type="button"
                className="cw-knopf cw-knopf-primaer"
                disabled={minitestLaedt}
                onClick={() => void starteMinitest()}
              >
                {minitestLaedt ? "Minitest läuft …" : "Minitest starten"}
              </button>
              {minitestErgebnis && !minitestLaedt && (
                <button
                  type="button"
                  className="cw-knopf"
                  onClick={() => setMinitestErgebnis(null)}
                >
                  Zurücksetzen
                </button>
              )}
            </div>
          </div>

          {minitestLaedt && (
            <div className="cw-subkarte cw-subkarte-fokus" role="status">
              <span className="cw-klein">
                {aktModell.name} erzeugt Kacheln für „{briefing.thema.titel}“ ({briefing.thema.fachName}) …
              </span>
            </div>
          )}

          {minitestFehler && (
            <div className="cw-ab-fehler cw-minitest-fehler" role="alert">
              <span>{minitestFehler}</span>
              <div className="cw-aktionen">
                <button type="button" className="cw-knopf" onClick={() => void starteMinitest()}>
                  Erneut versuchen
                </button>
                <button type="button" className="cw-knopf" onClick={renderLokaleVorschau}>
                  Lokale Kachel-Vorschau rendern
                </button>
              </div>
            </div>
          )}

          {!minitestLaedt && !minitestFehler && !minitestErgebnis && (
            <p className="cw-klein cw-muted">
              Starte den Minitest, um ohne komplette Übung direkt echte, interaktive Kacheln für dieses Fach und Thema zu
              rendern.
            </p>
          )}
        </div>

        {/* Gerenderte Minitest-Kacheln */}
        {minitestErgebnis && (
          <div className="cw-stapel-eng" data-testid="assembler-minitest-ergebnis">
            <div className="cw-zeile-abstand">
              <strong className="cw-klein">
                {minitestErgebnis.art === "live"
                  ? "Erzeugte Live-Kacheln (Minitest)"
                  : "Lokale Kachel-Vorschau (Minitest)"}
              </strong>
              <div className="cw-tags">
                <span className="cw-pille cw-pille-info">{minitestErgebnis.modell}</span>
                {minitestErgebnis.art === "live" && (
                  <span className="cw-pille cw-pille-ok">
                    Vorlage: {minitestErgebnis.vorlageKey}
                    {minitestErgebnis.kostenUsd > 0 ? ` · $${minitestErgebnis.kostenUsd.toFixed(4)}` : ""}
                  </span>
                )}
              </div>
            </div>

            {minitestErgebnis.art === "live" ? (
              <div className="cw-spalten-2">
                {minitestErgebnis.kacheln.map((kachel, idx) => (
                  <article key={`${idx}-${kachel.titel}`} className="cw-subkarte">
                    <div className="cw-zeile-abstand">
                      <strong>{kachel.titel}</strong>
                      <span className="cw-pille cw-pille-neutral">Kachel {idx === 0 ? "A" : "B"}</span>
                    </div>
                    <LiveKachelFrame html={kachel.html} titel={kachel.titel} />
                    {kachel.kommentar && <p className="cw-klein cw-muted">{kachel.kommentar}</p>}
                    {kachel.merkmale.length > 0 && (
                      <div className="cw-tags">
                        {kachel.merkmale.map((m) => (
                          <span key={m} className="cw-pille cw-pille-ok">
                            {m}
                          </span>
                        ))}
                      </div>
                    )}
                  </article>
                ))}
              </div>
            ) : (
              <div className="cw-spalten-2">
                {minitestErgebnis.kacheln.map((kachel, idx) => (
                  <article key={kachel.key} className="cw-subkarte">
                    <div className="cw-zeile-abstand">
                      <strong>
                        #{idx + 1} · {kachel.titel}
                      </strong>
                      <code>{kachel.key}</code>
                    </div>
                    {renderLokaleKachel(kachel.key)}
                    <p className="cw-klein cw-muted">{kachel.kopplung}</p>
                  </article>
                ))}
              </div>
            )}
          </div>
        )}

        <div className="cw-subkarte">
          <div className="cw-zeile-abstand">
            <span className="cw-klein">
              <strong>Stoff-Grenze:</strong> {briefing.skriptGrenze} · <strong>Redemenge:</strong>{" "}
              {REDEMENGE_TEXT[aktRedemenge]} · <strong>Skriptum:</strong> {skriptLabel}
            </span>
            <span className={`cw-pille ${briefing.istOverride ? "cw-pille-warn" : "cw-pille-ok"}`}>
              {briefing.istOverride ? "Sitzungs-Override (G1/G3/G5 bleiben unberührt)" : "Auto aktiv (G5/G4 steuern)"}
            </span>
          </div>
        </div>

        {/* Token-Aufteilung */}
        <div className="cw-token-box">
          <div className="cw-token-leiste" aria-label="Token-Verteilung je Schicht">
            {tokenBalken.map((b) =>
              b.wert > 0 ? (
                <div
                  key={b.name}
                  className={`cw-token-seg ${b.klasse}`}
                  style={{ flexGrow: b.wert }}
                  title={`${b.name}: ~${b.wert} Token`}
                />
              ) : null,
            )}
          </div>
          <div className="cw-token-legende">
            {tokenBalken.map((b) => (
              <span key={b.name} className="cw-klein">
                <i className={`cw-punkt ${b.klasse}`} /> {b.name}: <strong>{b.wert}</strong>
              </span>
            ))}
          </div>
        </div>
      </section>

      {/* 5-Fragen-Denkschleife (Pedagogical Chain-of-Thought) */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>5-Fragen-Denkschleife des Tutors (bevor er die erste Kachel zeichnet)</h3>
            <p className="cw-klein cw-muted">
              Schließt die „Diagnostic Gap“ (Macina 2025 / MRBench): genau diese 5 Fragen klärt der Tutor vorab aus dem
              Cortex-Paket, damit er wirklich versteht, <em>was</em> er wie erklären soll.
            </p>
          </div>
        </div>
        <ol className="cw-cot-liste">
          {denkSchritte.map((s) => (
            <li key={s.nr} className="cw-cot-schritt">
              <div className="cw-zeile-abstand">
                <strong>
                  {s.nr}. {s.titel}
                </strong>
                <span className="cw-pille cw-pille-neutral">{s.theorie}</span>
              </div>
              <p className="cw-klein">{s.antwort}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Top-3-Vorlagen-Router */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Top-3-Vorlagen vom Code-Router (statt alle {katalog.length} HTML-Seiten im Prompt)</h3>
            <p className="cw-klein cw-muted">
              Der Tutor sieht nur diese 3 Treffer + Kopplungs-Hinweis und ruft erst für seine Wahl{" "}
              <code>erklaer_vorlagen(key)</code> auf.
            </p>
          </div>
        </div>
        <div className="cw-spalten-3">
          {briefing.top3.map((r, idx) => (
            <div key={r.vorlage.key} className={`cw-subkarte${idx === 0 ? " cw-subkarte-fokus" : ""}`}>
              <div className="cw-zeile-abstand">
                <span className="cw-pille cw-pille-info">#{idx + 1} · Score {r.score}</span>
                <code>{r.vorlage.key}</code>
              </div>
              <KachelSkizze art={r.vorlage.skizze} />
              <strong>{r.vorlage.titel}</strong>
              <p className="cw-klein cw-muted">{r.vorlage.kopplung}</p>
              <div className="cw-tags">
                {r.treffer.length > 0 ? (
                  r.treffer.map((t) => (
                    <span key={t} className="cw-pille cw-pille-ok">
                      Treffer: {t}
                    </span>
                  ))
                ) : (
                  <span className="cw-pille cw-pille-neutral">Qualitäts-Fallback</span>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* Zusammengebautes Briefing nach Schichten */}
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>Zusammengebautes Tutor-Briefing (Live-Vorschau)</h3>
            <p className="cw-klein cw-muted">
              Genau diese Bausteine gehen jetzt an <strong>{aktModell.name}</strong> im Modus{" "}
              <strong>{MODUS_TEXT[effektiverAuftrag.modus]}</strong> (Redemenge:{" "}
              <strong>{REDEMENGE_TEXT[aktRedemenge]}</strong>). Alle anderen Fächer und inaktive Bausteine bleiben draußen.
            </p>
          </div>
          <span className="cw-pille cw-pille-warn">Führung: {briefing.fuehrung.titel}</span>
        </div>

        <div className="cw-spalten-2">
          <div className="cw-subkarte">
            <h4>Eingezogene Delta-Bausteine ({
              briefing.schichten.gold.length +
              briefing.schichten.modus.length +
              briefing.schichten.fach.length +
              briefing.schichten.persoenlich.length +
              briefing.schichten.modell.length
            })</h4>
            {(
              [
                ["G1 · Gold-Kern (fest)", briefing.schichten.gold],
                ["G1 · Modus-Bausteine", briefing.schichten.modus],
                [`G4 · Fach (${briefing.thema.fachName})`, briefing.schichten.fach],
                ["G3 · Persönlicher Stil", briefing.schichten.persoenlich],
                [`G3 · Modell-Zusatz (${aktModell.name})`, briefing.schichten.modell],
              ] as const
            ).map(([label, liste]) => (
              <div key={label} className="cw-briefing-gruppe">
                <div className="cw-klein cw-muted"><strong>{label} ({liste.length})</strong></div>
                {liste.length === 0 ? (
                  <p className="cw-klein cw-muted">— Keine aktiven Bausteine für diese Kombination —</p>
                ) : (
                  <ul className="cw-liste">
                    {liste.map((b) => (
                      <li key={b.id}>
                        <strong>{b.titel}:</strong> {b.text}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            ))}
          </div>

          <div className="cw-subkarte">
            <h4>G5 · Dynamischer Themen-Zettel (an den Tutor)</h4>
            <pre className="cw-pre">
{`[CORTEX-BRIEFING · ${briefing.thema.fachName} · ${MODUS_TEXT[effektiverAuftrag.modus].toUpperCase()}]
Thema: ${briefing.thema.titel}
Redemenge: ${REDEMENGE_TEXT[aktRedemenge]} | Modell: ${aktModell.name}
Anker: ${briefing.thema.hauptskript} | Prüfer: ${briefing.thema.pruefer}
Hilfsmittel: ${briefing.thema.hilfsmittel}
Prüfung: ${briefing.thema.altpruefungenText}

FÜHRUNGS-GRAD (Sweller): ${briefing.fuehrung.titel}
→ ${briefing.fuehrung.begruendung}

KÜRZEN / STREICHEN:
${briefing.thema.kuerzenStreichen.length > 0 ? briefing.thema.kuerzenStreichen.map((k) => `- ${k}`).join("\n") : "- Keine"}

AKTUELLE HÄNGER & URSACHE:
${briefing.thema.haenger.length > 0 ? briefing.thema.haenger.map((h) => `- ${h.text} (${h.anzahl}×)`).join("\n") : "- Keine"}
${briefing.thema.ursache ? `Ursache: ${briefing.thema.ursache}` : ""}

WAS WIRKT:
- ${briefing.thema.langzeit.wasWirkt}

TOP-3-VORLAGEN (Code-Router):
${briefing.top3.map((r, i) => `${i + 1}. ${r.vorlage.key} — ${r.vorlage.kopplung}`).join("\n")}${briefing.top3[0] ? `\n\n${geruestAlsText(briefing.top3[0].vorlage.key)}` : ""}`}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}
