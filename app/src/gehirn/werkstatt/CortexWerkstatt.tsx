import { useEffect, useMemo, useState } from "react";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { hashFuer } from "../../einstellungen/seiten";
import { AbTrainingTab } from "./AbTrainingTab";
import type { AdminAbBereich } from "./AdminRegieDaten";
import { AssemblerTab } from "./AssemblerTab";
import {
  FAECHER_THEMEN,
  INITIAL_BAUSTEINE,
  INITIAL_DIFFS,
  INITIAL_REFLECTOR_LOG,
  VORLAGEN_KATALOG,
  type AssemblerAuftrag,
  type DeltaBaustein,
  type DiffVorschlag,
  type Ebene,
  type ReflectorEintrag,
  type VorlageGrundtyp,
} from "./daten";
import { GehirnVisualTab } from "./GehirnVisualTab";
import { ladeG2Kalibrierung, speichereG2Kalibrierung, vorlageWunschZuGrundtyp } from "./kalibrierungStore";
import { PlaybookTab } from "./PlaybookTab";
import { PruefstandTab } from "./PruefstandTab";
import { ReflectorTab } from "./ReflectorTab";
import { UebersichtTab } from "./UebersichtTab";
import { VorlagenTab } from "./VorlagenTab";
import { WhiteboardTab } from "./WhiteboardTab";
import "./cortex-werkstatt.css";

type TabId =
  | "gehirn"
  | "whiteboard"
  | "uebersicht"
  | "assembler"
  | "playbook"
  | "vorlagen"
  | "reflector"
  | "ab"
  | "pruefstand";

/**
 * Interactive DEV prototype split cleanly into two areas:
 * - `bereich="gehirn"` (default, Strg+3): 4 calm daily user tabs (Gehirn-Visualisierung, Flowchart, Curator & Rückfragen, Individuelles A/B-Training).
 * - `bereich="einstellungen"` (Einstellungen → Tutor-Werkstatt): 7 deep engineering/admin tabs (Übersicht, Live-Assembler, Playbook, Vorlagen, Admin-A/B, Curator-Test, System-Prüfstand).
 */
export function CortexWerkstatt({ bereich = "gehirn" }: { bereich?: "gehirn" | "einstellungen" } = {}) {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const istWerkstatt = bereich === "einstellungen";
  const [tab, setTab] = useState<TabId>(istWerkstatt ? "uebersicht" : "gehirn");
  const [bausteine, setBausteine] = useState<DeltaBaustein[]>(INITIAL_BAUSTEINE);
  const [resetSnapshot, setResetSnapshot] = useState<DeltaBaustein[] | null>(null);
  const [playbookFilter, setPlaybookFilter] = useState<Ebene | "alle">("alle");
  const [diffs, setDiffs] = useState<DiffVorschlag[]>(INITIAL_DIFFS);
  const [log, setLog] = useState<ReflectorEintrag[]>(INITIAL_REFLECTOR_LOG);
  const [kalibriertKeys, setKalibriertKeys] = useState<Set<string>>(() => new Set());
  const [eigeneVorlagen, setEigeneVorlagen] = useState<VorlageGrundtyp[]>([]);
  const [abFokusVorlage, setAbFokusVorlage] = useState<string | null>(null);
  const [abStartBereich, setAbStartBereich] = useState<AdminAbBereich>("kacheln");
  const [meldung, setMeldung] = useState<string | null>(null);

  const vorlagenKatalog = useMemo(() => {
    const bekannt = new Set(VORLAGEN_KATALOG.map((v) => v.key));
    return [...VORLAGEN_KATALOG, ...eigeneVorlagen.filter((v) => !bekannt.has(v.key))];
  }, [eigeneVorlagen]);

  useEffect(() => {
    let aktiv = true;
    void ladeG2Kalibrierung().then((daten) => {
      if (!aktiv) return;
      const fertige = Object.values(daten.eintraege)
        .filter((e) => !e.codeFixNoetig)
        .map((e) => e.vorlageKey);
      if (fertige.length > 0) {
        setKalibriertKeys((prev) => new Set([...prev, ...fertige]));
      }
      if (Array.isArray(daten.neueVorlagen) && daten.neueVorlagen.length > 0) {
        const geladen = daten.neueVorlagen.map(vorlageWunschZuGrundtyp);
        setEigeneVorlagen((bisher) => {
          const lokalKeys = new Set(bisher.map((v) => v.key));
          return [...geladen.filter((v) => !lokalKeys.has(v.key)), ...bisher];
        });
      }
    });
    return () => {
      aktiv = false;
    };
  }, []);

  const [auftrag, setAuftrag] = useState<AssemblerAuftrag>({
    themaId: FAECHER_THEMEN[0].id,
    freiesThema: "",
    modus: "lektion",
    modell: "claude-sonnet",
    redemenge: "normal",
    skriptumDatei: "",
    wunsch: "Erkläre den Brewster-Winkel an der Grenzfläche mit Polarisation und Herleitung von tan(θ_B)",
    tiefe: "auto",
    skriptum: "auto",
  });

  function oeffneWerkstattInEinstellungen() {
    if (typeof window === "undefined") return;
    window.location.hash = hashFuer("werkstatt");
  }

  function oeffneIndividuellAbImGehirn() {
    if (typeof window === "undefined") return;
    window.sessionStorage.setItem("brainfog.gehirn.startTab", "ab");
    const gehirnBtn = document.querySelector<HTMLButtonElement>(
      ':is(.reiter-ort, .kopf-orte button)[data-ort="gehirn"]',
    );
    if (gehirnBtn) {
      gehirnBtn.click();
    } else {
      window.location.hash = "";
    }
    window.dispatchEvent(new CustomEvent("brainfog:gehirn-tab", { detail: "ab" }));
  }

  useEffect(() => {
    const key = istWerkstatt ? "brainfog.werkstatt.startTab" : "brainfog.gehirn.startTab";
    const evName = istWerkstatt ? "brainfog:werkstatt-tab" : "brainfog:gehirn-tab";
    const gemerkt = typeof window !== "undefined" ? window.sessionStorage.getItem(key) : null;
    if (gemerkt === "ab") {
      window.sessionStorage.removeItem(key);
      setTab("ab");
    }
    const lausche = (ev: Event) => {
      const ziel = (ev as CustomEvent<string>).detail;
      if (ziel === "ab") setTab("ab");
    };
    window.addEventListener(evName, lausche);
    return () => window.removeEventListener(evName, lausche);
  }, [istWerkstatt]);

  const offeneDiffs = diffs.filter((d) => d.status === "offen").length;

  function zeigeHinweis(text: string) {
    setMeldung(text);
  }

  function handleToggleAktiv(id: string) {
    setBausteine((prev) => prev.map((b) => (b.id === id ? { ...b, aktiv: !b.aktiv } : b)));
  }

  function handleBewerte(id: string, delta: "hilfreich" | "geschadet") {
    setBausteine((prev) => prev.map((b) => (b.id === id ? { ...b, [delta]: b[delta] + 1 } : b)));
  }

  function handleBearbeiteText(id: string, neuTitel: string, neuText: string) {
    setBausteine((prev) => prev.map((b) => (b.id === id ? { ...b, titel: neuTitel, text: neuText } : b)));
    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: "Gerade eben",
        ausloeser: "Manuelle Bearbeitung in Cortex-Werkstatt",
        phase: "Curator",
        gedanke: `Baustein ${id} direkt vom Nutzer angepasst.`,
        ergebnis: `Neuer Titel: „${neuTitel}“ — sofort im Live-Assembler wirksam.`,
        aktion: "schaerfen",
        rueckgaengigMoeglich: true,
      },
      ...prev,
    ]);
    zeigeHinweis(`Baustein „${neuTitel}“ aktualisiert — im Live-Assembler sofort aktiv.`);
  }

  function handleHinzufuegen(neu: Omit<DeltaBaustein, "id" | "hilfreich" | "geschadet" | "erstellt">) {
    const eintrag: DeltaBaustein = {
      ...neu,
      id: `custom-${Date.now()}`,
      hilfreich: 1,
      geschadet: 0,
      erstellt: "Gerade eben",
    };
    setBausteine((prev) => [eintrag, ...prev]);
    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: "Gerade eben",
        ausloeser: neu.quelle,
        phase: "Curator",
        gedanke: `Neuer atomarer Delta-Baustein in Schicht „${neu.ebene}“ ergänzt.`,
        ergebnis: `„${neu.titel}“ aktiv im Cortex-Assembler.`,
        aktion: "neu",
        rueckgaengigMoeglich: true,
      },
      ...prev,
    ]);
    zeigeHinweis(`Neuer Baustein „${neu.titel}“ in den Cortex übernommen.`);
  }

  function handleResetGold() {
    setResetSnapshot(bausteine);
    setBausteine(INITIAL_BAUSTEINE.filter((b) => b.ebene === "gold" || b.ebene === "modus"));
    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: "Gerade eben",
        ausloeser: "1-Klick-Reset auf Gold-Standard",
        phase: "Curator",
        gedanke: "Alle persönlichen, fachspezifischen und Modell-Zusatz-Bausteine auf Werkseinstellung zurückgesetzt.",
        ergebnis: "Fester Gold-Kern + Modus-Bausteine wiederhergestellt (Snapshot gespeichert).",
        aktion: "abgeloest",
        rueckgaengigMoeglich: false,
      },
      ...prev,
    ]);
    zeigeHinweis("Auf Gold-Standard zurückgesetzt — über „Stand vor Reset wiederherstellen“ jederzeit rückholbar.");
  }

  function handleRestoreSnapshot() {
    if (!resetSnapshot) return;
    setBausteine(resetSnapshot);
    setResetSnapshot(null);
    zeigeHinweis("Stand vor dem Gold-Reset vollständig wiederhergestellt.");
  }

  function handleAllesZuruecksetzen() {
    setBausteine(INITIAL_BAUSTEINE);
    setResetSnapshot(null);
    setDiffs(INITIAL_DIFFS);
    setLog(INITIAL_REFLECTOR_LOG);
    setKalibriertKeys(new Set());
    zeigeHinweis("Prototyp-Beispieldaten wieder auf Anfangszustand gesetzt.");
  }

  function handleDiffUebernehmen(id: string) {
    const diff = diffs.find((d) => d.id === id);
    if (!diff) return;
    setDiffs((prev) => prev.map((d) => (d.id === id ? { ...d, status: "uebernommen" } : d)));

    if (diff.aktion === "neu") {
      setBausteine((prev) => [
        {
          id: `diff-neu-${Date.now()}`,
          ebene: diff.zielEbene,
          modus: diff.zielModus,
          fach: diff.zielFach,
          modell: diff.zielModell,
          typ: "regel",
          titel: diff.neuTitel,
          text: diff.neuText,
          hilfreich: 1,
          geschadet: 0,
          aktiv: true,
          quelle: `Curator-Diff (${diff.quelle})`,
          erstellt: "Gerade eben",
        },
        ...prev,
      ]);
    } else if (diff.aktion === "schaerfen" && diff.zielBausteinId) {
      setBausteine((prev) =>
        prev.map((b) =>
          b.id === diff.zielBausteinId
            ? { ...b, titel: diff.neuTitel, text: diff.neuText, hilfreich: b.hilfreich + 1 }
            : b,
        ),
      );
    } else if (diff.aktion === "zaehler" && diff.zielBausteinId) {
      setBausteine((prev) =>
        prev.map((b) => (b.id === diff.zielBausteinId ? { ...b, hilfreich: b.hilfreich + 1 } : b)),
      );
    }

    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: "Gerade eben",
        ausloeser: `Diff bestätigt (${diff.quelle})`,
        phase: "Curator",
        gedanke: diff.reflectorGedanke,
        ergebnis: `Übernommen: „${diff.neuTitel}“ → Live-Assembler aktualisiert.`,
        aktion: diff.aktion === "zusammenlegen" ? "schaerfen" : diff.aktion,
        rueckgaengigMoeglich: true,
      },
      ...prev,
    ]);
    zeigeHinweis(`Diff „${diff.neuTitel}“ in den Cortex übernommen.`);
  }

  function handleDiffVerwerfen(id: string) {
    const diff = diffs.find((d) => d.id === id);
    if (!diff) return;
    setDiffs((prev) => prev.map((d) => (d.id === id ? { ...d, status: "verworfen" } : d)));
    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: "Gerade eben",
        ausloeser: `Diff verworfen (${diff.neuTitel})`,
        phase: "Curator",
        gedanke: "Nutzer hat den Vorschlag abgelehnt — keine Änderung am Playbook.",
        ergebnis: "Cortex unverändert.",
        aktion: "verworfen",
        rueckgaengigMoeglich: false,
      },
      ...prev,
    ]);
  }

  function handleAbschlussFeedback(eingabe: {
    fach: string;
    einheit: "lektion" | "uebung";
    bewertung: "gut" | "mittel" | "hakelig";
    notiz: string;
  }) {
    if (!eingabe.notiz && eingabe.bewertung === "gut") {
      setLog((prev) => [
        {
          id: `log-${Date.now()}`,
          zeit: "Gerade eben",
          ausloeser: `Abschluss-Feedback (${eingabe.fach} · ${eingabe.einheit}: 👍 gut ohne Notiz)`,
          phase: "Reflector",
          gedanke: "Positives Signal ohne Änderungswunsch → bestehende Bausteine bleiben stabil, kein unnötiger Rewrite.",
          ergebnis: "Gold-Standard unverändert (Anti-Drift-Schutz).",
          aktion: "zaehler",
          rueckgaengigMoeglich: false,
        },
        ...prev,
      ]);
      zeigeHinweis("👍 ohne Notiz geloggt — Playbook bleibt bewusst stabil (kein Drift).");
      return;
    }

    const fachText = eingabe.fach === "optik" ? "Optik" : eingabe.fach === "analysis-3" ? "Analysis III" : "QM";
    const aktivImFach = bausteine.filter((b) => b.aktiv && b.ebene === "fach" && b.fach === eingabe.fach).length;
    const neuDiff: DiffVorschlag = {
      id: `diff-fb-${Date.now()}`,
      aktion: eingabe.bewertung === "gut" ? "zaehler" : "neu",
      zielEbene: "fach",
      zielFach: eingabe.fach,
      zielModus: eingabe.einheit,
      zielModell: "alle",
      quelle: `Abschluss ${fachText} (${eingabe.einheit}, ${eingabe.bewertung})`,
      reflectorGedanke:
        eingabe.notiz ||
        `Rückmeldung „${eingabe.bewertung}“ ohne Detail — Reflector schlägt vor, den letzten Schritt im ${fachText}-Cortex klarer zu strukturieren.`,
      altText: null,
      neuTitel: `${fachText}: Rückmeldung aus ${eingabe.einheit === "lektion" ? "Lektion" : "Übung"} umsetzen`,
      neuText:
        eingabe.notiz ||
        `Im Fach ${fachText} bei ${eingabe.einheit} jeden Übergang nummerieren und direkt im Bild markieren.`,
      budgetEffekt: `${fachText}-Cortex: ${aktivImFach} → ${aktivImFach + 1} / 15 Bausteine`,
      status: "offen",
      zeit: "Gerade eben",
    };
    setDiffs((prev) => [neuDiff, ...prev]);
    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: "Gerade eben",
        ausloeser: `Abschluss-Feedback (${fachText} · ${eingabe.einheit} · ${eingabe.bewertung})`,
        phase: "Reflector",
        gedanke: neuDiff.reflectorGedanke,
        ergebnis: `Offener Curator-Diff „${neuDiff.neuTitel}“ erzeugt.`,
        aktion: neuDiff.aktion === "zaehler" ? "zaehler" : "neu",
        rueckgaengigMoeglich: false,
      },
      ...prev,
    ]);
    zeigeHinweis(`Reflector-Lauf fertig: neuer Diff-Vorschlag für ${fachText} angelegt.`);
  }

  function handleRollbackLog(logId: string) {
    setLog((prev) =>
      prev.map((e) =>
        e.id === logId ? { ...e, rueckgaengigMoeglich: false, ergebnis: `${e.ergebnis} (zurückgerollt)` } : e,
      ),
    );
    zeigeHinweis("Eintrag als zurückgerollt markiert (im echten Vault: Append-Only-Rücknahme-Event).");
  }

  const tabs: { id: TabId; name: string; badge?: string }[] = istWerkstatt
    ? [
        { id: "uebersicht", name: t("Übersicht", "Overview") },
        { id: "assembler", name: t("Live-Assembler", "Live Assembler") },
        { id: "playbook", name: t("Regeln & Playbook", "Rules & Playbook"), badge: String(bausteine.filter((b) => b.aktiv).length) },
        { id: "vorlagen", name: t("Vorlagen-Katalog", "Template Catalog"), badge: String(vorlagenKatalog.length) },
        { id: "ab", name: t("Admin-A/B-Training", "Admin A/B Training") },
        { id: "reflector", name: t("Curator-Test", "Curator Simulator"), badge: offeneDiffs > 0 ? String(offeneDiffs) : undefined },
        { id: "pruefstand", name: t("System-Prüfstand", "System Diagnostics"), badge: "5" },
      ]
    : [
        { id: "gehirn", name: t("Gehirn", "Brain") },
        { id: "whiteboard", name: t("Flowchart", "Flowchart") },
        { id: "reflector", name: t("Curator & Rückfragen", "Curator & Prompts"), badge: offeneDiffs > 0 ? String(offeneDiffs) : undefined },
        { id: "ab", name: t("A/B-Training", "A/B Training") },
      ];

  return (
    <section
      className={`cw-seite${istWerkstatt ? " cw-seite-eingebettet" : ""}`}
      data-testid={istWerkstatt ? "tutor-werkstatt" : "cortex-werkstatt"}
    >
      <header className="cw-kopfzeile">
        <div>
          <div className="cw-tags">
            <span className="cw-pille cw-pille-info">
              {istWerkstatt
                ? t("Einstellungen · Tutor-Werkstatt (Tiefe & Admin)", "Settings · Tutor Workshop (Deep & Admin)")
                : t("Neues Gehirn · Cortex (Alltags-Ansicht)", "New Brain · Cortex (Daily View)")}
            </span>
            <span className="cw-pille cw-pille-neutral">
              {t("Basis: CX1–CX3 (v0.8.32) + ACE / Mayer / Sweller", "Base: CX1–CX3 (v0.8.32) + ACE / Mayer / Sweller")}
            </span>
          </div>
          <h1>{istWerkstatt ? t("Tutor-Werkstatt", "Tutor Workshop") : t("Gehirn & Cortex", "Brain & Cortex")}</h1>
          <p className="cw-klein cw-muted">
            {istWerkstatt
              ? t(
                  `Übersicht (G1–G6), Live-Assembler mit Auto-Modus & Modell-IDs, Regeln & Playbook, ${VORLAGEN_KATALOG.length} Vorlagen + echte Kacheln, Admin-A/B, Curator-Test und System-Prüfstand (Flowchart unter Gehirn → Flowchart).`,
                  `Overview (G1–G6), Live Assembler with auto mode & model IDs, Rules & Playbook, ${VORLAGEN_KATALOG.length} templates + live tiles, Admin A/B, Curator Simulator, and System Diagnostics (flowchart under Brain → Flowchart).`,
                )
              : t(
                  "Sieh auf einen Blick, was dein Cortex gerade gelernt hat, welche Fächer sitzen, was automatisch aktualisiert wurde (mit 1-Klick-Undo) und kalibriere deinen Lernstil im A/B-Training.",
                  "See at a glance what your Cortex just learned, which subjects are solid, what was updated automatically (with 1-click undo), and calibrate your learning style in A/B training.",
                )}
          </p>
        </div>
        {istWerkstatt && (
          <div className="cw-aktionen">
            <button type="button" className="cw-knopf" onClick={handleAllesZuruecksetzen}>
              {t("Beispieldaten zurücksetzen", "Reset sample data")}
            </button>
          </div>
        )}
      </header>

      {meldung && (
        <div className="cw-toast" role="status">
          <span>{meldung}</span>
          <button type="button" className="cw-mini-knopf" onClick={() => setMeldung(null)}>
            {t("Schließen", "Close")}
          </button>
        </div>
      )}

      <nav className="cw-tabs" role="tablist" aria-label={t("Cortex-Werkstatt Bereiche", "Cortex Workshop sections")}>
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={tab === t.id}
            className={`cw-tab${tab === t.id ? " aktiv" : ""}`}
            onClick={() => setTab(t.id)}
          >
            <span>{t.name}</span>
            {t.badge && <span className="cw-tab-badge">{t.badge}</span>}
          </button>
        ))}
      </nav>

      <div className="cw-inhalt">
        {tab === "gehirn" && (
          <GehirnVisualTab
            onStartAb={() => {
              setTab("ab");
            }}
          />
        )}

        {tab === "whiteboard" && (
          <WhiteboardTab
            onWechsleTab={(ziel) => {
              if (!istWerkstatt && (ziel === "assembler" || ziel === "playbook" || ziel === "vorlagen")) {
                oeffneWerkstattInEinstellungen();
                return;
              }
              setTab(ziel);
            }}
          />
        )}

        {tab === "pruefstand" && <PruefstandTab />}

        {tab === "uebersicht" && (
          <UebersichtTab
            bausteine={bausteine}
            katalog={vorlagenKatalog}
            themen={FAECHER_THEMEN}
            offeneDiffs={offeneDiffs}
            onStartIndividuellAb={() => {
              if (istWerkstatt) oeffneIndividuellAbImGehirn();
              else setTab("ab");
            }}
            onStartAdminAb={() => {
              setAbStartBereich("kacheln");
              setTab("ab");
            }}
            onStartAdminAbBereich={(zielBereich) => {
              setAbFokusVorlage(null);
              setAbStartBereich(zielBereich);
              setTab("ab");
            }}
            onOeffneAssemblerFuer={(themaId) => {
              setAuftrag((a) => ({ ...a, themaId }));
              if (istWerkstatt) setTab("assembler");
              else oeffneWerkstattInEinstellungen();
            }}
            onOeffneReflector={() => setTab("reflector")}
            onOeffnePlaybookEbene={(ebene) => {
              setPlaybookFilter(ebene);
              if (istWerkstatt) setTab("playbook");
              else oeffneWerkstattInEinstellungen();
            }}
            onOeffneVorlagen={() => {
              if (istWerkstatt) setTab("vorlagen");
              else oeffneWerkstattInEinstellungen();
            }}
          />
        )}

        {tab === "assembler" && (
          <AssemblerTab
            auftrag={auftrag}
            onAuftrag={setAuftrag}
            bausteine={bausteine}
            katalog={vorlagenKatalog}
            themen={FAECHER_THEMEN}
          />
        )}

        {tab === "playbook" && (
          <PlaybookTab
            bausteine={bausteine}
            initialFilter={playbookFilter}
            hatSnapshot={resetSnapshot !== null}
            onToggleAktiv={handleToggleAktiv}
            onBewerte={handleBewerte}
            onBearbeiteText={handleBearbeiteText}
            onHinzufuegen={handleHinzufuegen}
            onResetGold={handleResetGold}
            onRestoreSnapshot={handleRestoreSnapshot}
          />
        )}

        {tab === "vorlagen" && (
          <VorlagenTab
            katalog={vorlagenKatalog}
            kalibriertKeys={kalibriertKeys}
            onNeueVorlage={(neu) =>
              setEigeneVorlagen((prev) => [...prev.filter((v) => v.key !== neu.key), neu])
            }
            onStarteAdminAb={(key) => {
              setAbStartBereich("kacheln");
              setAbFokusVorlage(key);
              setTab("ab");
            }}
          />
        )}

        {tab === "reflector" && (
          <ReflectorTab
            diffs={diffs}
            log={log}
            zeigeSimulator={istWerkstatt}
            onDiffUebernehmen={handleDiffUebernehmen}
            onDiffVerwerfen={handleDiffVerwerfen}
            onAbschlussFeedback={handleAbschlussFeedback}
            onRollbackLog={handleRollbackLog}
          />
        )}

        {tab === "ab" && (
          <AbTrainingTab
            key={`${istWerkstatt ? "admin" : "individuell"}-${abStartBereich}-${abFokusVorlage ?? "default"}`}
            startModus={istWerkstatt ? "admin" : "individuell"}
            modusFest
            startAdminBereich={abStartBereich}
            fokusVorlage={abFokusVorlage}
            katalog={vorlagenKatalog}
            kalibriertKeys={kalibriertKeys}
            onAdminAbgeschlossen={(info) => {
              if (!info.codeFixNoetig) {
                setKalibriertKeys((prev) => new Set(prev).add(info.vorlageKey));
              }
              void speichereG2Kalibrierung({
                vorlageKey: info.vorlageKey,
                titel: info.titel,
                verbindung: info.verbindung,
                modell: info.modell,
                aufwand: info.aufwand,
                gewinnerVariante: info.gewinnerVariante ?? null,
                gewinnerTitel: info.gewinnerTitel ?? info.titel,
                gewinnerHtmlPfad: info.gewinnerHtmlPfad,
                confidence: info.confidence,
                runde: info.runde,
                codeFixNoetig: info.codeFixNoetig,
                feedback: info.feedback,
                stammbaum: info.stammbaum ?? [],
                gespeichertAm: new Date().toISOString(),
              }).then(({ repoGespeichert }) => {
                if (repoGespeichert) {
                  zeigeHinweis(
                    `✓ Dauerhaft im Repo gespeichert: cortex/g2-kalibrierung.json (${info.vorlageKey}, ${info.confidence} %)`,
                  );
                }
              });
              setLog((prev) => [
                {
                  id: `log-${Date.now()}`,
                  zeit: "Gerade eben",
                  ausloeser: `Admin-A/B (${info.vorlageKey}, Runde ${info.runde}, ${info.confidence} %)`,
                  phase: "Curator",
                  gedanke: info.codeFixNoetig
                    ? `Confidence nach ${info.runde} Runden noch < 75 % → als Code-/Vorlagen-Fix markiert.`
                    : `Standard-Vorlage kalibriert. Feedback: ${info.feedback}`,
                  ergebnis: info.codeFixNoetig
                    ? "Markiert als ‚Code-/Vorlagen-Fix nötig‘ (Repo-Aufgabe)."
                    : `Vorlage ‚${info.vorlageKey}‘ im Katalog als kalibriert markiert.`,
                  aktion: info.codeFixNoetig ? "verworfen" : "neu",
                  rueckgaengigMoeglich: !info.codeFixNoetig,
                },
                ...prev,
              ]);
            }}
            onIndividuellAbgeschlossen={(regel, confidence) => {
              handleHinzufuegen(regel);
              zeigeHinweis(
                `Individuelles A/B (${confidence} %) gespeichert → neuer persönlicher Baustein „${regel.titel}“ im Cortex aktiv.`,
              );
            }}
          />
        )}
      </div>
    </section>
  );
}
