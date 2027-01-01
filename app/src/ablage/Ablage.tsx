import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import type { FachZeile, Uebersicht } from "../api";
import { kapitelVon, naechstesThema, themaNummer } from "../ansichten/faecher-darstellung";
import { StufenMarke } from "../ansichten/Stufen";
import { zeigeImTutor } from "../buehne/lokal";
import { obersterDialog } from "../design/Dialog";
import { FilterLeerZustand, FilterLeiste } from "../design/FilterLeiste";
import { Hilfe } from "../design/Hilfe";
import { uebersetze, useAppSprache } from "../einstellungen/appSprache";
import { useNavigation } from "../layout/navigation";
import { istTextfeld } from "../layout/tastatur";
import { tauriAblageApi, type AblageApi } from "./api";
import {
  alleDinge,
  filtereRegal,
  keineDatenText,
  regal,
  REGAL,
  regalNamenFuer,
  sprossenFuer,
  type Ding,
  type FachDaten,
  type RegalFilter,
} from "./regal";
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
  const [sprache] = useAppSprache();
  const sprossen = sprossenFuer(sprache);
  const keineDaten = keineDatenText(sprache);
  return (
    <div className="ablage-leiter">
      <ul aria-label={uebersetze(sprache, "Lernstand", "Progress")}>
        {sprossen.map((s) => (
          <li key={s} aria-label={`${s}: ${keineDaten}`}>
            {s}
          </li>
        ))}
      </ul>
      <Hilfe
        name={uebersetze(sprache, "Lernstand", "Progress")}
        text={uebersetze(
          sprache,
          "Die vier Sprossen zeigen, wie weit du ein Thema kannst; die letzte heißt: du rechnest die Aufgabe selbst. Der Kern liefert sie noch nicht, darum steht hier nichts Geschätztes.",
          "The four rungs show how far you have mastered a topic; the last one means you solve the task on your own. The core does not report them yet, so nothing is guessed here.",
        )}
      >
        <span className="klein gedaempft">{keineDaten}</span>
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
  const [sprache] = useAppSprache();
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
  const [typFilter, setTypFilter] = useState<RegalFilter>("alle");
  const [suche, setSuche] = useState("");
  const sucheRef = useRef<HTMLInputElement>(null);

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

  const faecher = useMemo(() => (daten ? regal(daten, thema, sprache) : null), [daten, thema, sprache]);
  const suchFaecher = useMemo(() => (faecher ? filtereRegal(faecher, suche) : null), [faecher, suche]);
  const filterAktiv = typFilter !== "alle" || suche.trim().length > 0;
  const sichtbareIndizes = useMemo(() => {
    if (!suchFaecher) return [];
    if (!filterAktiv) return [0, 1, 2, 3];
    if (typFilter !== "alle") {
      const i = REGAL.indexOf(typFilter);
      return i >= 0 && suchFaecher[i].length > 0 ? [i] : [];
    }
    return [0, 1, 2, 3].filter((i) => suchFaecher[i].length > 0);
  }, [suchFaecher, filterAktiv, typFilter]);
  const gewaehlt = useMemo(() => {
    if (!suchFaecher || !wahl) return null;
    return alleDinge(sichtbareIndizes.map((i) => suchFaecher[i])).find((d) => d.id === wahl) ?? null;
  }, [suchFaecher, sichtbareIndizes, wahl]);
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
    setTypFilter("alle");
    setSuche("");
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
          <p className="gedaempft">{uebersetze(sprache, "Die Ablage lädt …", "Loading library …")}</p>
        )}
      </section>
    );
  }
  if (!fach) {
    return (
      <section className="ansicht">
        <h1>{uebersetze(sprache, "Ablage", "Library")}</h1>
        <p>
          {uebersetze(
            sprache,
            "Noch kein Fach im Vault. Leg eines an, dann liegt hier, was der Tutor dazu baut.",
            "No subject in the vault yet. Create one, and everything the tutor builds for it will appear here.",
          )}
        </p>
        <button className="primaer" onClick={() => geheZu("faecher")}>
          {uebersetze(sprache, "Zu den Fächern", "Go to subjects")}
        </button>
      </section>
    );
  }

  const regalNamen = regalNamenFuer(sprache);
  const themaZeile = fach.themen.find((t) => t.id === thema) ?? null;
  const gesamtAnzahl = faecher ? faecher.reduce((n, f) => n + f.length, 0) : 0;
  const suchGesamt = suchFaecher ? suchFaecher.reduce((n, f) => n + f.length, 0) : 0;
  const leer = fach.themen.length === 0 && !!faecher && gesamtAnzahl === 0;
  const filterZuruecksetzen = () => {
    setTypFilter("alle");
    setSuche("");
    sucheRef.current?.focus();
  };
  const aktiverFilterLabel =
    typFilter === "alle" ? undefined : regalNamen[REGAL.indexOf(typFilter)];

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
                {uebersetze(sprache, "Im Tutor öffnen", "Open in Tutor")} <kbd>T</kbd>
              </button>
            ) : (
              <span className="klein gedaempft">
                {d.status.klasse === "fehler"
                  ? uebersetze(sprache, "Lässt sich nicht öffnen.", "Cannot be opened.")
                  : uebersetze(sprache, "Hier gibt es nichts zu öffnen.", "Nothing to open here.")}
              </span>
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
      <aside className="ablage-spalte" aria-label={uebersetze(sprache, "Fächer und Themen", "Subjects and topics")}>
        <div className="auswahl" role="group" aria-label={uebersetze(sprache, "Fach", "Subject")}>
          {uebersicht.faecher.map((f) => (
            <button key={f.id} aria-pressed={f.id === fach.id} title={f.titel} onClick={() => waehleOrt(f.id, startThema(f))}>
              {f.kurz ?? f.titel}
            </button>
          ))}
        </div>
        <ul className="ablage-liste" data-liste>
          <li>
            <button className="pf" aria-current={thema === null ? "true" : undefined} onClick={() => waehleOrt(fach.id, null)}>
              <span className="t">{uebersetze(sprache, "Ganzes Fach", "Entire subject")}</span>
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
        {fach.themen.length === 0 && (
          <p className="klein gedaempft">
            {uebersetze(sprache, "In diesem Fach gibt es noch keine Themen.", "No topics in this subject yet.")}
          </p>
        )}
      </aside>
      <div className="ablage-platz">
        <article className="ablage-blatt">
          <div className="ablage-kopf">
            <button className="ablage-themen-knopf" aria-expanded={spalte === "auf"} onClick={spalteUm}>
              {uebersetze(sprache, "Themen", "Topics")} <kbd>U</kbd>
            </button>
            <h1>
              {themaZeile
                ? `${themaNummer(themaZeile)} ${themaZeile.titel}`.trim()
                : thema === null
                  ? uebersetze(sprache, "Ganzes Fach", "Entire subject")
                  : fach.titel}
            </h1>
            {themaZeile && <Leiter />}
          </div>
          {!faecher || !suchFaecher ? (
            <p className="gedaempft">{uebersetze(sprache, "Das Fach lädt …", "Loading subject …")}</p>
          ) : leer ? (
            <>
              <p>
                {uebersetze(
                  sprache,
                  "Hier liegt noch nichts. Bring dem Tutor ein Skript oder ein Blatt, dann legt er Lernpfade, Tafeln und Abschnitte hier ab.",
                  "Nothing here yet. Bring a script or exercise sheet to the tutor, and it will store learning paths, boards, and sections here.",
                )}
              </p>
              <p>
                <button className="primaer" onClick={() => geheZu("tutor")}>
                  {uebersetze(sprache, "Zum Tutor", "Go to Tutor")}
                </button>
              </p>
            </>
          ) : (
            <>
              {gesamtAnzahl > 0 && (
                <FilterLeiste
                  name="ablage"
                  optionen={[
                    { wert: "alle" as RegalFilter, label: uebersetze(sprache, "Alle", "All"), anzahl: suchGesamt },
                    ...REGAL.map((name, i) => ({
                      wert: name as RegalFilter,
                      label: regalNamen[i],
                      anzahl: suchFaecher[i].length,
                    })),
                  ]}
                  wahl={typFilter}
                  onWahl={setTypFilter}
                  wahlLabel={uebersetze(sprache, "Typ filtern", "Filter type")}
                  suche={suche}
                  onSuche={setSuche}
                  sucheLabel={uebersetze(sprache, "Ablage durchsuchen", "Search library")}
                  platzhalter={uebersetze(sprache, "Ablage durchsuchen …", "Search library …")}
                  sucheRef={sucheRef}
                />
              )}
              {filterAktiv && sichtbareIndizes.length === 0 ? (
                <FilterLeerZustand
                  name="ablage"
                  was={uebersetze(sprache, "Einträge", "items")}
                  suche={suche}
                  filter={aktiverFilterLabel}
                  onZuruecksetzen={filterZuruecksetzen}
                />
              ) : (
                <div className={sichtbareIndizes.length === 1 ? "ablage-regal ablage-regal--einzel" : "ablage-regal"}>
                  {sichtbareIndizes.map((i) => {
                    const name = regalNamen[i];
                    const liste = suchFaecher[i];
                    return (
                      <section key={REGAL[i]} className="ablage-fach" aria-label={name}>
                        <h2>
                          {name}
                          {liste.length > 0 && <span className="klein gedaempft">{liste.length}</span>}
                        </h2>
                        {liste.length > 0 ? (
                          <ul className="ablage-liste" data-liste>
                            {liste.map(dingZeile)}
                          </ul>
                        ) : (
                          <p className="klein gedaempft">{uebersetze(sprache, "Noch nichts.", "Nothing yet.")}</p>
                        )}
                      </section>
                    );
                  })}
                </div>
              )}
            </>
          )}
          {daten && daten.fehler.length > 0 && (
            <p className="klein fehler" role="alert">
              {uebersetze(sprache, "Nicht alles ließ sich lesen", "Not everything could be read")}:{" "}
              {daten.fehler.join(" · ")}
            </p>
          )}
        </article>
      </div>
    </section>
  );
}
