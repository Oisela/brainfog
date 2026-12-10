import { useEffect, useState } from "react";
import type { DeltaBaustein, Ebene, ModellId, Modus } from "./daten";

const EBENEN_LABEL: Record<Ebene, string> = {
  gold: "G1 Gold-Kern (fest)",
  modus: "Modus-Bausteine",
  fach: "G4 Fach-Cortex",
  persoenlich: "G3 Persönlich",
  modell: "G3 Modell-Zusatz",
};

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
    { name: "G3 Persönlich", aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "persoenlich").length, max: 15 },
    { name: "G4 Optik", aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "fach" && b.fach === "optik").length, max: 15 },
    { name: "G4 Analysis III", aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "fach" && b.fach === "analysis-3").length, max: 15 },
    { name: "G4 QM", aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "fach" && b.fach === "qm").length, max: 15 },
    { name: "G3 Modell-Zusatz", aktuell: bausteine.filter((b) => b.aktiv && b.ebene === "modell").length, max: 5 },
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
      quelle: "Manuell in Cortex-Werkstatt",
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
            <h3>Delta-Playbook: Regeln &amp; Bausteine (ACE-Prinzip gegen Context Collapse)</h3>
            <p className="cw-klein cw-muted">
              Statt eines großen Fließtexts, der beim Neuschreiben verflacht, speichert der Cortex atomare Bausteine mit
              Hilfreich-Zählern. Jede Änderung hier wirkt <strong>sofort live im Cortex-Assembler</strong>.
            </p>
          </div>
          <div className="cw-metrik-gruppe">
            <button type="button" className="cw-knopf cw-knopf-primaer" onClick={() => setNeuOffen((o) => !o)}>
              {neuOffen ? "Abbrechen" : "+ Neuer Baustein"}
            </button>
            <button type="button" className="cw-knopf" onClick={onResetGold}>
              1-Klick-Reset auf Gold-Standard
            </button>
            {hatSnapshot && (
              <button type="button" className="cw-knopf" onClick={onRestoreSnapshot}>
                Stand vor Reset wiederherstellen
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
        <div className="cw-tags" role="group" aria-label="Ebene filtern">
          <button
            type="button"
            className={`cw-filter-chip${filterEbene === "alle" ? " aktiv" : ""}`}
            onClick={() => setFilterEbene("alle")}
          >
            Alle ({bausteine.length})
          </button>
          {(["gold", "modus", "fach", "persoenlich", "modell"] as const).map((eb) => (
            <button
              key={eb}
              type="button"
              className={`cw-filter-chip${filterEbene === eb ? " aktiv" : ""}`}
              onClick={() => setFilterEbene(eb)}
            >
              {EBENEN_LABEL[eb]} ({bausteine.filter((b) => b.ebene === eb).length})
            </button>
          ))}
        </div>

        {neuOffen && (
          <div className="cw-neu-box">
            <h4>Neuen Delta-Baustein anlegen</h4>
            <div className="cw-assembler-form">
              <label className="cw-feld">
                <span className="cw-klein cw-muted">Schicht</span>
                <select value={neuEbene} onChange={(e) => setNeuEbene(e.target.value as Exclude<Ebene, "gold">)}>
                  <option value="persoenlich">G3 Persönlich (global)</option>
                  <option value="fach">G4 Fach-Cortex</option>
                  <option value="modus">Modus-Baustein</option>
                  <option value="modell">G3 Modell-Zusatz</option>
                </select>
              </label>
              {neuEbene === "fach" && (
                <label className="cw-feld">
                  <span className="cw-klein cw-muted">Fach</span>
                  <select value={neuFach} onChange={(e) => setNeuFach(e.target.value)}>
                    <option value="optik">Optik</option>
                    <option value="analysis-3">Analysis III</option>
                    <option value="qm">Theoretische Physik III (QM)</option>
                  </select>
                </label>
              )}
              {neuEbene === "modell" && (
                <label className="cw-feld">
                  <span className="cw-klein cw-muted">Modell</span>
                  <select value={neuModell} onChange={(e) => setNeuModell(e.target.value as ModellId)}>
                    <option value="claude">Claude</option>
                    <option value="gemini">Gemini</option>
                    <option value="gpt">GPT</option>
                  </select>
                </label>
              )}
              <label className="cw-feld">
                <span className="cw-klein cw-muted">Modus</span>
                <select value={neuModus} onChange={(e) => setNeuModus(e.target.value as Modus)}>
                  <option value="alle">Alle Modi</option>
                  <option value="lektion">Lektion</option>
                  <option value="uebung">Übung</option>
                  <option value="vorlesung">Vorlesung</option>
                  <option value="zwischenfrage">Zwischenfrage</option>
                </select>
              </label>
              <label className="cw-feld cw-feld-breit">
                <span className="cw-klein cw-muted">Kurztitel</span>
                <input
                  type="text"
                  value={neuTitel}
                  onChange={(e) => setNeuTitel(e.target.value)}
                  placeholder="z. B. Erst Skizze, dann Formel"
                />
              </label>
              <label className="cw-feld cw-feld-breit">
                <span className="cw-klein cw-muted">Konkrete Anweisung (keine Floskel!)</span>
                <textarea
                  rows={2}
                  value={neuText}
                  onChange={(e) => setNeuText(e.target.value)}
                  placeholder="Konkretes Verhalten, das der Tutor sofort umsetzen kann …"
                />
              </label>
            </div>
            <button type="button" className="cw-knopf cw-knopf-primaer" onClick={legeAn}>
              In Cortex übernehmen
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
                      {EBENEN_LABEL[b.ebene]}
                    </span>
                    <span className="cw-pille cw-pille-neutral">Modus: {b.modus}</span>
                    {b.fach && <span className="cw-pille cw-pille-warn">Fach: {b.fach}</span>}
                    {b.modell !== "alle" && <span className="cw-pille cw-pille-info">Modell: {b.modell}</span>}
                    <span className="cw-pille cw-pille-neutral">{b.typ}</span>
                  </div>

                  <div className="cw-aktionen">
                    <button
                      type="button"
                      className="cw-mini-knopf"
                      title="Hilfreich-Zähler +1"
                      onClick={() => onBewerte(b.id, "hilfreich")}
                    >
                      👍 {b.hilfreich}
                    </button>
                    <button
                      type="button"
                      className="cw-mini-knopf"
                      title="Geschadet-Zähler +1"
                      onClick={() => onBewerte(b.id, "geschadet")}
                    >
                      👎 {b.geschadet}
                    </button>
                    {!istGold && (
                      <>
                        <button type="button" className="cw-mini-knopf" onClick={() => startEdit(b)}>
                          Bearbeiten
                        </button>
                        <button type="button" className="cw-mini-knopf" onClick={() => onToggleAktiv(b.id)}>
                          {b.aktiv ? "Pausieren" : "Aktivieren"}
                        </button>
                      </>
                    )}
                    {istGold && <span className="cw-klein cw-muted">🔒 fest im Kern</span>}
                  </div>
                </div>

                {imEdit ? (
                  <div className="cw-edit-block">
                    <input type="text" value={editTitel} onChange={(e) => setEditTitel(e.target.value)} />
                    <textarea rows={2} value={editText} onChange={(e) => setEditText(e.target.value)} />
                    <div className="cw-aktionen">
                      <button type="button" className="cw-knopf cw-knopf-primaer" onClick={() => speichereEdit(b.id)}>
                        Speichern
                      </button>
                      <button type="button" className="cw-knopf" onClick={() => setEditId(null)}>
                        Abbrechen
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <strong>{b.titel}</strong>
                    <p>{b.text}</p>
                    <div className="cw-meta-zeile cw-klein cw-muted">
                      <span>Quelle: {b.quelle} ({b.erstellt})</span>
                      {b.forschung && <span>Wissenschaft: {b.forschung}</span>}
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
