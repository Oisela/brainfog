import { useEffect, useMemo, useState } from "react";
import { uebersetze, useAppSprache } from "../../einstellungen/appSprache";
import { hashFuer } from "../../einstellungen/seiten";
import { AbTrainingTab } from "./AbTrainingTab";
import type { AdminAbBereich } from "./AdminRegieDaten";
import { AssemblerTab } from "./AssemblerTab";
import {
  BEISPIEL_WUENSCHE,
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
  | "abIndividuell"
  | "pruefstand";

/**
 * Interactive DEV prototype split cleanly into two areas:
 * - `bereich="gehirn"` (default, Strg+3): 4 calm daily user tabs (Gehirn-Visualisierung, Flowchart, Curator & Rückfragen, Individuelles A/B-Training).
 * - `bereich="einstellungen"` (Einstellungen → Tutor-Werkstatt): 9 deep engineering/admin tabs (Übersicht, Flowchart, Live-Assembler, Playbook, Vorlagen, Admin-A/B, Individuelles A/B, Curator-Test, System-Prüfstand).
 *   Since #424 the Gehirn view no longer renders `bereich="gehirn"`, so Flowchart and Individuelles A/B live here (#2201).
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
    wunsch: BEISPIEL_WUENSCHE[FAECHER_THEMEN[0].id],
    tiefe: "auto",
    skriptum: "auto",
  });

  function oeffneWerkstattInEinstellungen() {
    if (typeof window === "undefined") return;
    window.location.hash = hashFuer("werkstatt");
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

  const abModus = istWerkstatt && tab === "ab" ? "admin" : "individuell";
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
        zeit: t("Gerade eben", "Just now"),
        ausloeser: t("Manuelle Bearbeitung in Cortex-Werkstatt", "Manual edit in Cortex Workshop"),
        phase: "Curator",
        gedanke: t(`Baustein ${id} direkt vom Nutzer angepasst.`, `Block ${id} edited directly by user.`),
        ergebnis: t(
          `Neuer Titel: „${neuTitel}“ — sofort im Live-Assembler wirksam.`,
          `New title: “${neuTitel}” — active immediately in Live Assembler.`,
        ),
        aktion: "schaerfen",
        rueckgaengigMoeglich: true,
      },
      ...prev,
    ]);
    zeigeHinweis(
      t(
        `Baustein „${neuTitel}“ aktualisiert — im Live-Assembler sofort aktiv.`,
        `Block “${neuTitel}” updated — active immediately in Live Assembler.`,
      ),
    );
  }

  function handleHinzufuegen(neu: Omit<DeltaBaustein, "id" | "hilfreich" | "geschadet" | "erstellt">) {
    const eintrag: DeltaBaustein = {
      ...neu,
      id: `custom-${Date.now()}`,
      hilfreich: 1,
      geschadet: 0,
      erstellt: t("Gerade eben", "Just now"),
    };
    setBausteine((prev) => [eintrag, ...prev]);
    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: t("Gerade eben", "Just now"),
        ausloeser: neu.quelle,
        phase: "Curator",
        gedanke: t(
          `Neuer atomarer Delta-Baustein in Schicht „${neu.ebene}“ ergänzt.`,
          `Added new atomic delta block in layer “${neu.ebene}”.`,
        ),
        ergebnis: t(`„${neu.titel}“ aktiv im Cortex-Assembler.`, `“${neu.titel}” active in Cortex Assembler.`),
        aktion: "neu",
        rueckgaengigMoeglich: true,
      },
      ...prev,
    ]);
    zeigeHinweis(t(`Neuer Baustein „${neu.titel}“ in den Cortex übernommen.`, `Added new block “${neu.titel}” to Cortex.`));
  }

  function handleResetGold() {
    setResetSnapshot(bausteine);
    setBausteine(INITIAL_BAUSTEINE.filter((b) => b.ebene === "gold" || b.ebene === "modus"));
    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: t("Gerade eben", "Just now"),
        ausloeser: t("1-Klick-Reset auf Gold-Standard", "1-click reset to Gold Standard"),
        phase: "Curator",
        gedanke: t(
          "Alle persönlichen, fachspezifischen und Modell-Zusatz-Bausteine auf Werkseinstellung zurückgesetzt.",
          "Reset all personal, subject-specific, and model-specific blocks to defaults.",
        ),
        ergebnis: t(
          "Fester Gold-Kern + Modus-Bausteine wiederhergestellt (Snapshot gespeichert).",
          "Restored fixed Gold Core + mode blocks (snapshot saved).",
        ),
        aktion: "abgeloest",
        rueckgaengigMoeglich: false,
      },
      ...prev,
    ]);
    zeigeHinweis(
      t(
        "Auf Gold-Standard zurückgesetzt — über „Stand vor Reset wiederherstellen“ jederzeit rückholbar.",
        "Reset to Gold Standard — reversible anytime via “Restore state before reset”.",
      ),
    );
  }

  function handleRestoreSnapshot() {
    if (!resetSnapshot) return;
    setBausteine(resetSnapshot);
    setResetSnapshot(null);
    zeigeHinweis(
      t("Stand vor dem Gold-Reset vollständig wiederhergestellt.", "Fully restored state before the Gold reset."),
    );
  }

  function handleAllesZuruecksetzen() {
    setBausteine(INITIAL_BAUSTEINE);
    setResetSnapshot(null);
    setDiffs(INITIAL_DIFFS);
    setLog(INITIAL_REFLECTOR_LOG);
    setKalibriertKeys(new Set());
    zeigeHinweis(t("Prototyp-Beispieldaten wieder auf Anfangszustand gesetzt.", "Reset sample data to initial state."));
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
          erstellt: t("Gerade eben", "Just now"),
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
        zeit: t("Gerade eben", "Just now"),
        ausloeser: t(`Diff bestätigt (${diff.quelle})`, `Diff confirmed (${diff.quelle})`),
        phase: "Curator",
        gedanke: diff.reflectorGedanke,
        ergebnis: t(
          `Übernommen: „${diff.neuTitel}“ → Live-Assembler aktualisiert.`,
          `Applied: “${diff.neuTitel}” → Live Assembler updated.`,
        ),
        aktion: diff.aktion === "zusammenlegen" ? "schaerfen" : diff.aktion,
        rueckgaengigMoeglich: true,
      },
      ...prev,
    ]);
    zeigeHinweis(t(`Diff „${diff.neuTitel}“ in den Cortex übernommen.`, `Applied diff “${diff.neuTitel}” to Cortex.`));
  }

  function handleDiffVerwerfen(id: string) {
    const diff = diffs.find((d) => d.id === id);
    if (!diff) return;
    setDiffs((prev) => prev.map((d) => (d.id === id ? { ...d, status: "verworfen" } : d)));
    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: t("Gerade eben", "Just now"),
        ausloeser: t(`Diff verworfen (${diff.neuTitel})`, `Diff rejected (${diff.neuTitel})`),
        phase: "Curator",
        gedanke: t(
          "Nutzer hat den Vorschlag abgelehnt — keine Änderung am Playbook.",
          "User rejected the suggestion — no change to the playbook.",
        ),
        ergebnis: t("Cortex unverändert.", "Cortex unchanged."),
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
          zeit: t("Gerade eben", "Just now"),
          ausloeser: t(
            `Abschluss-Feedback (${eingabe.fach} · ${eingabe.einheit}: 👍 gut ohne Notiz)`,
            `Completion feedback (${eingabe.fach} · ${eingabe.einheit}: 👍 good without note)`,
          ),
          phase: "Reflector",
          gedanke: t(
            "Positives Signal ohne Änderungswunsch → bestehende Bausteine bleiben stabil, kein unnötiger Rewrite.",
            "Positive signal without change request → existing blocks stay stable, no unnecessary rewrite.",
          ),
          ergebnis: t("Gold-Standard unverändert (Anti-Drift-Schutz).", "Gold Standard unchanged (anti-drift protection)."),
          aktion: "zaehler",
          rueckgaengigMoeglich: false,
        },
        ...prev,
      ]);
      zeigeHinweis(
        t(
          "👍 ohne Notiz geloggt — Playbook bleibt bewusst stabil (kein Drift).",
          "Logged 👍 without note — playbook intentionally stays stable (no drift).",
        ),
      );
      return;
    }

    const fachText = eingabe.fach === "optik" ? t("Optik", "Optics") : eingabe.fach === "analysis-3" ? "Analysis III" : "QM";
    const einheitText = eingabe.einheit === "lektion" ? t("Lektion", "Lesson") : t("Übung", "Exercise");
    const aktivImFach = bausteine.filter((b) => b.aktiv && b.ebene === "fach" && b.fach === eingabe.fach).length;
    const neuDiff: DiffVorschlag = {
      id: `diff-fb-${Date.now()}`,
      aktion: eingabe.bewertung === "gut" ? "zaehler" : "neu",
      zielEbene: "fach",
      zielFach: eingabe.fach,
      zielModus: eingabe.einheit,
      zielModell: "alle",
      quelle: t(
        `Abschluss ${fachText} (${eingabe.einheit}, ${eingabe.bewertung})`,
        `Completion ${fachText} (${einheitText}, ${eingabe.bewertung})`,
      ),
      reflectorGedanke:
        eingabe.notiz ||
        t(
          `Rückmeldung „${eingabe.bewertung}“ ohne Detail — Reflector schlägt vor, den letzten Schritt im ${fachText}-Cortex klarer zu strukturieren.`,
          `Feedback “${eingabe.bewertung}” without detail — Reflector suggests structuring the last step in the ${fachText} Cortex more clearly.`,
        ),
      altText: null,
      neuTitel: t(
        `${fachText}: Rückmeldung aus ${eingabe.einheit === "lektion" ? "Lektion" : "Übung"} umsetzen`,
        `${fachText}: Apply feedback from ${einheitText}`,
      ),
      neuText:
        eingabe.notiz ||
        t(
          `Im Fach ${fachText} bei ${eingabe.einheit} jeden Übergang nummerieren und direkt im Bild markieren.`,
          `In ${fachText} (${einheitText}), number every transition and annotate it directly in the figure.`,
        ),
      budgetEffekt: t(
        `${fachText}-Cortex: ${aktivImFach} → ${aktivImFach + 1} / 15 Bausteine`,
        `${fachText} Cortex: ${aktivImFach} → ${aktivImFach + 1} / 15 blocks`,
      ),
      status: "offen",
      zeit: t("Gerade eben", "Just now"),
    };
    setDiffs((prev) => [neuDiff, ...prev]);
    setLog((prev) => [
      {
        id: `log-${Date.now()}`,
        zeit: t("Gerade eben", "Just now"),
        ausloeser: t(
          `Abschluss-Feedback (${fachText} · ${eingabe.einheit} · ${eingabe.bewertung})`,
          `Completion feedback (${fachText} · ${einheitText} · ${eingabe.bewertung})`,
        ),
        phase: "Reflector",
        gedanke: neuDiff.reflectorGedanke,
        ergebnis: t(
          `Offener Curator-Diff „${neuDiff.neuTitel}“ erzeugt.`,
          `Created open Curator diff “${neuDiff.neuTitel}”.`,
        ),
        aktion: neuDiff.aktion === "zaehler" ? "zaehler" : "neu",
        rueckgaengigMoeglich: false,
      },
      ...prev,
    ]);
    zeigeHinweis(
      t(
        `Reflector-Lauf fertig: neuer Diff-Vorschlag für ${fachText} angelegt.`,
        `Reflector run finished: created new diff suggestion for ${fachText}.`,
      ),
    );
  }

  function handleRollbackLog(logId: string) {
    setLog((prev) =>
      prev.map((e) =>
        e.id === logId
          ? { ...e, rueckgaengigMoeglich: false, ergebnis: `${e.ergebnis} ${t("(zurückgerollt)", "(rolled back)")}` }
          : e,
      ),
    );
    zeigeHinweis(
      t(
        "Eintrag als zurückgerollt markiert (im echten Vault: Append-Only-Rücknahme-Event).",
        "Marked entry as rolled back (in the live vault: append-only undo event).",
      ),
    );
  }

  const tabs: { id: TabId; name: string; badge?: string }[] = istWerkstatt
    ? [
        { id: "uebersicht", name: t("Übersicht", "Overview") },
        { id: "whiteboard", name: t("Flowchart", "Flowchart") },
        { id: "assembler", name: t("Live-Assembler", "Live Assembler") },
        { id: "playbook", name: t("Regeln & Playbook", "Rules & Playbook"), badge: String(bausteine.filter((b) => b.aktiv).length) },
        { id: "vorlagen", name: t("Vorlagen-Katalog", "Template Catalog"), badge: String(vorlagenKatalog.length) },
        { id: "ab", name: t("Admin-Verständnistest", "Admin comprehension test") },
        { id: "abIndividuell", name: t("Persönlicher Verständnistest", "Personal comprehension test") },
        { id: "reflector", name: t("Curator-Test", "Curator Simulator"), badge: offeneDiffs > 0 ? String(offeneDiffs) : undefined },
        { id: "pruefstand", name: t("System-Prüfstand", "System Diagnostics"), badge: "5" },
      ]
    : [
        { id: "gehirn", name: t("Gehirn", "Brain") },
        { id: "whiteboard", name: t("Flowchart", "Flowchart") },
        { id: "reflector", name: t("Curator & Rückfragen", "Curator & Prompts"), badge: offeneDiffs > 0 ? String(offeneDiffs) : undefined },
        { id: "ab", name: t("Verständnis-Test", "Comprehension test") },
      ];

  return (
    <section
      className={`cw-seite${istWerkstatt ? " cw-seite-eingebettet" : ""}`}
      data-testid={istWerkstatt ? "tutor-werkstatt" : "cortex-werkstatt"}
    >
      {istWerkstatt ? (
        <div className="cw-aktionen">
          <button type="button" className="cw-knopf" onClick={handleAllesZuruecksetzen}>
            {t("Beispieldaten zurücksetzen", "Reset sample data")}
          </button>
        </div>
      ) : (
        <header className="cw-kopfzeile">
          <div>
            <h1>{t("Gehirn & Cortex", "Brain & Cortex")}</h1>
            <p className="cw-klein cw-muted">
              {t(
                "Sieh auf einen Blick, was dein Cortex gerade gelernt hat, welche Fächer sitzen, was automatisch aktualisiert wurde (mit 1-Klick-Undo) und kalibriere deinen Lernstil im Verständnis-Test.",
                "See at a glance what your Cortex just learned, which subjects are solid, what was updated automatically (with 1-click undo), and calibrate your learning style in the comprehension test.",
              )}
            </p>
          </div>
        </header>
      )}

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
            data-tab={t.id}
            data-testid={`cw-tab-${t.id}`}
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
              setTab(istWerkstatt && ziel === "ab" ? "abIndividuell" : ziel);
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
              setTab(istWerkstatt ? "abIndividuell" : "ab");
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

        {(tab === "ab" || tab === "abIndividuell") && (
          <AbTrainingTab
            key={`${abModus}-${abStartBereich}-${abFokusVorlage ?? "default"}`}
            startModus={abModus}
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
                ...(info.prueffrage ? { prueffrage: info.prueffrage } : {}),
                ...(info.verstaendnis ? { verstaendnis: info.verstaendnis } : {}),
                ...(info.wussteSchon ? { wussteSchon: true } : {}),
                ...(info.luecken && info.luecken.length > 0 ? { luecken: info.luecken } : {}),
              }).then(({ repoGespeichert }) => {
                if (repoGespeichert) {
                  zeigeHinweis(
                    t(
                      `✓ Dauerhaft im Repo gespeichert: cortex/g2-kalibrierung.json (${info.vorlageKey}, ${info.confidence} %)`,
                      `✓ Saved permanently to repo: cortex/g2-kalibrierung.json (${info.vorlageKey}, ${info.confidence}%)`,
                    ),
                  );
                }
              });
              setLog((prev) => [
                {
                  id: `log-${Date.now()}`,
                  zeit: t("Gerade eben", "Just now"),
                  ausloeser: t(
                    `Admin-Verständnistest (${info.vorlageKey}, Runde ${info.runde}, ${info.confidence} %)`,
                    `Admin comprehension test (${info.vorlageKey}, round ${info.runde}, ${info.confidence}%)`,
                  ),
                  phase: "Curator",
                  gedanke: info.codeFixNoetig
                    ? t(
                        `Confidence nach ${info.runde} Runden noch < 75 % → als Code-/Vorlagen-Fix markiert.`,
                        `Confidence after ${info.runde} rounds still < 75% → marked as code/template fix.`,
                      )
                    : t(
                        `Standard-Vorlage kalibriert. Feedback: ${info.feedback}`,
                        `Default template calibrated. Feedback: ${info.feedback}`,
                      ),
                  ergebnis: info.codeFixNoetig
                    ? t(
                        "Markiert als ‚Code-/Vorlagen-Fix nötig‘ (Repo-Aufgabe).",
                        "Marked as ‘Code/template fix needed’ (repo task).",
                      )
                    : t(
                        `Vorlage ‚${info.vorlageKey}‘ im Katalog als kalibriert markiert.`,
                        `Marked template ‘${info.vorlageKey}’ as calibrated in catalog.`,
                      ),
                  aktion: info.codeFixNoetig ? "verworfen" : "neu",
                  rueckgaengigMoeglich: !info.codeFixNoetig,
                },
                ...prev,
              ]);
            }}
            onIndividuellAbgeschlossen={(regel, confidence) => {
              handleHinzufuegen(regel);
              zeigeHinweis(
                t(
                  `Persönlicher Verständnistest (${confidence} %) gespeichert → neuer persönlicher Baustein „${regel.titel}“ im Cortex aktiv.`,
                  `Saved personal comprehension test (${confidence}%) → new personal block “${regel.titel}” active in Cortex.`,
                ),
              );
            }}
          />
        )}
      </div>
    </section>
  );
}
