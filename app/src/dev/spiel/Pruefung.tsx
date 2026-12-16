import { useEffect, useState, useSyncExternalStore } from "react";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettRechenzeile } from "../../../../typen/BrettRechenzeile";
import { neueId, tauriBrettApi } from "../../brett/api";
import { Markdown } from "../../markdown/Markdown";
import { Rahmen } from "./KachelStandard";
import { ablauf } from "./ablauf";
import { type Beispiel, legeRechnung } from "./kachel-arten";

// DEV: the exam on a whiteboard as in the sketch Alessio said yes to (16. 12., "Skizze Probeprüfung"):
// the whole exam sheet left (the real PDF tile), the A4 answer sheet in the middle with each task's
// own buttons, the tutor's margin right (correction as a question, the solution step by step, after
// hand-in the balance). Clock, pause, whole sheet, aids and hand-in in the board's head.
// shortcut: handwriting, correction and points are fake; the real tile reads his ink (#2120).

/** Where the exam is: writing, corrected, solution shown, handed in. */
type Stand = "schreiben" | "korrigiert" | "loesung" | "abgegeben";
export type SchreibModus = "app" | "papier";
export type PruefDaten = {
  brett: string;
  minuten: number;
  hilfsmittel: BrettLiegend[];
  blatt: string;
  /** Where the solution's calculation lies when he asks for it: right of the tutor's margin. */
  loesung?: { x: number; y: number };
  /** The exam sheet two ways: single A4 pages side by side (the default) or one scrolling viewer. */
  ansicht: { seiten: BrettLiegend[]; scrollen: BrettLiegend[] };
};

const KEY = "dev.pruefung";
let daten: PruefDaten | null = JSON.parse(localStorage.getItem(KEY) ?? "null");
let stand: Stand = "schreiben";
let schreibModus: SchreibModus = "app";
const hoerer = new Set<() => void>();
const meldePruefung = () => {
  for (const h of hoerer) h();
};
const setzeStand = (s: Stand) => {
  stand = s;
  meldePruefung();
};
const useStand = () =>
  useSyncExternalStore(
    (h) => (hoerer.add(h), () => hoerer.delete(h)),
    () => stand,
  );
const useSchreibModus = () =>
  useSyncExternalStore(
    (h) => (hoerer.add(h), () => hoerer.delete(h)),
    () => schreibModus,
  );

let blattWeg: (() => void) | null = null;
let loesungDa = false;
/** The solution as the tutor shows it: the real calculation tile, played step by step by the board. */
function zeigeLoesung() {
  setzeStand("loesung");
  if (!daten?.loesung || loesungDa) return;
  loesungDa = true;
  void legeRechnung(daten.brett, daten.loesung.x, daten.loesung.y, LOESUNG);
}
let blattArt: "seiten" | "scrollen" = "seiten";
/** Lays the exam sheet in the chosen way, taking the other away. */
async function zeigeBlatt(art: "seiten" | "scrollen") {
  if (!daten?.ansicht) return;
  blattWeg?.();
  blattArt = art;
  blattWeg = await lege(daten.brett, daten.ansicht[art]);
  setzeStand(stand);
}

export const pruefung = {
  async setze(d: PruefDaten, modus?: SchreibModus) {
    daten = d;
    localStorage.setItem(KEY, JSON.stringify(d));
    blattWeg = null;
    loesungDa = false;
    if (modus) schreibModus = modus;
    setzeStand("schreiben");
    await zeigeBlatt("seiten");
  },
  setzeModus(m: SchreibModus) {
    schreibModus = m;
    meldePruefung();
  },
  setzeStand(s: Stand) {
    setzeStand(s);
  },
  modus: () => schreibModus,
};

/** Lays elements for the tutor and returns how to take them away again. */
async function lege(brett: string, els: BrettLiegend[]): Promise<() => void> {
  const ids = await Promise.all(
    els.map(async (el) => {
      const id = neueId();
      const { wer: _w, schritt: _s, ...rein } = el;
      await tauriBrettApi.anhaengen(brett, { art: "brett_lege", wer: "tutor", element: { ...rein, id } as BrettLiegend });
      return id;
    }),
  );
  return () => ids.forEach((id) => void tauriBrettApi.anhaengen(brett, { art: "brett_weg", wer: "tutor", id }));
}

/** Clock with toggleable time-management (On/Off, Start/Pause/Stop, duration & per-task budget), whole sheet, aids and hand-in in the board's head. */
export function PruefKopf() {
  const s = useStand();
  const modus = useSchreibModus();
  const [zeitAn, setZeitAn] = useState(true);
  const [dauerMin, setDauerMin] = useState(daten?.minuten ?? 90);
  const [rest, setRest] = useState((daten?.minuten ?? 90) * 60);
  const [laeuft, setLaeuft] = useState(false);
  const [hilfe, setHilfe] = useState<null | (() => void)>(null);
  const ab = s === "abgegeben";
  useEffect(() => {
    document.body.classList.toggle("dev-pruefung-laeuft", !ab);
    return () => document.body.classList.remove("dev-pruefung-laeuft");
  }, [ab]);
  useEffect(() => {
    if (!zeitAn || !laeuft || ab) return;
    const t = window.setInterval(() => setRest((r) => Math.max(0, r - 1)), 1000);
    return () => window.clearInterval(t);
  }, [zeitAn, laeuft, ab]);
  useEffect(() => {
    if (zeitAn && laeuft && rest === 0 && !ab) {
      setLaeuft(false);
      setzeStand("abgegeben");
    }
  }, [zeitAn, laeuft, rest, ab]);
  const waehleDauer = (min: number) => {
    setDauerMin(min);
    setRest(min * 60);
    setLaeuft(false);
  };
  const h = Math.floor(rest / 3600);
  const zeit = `${h}:${String(Math.floor((rest % 3600) / 60)).padStart(2, "0")}:${String(rest % 60).padStart(2, "0")}`;
  const proAufgabe = Math.round(dauerMin / 3);
  return (
    <span className="spiel-pruefkopf" data-testid="pruef-kopf">
      <strong>Probeprüfung · Elektrostatik</strong>
      <button type="button" aria-pressed={zeitAn} onClick={() => setZeitAn((v) => !v)}>
        {zeitAn ? "Zeit: AN" : "Zeit: AUS"}
      </button>
      {zeitAn && (
        <span className="spiel-zeit-kachel" role="group" aria-label="Zeitmanagement">
          <span className="spiel-uhr-zeit">{ab ? "abgegeben" : zeit}</span>
          <button type="button" disabled={ab} className={!laeuft ? "primaer" : undefined} onClick={() => setLaeuft((v) => !v)}>
            {laeuft ? "Pause" : "Start"}
          </button>
          <button
            type="button"
            disabled={ab || (!laeuft && rest === dauerMin * 60)}
            onClick={() => {
              setLaeuft(false);
              setRest(dauerMin * 60);
            }}
          >
            Stopp
          </button>
          <span className="auswahl" role="group" aria-label="Prüfungsdauer">
            {([60, 90, 120] as const).map((m) => (
              <button key={m} type="button" disabled={laeuft || ab} aria-pressed={dauerMin === m} onClick={() => waehleDauer(m)}>
                {m}m
              </button>
            ))}
          </span>
          <span className="gedaempft klein">~{proAufgabe} min/Aufg.</span>
        </span>
      )}
      <span className="auswahl" role="group" aria-label="Prüfungsblatt">
        {(["seiten", "scrollen"] as const).map((a) => (
          <button key={a} type="button" aria-pressed={blattArt === a} onClick={() => void zeigeBlatt(a)}>
            {a === "seiten" ? "Seiten" : "Scrollen"}
          </button>
        ))}
      </span>
      <span className="auswahl" role="group" aria-label="Schreibmodus">
        {(
          [
            ["app", "In der App"],
            ["papier", "Auf Papier / Extern"],
          ] as const
        ).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={modus === id} onClick={() => pruefung.setzeModus(id)}>
            {label}
          </button>
        ))}
      </span>
      <button type="button" onClick={() => document.querySelectorAll(".brett :is(.brett-pdf, .brett-ausschnitt)").forEach((k) => k.animate([{ outline: "3px solid var(--accent)" }, { outline: "3px solid transparent" }], { duration: 1200 }))}>
        Ganzes Blatt
      </button>
      {/* The exam allows them (Fake): the formula sheet and his own one-page cheat sheet, read only. */}
      <button
        type="button"
        aria-pressed={!!hilfe}
        onClick={async () => {
          if (hilfe) return (hilfe(), setHilfe(null));
          if (!daten) return;
          const weg = await lege(daten.brett, daten.hilfsmittel);
          setHilfe(() => weg);
        }}>
        Hilfsmittel
      </button>
      <button type="button" className="primaer" disabled={ab} onClick={() => (setLaeuft(false), setzeStand("abgegeben"))}>
        Abgeben
      </button>
    </span>
  );
}

/** His handwriting on the sheet, line by line; `ok` is what the correction says about it. */
const SCHRIFT: [string, boolean][] = [
  ["Gaußfläche Kugel, Radius r", true],
  ["außen: E·4πr² = Q/ε₀", true],
  ["→ E = Q / (4πε₀ r²)", true],
  ["innen: E = Q r / (4πε₀ R³)", false],
  ["φ außen = Q / (4πε₀ r)", true],
];

/** The answer sheet: either lined A4 in-app writing OR compact expandable task sheet for paper/external writing.
 * In exercise mode (`uebung`), hints & corrections appear directly ON the sheet beside the relevant line
 * rather than being pushed out to a separate side column (Alessio 16. 12.).
 */
export function PruefBlatt({ uebung = false }: { uebung?: boolean }) {
  const s = useStand();
  const modus = useSchreibModus();
  const [papierFertig, setPapierFertig] = useState<Record<number, boolean>>({ 1: true, 2: true, 3: false });
  const [hinweisStufe, setHinweisStufe] = useState(0);
  const zeigt = s === "korrigiert" || s === "abgegeben";

  if (modus === "papier") {
    const aufgaben = [
      { n: 1, titel: "Kugelschale: E(r) und φ(r)", punkte: "6 / 10 P", hinweis: "Prüfe, wie viel Ladung innerhalb von r < R sitzt." },
      { n: 2, titel: "Plattenkondensator: C und Q", punkte: "10 / 10 P", hinweis: "C = ε₀A/d, dann Q = C·U." },
      { n: 3, titel: "Geladener Ring auf der Achse", punkte: "2 / 10 P", hinweis: "Symmetrie: nur die z-Komponente bleibt stehen." },
    ];
    return (
      <div className="spiel-kachel ganz pb-blatt" data-schreibmodus="papier">
        <p className="gedaempft klein">
          <b>Auf Papier / Extern:</b> Du rechnest auf Papier oder Tablet — hier klappst du jede Aufgabe auf, lädst bei Bedarf ein Foto hoch oder prüfst direkt.
        </p>
        {aufgaben.map((a) => (
          <details key={a.n} className="pb-abschnitt" open={a.n === 1}>
            <summary className="pb-kopf">
              <span>
                Aufgabe {a.n} · {a.titel}
              </span>
              {s === "abgegeben" ? (
                <span className="pb-punkte">{a.punkte}</span>
              ) : (
                <span className="gedaempft klein">{papierFertig[a.n] ? "✓ auf Papier fertig" : "offen"}</span>
              )}
            </summary>
            <div className="pb-hand">
              <label>
                <input
                  type="checkbox"
                  checked={!!papierFertig[a.n]}
                  onChange={(e) => setPapierFertig((alt) => ({ ...alt, [a.n]: e.target.checked }))}
                />{" "}
                Auf Papier / extern gerechnet
              </label>
            </div>
            {uebung || s !== "schreiben" ? (
              <>
                <div className="pb-hand">
                  <button type="button" onClick={() => setzeStand("korrigiert")}>
                    📷 Foto / Korrigieren
                  </button>{" "}
                  <button type="button" onClick={() => (uebung ? void ablauf.gehe(4) : zeigeLoesung())}>
                    Lösung aufklappen
                  </button>
                </div>
                <p className="gedaempft klein">Hinweis: {a.hinweis}</p>
              </>
            ) : (
              <p className="gedaempft klein">Prüfung läuft — Hilfe und Lösung erscheinen erst nach Abgabe.</p>
            )}
          </details>
        ))}
      </div>
    );
  }

  const kopf = (n: number, punkte: string, geschrieben: boolean) => (
    <div className="pb-kopf">
      <span>Aufgabe {n}</span>
      {s === "abgegeben" ? (
        <span className="pb-punkte">{punkte}</span>
      ) : uebung ? (
        <>
          <button type="button" onClick={() => n === 1 && setHinweisStufe((v) => (v + 1) % 3)}>
            {n === 1 && hinweisStufe > 0 ? `Hinweis (${hinweisStufe}/2)` : "Hinweis"}
          </button>
          <button type="button" disabled={!geschrieben} title={geschrieben ? undefined : "Erst selbst versuchen"} onClick={() => setzeStand("korrigiert")}>
            Korrigieren
          </button>
          <button type="button" disabled={!geschrieben} title={geschrieben ? undefined : "Erst selbst versuchen"} onClick={() => void ablauf.gehe(4)}>
            Lösung
          </button>
        </>
      ) : (
        <span className="gedaempft klein">Tutor stumm bis Abgabe</span>
      )}
    </div>
  );
  return (
    <div className="spiel-kachel ganz pb-blatt">
      <section className="pb-abschnitt">
        {kopf(1, "6 / 10 P", true)}
        {uebung && hinweisStufe > 0 && (
          <div className="pb-inline-notiz" data-art="hinweis" role="status">
            <b>{hinweisStufe === 1 ? "Hinweis 1 · Leitfrage" : "Hinweis 2 · Erster Schritt"}</b>
            <span>
              {hinweisStufe === 1
                ? "Welche geschlossene Fläche hat überall denselben Abstand zur Kugelmitte?"
                : "Nimm eine Kugel vom Radius r als Gaußfläche — für r < R liegt nur der Volumenanteil (r/R)³ innen."}
            </span>
          </div>
        )}
        {SCHRIFT.map(([t, ok], i) => (
          <div key={i}>
            <div className="pb-hand" data-falsch={s === "korrigiert" && !ok ? "" : undefined}>
              <span>{t}</span>
              {zeigt && <span className={ok ? "pb-ok" : "pb-no"}>{ok ? "✓" : "✗"}</span>}
              {!uebung && s === "korrigiert" && !ok && <span className="pb-linie" />}
            </div>
            {uebung && s === "korrigiert" && !ok && (
              <div className="pb-inline-notiz" data-art="korrektur" data-testid="blatt-inline-korrektur" role="status">
                <b>Korrektur direkt am Blatt · Zeile {i + 1}</b>
                <span>Welche Ladung liegt innerhalb deiner Fläche, wenn r &lt; R? Prüfe Vollkugel vs. Schale.</span>
                <span className="pb-inline-aktionen">
                  <button type="button" onClick={() => setHinweisStufe(2)}>
                    Noch ein Hinweis
                  </button>
                  <button type="button" onClick={() => (uebung ? void ablauf.gehe(4) : zeigeLoesung())}>
                    Schritt zeigen →
                  </button>
                </span>
              </div>
            )}
          </div>
        ))}
      </section>
      <section className="pb-abschnitt">
        {kopf(2, "10 / 10 P", true)}
        {["C = ε₀A/d = 88,5 pF", "Q = CU = 8,85 nC"].map((t) => (
          <div key={t} className="pb-hand">
            <span>{t}</span>
            {s === "abgegeben" && <span className="pb-ok">✓</span>}
          </div>
        ))}
      </section>
      <section className="pb-abschnitt">
        {kopf(3, "2 / 10 P", false)}
        <div className="pb-hand gedaempft">…</div>
      </section>
    </div>
  );
}

// One calculation, each line following from the one before (mathe-engine.md); the potential would be a second one.
const LOESUNG_ZEILEN: BrettRechenzeile[] = [
  { links: "$\\oint \\vec E\\cdot \\mathrm d\\vec A$", zeichen: "=", rechts: "$\\dfrac{Q_{ein}}{\\varepsilon_0}$", warum: "Gauß, Kugel vom Radius r" },
  { links: "$E\\cdot 4\\pi r^2$", zeichen: "=", rechts: "$\\dfrac{Q_{ein}}{\\varepsilon_0}$", warum: "Symmetrie" },
  { links: "$E$", zeichen: "=", rechts: "$\\dfrac{Q_{ein}}{4\\pi\\varepsilon_0 r^2}$", warum: "durch $4\\pi r^2$ teilen" },
  { links: "$E$", zeichen: "=", rechts: "$\\begin{cases} 0 & r<R \\\\ \\dfrac{Q}{4\\pi\\varepsilon_0 r^2} & r>R \\end{cases}$", warum: "innen keine Ladung, außen Q" },
];
const LOESUNG: Beispiel = {
  titel: "Lösung Aufgabe 1: Feld",
  zeilen: () => LOESUNG_ZEILEN,
  saetze: [
    "Wir legen eine Kugel vom Radius r um die Mitte und schreiben Gauß hin.",
    "Auf der Kugel ist E überall gleich, links wird es E mal Kugelfläche.",
    "Durch die Fläche teilen.",
    "Innen liegt keine Ladung, also ist das Feld null. Außen ist es wie bei einer Punktladung.",
  ],
};

/** The tutor's margin beside the sheet: what belongs to the task it stands next to. */
export function PruefRand() {
  const s = useStand();
  if (s === "schreiben")
    return (
      <div className="spiel-kachel ganz pr-leer">
        <span className="gedaempft">Prüfungsmodus aktiv — Tutor schweigt bis zur Abgabe.</span>
      </div>
    );
  if (s === "loesung")
    return (
      <div className="spiel-kachel ganz pr-leer">
        <span className="gedaempft">Die Lösung rechnet rechts daneben, Zeile für Zeile.</span>
      </div>
    );
  if (s === "abgegeben")
    return (
      <Rahmen
        art="Bilanz"
        titel="18 / 30 Punkte"
        fuss={
          <>
            {[1, 3].map((n) => (
              <button key={n} type="button" onClick={() => void import("./lektion-uebung").then((m) => m.legeUebungBrett())}>
                Aufgabe {n} zerlegen
              </button>
            ))}
          </>
        }>
        <div className="pr-balken">
          <i style={{ width: "60%" }} />
        </div>
        <Markdown text="Aufgabe 1: innen ist die Schale feldfrei, du hast die Vollkugel gerechnet. Aufgabe 3: kaum angefangen." />
      </Rahmen>
    );
  return (
    <div className="spiel-kachel ganz pr-notizen">
      <div className="pr-notiz" data-art="frage">
        <b>Aufgabe 1 · Zeile 4</b>
        <Markdown text="Welche Ladung liegt innerhalb deiner Gaußfläche, wenn $r < R$ ist? Schau auf die Skizze: Wo sitzt $Q$?" />
        <span className="brett-frage-optionen spiel-kachel-knoepfe">
          <button type="button">Noch ein Hinweis</button>
          <button type="button" onClick={zeigeLoesung}>
            Schritt zeigen
          </button>
        </span>
      </div>
      <div className="pr-notiz" data-art="gut">
        <b>Aufgabe 1 · Zeilen 1–3, 5</b>
        Richtig. Außen und φ außen stimmen.
      </div>
      <div className="pr-notiz" data-art="fehlt">
        <b>Fehlt noch</b>
        <Markdown text="$\varphi$ für $r < R$." />
      </div>
    </div>
  );
}
