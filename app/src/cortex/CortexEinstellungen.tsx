import { useEffect, useId, useRef, useState, type FormEvent, type KeyboardEvent, type MutableRefObject } from "react";
import { Hilfe } from "../design/Hilfe";
import { istAltGr } from "../layout/tastatur";
import {
  behaltensratenLesen,
  behaltensratenSetzen,
  grenzeJeTagLesen,
  grenzeTagSetzen,
  kapitelGraphLesen,
  quellenRang,
  quellenRangSetzen,
  skriptCacheLesen,
  skriptCacheStatus,
  skriptNotationsDeltaSetzen,
  skriptVorverarbeiten,
  type Behaltensraten,
  type QuellenRang,
  type SkriptVorverarbeitungStatus,
  type Wichtigkeit,
} from "./befehle";
import { rateAusEingabe, rateText, STUFEN, tagAusEingabe, WOCHENTAGE } from "./darstellung";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./cortex.css";

type Meldung = { text: string; fehler: boolean } | null;

const STUFEN_EN: Record<Wichtigkeit, string> = {
  muss: "Must know",
  behalten: "Remember",
  nicht_vergessen: "Don't forget",
};

const WOCHENTAGE_EN = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"] as const;

function stufeLabel(sprache: AppSprache, wert: Wichtigkeit, de: string): string {
  return sprache === "en" ? (STUFEN_EN[wert] ?? de) : de;
}

function wochentagLabel(sprache: AppSprache, index: number, de: string): string {
  return sprache === "en" ? (WOCHENTAGE_EN[index] ?? de) : de;
}

/** The target retention of the three importances, saved together. */
export function StufenZahlen() {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [eingabe, setEingabe] = useState<Record<Wichtigkeit, string> | null>(null);
  const [meldung, setMeldung] = useState<Meldung>(null);

  useEffect(() => {
    let aktiv = true;
    behaltensratenLesen().then(
      (r) =>
        aktiv && setEingabe({ muss: rateText(r.muss), behalten: rateText(r.behalten), nicht_vergessen: rateText(r.nicht_vergessen) }),
      (e) => aktiv && setMeldung({ text: String(e), fehler: true }),
    );
    return () => {
      aktiv = false;
    };
  }, []);

  async function speichere(e: FormEvent) {
    e.preventDefault();
    if (!eingabe) return;
    const raten: Partial<Behaltensraten> = {};
    for (const s of STUFEN) {
      const g = rateAusEingabe(eingabe[s.wert]);
      if ("fehler" in g) {
        setMeldung({ text: `${stufeLabel(sprache, s.wert, s.name)}: ${g.fehler}`, fehler: true });
        return;
      }
      raten[s.wert] = g.rate;
    }
    try {
      await behaltensratenSetzen(raten as Behaltensraten);
      setMeldung({ text: tr("Gespeichert.", "Saved."), fehler: false });
    } catch (err) {
      setMeldung({ text: String(err), fehler: true });
    }
  }

  return (
    <form onSubmit={(e) => void speichere(e)} data-testid="stufen-zahlen">
      {STUFEN.map((s) => (
        <div className="einstellung" key={s.wert}>
          <div className="einstellung-text">
            <label className="einstellung-name" htmlFor={`rate-${s.wert}`}>
              {stufeLabel(sprache, s.wert, s.name)}
            </label>
          </div>
          <div className="einstellung-wert">
            <input
              id={`rate-${s.wert}`}
              inputMode="decimal"
              autoComplete="off"
              size={5}
              value={eingabe?.[s.wert] ?? ""}
              disabled={!eingabe}
              onChange={(e) => {
                setEingabe((alt) => alt && { ...alt, [s.wert]: e.target.value });
                setMeldung(null);
              }}
            />
          </div>
        </div>
      ))}
      <div className="zeile-knoepfe">
        <button type="submit" disabled={!eingabe}>
          {tr("Speichern", "Save")}
        </button>
        <span className={meldung?.fehler ? "klein fehler" : "klein gedaempft"} aria-live="polite">
          {meldung?.text}
        </span>
      </div>
    </form>
  );
}

/** One limit per weekday, saved on leaving a field; empty means the daily limit. */
export function LernzeitJeTag() {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [eingabe, setEingabe] = useState<string[] | null>(null);
  const [gespeichert, setGespeichert] = useState<(number | null)[]>([]);
  const [meldung, setMeldung] = useState<Meldung>(null);

  useEffect(() => {
    let aktiv = true;
    grenzeJeTagLesen().then(
      (t) => {
        if (!aktiv) return;
        setGespeichert(t);
        setEingabe(t.map((m) => (m === null ? "" : String(m))));
      },
      (e) => aktiv && setMeldung({ text: String(e), fehler: true }),
    );
    return () => {
      aktiv = false;
    };
  }, []);

  async function speichere(tag: number, text: string) {
    const tagName = wochentagLabel(sprache, tag, WOCHENTAGE[tag]);
    const g = tagAusEingabe(text);
    if ("fehler" in g) {
      setMeldung({ text: `${tagName}: ${g.fehler}`, fehler: true });
      return;
    }
    if (g.minuten === gespeichert[tag]) return;
    try {
      await grenzeTagSetzen(tag, g.minuten);
      setGespeichert((alt) => alt.map((m, i) => (i === tag ? g.minuten : m)));
      setMeldung({ text: tr(`${tagName} gespeichert.`, `${tagName} saved.`), fehler: false });
    } catch (err) {
      setMeldung({ text: String(err), fehler: true });
    }
  }

  return (
    <div className="stapel" data-testid="lernzeit-je-tag">
      <Hilfe
        name={tr("Lernzeit je Wochentag", "Study time per weekday")}
        text={tr(
          "Minuten für diesen Wochentag, für alle Geräte. Leer: es gilt die Tagesobergrenze. 0: ein freier Tag.",
          "Minutes for this weekday, across all devices. Empty: uses the daily cap. 0: day off.",
        )}
      >
        <span className="einstellung-name">{tr("Lernzeit je Wochentag", "Study time per weekday")}</span>
      </Hilfe>
      <div className="cortex-wochentage">
        {WOCHENTAGE.map((name, i) => {
          const label = wochentagLabel(sprache, i, name);
          return (
            <label key={name}>
              <span className="klein">{label}</span>
              <span className="minuten-feld">
                <input
                  inputMode="numeric"
                  autoComplete="off"
                  placeholder="–"
                  aria-label={tr(`Lernzeit am ${label} in Minuten`, `Study time on ${label} in minutes`)}
                  value={eingabe?.[i] ?? ""}
                  disabled={!eingabe}
                  onChange={(e) => {
                    const wert = e.target.value;
                    setEingabe((alt) => alt && alt.map((x, k) => (k === i ? wert : x)));
                    setMeldung(null);
                  }}
                  onBlur={(e) => void speichere(i, e.target.value)}
                />
                <span className="gedaempft">min</span>
              </span>
            </label>
          );
        })}
      </div>
      <p className={meldung?.fehler ? "klein fehler" : "klein gedaempft"} aria-live="polite">
        {meldung?.text}
      </p>
    </div>
  );
}

const kurzQuelle = (pfad: string) => pfad.split("/").at(-1)?.trim().toLowerCase() ?? "";
const dateiname = (pfad: string) => pfad.split("/").at(-1) ?? pfad;

/** Status, preprocessing trigger, and compact notation-delta editor for the Prio-1 main script. */
function SkriptCacheStand({
  quelle,
  dateiVault,
  cortexOrdner,
  autoStartRef,
}: {
  quelle: string;
  dateiVault?: string;
  cortexOrdner?: string;
  autoStartRef: MutableRefObject<string | null>;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const deltaId = useId();
  const aktivRef = useRef(true);
  const ordnerRef = useRef({ dateiVault, cortexOrdner });
  ordnerRef.current = { dateiVault, cortexOrdner };
  const [status, setStatus] = useState<SkriptVorverarbeitungStatus | null>(null);
  const [graphKanten, setGraphKanten] = useState(0);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [offen, setOffen] = useState(false);
  const [zeilenText, setZeilenText] = useState("");
  const [speichert, setSpeichert] = useState(false);
  const [meldung, setMeldung] = useState<Meldung>(null);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
    };
  }, []);

  async function vorverarbeiten(ziel: string, istAktiv: () => boolean) {
    setLaeuft(true);
    setMeldung(null);
    setLadeFehler(null);
    try {
      const { dateiVault: vault, cortexOrdner: ordner } = ordnerRef.current;
      const cache = await skriptVorverarbeiten(ziel, vault, ordner);
      if (!istAktiv()) return;
      setZeilenText((cache.notations_delta ?? []).join("\n"));
      const neu = await skriptCacheStatus(ziel);
      if (!istAktiv()) return;
      setStatus(neu);
      kapitelGraphLesen(ziel).then(
        (g) => istAktiv() && setGraphKanten(g?.kanten?.length ?? 0),
        () => {},
      );
      setMeldung({ text: tr("Skript-Cache aktualisiert.", "Script cache updated."), fehler: false });
    } catch (e) {
      if (istAktiv()) setMeldung({ text: String(e), fehler: true });
    } finally {
      if (istAktiv()) setLaeuft(false);
    }
  }

  useEffect(() => {
    let aktiv = true;
    setStatus(null);
    setGraphKanten(0);
    setLadeFehler(null);
    setLaeuft(false);
    setOffen(false);
    setZeilenText("");
    setMeldung(null);
    const sollStarten = autoStartRef.current === quelle;
    if (sollStarten) autoStartRef.current = null;
    skriptCacheStatus(quelle)
      .then(async (st) => {
        if (!aktiv) return;
        setStatus(st);
        if (st.status === "aktuell") {
          const cache = await skriptCacheLesen(quelle);
          if (aktiv) setZeilenText((cache?.notations_delta ?? []).join("\n"));
          kapitelGraphLesen(quelle).then(
            (g) => aktiv && setGraphKanten(g?.kanten?.length ?? 0),
            () => {},
          );
        } else if (sollStarten) {
          await vorverarbeiten(quelle, () => aktiv);
        }
      })
      .catch((e) => aktiv && setLadeFehler(String(e)));
    return () => {
      aktiv = false;
    };
  }, [quelle, autoStartRef]);

  async function deltaSpeichern(e: FormEvent) {
    e.preventDefault();
    const zeilen = zeilenText
      .split(/\r?\n/)
      .map((z) => z.trim())
      .filter(Boolean);
    setSpeichert(true);
    setMeldung(null);
    try {
      const sauber = await skriptNotationsDeltaSetzen(quelle, zeilen, dateiVault, cortexOrdner);
      if (!aktivRef.current) return;
      setZeilenText(sauber.join("\n"));
      const neu = await skriptCacheStatus(quelle);
      if (!aktivRef.current) return;
      setStatus(neu);
      setOffen(false);
      setMeldung({ text: tr("Notations-Delta gespeichert.", "Notation delta saved."), fehler: false });
    } catch (err) {
      if (aktivRef.current) setMeldung({ text: String(err), fehler: true });
    } finally {
      if (aktivRef.current) setSpeichert(false);
    }
  }

  const name = dateiname(quelle);
  return (
    <div className="stapel" data-testid="skript-cache-status">
      <div className="zeile-knoepfe">
        <span className="klein gedaempft" aria-live="polite">
          {laeuft
            ? tr(`Skript-Cache (${name}): wird vorbereitet …`, `Script cache (${name}): preparing …`)
            : ladeFehler
              ? tr(`Skript-Cache (${name}): Status nicht lesbar`, `Script cache (${name}): status unreadable`)
              : !status
                ? tr(`Skript-Cache (${name}): wird geprüft …`, `Script cache (${name}): checking …`)
                : status.status === "aktuell"
                  ? tr(
                      `Skript-Cache aktuell (${status.toc_eintraege} Kap., ${status.formeln_anzahl} Formeln${graphKanten > 0 ? `, ${graphKanten} Voraussetzungen` : ""})`,
                      `Script cache up to date (${status.toc_eintraege} ch., ${status.formeln_anzahl} formulas${graphKanten > 0 ? `, ${graphKanten} prerequisites` : ""})`,
                    )
                  : status.status === "veraltet"
                    ? tr("Skript-Cache veraltet", "Script cache outdated")
                    : tr("Skript-Cache fehlt", "Script cache missing")}
        </span>
        <button type="button" disabled={laeuft || speichert} onClick={() => void vorverarbeiten(quelle, () => aktivRef.current)}>
          {status?.status === "aktuell" ? tr("Neu analysieren", "Re-analyze") : tr("Vorbereiten", "Prepare")}
        </button>
        <button
          type="button"
          disabled={laeuft || speichert}
          onClick={() => {
            setOffen((alt) => !alt);
            setMeldung(null);
          }}
        >
          {tr("Notation korrigieren", "Correct notation")}
        </button>
      </div>
      {offen && (
        <form className="cortex-notations-delta" onSubmit={(e) => void deltaSpeichern(e)}>
          <label className="klein gedaempft" htmlFor={deltaId}>
            {tr(
              "Notations-Delta (eine Abweichung je Zeile, höchstens 12 Zeilen)",
              "Notation delta (one override per line, max 12 lines)",
            )}
          </label>
          <textarea
            id={deltaId}
            rows={4}
            value={zeilenText}
            disabled={speichert}
            placeholder={tr("z. B. U statt V für Potential", "e.g. U instead of V for potential")}
            onChange={(e) => {
              setZeilenText(e.target.value);
              setMeldung(null);
            }}
          />
          <div className="zeile-knoepfe">
            <button type="submit" disabled={speichert}>
              {tr("Notation speichern", "Save notation")}
            </button>
            <button type="button" disabled={speichert} onClick={() => setOffen(false)}>
              {tr("Abbrechen", "Cancel")}
            </button>
          </div>
        </form>
      )}
      {ladeFehler && (
        <p className="klein fehler" role="alert">
          {ladeFehler}
        </p>
      )}
      {meldung && (
        <p className={meldung.fehler ? "klein fehler" : "klein gedaempft"} role={meldung.fehler ? "alert" : undefined} aria-live={meldung.fehler ? undefined : "polite"}>
          {meldung.text}
        </p>
      )}
    </div>
  );
}

/** Orders the PDF sources of one subject (`rangfolge:` in `leseplan.md` and `hauptskriptum` in `fach.md`). */
export function QuellenPriorisierung({
  fachId,
  dateiVault,
  cortexOrdner,
  onGeaendert,
}: {
  fachId: string;
  dateiVault?: string;
  cortexOrdner?: string;
  onGeaendert?: () => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [daten, setDaten] = useState<QuellenRang | null>(null);
  const [ladeFehler, setLadeFehler] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<Meldung>(null);
  const [speichert, setSpeichert] = useState(false);
  const sperre = useRef(false);
  const autoStartRef = useRef<string | null>(null);

  useEffect(() => {
    let aktiv = true;
    setDaten(null);
    setLadeFehler(null);
    setMeldung(null);
    autoStartRef.current = null;
    quellenRang(fachId).then(
      (r) => aktiv && setDaten(r),
      (e) => aktiv && setLadeFehler(String(e)),
    );
    return () => {
      aktiv = false;
    };
  }, [fachId]);

  async function speichern(neu: string[], hauptskriptum: string | null, erfolg: string) {
    if (sperre.current) return;
    sperre.current = true;
    setSpeichert(true);
    setMeldung(null);
    const altesHaupt = daten?.hauptskriptum ?? null;
    try {
      const stand = await quellenRangSetzen(fachId, neu, hauptskriptum);
      // Only trigger automatic preprocessing when the Prio-1 main script actually changed.
      autoStartRef.current = hauptskriptum !== null && hauptskriptum !== altesHaupt ? hauptskriptum : null;
      setDaten(stand);
      setMeldung({ text: erfolg, fehler: false });
      onGeaendert?.();
    } catch (e) {
      setMeldung({ text: String(e), fehler: true });
    } finally {
      sperre.current = false;
      setSpeichert(false);
    }
  }

  function verschiebe(index: number, delta: -1 | 1) {
    if (!daten) return;
    const ziel = index + delta;
    if (ziel < 0 || ziel >= daten.quellen.length) return;
    const neu = [...daten.quellen];
    [neu[index], neu[ziel]] = [neu[ziel], neu[index]];
    // Keep a pinned main script on Prio 1 so reloading does not undo moving another PDF to the top.
    const haupt = daten.hauptskriptum !== null ? neu[0] : null;
    void speichern(neu, haupt, tr("Rangfolge gespeichert.", "Order saved."));
  }

  function alsHauptskriptum(index: number) {
    if (!daten || index < 0 || index >= daten.quellen.length) return;
    const ziel = daten.quellen[index];
    const neu = [ziel, ...daten.quellen.filter((_, i) => i !== index)];
    void speichern(neu, ziel, tr("Hauptskriptum gespeichert.", "Main script saved."));
  }

  function aufTaste(e: KeyboardEvent<HTMLLIElement>, index: number) {
    if (!e.altKey || istAltGr(e) || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
    e.preventDefault();
    verschiebe(index, e.key === "ArrowUp" ? -1 : 1);
  }

  return (
    <section className="stapel cortex-quellen-bereich" data-testid="quellen-priorisierung" aria-labelledby={`quellen-titel-${fachId}`}>
      <h3 id={`quellen-titel-${fachId}`}>
        <Hilfe
          name={tr("Quellen-Priorisierung", "Source prioritization")}
          text={tr(
            "Reihenfolge der PDF-Quellen für Suche, Notation und Übungshilfe. Platz 1 bzw. das Hauptskriptum hat Vorrang. Alt+↑/↓ verschiebt den markierten Eintrag.",
            "Order of PDF sources for search, notation, and exercise help. Rank 1 or the main script takes precedence. Alt+↑/↓ moves the focused entry.",
          )}
        >
          {tr("Quellen-Priorisierung", "Source prioritization")}
        </Hilfe>
      </h3>
      {ladeFehler ? (
        <p className="klein fehler" role="alert">
          {tr(`Die Quellen-Rangfolge ließ sich nicht lesen: ${ladeFehler}`, `Could not load source order: ${ladeFehler}`)}
        </p>
      ) : !daten ? (
        <p className="klein gedaempft">{tr("Quellen werden gelesen …", "Loading sources …")}</p>
      ) : daten.quellen.length === 0 ? (
        <p className="klein gedaempft">
          {tr(
            "Noch keine PDF-Quellen zugeordnet (z. B. über den Leseplan oder ein Hauptskriptum).",
            "No PDF sources assigned yet (e.g. via the reading plan or a main script).",
          )}
        </p>
      ) : (
        <ol className="cortex-quellen" aria-label={tr("Rangfolge der PDF-Quellen", "Order of PDF sources")}>
          {daten.quellen.map((quelle, i) => {
            const name = dateiname(quelle);
            const istHaupt = daten.hauptskriptum !== null && kurzQuelle(daten.hauptskriptum) === kurzQuelle(quelle);
            return (
              <li className="cortex-quelle" key={quelle} data-quelle={quelle} onKeyDown={(e) => aufTaste(e, i)}>
                <span className="cortex-quelle-rang">
                  Prio {i + 1}
                  {istHaupt ? tr(" · Hauptskriptum", " · Main script") : ""}
                </span>
                <span className="cortex-quelle-name">
                  <span>{name}</span>
                  {quelle.includes("/") && <span className="klein gedaempft cortex-quelle-pfad">{quelle}</span>}
                </span>
                <span className="cortex-quelle-knoepfe">
                  <button
                    type="button"
                    aria-label={tr(`${name} nach oben (Alt+↑)`, `Move ${name} up (Alt+↑)`)}
                    disabled={speichert || i === 0}
                    onClick={() => verschiebe(i, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={tr(`${name} nach unten (Alt+↓)`, `Move ${name} down (Alt+↓)`)}
                    disabled={speichert || i === daten.quellen.length - 1}
                    onClick={() => verschiebe(i, 1)}
                  >
                    ↓
                  </button>
                  {!(istHaupt && i === 0) && (
                    <button type="button" disabled={speichert} onClick={() => alsHauptskriptum(i)}>
                      {tr("Als Hauptskriptum (Prio 1) setzen", "Set as main script (Prio 1)")}
                    </button>
                  )}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {daten?.hauptskriptum && (
        <SkriptCacheStand
          quelle={daten.hauptskriptum}
          dateiVault={dateiVault}
          cortexOrdner={cortexOrdner}
          autoStartRef={autoStartRef}
        />
      )}
      {meldung && (
        <p className={meldung.fehler ? "klein fehler" : "klein gedaempft"} role={meldung.fehler ? "alert" : undefined} aria-live={meldung.fehler ? undefined : "polite"}>
          {meldung.text}
        </p>
      )}
    </section>
  );
}
