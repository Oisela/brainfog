import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { FachZeile, Uebersicht } from "../api";
import { kapitelVon, naechstesThema, themaNummer } from "../ansichten/faecher-darstellung";
import { StufenMarke } from "../ansichten/Stufen";
import { zeigeImTutor } from "../buehne/lokal";
import { obersterDialog } from "../design/Dialog";
import { Hilfe } from "../design/Hilfe";
import { useNavigation } from "../layout/navigation";
import { istTextfeld } from "../layout/tastatur";
import { tauriAblageApi, type AblageApi } from "./api";
import { alleDinge, KEINE_DATEN, regal, REGAL, SPROSSEN, type Ding, type FachDaten } from "./regal";
import "./ablage.css";

/** Below this the column covers the sheet (as in `ablage.css`). */
const SCHMAL = "(max-width: 860px)";

/** Where he was, so coming back from the tutor shows the same sheet. */
let zuletzt: { fach: string; thema: string | null } | null = null;

/** The first topic not on A yet, or the first one; the whole subject when it has none. */
function startThema(f: FachZeile): string | null {
  return (naechstesThema(f.themen) ?? f.themen[0])?.id ?? null;
}

/** ↑/↓ walk the buttons of one list (the topics, or one compartment with its parts). */
function pfeil(e: KeyboardEvent<HTMLElement>) {
  if ((e.key !== "ArrowDown" && e.key !== "ArrowUp") || e.altKey || e.ctrlKey || e.metaKey) return;
  const liste = (e.target as HTMLElement).closest("[data-liste]");
  if (!liste || !(e.target as HTMLElement).matches(".pf")) return;
  const knoepfe = [...liste.querySelectorAll<HTMLButtonElement>("button.pf")];
  const ziel = knoepfe[knoepfe.indexOf(e.target as HTMLButtonElement) + (e.key === "ArrowDown" ? 1 : -1)];
  if (!ziel) return;
  e.preventDefault();
  ziel.focus();
}

/** The ladder of a topic. The core does not report its four rungs yet, so none is guessed. */
function Leiter() {
  return (
    <div className="ablage-leiter">
      <ul aria-label="Lernstand">
        {SPROSSEN.map((s) => (
          <li key={s} aria-label={`${s}: ${KEINE_DATEN}`}>
            {s}
          </li>
        ))}
      </ul>
      <Hilfe
        name="Lernstand"
        text="Die vier Sprossen zeigen, wie weit du ein Thema kannst; die letzte heißt: du rechnest die Aufgabe selbst. Der Kern liefert sie noch nicht, darum steht hier nichts Geschätztes."
      >
        <span className="klein gedaempft">{KEINE_DATEN}</span>
      </Hilfe>
    </div>
  );
}

interface Props {
  api?: AblageApi;
}

/**
 * The Ablage (UI-G-7, entwuerfe/gesamt): what the tutor builds and brings back, by subject and
 * topic, in four fixed compartments. Learning happens in the tutor; here one grip opens a thing
 * there. Everything shown comes from core commands; nothing here computes a state.
 */
export function Ablage({ api = tauriAblageApi }: Props) {
  const { geheZu } = useNavigation();
  const [uebersicht, setUebersicht] = useState<Uebersicht | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [ort, setOrt] = useState(zuletzt);
  const [daten, setDaten] = useState<(FachDaten & { fehler: string[] }) | null>(null);
  const [wahl, setWahl] = useState<string | null>(null);
  const [meldung, setMeldung] = useState<{ id: string; text: string } | null>(null);
  const [oeffnetId, setOeffnetId] = useState<string | null>(null);
  // `null`: as the width decides (open beside the sheet, closed on a narrow window).
  const [spalte, setSpalte] = useState<"auf" | "zu" | null>(null);

  const aktivRef = useRef(true);
  const uebersichtSeqRef = useRef(0);
  const fachSeqRef = useRef(0);
  const oeffneSeqRef = useRef(0);
  const oeffneLaufRef = useRef(false);

  useEffect(() => {
    aktivRef.current = true;
    return () => {
      aktivRef.current = false;
      uebersichtSeqRef.current += 1;
      fachSeqRef.current += 1;
      oeffneSeqRef.current += 1;
      oeffneLaufRef.current = false;
    };
  }, []);

  useEffect(() => {
    const seq = ++uebersichtSeqRef.current;
    setFehler(null);
    api.uebersicht().then(
      (u) => {
        if (aktivRef.current && uebersichtSeqRef.current === seq) setUebersicht(u);
      },
      (e) => {
        if (aktivRef.current && uebersichtSeqRef.current === seq) setFehler(String(e));
      },
    );
    return () => {
      uebersichtSeqRef.current += 1;
    };
  }, [api]);

  const fach: FachZeile | null = uebersicht?.faecher.find((f) => f.id === ort?.fach) ?? uebersicht?.faecher[0] ?? null;
  const thema = fach && ort?.fach === fach.id ? ort.thema : fach ? startThema(fach) : null;

  useEffect(() => {
    const seq = ++fachSeqRef.current;
    if (!fach) {
      setDaten(null);
      return;
    }
    zuletzt = { fach: fach.id, thema };
    setDaten(null);
    api.fach(fach.id).then(
      (d) => {
        if (aktivRef.current && fachSeqRef.current === seq) setDaten(d);
      },
      (e) => {
        if (aktivRef.current && fachSeqRef.current === seq) setFehler(String(e));
      },
    );
    return () => {
      fachSeqRef.current += 1;
    };
  }, [api, fach?.id]);

  const faecher = useMemo(() => (daten ? regal(daten, thema) : null), [daten, thema]);
  const gewaehlt = useMemo(
    () => (faecher && wahl ? (alleDinge(faecher).find((d) => d.id === wahl) ?? null) : null),
    [faecher, wahl],
  );
  const kapitel = useMemo(() => (fach ? kapitelVon(fach.themen) : []), [fach]);

  async function oeffne(d: Ding) {
    if (!d.ziel || oeffneLaufRef.current) return;
    oeffneLaufRef.current = true;
    const seq = ++oeffneSeqRef.current;
    setOeffnetId(d.id);
    setMeldung(null);
    try {
      const befehl = await api.befehl(d.ziel);
      if (!aktivRef.current || oeffneSeqRef.current !== seq) return;
      zeigeImTutor(befehl);
      geheZu("tutor");
    } catch (e) {
      if (!aktivRef.current || oeffneSeqRef.current !== seq) return;
      setMeldung({ id: d.id, text: String(e) });
    } finally {
      if (oeffneSeqRef.current === seq) {
        oeffneLaufRef.current = false;
        if (aktivRef.current) setOeffnetId(null);
      }
    }
  }
  const oeffneRef = useRef(oeffne);
  oeffneRef.current = oeffne;
  const gewaehltRef = useRef(gewaehlt);
  gewaehltRef.current = gewaehlt;

  function spalteUm() {
    const schmal = !!window.matchMedia?.(SCHMAL).matches;
    setSpalte(spalte === "auf" || (spalte === null && !schmal) ? "zu" : "auf");
  }
  const spalteUmRef = useRef(spalteUm);
  spalteUmRef.current = spalteUm;

  // T opens the selected thing, U the column: the design's two keys of the Ablage.
  useEffect(() => {
    function onKey(e: globalThis.KeyboardEvent) {
      if (e.defaultPrevented || e.repeat || e.altKey || e.ctrlKey || e.metaKey || istTextfeld(e.target)) return;
      if (obersterDialog()) return;
      const k = e.key.toLowerCase();
      if (k === "t" && gewaehltRef.current?.ziel) {
        e.preventDefault();
        void oeffneRef.current(gewaehltRef.current);
      } else if (k === "u") {
        e.preventDefault();
        spalteUmRef.current();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function waehleOrt(fachId: string, themaId: string | null) {
    oeffneSeqRef.current += 1;
    oeffneLaufRef.current = false;
    setOeffnetId(null);
    setOrt({ fach: fachId, thema: themaId });
    zuletzt = { fach: fachId, thema: themaId };
    setWahl(null);
    setMeldung(null);
    // On a narrow window the column covers the sheet; choosing is what it was opened for.
    if (spalte === "auf" && window.matchMedia?.(SCHMAL).matches) setSpalte(null);
  }

  if (fehler || !uebersicht) {
    return (
      <section className="ansicht">
        {fehler ? (
          <p className="fehler" role="alert">
            {fehler}
          </p>
        ) : (
          <p className="gedaempft">Die Ablage lädt …</p>
        )}
      </section>
    );
  }
  if (!fach) {
    return (
      <section className="ansicht">
        <h1>Ablage</h1>
        <p>Noch kein Fach im Vault. Leg eines an, dann liegt hier, was der Tutor dazu baut.</p>
        <button className="primaer" onClick={() => geheZu("faecher")}>
          Zu den Fächern
        </button>
      </section>
    );
  }

  const themaZeile = fach.themen.find((t) => t.id === thema) ?? null;
  const leer = fach.themen.length === 0 && !!faecher && faecher.every((f) => f.length === 0);

  function dingZeile(d: Ding) {
    const an = d.id === wahl;
    return (
      <li key={d.id} className="ablage-ding">
        <button className="pf" aria-current={an ? "true" : undefined} onClick={() => setWahl(d.id)}>
          <span className="t">
            <b>{d.titel}</b>
            {d.zusatz && <span>{d.zusatz}</span>}
          </span>
          <span className={`status status-${d.status.klasse}`}>{d.status.wort}</span>
        </button>
        {an && (
          <div className="ablage-taten">
            {d.ziel ? (
              <button className="primaer" disabled={oeffnetId !== null} onClick={() => void oeffne(d)}>
                Im Tutor öffnen <kbd>T</kbd>
              </button>
            ) : (
              <span className="klein gedaempft">{d.status.klasse === "fehler" ? "Lässt sich nicht öffnen." : "Hier gibt es nichts zu öffnen."}</span>
            )}
            {meldung?.id === d.id && (
              <span className="klein fehler" role="alert">
                {meldung.text}
              </span>
            )}
          </div>
        )}
        {d.teile && d.teile.length > 0 && <ul>{d.teile.map(dingZeile)}</ul>}
      </li>
    );
  }

  return (
    <section className="ablage" data-spalte={spalte ?? undefined} onKeyDown={pfeil}>
      <aside className="ablage-spalte" aria-label="Fächer und Themen">
        <div className="auswahl" role="group" aria-label="Fach">
            {uebersicht.faecher.map((f) => (
              <button key={f.id} aria-pressed={f.id === fach.id} title={f.titel} onClick={() => waehleOrt(f.id, startThema(f))}>
                {f.kurz ?? f.titel}
              </button>
            ))}
        </div>
        <ul className="ablage-liste" data-liste>
          <li>
            <button className="pf" aria-current={thema === null ? "true" : undefined} onClick={() => waehleOrt(fach.id, null)}>
              <span className="t">Ganzes Fach</span>
            </button>
          </li>
          {kapitel.map((k) => (
            <li key={k.schluessel}>
              <h3>{k.nr !== null ? `${k.nr} ${k.titel}` : k.titel}</h3>
              <ul>
                {k.themen.map((t) => (
                  <li key={t.id}>
                    <button className="pf" aria-current={t.id === thema ? "true" : undefined} onClick={() => waehleOrt(fach.id, t.id)}>
                      {themaNummer(t) && <span className="nr">{themaNummer(t)}</span>}
                      <span className="t">{t.titel}</span>
                      <StufenMarke stufe={t.stufe} />
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          ))}
        </ul>
        {fach.themen.length === 0 && <p className="klein gedaempft">In diesem Fach gibt es noch keine Themen.</p>}
      </aside>
      <div className="ablage-platz">
        <article className="ablage-blatt">
          <div className="ablage-kopf">
            <button className="ablage-themen-knopf" aria-expanded={spalte === "auf"} onClick={spalteUm}>
              Themen <kbd>U</kbd>
            </button>
            <h1>{themaZeile ? `${themaNummer(themaZeile)} ${themaZeile.titel}`.trim() : thema === null ? "Ganzes Fach" : fach.titel}</h1>
            {themaZeile && <Leiter />}
          </div>
          {!faecher ? (
            <p className="gedaempft">Das Fach lädt …</p>
          ) : leer ? (
            <>
              <p>Hier liegt noch nichts. Bring dem Tutor ein Skript oder ein Blatt, dann legt er Lernpfade, Tafeln und Abschnitte hier ab.</p>
              <p>
                <button className="primaer" onClick={() => geheZu("tutor")}>
                  Zum Tutor
                </button>
              </p>
            </>
          ) : (
            <div className="ablage-regal">
              {REGAL.map((name, i) => (
                <section key={name} className="ablage-fach" aria-label={name}>
                  <h2>
                    {name}
                    {faecher[i].length > 0 && <span className="klein gedaempft">{faecher[i].length}</span>}
                  </h2>
                  {faecher[i].length > 0 ? (
                    <ul className="ablage-liste" data-liste>
                      {faecher[i].map(dingZeile)}
                    </ul>
                  ) : (
                    <p className="klein gedaempft">Noch nichts.</p>
                  )}
                </section>
              ))}
            </div>
          )}
          {daten && daten.fehler.length > 0 && (
            <p className="klein fehler" role="alert">
              Nicht alles ließ sich lesen: {daten.fehler.join(" · ")}
            </p>
          )}
        </article>
      </div>
    </section>
  );
}
