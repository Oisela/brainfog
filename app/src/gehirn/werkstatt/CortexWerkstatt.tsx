import { useState } from "react";
import { AbTrainingTab } from "./AbTrainingTab";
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
} from "./daten";
import { PlaybookTab } from "./PlaybookTab";
import { ReflectorTab } from "./ReflectorTab";
import { UebersichtTab } from "./UebersichtTab";
import { VorlagenTab } from "./VorlagenTab";
import "./cortex-werkstatt.css";

type TabId = "uebersicht" | "assembler" | "playbook" | "vorlagen" | "reflector" | "ab";

/**
 * Interactive DEV prototype for the new Cortex & Tutor-Werkstatt inside the "Gehirn" view (Strg+3).
 * Demonstrates all 6 memory layers, live Cortex-Assembler, 5-question Pedagogical CoT, ACE delta playbook
 * with snapshot & reset, 17 cognitive template archetypes with Top-3 code router, Reflector/Curator diffs,
 * and both A/B trainings (Admin Standard vs. Individual User Style).
 */
export function CortexWerkstatt() {
  const [tab, setTab] = useState<TabId>("uebersicht");
  const [bausteine, setBausteine] = useState<DeltaBaustein[]>(INITIAL_BAUSTEINE);
  const [resetSnapshot, setResetSnapshot] = useState<DeltaBaustein[] | null>(null);
  const [playbookFilter, setPlaybookFilter] = useState<Ebene | "alle">("alle");
  const [diffs, setDiffs] = useState<DiffVorschlag[]>(INITIAL_DIFFS);
  const [log, setLog] = useState<ReflectorEintrag[]>(INITIAL_REFLECTOR_LOG);
  const [kalibriertKeys, setKalibriertKeys] = useState<Set<string>>(() => new Set());
  const [abStartModus, setAbStartModus] = useState<"admin" | "individuell">("admin");
  const [abFokusVorlage, setAbFokusVorlage] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);

  const [auftrag, setAuftrag] = useState<AssemblerAuftrag>({
    themaId: FAECHER_THEMEN[0].id,
    modus: "lektion",
    modell: "claude",
    wunsch: "Erkläre den Brewster-Winkel an der Grenzfläche mit Polarisation und Herleitung von tan(θ_B)",
  });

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

  const tabs: { id: TabId; name: string; badge?: string }[] = [
    { id: "uebersicht", name: "1. Cortex & Gedächtnisse" },
    { id: "assembler", name: "2. Live-Assembler" },
    { id: "playbook", name: "3. Regeln & Playbook", badge: String(bausteine.filter((b) => b.aktiv).length) },
    { id: "vorlagen", name: "4. Vorlagen-Katalog", badge: String(VORLAGEN_KATALOG.length) },
    { id: "reflector", name: "5. Reflector & Curator", badge: offeneDiffs > 0 ? String(offeneDiffs) : undefined },
    { id: "ab", name: "6. A/B-Training" },
  ];

  return (
    <section className="cw-seite" data-testid="cortex-werkstatt">
      <header className="cw-kopfzeile">
        <div>
          <div className="cw-tags">
            <span className="cw-pille cw-pille-info">DEV-Prototyp · Neues Gehirn / Cortex</span>
            <span className="cw-pille cw-pille-neutral">Basis: CX1–CX3 (v0.8.32) + ACE / Mayer / Sweller</span>
          </div>
          <h1>Cortex &amp; Tutor-Werkstatt</h1>
          <p className="cw-klein cw-muted">
            Grafische Übersicht über alle 6 Gedächtnisse, den Live-Assembler + 5-Fragen-Check, atomare Delta-Bausteine,
            17 Kachel-Grundmuster, Reflector/Curator-Diffs und beide A/B-Trainings. Alle Änderungen wirken sofort live.
          </p>
        </div>
        <div className="cw-aktionen">
          <button type="button" className="cw-knopf" onClick={handleAllesZuruecksetzen}>
            Beispieldaten zurücksetzen
          </button>
        </div>
      </header>

      {meldung && (
        <div className="cw-toast" role="status">
          <span>{meldung}</span>
          <button type="button" className="cw-mini-knopf" onClick={() => setMeldung(null)}>
            Schließen
          </button>
        </div>
      )}

      <nav className="cw-tabs" role="tablist" aria-label="Cortex-Werkstatt Bereiche">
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
        {tab === "uebersicht" && (
          <UebersichtTab
            bausteine={bausteine}
            katalog={VORLAGEN_KATALOG}
            themen={FAECHER_THEMEN}
            offeneDiffs={offeneDiffs}
            onStartIndividuellAb={() => {
              setAbStartModus("individuell");
              setTab("ab");
            }}
            onOeffneAssemblerFuer={(themaId) => {
              setAuftrag((a) => ({ ...a, themaId }));
              setTab("assembler");
            }}
            onOeffneReflector={() => setTab("reflector")}
            onOeffnePlaybookEbene={(ebene) => {
              setPlaybookFilter(ebene);
              setTab("playbook");
            }}
            onOeffneVorlagen={() => setTab("vorlagen")}
          />
        )}

        {tab === "assembler" && (
          <AssemblerTab
            auftrag={auftrag}
            onAuftrag={setAuftrag}
            bausteine={bausteine}
            katalog={VORLAGEN_KATALOG}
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
            katalog={VORLAGEN_KATALOG}
            kalibriertKeys={kalibriertKeys}
            onStarteAdminAb={(key) => {
              setAbStartModus("admin");
              setAbFokusVorlage(key);
              setTab("ab");
            }}
          />
        )}

        {tab === "reflector" && (
          <ReflectorTab
            diffs={diffs}
            log={log}
            onDiffUebernehmen={handleDiffUebernehmen}
            onDiffVerwerfen={handleDiffVerwerfen}
            onAbschlussFeedback={handleAbschlussFeedback}
            onRollbackLog={handleRollbackLog}
          />
        )}

        {tab === "ab" && (
          <AbTrainingTab
            key={`${abStartModus}-${abFokusVorlage ?? "default"}`}
            startModus={abStartModus}
            fokusVorlage={abFokusVorlage}
            kalibriertKeys={kalibriertKeys}
            onAdminAbgeschlossen={(info) => {
              if (!info.codeFixNoetig) {
                setKalibriertKeys((prev) => new Set(prev).add(info.vorlageKey));
              }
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
