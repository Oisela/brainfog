import { useCallback, useEffect, useRef, useState } from "react";
import {
  altpruefungen,
  kiProbeBestaetigen,
  probeListe,
  pruefbereich,
  unberuehrtSetzen,
  type Altpruefungen as AltpruefungenDaten,
  type Ausblick,
  type Pruefbereich,
  type ProbeZeile,
  type PruefungKurz,
} from "../api";
import { aufsparenEntscheiden, aufsparenOffen, type Aufsparen } from "../cortex/fachApi";
import { Hilfe } from "../design/Hilfe";
import { useNavigation, type FachZiel } from "../layout/navigation";
import { wochenText } from "../tag/teile";
import { SymbolBild } from "../design/SymbolBild";
import { AltpruefungImportDialog } from "../pruefung/AltpruefungImportDialog";
import { useVerzoegertesLaden } from "../pruefung/api";
import { MuendlichDialog } from "../pruefung/MuendlichDialog";
import { KiProbeErzeugen } from "./KiProbeErzeugen";
import { MiniTests } from "./MiniTests";
import {
  antrittText,
  artText,
  ausblickPunkte,
  ausblickStufe,
  ausblickZahlen,
  balkenZeilen,
  einordnungText,
  einschaetzungText,
  erlaubtText,
  heatmapHinweis,
  kiStandText,
  profZeileText,
  pruefungName,
  punkteText,
  vorschlagText,
} from "./pruefungen-darstellung";
import { appLocale, leseAppSprache, uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./altpruefungen.css";

/** "Alles üben" hides the hint for this app session only; the core stores nothing for it. */
const ausgeblendet = new Set<string>();
/** One-shot jump targets already scrolled to, so revisiting the tab later does not jump again. */
const gesprungeneZiele = new WeakSet<FachZiel>();

export type ProbeZiel =
  /** `erlaubt` says what may be used, as far as the subject or the exam knows it. */
  | { art: "neu"; pruefung: PruefungKurz; erlaubt?: string | null }
  /** `pruefung` is missing when the exam is no longer in the list. */
  | { art: "weiter"; probe: string; titel: string; pruefung?: PruefungKurz }
  /** FX3b: only the PDF and its tasks to set the frames; no clock and no attempt is made. */
  | { art: "rahmen"; pruefung: PruefungKurz };

function Heatmap({ daten }: { daten: AltpruefungenDaten }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const zeilen = balkenZeilen(daten.heatmap);
  if (zeilen.length === 0) return null;
  const hinweis = heatmapHinweis(daten.heatmap);
  return (
    <div className="stapel heat-block">
      <h3 id="heatmap-titel">{tr("Wo die Punkte liegen", "Where the points are")}</h3>
      {hinweis && <p className="gedaempft klein">{hinweis}</p>}
      {/* PP2: one compact table, the bar is the symbol, „ohne Zuordnung“ the status. */}
      <table className="ausblick-tabelle heatmap" aria-labelledby="heatmap-titel">
        <thead>
          <tr>
            <th scope="col">{tr("Thema", "Topic")}</th>
            <th scope="col">{tr("Anteil", "Share")}</th>
            <th scope="col">{tr("Punkte", "Points")}</th>
            <th scope="col">{tr("Antritte", "Attempts")}</th>
          </tr>
        </thead>
        <tbody>
          {zeilen.map((z) => (
            <tr key={`${z.kapitel ? "k" : "f"}-${z.name}`} className={z.ohneFamilie ? "heat-zeile ohne" : "heat-zeile"}>
              <td className="heat-name">{z.name}</td>
              <td>
                <span
                  className="heat-balken"
                  role="img"
                  aria-label={`${punkteText(z.punkte)}${
                    z.anteilProzent !== null
                      ? tr(`, ${Math.round(z.anteilProzent)} Prozent`, `, ${Math.round(z.anteilProzent)} percent`)
                      : ""
                  }`}
                >
                  <span className="heat-fuellung" style={{ width: `${z.breite}%` }} />
                </span>
              </td>
              <td className="zahl">{punkteText(z.punkte)}</td>
              <td className="zahl">
                {z.antritte !== null ? antrittText(z.antritte) : z.ohneFamilie ? tr("ohne Zuordnung", "unassigned") : "–"}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** PP3: who set the past exams and what they asked; the examiner of the next exam first. */
function JeProfBlock({ daten }: { daten: AltpruefungenDaten }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const j = daten.je_prof;
  if (!j || j.profs.length === 0) return null;
  return (
    <div className="stapel" data-testid="je-prof">
      <h3 id="je-prof-titel">{tr("Wer prüft was", "Who examines what")}</h3>
      <p className="gedaempft klein">
        {j.naechster
          ? tr(`Die nächste Prüfung stellt ${j.naechster}.`, `The next exam is set by ${j.naechster}.`)
          : tr("Wer die nächste Prüfung stellt, steht nicht im Fach.", "Who sets the next exam is not recorded in the subject.")}
        {j.ohne_prof > 0 &&
          (j.ohne_prof === 1
            ? tr(" Eine Prüfung nennt keinen Prüfer.", " One exam has no examiner listed.")
            : tr(` ${j.ohne_prof} Prüfungen nennen keinen Prüfer.`, ` ${j.ohne_prof} exams have no examiner listed.`))}
      </p>
      <ul className="home-liste" aria-labelledby="je-prof-titel">
        {j.profs.map((z) => (
          <li key={z.prof}>
            <b>{z.prof}</b>
            {z.aktuell && tr(" (prüft jetzt)", " (current examiner)")}{" "}
            <span className="gedaempft klein">{profZeileText(z)}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** What could come. Facts first; the words for how often only come with enough material. */
function AusblickBlock({ ausblick }: { ausblick: Ausblick }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const gefragt = ausblick.themen.filter((t) => t.einordnung !== "nie");
  const nie = ausblick.themen.filter((t) => t.einordnung === "nie");
  return (
    <div className="stapel ausblick">
      <h3 id="ausblick-titel">{tr("Was kommen könnte", "What might come up")}</h3>
      <p className={ausblick.unsicher ? "ausblick-hinweis unsicher" : "gedaempft klein"}>{ausblick.hinweis}</p>
      {gefragt.length > 0 && (
        <table className="ausblick-tabelle" aria-labelledby="ausblick-titel">
          <thead>
            <tr>
              <th scope="col">{tr("Thema", "Topic")}</th>
              <th scope="col">{tr("Wie oft", "Frequency")}</th>
              <th scope="col">
                <SymbolBild name="uhr" groesse={14} />
                <span className="unsichtbar">{tr("Prüfungen", "Exams")}</span>
              </th>
              <th scope="col">
                <SymbolBild name="aufgaben" groesse={14} />
                <span className="unsichtbar">{tr("Übungen", "Exercises")}</span>
              </th>
              <th scope="col">{tr("Punkte", "Points")}</th>
            </tr>
          </thead>
          <tbody>
            {gefragt.map((t) => (
              <tr key={t.thema} title={ausblickZahlen(t, ausblick.pruefungen)}>
                <td>{t.titel}</td>
                <td>
                  <span className="ausblick-stufe" role="img" aria-label={einordnungText(t.einordnung)}>
                    {[1, 2, 3].map((n) => (
                      <i key={n} className={n <= ausblickStufe(t.einordnung) ? "voll" : undefined} />
                    ))}
                  </span>
                </td>
                <td className="zahl">{t.pruefungen > 0 ? `${t.pruefungen}/${ausblick.pruefungen}` : "–"}</td>
                <td className="zahl">{t.uebungen > 0 ? t.uebungen : "–"}</td>
                <td className="zahl">{ausblickPunkte(t)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {nie.length > 0 && (
        <p className="gedaempft klein">
          {tr("Bisher nicht gefragt, kann trotzdem kommen:", "Not asked so far, may still appear:")}{" "}
          {nie.map((t) => t.titel).join(", ")}
        </p>
      )}
      {ausblick.ohne_thema > 0 && (
        <p className="gedaempft klein">
          {ausblick.ohne_thema === 1
            ? tr(
                "Eine Teilaufgabe nennt kein Thema und zählt deshalb nicht mit.",
                "One sub-problem lists no topic and is therefore not counted.",
              )
            : tr(
                `${ausblick.ohne_thema} Teilaufgaben nennen kein Thema und zählen deshalb nicht mit.`,
                `${ausblick.ohne_thema} sub-problems list no topic and are therefore not counted.`,
              )}
        </p>
      )}
    </div>
  );
}

const ZUSTAND_DE: Record<NonNullable<PruefungKurz["zustand"]>, string> = {
  aufgespart: "aufgespart",
  zum_ueben: "zum Üben",
  geschrieben: "geschrieben",
};

const ZUSTAND_EN: Record<NonNullable<PruefungKurz["zustand"]>, string> = {
  aufgespart: "reserved",
  zum_ueben: "for practice",
  geschrieben: "taken",
};

/** State and place in the plan (0.8.20, S5): "aufgespart · Woche 11. – 17. 1.". */
export function zustandText(p: PruefungKurz, sprache: AppSprache = leseAppSprache()): string | null {
  if (!p.zustand) return null;
  const plan = p.im_plan ?? [];
  const wo =
    plan.length > 0
      ? plan.map((ab) => uebersetze(sprache, `Woche ${wochenText(ab)}`, `Week ${wochenText(ab)}`)).join(", ")
      : uebersetze(sprache, "nicht geplant", "not scheduled");
  const z = sprache === "en" ? ZUSTAND_EN[p.zustand] : ZUSTAND_DE[p.zustand];
  return `${z} · ${wo}`;
}

function PruefungZeile({
  p,
  markiert,
  onStart,
  onRahmen,
  onBestaetigen,
}: {
  p: PruefungKurz;
  markiert?: boolean;
  onStart: (p: PruefungKurz) => void;
  onRahmen: (p: PruefungKurz) => void;
  onBestaetigen?: (p: PruefungKurz) => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const ki = p.art === "ki_probe";
  const zustand = zustandText(p, sprache);
  return (
    <li
      className={markiert ? "pruefung teil-markiert" : "pruefung"}
      data-pruefung={p.id}
      data-markiert={markiert ? "1" : undefined}
      tabIndex={markiert ? -1 : undefined}
    >
      <div className="pruefung-kopf">
        <span className="pruefung-titel">
          {ki ? p.titel : `${pruefungName(p)} · ${artText(p.art)}`}
          <span className="gedaempft"> · {punkteText(p.max)}</span>
          {p.unberuehrt && <span className="marke">{tr("unberührt", "untouched")}</span>}
          {ki && (
            <span className="marke">
              {p.ki === "geprueft" ? tr("geprüft", "verified") : tr("ungeprüft", "unverified")}
            </span>
          )}
        </span>
        <span className="pruefung-knoepfe">
          <button className="mit-symbol" onClick={() => onStart(p)}>
            <SymbolBild name="uhr" />
            {p.zustand === "aufgespart" ? tr("Jetzt schreiben", "Take now") : tr("Probeprüfung starten", "Start mock exam")}
          </button>
          {/* Without the clock: setting a frame is no attempt. Never for an exam kept back. */}
          {!ki && !p.unberuehrt && p.teilaufgaben && p.teilaufgaben.length > 0 && (
            <button onClick={() => onRahmen(p)}>{tr("Rahmen setzen", "Set frames")}</button>
          )}
        </span>
      </div>
      <p className="gedaempft klein pruefung-einschaetzung">{ki ? kiStandText(p) : einschaetzungText(p)}</p>
      {zustand && (
        <p className="klein pruefung-zustand" data-testid="pruefung-zustand">
          {zustand}
        </p>
      )}
      {ki && p.ki !== "geprueft" && onBestaetigen && (
        <button className="klein" onClick={() => onBestaetigen(p)}>
          {tr("Stimmt, als geprüft markieren", "Looks good, mark verified")}
        </button>
      )}
      {/* The untouched exam shows no parts, so nothing about it is given away. */}
      {p.teilaufgaben && p.teilaufgaben.length > 0 && (
        <details className="gedaempft pruefung-teile">
          <summary>
            {p.teilaufgaben.length}{" "}
            {p.teilaufgaben.length === 1 ? tr("Teilaufgabe", "sub-problem") : tr("Teilaufgaben", "sub-problems")}
          </summary>
          <ul>
            {p.teilaufgaben.map((t) => (
              <li key={t.nr} className="mono">
                {t.nr} · {punkteText(t.punkte)}
                {t.typ && ` · ${t.typ}`}
                {t.familie && ` · ${t.familie}`}
              </li>
            ))}
          </ul>
        </details>
      )}
    </li>
  );
}

export function Altpruefungen({
  fachId,
  fachTitel = "Fach",
  themen = [],
  onProbe,
  version,
  blattZiel = null,
  zielTick = 0,
}: {
  fachId: string;
  fachTitel?: string;
  themen?: string[];
  onProbe: (ziel: ProbeZiel) => void;
  /** Changes when the mock exam view was closed, so the list and the hint are refreshed. */
  version: number;
  blattZiel?: string | null;
  zielTick?: number;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { fachZiel } = useNavigation();
  const [daten, setDaten] = useState<AltpruefungenDaten | null>(null);
  const [bereich, setBereich] = useState<Pruefbereich | null>(null);
  const [bereichGeladen, setBereichGeladen] = useState(false);
  const [laufend, setLaufend] = useState<ProbeZeile[]>([]);
  const [fehler, setFehler] = useState<string | null>(null);
  const [aufsparen, setAufsparen] = useState<Aufsparen[]>([]);
  const [importOffen, setImportOffen] = useState(false);
  const [muendlichOffen, setMuendlichOffen] = useState(false);
  const zeigeLaden = useVerzoegertesLaden(daten === null && fehler === null);
  const [, neuZeichnen] = useState(0);
  const auswertungRef = useRef<HTMLDivElement>(null);
  const listeRef = useRef<HTMLUListElement>(null);
  const gesprungenBlatt = useRef<string | null>(null);
  const aktivesBlatt = blattZiel ?? (fachZiel?.fach === fachId ? fachZiel.blatt ?? null : null);

  const lade = useCallback(() => {
    setFehler(null);
    setBereichGeladen(false);
    // The exam area is an addition: without it the past exams are shown as they always were.
    void pruefbereich(fachId).then(
      (b) => {
        setBereich(b);
        setBereichGeladen(true);
      },
      () => {
        setBereich(null);
        setBereichGeladen(true);
      },
    );
    // Proposals of the tutor or Claude (0.8.20, S5); without them the list stands as before.
    void aufsparenOffen(fachId).then(setAufsparen, () => setAufsparen([]));
    return Promise.all([altpruefungen(fachId), probeListe()])
      .then(([a, p]) => {
        setDaten(a);
        setLaufend(p.filter((z) => z.fach === fachId && (z.phase !== "abgegeben" || !z.vollstaendig)));
      })
      .catch((e) => setFehler(String(e)));
  }, [fachId]);

  useEffect(() => {
    void lade();
  }, [lade, version]);

  useEffect(() => {
    if (!daten || !bereichGeladen || !fachZiel) return;
    if (fachZiel.fach !== fachId || fachZiel.bereich !== "auswertung") return;
    if (gesprungeneZiele.has(fachZiel)) return;
    gesprungeneZiele.add(fachZiel);
    if (auswertungRef.current && auswertungRef.current.children.length > 0) {
      auswertungRef.current.scrollIntoView?.({ block: "start" });
    }
  }, [daten, bereichGeladen, fachZiel, fachId]);

  useEffect(() => {
    if (!daten || !aktivesBlatt) return;
    const schluessel = `${aktivesBlatt}\0${zielTick}`;
    if (gesprungenBlatt.current === schluessel) return;
    const el = listeRef.current?.querySelector<HTMLElement>(`[data-pruefung="${CSS.escape(aktivesBlatt)}"]`);
    if (!el) return;
    gesprungenBlatt.current = schluessel;
    el.scrollIntoView?.({ block: "center" });
    el.focus?.({ preventScroll: true });
  }, [daten, aktivesBlatt, zielTick]);

  async function bestaetigen(p: PruefungKurz) {
    try {
      await kiProbeBestaetigen(p.id);
      await lade();
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function entscheide(vorschlag: string, ja: boolean) {
    try {
      await aufsparenEntscheiden(vorschlag, ja);
      await lade();
    } catch (e) {
      setFehler(String(e));
    }
  }

  async function setzeUnberuehrt(id: string, wert: boolean) {
    try {
      await unberuehrtSetzen(id, wert);
      await lade();
    } catch (e) {
      setFehler(String(e));
    }
  }

  if (fehler) return <p className="fehler">{fehler}</p>;
  if (!daten) return zeigeLaden ? <p className="gedaempft klein">{tr("Altprüfungen werden geladen …", "Loading past exams …")}</p> : null;

  const vorschlag =
    daten.vorschlag && !ausgeblendet.has(daten.vorschlag.pruefung) ? daten.vorschlag : null;
  const vorgeschlagen = vorschlag
    ? daten.pruefungen.find((p) => p.id === vorschlag.pruefung)
    : undefined;
  // Sheets have their place under "Aufgaben".
  const echte = daten.pruefungen.filter((p) => p.art !== "ki_probe" && p.art !== "uebung");
  const unberuehrte = daten.pruefungen.filter((p) => p.unberuehrt);
  const kiProben = daten.pruefungen.filter((p) => p.art === "ki_probe");
  const starte = (x: PruefungKurz) => onProbe({ art: "neu", pruefung: x, erlaubt: erlaubtText(daten.angaben, x) });
  const rahmen = (x: PruefungKurz) => onProbe({ art: "rahmen", pruefung: x });

  return (
    <section className="altpruefungen stapel" aria-labelledby={`alt-${fachId}`}>
      <h2 id={`alt-${fachId}`}>
        <Hilfe
          name={tr("Altprüfungen", "Past exams")}
          text={tr(
            "Altprüfungen sind echte Prüfungen früherer Jahre. Eine Probeprüfung rechnest du am Stück, mit Uhr und Selbstkorrektur.",
            "Past exams are real exams from previous years. Take a mock exam in one sitting, with a timer and self-grading.",
          )}
        >
          {tr("Altprüfungen", "Past exams")}
        </Hilfe>
      </h2>

      {laufend.map((z) => (
        <button
          key={z.probe}
          className="primaer"
          onClick={() =>
            onProbe({
              art: "weiter",
              probe: z.probe,
              titel: z.titel ?? tr("Probeprüfung", "Mock exam"),
              pruefung: daten.pruefungen.find((p) => p.id === z.pruefung),
            })
          }
        >
          {z.phase === "abgegeben"
            ? tr("Selbstkorrektur fortsetzen", "Continue self-grading")
            : tr("Laufende Probeprüfung fortsetzen", "Resume active mock exam")}
          {z.titel && ` (${z.titel})`}
        </button>
      ))}

      {echte.length === 0 && <p className="gedaempft">{tr("Noch keine Altprüfungen.", "No past exams yet.")}</p>}

      <div className="pruefung-knoepfe">
        <button type="button" onClick={() => setImportOffen(true)}>
          {tr("PDF importieren", "Import PDF")}
        </button>
        <button type="button" onClick={() => setMuendlichOffen(true)}>
          {tr("Mündliche Prüfung starten", "Start oral exam")}
        </button>
      </div>

      {importOffen && (
        <AltpruefungImportDialog
          fachId={fachId}
          onImportiert={() => void lade()}
          onSchliessen={() => setImportOffen(false)}
        />
      )}

      {muendlichOffen && (
        <MuendlichDialog
          fachId={fachId}
          fachTitel={fachTitel}
          themen={themen}
          onSchliessen={() => setMuendlichOffen(false)}
        />
      )}

      {aufsparen.map((a) => (
        <div key={a.vorschlag} className="vorschlag" data-testid="aufsparen-vorschlag">
          <span className="klein gedaempft">
            {tr("Vorschlag", "Suggestion")}{" "}
            {a.quelle === "bruecke" ? tr("von Claude", "from Claude") : tr("vom Tutor", "from tutor")}
            {a.t && `, ${new Date(a.t).toLocaleDateString(appLocale(sprache), { day: "numeric", month: "numeric" })}`}
          </span>
          <p>
            {a.pruefungen.map((id) => daten.pruefungen.find((p) => p.id === id)?.titel ?? tr("Prüfung", "Exam")).join(", ")}{" "}
            {tr("als Probe aufsparen.", "— reserve as a mock exam.")}
            {a.grund && <span className="klein gedaempft"> {a.grund}</span>}
          </p>
          <p className="zeile">
            <button className="primaer" onClick={() => void entscheide(a.vorschlag, true)}>
              {tr("Aufsparen", "Reserve")}
            </button>
            <button onClick={() => void entscheide(a.vorschlag, false)}>{tr("Nein", "No")}</button>
          </p>
        </div>
      ))}

      {vorschlag && vorgeschlagen && (
        <p className="vorschlag">
          <span>{vorschlagText(vorgeschlagen.datum)}</span>
          <button onClick={() => void setzeUnberuehrt(vorgeschlagen.id, true)}>{tr("Zurückhalten", "Hold back")}</button>
          <button
            onClick={() => {
              ausgeblendet.add(vorschlag.pruefung);
              neuZeichnen((n) => n + 1);
            }}
          >
            {tr("Alles üben", "Practice all")}
          </button>
        </p>
      )}

      {echte.length > 0 && (
        <ul ref={listeRef} className="pruefungen">
          {echte.map((p) => (
            <PruefungZeile key={p.id} p={p} markiert={p.id === aktivesBlatt} onStart={starte} onRahmen={rahmen} />
          ))}
        </ul>
      )}

      {unberuehrte.length > 0 && (
        <p className="gedaempft hinweis">
          {unberuehrte.length === 1
            ? tr(
                "Die unberührte Prüfung bleibt für die Probeprüfung zurückgehalten.",
                "The untouched exam stays reserved for the mock exam.",
              )
            : tr(
                "Die unberührten Prüfungen bleiben für die Probeprüfung zurückgehalten.",
                "The untouched exams stay reserved for mock exams.",
              )}{" "}
          {/* UI3: one button per exam, named by its date once there is more than one. */}
          {unberuehrte.map((p) => (
            <button key={p.id} onClick={() => void setzeUnberuehrt(p.id, false)}>
              {unberuehrte.length === 1
                ? tr("Doch üben", "Practice anyway")
                : tr(`${pruefungName(p)} doch üben`, `Practice ${pruefungName(p)} anyway`)}
            </button>
          ))}
        </p>
      )}

      <section className="stapel ki-proben" aria-labelledby={`ki-${fachId}`}>
        <h3 id={`ki-${fachId}`}>
          <Hilfe
            name={tr("KI-Probeprüfungen", "AI mock exams")}
            text={tr(
              "Zählen nie als echte Prüfung, weder hier noch in „Wo die Punkte liegen“.",
              "Never count as real exams, neither here nor in “Where the points are”.",
            )}
          >
            {tr("KI-Probeprüfungen", "AI mock exams")}
          </Hilfe>
        </h3>
        {kiProben.length > 0 && (
          <ul className="pruefungen">
            {kiProben.map((p) => (
              <PruefungZeile key={p.id} p={p} onStart={starte} onRahmen={rahmen} onBestaetigen={(x) => void bestaetigen(x)} />
            ))}
          </ul>
        )}
        <KiProbeErzeugen fachId={fachId} version={version} onFertig={() => void lade()} />
      </section>

      {bereich && <MiniTests fachId={fachId} stand={bereich.mini} onFertig={() => void lade()} />}

      <div ref={auswertungRef} id="pruefung-auswertung" data-testid="pruefung-auswertung" className="stapel">
        {bereich?.ausblick && <AusblickBlock ausblick={bereich.ausblick} />}
        <Heatmap daten={daten} />
        <JeProfBlock daten={daten} />
      </div>

      {daten.kaputt.length > 0 && (
        <details className="gedaempft kaputt">
          <summary>
            {daten.kaputt.length === 1
              ? tr("Eine Prüfungsdatei konnte nicht gelesen werden.", "One exam file could not be read.")
              : tr(
                  `${daten.kaputt.length} Prüfungsdateien konnten nicht gelesen werden.`,
                  `${daten.kaputt.length} exam files could not be read.`,
                )}
          </summary>
          <ul>
            {daten.kaputt.map((k) => (
              <li key={k.pfad} className="mono">
                {k.pfad}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
