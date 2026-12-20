import { useCallback, useEffect, useState, type FormEvent } from "react";
import type { FachZeile, Prio, TutorBrainUebersicht } from "../api";
import { Pruefungsangaben } from "../ansichten/Pruefungsangaben";
import { LernzeitJeTag, QuellenPriorisierung } from "../cortex/CortexEinstellungen";
import type { Entscheidung, LernmittelZeile } from "../cortex/fachApi";
import { Dialog } from "../design/Dialog";
import { Schalter } from "../design/Schalter";
import { lies, schreib } from "../einstellungen/speicher";
import type { PlanSeiteDaten } from "../tag/planApi";
import { wochenText } from "../tag/teile";
import { tauriPlanWizardApi, type PlanWizardApi } from "./api";
import {
  bekannteIds,
  cortexVon,
  LERNMODI,
  lernmodusVon,
  MODUS_PRAEFIX,
  neuSeit,
  planAuftrag,
  QUELLE,
  SCHWERPUNKT_PRAEFIX,
  wiesoText,
  type FachKontext,
  type Modus,
} from "./logik";
import "./plan-wizard.css";

// Guided plan wizard (0.8.56, P1): choose "neu" or "update", five steps, and only "Plan übernehmen"
// writes the plan. Settings in steps 1-4 save at once through the existing commands, like
// everywhere else in the app.

/** IDs of the rules and memories known when the wizard last took a plan; a setting of this device, not vault content. */
// shortcut: per device only, move into the vault if "neu seit" must hold across devices.
export const ABGLEICH_KEY = "lern.plan-wizard.abgleich";

const SCHRITTE = [
  "Was weiß Brainfog über mich?",
  "Cortices & Fächer",
  "Quellen & Prio 1",
  "Lernmodus & Prüfungswissen",
  "Plan-Vorschau & Wieso",
];

const ENTSCHEIDUNG: [Entscheidung, string][] = [
  ["durcharbeiten", "Prio 1"],
  ["nachschlagen", "Prio 2"],
  ["nicht", "Ignorieren"],
];

interface Daten {
  faecher: FachZeile[];
  brain: TutorBrainUebersicht;
  seite: PlanSeiteDaten;
}

const name = (f: FachZeile) => f.kurz ?? f.titel;
const anzahl = (n: number, eins: string, mehr: string) => `${n} ${n === 1 ? eins : mehr}`;

/** Lerntage per subject in the plan week that holds today (else the last one before). */
function aktuelleBudgets(seite: PlanSeiteDaten): Record<string, string> {
  const woche = seite.plan?.wochen.filter((w) => w.ab <= seite.tag).at(-1);
  return Object.fromEntries((woche?.faecher ?? []).map((f) => [f.fach, String(f.lerntage)]));
}

export function PlanWizard({ api = tauriPlanWizardApi, onSchliessen }: { api?: PlanWizardApi; onSchliessen: (uebernommen: boolean) => void }) {
  const [modus, setModus] = useState<Modus | null>(null);
  const [schritt, setSchritt] = useState(0);
  const [daten, setDaten] = useState<Daten | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [budget, setBudget] = useState<Record<string, string>>({});
  const [quellen, setQuellen] = useState<Record<string, LernmittelZeile[]>>({});
  const [antwort, setAntwort] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [zuletzt] = useState(() => bekannteIds(lies(ABGLEICH_KEY)));
  const [regelCortex, setRegelCortex] = useState("");
  const [neueRegel, setNeueRegel] = useState("");
  const [schwerpunkt, setSchwerpunkt] = useState<Record<string, string>>({});

  const laden = useCallback(async () => {
    const [faecher, brain, seite] = await Promise.all([api.faecher(), api.brain(), api.plan()]);
    setDaten({ faecher, brain, seite });
  }, [api]);

  useEffect(() => {
    laden().catch((e) => setFehler(String(e)));
  }, [laden]);

  const aktive = daten?.faecher.filter((f) => !f.pausiert) ?? [];
  const aktiveIds = aktive.map((f) => f.id).join(" ");
  useEffect(() => {
    if (schritt !== 2) return;
    for (const id of aktiveIds.split(" ").filter(Boolean)) {
      api.lernmittel(id).then((l) => setQuellen((alt) => ({ ...alt, [id]: l })), (e) => setFehler(String(e)));
    }
  }, [schritt, aktiveIds, api]);

  /** Runs one existing command, then reads everything anew. */
  async function tue(befehl: () => Promise<unknown>) {
    setLaeuft(true);
    try {
      await befehl();
      await laden();
      setFehler(null);
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(false);
    }
  }

  function starte(m: Modus) {
    setModus(m);
    setBudget(m === "update" && daten ? aktuelleBudgets(daten.seite) : {});
  }

  const g = daten?.brain.nutzer_gedaechtnis;
  const regelnAlle = Object.values(g?.cortex_lernregeln ?? {}).flat();
  const erinnerungen = [...(g?.globale_erfahrungen ?? []), ...Object.values(g?.cortex_erfahrungen ?? {}).flat()];
  const bekannte = Object.keys(g?.cortex_lernregeln ?? {});
  const regelnVon = (f: FachZeile) => g?.cortex_lernregeln[cortexVon(f, bekannte)] ?? [];
  const modusVon = (f: FachZeile) => lernmodusVon(regelnVon(f))?.text.slice(MODUS_PRAEFIX.length) ?? null;
  const vorschlag = daten?.seite.vorschlaege.at(-1) ?? null;

  let inhalt;
  if (fehler && !daten) {
    inhalt = <p className="fehler" role="alert">Der Stand konnte nicht gelesen werden: {fehler}</p>;
  } else if (!daten) {
    inhalt = <p className="gedaempft">Dein Stand wird gelesen …</p>;
  } else if (!modus) {
    const hatPlan = Boolean(daten.seite.plan);
    inhalt = (
      <div className="plan-wizard-wahl">
        <p>Willst du alles neu planen oder deinen bestehenden Stand gezielt anpassen?</p>
        <button type="button" className={hatPlan ? undefined : "primaer"} onClick={() => starte("neu")}>
          Alles neu planen
        </button>
        <button type="button" className={hatPlan ? "primaer" : undefined} onClick={() => starte("update")}>
          Bestehenden Stand updaten
        </button>
      </div>
    );
  } else {
    inhalt = (
      <>
        <p className="klein gedaempft">
          {modus === "neu" ? "Alles neu planen" : "Bestehenden Stand updaten"} · Schritt {schritt + 1} von {SCHRITTE.length}
        </p>
        <h2>{SCHRITTE[schritt]}</h2>
        {schritt === 0 && schrittWissen()}
        {schritt === 1 && schrittFaecher()}
        {schritt === 2 && schrittQuellen()}
        {schritt === 3 && schrittModus()}
        {schritt === 4 && schrittVorschau()}
      </>
    );
  }

  function schrittWissen() {
    const cortex = regelCortex || (daten!.faecher[0] ? cortexVon(daten!.faecher[0], bekannte) : "");
    const cortices = [...new Set([...daten!.faecher.map((f) => cortexVon(f, bekannte)), ...bekannte])];
    const neueRegeln = neuSeit(regelnAlle, zuletzt).length;
    const neueErinnerungen = neuSeit(erinnerungen, zuletzt).length;
    const offen = daten!.seite.vorschlaege.length;
    function merken(e: FormEvent) {
      e.preventDefault();
      const text = neueRegel.trim();
      if (text) void tue(async () => {
        await api.regelSpeichern(cortex, text, QUELLE);
        setNeueRegel("");
      });
    }
    return (
      <div className="plan-wizard-abschnitte">
        {modus === "update" && (
          <p className="randnotiz" data-testid="plan-wizard-neu">
            {zuletzt
              ? [
                  neueRegeln && anzahl(neueRegeln, "neue Lernregel", "neue Lernregeln"),
                  neueErinnerungen && anzahl(neueErinnerungen, "neue Erinnerung", "neue Erinnerungen"),
                  offen && anzahl(offen, "offener Plan-Vorschlag", "offene Plan-Vorschläge"),
                ]
                  .filter(Boolean)
                  .join(" · ") || "Seit dem letzten Abgleich ist nichts dazugekommen."
              : "Erster Abgleich: es gibt noch keinen Vergleichsstand."}
          </p>
        )}
        <section>
          <h3>Lernprofil</h3>
          <p className="plan-wizard-profil">{g?.profil_vorschau?.trim() || "Noch kein Lernprofil hinterlegt."}</p>
        </section>
        <section>
          <h3>Aktive Cortex-Lernregeln</h3>
          {regelnAlle.length === 0 && <p className="gedaempft">Noch keine Lernregeln.</p>}
          <ul className="plan-wizard-liste">
            {regelnAlle.map((r) => (
              <li key={r.id}>
                <span className="chip">{r.cortex}</span>
                <span className="plan-wizard-text">{r.text}</span>
                <button type="button" aria-label={`Lernregel „${r.text}“ löschen`} disabled={laeuft} onClick={() => void tue(() => api.regelEntfernen(r.id))}>
                  Löschen
                </button>
              </li>
            ))}
          </ul>
          <form className="plan-wizard-zeile" onSubmit={merken}>
            <select aria-label="Cortex der Regel" value={cortex} onChange={(e) => setRegelCortex(e.target.value)}>
              {cortices.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <input aria-label={`Neue Lernregel für ${cortex}`} placeholder="z. B. Erst Skizze, dann Formel" value={neueRegel} onChange={(e) => setNeueRegel(e.target.value)} />
            <button type="submit" disabled={laeuft || !neueRegel.trim() || !cortex}>
              Regel merken
            </button>
          </form>
        </section>
        <section>
          <h3>Gemerkte Vorlieben & Lücken</h3>
          {erinnerungen.length === 0 && <p className="gedaempft">Der Tutor hat sich noch nichts gemerkt.</p>}
          <ul className="plan-wizard-liste">
            {erinnerungen.map((e) => (
              <li key={e.id}>
                {e.cortex && <span className="chip">{e.cortex}</span>}
                <span className="plan-wizard-text">
                  {e.regel} <span className="klein gedaempft">({e.grund})</span>
                </span>
                <button type="button" aria-label={`Erinnerung „${e.regel}“ löschen`} disabled={laeuft} onClick={() => void tue(() => api.erfahrungZurueck(e.id))}>
                  Löschen
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h3>Zeitbudget</h3>
          <LernzeitJeTag />
        </section>
      </div>
    );
  }

  function schrittFaecher() {
    return (
      <ul className="plan-wizard-liste plan-wizard-faecher">
        {daten!.faecher.map((f) => (
          <li key={f.id}>
            <span className="plan-wizard-name">
              <b>{name(f)}</b>
              <span className="klein gedaempft">Cortex {cortexVon(f, bekannte)}</span>
            </span>
            <span data-testid={`plan-wizard-pause-${f.id}`}>
              <Schalter an={!f.pausiert} disabled={laeuft} onWechsel={(an) => void tue(() => api.pauseSetzen(f.id, !an))}>
                {f.pausiert ? "pausiert" : "aktiv"}
              </Schalter>
            </span>
            <select aria-label={`Priorität ${name(f)}`} value={f.prio ?? ""} disabled={laeuft} onChange={(e) => void tue(() => api.prioSetzen(f.id, (e.target.value || null) as Prio | null))}>
              <option value="">nach Datum</option>
              <option value="hoch">hoch</option>
              <option value="mittel">mittel</option>
              <option value="niedrig">niedrig</option>
            </select>
            <label className="plan-wizard-budget">
              <input
                aria-label={`Wochen-Budget ${name(f)}`}
                inputMode="decimal"
                size={3}
                disabled={f.pausiert}
                value={budget[f.id] ?? ""}
                onChange={(e) => setBudget((alt) => ({ ...alt, [f.id]: e.target.value }))}
              />
              <span className="klein gedaempft">Lerntage/Woche</span>
            </label>
          </li>
        ))}
      </ul>
    );
  }

  function schrittQuellen() {
    return (
      <div className="plan-wizard-abschnitte">
        {aktive.length === 0 && <p className="gedaempft">Kein aktives Fach.</p>}
        {aktive.map((f) => (
          <section key={f.id}>
            <h3>{name(f)}</h3>
            <QuellenPriorisierung fachId={f.id} />
            {!quellen[f.id] ? (
              <p className="gedaempft">Quellen werden gelesen …</p>
            ) : quellen[f.id].length === 0 ? (
              <p className="gedaempft">Keine Skripte, Blätter oder Altklausuren in diesem Fach.</p>
            ) : (
              <ul className="plan-wizard-liste">
                {quellen[f.id].map((q) => (
                  <li key={q.datei}>
                    <span className="plan-wizard-text">{q.titel}</span>
                    <span className="klein gedaempft">{{ blatt: "Übungsblatt", altpruefung: "Altklausur", datei: "Skript/PDF" }[q.art]}</span>
                    <select
                      aria-label={q.titel}
                      value={q.entscheidung ?? ""}
                      disabled={laeuft}
                      onChange={(e) =>
                        void tue(async () => {
                          await api.lernmittelSetzen(f.id, q.datei, e.target.value as Entscheidung);
                          setQuellen((alt) => ({ ...alt, [f.id]: alt[f.id].map((z) => (z.datei === q.datei ? { ...z, entscheidung: e.target.value as Entscheidung } : z)) }));
                        })
                      }
                    >
                      <option value="" disabled>
                        noch offen
                      </option>
                      {ENTSCHEIDUNG.map(([wert, text]) => (
                        <option key={wert} value={wert}>
                          {text}
                        </option>
                      ))}
                    </select>
                  </li>
                ))}
              </ul>
            )}
          </section>
        ))}
      </div>
    );
  }

  function schrittModus() {
    return (
      <div className="plan-wizard-abschnitte">
        {aktive.length === 0 && <p className="gedaempft">Kein aktives Fach.</p>}
        {aktive.map((f) => {
          const cortex = cortexVon(f, bekannte);
          const jetzt = modusVon(f);
          const schwerpunkte = regelnVon(f).filter((r) => r.text.startsWith(SCHWERPUNKT_PRAEFIX));
          return (
            <section key={f.id}>
              <h3>{name(f)}</h3>
              <div className="auswahl" role="group" aria-label={`Lernmodus ${name(f)}`}>
                {LERNMODI.map((m) => (
                  <button
                    key={m}
                    type="button"
                    aria-pressed={jetzt === m}
                    disabled={laeuft}
                    onClick={() =>
                      jetzt !== m &&
                      void tue(async () => {
                        // Every mode rule goes, not only the shown one, so no contradicting duplicate stays.
                        for (const r of regelnVon(f).filter((r) => r.text.startsWith(MODUS_PRAEFIX))) await api.regelEntfernen(r.id);
                        await api.regelSpeichern(cortex, MODUS_PRAEFIX + m, QUELLE);
                      })
                    }
                  >
                    {m}
                  </button>
                ))}
              </div>
              {schwerpunkte.length > 0 && (
                <p className="klein">Prüfer-Schwerpunkte: {schwerpunkte.map((r) => r.text.slice(SCHWERPUNKT_PRAEFIX.length)).join(" · ")}</p>
              )}
              <form
                className="plan-wizard-zeile"
                onSubmit={(e) => {
                  e.preventDefault();
                  const text = schwerpunkt[f.id]?.trim();
                  if (text)
                    void tue(async () => {
                      await api.regelSpeichern(cortex, SCHWERPUNKT_PRAEFIX + text, QUELLE);
                      setSchwerpunkt((a) => ({ ...a, [f.id]: "" }));
                    });
                }}
              >
                <input
                  aria-label={`Prüfer-Schwerpunkt ${name(f)}`}
                  placeholder="z. B. Fourier-Optik, Herleitungen"
                  value={schwerpunkt[f.id] ?? ""}
                  onChange={(e) => setSchwerpunkt((a) => ({ ...a, [f.id]: e.target.value }))}
                />
                <button type="submit" disabled={laeuft || !schwerpunkt[f.id]?.trim()}>
                  Schwerpunkt merken
                </button>
              </form>
              {!f.gebiet && <Pruefungsangaben fach={f} immerOffen onGeaendert={() => void tue(async () => {})} />}
            </section>
          );
        })}
      </div>
    );
  }

  /** Asks the tutor with everything from steps 1-4; sources of a skipped step 3 are read first. */
  async function vorschlagHolen() {
    const fehlend = aktive.filter((f) => !quellen[f.id]);
    const geladen = Object.fromEntries(await Promise.all(fehlend.map(async (f) => [f.id, await api.lernmittel(f.id)] as const)));
    const alle = { ...quellen, ...geladen };
    setQuellen(alle);
    const kontext: Record<string, FachKontext> = Object.fromEntries(aktive.map((f) => [f.id, { regeln: regelnVon(f), quellen: alle[f.id] ?? [] }]));
    setAntwort(await api.tutorFragen(planAuftrag(modus!, daten!.faecher, budget, kontext, g?.profil_vorschau)));
  }

  function schrittVorschau() {
    const v = vorschlag;
    const fach = (id: string) => daten!.faecher.find((f) => f.id === id);
    const titel = daten!.seite.titel;
    return (
      <div className="plan-wizard-abschnitte">
        <div className="plan-wizard-zeile">
          <button type="button" disabled={laeuft} onClick={() => void tue(vorschlagHolen)}>
            Vorschlag holen
          </button>
          {modus === "update" && daten!.seite.rest?.verschieben != null && (
            <button type="button" disabled={laeuft} onClick={() => void tue(() => api.restVorschlagen())}>
              Rest der Woche verschieben
            </button>
          )}
          {laeuft && <span className="dreht" aria-label="Läuft" />}
        </div>
        {antwort && <p className="klein gedaempft">{antwort}</p>}
        {!v ? (
          <p className="gedaempft">
            Noch kein Vorschlag. „Vorschlag holen“ fragt den Tutor mit allem aus den Schritten 1–4; geschrieben wird erst mit „Plan übernehmen“.
          </p>
        ) : (
          <section>
            <p className="klein gedaempft">{v.quelle === "app" ? "Vorschlag der App" : "Vorschlag des Tutors"}</p>
            {v.grund && <p>{v.grund}</p>}
            <ul className="plan-wizard-liste">
              {v.vergleich.posten.map((a, i) => {
                const p = a.art === "geaendert" ? a.nachher : a.posten;
                const f = fach(a.art === "verschoben" ? a.nach_fach : a.fach);
                const woche = a.art === "verschoben" ? a.nach_woche : a.woche;
                const wieso = f ? wiesoText(f, modusVon(f)) : "";
                return (
                  <li key={i} className="plan-wizard-block">
                    <span>
                      {f && <b>{name(f)} </b>}
                      {titel[p.id] ?? p.text ?? "Posten"}{" "}
                      <span className="klein gedaempft">
                        {{ hinzugefuegt: "neu", entfernt: "fällt weg", geaendert: "geändert", verschoben: "verschoben" }[a.art]} · Woche {wochenText(woche)}
                      </span>
                    </span>
                    {wieso && <span className="klein">Wieso: {wieso}</span>}
                  </li>
                );
              })}
            </ul>
            {Boolean(v.bedacht?.length || v.nachteile?.length) && (
              <>
                <h3>Wieso genau so?</h3>
                <ul className="plan-wizard-liste">
                  {(v.bedacht ?? []).map((t) => (
                    <li key={t}>{t}</li>
                  ))}
                  {(v.nachteile ?? []).map((t) => (
                    <li key={t}>Nachteil: {t}</li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}
      </div>
    );
  }

  async function uebernehmen() {
    if (!vorschlag) return;
    setLaeuft(true);
    try {
      await api.entscheiden(vorschlag.id, true);
      schreib(ABGLEICH_KEY, JSON.stringify([...regelnAlle, ...erinnerungen].map((e) => e.id)));
      onSchliessen(true);
    } catch (e) {
      setFehler(String(e));
      setLaeuft(false);
    }
  }

  return (
    <Dialog portal label="Plan-Assistent" className="plan-wizard" data-testid="plan-wizard" onSchliessen={() => onSchliessen(false)} groesseMerken="plan-wizard">
      {inhalt}
      {fehler && daten && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      {modus && (
        <div className="plan-wizard-fuss">
          <button type="button" onClick={() => (schritt === 0 ? setModus(null) : setSchritt(schritt - 1))}>
            Zurück
          </button>
          {schritt < SCHRITTE.length - 1 ? (
            <>
              <button type="button" className="verweis" onClick={() => setSchritt(schritt + 1)}>
                Überspringen
              </button>
              <button type="button" className="primaer" onClick={() => setSchritt(schritt + 1)}>
                Weiter
              </button>
            </>
          ) : (
            <button type="button" className="primaer" disabled={!vorschlag || laeuft} onClick={() => void uebernehmen()}>
              Plan übernehmen
            </button>
          )}
        </div>
      )}
    </Dialog>
  );
}

/** The one way in, used by Home and Cortex alike (Einstiegsweg-Invarianz). Steps 1-4 save at once,
 *  so the caller reads anew on every close, not only after "Plan übernehmen". */
export function PlanWizardKnopf({ onGeschlossen }: { onGeschlossen?: () => void }) {
  const [offen, setOffen] = useState(false);
  return (
    <>
      <button type="button" data-testid="plan-wizard-oeffnen" onClick={() => setOffen(true)}>
        Plan anpassen
      </button>
      {offen && (
        <PlanWizard
          onSchliessen={() => {
            setOffen(false);
            onGeschlossen?.();
          }}
        />
      )}
    </>
  );
}
