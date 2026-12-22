import { useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import { Markdown } from "../../markdown/Markdown";
import { KachelRahmen } from "./KachelRahmen";

/** Structured data for productive `abfrage` tiles (0.9, WBA2 / WBB1). */
export type AbfrageDaten =
  | { art: "luecke" | "erinnern"; titel: string; vor: string; nach?: string; loesungen: string[]; warum: string }
  | { art: "zuordnen"; titel: string; paare: [links: string, rechts: string][]; warum: string }
  | { art: "beschriften"; titel: string; marken: [marke: string, richtig: string][]; warum: string }
  | { art: "reihenfolge"; titel: string; schritte: string[]; warum: string }
  | { art: "einsortieren"; titel: string; gruppen: string[]; dinge: [text: string, gruppe: number][]; warum: string }
  | { art: "fehler"; titel: string; zeilen: string[]; falsch: number; richtig: string; warum: string }
  | { art: "vorhersage"; titel: string; frage: string; optionen: string[]; richtig: number; ergebnis: string; warum: string }
  | { art: "mc"; titel: string; frage: string; antworten: { text: string; warum: string }[]; richtig: number }
  | { art: "feynman"; titel: string; thema: string; fragen?: string[]; kernpunkte: string[] }
  | { art: "kurzcheck"; titel: string; fragen: Exclude<AbfrageDaten, { art: "kurzcheck" }>[] };

const NAME: Record<AbfrageDaten["art"], string> = {
  luecke: "Lücke",
  erinnern: "Erinnern",
  zuordnen: "Zuordnen",
  beschriften: "Beschriften",
  reihenfolge: "Reihenfolge",
  einsortieren: "Einsortieren",
  fehler: "Fehler finden",
  vorhersage: "Vorhersage",
  mc: "Multiple Choice",
  feynman: "Feynman",
  kurzcheck: "Kurz-Check",
};

type Urteil = { stand: "richtig" | "teils" | "falsch" | "weiss-nicht"; text: string };
const mische = <T,>(a: T[]): T[] => (a.length < 2 ? a : [...a.slice(1), a[0]]);

const zaehle = (ok: boolean[], warum: string): Urteil => {
  const n = ok.filter(Boolean).length;
  return {
    stand: n === ok.length ? "richtig" : n ? "teils" : "falsch",
    text: n === ok.length ? warum : `${n} von ${ok.length} stimmen. ${warum}`,
  };
};

function Schale({
  id,
  d,
  style,
  bereit,
  pruefe,
  children,
  knopf = "Prüfen",
  onFertig,
}: {
  id?: string;
  d: AbfrageDaten;
  style?: CSSProperties;
  bereit: boolean;
  pruefe: () => Urteil;
  children: (gezeigt: boolean) => ReactNode;
  knopf?: ReactNode;
  onFertig?: (u: Urteil) => void;
}) {
  const [urteil, setUrteil] = useState<Urteil | null>(null);
  const [runde, setRunde] = useState(0);
  const wn = "weiss-nicht";
  return (
    <KachelRahmen
      id={id}
      art={NAME[d.art]}
      titel={d.titel}
      style={style}
      testId={`kachel-abfrage-${d.art}`}
      fuss={
        urteil ? (
          <button
            type="button"
            onClick={() => {
              setUrteil(null);
              setRunde((r) => r + 1);
            }}
          >
            Nochmal
          </button>
        ) : (
          <>
            <button
              type="button"
              onClick={() => {
                const u: Urteil = { stand: wn, text: "" };
                setUrteil(u);
                onFertig?.(u);
              }}
            >
              Weiß ich nicht
            </button>
            <button
              type="button"
              className="primaer"
              disabled={!bereit}
              onClick={() => {
                const u = pruefe();
                setUrteil(u);
                onFertig?.(u);
              }}
            >
              {knopf}
            </button>
          </>
        )
      }
    >
      <div key={runde} className="kachel-abf-inhalt">
        {children(!!urteil)}
      </div>
      {urteil && (
        <div className="kachel-std-erklaerung" data-stand={urteil.stand} role="status">
          <b>{{ richtig: "Richtig.", teils: "Teilweise.", falsch: "Noch nicht.", "weiss-nicht": "Kein Problem." }[urteil.stand]}</b>{" "}
          {urteil.stand === wn ? (
            <Markdown text="Die Lösung steht oben. Die Abfrage kommt bald wieder und zählt nicht als falsch." />
          ) : (
            <Markdown text={urteil.text} />
          )}
        </div>
      )}
    </KachelRahmen>
  );
}

function Luecke({
  id,
  d,
  style,
}: {
  id?: string;
  d: Extract<AbfrageDaten, { art: "luecke" | "erinnern" }>;
  style?: CSSProperties;
}) {
  const [aufgedeckt, setAufgedeckt] = useState(false);
  const [selbst, setSelbst] = useState<"wusste" | "nicht" | null>(null);
  const l = d.loesungen[0] ?? "";
  return (
    <Schale
      id={id}
      d={d}
      style={style}
      bereit={aufgedeckt ? selbst !== null : true}
      knopf={aufgedeckt ? "Weiter" : "Aufdecken"}
      pruefe={() => {
        if (!aufgedeckt) {
          setAufgedeckt(true);
          return { stand: "teils", text: `Aufgedeckt: $${l}$. ${d.warum}` };
        }
        return { stand: selbst === "wusste" ? "richtig" : "falsch", text: `Lösung: $${l}$. ${d.warum}` };
      }}
    >
      {(gezeigt) => {
        const offen = gezeigt || aufgedeckt;
        return (
          <div className="kachel-abf-luecke">
            <div className="kachel-abf-luecke-formel">
              <Markdown text={d.vor} />
              {offen ? (
                <span className="kachel-abf-luecke-antwort">
                  <Markdown text={`$${l}$`} />
                </span>
              ) : (
                <button
                  type="button"
                  className="kachel-abf-luecke-punkt"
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
              <span className="kachel-abf-wege">
                <button type="button" className="primaer" onClick={() => setAufgedeckt(true)}>
                  Aufdecken
                </button>
                <span className="gedaempft klein">Was gehört an die blauen Punkte?</span>
              </span>
            ) : !gezeigt ? (
              <span className="kachel-abf-wege">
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

function Zuordnen({
  id,
  d,
  style,
}: {
  id?: string;
  d: Extract<AbfrageDaten, { art: "zuordnen" | "beschriften" }>;
  style?: CSSProperties;
}) {
  const paare = d.art === "zuordnen" ? d.paare : d.marken;
  const rechts = useMemo(() => mische(paare.map((p) => p[1])), [paare]);
  const [wahl, setWahl] = useState<Record<number, string>>({});
  const ok = paare.map(([, r], i) => wahl[i] === r);
  return (
    <Schale id={id} d={d} style={style} bereit={Object.keys(wahl).length === paare.length} pruefe={() => zaehle(ok, d.warum)}>
      {(gezeigt) => (
        <>
          {d.art === "beschriften" && (
            <svg className="kachel-abf-skizze" viewBox="0 0 120 70" aria-hidden="true">
              <circle cx="60" cy="35" r="26" fill="none" stroke="currentColor" strokeDasharray="4 3" />
              <circle cx="60" cy="35" r="4" fill="currentColor" />
              <text x="22" y="14">A</text>
              <text x="52" y="50">B</text>
              <text x="100" y="30">C</text>
            </svg>
          )}
          <div className="kachel-abf-paare">
            {paare.map(([l, r], i) => (
              <label key={l} data-ok={gezeigt ? ok[i] : undefined}>
                <Markdown text={l} />
                <select value={wahl[i] ?? ""} disabled={gezeigt} onChange={(e) => setWahl({ ...wahl, [i]: e.target.value })}>
                  <option value="" disabled>
                    wählen …
                  </option>
                  {rechts.map((x) => (
                    <option key={x}>{x}</option>
                  ))}
                </select>
                {gezeigt && !ok[i] && <span className="kachel-abf-loesung">→ {r}</span>}
              </label>
            ))}
          </div>
        </>
      )}
    </Schale>
  );
}

function Reihenfolge({
  id,
  d,
  style,
}: {
  id?: string;
  d: Extract<AbfrageDaten, { art: "reihenfolge" }>;
  style?: CSSProperties;
}) {
  const [liste, setListe] = useState(() => mische(d.schritte));
  const tausche = (i: number, j: number) =>
    setListe((l) => (j < 0 || j >= l.length ? l : l.map((x, k) => (k === i ? l[j] : k === j ? l[i] : x))));
  const ok = liste.map((s, i) => s === d.schritte[i]);
  return (
    <Schale id={id} d={d} style={style} bereit pruefe={() => zaehle(ok, d.warum)}>
      {(gezeigt) => (
        <ol className="kachel-abf-reihe">
          {liste.map((s, i) => (
            <li key={s} data-ok={gezeigt ? ok[i] : undefined}>
              <Markdown text={s} />
              {gezeigt ? (
                !ok[i] && <span className="kachel-abf-loesung">war {d.schritte.indexOf(s) + 1}.</span>
              ) : (
                <span className="kachel-abf-pfeile">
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

function Einsortieren({
  id,
  d,
  style,
}: {
  id?: string;
  d: Extract<AbfrageDaten, { art: "einsortieren" }>;
  style?: CSSProperties;
}) {
  const [wahl, setWahl] = useState<Record<number, number>>({});
  const ok = d.dinge.map(([, g], i) => wahl[i] === g);
  return (
    <Schale id={id} d={d} style={style} bereit={Object.keys(wahl).length === d.dinge.length} pruefe={() => zaehle(ok, d.warum)}>
      {(gezeigt) => (
        <div className="kachel-abf-paare">
          {d.dinge.map(([t, g], i) => (
            <div key={t} className="kachel-abf-sortier" data-ok={gezeigt ? ok[i] : undefined}>
              <Markdown text={t} />
              <span className="auswahl" role="group" aria-label={`Gruppe für ${t}`}>
                {d.gruppen.map((name, k) => (
                  <button key={name} type="button" disabled={gezeigt} aria-pressed={wahl[i] === k} onClick={() => setWahl({ ...wahl, [i]: k })}>
                    {name}
                  </button>
                ))}
              </span>
              {gezeigt && !ok[i] && <span className="kachel-abf-loesung">→ {d.gruppen[g]}</span>}
            </div>
          ))}
        </div>
      )}
    </Schale>
  );
}

function Fehler({
  id,
  d,
  style,
}: {
  id?: string;
  d: Extract<AbfrageDaten, { art: "fehler" }>;
  style?: CSSProperties;
}) {
  const [wahl, setWahl] = useState<number | null>(null);
  return (
    <Schale
      id={id}
      d={d}
      style={style}
      bereit={wahl !== null}
      pruefe={() => ({
        stand: wahl === d.falsch ? "richtig" : "falsch",
        text: `Falsch war Zeile ${d.falsch + 1}. Richtig ist $${d.richtig}$. ${d.warum}`,
      })}
    >
      {(gezeigt) => (
        <div className="kachel-std-optionen">
          {d.zeilen.map((z, i) => (
            <button
              key={i}
              type="button"
              disabled={gezeigt}
              aria-pressed={wahl === i}
              data-urteil={gezeigt ? (i === d.falsch ? "falsch" : undefined) : undefined}
              onClick={() => setWahl(i)}
            >
              <Markdown text={`${i + 1}  $${z}$`} />
            </button>
          ))}
        </div>
      )}
    </Schale>
  );
}

function SofortMc({
  id,
  art,
  titel,
  style,
  frage,
  optionen,
  richtig,
  warumRichtig,
  warumFalsch,
}: {
  id?: string;
  art: string;
  titel: string;
  style?: CSSProperties;
  frage: string;
  optionen: string[];
  richtig: number;
  warumRichtig: string;
  warumFalsch: (i: number) => string;
}) {
  const [wahl, setWahl] = useState<number | null>(null);
  const [sicher, setSicher] = useState<"sicher" | "unsicher" | "geraten">("sicher");
  const [weissNicht, setWeissNicht] = useState(false);
  const geprueft = wahl !== null || weissNicht;
  const stimmt = wahl === richtig;
  return (
    <KachelRahmen
      id={id}
      art={art}
      titel={titel}
      style={style}
      testId={`kachel-abfrage-${art.toLowerCase()}`}
      fuss={
        geprueft ? (
          <button
            type="button"
            onClick={() => {
              setWahl(null);
              setWeissNicht(false);
            }}
          >
            Nochmal
          </button>
        ) : (
          <button type="button" onClick={() => setWeissNicht(true)}>
            Weiß ich nicht
          </button>
        )
      }
    >
      <div className="kachel-abf-inhalt">
        <Markdown text={frage} />
        <div className="kachel-abf-confidence" role="group" aria-label="Wie sicher bist du?">
          <span className="gedaempft klein">Wie sicher?</span>
          <span className="auswahl">
            {(
              [
                ["sicher", "Sicher"],
                ["unsicher", "Unsicher"],
                ["geraten", "Geraten"],
              ] as const
            ).map(([cid, label]) => (
              <button key={cid} type="button" disabled={geprueft} aria-pressed={sicher === cid} onClick={() => setSicher(cid)}>
                {label}
              </button>
            ))}
          </span>
        </div>
        <div className="kachel-std-optionen">
          {optionen.map((o, i) => (
            <button
              key={o}
              type="button"
              disabled={geprueft}
              aria-pressed={wahl === i}
              data-urteil={geprueft ? (i === richtig ? "richtig" : i === wahl ? "falsch" : undefined) : undefined}
              onClick={() => setWahl(i)}
            >
              <Markdown text={o} />
            </button>
          ))}
        </div>
      </div>
      {geprueft && (
        <div className="kachel-std-erklaerung" data-stand={weissNicht ? "weiss-nicht" : stimmt ? "richtig" : "falsch"} role="status">
          <b>{weissNicht ? "Kein Problem." : stimmt ? (sicher === "geraten" ? "Richtig (geraten)." : "Richtig.") : "Noch nicht."}</b>{" "}
          {!weissNicht && !stimmt && wahl !== null && <Markdown text={`**Warum deine nicht stimmt:** ${warumFalsch(wahl)}`} />}
          <Markdown text={warumRichtig} />
        </div>
      )}
    </KachelRahmen>
  );
}

/** 2x2 Feynman tile: left numbered questions with round green checkmarks, right live transcript. */
function Feynman({
  id,
  d,
  style,
}: {
  id?: string;
  d: Extract<AbfrageDaten, { art: "feynman" }>;
  style?: CSSProperties;
}) {
  const [text, setText] = useState("");
  const [aktFrage, setAktFrage] = useState(0);
  const fragen = d.fragen?.length ? d.fragen : [`Erklär ${d.thema} in eigenen Worten.`];
  // shortcut: keyword match previews covered points locally; semantic grading belongs to the tutor.
  const drin = d.kernpunkte.map((k) =>
    k
      .toLowerCase()
      .split(/\W+/)
      .some((w) => w.length > 4 && text.toLowerCase().includes(w)),
  );
  return (
    <Schale
      id={id}
      d={d}
      style={style}
      bereit={text.trim().length > 10}
      knopf="Fertig"
      pruefe={() => zaehle(drin, "Kernpunkte abgedeckt — der Rest kommt beim nächsten Mal zuerst.")}
    >
      {(gezeigt) => (
        <div className="kachel-feynman-spalten">
          <div className="kachel-feynman-links">
            <ol className="kachel-feynman-fragen">
              {fragen.map((f, i) => {
                const ok = Boolean(drin[i]);
                return (
                  <li key={f}>
                    <button type="button" className="kachel-feynman-frage" aria-pressed={i === aktFrage} onClick={() => setAktFrage(i)}>
                      <span className="kachel-feynman-nr">{i + 1}.</span>
                      <span className="kachel-feynman-ftext">
                        <Markdown text={f} />
                      </span>
                      <span className={`kachel-feynman-haken${ok ? " ok" : ""}`} aria-label={ok ? "erklärt" : "offen"}>
                        {ok ? "✓" : ""}
                      </span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </div>
          <div className="kachel-feynman-transkript">
            <div className="kachel-feynman-transkript-kopf">
              <span className="gedaempft klein">Transkript</span>
              <SymbolBild name="mikrofon" />
            </div>
            {gezeigt ? (
              <p>{text}</p>
            ) : (
              <textarea
                className="kachel-std-eingabe"
                rows={6}
                value={text}
                onChange={(e) => setText(e.target.value)}
                placeholder="Erklär die Fragen links in eigenen Worten …"
              />
            )}
          </div>
        </div>
      )}
    </Schale>
  );
}

function KurzCheck({ id, d, style }: { id?: string; d: Extract<AbfrageDaten, { art: "kurzcheck" }>; style?: CSSProperties }) {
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
    <div className={id ? "brett-el kachel-std" : "kachel-abf-kurz"} data-id={id} style={style} data-testid="kachel-abfrage-kurzcheck">
      <div className="kachel-abf-kurz">
        <div className="kachel-abf-status" role="group" aria-label="Kurz-Check">
          {d.fragen.map((_, i) => (
            <button key={i} type="button" aria-current={i === n || undefined} data-fertig={i < n || undefined} onClick={() => setN(i)}>
              {i + 1}
            </button>
          ))}
          <span className="kachel-abf-status-luft" />
          <button type="button" className="primaer" onClick={weiter}>
            {fertig ? "Nochmal" : n + 1 < d.fragen.length ? "Weiter →" : "Fertig"}
          </button>
        </div>
        {fertig ? (
          <KachelRahmen art="Kurz-Check" titel={d.titel}>
            <Markdown text="**Fertig — weiter zur nächsten Kachel.** Was noch nicht sitzt, kommt morgen zuerst wieder." />
          </KachelRahmen>
        ) : (
          <AbfrageInhalt key={n} d={{ ...d.fragen[n], titel: `${d.titel} · ${n + 1} von ${d.fragen.length}` }} />
        )}
      </div>
    </div>
  );
}

/** Renders any productive `AbfrageDaten` value (also used inside Einstieg pop-up). */
export function AbfrageInhalt({ id, d, style }: { id?: string; d: AbfrageDaten; style?: CSSProperties }) {
  switch (d.art) {
    case "luecke":
    case "erinnern":
      return <Luecke id={id} d={d} style={style} />;
    case "zuordnen":
    case "beschriften":
      return <Zuordnen id={id} d={d} style={style} />;
    case "reihenfolge":
      return <Reihenfolge id={id} d={d} style={style} />;
    case "einsortieren":
      return <Einsortieren id={id} d={d} style={style} />;
    case "fehler":
      return <Fehler id={id} d={d} style={style} />;
    case "vorhersage":
      return (
        <SofortMc
          id={id}
          art="Vorhersage"
          titel={d.titel}
          style={style}
          frage={d.frage}
          optionen={d.optionen}
          richtig={d.richtig}
          warumRichtig={`${d.ergebnis} ${d.warum}`}
          warumFalsch={() => d.warum}
        />
      );
    case "mc":
      return (
        <SofortMc
          id={id}
          art="Multiple Choice"
          titel={d.titel}
          style={style}
          frage={d.frage}
          optionen={d.antworten.map((a) => a.text)}
          richtig={d.richtig}
          warumRichtig={`**Warum die richtige stimmt:** ${d.antworten[d.richtig]?.warum ?? ""}`}
          warumFalsch={(i) => d.antworten[i]?.warum ?? ""}
        />
      );
    case "feynman":
      return <Feynman id={id} d={d} style={style} />;
    case "kurzcheck":
      return <KurzCheck id={id} d={d} style={style} />;
  }
}

/** Board renderer for `art: "abfrage"` elements created by lern-core (`bretter.rs`). */
export function AbfrageKachel({
  el,
  style,
}: {
  el: { id: string; abfrage: string; titel?: string; daten?: Record<string, unknown> };
  style: CSSProperties;
}) {
  const art = el.abfrage as AbfrageDaten["art"];
  if (!el.daten || !Object.hasOwn(NAME, art)) {
    return (
      <KachelRahmen id={el.id} art="Abfrage" titel={el.titel ?? el.abfrage} style={style}>
        <p className="gedaempft klein">Abfrage-Daten fehlen oder sind unvollständig.</p>
      </KachelRahmen>
    );
  }
  const daten = { ...el.daten, art, titel: (el.daten.titel as string | undefined) ?? el.titel ?? NAME[art] } as AbfrageDaten;
  return <AbfrageInhalt id={el.id} d={daten} style={style} />;
}
