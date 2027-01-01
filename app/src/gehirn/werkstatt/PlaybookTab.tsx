import { useEffect, useState } from "react";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
import type { DeltaBaustein, Ebene, ModellId, Modus } from "./daten";

const EBENEN_LABEL: Record<Ebene, { de: string; en: string }> = {
  gold: { de: "G1 Gold-Kern (fest)", en: "G1 Gold Core (locked)" },
  modus: { de: "Modus-Bausteine", en: "Mode blocks" },
  fach: { de: "G4 Fach-Cortex", en: "G4 Subject Cortex" },
  persoenlich: { de: "G3 Persönlich", en: "G3 Personal" },
  modell: { de: "G3 Modell-Zusatz", en: "G3 Model addendum" },
};

function ebeneLabel(eb: Ebene, sprache: AppSprache): string {
  return uebersetze(sprache, EBENEN_LABEL[eb].de, EBENEN_LABEL[eb].en);
}

export function PlaybookTab({
  bausteine,
  initialFilter = "alle",
  hatSnapshot,
  onToggleAktiv,
  onBewerte,
  onBearbeiteText,
  onHinzufuegen,
  onResetGold,
  onRestoreSnapshot,
}: {
  bausteine: readonly DeltaBaustein[];
  initialFilter?: Ebene | "alle";
  hatSnapshot: boolean;
  onToggleAktiv: (id: string) => void;
  onBewerte: (id: string, delta: "hilfreich" | "geschadet") => void;
  onBearbeiteText: (id: string, neuTitel: string, neuText: string) => void;
  onHinzufuegen: (neu: Omit<DeltaBaustein, "id" | "hilfreich" | "geschadet" | "erstellt">) => void;
  onResetGold: () => void;
  onRestoreSnapshot: () => void;
}) {
  const [sprache] = useAppSprache();
  const [filterEbene, setFilterEbene] = useState<Ebene | "alle">(initialFilter);
  const [editId, setEditId] = useState<string | null>(null);
  const [editTitel, setEditTitel] = useState("");
  const [editText, setEditText] = useState("");
  const [neuOffen, setNeuOffen] = useState(false);
  const [neuEbene, setNeuEbene] = useState<Exclude<Ebene, "gold">>("persoenlich");
  const [neuFach, setNeuFach] = useState<string>("optik");
  const [neuModus, setNeuModus] = useState<Modus>("alle");
  const [neuModell, setNeuModell] = useState<ModellId>("alle");
  const [neuTitel, setNeuTitel] = useState("");
  const [neuText, setNeuText] = useState("");

  useEffect(() => {
    setFilterEbene(initialFilter);
  }, [initialFilter]);

  const sichtbar = bausteine.filter((b) => filterEbene === "alle" || b.ebene === filterEbene);
  const budgets = [
    { name: uebersetze(sprache, "G3 Persönlich", "G3 Personal"), aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "persoenlich").length, max: 15 },
    { name: uebersetze(sprache, "G4 Optik", "G4 Optics"), aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "fach" && b.fach === "optik").length, max: 15 },
    { name: uebersetze(sprache, "G4 Analysis III", "G4 Calculus III"), aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "fach" && b.fach === "analysis-3").length, max: 15 },
    { name: "G4 QM", aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "fach" && b.fach === "qm").length, max: 15 },
    { name: uebersetze(sprache, "G3 Modell-Zusatz", "G3 Model addendum"), aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "modell").length, max: 5 },
  ];

  function startEdit(b: DeltaBaustein) {
    setEditId(b.id);
    setEditTitel(b.titel);
    setEditText(b.text);
  }

  function speichereEdit(id: string) {
    if (!editTitel.trim() || !editText.trim()) return;
    onBearbeiteText(id, editTitel.trim(), editText.trim());
    setEditId(null);
  }

  function legeAn() {
    if (!neuTitel.trim() || !neuText.trim()) return;
    onHinzufuegen({
      ebene: neuEbene,
      modus: neuModus,
      fach: neuEbene === "fach" ? neuFach : null,
      modell: neuEbene === "modell" ? neuModell : "alle",
      typ: "regel",
      titel: neuTitel.trim(),
      text: neuText.trim(),
      aktiv: true,
      quelle: uebersetze(sprache, "Manuell in Cortex-Werkstatt", "Manual in Cortex Workshop"),
    });
    setNeuTitel("");
    setNeuText("");
    setNeuOffen(false);
  }

  return (
    <div className="cw-stapel">
      <section className="cw-karte">
        <div className="cw-kopf">
          <div>
            <h3>
              {uebersetze(
                sprache,
                "Delta-Playbook: Regeln & Bausteine (ACE-Prinzip gegen Context Collapse)",
                "Delta Playbook: Rules & Building Blocks (ACE principle against context collapse)",
              )}
            </h3>
            <p className="cw-klein cw-muted">
              {sprache === "en" ? (
                <>
                  Instead of a single prose blob that degrades on rewrites, Cortex stores atomic blocks with helpful
                  counters. Every edit here takes effect <strong>live in the Cortex Assembler immediately</strong>.
                </>
              ) : (
                <>
                  Statt eines großen Fließtexts, der beim Neuschreiben verflacht, speichert der Cortex atomare Bausteine mit
                  Hilfreich-Zählern. Jede Änderung hier wirkt <strong>sofort live im Cortex-Assembler</strong>.
                </>
              )}
            </p>
          </div>
          <div className="cw-metrik-gruppe">
            <button type="button" className="cw-knopf cw-knopf-primaer" onClick={() => setNeuOffen((o) => !o)}>
              {neuOffen
                ? uebersetze(sprache, "Abbrechen", "Cancel")
                : uebersetze(sprache, "+ Neuer Baustein", "+ New block")}
            </button>
            <button type="button" className="cw-knopf" onClick={onResetGold}>
              {uebersetze(sprache, "1-Klick-Reset auf Gold-Standard", "1-click reset to Gold standard")}
            </button>
            {hatSnapshot && (
              <button type="button" className="cw-knopf" onClick={onRestoreSnapshot}>
                {uebersetze(sprache, "Stand vor Reset wiederherstellen", "Restore pre-reset snapshot")}
              </button>
            )}
          </div>
        </div>

        {/* Visuelle Budget-Balken je Bereich */}
        <div className="cw-budget-grid">
          {budgets.map((bu) => {
            const pct = Math.min(100, Math.round((bu.aktuell / bu.max) * 100));
            return (
              <div key={bu.name} className="cw-budget-karte">
                <div className="cw-zeile-abstand cw-klein">
                  <span>{bu.name}</span>
                  <strong>{bu.aktuell} / {bu.max}</strong>
                </div>
                <div className="cw-budget-spur">
                  <div className="cw-budget-fuellung" style={{ width: `${pct}%` }} />
                </div>
              </div>
            );
          })}
        </div>

        {/* Filter */}
        <div className="cw-tags" role="group" aria-label={uebersetze(sprache, "Ebene filtern", "Filter layer")}>
          <button
            type="button"
            className={`cw-filter-chip${filterEbene === "alle" ? " aktiv" : ""}`}
            onClick={() => setFilterEbene("alle")}
          >
            {uebersetze(sprache, "Alle", "All")} ({bausteine.length})
          </button>
          {(["gold", "modus", "fach", "persoenlich", "modell"] as const).map((eb) => (
            <button
              key={eb}
              type="button"
              className={`cw-filter-chip${filterEbene === eb ? " aktiv" : ""}`}
              onClick={() => setFilterEbene(eb)}
            >
              {ebeneLabel(eb, sprache)} ({bausteine.filter((b) => b.ebene === eb).length})
            </button>
          ))}
        </div>

        {neuOffen && (
          <div className="cw-neu-box">
            <h4>{uebersetze(sprache, "Neuen Delta-Baustein anlegen", "Create new delta block")}</h4>
            <div className="cw-assembler-form">
              <label className="cw-feld">
                <span className="cw-klein cw-muted">{uebersetze(sprache, "Schicht", "Layer")}</span>
                <select value={neuEbene} onChange={(e) => setNeuEbene(e.target.value as Exclude<Ebene, "gold">)}>
                  <option value="persoenlich">{uebersetze(sprache, "G3 Persönlich (global)", "G3 Personal (global)")}</option>
                  <option value="fach">{uebersetze(sprache, "G4 Fach-Cortex", "G4 Subject Cortex")}</option>
                  <option value="modus">{uebersetze(sprache, "Modus-Baustein", "Mode block")}</option>
                  <option value="modell">{uebersetze(sprache, "G3 Modell-Zusatz", "G3 Model addendum")}</option>
                </select>
              </label>
              {neuEbene === "fach" && (
                <label className="cw-feld">
                  <span className="cw-klein cw-muted">{uebersetze(sprache, "Fach", "Subject")}</span>
                  <select value={neuFach} onChange={(e) => setNeuFach(e.target.value)}>
                    <option value="optik">{uebersetze(sprache, "Optik", "Optics")}</option>
                    <option value="analysis-3">{uebersetze(sprache, "Analysis III", "Calculus III")}</option>
                    <option value="qm">{uebersetze(sprache, "Theoretische Physik III (QM)", "Theoretical Physics III (QM)")}</option>
                  </select>
                </label>
              )}
              {neuEbene === "modell" && (
                <label className="cw-feld">
                  <span className="cw-klein cw-muted">{uebersetze(sprache, "Modell", "Model")}</span>
                  <select value={neuModell} onChange={(e) => setNeuModell(e.target.value as ModellId)}>
                    <option value="claude">Claude</option>
                    <option value="gemini">Gemini</option>
                    <option value="gpt">GPT</option>
                  </select>
                </label>
              )}
              <label className="cw-feld">
                <span className="cw-klein cw-muted">{uebersetze(sprache, "Modus", "Mode")}</span>
                <select value={neuModus} onChange={(e) => setNeuModus(e.target.value as Modus)}>
                  <option value="alle">{uebersetze(sprache, "Alle Modi", "All modes")}</option>
                  <option value="lektion">{uebersetze(sprache, "Lektion", "Lesson")}</option>
                  <option value="uebung">{uebersetze(sprache, "Übung", "Exercise")}</option>
                  <option value="vorlesung">{uebersetze(sprache, "Vorlesung", "Lecture")}</option>
                  <option value="zwischenfrage">{uebersetze(sprache, "Zwischenfrage", "Follow-up")}</option>
                </select>
              </label>
              <label className="cw-feld cw-feld-breit">
                <span className="cw-klein cw-muted">{uebersetze(sprache, "Kurztitel", "Short title")}</span>
                <input
                  type="text"
                  value={neuTitel}
                  onChange={(e) => setNeuTitel(e.target.value)}
                  placeholder={uebersetze(sprache, "z. B. Erst Skizze, dann Formel", "e.g. Sketch first, formula second")}
                />
              </label>
              <label className="cw-feld cw-feld-breit">
                <span className="cw-klein cw-muted">
                  {uebersetze(sprache, "Konkrete Anweisung (keine Floskel!)", "Concrete instruction (no filler!)")}
                </span>
                <textarea
                  rows={2}
                  value={neuText}
                  onChange={(e) => setNeuText(e.target.value)}
                  placeholder={uebersetze(
                    sprache,
                    "Konkretes Verhalten, das der Tutor sofort umsetzen kann …",
                    "Concrete behavior the tutor can apply right away …",
                  )}
                />
              </label>
            </div>
            <button type="button" className="cw-knopf cw-knopf-primaer" onClick={legeAn}>
              {uebersetze(sprache, "In Cortex übernehmen", "Apply to Cortex")}
            </button>
          </div>
        )}

        <div className="cw-baustein-liste">
          {sichtbar.map((b) => {
            const istGold = b.ebene === "gold";
            const imEdit = editId === b.id;
            return (
              <article key={b.id} className={`cw-baustein${b.aktiv ? "" : " inaktiv"}`}>
                <div className="cw-zeile-abstand">
                  <div className="cw-tags">
                    <span className={`cw-pille ${istGold ? "cw-pille-info" : "cw-pille-ok"}`}>
                      {ebeneLabel(b.ebene, sprache)}
                    </span>
                    <span className="cw-pille cw-pille-neutral">
                      {uebersetze(sprache, "Modus", "Mode")}: {b.modus}
                    </span>
                    {b.fach && (
                      <span className="cw-pille cw-pille-warn">
                        {uebersetze(sprache, "Fach", "Subject")}: {b.fach}
                      </span>
                    )}
                    {b.modell !== "alle" && (
                      <span className="cw-pille cw-pille-info">
                        {uebersetze(sprache, "Modell", "Model")}: {b.modell}
                      </span>
                    )}
                    <span className="cw-pille cw-pille-neutral">{b.typ}</span>
                  </div>

                  <div className="cw-aktionen">
                    <button
                      type="button"
                      className="cw-mini-knopf"
                      title={uebersetze(sprache, "Hilfreich-Zähler +1", "Helpful counter +1")}
                      onClick={() => onBewerte(b.id, "hilfreich")}
                    >
                      👍 {b.hilfreich}
                    </button>
                    <button
                      type="button"
                      className="cw-mini-knopf"
                      title={uebersetze(sprache, "Geschadet-Zähler +1", "Harmful counter +1")}
                      onClick={() => onBewerte(b.id, "geschadet")}
                    >
                      👎 {b.geschadet}
                    </button>
                    {!istGold && (
                      <>
                        <button type="button" className="cw-mini-knopf" onClick={() => startEdit(b)}>
                          {uebersetze(sprache, "Bearbeiten", "Edit")}
                        </button>
                        <button type="button" className="cw-mini-knopf" onClick={() => onToggleAktiv(b.id)}>
                          {b.aktiv ? uebersetze(sprache, "Pausieren", "Pause") : uebersetze(sprache, "Aktivieren", "Enable")}
                        </button>
                      </>
                    )}
                    {istGold && (
                      <span className="cw-klein cw-muted">
                        {uebersetze(sprache, "🔒 fest im Kern", "🔒 locked in core")}
                      </span>
                    )}
                  </div>
                </div>

                {imEdit ? (
                  <div className="cw-edit-block">
                    <input type="text" value={editTitel} onChange={(e) => setEditTitel(e.target.value)} />
                    <textarea rows={2} value={editText} onChange={(e) => setEditText(e.target.value)} />
                    <div className="cw-aktionen">
                      <button type="button" className="cw-knopf cw-knopf-primaer" onClick={() => speichereEdit(b.id)}>
                        {uebersetze(sprache, "Speichern", "Save")}
                      </button>
                      <button type="button" className="cw-knopf" onClick={() => setEditId(null)}>
                        {uebersetze(sprache, "Abbrechen", "Cancel")}
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <strong>{b.titel}</strong>
                    <p>{b.text}</p>
                    <div className="cw-meta-zeile cw-klein cw-muted">
                      <span>
                        {uebersetze(sprache, "Quelle", "Source")}: {b.quelle} ({b.erstellt})
                      </span>
                      {b.forschung && (
                        <span>
                          {uebersetze(sprache, "Wissenschaft", "Research")}: {b.forschung}
                        </span>
                      )}
                    </div>
                  </>
                )}
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
