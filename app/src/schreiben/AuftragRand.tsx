import { useEffect, useState, type FormEvent } from "react";
import { appLocale, leseAppSprache, pl, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import {
  schreibenAuftragSpeichern,
  schreibenAuftragTexte,
  schreibenAuftragUebernehmen,
  schreibenGeuebt,
  schreibenPunkteVorschlagen,
  schreibenUeben,
  type SchreibAuftragInhalt,
  type SchreibAuftragStand,
  type SchreibUebWort,
} from "./api";

/** "25. 1. 2027" (DE) or "Jan 25, 2027" (EN) from "2027-01-25"; anything else as it is. */
export function faelligWort(iso: string | null, sprache: AppSprache = leseAppSprache()): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  if (!m) return iso ?? "";
  if (sprache === "en") {
    const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
    return new Intl.DateTimeFormat(appLocale("en"), { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" }).format(d);
  }
  return `${Number(m[3])}. ${Number(m[2])}. ${m[1]}`;
}

/** "300 bis 800 Wörter ohne Literaturverzeichnis" / "300 to 800 words without references", or what is given; `null` without limits. */
export function grenzenText(min: number | null, max: number | null, sprache: AppSprache = leseAppSprache()): string | null {
  if (min === null && max === null) return null;
  const wo =
    min !== null && max !== null
      ? uebersetze(sprache, `${min} bis ${max}`, `${min} to ${max}`)
      : min !== null
        ? uebersetze(sprache, `mindestens ${min}`, `at least ${min}`)
        : uebersetze(sprache, `höchstens ${max}`, `at most ${max}`);
  return uebersetze(sprache, `${wo} Wörter ohne Literaturverzeichnis`, `${wo} words without references`);
}

const HAKEN = (
  <svg className="gl ok" viewBox="0 0 16 16" aria-hidden="true">
    <path d="M2.5 8.6 6.4 12.4 13.5 3.6" />
  </svg>
);
const KREIS = (
  <svg className="gl" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="8" cy="8" r="5.5" />
  </svg>
);

function Punkt({ ok, was, stand }: { ok: boolean; was: string; stand: React.ReactNode }) {
  return (
    <div className="auftrag-punkt" data-testid="auftrag-punkt" data-ok={ok}>
      {ok ? HAKEN : KREIS}
      <span>
        {was}
        <small>{stand}</small>
      </span>
    </div>
  );
}

/** What one point says about itself: checked by „Überdenken“ (A4) or not yet. */
function standText(p: SchreibAuftragStand["punkte"][number], sprache: AppSprache): string {
  const alt = p.veraltet
    ? uebersetze(sprache, " (der Text hat sich seitdem geändert)", " (the text changed since then)")
    : "";
  switch (p.stand) {
    case "erfuellt":
      return `${uebersetze(sprache, "erfüllt", "met")}${alt}`;
    case "offen":
      return `${uebersetze(sprache, "fehlt noch", "still missing")}${p.frage ? `: ${p.frage}` : ""}${alt}`;
    case "unklar":
      return `${uebersetze(sprache, "unklar", "unclear")}${p.frage ? `: ${p.frage}` : ""}${alt}`;
    default:
      return uebersetze(sprache, "noch nicht geprüft", "not checked yet");
  }
}

type Filter = "alle" | "offen" | "erledigt";

interface AuftragProps {
  /** The title of the text, for the line under the heading. */
  titel: string;
  stand: SchreibAuftragStand | null;
  onAendern: () => void;
}

/** The assignment at the margin: where every point stands, the count from the app. */
export function AuftragListe({ titel, stand, onAendern }: AuftragProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const filterLabels: Record<Filter, string> = {
    alle: tr("Alle", "All"),
    offen: tr("Offen", "Open"),
    erledigt: tr("Erledigt", "Done"),
  };
  const [wahl, setWahl] = useState<Filter>("alle");
  const grenzen = stand && grenzenText(stand.auftrag.woerter_min, stand.auftrag.woerter_max, sprache);
  // Done is only a verdict on the text of now: an outdated one has to be checked again.
  const eintraege = (stand?.punkte ?? []).map((p) => ({
    was: p.punkt,
    ok: p.stand === "erfuellt" && !p.veraltet,
    stand: standText(p, sprache),
  }));
  if (stand && grenzen) {
    eintraege.push({
      was: grenzen,
      ok: stand.woerter_erfuellt === true,
      stand: tr(
        `${stand.woerter.without_references} Wörter, zählt die App`,
        `${stand.woerter.without_references} words, counted by the app`,
      ),
    });
  }
  const mitFilter = eintraege.length > 1;
  const filter = mitFilter ? wahl : "alle";
  const passend = (f: Filter) => eintraege.filter((e) => f === "alle" || e.ok === (f === "erledigt"));
  const gezeigt = passend(filter);
  return (
    <section className="schreiben-rand-inhalt" data-testid="auftrag">
      <h2>{tr("Auftrag", "Assignment")}</h2>
      {stand ? (
        <>
          <p className="leise klein">
            {titel}
            {stand.auftrag.faellig
              ? tr(`, fällig am ${faelligWort(stand.auftrag.faellig, sprache)}`, `, due ${faelligWort(stand.auftrag.faellig, sprache)}`)
              : ""}
          </p>
          {mitFilter && (
            <div className="auswahl auftrag-filter" role="group" aria-label={tr("Punkte nach Stand filtern", "Filter points by status")} data-testid="auftrag-filter">
              {(Object.keys(filterLabels) as Filter[]).map((f) => (
                <button key={f} type="button" aria-pressed={filter === f} data-testid={`auftrag-filter-${f}`} onClick={() => setWahl(f)}>
                  <span>{filterLabels[f]}</span>
                  <span className="auftrag-filter-zahl">{passend(f).length}</span>
                </button>
              ))}
            </div>
          )}
          {/* The place as key: two points may have the same words, and the filter must not mix them up. */}
          {eintraege.map((e, i) => gezeigt.includes(e) && <Punkt key={i} ok={e.ok} was={e.was} stand={e.stand} />)}
          {mitFilter && gezeigt.length === 0 && (
            <div className="auftrag-leer" data-testid="auftrag-leer" role="status">
              <p className="leise klein">
                {filter === "erledigt"
                  ? tr("Gerade ist nichts erledigt.", "Nothing done yet.")
                  : tr("Nichts mehr offen.", "Nothing left open.")}
              </p>
              <button type="button" onClick={() => setWahl("alle")}>
                {tr("Filter zurücksetzen", "Reset filter")}
              </button>
            </div>
          )}
        </>
      ) : (
        <p className="leise klein">{tr("Zu diesem Text gibt es noch keinen Auftrag.", "No assignment for this text yet.")}</p>
      )}
      <div className="auftrag-knoepfe">
        <button type="button" onClick={onAendern}>
          {stand ? tr("Punkte ändern", "Edit points") : tr("Auftrag anlegen", "Create assignment")}
        </button>
      </div>
    </section>
  );
}

interface AnlegenProps {
  /** The text the assignment belongs to, and the title the others are listed with. */
  text: string;
  /** Set when the text is a Markdown file of this Datei-Vault, not a note (NO10). */
  dateiVault?: string;
  stand: SchreibAuftragStand | null;
  /** The titles by ID of the texts that can lend their points. */
  titelVon: (id: string) => string;
  onFertig: () => void;
}

const zahl = (s: string): number | null => {
  const t = s.trim();
  if (t === "") return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? Math.round(n) : null;
};

/** „Auftrag anlegen“: the task as he got it, the points (proposed, changed, removed), the limits. */
export function AuftragAnlegen({ text, dateiVault, stand, titelVon, onFertig }: AnlegenProps) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const alt = stand?.auftrag ?? null;
  const [aufgabe, setAufgabe] = useState(alt?.aufgabe ?? "");
  const [punkte, setPunkte] = useState<string[]>(alt?.punkte ?? []);
  const [min, setMin] = useState(alt?.woerter_min?.toString() ?? "");
  const [max, setMax] = useState(alt?.woerter_max?.toString() ?? "");
  const [faellig, setFaellig] = useState(alt?.faellig ?? "");
  const [fehler, setFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [andere, setAndere] = useState<string[] | null>(null);

  async function vorschlagen() {
    setFehler(null);
    setLaeuft(true);
    try {
      const a = await schreibenPunkteVorschlagen(aufgabe);
      if (a.fehler) setFehler(a.fehler);
      else setPunkte((alte) => [...alte, ...a.punkte.filter((p) => !alte.includes(p))]);
    } catch (e) {
      setFehler(String(e));
    } finally {
      setLaeuft(false);
    }
  }

  async function speichern() {
    setFehler(null);
    const inhalt: SchreibAuftragInhalt = {
      aufgabe,
      punkte: punkte.map((p) => p.trim()).filter(Boolean),
      woerter_min: zahl(min),
      woerter_max: zahl(max),
      faellig: faellig.trim() === "" ? null : faellig.trim(),
    };
    try {
      await schreibenAuftragSpeichern(text, inhalt, alt?.stand ?? null, dateiVault);
      onFertig();
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function uebernehmen(von: string) {
    setFehler(null);
    try {
      await schreibenAuftragUebernehmen(von, text, dateiVault);
      onFertig();
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function zeigeAndere() {
    try {
      setAndere((await schreibenAuftragTexte()).filter((id) => id !== text));
    } catch (e) {
      setFehler(String(e));
    }
  }

  return (
    <section className="schreiben-rand-inhalt" data-testid="auftrag-anlegen">
      <h2>{tr("Auftrag anlegen", "Create assignment")}</h2>
      <label className="leise klein" htmlFor="auftrag-aufgabe">
        {tr("Die Aufgabe, so wie du sie bekommen hast:", "The prompt as you received it:")}
      </label>
      <textarea id="auftrag-aufgabe" rows={6} value={aufgabe} onChange={(e) => setAufgabe(e.target.value)} />
      <div className="auftrag-knoepfe">
        <button type="button" disabled={laeuft || aufgabe.trim() === ""} onClick={() => void vorschlagen()}>
          {laeuft ? tr("Schlägt vor …", "Suggesting …") : tr("Punkte vorschlagen", "Suggest points")}
        </button>
      </div>
      {punkte.map((p, i) => (
        <div key={i} className="auftrag-punkt-zeile" data-testid="auftrag-punkt-zeile">
          <input
            aria-label={tr(`Punkt ${i + 1}`, `Point ${i + 1}`)}
            value={p}
            onChange={(e) => setPunkte(punkte.map((x, j) => (j === i ? e.target.value : x)))}
          />
          <button type="button" className="verweis" onClick={() => setPunkte(punkte.filter((_, j) => j !== i))}>
            {tr("Entfernen", "Remove")}
          </button>
        </div>
      ))}
      <div className="auftrag-knoepfe">
        <button type="button" className="verweis" onClick={() => setPunkte([...punkte, ""])}>
          {tr("Punkt dazu", "Add point")}
        </button>
        {!alt && (
          <button type="button" className="verweis" onClick={() => void zeigeAndere()}>
            {tr("Aus einem anderen Text übernehmen", "Copy from another text")}
          </button>
        )}
      </div>
      {andere && (
        <div className="auftrag-andere" data-testid="auftrag-andere">
          {andere.length === 0 && (
            <p className="leise klein">{tr("Noch kein anderer Text hat einen Auftrag.", "No other text has an assignment yet.")}</p>
          )}
          {andere.map((id) => (
            <button key={id} type="button" className="verweis" onClick={() => void uebernehmen(id)}>
              {titelVon(id)}
            </button>
          ))}
        </div>
      )}
      <div className="auftrag-grenzen">
        <label>
          {tr("Wörter von", "Words from")}{" "}
          <input aria-label={tr("Wörter von", "Words from")} inputMode="numeric" value={min} onChange={(e) => setMin(e.target.value)} />
        </label>
        <label>
          {tr("bis", "to")}{" "}
          <input aria-label={tr("Wörter bis", "Words to")} inputMode="numeric" value={max} onChange={(e) => setMax(e.target.value)} />
        </label>
        <label>
          {tr("fällig", "due")}{" "}
          <input aria-label={tr("Fällig am", "Due date")} type="date" value={faellig} onChange={(e) => setFaellig(e.target.value)} />
        </label>
      </div>
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
      <div className="auftrag-knoepfe">
        <button type="button" className="primaer" onClick={() => void speichern()}>
          {tr("Speichern", "Save")}
        </button>
        <button type="button" onClick={onFertig}>
          {tr("Abbrechen", "Cancel")}
        </button>
      </div>
    </section>
  );
}

/** "3 mal", "2 mal, 1 mal mit Lösung", "1 mal im Schnell-Modus": what the coach put right counts apart (SW2). */
export function malText(w: SchreibUebWort, sprache: AppSprache = leseAppSprache()): string {
  const teile = [];
  if (w.mal > 0) teile.push(`${w.mal} ${pl(sprache, w.mal, "mal", "mal", "time", "times")}`);
  if (w.mit_loesung > 0) {
    teile.push(
      `${w.mit_loesung} ${pl(sprache, w.mit_loesung, "mal mit Lösung", "mal mit Lösung", "time with solution", "times with solution")}`,
    );
  }
  if (w.schnell > 0) {
    teile.push(
      `${w.schnell} ${pl(sprache, w.schnell, "mal im Schnell-Modus", "mal im Schnell-Modus", "time in Quick mode", "times in Quick mode")}`,
    );
  }
  return teile.join(", ");
}

/** „Wörter zum Üben“ at the margin: computed from the log, never stored. */
export function UebenListe({ liste, onGeuebt }: { liste: SchreibUebWort[] | null; onGeuebt?: () => void }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [abfrage, setAbfrage] = useState(false);
  if (abfrage && liste?.length) {
    return (
      <UebenAbfrage
        woerter={liste.map((w) => w.richtig)}
        onEnde={() => {
          setAbfrage(false);
          // The list is computed anew from the log: practised words move back or leave (UI5b).
          onGeuebt?.();
        }}
      />
    );
  }
  return (
    <section className="schreiben-rand-inhalt" data-testid="ueben">
      <h2>{tr("Wörter zum Üben", "Words to practice")}</h2>
      {liste?.length === 0 && (
        <p className="leise klein">{tr("Noch keine. Ein repariertes Wort steht danach hier.", "None yet. Repaired words appear here.")}</p>
      )}
      {!!liste?.length && (
        <>
          <p className="klein">
            {tr(
              "Jedes Wort einzeln: ansehen, abdecken, aus dem Kopf schreiben.",
              "One word at a time: look, cover, write from memory.",
            )}
          </p>
          <div>
            <button type="button" className="primaer" onClick={() => setAbfrage(true)}>
              {tr("Jetzt üben", "Practice now")}
            </button>
          </div>
        </>
      )}
      <div className="auftrag-liste">
        {(liste ?? []).map((w) => (
          <div key={`${w.falsch}→${w.richtig}`} data-testid="ueben-wort">
            {w.falsch} → {w.richtig}
            <small>{malText(w, sprache)}</small>
            {w.geuebt > 0 && (
              <small>
                {w.geuebt} {pl(sprache, w.geuebt, "mal richtig geübt", "mal richtig geübt", "time practiced correctly", "times practiced correctly")}
              </small>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

/**
 * UI5: one word at a time, look, cover, write from memory, check. Only the right spelling is shown,
 * never his old one, so the wrong picture is not practised. Every check goes into the log (UI5b);
 * the words are fixed at the start, so the list changing meanwhile never moves the round.
 */
export function UebenAbfrage({ woerter: start, onEnde }: { woerter: string[]; onEnde: () => void }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [woerter] = useState(start);
  const [nr, setNr] = useState(0);
  const [phase, setPhase] = useState<"sehen" | "schreiben" | "geprueft">("sehen");
  const [eingabe, setEingabe] = useState("");
  const [gewusst, setGewusst] = useState(0);
  const wort = woerter[nr];
  const stimmt = eingabe.trim() === wort;

  function pruefe(e: FormEvent) {
    e.preventDefault();
    if (stimmt) setGewusst((g) => g + 1);
    setPhase("geprueft");
    // A lost line only costs this word its place in the order; practising goes on.
    schreibenGeuebt(wort, stimmt).catch(() => {});
  }

  function weiter() {
    setNr((n) => n + 1);
    setEingabe("");
    setPhase("sehen");
  }

  if (wort === undefined) {
    return (
      <section className="schreiben-rand-inhalt" data-testid="ueben-abfrage">
        <h2>{tr("Fertig", "Done")}</h2>
        <p data-testid="ueben-ende">
          {tr(`${gewusst} von ${woerter.length} richtig geschrieben.`, `${gewusst} of ${woerter.length} spelled correctly.`)}
        </p>
        <div>
          <button type="button" className="primaer" autoFocus onClick={onEnde}>
            {tr("Zur Liste", "Back to list")}
          </button>
        </div>
      </section>
    );
  }
  return (
    <section className="schreiben-rand-inhalt" data-testid="ueben-abfrage">
      <h2>{tr("Wörter zum Üben", "Words to practice")}</h2>
      <p className="leise klein">
        {tr(`Wort ${nr + 1} von ${woerter.length}`, `Word ${nr + 1} of ${woerter.length}`)}
      </p>
      {phase === "sehen" && (
        <>
          <p className="ueben-wort" data-testid="ueben-zeige">
            {wort}
          </p>
          <div className="auftrag-knoepfe">
            <button type="button" className="primaer" autoFocus onClick={() => setPhase("schreiben")}>
              {tr("Abdecken", "Cover")}
            </button>
          </div>
        </>
      )}
      {phase === "schreiben" && (
        <form className="auftrag-knoepfe" onSubmit={pruefe}>
          <input
            className="ueben-eingabe"
            aria-label={tr("Das Wort aus dem Kopf", "Type the word from memory")}
            autoFocus
            spellCheck={false}
            autoComplete="off"
            autoCapitalize="off"
            value={eingabe}
            onChange={(e) => setEingabe(e.target.value)}
          />
          <button type="submit" className="primaer">
            {tr("Prüfen", "Check")}
          </button>
        </form>
      )}
      {phase === "geprueft" && (
        <>
          <p role="status" data-testid="ueben-urteil">
            {stimmt ? tr("Richtig.", "Correct.") : tr("Noch nicht. So schreibt man es:", "Not quite. Here is the correct spelling:")}
          </p>
          {!stimmt && <p className="ueben-wort">{wort}</p>}
          <div className="auftrag-knoepfe">
            <button type="button" className="primaer" autoFocus onClick={weiter}>
              {nr + 1 < woerter.length ? tr("Nächstes Wort", "Next word") : tr("Fertig", "Done")}
            </button>
          </div>
        </>
      )}
      <div>
        <button type="button" className="verweis" onClick={onEnde}>
          {tr("Aufhören", "Stop")}
        </button>
      </div>
    </section>
  );
}

/** The list for the margin and its length for the coach line. */
export function useUeben(offen: boolean, version: number): SchreibUebWort[] | null {
  const [liste, setListe] = useState<SchreibUebWort[] | null>(null);
  useEffect(() => {
    let lebt = true;
    schreibenUeben().then(
      (l) => lebt && setListe(l),
      () => lebt && setListe(null),
    );
    return () => {
      lebt = false;
    };
  }, [offen, version]);
  return liste;
}
