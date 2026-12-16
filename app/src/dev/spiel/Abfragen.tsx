import { useMemo, useState, type ReactNode } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import { Markdown } from "../../markdown/Markdown";
import { Rahmen } from "./KachelStandard";

// DEV: the "kann ich es?" tiles as data from the tutor plus fixed parts from the app. The tutor
// gives only what the data types below hold; asking, checking, "Weiß ich nicht", why wrong and why
// right, again and a similar one are the app's and look the same on every tile.
// shortcut: checking is plain string comparison; the real check of formulas is the engine's (lern-core).

export type AbfrageDaten =
  | { art: "luecke"; titel: string; vor: string; nach?: string; loesungen: string[]; warum: string }
  | { art: "zuordnen"; titel: string; paare: [links: string, rechts: string][]; warum: string }
  | { art: "beschriften"; titel: string; marken: [marke: string, richtig: string][]; warum: string }
  | { art: "reihenfolge"; titel: string; schritte: string[]; warum: string }
  | { art: "einsortieren"; titel: string; gruppen: string[]; dinge: [text: string, gruppe: number][]; warum: string }
  | { art: "fehler"; titel: string; zeilen: string[]; falsch: number; richtig: string; warum: string }
  | { art: "vorhersage"; titel: string; frage: string; optionen: string[]; richtig: number; ergebnis: string; warum: string }
  | { art: "feynman"; titel: string; thema: string; fragen?: string[]; kernpunkte: string[] }
  | { art: "kurzcheck"; titel: string; fragen: Exclude<AbfrageDaten, { art: "kurzcheck" }>[] };

const NAME: Record<AbfrageDaten["art"], string> = {
  luecke: "Lücke",
  zuordnen: "Zuordnen",
  beschriften: "Beschriften",
  reihenfolge: "Reihenfolge",
  einsortieren: "Einsortieren",
  fehler: "Fehler finden",
  vorhersage: "Vorhersage",
  feynman: "Feynman",
  kurzcheck: "Kurz-Check",
};

type Urteil = { stand: "richtig" | "teils" | "falsch" | "weiss-nicht"; text: string };
/** Deterministic shuffle (rotate by one), so a reload keeps the order and no item starts in its place. */
const mische = <T,>(a: T[]): T[] => (a.length < 2 ? a : [...a.slice(1), a[0]]);

/**
 * The frame every query shares: the task, then "Weiß ich nicht" and the check; after the check the
 * verdict with why, and again · a similar one · ask back.
 */
function Schale({ d, bereit, pruefe, children, knopf = "Prüfen", nachher }: { d: AbfrageDaten; bereit: boolean; pruefe: () => Urteil; children: (gezeigt: boolean) => ReactNode; knopf?: ReactNode; nachher?: () => void }) {
  const [urteil, setUrteil] = useState<Urteil | null>(null);
  const [runde, setRunde] = useState(0);
  const wn = "weiss-nicht";
  return (
    <Rahmen
      art={NAME[d.art]}
      titel={d.titel}
      fuss={
        urteil ? (
          <>
            <button type="button" onClick={() => (setUrteil(null), setRunde((r) => r + 1))}>
              Nochmal
            </button>
            <button type="button">Ähnliche</button>
            <button type="button">
              <SymbolBild name="tutor" /> Frag nach
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={() => setUrteil({ stand: wn, text: "" })}>
              Weiß ich nicht
            </button>
            <button type="button" className="primaer" disabled={!bereit} onClick={() => (setUrteil(pruefe()), nachher?.())}>
              {knopf}
            </button>
          </>
        )
      }>
      <div key={runde} className="abf-inhalt">
        {children(!!urteil)}
      </div>
      {urteil && (
        <div className="std-erklaerung abf-urteil" data-stand={urteil.stand} role="status">
          <b>{{ richtig: "Richtig.", teils: "Teilweise.", falsch: "Noch nicht.", "weiss-nicht": "Kein Problem." }[urteil.stand]}</b>{" "}
          {urteil.stand === wn ? <Markdown text={`Die Lösung steht oben. Die Abfrage kommt bald wieder und zählt nicht als falsch.`} /> : <Markdown text={urteil.text} />}
        </div>
      )}
    </Rahmen>
  );
}

const zaehle = (ok: boolean[], warum: string, falsch: string): Urteil => {
  const n = ok.filter(Boolean).length;
  return { stand: n === ok.length ? "richtig" : n ? "teils" : "falsch", text: n === ok.length ? warum : `${n} von ${ok.length} stimmen. ${falsch} ${warum}` };
};

export function Abfrage({ d }: { d: AbfrageDaten }) {
  switch (d.art) {
    case "luecke":
      return <Luecke d={d} />;
    case "zuordnen":
    case "beschriften":
      return <Zuordnen d={d} />;
    case "reihenfolge":
      return <Reihenfolge d={d} />;
    case "einsortieren":
      return <Einsortieren d={d} />;
    case "fehler":
      return <Fehler d={d} />;
    case "vorhersage":
      return <Vorhersage d={d} />;
    case "feynman":
      return <Feynman d={d} />;
    case "kurzcheck":
      return <KurzCheck d={d} />;
  }
}

/**
 * A gap renders inline LaTeX with a glowing blue dotted placeholder (`• • •`, Alessio 16. 12.):
 * clicking the blue dots or "Aufdecken" reveals the exact formula right in place; voice stays optional.
 */
function Luecke({ d }: { d: Extract<AbfrageDaten, { art: "luecke" }> }) {
  const [spricht, setSpricht] = useState(false);
  const [aufgedeckt, setAufgedeckt] = useState(false);
  const [selbst, setSelbst] = useState<"wusste" | "nicht" | null>(null);
  return (
    <Schale
      d={d}
      bereit={aufgedeckt ? selbst !== null : true}
      knopf={aufgedeckt ? "Weiter" : "Aufdecken"}
      pruefe={() => {
        if (!aufgedeckt) {
          setAufgedeckt(true);
          return { stand: "teils", text: `Aufgedeckt: $${d.loesungen[0]}$. ${d.warum}` };
        }
        return {
          stand: selbst === "wusste" ? "richtig" : "falsch",
          text: `Lösung: $${d.loesungen[0]}$. ${d.warum}`,
        };
      }}
    >
      {(gezeigt) => {
        const offen = gezeigt || aufgedeckt;
        return (
          <div className="abf-luecke">
            <div className="abf-luecke-formel">
              <Markdown text={d.vor} />
              {offen ? (
                <span className="abf-luecke-antwort" data-ok="">
                  <Markdown text={`$${d.loesungen[0]}$`} />
                </span>
              ) : (
                <button
                  type="button"
                  className="abf-luecke-punkt"
                  title="Klicken zum Aufdecken"
                  aria-label="Lücke aufdecken"
                  onClick={() => setAufgedeckt(true)}
                >
                  <i />
                  <i />
                  <i />
                </button>
              )}
              {d.nach && <Markdown text={d.nach} />}
            </div>
            {!offen ? (
              <span className="abf-wege">
                <button type="button" className="primaer" onClick={() => setAufgedeckt(true)}>
                  Aufdecken
                </button>
                <button type="button" className="abf-mikro" aria-pressed={spricht} onClick={() => setSpricht((x) => !x)}>
                  <SymbolBild name="mikrofon" /> {spricht ? "Hört zu …" : "Sagen"}
                </button>
                <span className="gedaempft klein">Was gehört an die blauen Punkte?</span>
              </span>
            ) : !gezeigt ? (
              <span className="abf-wege">
                <button type="button" aria-pressed={selbst === "wusste"} onClick={() => setSelbst("wusste")}>
                  Wusste ich ✓
                </button>
                <button type="button" aria-pressed={selbst === "nicht"} onClick={() => setSelbst("nicht")}>
                  Noch nicht ✗
                </button>
              </span>
            ) : null}
          </div>
        );
      }}
    </Schale>
  );
}

function Zuordnen({ d }: { d: Extract<AbfrageDaten, { art: "zuordnen" | "beschriften" }> }) {
  const paare = d.art === "zuordnen" ? d.paare : d.marken;
  const rechts = useMemo(() => mische(paare.map((p) => p[1])), [paare]);
  const [wahl, setWahl] = useState<Record<number, string>>({});
  const ok = paare.map(([, r], i) => wahl[i] === r);
  return (
    <Schale d={d} bereit={Object.keys(wahl).length === paare.length} pruefe={() => zaehle(ok, d.warum, "")}>
      {(gezeigt) => (
        <>
          {d.art === "beschriften" && <Skizze />}
          <div className="abf-paare">
            {paare.map(([l, r], i) => (
              <label key={l} data-ok={gezeigt ? ok[i] : undefined}>
                <Markdown text={l} />
                <select value={wahl[i] ?? ""} disabled={gezeigt} onChange={(e) => setWahl({ ...wahl, [i]: e.target.value })} onPointerDown={(e) => e.stopPropagation()}>
                  <option value="" disabled>
                    wählen …
                  </option>
                  {rechts.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                {gezeigt && !ok[i] && <span className="abf-loesung">→ {r}</span>}
              </label>
            ))}
          </div>
        </>
      )}
    </Schale>
  );
}

/** A small sketch with the marks A, B, C, for "Beschriften". */
function Skizze() {
  return (
    <svg className="abf-skizze" viewBox="0 0 120 70" aria-hidden="true">
      <circle cx="60" cy="35" r="26" fill="none" stroke="currentColor" strokeDasharray="4 3" />
      <circle cx="60" cy="35" r="4" fill="currentColor" />
      <path d="M64 35 H112" stroke="currentColor" markerEnd="url(#abf-pfeil)" />
      <defs>
        <marker id="abf-pfeil" viewBox="0 0 6 6" refX="5" refY="3" markerWidth="6" markerHeight="6" orient="auto">
          <path d="M0 0 L6 3 L0 6 z" fill="currentColor" />
        </marker>
      </defs>
      <text x="22" y="14">A</text>
      <text x="52" y="50">B</text>
      <text x="100" y="30">C</text>
    </svg>
  );
}

function Reihenfolge({ d }: { d: Extract<AbfrageDaten, { art: "reihenfolge" }> }) {
  const [liste, setListe] = useState(() => mische(d.schritte));
  const tausche = (i: number, j: number) => setListe((l) => (j < 0 || j >= l.length ? l : l.map((x, k) => (k === i ? l[j] : k === j ? l[i] : x))));
  const ok = liste.map((s, i) => s === d.schritte[i]);
  return (
    <Schale d={d} bereit pruefe={() => zaehle(ok, d.warum, "")}>
      {(gezeigt) => (
        <ol className="abf-reihe">
          {liste.map((s, i) => (
            <li key={s} data-ok={gezeigt ? ok[i] : undefined}>
              <Markdown text={s} />
              {gezeigt ? (
                !ok[i] && <span className="abf-loesung">war {d.schritte.indexOf(s) + 1}.</span>
              ) : (
                <span className="abf-pfeile">
                  <button type="button" aria-label="nach oben" disabled={i === 0} onClick={() => tausche(i, i - 1)}>
                    ↑
                  </button>
                  <button type="button" aria-label="nach unten" disabled={i === liste.length - 1} onClick={() => tausche(i, i + 1)}>
                    ↓
                  </button>
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </Schale>
  );
}

function Einsortieren({ d }: { d: Extract<AbfrageDaten, { art: "einsortieren" }> }) {
  const [wahl, setWahl] = useState<Record<number, number>>({});
  const ok = d.dinge.map(([, g], i) => wahl[i] === g);
  return (
    <Schale d={d} bereit={Object.keys(wahl).length === d.dinge.length} pruefe={() => zaehle(ok, d.warum, "")}>
      {(gezeigt) => (
        <div className="abf-paare">
          {d.dinge.map(([t, g], i) => (
            <div key={t} className="abf-sortier" data-ok={gezeigt ? ok[i] : undefined}>
              <Markdown text={t} />
              <span className="auswahl" role="group" aria-label={`Gruppe für ${t}`}>
                {d.gruppen.map((name, k) => (
                  <button key={name} type="button" disabled={gezeigt} aria-pressed={wahl[i] === k} onClick={() => setWahl({ ...wahl, [i]: k })}>
                    {name}
                  </button>
                ))}
              </span>
              {gezeigt && !ok[i] && <span className="abf-loesung">→ {d.gruppen[g]}</span>}
            </div>
          ))}
        </div>
      )}
    </Schale>
  );
}

function Fehler({ d }: { d: Extract<AbfrageDaten, { art: "fehler" }> }) {
  const [wahl, setWahl] = useState<number | null>(null);
  return (
    <Schale d={d} bereit={wahl !== null} pruefe={() => ({ stand: wahl === d.falsch ? "richtig" : "falsch", text: `Falsch war Zeile ${d.falsch + 1}. Richtig ist $${d.richtig}$. ${d.warum}` })}>
      {(gezeigt) => (
        <div className="brett-frage-optionen std-optionen">
          {d.zeilen.map((z, i) => (
            <button key={i} type="button" disabled={gezeigt} aria-pressed={wahl === i} data-urteil={gezeigt ? (i === d.falsch ? "falsch" : undefined) : undefined} onClick={() => setWahl(i)}>
              <Markdown text={`${i + 1}  $${z}$`} />
            </button>
          ))}
        </div>
      )}
    </Schale>
  );
}

/**
 * Multiple Choice / Vorhersage (Alessio 16. 12.): pick your confidence (`Sicher · Unsicher · Geraten`),
 * then clicking an option checks immediately (no extra button).
 */
function Vorhersage({ d }: { d: Extract<AbfrageDaten, { art: "vorhersage" }> }) {
  const [wahl, setWahl] = useState<number | null>(null);
  const [sicher, setSicher] = useState<"sicher" | "unsicher" | "geraten">("sicher");
  const [weissNicht, setWeissNicht] = useState(false);
  const geprueft = wahl !== null || weissNicht;
  const stimmt = wahl === d.richtig;
  const reset = () => {
    setWahl(null);
    setWeissNicht(false);
  };
  return (
    <Rahmen
      art={NAME[d.art]}
      titel={d.titel}
      fuss={
        geprueft ? (
          <>
            <button type="button" onClick={reset}>
              Nochmal
            </button>
            <button type="button">Ähnliche</button>
            <button type="button">
              <SymbolBild name="tutor" /> Frag nach
            </button>
          </>
        ) : (
          <button type="button" onClick={() => setWeissNicht(true)}>
            Weiß ich nicht
          </button>
        )
      }
    >
      <div className="abf-inhalt">
        <Markdown text={d.frage} />
        <div className="abf-confidence" role="group" aria-label="Wie sicher bist du?">
          <span className="gedaempft klein">Wie sicher?</span>
          <span className="auswahl">
            {(
              [
                ["sicher", "Sicher"],
                ["unsicher", "Unsicher"],
                ["geraten", "Geraten"],
              ] as const
            ).map(([id, label]) => (
              <button key={id} type="button" disabled={geprueft} aria-pressed={sicher === id} onClick={() => setSicher(id)}>
                {label}
              </button>
            ))}
          </span>
        </div>
        <div className="brett-frage-optionen std-optionen">
          {d.optionen.map((o, i) => (
            <button
              key={o}
              type="button"
              disabled={geprueft}
              aria-pressed={wahl === i}
              data-urteil={geprueft ? (i === d.richtig ? "richtig" : i === wahl ? "falsch" : undefined) : undefined}
              onClick={() => setWahl(i)}
            >
              <Markdown text={o} />
            </button>
          ))}
        </div>
      </div>
      {geprueft && (
        <div className="std-erklaerung abf-urteil" data-stand={weissNicht ? "weiss-nicht" : stimmt ? "richtig" : "falsch"} role="status">
          <b>{weissNicht ? "Kein Problem." : stimmt ? (sicher === "geraten" ? "Richtig (geraten)." : "Richtig.") : "Noch nicht."}</b>{" "}
          <Markdown text={weissNicht ? `Richtig ist: ${d.ergebnis} ${d.warum}` : `${d.ergebnis} ${d.warum}`} />
        </div>
      )}
    </Rahmen>
  );
}

const FEYNMAN_DEMO_SAETZE = [
  "Der Fluss zählt alle Feldlinien durch eine geschlossene Fläche und hängt nur von der Ladung innen ab.",
  "Weil die Ladung gleichmäßig verteilt ist, wächst Q_ein mit dem Kugelvolumen, also proportional zu r hoch 3.",
  "Die Kugelfläche wächst mit r Quadrat, r Quadrat kürzt sich weg — innen wächst E linear mit r.",
];

/**
 * 2×2 Feynman tile (Alessio 16. 12.): 2 columns (left: numbered Tutor questions with round green
 * checkmarks on the right + expandable 1.1 follow-up when too vague; right: live speech transcript).
 */
function Feynman({ d }: { d: Extract<AbfrageDaten, { art: "feynman" }> }) {
  const [text, setText] = useState("");
  const [spricht, setSpricht] = useState(false);
  const [aktFrage, setAktFrage] = useState(0);
  const [nachfrageOffen, setNachfrageOffen] = useState(true);
  const [nachfrageOk, setNachfrageOk] = useState(false);
  const fragen = d.fragen ?? [
    `Erklär ${d.thema} in eigenen Worten.`,
    "Was steckt in der eingeschlossenen Ladung innen?",
    "Was bedeutet das fürs Ergebnis?",
  ];
  // shortcut: a question counts as covered when a key word appears in the transcript; real tutor judges semantically.
  const drin = d.kernpunkte.map((k) => k.toLowerCase().split(/\W+/).some((w) => w.length > 4 && text.toLowerCase().includes(w)));

  const starteSprechen = () => {
    if (spricht) {
      setSpricht(false);
      return;
    }
    setSpricht(true);
    const satz = FEYNMAN_DEMO_SAETZE[aktFrage] ?? FEYNMAN_DEMO_SAETZE[0];
    setText((alt) => (alt.trim() ? `${alt.trim()}\n${satz}` : satz));
    if (aktFrage === 0) setNachfrageOffen(true);
    if (aktFrage === 1) setNachfrageOk(true);
    setAktFrage((f) => Math.min(fragen.length - 1, f + 1));
    window.setTimeout(() => setSpricht(false), 600);
  };

  return (
    <Schale
      d={d}
      bereit={text.trim().length > 10}
      knopf="Fertig"
      pruefe={() => zaehle(drin, "Alle Kernpunkte erklärt — der Rest kommt beim nächsten Mal zuerst.", "")}
    >
      {(gezeigt) => (
        <div className="abf-feynman-spalten">
          <div className="abf-feynman-links">
            <ol className="abf-feynman-fragen">
              {fragen.map((f, i) => {
                const ok = Boolean(drin[i]);
                return (
                  <li key={f} data-aktiv={i === aktFrage && !gezeigt ? "ja" : undefined} data-ok={ok ? "ja" : undefined}>
                    <button type="button" className="abf-feynman-frage" onClick={() => setAktFrage(i)}>
                      <span className="abf-feynman-nr">{i + 1}.</span>
                      <span className="abf-feynman-ftext">
                        <Markdown text={f} />
                      </span>
                      <span className={`abf-feynman-haken${ok ? " ok" : ""}`} aria-label={ok ? "erklärt" : "offen"}>
                        {ok ? "✓" : ""}
                      </span>
                    </button>
                    {i === 0 && nachfrageOffen && (
                      <div className={`abf-feynman-sub${nachfrageOk ? " ok" : ""}`}>
                        <span className="abf-feynman-nr">1.1</span>
                        <span className="abf-feynman-ftext">
                          <Markdown text="Genauer: Warum hängt $Q_{ein}$ von $r^3$ ab?" />
                        </span>
                        <span className={`abf-feynman-haken${nachfrageOk ? " ok" : ""}`}>{nachfrageOk ? "✓" : ""}</span>
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
            {!gezeigt && (
              <button type="button" className="abf-sub-toggle" onClick={() => setNachfrageOffen((v) => !v)}>
                {nachfrageOffen ? "Zwischenfrage 1.1 ausblenden" : "+ Zwischenfrage 1.1 zeigen"}
              </button>
            )}
          </div>
          <div className="abf-transkript">
            <div className="abf-transkript-kopf">
              <span className="gedaempft klein">Transkript {spricht ? "· hört zu …" : ""}</span>
              {!gezeigt && (
                <button type="button" className="abf-mikro" aria-pressed={spricht} onClick={starteSprechen}>
                  <SymbolBild name="mikrofon" /> {spricht ? "Hört zu …" : `Frage ${aktFrage + 1} einsprechen`}
                </button>
              )}
            </div>
            {gezeigt ? (
              <p className="abf-transkript-text">{text}</p>
            ) : (
              <textarea
                className="std-eingabe abf-transkript-feld"
                rows={7}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Sprich auf die Fragen links — dein Transkript erscheint hier live …"
                onPointerDown={(e) => e.stopPropagation()}
              />
            )}
          </div>
        </div>
      )}
    </Schale>
  );
}

/**
 * Quick check (16. 12.): jump in, answer, go on. The status bar on top shows where he is and moves on;
 * finishing the last item automatically notifies the lesson runner (`brainfog:kurzcheck-fertig`) so
 * the tutor advances and focuses the next tile.
 */
function KurzCheck({ d }: { d: Extract<AbfrageDaten, { art: "kurzcheck" }> }) {
  const [n, setN] = useState(0);
  const fertig = n >= d.fragen.length;
  const weiter = () => {
    if (fertig) {
      setN(0);
      return;
    }
    const neu = n + 1;
    setN(neu);
    if (neu >= d.fragen.length) {
      window.dispatchEvent(new CustomEvent("brainfog:kurzcheck-fertig", { detail: { titel: d.titel } }));
    }
  };
  return (
    <div className="abf-kurz">
      <div className="abf-status" role="group" aria-label="Kurz-Check">
        {d.fragen.map((_, i) => (
          <button key={i} type="button" aria-current={i === n || undefined} data-fertig={i < n || undefined} onClick={() => setN(i)}>
            {i + 1}
          </button>
        ))}
        <span className="abf-status-luft" />
        <button type="button" className="primaer" onClick={weiter}>
          {fertig ? "Nochmal" : n + 1 < d.fragen.length ? "Weiter →" : "Fertig"}
        </button>
      </div>
      {fertig ? (
        <Rahmen art="Kurz-Check" titel={d.titel}>
          <Markdown text={"**Fertig — weiter zur nächsten Kachel.** Was noch nicht sitzt, kommt morgen zuerst wieder."} />
        </Rahmen>
      ) : (
        <Abfrage key={n} d={{ ...d.fragen[n], titel: `${d.titel} · ${n + 1} von ${d.fragen.length}` }} />
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ what the tutor sends (fake) */

const LUECKE: AbfrageDaten = { art: "luecke", titel: "Gauß", vor: "$\\oint \\vec E\\cdot\\mathrm d\\vec A =$", loesungen: ["Q_{ein}/\\varepsilon_0", "Q/ε0", "Q_ein/ε0", "\\frac{Q_{ein}}{\\varepsilon_0}"], warum: "Der Fluss hängt nur von der eingeschlossenen Ladung ab." };
const ZUORDNEN: AbfrageDaten = { art: "zuordnen", titel: "Zeichen und Größe", paare: [["$\\varepsilon_0$", "Feldkonstante"], ["$\\Phi$", "Fluss"], ["$\\rho$", "Ladungsdichte"]], warum: "Diese drei stehen in jeder Form des Gaußschen Gesetzes." };
const MC_FRAGE: AbfrageDaten = { art: "vorhersage", titel: "Kugel innen", frage: "Wie hängt $E$ in der Vollkugel innen von $r$ ab?", optionen: ["$E\\propto r$", "$E\\propto 1/r^2$", "$E=0$"], richtig: 0, ergebnis: "$E$ wächst linear.", warum: "Eingeschlossene Ladung $\\propto r^3$, Fläche $\\propto r^2$." };

export const BEISPIEL: Record<AbfrageDaten["art"], AbfrageDaten> = {
  luecke: LUECKE,
  zuordnen: ZUORDNEN,
  beschriften: { art: "beschriften", titel: "Gaußkugel", marken: [["A", "Gaußfläche"], ["B", "Ladung"], ["C", "Feldlinie"]], warum: "Die Gaußfläche ist gedacht, nicht echt: du legst sie dorthin, wo die Symmetrie hilft." },
  reihenfolge: { art: "reihenfolge", titel: "Feld der Kugel", schritte: ["Gaußfläche wählen", "Symmetrie nutzen", "$Q_{ein}$ ausrechnen", "nach $E$ auflösen"], warum: "Erst die Fläche, dann sagt die Symmetrie, dass $E$ darauf überall gleich ist." },
  einsortieren: { art: "einsortieren", titel: "Skalar oder Vektor", gruppen: ["Skalar", "Vektor"], dinge: [["$\\vec E$", 1], ["$\\varphi$", 0], ["$Q$", 0], ["$\\vec F$", 1]], warum: "Mit Pfeil: Richtung und Betrag. Ohne: nur eine Zahl." },
  fehler: { art: "fehler", titel: "Kondensator", zeilen: ["C = \\varepsilon_0 A/d", "Q = C/U", "W = \\tfrac12 C U^2"], falsch: 1, richtig: "Q = C\\,U", warum: "Die Kapazität sagt, wie viel Ladung je Volt Platz hat." },
  vorhersage: { art: "vorhersage", titel: "Doppelte Ladung", frage: "Was passiert mit $E$ in 1 m Abstand, wenn du $Q$ verdoppelst?", optionen: ["gleich", "2-mal so groß", "4-mal so groß"], richtig: 1, ergebnis: "**2-mal** so groß.", warum: "$E$ wächst linear mit $Q$; quadratisch geht nur der Abstand ein." },
  feynman: {
    art: "feynman",
    titel: "Gaußsches Gesetz (2×2)",
    thema: "das Gaußsche Gesetz",
    fragen: [
      "Was zählt der elektrische Fluss durch eine geschlossene Fläche?",
      "Warum wächst die eingeschlossene Ladung $Q_{ein}$ innen in der Vollkugel mit $r^3$?",
      "Warum bleibt am Ende genau $E \\propto r$ übrig?",
    ],
    kernpunkte: ["Fluss durch eine geschlossene Fläche", "hängt nur von der Ladung innen ab ($r^3$)", "geteilt durch $\\varepsilon_0$ und Kugelfläche $r^2$ → linear"],
  },
  kurzcheck: { art: "kurzcheck", titel: "Abschnitt Gauß", fragen: [LUECKE as Exclude<AbfrageDaten, { art: "kurzcheck" }>, ZUORDNEN as Exclude<AbfrageDaten, { art: "kurzcheck" }>, MC_FRAGE as Exclude<AbfrageDaten, { art: "kurzcheck" }>] },
};
