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
import "./cortex.css";

type Meldung = { text: string; fehler: boolean } | null;

/** The target retention of the three importances, saved together. */
export function StufenZahlen() {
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
        setMeldung({ text: `${s.name}: ${g.fehler}`, fehler: true });
        return;
      }
      raten[s.wert] = g.rate;
    }
    try {
      await behaltensratenSetzen(raten as Behaltensraten);
      setMeldung({ text: "Gespeichert.", fehler: false });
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
              {s.name}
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
          Speichern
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
    const g = tagAusEingabe(text);
    if ("fehler" in g) {
      setMeldung({ text: `${WOCHENTAGE[tag]}: ${g.fehler}`, fehler: true });
      return;
    }
    if (g.minuten === gespeichert[tag]) return;
    try {
      await grenzeTagSetzen(tag, g.minuten);
      setGespeichert((alt) => alt.map((m, i) => (i === tag ? g.minuten : m)));
      setMeldung({ text: `${WOCHENTAGE[tag]} gespeichert.`, fehler: false });
    } catch (err) {
      setMeldung({ text: String(err), fehler: true });
    }
  }

  return (
    <div className="stapel" data-testid="lernzeit-je-tag">
      <Hilfe name="Lernzeit je Wochentag" text="Minuten für diesen Wochentag, für alle Geräte. Leer: es gilt die Tagesobergrenze. 0: ein freier Tag.">
        <span className="einstellung-name">Lernzeit je Wochentag</span>
      </Hilfe>
      <div className="cortex-wochentage">
        {WOCHENTAGE.map((name, i) => (
          <label key={name}>
            <span className="klein">{name}</span>
            <span className="minuten-feld">
              <input
                inputMode="numeric"
                autoComplete="off"
                placeholder="–"
                aria-label={`Lernzeit am ${name} in Minuten`}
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
        ))}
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
      setMeldung({ text: "Skript-Cache aktualisiert.", fehler: false });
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
      setMeldung({ text: "Notations-Delta gespeichert.", fehler: false });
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
            ? `Skript-Cache (${name}): wird vorbereitet …`
            : ladeFehler
              ? `Skript-Cache (${name}): Status nicht lesbar`
              : !status
                ? `Skript-Cache (${name}): wird geprüft …`
                : status.status === "aktuell"
                  ? `Skript-Cache aktuell (${status.toc_eintraege} Kap., ${status.formeln_anzahl} Formeln${graphKanten > 0 ? `, ${graphKanten} Voraussetzungen` : ""})`
                  : status.status === "veraltet"
                    ? "Skript-Cache veraltet"
                    : "Skript-Cache fehlt"}
        </span>
        <button type="button" disabled={laeuft || speichert} onClick={() => void vorverarbeiten(quelle, () => aktivRef.current)}>
          {status?.status === "aktuell" ? "Neu analysieren" : "Vorbereiten"}
        </button>
        <button
          type="button"
          disabled={laeuft || speichert}
          onClick={() => {
            setOffen((alt) => !alt);
            setMeldung(null);
          }}
        >
          Notation korrigieren
        </button>
      </div>
      {offen && (
        <form className="cortex-notations-delta" onSubmit={(e) => void deltaSpeichern(e)}>
          <label className="klein gedaempft" htmlFor={deltaId}>
            Notations-Delta (eine Abweichung je Zeile, höchstens 12 Zeilen)
          </label>
          <textarea
            id={deltaId}
            rows={4}
            value={zeilenText}
            disabled={speichert}
            placeholder="z. B. U statt V für Potential"
            onChange={(e) => {
              setZeilenText(e.target.value);
              setMeldung(null);
            }}
          />
          <div className="zeile-knoepfe">
            <button type="submit" disabled={speichert}>
              Notation speichern
            </button>
            <button type="button" disabled={speichert} onClick={() => setOffen(false)}>
              Abbrechen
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
    void speichern(neu, haupt, "Rangfolge gespeichert.");
  }

  function alsHauptskriptum(index: number) {
    if (!daten || index < 0 || index >= daten.quellen.length) return;
    const ziel = daten.quellen[index];
    const neu = [ziel, ...daten.quellen.filter((_, i) => i !== index)];
    void speichern(neu, ziel, "Hauptskriptum gespeichert.");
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
          name="Quellen-Priorisierung"
          text="Reihenfolge der PDF-Quellen für Suche, Notation und Übungshilfe. Platz 1 bzw. das Hauptskriptum hat Vorrang. Alt+↑/↓ verschiebt den markierten Eintrag."
        >
          Quellen-Priorisierung
        </Hilfe>
      </h3>
      {ladeFehler ? (
        <p className="klein fehler" role="alert">
          Die Quellen-Rangfolge ließ sich nicht lesen: {ladeFehler}
        </p>
      ) : !daten ? (
        <p className="klein gedaempft">Quellen werden gelesen …</p>
      ) : daten.quellen.length === 0 ? (
        <p className="klein gedaempft">Noch keine PDF-Quellen zugeordnet (z. B. über den Leseplan oder ein Hauptskriptum).</p>
      ) : (
        <ol className="cortex-quellen" aria-label="Rangfolge der PDF-Quellen">
          {daten.quellen.map((quelle, i) => {
            const name = dateiname(quelle);
            const istHaupt = daten.hauptskriptum !== null && kurzQuelle(daten.hauptskriptum) === kurzQuelle(quelle);
            return (
              <li className="cortex-quelle" key={quelle} data-quelle={quelle} onKeyDown={(e) => aufTaste(e, i)}>
                <span className="cortex-quelle-rang">
                  Prio {i + 1}
                  {istHaupt ? " · Hauptskriptum" : ""}
                </span>
                <span className="cortex-quelle-name">
                  <span>{name}</span>
                  {quelle.includes("/") && <span className="klein gedaempft cortex-quelle-pfad">{quelle}</span>}
                </span>
                <span className="cortex-quelle-knoepfe">
                  <button
                    type="button"
                    aria-label={`${name} nach oben (Alt+↑)`}
                    disabled={speichert || i === 0}
                    onClick={() => verschiebe(i, -1)}
                  >
                    ↑
                  </button>
                  <button
                    type="button"
                    aria-label={`${name} nach unten (Alt+↓)`}
                    disabled={speichert || i === daten.quellen.length - 1}
                    onClick={() => verschiebe(i, 1)}
                  >
                    ↓
                  </button>
                  {!(istHaupt && i === 0) && (
                    <button type="button" disabled={speichert} onClick={() => alsHauptskriptum(i)}>
                      Als Hauptskriptum (Prio 1) setzen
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
