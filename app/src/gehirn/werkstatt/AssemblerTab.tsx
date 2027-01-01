import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { modellwahlApi, type FreiModell, type FreiWahl } from "../../tutor/frei/modellwahl.platz";
import { ModellAuswahl } from "../../tutor/ModellAuswahl";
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

const MODI: readonly { id: Exclude<Modus, "alle">; de: string; en: string }[] = [
  { id: "lektion", de: "Lektion", en: "Lesson" },
  { id: "uebung", de: "Übung", en: "Exercise" },
  { id: "vorlesung", de: "Vorlesung aufarbeiten", en: "Review lecture" },
  { id: "zwischenfrage", de: "Zwischenfrage („hä?“)", en: 'Follow-up ("huh?")' },
];

const REDEMENGE_EN: Record<RedemengeWahl, string> = {
  knapp: "Concise",
  normal: "Normal",
  ausfuehrlich: "Detailed",
};

const MODUS_EN: Record<Exclude<Modus, "alle">, string> = {
  lektion: "Lesson",
  uebung: "Exercise",
  vorlesung: "Lecture",
  zwischenfrage: "Follow-up",
};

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
  const [sprache] = useAppSprache();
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
    () => assembleCortexBriefing(effektiverAuftrag, bausteine, katalog, aktiveThemen, sprache),
    [effektiverAuftrag, bausteine, katalog, aktiveThemen, sprache],
  );
  const denkSchritte = useMemo(
    () => baue5FragenCheck(briefing, effektiverAuftrag.modus, sprache),
    [briefing, effektiverAuftrag.modus, sprache],
  );

  const aktRedemenge: RedemengeWahl = effektiverAuftrag.redemenge ?? "normal";
  const modusLabel = sprache === "en" ? MODUS_EN[effektiverAuftrag.modus] : MODUS_TEXT[effektiverAuftrag.modus];
  const redemengeLabel = sprache === "en" ? REDEMENGE_EN[aktRedemenge] : REDEMENGE_TEXT[aktRedemenge];
  const skriptLabel =
    effektiverAuftrag.skriptumDatei?.trim() || uebersetze(sprache, "Kein Skriptum (frei)", "No notes (free)");
  const minitestZusammenfassung = `${briefing.thema.fachName} · ${briefing.thema.titel} · ${modusLabel} · ${redemengeLabel}${effektiverAuftrag.skriptumDatei ? ` · ${effektiverAuftrag.skriptumDatei}` : ""}`;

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
                treffer: [
                  routerWahl!.quelle === "decision"
                    ? "Decision-Router"
                    : uebersetze(sprache, "Heuristik", "Heuristic"),
                ],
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
      setMinitestFehler(
        `${uebersetze(sprache, "Minitest fehlgeschlagen", "Mini-test failed")}: ${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setMinitestLaedt(false);
    }
  }

  const tokenBalken = [
    { name: uebersetze(sprache, "G1 Gold-Kern", "G1 Gold Core"), wert: briefing.tokens.gold, klasse: "cw-balken-gold" },
    { name: uebersetze(sprache, "Modus", "Mode"), wert: briefing.tokens.modus, klasse: "cw-balken-modus" },
    { name: `${uebersetze(sprache, "G4 Fach", "G4 Subject")} (${briefing.thema.fachName})`, wert: briefing.tokens.fach, klasse: "cw-balken-fach" },
    { name: uebersetze(sprache, "G3 Persönlich", "G3 Personal"), wert: briefing.tokens.persoenlich, klasse: "cw-balken-pers" },
    { name: `${uebersetze(sprache, "Modell", "Model")} (${aktModell.name})`, wert: briefing.tokens.modell, klasse: "cw-balken-mod" },
    { name: uebersetze(sprache, "G5 Themen-Stand", "G5 Topic state"), wert: briefing.tokens.themenStand, klasse: "cw-balken-stand" },
    { name: uebersetze(sprache, "G2 Top-3-Index", "G2 Top-3 index"), wert: briefing.tokens.top3Index, klasse: "cw-balken-top3" },
  ];

  const maxTokenBudget = 3000;
  const auslastung = Math.min(100, Math.round((briefing.tokens.gesamt / maxTokenBudget) * 100));

  return (
    <div className="cw-stapel">
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>
              {uebersetze(
                sprache,
                "Live-Cortex-Assembler & Kachel-Minitest",
                "Live Cortex Assembler & Tile Mini-Test",
              )}
            </h3>
            <p className="cw-klein cw-muted">
              {uebersetze(
                sprache,
                "Wähle einen echten Vault-Cortex, gib ein freies Wunsch-Thema, Modus, Modell, Redemenge und optional ein Skriptum an — und teste in Sekunden echte, fachlich passende Kacheln.",
                "Pick a real Vault Cortex, enter a free topic, mode, model, verbosity, and optional notes — and test real, subject-matched tiles in seconds.",
              )}
            </p>
          </div>
          <div className="cw-metrik-gruppe">
            <span className={`cw-pille ${vaultDaten.quelle === "vault" ? "cw-pille-ok" : "cw-pille-neutral"}`}>
              {vaultDaten.quelle === "vault"
                ? `Vault · ${aktiveThemen.length} ${aktiveThemen.length === 1 ? "Cortex" : uebersetze(sprache, "Cortexe", "Cortices")}`
                : `${uebersetze(sprache, "Demo-Fallback", "Demo fallback")} · ${aktiveThemen.length} ${uebersetze(sprache, "Themen", "topics")}`}
            </span>
            <span className="cw-pille cw-pille-ok">
              {uebersetze(sprache, "Gesamt", "Total")}: ~{briefing.tokens.gesamt} / {maxTokenBudget}{" "}
              {uebersetze(sprache, "Token", "tokens")} ({auslastung} %)
            </span>
          </div>
        </div>

        <div className="cw-assembler-form">
          <label className="cw-feld">
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Cortex / Fach (G4 + G5)", "Cortex / Subject (G4 + G5)")}</span>
            <select
              aria-label={uebersetze(sprache, "Cortex / Fach", "Cortex / Subject")}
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
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Freies Wunsch-Thema", "Custom topic")}</span>
            <input
              type="text"
              aria-label={uebersetze(sprache, "Freies Wunsch-Thema", "Custom topic")}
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
              placeholder={
                sprache === "en"
                  ? `e.g. Hilbert space, line integrals, Fock states (Default: ${gewaehlterCortex.titel})`
                  : `z. B. Hilbertraum, Kurvenintegrale, Fock-Zustände (Standard: ${gewaehlterCortex.titel})`
              }
            />
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Modus", "Mode")}</span>
            <select
              aria-label={uebersetze(sprache, "Modus", "Mode")}
              value={effektiverAuftrag.modus}
              onChange={(e) =>
                onAuftrag({ ...effektiverAuftrag, modus: e.target.value as AssemblerAuftrag["modus"] })
              }
            >
              {MODI.map((m) => (
                <option key={m.id} value={m.id}>
                  {uebersetze(sprache, m.de, m.en)}
                </option>
              ))}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Modell", "Model")}</span>
            <ModellAuswahl
              ariaLabel={uebersetze(sprache, "Modell", "Model")}
              modelle={verfuegbareModelle}
              wert={modellSchluessel(aktModell)}
              onWahl={(gefunden) => {
                if (!gefunden) return;
                onAuftrag({
                  ...effektiverAuftrag,
                  modell: modellZuFamilie(gefunden.modell),
                  modellKey: modellSchluessel(gefunden),
                  modellName: gefunden.name,
                });
              }}
            />
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Redemenge", "Verbosity")}</span>
            <select
              aria-label={uebersetze(sprache, "Redemenge", "Verbosity")}
              value={aktRedemenge}
              onChange={(e) =>
                onAuftrag({ ...effektiverAuftrag, redemenge: e.target.value as RedemengeWahl })
              }
            >
              {(["knapp", "normal", "ausfuehrlich"] as const).map((id) => (
                <option key={id} value={id}>
                  {sprache === "en" ? REDEMENGE_EN[id] : REDEMENGE_TEXT[id]}
                </option>
              ))}
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">
              {uebersetze(sprache, "Eigenes Skriptum (PDF / Quelle)", "Custom notes (PDF / source)")}
            </span>
            <select
              aria-label={uebersetze(sprache, "Eigenes Skriptum", "Custom notes")}
              value={auftrag.skriptumDatei ?? ""}
              onChange={(e) => onAuftrag({ ...effektiverAuftrag, skriptumDatei: e.target.value })}
            >
              <option value="">{uebersetze(sprache, "Kein Skriptum (frei)", "No notes (free)")}</option>
              {cortexSkripte.length > 0 && (
                <optgroup label={`${uebersetze(sprache, "Quellen in", "Sources in")} ${gewaehlterCortex.fachName}`}>
                  {cortexSkripte.map((s) => (
                    <option key={s.id} value={s.pfad}>
                      {s.name}
                    </option>
                  ))}
                </optgroup>
              )}
              {andereSkripte.length > 0 && (
                <optgroup label={uebersetze(sprache, "Weitere Quellen im Vault", "Other sources in vault")}>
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
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Lektions-Tiefe (Sitzung)", "Lesson depth (session)")}</span>
            <select
              aria-label={uebersetze(sprache, "Lektions-Tiefe", "Lesson depth")}
              value={auftrag.tiefe ?? "auto"}
              onChange={(e) =>
                onAuftrag({ ...effektiverAuftrag, tiefe: e.target.value as AssemblerAuftrag["tiefe"] })
              }
            >
              <option value="auto">{uebersetze(sprache, "Auto (Standard · aus G5)", "Auto (Default · from G5)")}</option>
              <option value="knapp">{uebersetze(sprache, "Knapp (Override)", "Concise (Override)")}</option>
              <option value="standard">{uebersetze(sprache, "Standard (Override)", "Standard (Override)")}</option>
              <option value="ausfuehrlich">{uebersetze(sprache, "Ausführlich (Override)", "Detailed (Override)")}</option>
            </select>
          </label>

          <label className="cw-feld">
            <span className="cw-klein cw-muted">{uebersetze(sprache, "Skriptum-Niveau (Sitzung)", "Notes level (session)")}</span>
            <select
              aria-label={uebersetze(sprache, "Skriptum-Niveau", "Notes level")}
              value={auftrag.skriptum ?? "auto"}
              onChange={(e) =>
                onAuftrag({ ...effektiverAuftrag, skriptum: e.target.value as AssemblerAuftrag["skriptum"] })
              }
            >
              <option value="auto">{uebersetze(sprache, "Auto (Standard · G4 + G5)", "Auto (Default · G4 + G5)")}</option>
              <option value="unter">{uebersetze(sprache, "Unter Skriptum (Intuition)", "Below notes (intuition)")}</option>
              <option value="genau">{uebersetze(sprache, "Genau Skriptum", "Match notes")}</option>
              <option value="ueber">{uebersetze(sprache, "Über Skriptum (Vertiefung)", "Above notes (deep dive)")}</option>
            </select>
          </label>

          <label className="cw-feld cw-feld-breit">
            <span className="cw-klein cw-muted">
              {uebersetze(
                sprache,
                "Erklärwunsch / Aufgabe (füttert Top-3-Router & Minitest)",
                "Explanation request / task (feeds Top-3 router & mini-test)",
              )}
            </span>
            <input
              type="text"
              aria-label={uebersetze(sprache, "Erklärwunsch", "Explanation request")}
              value={auftrag.wunsch}
              onChange={(e) => onAuftrag({ ...effektiverAuftrag, wunsch: e.target.value })}
              placeholder={uebersetze(
                sprache,
                "z. B. Zeige mir Konturintegral, Strahlengang oder Hilbertraum-Projektion …",
                "e.g. Show me contour integral, ray path, or Hilbert space projection …",
              )}
            />
          </label>
        </div>

        {/* Schneller Minitest-Auslöser */}
        <div className="cw-subkarte cw-minitest-leiste">
          <div className="cw-zeile-abstand">
            <div className="cw-minitest-meta">
              <strong className="cw-klein">{uebersetze(sprache, "Schneller Kachel-Minitest", "Quick Tile Mini-Test")}</strong>
              <span className="cw-klein cw-muted">
                {minitestZusammenfassung} · {uebersetze(sprache, "Modell", "Model")}: {aktModell.name}
              </span>
            </div>
            <div className="cw-aktionen">
              <button
                type="button"
                className="cw-knopf cw-knopf-primaer"
                disabled={minitestLaedt}
                onClick={() => void starteMinitest()}
              >
                {minitestLaedt
                  ? uebersetze(sprache, "Minitest läuft …", "Running mini-test …")
                  : uebersetze(sprache, "Minitest starten", "Start mini-test")}
              </button>
              {minitestErgebnis && !minitestLaedt && (
                <button
                  type="button"
                  className="cw-knopf"
                  onClick={() => setMinitestErgebnis(null)}
                >
                  {uebersetze(sprache, "Zurücksetzen", "Reset")}
                </button>
              )}
            </div>
          </div>

          {minitestLaedt && (
            <div className="cw-subkarte cw-subkarte-fokus" role="status">
              <span className="cw-klein">
                {sprache === "en"
                  ? `${aktModell.name} is generating tiles for "${briefing.thema.titel}" (${briefing.thema.fachName}) …`
                  : `${aktModell.name} erzeugt Kacheln für „${briefing.thema.titel}“ (${briefing.thema.fachName}) …`}
              </span>
            </div>
          )}

          {minitestFehler && (
            <div className="cw-ab-fehler cw-minitest-fehler" role="alert">
              <span>{minitestFehler}</span>
              <div className="cw-aktionen">
                <button type="button" className="cw-knopf" onClick={() => void starteMinitest()}>
                  {uebersetze(sprache, "Erneut versuchen", "Try again")}
                </button>
                <button type="button" className="cw-knopf" onClick={renderLokaleVorschau}>
                  {uebersetze(sprache, "Lokale Kachel-Vorschau rendern", "Render local tile preview")}
                </button>
              </div>
            </div>
          )}

          {!minitestLaedt && !minitestFehler && !minitestErgebnis && (
            <p className="cw-klein cw-muted">
              {uebersetze(
                sprache,
                "Starte den Minitest, um ohne komplette Übung direkt echte, interaktive Kacheln für dieses Fach und Thema zu rendern.",
                "Start the mini-test to render real interactive tiles for this subject and topic without running a full exercise.",
              )}
            </p>
          )}
        </div>

        {/* Gerenderte Minitest-Kacheln */}
        {minitestErgebnis && (
          <div className="cw-stapel-eng" data-testid="assembler-minitest-ergebnis">
            <div className="cw-zeile-abstand">
              <strong className="cw-klein">
                {minitestErgebnis.art === "live"
                  ? uebersetze(sprache, "Erzeugte Live-Kacheln (Minitest)", "Generated Live Tiles (Mini-Test)")
                  : uebersetze(sprache, "Lokale Kachel-Vorschau (Minitest)", "Local Tile Preview (Mini-Test)")}
              </strong>
              <div className="cw-tags">
                <span className="cw-pille cw-pille-info">{minitestErgebnis.modell}</span>
                {minitestErgebnis.art === "live" && (
                  <span className="cw-pille cw-pille-ok">
                    {uebersetze(sprache, "Vorlage", "Template")}: {minitestErgebnis.vorlageKey}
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
                      <span className="cw-pille cw-pille-neutral">
                        {uebersetze(sprache, "Kachel", "Tile")} {idx === 0 ? "A" : "B"}
                      </span>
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
              <strong>{uebersetze(sprache, "Stoff-Grenze:", "Scope:")}</strong> {briefing.skriptGrenze} ·{" "}
              <strong>{uebersetze(sprache, "Redemenge:", "Verbosity:")}</strong> {redemengeLabel} ·{" "}
              <strong>{uebersetze(sprache, "Skriptum:", "Notes:")}</strong> {skriptLabel}
            </span>
            <span className={`cw-pille ${briefing.istOverride ? "cw-pille-warn" : "cw-pille-ok"}`}>
              {briefing.istOverride
                ? uebersetze(sprache, "Sitzungs-Override (G1/G3/G5 bleiben unberührt)", "Session override (G1/G3/G5 untouched)")
                : uebersetze(sprache, "Auto aktiv (G5/G4 steuern)", "Auto active (G5/G4 drive)")}
            </span>
          </div>
        </div>

        {/* Token-Aufteilung */}
        <div className="cw-token-box">
          <div
            className="cw-token-leiste"
            aria-label={uebersetze(sprache, "Token-Verteilung je Schicht", "Token distribution per layer")}
          >
            {tokenBalken.map((b) =>
              b.wert > 0 ? (
                <div
                  key={b.name}
                  className={`cw-token-seg ${b.klasse}`}
                  style={{ flexGrow: b.wert }}
                  title={`${b.name}: ~${b.wert} ${uebersetze(sprache, "Token", "tokens")}`}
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
            <h3>
              {uebersetze(
                sprache,
                "5-Fragen-Denkschleife des Tutors (bevor er die erste Kachel zeichnet)",
                "Tutor's 5-Question Thinking Loop (before drawing the first tile)",
              )}
            </h3>
            <p className="cw-klein cw-muted">
              {sprache === "en" ? (
                <>
                  Closes the "Diagnostic Gap" (Macina 2025 / MRBench): the tutor resolves these exact 5 questions upfront
                  from the Cortex package so it truly understands <em>what</em> and how to explain.
                </>
              ) : (
                <>
                  Schließt die „Diagnostic Gap“ (Macina 2025 / MRBench): genau diese 5 Fragen klärt der Tutor vorab aus dem
                  Cortex-Paket, damit er wirklich versteht, <em>was</em> er wie erklären soll.
                </>
              )}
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
            <h3>
              {sprache === "en"
                ? `Top-3 Templates from Code Router (instead of all ${katalog.length} HTML pages in the prompt)`
                : `Top-3-Vorlagen vom Code-Router (statt alle ${katalog.length} HTML-Seiten im Prompt)`}
            </h3>
            <p className="cw-klein cw-muted">
              {sprache === "en" ? (
                <>
                  The tutor only sees these 3 hits + coupling hint and calls <code>erklaer_vorlagen(key)</code> only for its choice.
                </>
              ) : (
                <>
                  Der Tutor sieht nur diese 3 Treffer + Kopplungs-Hinweis und ruft erst für seine Wahl{" "}
                  <code>erklaer_vorlagen(key)</code> auf.
                </>
              )}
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
                      {uebersetze(sprache, "Treffer", "Match")}: {t}
                    </span>
                  ))
                ) : (
                  <span className="cw-pille cw-pille-neutral">
                    {uebersetze(sprache, "Qualitäts-Fallback", "Quality fallback")}
                  </span>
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
            <h3>{uebersetze(sprache, "Zusammengebautes Tutor-Briefing (Live-Vorschau)", "Assembled Tutor Briefing (Live Preview)")}</h3>
            <p className="cw-klein cw-muted">
              {sprache === "en" ? (
                <>
                  These exact blocks go to <strong>{aktModell.name}</strong> in <strong>{modusLabel}</strong> mode
                  (verbosity: <strong>{redemengeLabel}</strong>). All other subjects and inactive blocks stay out.
                </>
              ) : (
                <>
                  Genau diese Bausteine gehen jetzt an <strong>{aktModell.name}</strong> im Modus{" "}
                  <strong>{modusLabel}</strong> (Redemenge: <strong>{redemengeLabel}</strong>). Alle anderen Fächer und inaktive Bausteine bleiben draußen.
                </>
              )}
            </p>
          </div>
          <span className="cw-pille cw-pille-warn">
            {uebersetze(sprache, "Führung", "Guidance")}: {briefing.fuehrung.titel}
          </span>
        </div>

        <div className="cw-spalten-2">
          <div className="cw-subkarte">
            <h4>
              {uebersetze(sprache, "Eingezogene Delta-Bausteine", "Included Delta Blocks")} (
              {briefing.schichten.gold.length +
                briefing.schichten.modus.length +
                briefing.schichten.fach.length +
                briefing.schichten.persoenlich.length +
                briefing.schichten.modell.length}
              )
            </h4>
            {(
              [
                [uebersetze(sprache, "G1 · Gold-Kern (fest)", "G1 · Gold Core (locked)"), briefing.schichten.gold],
                [uebersetze(sprache, "G1 · Modus-Bausteine", "G1 · Mode blocks"), briefing.schichten.modus],
                [`${uebersetze(sprache, "G4 · Fach", "G4 · Subject")} (${briefing.thema.fachName})`, briefing.schichten.fach],
                [uebersetze(sprache, "G3 · Persönlicher Stil", "G3 · Personal style"), briefing.schichten.persoenlich],
                [`${uebersetze(sprache, "G3 · Modell-Zusatz", "G3 · Model addendum")} (${aktModell.name})`, briefing.schichten.modell],
              ] as const
            ).map(([label, liste]) => (
              <div key={label} className="cw-briefing-gruppe">
                <div className="cw-klein cw-muted"><strong>{label} ({liste.length})</strong></div>
                {liste.length === 0 ? (
                  <p className="cw-klein cw-muted">
                    {uebersetze(sprache, "— Keine aktiven Bausteine für diese Kombination —", "— No active blocks for this combination —")}
                  </p>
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
            <h4>
              {uebersetze(
                sprache,
                "G5 · Dynamischer Themen-Zettel (an den Tutor)",
                "G5 · Dynamic Topic Sheet (to Tutor)",
              )}
            </h4>
            <pre className="cw-pre">
{`[CORTEX-BRIEFING · ${briefing.thema.fachName} · ${modusLabel.toUpperCase()}]
${uebersetze(sprache, "Thema", "Topic")}: ${briefing.thema.titel}
${uebersetze(sprache, "Redemenge", "Verbosity")}: ${redemengeLabel} | ${uebersetze(sprache, "Modell", "Model")}: ${aktModell.name}
${uebersetze(sprache, "Anker", "Anchor")}: ${briefing.thema.hauptskript} | ${uebersetze(sprache, "Prüfer", "Examiner")}: ${briefing.thema.pruefer}
${uebersetze(sprache, "Hilfsmittel", "Allowed aids")}: ${briefing.thema.hilfsmittel}
${uebersetze(sprache, "Prüfung", "Exam")}: ${briefing.thema.altpruefungenText}

${uebersetze(sprache, "FÜHRUNGS-GRAD (Sweller)", "GUIDANCE LEVEL (Sweller)")}: ${briefing.fuehrung.titel}
→ ${briefing.fuehrung.begruendung}

${uebersetze(sprache, "KÜRZEN / STREICHEN", "TRIM / SKIP")}:
${briefing.thema.kuerzenStreichen.length > 0 ? briefing.thema.kuerzenStreichen.map((k) => `- ${k}`).join("\n") : uebersetze(sprache, "- Keine", "- None")}

${uebersetze(sprache, "AKTUELLE HÄNGER & URSACHE", "CURRENT BLOCKERS & CAUSE")}:
${briefing.thema.haenger.length > 0 ? briefing.thema.haenger.map((h) => `- ${h.text} (${h.anzahl}×)`).join("\n") : uebersetze(sprache, "- Keine", "- None")}
${briefing.thema.ursache ? `${uebersetze(sprache, "Ursache", "Cause")}: ${briefing.thema.ursache}` : ""}

${uebersetze(sprache, "WAS WIRKT", "WHAT WORKS")}:
- ${briefing.thema.langzeit.wasWirkt}

${uebersetze(sprache, "TOP-3-VORLAGEN (Code-Router)", "TOP-3 TEMPLATES (Code Router)")}:
${briefing.top3.map((r, i) => `${i + 1}. ${r.vorlage.key} — ${r.vorlage.kopplung}`).join("\n")}${briefing.top3[0] ? `\n\n${geruestAlsText(briefing.top3[0].vorlage.key)}` : ""}`}
            </pre>
          </div>
        </div>
      </section>
    </div>
  );
}
