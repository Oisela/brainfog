import { useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { tauriBrettApi } from "../../brett/api";
import { tutorBrett } from "../../brett/seite";
import { Dialog } from "../../design/Dialog";
import { Balken } from "../../design/Tinte";
import { Markdown } from "../../markdown/Markdown";
import "./dev-seiten.css";

// DEV: three normal pages (not whiteboards) built as they should look later, with fake data, laid over
// the main area from the dev strip: the cortex overview (with its profile and onboarding), the week and
// the tidy brain page. Leaving with a tab of the app closes them, like any other page.
// shortcut: everything here is fake data except the brain itself and its Sternbild/Liste/Chronik below.

export type DevSeite = "cortex" | "woche" | "muendlich";
let offen: DevSeite | null = null;
let cortexWahl = "el";
let cortexOnboarding: number | null = null;
const hoerer = new Set<() => void>();
export const devSeite = {
  zeige(s: DevSeite | null, fach?: string, onboardingSchritt?: number | null) {
    // Open Cortex under the real Cortex/Fächer tab (so Home's tooltips never bleed through!); Week under Home.
    if (s) {
      const zielOrt = s === "cortex" ? "faecher" : "heute";
      const altOrt = offen === "cortex" ? "faecher" : offen ? "heute" : null;
      if (zielOrt !== altOrt) {
        document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[data-ort="${zielOrt}"]`)?.click();
      }
    }
    offen = s;
    if (fach) cortexWahl = fach;
    if (onboardingSchritt !== undefined) cortexOnboarding = onboardingSchritt;
    else if (!s) cortexOnboarding = null;
    for (const h of hoerer) h();
  },
};
const useOffen = () =>
  useSyncExternalStore(
    (h) => (hoerer.add(h), () => hoerer.delete(h)),
    () => offen,
  );


/** Opens a dev board by its title on the tutor page, if it was laid before. */
async function oeffneBrett(titel: string) {
  const k = (await tauriBrettApi.liste()).find((b) => b.titel === titel);
  const planung = titel === "Planung Woche (Dev)";
  if (!k && !planung) return;
  devSeite.zeige(null);
  document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[data-ort="tutor"]`)?.click();
  // The planning board is laid fresh when it is not there yet; the others come from their own dev buttons.
  if (!k) return void (await import("./uebersicht-planung")).legePlanungBrett();
  tutorBrett.setze({ art: "brett", brett: k.id, titel });
}

export function DevSeiten() {
  const s = useOffen();
  const [ziel, setZiel] = useState<HTMLElement | null>(null);
  useEffect(() => {
    if (!s) return;
    setZiel(document.querySelector<HTMLElement>(".hauptbereich"));
    // A tab of the app leaves the dev page, as it leaves any page.
    const zu = (e: Event) => (e.target as Element).closest?.(".reiter-ort, .kopf-orte button") && devSeite.zeige(null);
    document.addEventListener("click", zu, true);
    return () => document.removeEventListener("click", zu, true);
  }, [s]);
  if (!s || !ziel) return null;
  return createPortal(
    <div className="dev-seite">
      {s === "cortex" ? <CortexUebersicht /> : s === "muendlich" ? <MuendlichProtokoll /> : <Woche />}
    </div>,
    ziel,
  );
}

/* ------------------------------------------------------------------ fake data */

type Fach = { n: string; farbe: string };
const FAECHER: Record<string, Fach> = {
  el: { n: "Elektrostatik", farbe: "var(--x1)" },
  op: { n: "Optik", farbe: "var(--x3)" },
  qo: { n: "Quantenoptik", farbe: "var(--x5)" },
};
type Todo = { t: string; bis?: string; x?: boolean; sub: { t: string; x: boolean }[] };
type Liste = { n: string; anteil: number; boards: [titel: string, art: string, stand: string, brett?: string][] };
type Cortex = {
  steckbrief: {
    skriptum?: string;
    zweitskript?: string;
    notation: [string, string][];
    pruefung?: { form: string; dauer: string; termin: string };
    hilfsmittel?: { formelsammlung: boolean; merkblatt: boolean; taschenrechner?: boolean; skript?: boolean };
    altpruefungen: number;
    altpruefungenProf?: number;
    altpruefungenFremd?: number;
    aufgespart?: number;
    vorlesung?: string;
  };
  kann: string[];
  hakt: string[];
  todos: Todo[];
  termine: [string, string, boolean?][];
  listen: Liste[];
};
const CORTEX: Record<string, Cortex> = {
  el: {
    steckbrief: {
      skriptum: "Skriptum Elektrostatik (WS 26), 142 Seiten",
      zweitskript: "Jackson, Klassische Elektrodynamik (Kap. 1–4)",
      notation: [
        ["$\\vec E$", "elektrisches Feld"],
        ["$\\varphi$", "Potential"],
        ["$Q_{ein}$", "eingeschlossene Ladung"],
        ["$\\varepsilon_0$", "Feldkonstante"],
      ],
      pruefung: { form: "schriftlich", dauer: "90 min", termin: "Do 4. 2." },
      hilfsmittel: { formelsammlung: true, merkblatt: true, taschenrechner: false, skript: false },
      altpruefungen: 4,
      altpruefungenProf: 3,
      altpruefungenFremd: 1,
      aufgespart: 2,
      vorlesung: "Mo 10:00 und Mi 12:00, HS 1",
    },
    kann: ["Gaußfläche wählen", "Feld der Punktladung", "Kondensator: C = ε₀A/d"],
    hakt: ["Feld innen: Schale oder Vollkugel?", "ε₀ vergessen beim Erklären", "Potential stetig anschließen"],
    todos: [
      { t: "Blatt 4 abgeben", bis: "Do 18. 12.", sub: [{ t: "Aufgabe 1 Kugel", x: true }, { t: "Aufgabe 2 Kondensator", x: false }, { t: "Aufgabe 3 Ring", x: false }] },
      { t: "Probeprüfung 1 schreiben", bis: "Sa 16. 1.", sub: [] },
      { t: "Gauß-Formeln aufs Merkblatt", x: true, sub: [] },
    ],
    termine: [["Do 18. 12.", "Abgabe Blatt 4"], ["Di 23. 12.", "Check"], ["Sa 16. 1.", "Erste Probe", true], ["Do 4. 2.", "Prüfung", true]],
    listen: [
      { n: "Gaußsches Gesetz", anteil: 0.7, boards: [["Gauß und Coulomb", "Lektion", "gestern", "Lektion Gauß (Dev)"], ["Feld einer Hohlkugel", "Übung", "offen"]] },
      { n: "Blatt 1", anteil: 0.33, boards: [["Aufgabe 1 Kugel", "Übung", "angefangen", "Übung Blatt 1 (Dev)"], ["Aufgabe 2 Kondensator", "Übung", "offen"]] },
      { n: "Prüfung", anteil: 0.6, boards: [["Probeprüfung 1", "Probeprüfung", "18 / 30", "Probeprüfung (Dev)"], ["Wiederholen", "Abfragen", "12 fällig", "Wiederholen (Dev)"]] },
      { n: "Merkblatt A4", anteil: 0.5, boards: [["Merkblatt Elektrostatik", "Merkblatt", "1 Seite", "Merkblatt Elektrostatik (Dev)"]] },
    ],
  },
  op: {
    steckbrief: { skriptum: "Hecht, Optik (Kapitel 4–8)", notation: [], pruefung: { form: "mündlich", dauer: "30 min", termin: "KW 5" }, altpruefungen: 0, vorlesung: "Di 9:00, HS 2" },
    kann: ["Brewster-Winkel"],
    hakt: ["Fresnel-Formeln: s und p verwechselt"],
    todos: [{ t: "Kapitel 4 Polarisation", sub: [{ t: "Brewster-Winkel", x: true }, { t: "Fresnel-Formeln", x: false }] }],
    termine: [["Mo 21. 12.", "VO Fresnel"], ["KW 5", "Prüfung", true]],
    listen: [{ n: "Polarisation", anteil: 0.6, boards: [["Brewster-Winkel", "Lektion", "fertig"], ["Polarisation durch Reflexion", "Übung", "offen"]] }],
  },
  qo: {
    steckbrief: { notation: [], altpruefungen: 2 },
    kann: [],
    hakt: ["Fock-Zustand: Leiteroperatoren unklar"],
    todos: [{ t: "Blatt 9", bis: "Fr 8. 1.", sub: [{ t: "Leiteroperatoren", x: true }, { t: "Fock-Zustand", x: false }] }],
    termine: [["Fr 8. 1.", "Abgabe Blatt 9"]],
    listen: [{ n: "Quantisiertes Feld", anteil: 0.4, boards: [["Leiteroperatoren", "Lektion", "fertig"], ["Feld im Fock-Zustand", "Übung", "angefangen"]] }],
  },
};

/** What the cortex still lacks, each with the onboarding step that settles it. */
function luecken(c: Cortex): [string, number][] {
  const s = c.steckbrief;
  const l: [string, number][] = [];
  if (!s.skriptum) l.push(["Kein Hauptskriptum gewählt", 0]);
  if (!s.notation.length) l.push(["Notation noch nicht aus dem Skriptum gezogen", 1]);
  if (!s.pruefung) l.push(["Prüfung unklar: Form, Dauer, Termin", 2]);
  if (!s.hilfsmittel) l.push(["Hilfsmittel unklar: Formelsammlung, eigenes Merkblatt?", 2]);
  if (!s.vorlesung) l.push(["Vorlesungstermine fehlen", 3]);
  return l;
}

/* ------------------------------------------------------------------ cortex overview */

function Kopf({ titel, children }: { titel: string; children?: ReactNode }) {
  return (
    <header className="ds-kopf">
      <h1>{titel}</h1>
      <span className="etikett">Dev · Beispieldaten</span>
      <span className="ds-platz" />
      {children}
      <button type="button" aria-label="Seite schließen" onClick={() => devSeite.zeige(null)}>
        ✕
      </button>
    </header>
  );
}

function CortexUebersicht() {
  const [fach, setFach] = useState(cortexWahl);
  const [ansicht, setAnsicht] = useState<"liste" | "kacheln">("liste");
  const [onboarding, setOnboarding] = useState<number | null>(cortexOnboarding);
  const [todos, setTodos] = useState(() => structuredClone(CORTEX));
  const [neu, setNeu] = useState("");
  const [frisch, setFrisch] = useState(false);
  useEffect(() => {
    const sync = () => {
      setFach(cortexWahl);
      setOnboarding(cortexOnboarding);
    };
    hoerer.add(sync);
    return () => void hoerer.delete(sync);
  }, []);
  const c = todos[fach];
  const s = c.steckbrief;
  const fehlt = luecken(c);
  const setze = (f: (c: Cortex) => void) => setTodos((alt) => (f(alt[fach]), { ...alt }));
  return (
    <div className="ds-seite" style={{ ["--fc" as string]: FAECHER[fach].farbe }}>
      <Kopf titel="Cortex-Übersicht">
        <span className="auswahl" role="group" aria-label="Cortex">
          {Object.entries(FAECHER).map(([k, f]) => (
            <button key={k} type="button" aria-pressed={k === fach} onClick={() => setFach(k)}>
              {f.n}
            </button>
          ))}
        </span>
        <button type="button" onClick={() => setOnboarding(0)}>
          + Neuer Cortex
        </button>
      </Kopf>

      <section className="ds-oben">
        <div className="karte ds-steckbrief" aria-labelledby="ds-sb">
          <div className="ds-zeile">
            <h2 id="ds-sb">Steckbrief · {FAECHER[fach].n}</h2>
            <span className="ds-platz" />
            <button type="button" disabled={frisch} onClick={() => (setFrisch(true), window.setTimeout(() => setFrisch(false), 1500))}>
              {frisch ? "Frischt auf …" : "Auffrischen"}
            </button>
          </div>
          <dl className="ds-dl">
            <dt>Hauptskriptum</dt>
            <dd>{s.skriptum ?? <span className="gedaempft">noch keins</span>} <span className="gedaempft klein">daraus zieht der Tutor die Notation</span></dd>
            <dt>Zweitskript</dt>
            <dd>{s.zweitskript ?? <span className="gedaempft">keins hinterlegt</span>}</dd>
            <dt>Notation (DB)</dt>
            <dd>
              {s.notation.length ? (
                <table className="ds-tabelle">
                  <tbody>
                    {s.notation.map(([sym, bed]) => (
                      <tr key={sym}>
                        <td>
                          <Markdown text={sym} />
                        </td>
                        <td>{bed}</td>
                      </tr>
                    ))}
                  </tbody>
                  <caption className="gedaempft klein">Abweichungen von der Standard-Notation · einmalig aus Skript in Datenbank gespeichert</caption>
                </table>
              ) : (
                <span className="gedaempft">noch nicht gezogen</span>
              )}
            </dd>
            <dt>Prüfung</dt>
            <dd>{s.pruefung ? `${s.pruefung.form}, ${s.pruefung.dauer}, ${s.pruefung.termin}` : <span className="gedaempft">unklar</span>}</dd>
            <dt>Hilfsmittel</dt>
            <dd>
              {s.hilfsmittel ? (
                <>
                  Formelsammlung {s.hilfsmittel.formelsammlung ? "ja" : "nein"} · A4-Merkblatt {s.hilfsmittel.merkblatt ? "ja" : "nein"}
                  {s.hilfsmittel.taschenrechner ? " · Taschenrechner ja" : ""}
                  {s.hilfsmittel.skript ? " · Skript (Open-Book)" : ""}
                </>
              ) : (
                <span className="gedaempft">unklar</span>
              )}
            </dd>
            <dt>Altprüfungen</dt>
            <dd className="ds-zeile">
              <span>
                {s.altpruefungen ? (
                  <>
                    {s.altpruefungen} vorhanden
                    {s.altpruefungenProf !== undefined && (
                      <span className="gedaempft klein">
                        {" "}
                        ({s.altpruefungenProf} vom Prof · {s.altpruefungenFremd ?? 0} fremd · {s.aufgespart ?? 0} aufgespart)
                      </span>
                    )}
                  </>
                ) : (
                  <span className="gedaempft">keine</span>
                )}
              </span>
              {s.altpruefungen > 0 && (
                <>
                  <span className="ds-platz" />
                  <button
                    type="button"
                    data-testid="cortex-probepruefung-btn"
                    onClick={() => {
                      devSeite.zeige(null);
                      document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[data-ort="tutor"]`)?.click();
                      window.dispatchEvent(new CustomEvent("brainfog:probepruefung-starten", { detail: { cortex: FAECHER[fach].n } }));
                    }}
                  >
                    ▶ Probeprüfung starten
                  </button>
                </>
              )}
            </dd>
            <dt>Vorlesung</dt>
            <dd>{s.vorlesung ?? <span className="gedaempft">fehlt</span>}</dd>
          </dl>
        </div>
        <div className="stapel">
          <div className="karte">
            <h2>Was der Cortex weiß</h2>
            <ul className="liste-schlicht ds-wissen">
              {c.kann.map((k) => (
                <li key={k} data-art="kann">✓ {k}</li>
              ))}
              {c.hakt.map((k) => (
                <li key={k} data-art="hakt">✗ {k}</li>
              ))}
              {!c.kann.length && !c.hakt.length && <li className="gedaempft">Noch nichts abgefragt.</li>}
            </ul>
            <p className="gedaempft klein">aus deinen Abfragen</p>
          </div>
          <div className="karte">
            <h2>Was fehlt noch</h2>
            {fehlt.length ? (
              <ul className="liste-schlicht">
                {fehlt.map(([t, schritt]) => (
                  <li key={t} className="ds-zeile">
                    <span>{t}</span>
                    <span className="ds-platz" />
                    <button type="button" onClick={() => setOnboarding(schritt)}>
                      Jetzt klären
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="gedaempft">Nichts. Der Cortex ist vollständig eingerichtet.</p>
            )}
          </div>
        </div>
      </section>

      <section className="ds-raster">
        <div className="stapel">
          <div className="karte">
            <h2>To-dos</h2>
            {c.todos.map((t, i) => {
              const fertig = t.sub.length ? t.sub.every((u) => u.x) : !!t.x;
              return (
                <div key={i}>
                  <label className="ds-todo" data-fertig={fertig || undefined}>
                    <input type="checkbox" checked={fertig} onChange={(e) => setze((c) => (t.sub.length ? c.todos[i].sub.forEach((u) => (u.x = e.target.checked)) : (c.todos[i].x = e.target.checked)))} />
                    <span>
                      {t.t} {t.bis && <span className="ds-frist">{t.bis}</span>}
                    </span>
                  </label>
                  {t.sub.map((u, j) => (
                    <label key={j} className="ds-todo ds-unter" data-fertig={u.x || undefined}>
                      <input type="checkbox" checked={u.x} onChange={(e) => setze((c) => (c.todos[i].sub[j].x = e.target.checked))} />
                      <span>{u.t}</span>
                    </label>
                  ))}
                </div>
              );
            })}
            <form
              className="ds-zeile"
              onSubmit={(e) => {
                e.preventDefault();
                if (neu.trim()) setze((c) => c.todos.push({ t: neu.trim(), sub: [] }));
                setNeu("");
              }}>
              <input value={neu} onChange={(e) => setNeu(e.target.value)} placeholder="Neues To-do" aria-label="Neues To-do" />
              <button type="submit">+ To-do</button>
            </form>
          </div>
          <div className="karte">
            <h2>Termine</h2>
            {c.termine.map(([w, t, rot]) => (
              <div key={w + t} className="ds-termin">
                <span className="gedaempft">{w}</span>
                <span className={rot ? "ds-frist" : undefined}>{t}</span>
              </div>
            ))}
          </div>
        </div>
        <div>
          <div className="ds-zeile">
            <h2>Whiteboards</h2>
            <span className="ds-platz" />
            <span className="auswahl" role="group" aria-label="Ansicht">
              <button type="button" aria-pressed={ansicht === "liste"} onClick={() => setAnsicht("liste")}>
                Liste
              </button>
              <button type="button" aria-pressed={ansicht === "kacheln"} onClick={() => setAnsicht("kacheln")}>
                Kacheln
              </button>
            </span>
            <button type="button" className="primaer">
              + Whiteboard
            </button>
          </div>
          <button type="button" className="ds-board ds-planung" onClick={() => void oeffneBrett("Planung Woche (Dev)")}>
            <Vorschau />
            <span>Planungs-Whiteboard</span>
            <span className="gedaempft klein">Wochen, Ziele, was hakt</span>
          </button>
          {c.listen.map((l, i) => (
            <details key={l.n} className="ds-liste" open={i < 2}>
              <summary>
                <i className="ds-punkt" />
                <span>{l.n}</span>
                <span className="gedaempft klein">{l.boards.length} Whiteboards</span>
                <Balken anteil={l.anteil} farbe="var(--fc)" name={`${l.n}: Stand`} />
              </summary>
              <div className={ansicht === "kacheln" ? "ds-kacheln" : undefined}>
                {l.boards.map(([t, art, stand, brett]) => (
                  <button key={t} type="button" className="ds-board" disabled={!brett} title={brett ? undefined : "Beispiel ohne Whiteboard"} onClick={() => brett && void oeffneBrett(brett)}>
                    <Vorschau />
                    <span>{t}</span>
                    <span className="gedaempft klein">
                      {art} · {stand}
                    </span>
                  </button>
                ))}
              </div>
            </details>
          ))}
        </div>
      </section>
      {onboarding !== null && (
        <Onboarding
          start={onboarding}
          fach={FAECHER[fach].n}
          onUebernehmen={(daten) => {
            setze((cx) => {
              cx.steckbrief.skriptum = daten.hauptskript || cx.steckbrief.skriptum;
              cx.steckbrief.zweitskript = daten.zweitskript || undefined;
              cx.steckbrief.pruefung = { form: daten.form, dauer: daten.dauer, termin: daten.termin };
              cx.steckbrief.hilfsmittel = {
                formelsammlung: daten.fs,
                merkblatt: daten.mb,
                taschenrechner: daten.tr,
                skript: daten.openBook,
              };
              cx.steckbrief.altpruefungen = daten.altProf + daten.altFremd;
              cx.steckbrief.altpruefungenProf = daten.altProf;
              cx.steckbrief.altpruefungenFremd = daten.altFremd;
              cx.steckbrief.aufgespart = daten.aufgespart;
              if (!cx.steckbrief.notation.length) cx.steckbrief.notation = [...CORTEX.el.steckbrief.notation];
            });
            cortexOnboarding = null;
            setOnboarding(null);
          }}
          onEnde={() => {
            cortexOnboarding = null;
            setOnboarding(null);
          }}
        />
      )}
    </div>
  );
}

function Vorschau() {
  return (
    <span className="ds-vorschau" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

/* ------------------------------------------------------------------ onboarding */

type QuellenRolle = "hauptskript" | "zweitskript" | "uebung" | "alt_prof" | "alt_fremd" | "ignorieren";
interface QuellenZeile {
  datei: string;
  rolle: QuellenRolle;
  aufgespart: boolean;
}
const START_QUELLEN: QuellenZeile[] = [
  { datei: "skript-ws26.pdf", rolle: "hauptskript", aufgespart: false },
  { datei: "jackson-kap1-4.pdf", rolle: "zweitskript", aufgespart: false },
  { datei: "blatt-1-bis-4.pdf", rolle: "uebung", aufgespart: false },
  { datei: "klausur-2025-prof.pdf", rolle: "alt_prof", aufgespart: true },
  { datei: "klausur-2024-prof.pdf", rolle: "alt_prof", aufgespart: true },
  { datei: "klausur-eth-fremd.pdf", rolle: "alt_fremd", aufgespart: false },
];

const SCHRITTE = ["Quellen einordnen", "Notation prüfen", "Prüfung & Hilfsmittel", "Termine", "Fertig"];

function Onboarding({
  start,
  fach,
  onUebernehmen,
  onEnde,
}: {
  start: number;
  fach: string;
  onUebernehmen: (daten: {
    hauptskript: string;
    zweitskript: string;
    form: string;
    dauer: string;
    termin: string;
    fs: boolean;
    mb: boolean;
    tr: boolean;
    openBook: boolean;
    altProf: number;
    altFremd: number;
    aufgespart: number;
  }) => void;
  onEnde: () => void;
}) {
  const [n, setN] = useState(start);
  useEffect(() => setN(start), [start]);
  const [quellen, setQuellen] = useState<QuellenZeile[]>(() => START_QUELLEN.map((q) => ({ ...q })));
  const [form, setForm] = useState("schriftlich");
  const [dauer, setDauer] = useState("90 min");
  const [termin, setTermin] = useState("Do 4. 2.");
  const [fs, setFs] = useState(true);
  const [mb, setMb] = useState(true);
  const [tr, setTr] = useState(false);
  const [openBook, setOpenBook] = useState(false);

  const hauptskript = quellen.find((q) => q.rolle === "hauptskript")?.datei ?? "";
  const zweitskript = quellen.find((q) => q.rolle === "zweitskript")?.datei ?? "";
  const altProf = quellen.filter((q) => q.rolle === "alt_prof").length;
  const altFremd = quellen.filter((q) => q.rolle === "alt_fremd").length;
  const aufgespart = quellen.filter((q) => (q.rolle === "alt_prof" || q.rolle === "alt_fremd") && q.aufgespart).length;

  return (
    <Dialog className="ds-onboarding" label={`Cortex einrichten: ${fach}`} onSchliessen={onEnde}>
      <header className="ds-zeile">
        <h2>Cortex einrichten · {fach}</h2>
        <span className="ds-platz" />
        <span className="gedaempft">
          Schritt {n + 1} von {SCHRITTE.length}
        </span>
      </header>
      <ol className="ds-schritte">
        {SCHRITTE.map((s, i) => (
          <li key={s} data-stand={i < n ? "fertig" : i === n ? "jetzt" : undefined}>
            {s}
          </li>
        ))}
      </ol>
      <div className="ds-schritt">
        {n === 0 && (
          <div className="stapel">
            <p className="gedaempft klein">
              Ordner gescannt: 6 PDFs gefunden. Sag kurz, was Hauptskriptum, Zweitskript und Altprüfung (vom eigenen Prof vs. fremd) ist.
            </p>
            <table className="ds-tabelle">
              <thead>
                <tr>
                  <th>Datei</th>
                  <th>Rolle im Cortex</th>
                  <th>Aufgespart?</th>
                </tr>
              </thead>
              <tbody>
                {quellen.map((q, idx) => {
                  const istAlt = q.rolle === "alt_prof" || q.rolle === "alt_fremd";
                  return (
                    <tr key={q.datei}>
                      <td className="mono">{q.datei}</td>
                      <td>
                        <select
                          aria-label={`Rolle für ${q.datei}`}
                          value={q.rolle}
                          onChange={(e) => {
                            const neuRolle = e.target.value as QuellenRolle;
                            setQuellen((alt) =>
                              alt.map((z, i) =>
                                i === idx
                                  ? { ...z, rolle: neuRolle, aufgespart: neuRolle === "alt_prof" ? true : neuRolle === "alt_fremd" ? z.aufgespart : false }
                                  : neuRolle === "hauptskript" && z.rolle === "hauptskript"
                                    ? { ...z, rolle: "zweitskript" }
                                    : z,
                              ),
                            );
                          }}
                        >
                          <option value="hauptskript">Hauptskriptum (Notation)</option>
                          <option value="zweitskript">Zweitskript / Buch</option>
                          <option value="uebung">Übungsblatt</option>
                          <option value="alt_prof">Altprüfung · eigener Prof</option>
                          <option value="alt_fremd">Altprüfung · fremd / andere Uni</option>
                          <option value="ignorieren">Ignorieren</option>
                        </select>
                      </td>
                      <td>
                        {istAlt ? (
                          <label className="ds-todo">
                            <input
                              type="checkbox"
                              checked={q.aufgespart}
                              onChange={(e) =>
                                setQuellen((alt) => alt.map((z, i) => (i === idx ? { ...z, aufgespart: e.target.checked } : z)))
                              }
                            />
                            <span>aufgespart</span>
                          </label>
                        ) : (
                          <span className="gedaempft klein">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {n === 1 && (
          <>
            <p>Aus {hauptskript || "Hauptskriptum"} gezogen. Stimmt das so? Ändern geht mit einem Klick.</p>
            <table className="ds-tabelle">
              <thead>
                <tr>
                  <th>Symbol</th>
                  <th>Bedeutung</th>
                </tr>
              </thead>
              <tbody>
                {CORTEX.el.steckbrief.notation.map(([s, b]) => (
                  <tr key={s}>
                    <td>
                      <Markdown text={s} />
                    </td>
                    <td contentEditable suppressContentEditableWarning>
                      {b}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
        {n === 2 && (
          <div className="stapel">
            <span className="auswahl" role="group" aria-label="Form der Prüfung">
              {["schriftlich", "mündlich"].map((f) => (
                <button
                  key={f}
                  type="button"
                  aria-pressed={form === f}
                  onClick={() => {
                    setForm(f);
                    setDauer(f === "mündlich" ? "30 min" : "90 min");
                  }}
                >
                  {f}
                </button>
              ))}
            </span>
            <label className="ds-zeile">
              Dauer <input value={dauer} onChange={(e) => setDauer(e.target.value)} aria-label="Dauer" />
            </label>
            <label className="ds-zeile">
              Termin <input value={termin} onChange={(e) => setTermin(e.target.value)} aria-label="Termin" />
            </label>
            <p className="gedaempft klein">Was darfst du in der Prüfung benutzen? (Steuert direkt „Hilfsmittel“ in der Probeprüfung)</p>
            <label className="ds-todo">
              <input type="checkbox" checked={fs} onChange={(e) => setFs(e.target.checked)} />
              <span>Formelsammlung erlaubt</span>
            </label>
            <label className="ds-todo">
              <input type="checkbox" checked={mb} onChange={(e) => setMb(e.target.checked)} />
              <span>eigenes A4-Merkblatt erlaubt</span>
            </label>
            <label className="ds-todo">
              <input type="checkbox" checked={tr} onChange={(e) => setTr(e.target.checked)} />
              <span>Taschenrechner erlaubt</span>
            </label>
            <label className="ds-todo">
              <input type="checkbox" checked={openBook} onChange={(e) => setOpenBook(e.target.checked)} />
              <span>Skript / Open-Book erlaubt</span>
            </label>
            <p className="gedaempft klein">
              Altprüfungen: {altProf} vom eigenen Prof · {altFremd} fremd ({aufgespart} aufgespart — der Tutor spoilert sie nicht).
            </p>
          </div>
        )}
        {n === 3 && (
          <div className="stapel">
            <p>Diese Vorlesungstermine habe ich in TickTick gefunden:</p>
            {["Mo 10:00 · HS 1", "Mi 12:00 · HS 1"].map((t) => (
              <label key={t} className="ds-todo">
                <input type="checkbox" defaultChecked />
                <span>{t}</span>
              </label>
            ))}
          </div>
        )}
        {n === 4 && (
          <div className="stapel">
            <p>
              <b>{fach}</b> ist eingerichtet: Hauptskript <b>{hauptskript || "keins"}</b>
              {zweitskript ? `, Zweitskript ${zweitskript}` : ""}, Prüfung {form} ({dauer}, {termin}), Formelsammlung {fs ? "ja" : "nein"},
              Merkblatt {mb ? "ja" : "nein"}
              {tr ? ", Taschenrechner ja" : ""}
              {openBook ? ", Open-Book" : ""}.
            </p>
            <p className="gedaempft">
              {altProf} Altprüfungen vom Prof ({aufgespart} aufgespart) + {altFremd} fremde sind hinterlegt. Tutor &amp; Probeprüfung übernehmen diese Regeln sofort.
            </p>
          </div>
        )}
      </div>
      <footer className="ds-zeile">
        <button type="button" disabled={n === 0} onClick={() => setN(n - 1)}>
          Zurück
        </button>
        <span className="ds-platz" />
        <button type="button" onClick={onEnde}>
          Später
        </button>
        <button
          type="button"
          className="primaer"
          onClick={() =>
            n === SCHRITTE.length - 1
              ? onUebernehmen({ hauptskript, zweitskript, form, dauer, termin, fs, mb, tr, openBook, altProf, altFremd, aufgespart })
              : setN(n + 1)
          }
        >
          {n === SCHRITTE.length - 1 ? "Fertig & übernehmen" : "Weiter"}
        </button>
      </footer>
    </Dialog>
  );
}

/* ------------------------------------------------------------------ week */

const TAGE = ["Mo 14.", "Di 15.", "Mi 16.", "Do 17.", "Fr 18.", "Sa 19.", "So 20."];
const HEUTE = 2;
// [day, text, fixed date from TickTick?, days it has been lying]
const WOCHE: Record<string, [number, string, boolean?, number?][]> = {
  el: [[0, "Lektion Gauß verstanden"], [2, "Übung Vollkugel fertig"], [3, "Blatt 4 A2+A3 fertig", false, 2], [4, "Abgabe Blatt 4", true], [5, "Merkblatt: Gauß-Formeln"]],
  op: [[0, "VO Optik", true], [3, "Fresnel-Formeln verstanden"], [6, "Wiederholen Polarisation"]],
  qo: [[1, "Blatt 9 A1 fertig"], [2, "VO Quantenoptik", true], [4, "Fock-Zustand verstanden", false, 3]],
};
const ACHT: [string, string, string?][] = [
  ["KW 51", "Abgabe Blatt 4", "el"],
  ["KW 52", "Check 23. 12."],
  ["KW 53", ""],
  ["KW 1", ""],
  ["KW 2", "Abgabe Blatt 9", "qo"],
  ["KW 3", "Erste Probe 16. 1.", "pruefung"],
  ["KW 4", "Proben auf Zeit"],
  ["KW 5", "Prüfungswoche", "pruefung"],
];

function Woche() {
  const last = TAGE.map((_, i) => Object.values(WOCHE).flat().filter(([t, , fest]) => t === i && !fest).length);
  return (
    <div className="ds-seite">
      <Kopf titel="Woche" />
      <section className="ds-oben">
        <div className="karte">
          <h2>Ziele bis zur Prüfungswoche</h2>
          <ol className="ds-ziele">
            <li>Gauß und Kondensatoren sitzen</li>
            <li>Blatt 4 und 9 abgegeben</li>
            <li>Erste Probe mindestens 60 %</li>
          </ol>
        </div>
        <div className="karte">
          <h2>Nächste 8 Wochen</h2>
          <div className="ds-acht">
            {ACHT.map(([kw, t, f], i) => (
              <div key={kw} className="ds-kw" data-jetzt={i === 0 || undefined}>
                <span className="gedaempft klein">{kw}</span>
                {t &&
                  (t.includes("Probe") ? (
                    <button
                      type="button"
                      className="ds-ding"
                      data-pruefung="true"
                      onClick={() => {
                        devSeite.zeige(null);
                        document.querySelector<HTMLButtonElement>(`:is(.reiter-ort, .kopf-orte button)[data-ort="tutor"]`)?.click();
                        window.dispatchEvent(new CustomEvent("brainfog:probepruefung-starten", { detail: { cortex: "Elektrostatik" } }));
                      }}
                    >
                      {t}
                    </button>
                  ) : (
                    <span className="ds-ding" data-pruefung={f === "pruefung" || undefined} style={f && FAECHER[f] ? { ["--fc" as string]: FAECHER[f].farbe } : undefined}>
                      {t}
                    </span>
                  ))}
              </div>
            ))}
          </div>
        </div>
      </section>
      <section className="ds-woche">
        <div className="ds-matrix" role="table" aria-label="Woche nach Fach und Tag">
          <span />
          {TAGE.map((t, i) => (
            <span key={t} className="ds-tag" data-heute={i === HEUTE || undefined}>
              {t}
              {i === HEUTE && " · heute"}
              <span className={last[i] > 3 ? "ds-frist" : "gedaempft"}>{last[i]}/3</span>
            </span>
          ))}
          {Object.entries(WOCHE).map(([k, dinge]) => (
            <div key={k} className="ds-bahn" style={{ ["--fc" as string]: FAECHER[k].farbe }}>
              <span className="ds-fach">{FAECHER[k].n}</span>
              {TAGE.map((_, i) => (
                <span key={i} className="ds-zelle">
                  {dinge
                    .filter(([t]) => t === i)
                    .map(([, text, fest, liegt]) => (
                      <span key={text} className="ds-ding" data-fest={fest || undefined}>
                        {text}
                        {liegt && <span className="ds-liegt" aria-label={`liegt seit ${liegt} Tagen`}>{"•".repeat(liegt)}</span>}
                      </span>
                    ))}
                </span>
              ))}
            </div>
          ))}
        </div>
        <aside className="stapel">
          <div className="karte ds-hakt">
            <h2>Hakt</h2>
            <p>
              <b>Fock-Zustand</b>
            </p>
            <dl className="ds-dl">
              <dt>Warum</dt>
              <dd>Leiteroperatoren unklar</dd>
              <dt>Was tun</dt>
              <dd>kurze Lektion vorher</dd>
              <dt>bis</dt>
              <dd>Do</dd>
            </dl>
          </div>
          <div className="karte">
            <h2>Später</h2>
            <ul className="liste-schlicht">
              <li>Optik Kapitel 5</li>
              <li>Merkblatt Quantenoptik</li>
            </ul>
          </div>
          <div className="karte">
            <h2>Legende</h2>
            <p className="gedaempft klein">Farbe = Fach · gestrichelt = fester Termin aus TickTick · rot = Prüfung oder hakt · • = liegt schon Tage · 2/3 = Sachen am Tag, höchstens 3</p>
          </div>
        </aside>
      </section>
    </div>
  );
}

/* ------------------------------------------------------------------ oral exam protocol */

function MuendlichProtokoll() {
  const BEGRUENDUNG: Record<string, string> = {
    "Gaußsches Gesetz (Integralform)": "Sicher hergeleitet und Symmetrie sofort begründet.",
    "Vollkugel innen (Q_ein ∝ r³)": "Zuerst Gesamtladung Q genommen, nach Nachfrage richtig korrigiert.",
    "Potential stetig bei r = R": "Randbedingung fehlte — kurz nochmal als Lektion durchgehen.",
  };
  const [noten, setNoten] = useState<Record<string, "sitzt" | "wacklig" | "nicht">>({
    "Gaußsches Gesetz (Integralform)": "sitzt",
    "Vollkugel innen (Q_ein ∝ r³)": "wacklig",
    "Potential stetig bei r = R": "nicht",
  });
  const [uebernommen, setUebernommen] = useState(false);

  return (
    <div className="ds-seite">
      <Kopf titel="Mündliche Probeprüfung · Protokoll" />
      <section className="karte stapel">
        <p className="gedaempft">
          Nach dem 30-min-Gespräch schlägt der Prüfer Bewertungen vor. Du kannst jede Zeile selbst korrigieren, bevor sie ins Gehirn übernommen wird.
        </p>
        <table className="ds-tabelle">
          <thead>
            <tr>
              <th>Thema / Konzept</th>
              <th>Begründung</th>
              <th>Bewertung (korrigierbar)</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {Object.entries(noten).map(([thema, wert]) => (
              <tr key={thema}>
                <td>{thema}</td>
                <td className="gedaempft klein">{BEGRUENDUNG[thema]}</td>
                <td>
                  <span className="auswahl" role="group" aria-label={`Bewertung für ${thema}`}>
                    {(
                      [
                        ["sitzt", "Sitzt"],
                        ["wacklig", "Wacklig"],
                        ["nicht", "Sitzt nicht"],
                      ] as const
                    ).map(([id, label]) => (
                      <button
                        key={id}
                        type="button"
                        aria-pressed={wert === id}
                        onClick={() => {
                          setUebernommen(false);
                          setNoten((alt) => ({ ...alt, [thema]: id }));
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </span>
                </td>
                <td>
                  {wert !== "sitzt" && (
                    <button
                      type="button"
                      onClick={() => {
                        devSeite.zeige(null);
                        void import("./lektion-uebung").then((m) => m.legeLektionBrett());
                      }}
                    >
                      Thema jetzt üben →
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="ds-zeile">
          <span className="gedaempft klein">
            {uebernommen ? "✓ Ins Gehirn übernommen (Wiederholungen geplant)." : "Erst nach deinem Klick gehen die Belege ins Gehirn."}
          </span>
          <span className="ds-platz" />
          <button type="button" className="primaer" onClick={() => setUebernommen(true)}>
            {uebernommen ? "Übernommen ✓" : "Ins Gehirn übernehmen"}
          </button>
        </div>
      </section>
    </div>
  );
}
