import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  blattAnsatzSetzen,
  blattAusPdf,
  blattNeu,
  blattSchreiben,
  blattStandSetzen,
  pdfStand,
  type Blatt,
  type BlattTeil,
  type TeilStand,
} from "../api";
import { Hilfe } from "../design/Hilfe";
import { Formeltext } from "../markdown/Formeltext";
import { useNavigation, useNotizNavigation } from "../layout/navigation";
import { Bearbeitfeld } from "./Bearbeiten";
import { abgabeText, nachAufgabe, standWort, uebungWort } from "./blatt-darstellung";
import { themenNamen, type ThemaKern } from "./faecher-darstellung";
import { blattZweckSetzen, notationSetzen, uebungZweckSetzen } from "../cortex/fachApi";
import type { FachZeile } from "../../../typen/FachZeile";
import type { Zweck } from "../../../typen/Zweck";
import { PdfFenster } from "./PdfFenster";
import { Dialog } from "../design/Dialog";
import { explorerApi } from "../explorer/api";
import { whiteboardOeffnen } from "../brett/api";
import { tutorBrett } from "../brett/seite";
import { freiSteuerung } from "../tutor/frei/steuerung";
import { blattDatei, blattWhiteboard } from "../cortex/aufgaben";
import { BlattUebung } from "../cortex/BlattUebung";
import { uebersetze, useAppSprache, type AppSprache } from "../einstellungen/appSprache";
import "./blatt.css";
import "./faecher.css";

const STAENDE: readonly TeilStand[] = ["allein", "hilfe", "offen"];

/** The ladder: first your own work, the tutor last. Every rung opens with a click. */
function leiterTitel(sprache: AppSprache): readonly string[] {
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  return [
    tr("Eigener Ansatz", "Own approach"),
    tr("Eigene Notiz", "Own note"),
    tr("Skriptstelle", "Script reference"),
    tr("Hinweis", "Hint"),
    tr("Tutor", "Tutor"),
  ];
}

function Skriptstelle({ teil }: { teil: BlattTeil }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [pdf, setPdf] = useState<{ datei: string; seite: number } | null>(null);
  const [meldung, setMeldung] = useState<string | null>(null);

  async function zeige(link: string) {
    setMeldung(null);
    try {
      const s = await pdfStand(link);
      if (s?.vorhanden) setPdf({ datei: s.datei, seite: s.seite ?? 1 });
      else
        setMeldung(
          s
            ? tr(`${s.datei} liegt nicht auf diesem Gerät.`, `${s.datei} is not on this device.`)
            : tr("Das ist kein PDF auf diesem Gerät.", "That is not a PDF on this device."),
        );
    } catch (e) {
      setMeldung(String(e));
    }
  }

  if (!teil.quelle && !teil.link) return <p className="klein gedaempft">{tr("Keine Stelle hinterlegt.", "No reference saved.")}</p>;
  return (
    <>
      {teil.quelle && <p className="klein">{teil.quelle}</p>}
      {teil.link && !pdf && (
        <button className="klein" onClick={() => void zeige(teil.link!)}>
          {tr("PDF zeigen", "Show PDF")}
        </button>
      )}
      {meldung && <p className="klein gedaempft">{meldung}</p>}
      {pdf && (
        <div className="blatt-skript-pdf">
          <div className="blatt-pdf-kopf">
            <button className="klein" onClick={() => setPdf(null)}>
              {tr("Schließen", "Close")}
            </button>
          </div>
          <PdfFenster datei={pdf.datei} seite={pdf.seite} onFehler={setMeldung} />
        </div>
      )}
    </>
  );
}

function Hilfeleiter({ blatt, teil, onGeaendert }: { blatt: string; teil: BlattTeil; onGeaendert: () => void }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const leiter = leiterTitel(sprache);
  const [stufe, setStufe] = useState(0);
  const [hinweise, setHinweise] = useState(1);
  const { geheZu } = useNavigation();
  const { oeffneNotiz } = useNotizNavigation();

  return (
    <div className="hilfeleiter" data-testid="hilfeleiter">
      <ol>
        <li>
          <span className="etikett">{leiter[0]}</span>
          <Bearbeitfeld
            name={tr(`Dein Ansatz zu ${teil.nr}`, `Your approach for ${teil.nr}`)}
            wert={teil.ansatz ?? ""}
            platzhalter={tr("Wie würdest du anfangen?", "How would you start?")}
            onSpeichern={async (text) => {
              await blattAnsatzSetzen(blatt, teil.nr, text);
              onGeaendert();
            }}
          />
        </li>
        {stufe >= 1 && (
          <li>
            <span className="etikett">{leiter[1]}</span>
            {teil.notizen.length === 0 ? (
              <p className="klein gedaempft">{tr("Noch keine Notiz zu dieser Aufgabe.", "No note for this problem yet.")}</p>
            ) : (
              <ul className="liste-schlicht">
                {teil.notizen.map((n) => (
                  <li key={n.id}>
                    <button className="verweis" onClick={() => oeffneNotiz(n.id)}>
                      {n.titel}
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </li>
        )}
        {stufe >= 2 && (
          <li>
            <span className="etikett">{leiter[2]}</span>
            <Skriptstelle teil={teil} />
          </li>
        )}
        {stufe >= 3 && (
          <li>
            <span className="etikett">{leiter[3]}</span>
            {teil.hinweise.length === 0 ? (
              <p className="klein gedaempft">{tr("Kein Hinweis hinterlegt.", "No hint saved.")}</p>
            ) : (
              <>
                {teil.hinweise.slice(0, hinweise).map((h) => (
                  <p key={h} className="klein">
                    {h}
                  </p>
                ))}
                {hinweise < teil.hinweise.length && (
                  <button className="klein" onClick={() => setHinweise((n) => n + 1)}>
                    {tr("Noch ein Hinweis", "Another hint")}
                  </button>
                )}
              </>
            )}
          </li>
        )}
        {stufe >= 4 && (
          <li>
            <span className="etikett">{leiter[4]}</span>
            <button onClick={() => geheZu("tutor")}>{tr("Zum Tutor", "Open tutor")}</button>
          </li>
        )}
      </ol>
      {stufe < leiter.length - 1 && (
        <button className="klein" onClick={() => setStufe((s) => s + 1)}>
          {tr("Weiter:", "Next:")} {leiter[stufe + 1]}
        </button>
      )}
    </div>
  );
}

function TeilZeile({
  blatt,
  teil,
  titelVon,
  onLektion,
  onGeaendert,
  uebung,
  markiert,
  teilTick,
}: {
  blatt: Blatt;
  teil: BlattTeil;
  titelVon: ReadonlyMap<string, string>;
  onLektion: (lektion: string, titel: string) => void;
  onGeaendert: () => void;
  uebung?: boolean;
  /** A jump from outside ("Übungen wiederholen") named this part: bring it into view. */
  markiert?: boolean;
  teilTick?: number;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [hilfe, setHilfe] = useState(uebung ?? false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function setze(stand: TeilStand) {
    if (stand === teil.stand) return;
    try {
      await blattStandSetzen(blatt.id, teil.nr, stand);
      setFehler(null);
      onGeaendert();
    } catch (e) {
      setFehler(String(e));
    }
  }

  const titel = teil.titel ?? tr(`Teilaufgabe ${teil.nr}`, `Sub-problem ${teil.nr}`);
  const zeile = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (uebung) zeile.current?.focus();
  }, [uebung]);
  useEffect(() => {
    if (!markiert) return;
    zeile.current?.scrollIntoView?.({ block: "center" });
    zeile.current?.focus({ preventScroll: true });
  }, [markiert, teilTick]);
  return (
    <li
      className={markiert ? "teil-zeile teil-markiert" : "teil-zeile"}
      data-testid="blatt-teil"
      data-markiert={markiert ? "1" : undefined}
      ref={zeile}
      tabIndex={uebung || markiert ? -1 : undefined}
    >
      <span className="nr">{teil.nr}</span>
      <span className="teil-text">
        {teil.lektionen[0] ? (
          <button className="verweis" onClick={() => onLektion(teil.lektionen[0], titel)}>
            <Formeltext text={titel} />
          </button>
        ) : (
          <Formeltext text={titel} />
        )}
        {teil.wieder && <span className="status status-hilfe">{tr("wieder dran", "due again")}</span>}
        {teil.abgabe && <span className="klein gedaempft">{abgabeText(teil.abgabe, teil.abgabe_ab)}</span>}
        {teil.themen.map((t) => (
          <span key={t} className="chip">
            {titelVon.get(t.trim().toLowerCase()) ?? t}
          </span>
        ))}
      </span>
      <span className="teil-stand" role="group" aria-label={tr(`Stand von ${teil.nr}`, `Status of ${teil.nr}`)}>
        {STAENDE.map((s) => (
          <button key={s} className="segment" aria-pressed={teil.stand === s} onClick={() => void setze(s)}>
            {standWort(s)}
          </button>
        ))}
      </span>
      <button className="klein" aria-expanded={hilfe} onClick={() => setHilfe((h) => !h)}>
        {tr("Hilfe", "Help")}
      </button>
      {hilfe && <Hilfeleiter blatt={blatt.id} teil={teil} onGeaendert={onGeaendert} />}
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
    </li>
  );
}

function zweckWort(sprache: AppSprache, z: Zweck): string {
  return z === "verstehen"
    ? uebersetze(sprache, "zum Verstehen", "to understand")
    : uebersetze(sprache, "muss ich können", "must master");
}

/** Two quiet segments; a click on the pressed one changes nothing. */
function Zweiwahl<T extends string>({ name, werte, wert, onWahl }: {
  name: string;
  werte: readonly (readonly [T, string])[];
  wert: T;
  onWahl: (w: T) => Promise<void>;
}) {
  const [fehler, setFehler] = useState<string | null>(null);
  return (
    <span className="teil-stand" role="group" aria-label={name}>
      {werte.map(([w, text]) => (
        <button
          key={w}
          className="segment klein"
          aria-pressed={w === wert}
          onClick={() => {
            if (w !== wert) onWahl(w).then(() => setFehler(null), (e) => setFehler(String(e)));
          }}
        >
          {text}
        </button>
      ))}
      {fehler && (
        <span className="klein fehler" role="alert">
          {fehler}
        </span>
      )}
    </span>
  );
}

/** The switches of a subject (0.8.21, A3): exercise sheets to understand or to master, and whose
 *  notation the solutions use. Small, above the sheets; each sheet can differ. */
export function FachSchalter({ fach, onGeaendert }: { fach: FachZeile; onGeaendert: () => void }) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  return (
    <p className="fach-schalter klein" data-testid="fach-schalter">
      <span className="gedaempft">{tr("Übungen", "Exercises")}</span>
      <Zweiwahl<Zweck>
        name={tr("Übungen im Fach", "Exercises in subject")}
        werte={[["verstehen", zweckWort(sprache, "verstehen")], ["koennen", zweckWort(sprache, "koennen")]]}
        wert={fach.uebung_zweck ?? "koennen"}
        onWahl={(z) => uebungZweckSetzen(fach.id, z).then(onGeaendert)}
      />
      <span className="gedaempft">{tr("Schreibweise", "Notation")}</span>
      <Zweiwahl
        name={tr("Schreibweise im Fach", "Notation in subject")}
        werte={[["skriptum", tr("Skriptum", "Script")], ["eigen", tr("meine Notation", "my notation")]] as const}
        wert={fach.notation ?? "skriptum"}
        onWahl={(n) => notationSetzen(fach.id, n).then(onGeaendert)}
      />
    </p>
  );
}

/** Per task the boxes of its parts with their state from the whiteboard (0.8.21, A3). */
function AufgabenKaestchen({ teile }: { teile: readonly BlattTeil[] }) {
  const [sprache] = useAppSprache();
  return (
    <ul className="aufgaben-kaestchen" aria-label={uebersetze(sprache, "Stand je Aufgabe", "Status per problem")} data-testid="aufgaben-kaestchen">
      {nachAufgabe(teile).map((g) => (
        <li key={g.aufgabe}>
          <span className="nr">{g.aufgabe}</span>
          {g.teile.map(({ teil, zeichen }) => {
            const text = `${teil.nr}: ${uebungWort(teil.uebung)}`;
            return (
              <span key={teil.nr} className={`kaestchen uebung-${teil.uebung}`} aria-label={text} title={text}>
                {zeichen}
              </span>
            );
          })}
        </li>
      ))}
    </ul>
  );
}

/** The sheet opened: its deadlines stay editable, its parts carry where they stand. */
function BlattOffen({
  blatt,
  titelVon,
  onLektion,
  onGeaendert,
  uebung,
  teil,
  teilTick,
}: {
  blatt: Blatt;
  titelVon: ReadonlyMap<string, string>;
  onLektion: (lektion: string, titel: string) => void;
  onGeaendert: () => void;
  uebung: { nr: string } | null;
  teil?: string | null;
  teilTick?: number;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const aendere = (teil: { titel?: string; abgabe?: string; abgabe_ab?: string }) =>
    blattSchreiben({ id: blatt.id, fach: blatt.fach, ...teil }).then(onGeaendert);
  return (
    <div className="blatt-offen">
      <div className="blatt-felder">
        <label>
          <span className="etikett">{tr("Name", "Name")}</span>
          <Bearbeitfeld name={tr("Name des Blatts", "Sheet name")} wert={blatt.titel} onSpeichern={(titel) => aendere({ titel })} />
        </label>
        <label>
          <span className="etikett">{tr("Abgabe", "Due date")}</span>
          <Bearbeitfeld
            name={tr("Abgabe", "Due date")}
            art="date"
            wert={blatt.abgabe?.slice(0, 10) ?? ""}
            onSpeichern={(abgabe) => aendere({ abgabe })}
          />
        </label>
        <label>
          <span className="etikett">{tr("Möglich ab", "Available from")}</span>
          <Bearbeitfeld
            name={tr("Abgabe möglich ab", "Submission open from")}
            art="date"
            wert={blatt.abgabe_ab?.slice(0, 10) ?? ""}
            onSpeichern={(abgabe_ab) => aendere({ abgabe_ab })}
          />
        </label>
        <div>
          <span className="etikett">{tr("Übungen", "Exercises")}</span>
          <Zweiwahl<Zweck>
            name={tr("Übungen in diesem Blatt", "Exercises in this sheet")}
            werte={[["verstehen", zweckWort(sprache, "verstehen")], ["koennen", zweckWort(sprache, "koennen")]]}
            wert={blatt.zweck}
            onWahl={(z) => blattZweckSetzen(blatt.id, z).then(onGeaendert)}
          />
        </div>
      </div>
      {blatt.teile.length > 0 && <AufgabenKaestchen teile={blatt.teile} />}
      {blatt.teile.length === 0 ? (
        <p className="gedaempft klein">{tr("Dieses Blatt hat noch keine Teilaufgaben.", "This sheet has no sub-problems yet.")}</p>
      ) : (
        <ul className="teil-liste">
          {blatt.teile.map((t) => (
            <TeilZeile
              key={t.nr === uebung?.nr ? "uebung-" + t.nr : t.nr}
              blatt={blatt}
              teil={t}
              titelVon={titelVon}
              onLektion={onLektion}
              onGeaendert={onGeaendert}
              uebung={t.nr === uebung?.nr}
              markiert={t.nr === teil}
              teilTick={teilTick}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function blattFehlerText(fehler: unknown, pdfName: string, sprache: AppSprache): string {
  const text = String(fehler);
  if (text.includes("Bitte den Nutzer um einen Screenshot") || text.includes("Durchsucht:")) {
    const name = pdfName.trim();
    return name
      ? uebersetze(
          sprache,
          `Das PDF „${name}“ wurde in keinem PDF-Ordner gefunden. Prüfe den Dateinamen oder lege die Datei in einen eingerichteten PDF-Ordner.`,
          `The PDF “${name}” was not found in any PDF folder. Check the filename or place the file in a configured PDF folder.`,
        )
      : uebersetze(
          sprache,
          "Das PDF wurde in keinem PDF-Ordner gefunden. Prüfe den Dateinamen oder lege die Datei in einen eingerichteten PDF-Ordner.",
          "The PDF was not found in any PDF folder. Check the filename or place the file in a configured PDF folder.",
        );
  }
  return text;
}

/** A sheet by hand: name, deadline, parts. Everything else can come later. With a PDF the core
 * reads name and numbers from it (0.8.21, T1b); what is typed counts over what it reads. */
export function BlattNeu({
  fachId,
  onFertig,
  onAbbrechen,
}: {
  fachId: string;
  onFertig: (blatt: string) => void;
  onAbbrechen: () => void;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const [titel, setTitel] = useState("");
  const [abgabe, setAbgabe] = useState("");
  const [nummern, setNummern] = useState("");
  const [pdf, setPdf] = useState("");
  const [fehler, setFehler] = useState<string | null>(null);
  // The ref blocks a second click before React has drawn the disabled button.
  const [legtAn, setLegtAn] = useState(false);
  const legtAnRef = useRef(false);

  const ausPdf = (trocken: boolean) =>
    blattAusPdf({
      fach: fachId,
      pdf: pdf.trim(),
      titel: titel.trim() || undefined,
      abgabe: abgabe || undefined,
      nummern: nummern.trim() || undefined,
      trocken,
    });

  async function einmal(tun: () => Promise<void>) {
    if (legtAnRef.current) return;
    legtAnRef.current = true;
    setLegtAn(true);
    setFehler(null);
    try {
      await tun();
    } catch (x) {
      setFehler(blattFehlerText(x, pdf, sprache));
    } finally {
      legtAnRef.current = false;
      setLegtAn(false);
    }
  }

  function anlegen(e: FormEvent) {
    e.preventDefault();
    void einmal(async () => {
      if (pdf.trim()) {
        const b = await ausPdf(false);
        if (b.id) onFertig(b.id);
      } else {
        onFertig(await blattNeu(fachId, titel, abgabe, nummern));
      }
    });
  }

  function lesen() {
    void einmal(async () => {
      const b = await ausPdf(true);
      setTitel(b.titel);
      setNummern(b.nummern.join(", "));
    });
  }

  return (
    <form className="blatt-neu" data-testid="blatt-neu" onSubmit={anlegen}>
      <input aria-label={tr("Name des Blatts", "Sheet name")} placeholder={tr("Blatt 3", "Sheet 3")} autoFocus value={titel} onChange={(e) => setTitel(e.target.value)} />
      <input aria-label={tr("Abgabe", "Due date")} type="date" value={abgabe} onChange={(e) => setAbgabe(e.target.value)} />
      <input
        aria-label={tr("Teilaufgaben", "Sub-problems")}
        placeholder={tr("5 oder 1a, 1b, 2", "5 or 1a, 1b, 2")}
        value={nummern}
        onChange={(e) => setNummern(e.target.value)}
      />
      <input aria-label={tr("PDF des Blatts", "Sheet PDF")} placeholder={tr("PDF, z. B. blatt3.pdf", "PDF, e.g. sheet3.pdf")} value={pdf} onChange={(e) => setPdf(e.target.value)} />
      <button type="button" disabled={legtAn || !pdf.trim()} onClick={lesen}>
        {tr("Aus PDF lesen", "Read from PDF")}
      </button>
      <button className="primaer" type="submit" disabled={legtAn || (!titel.trim() && !pdf.trim())}>
        {tr("Anlegen", "Create")}
      </button>
      <button type="button" onClick={onAbbrechen}>
        {tr("Abbrechen", "Cancel")}
      </button>
      {fehler && (
        <p className="klein fehler" role="alert">
          {fehler}
        </p>
      )}
    </form>
  );
}

/** The sheets of a subject in chapter order, with their existing details below the cards. */
export function Blaetter({
  blaetter,
  themen = [],
  kapitel = [{ titel: "", blaetter }],
  offen,
  onOffen,
  onLektion,
  onGeaendert,
  teil,
  teilTick = 0,
}: {
  blaetter: readonly Blatt[];
  /** Topics of the subject so part chips show readable names instead of raw topic IDs. */
  themen?: readonly Pick<ThemaKern, "id" | "titel" | "kapitel" | "nr">[];
  kapitel?: readonly { titel: string; blaetter: readonly Blatt[] }[];
  offen: string | null;
  onOffen: (blatt: string | null) => void;
  onLektion: (lektion: string, titel: string) => void;
  onGeaendert: () => void;
  /** The part (`nr`) of the open sheet a jump named. */
  teil?: string | null;
  teilTick?: number;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const titelVon = themenNamen(themen);
  return (
    <section className="blaetter" aria-labelledby="blaetter-titel" data-testid="blaetter">
      <h3 id="blaetter-titel">
        <Hilfe
          name={tr("Blätter", "Sheets")}
          text={tr(
            "„Allein“ zählt als guter Beleg, „mit Hilfe“ höchstens wie „schwer“ und kommt später wieder dran. Abgaben änderst du hier jederzeit.",
            "“Alone” counts as solid evidence; “with help” counts at most as “hard” and comes back later. You can change due dates anytime.",
          )}
        >
          {tr("Blätter", "Sheets")}
        </Hilfe>
      </h3>
      {kapitel.map((k) => (
        <div key={k.titel} className="blatt-kapitel">
          {k.titel && <h4>{k.titel}</h4>}
          <ul className="blatt-raster">
            {k.blaetter.map((b) => (
              <BlattKachel
                key={b.id}
                blatt={b}
                titelVon={titelVon}
                offen={offen === b.id}
                onOffen={() => onOffen(b.id)}
                onUmschalten={() => onOffen(offen === b.id ? null : b.id)}
                onLektion={onLektion}
                onGeaendert={onGeaendert}
                teil={offen === b.id ? teil : null}
                teilTick={offen === b.id ? teilTick : 0}
              />
            ))}
          </ul>
        </div>
      ))}
    </section>
  );
}

function BlattKachel({
  blatt,
  titelVon,
  offen,
  onOffen,
  onUmschalten,
  onLektion,
  onGeaendert,
  teil,
  teilTick = 0,
}: {
  blatt: Blatt;
  titelVon: ReadonlyMap<string, string>;
  offen: boolean;
  onOffen: () => void;
  onUmschalten: () => void;
  onLektion: (lektion: string, titel: string) => void;
  onGeaendert: () => void;
  teil?: string | null;
  teilTick?: number;
}) {
  const [sprache] = useAppSprache();
  const tr = (de: string, en: string) => uebersetze(sprache, de, en);
  const { geheZu } = useNavigation();
  const kachelRef = useRef<HTMLLIElement>(null);
  const sprungRef = useRef(0);
  useEffect(() => {
    if (!offen || teil || teilTick <= 0 || sprungRef.current === teilTick) return;
    sprungRef.current = teilTick;
    kachelRef.current?.scrollIntoView?.({ block: "nearest" });
  }, [offen, teil, teilTick]);
  const [pdf, setPdf] = useState<{
    datei: string;
    seite: number;
    quelle?: NonNullable<Awaited<ReturnType<typeof blattDatei>>>;
  } | null>(null);
  const [uebung, setUebung] = useState<{ datei: string; nr: string; aufgabe: number; buchstabe: string } | null>(null);
  const [teilUebung, setTeilUebung] = useState<{ nr: string } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [wartet, setWartet] = useState(false);
  const anfrage = useRef<AbortController | null>(null);
  useEffect(() => () => anfrage.current?.abort(), []);

  async function aktion(lauf: (signal: AbortSignal) => Promise<void>) {
    if (anfrage.current) return;
    const controller = new AbortController();
    anfrage.current = controller;
    setFehler(null);
    setWartet(true);
    try {
      await lauf(controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setFehler(e instanceof Error ? e.message : String(e));
    } finally {
      anfrage.current = null;
      if (!controller.signal.aborted) setWartet(false);
    }
  }

  const f = blatt.frist;
  const nah = f !== null && f.tage >= 0 && f.tage <= 3;
  // The core names the part to go on with (`weiter`) and whether anything is done (`begonnen`).
  // Only tasks solved alone count as finished, matching `tag.rs` (`b.allein`).
  const naechste = blatt.teile.find((t) => t.nr === blatt.weiter);
  const alleAllein = blatt.teile.length > 0 && blatt.allein === blatt.teile.length;
  const stand = alleAllein ? "fertig" : blatt.begonnen ? "angefangen" : "offen";
  const standAnzeige = alleAllein ? tr("fertig", "done") : blatt.begonnen ? tr("angefangen", "in progress") : tr("offen", "open");
  const link = blatt.link;
  const pdfQuelle = pdf?.quelle;

  function starte() {
    if (!naechste) return;
    const nr = naechste.nr;
    const direkt = () => {
      setFehler(null);
      setTeilUebung({ nr });
      onOffen();
    };
    const lektion = naechste.lektionen[0];
    if (lektion) {
      setFehler(null);
      onLektion(lektion, naechste.titel ?? tr(`Teilaufgabe ${nr}`, `Sub-problem ${nr}`));
      return;
    }
    const nummer = /^(?:\d+\.)?(\d+)([a-z]?)$/i.exec(nr.trim());
    if (link && nummer && Number(nummer[1]) > 0) {
      void aktion(async (signal) => {
        const quelle = await blattDatei(link);
        if (signal.aborted) return;
        if (quelle && /\.(pdf|md)$/i.test(quelle.datei.pfad)) {
          setUebung({
            datei: quelle.datei.kennung,
            nr,
            aufgabe: Number(nummer[1]),
            buchstabe: nummer[2].toLowerCase(),
          });
          return;
        }
        const s = await pdfStand(link).catch(() => null);
        if (signal.aborted) return;
        if (s?.vorhanden && /\.pdf$/i.test(s.datei)) {
          setUebung({
            datei: s.datei,
            nr,
            aufgabe: Number(nummer[1]),
            buchstabe: nummer[2].toLowerCase(),
          });
        } else {
          direkt();
        }
      });
    } else {
      direkt();
    }
  }

  return (
    <li ref={kachelRef} className={offen ? "blatt-raster-offen" : undefined}>
      <article
        // "blatt-offen" is the opened sheet below (blatt.css); an untouched one must not take its grid.
        className={`blatt-kachel-karte blatt-${stand === "offen" ? "unberuehrt" : stand}`} data-testid="blatt-zeile">
        <h5>
          <button className="verweis" aria-expanded={offen} onClick={() => {
            setTeilUebung(null);
            onUmschalten();
          }}>
            <Formeltext text={blatt.titel} />
          </button>
        </h5>
        {naechste && blatt.begonnen && (
          <button className="klein blatt-weiter" disabled={wartet} onClick={starte}>
            {tr("Weitermachen", "Continue")}
          </button>
        )}
        {f && <span className={nah ? "blatt-frist nah klein" : "blatt-frist klein"}>{abgabeText(f.bis, f.ab)}</span>}
        <span
          className="blatt-stand klein"
          aria-label={tr(
            `${blatt.allein} allein, ${blatt.hilfe} mit Hilfe, ${blatt.offen} offen`,
            `${blatt.allein} alone, ${blatt.hilfe} with help, ${blatt.offen} open`,
          )}
        >
          {blatt.teile.length} {blatt.teile.length === 1 ? tr("Aufgabe", "problem") : tr("Aufgaben", "problems")} · {standAnzeige}
        </span>
        <ul className="blatt-punkte" aria-label={tr("Stand der Aufgaben", "Problem status")}>
          {blatt.teile.map((t) => {
            const text = `${tr("Aufgabe", "Problem")} ${t.nr}: ${standWort(t.stand)}`;
            return <li key={t.nr} className={`${t.stand} uebung-${t.uebung}`} aria-label={text} title={text} />;
          })}
        </ul>
        <div className="blatt-kachel-aktionen">
          {link && (
            <>
              <button className="klein" disabled={wartet} onClick={() => void aktion(async (signal) => {
                const quelle = await blattDatei(link);
                if (signal.aborted) return;
                if (quelle && /\.pdf$/i.test(quelle.datei.pfad)) {
                  const seite = Number(/[#&]page=(\d+)/.exec(link)?.[1]) || 1;
                  setPdf({ datei: quelle.datei.pfad, seite, quelle });
                  return;
                }
                const s = await pdfStand(link);
                if (!s?.vorhanden) throw new Error(s?.hinweis ?? tr("Das PDF liegt nicht auf diesem Gerät.", "The PDF is not on this device."));
                if (!signal.aborted) setPdf({ datei: s.datei, seite: s.seite ?? 1 });
              })}>PDF</button>
              <button className="klein" disabled={wartet} onClick={() => void aktion(async (signal) => {
                const quelle = await blattDatei(link);
                const s = quelle ? null : await pdfStand(link).catch(() => null);
                const ziele = [
                  ...new Set(
                    [
                      quelle?.datei.kennung,
                      quelle?.datei.pfad,
                      s?.vorhanden ? s.datei : undefined,
                      link.split("#", 1)[0].trim(),
                    ].filter((x): x is string => Boolean(x)),
                  ),
                ];
                const brett = await blattWhiteboard(ziele, signal, blatt.id);
                if (signal.aborted) return;
                if (!brett) throw new Error(tr("Zu diesem Blatt gibt es noch kein Übungs-Whiteboard.", "There is no exercise whiteboard for this sheet yet."));
                const wb = await whiteboardOeffnen(brett.id);
                tutorBrett.setze({ art: "brett", brett: wb.id, titel: wb.titel });
                await freiSteuerung.frisch();
                if (!signal.aborted) geheZu("tutor");
              })}>Whiteboard</button>
            </>
          )}
          {naechste && !blatt.begonnen && (
            <button className="primaer klein" disabled={wartet} onClick={starte}>{tr("Übung starten", "Start exercise")}</button>
          )}
        </div>
        {fehler && <p className="fehler klein" role="alert">{fehler}</p>}
      </article>
      {offen && (
        <BlattOffen blatt={blatt} titelVon={titelVon} onLektion={onLektion} onGeaendert={onGeaendert} uebung={teilUebung} teil={teil} teilTick={teilTick} />
      )}
      {pdf && (
        <Dialog className="blatt-pdf-dialog" label={tr(`PDF zu ${blatt.titel}`, `PDF for ${blatt.titel}`)} onSchliessen={() => setPdf(null)} portal>
          <div className="blatt-pdf-kopf">
            <button onClick={() => setPdf(null)}>{tr("Schließen", "Close")}</button>
          </div>
          <PdfFenster
            datei={pdf.datei}
            seite={pdf.seite}
            kennung={pdfQuelle?.datei.kennung}
            lesen={pdfQuelle ? () => explorerApi.lesen(pdfQuelle.vault, pdfQuelle.datei.kennung) : undefined}
            meta={pdfQuelle ? () => explorerApi.meta(pdfQuelle.vault, pdfQuelle.datei.kennung) : undefined}
            cacheSchluessel={pdfQuelle ? `datei:${pdfQuelle.vault}:${pdfQuelle.datei.kennung}` : undefined}
            onFehler={(e) => {
              setPdf(null);
              setFehler(e);
            }}
          />
        </Dialog>
      )}
      {uebung && <BlattUebung {...uebung} titel={blatt.titel} pruefung={blatt.id} onZu={() => setUebung(null)} />}
    </li>
  );
}
