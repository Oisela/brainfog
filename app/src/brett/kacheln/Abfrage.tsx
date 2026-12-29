import { createContext, useContext, useMemo, useState, type CSSProperties, type ReactNode } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import { uebersetze, useAppSprache, type AppSprache } from "../../einstellungen/appSprache";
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

const NAME_EN: Record<AbfrageDaten["art"], string> = {
  luecke: "Fill in the blank",
  erinnern: "Recall",
  zuordnen: "Match",
  beschriften: "Label",
  reihenfolge: "Order",
  einsortieren: "Sort",
  fehler: "Spot the error",
  vorhersage: "Prediction",
  mc: "Multiple choice",
  feynman: "Feynman",
  kurzcheck: "Quick check",
};

const artName = (art: AbfrageDaten["art"], sprache: AppSprache) => (sprache === "en" ? NAME_EN[art] : NAME[art]);

type Urteil = { stand: "richtig" | "teils" | "falsch" | "weiss-nicht"; text: string };

const istObjekt = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const istText = (v: unknown): v is string => typeof v === "string";
const istPaar = (v: unknown): v is [string, string] => Array.isArray(v) && v.length === 2 && istText(v[0]) && istText(v[1]);
const istTextZahlPaar = (v: unknown): v is [string, number] =>
  Array.isArray(v) && v.length === 2 && istText(v[0]) && typeof v[1] === "number" && Number.isInteger(v[1]);
const istMcAntwort = (v: unknown): v is { text: string; warum: string } =>
  istObjekt(v) && istText(v.text) && istText(v.warum);

/** Runtime guard validating every `abfrage` payload before passing it to tile renderers. */
export function istAbfrageDaten(art: AbfrageDaten["art"], d: unknown): d is Record<string, unknown> {
  if (!istObjekt(d)) return false;
  switch (art) {
    case "luecke":
    case "erinnern":
      return (
        istText(d.vor) &&
        (d.nach === undefined || istText(d.nach)) &&
        Array.isArray(d.loesungen) &&
        d.loesungen.length > 0 &&
        d.loesungen.every(istText) &&
        istText(d.warum)
      );
    case "zuordnen":
      return Array.isArray(d.paare) && d.paare.length > 0 && d.paare.every(istPaar) && istText(d.warum);
    case "beschriften":
      return Array.isArray(d.marken) && d.marken.length > 0 && d.marken.every(istPaar) && istText(d.warum);
    case "reihenfolge":
      return Array.isArray(d.schritte) && d.schritte.length > 0 && d.schritte.every(istText) && istText(d.warum);
    case "einsortieren":
      return (
        Array.isArray(d.gruppen) &&
        d.gruppen.length > 0 &&
        d.gruppen.every(istText) &&
        Array.isArray(d.dinge) &&
        d.dinge.length > 0 &&
        d.dinge.every(istTextZahlPaar) &&
        istText(d.warum)
      );
    case "fehler":
      return (
        Array.isArray(d.zeilen) &&
        d.zeilen.length > 0 &&
        d.zeilen.every(istText) &&
        typeof d.falsch === "number" &&
        Number.isInteger(d.falsch) &&
        d.falsch >= 0 &&
        d.falsch < d.zeilen.length &&
        istText(d.richtig) &&
        istText(d.warum)
      );
    case "vorhersage":
      return (
        istText(d.frage) &&
        Array.isArray(d.optionen) &&
        d.optionen.length > 0 &&
        d.optionen.every(istText) &&
        typeof d.richtig === "number" &&
        Number.isInteger(d.richtig) &&
        d.richtig >= 0 &&
        d.richtig < d.optionen.length &&
        istText(d.ergebnis) &&
        istText(d.warum)
      );
    case "mc":
      return (
        istText(d.frage) &&
        Array.isArray(d.antworten) &&
        d.antworten.length > 0 &&
        d.antworten.every(istMcAntwort) &&
        typeof d.richtig === "number" &&
        Number.isInteger(d.richtig) &&
        d.richtig >= 0 &&
        d.richtig < d.antworten.length
      );
    case "feynman":
      return (
        istText(d.thema) &&
        Array.isArray(d.kernpunkte) &&
        d.kernpunkte.every(istText) &&
        (d.fragen === undefined || (Array.isArray(d.fragen) && d.fragen.every(istText)))
      );
    case "kurzcheck":
      return (
        Array.isArray(d.fragen) &&
        d.fragen.length > 0 &&
        d.fragen.every(
          (f) =>
            istObjekt(f) &&
            istText(f.art) &&
            f.art !== "kurzcheck" &&
            Object.hasOwn(NAME, f.art) &&
            istAbfrageDaten(f.art as AbfrageDaten["art"], f),
        )
      );
  }
}

function seedAusText(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic Fisher-Yates shuffle so options stay stable across re-renders without rotation bias. */
export function mische<T>(a: readonly T[], seed = 1): T[] {
  const out = [...a];
  if (out.length < 2) return out;
  let s = seed >>> 0 || 1;
  for (let i = out.length - 1; i > 0; i--) {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    const j = s % (i + 1);
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

const zaehle = (ok: boolean[], warum: string, sprache: AppSprache): Urteil => {
  const n = ok.filter(Boolean).length;
  return {
    stand: n === ok.length ? "richtig" : n ? "teils" : "falsch",
    text:
      n === ok.length
        ? warum
        : uebersetze(sprache, `${n} von ${ok.length} stimmen. ${warum}`, `${n} of ${ok.length} correct. ${warum}`),
  };
};

/** Restarts the whole Abfrage: `AbfrageInhalt` remounts it, so no answer of the last round survives. */
const NochmalKontext = createContext<() => void>(() => {});

function Schale({
  id,
  d,
  style,
  bereit,
  pruefe,
  children,
  knopf,
  onFertig,
}: {
  id?: string;
  d: AbfrageDaten;
  style?: CSSProperties;
  bereit: boolean;
  pruefe: () => Urteil | null;
  children: (gezeigt: boolean) => ReactNode;
  knopf?: ReactNode;
  onFertig?: (u: Urteil) => void;
}) {
  const [sprache] = useAppSprache();
  const [urteil, setUrteil] = useState<Urteil | null>(null);
  const nochmal = useContext(NochmalKontext);
  const wn = "weiss-nicht";
  const knopfText = knopf ?? uebersetze(sprache, "Prüfen", "Check");
  const standTitel: Record<Urteil["stand"], string> = {
    richtig: uebersetze(sprache, "Richtig.", "Correct."),
    teils: uebersetze(sprache, "Teilweise.", "Partially correct."),
    falsch: uebersetze(sprache, "Noch nicht.", "Not quite yet."),
    "weiss-nicht": uebersetze(sprache, "Kein Problem.", "No problem."),
  };
  return (
    <KachelRahmen
      id={id}
      art={artName(d.art, sprache)}
      titel={d.titel}
      style={style}
      testId={`kachel-abfrage-${d.art}`}
      fuss={
        urteil ? (
          <button type="button" onClick={nochmal}>
            {uebersetze(sprache, "Nochmal", "Try again")}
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
              {uebersetze(sprache, "Weiß ich nicht", "I don't know")}
            </button>
            <button
              type="button"
              className="primaer"
              disabled={!bereit}
              onClick={() => {
                const u = pruefe();
                if (!u) return;
                setUrteil(u);
                onFertig?.(u);
              }}
            >
              {knopfText}
            </button>
          </>
        )
      }
    >
      <div className="kachel-abf-inhalt">
        {children(!!urteil)}
      </div>
      {urteil && (
        <div className="kachel-std-erklaerung" data-stand={urteil.stand} role="status">
          <b>{standTitel[urteil.stand]}</b>{" "}
          {urteil.stand === wn ? (
            <Markdown
              text={uebersetze(
                sprache,
                "Die Lösung steht oben. Die Abfrage kommt bald wieder und zählt nicht als falsch.",
                "The solution is shown above. This question will come back soon and does not count as wrong.",
              )}
            />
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
  const [sprache] = useAppSprache();
  const [aufgedeckt, setAufgedeckt] = useState(false);
  const [selbst, setSelbst] = useState<"wusste" | "nicht" | null>(null);
  const l = d.loesungen[0] ?? "";
  return (
    <Schale
      id={id}
      d={d}
      style={style}
      bereit={aufgedeckt ? selbst !== null : true}
      knopf={aufgedeckt ? uebersetze(sprache, "Weiter", "Continue") : uebersetze(sprache, "Aufdecken", "Reveal")}
      pruefe={() => {
        if (!aufgedeckt) {
          setAufgedeckt(true);
          return null;
        }
        return {
          stand: selbst === "wusste" ? "richtig" : "falsch",
          text: uebersetze(sprache, `Lösung: $${l}$. ${d.warum}`, `Solution: $${l}$. ${d.warum}`),
        };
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
                  title={uebersetze(sprache, "Klicken zum Aufdecken", "Click to reveal")}
                  aria-label={uebersetze(sprache, "Lücke aufdecken", "Reveal blank")}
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
                <span className="gedaempft klein">
                  {uebersetze(sprache, "Was gehört an die blauen Punkte?", "What goes in the blue dots?")}
                </span>
              </span>
            ) : !gezeigt ? (
              <span className="kachel-abf-wege">
                <button type="button" aria-pressed={selbst === "wusste"} onClick={() => setSelbst("wusste")}>
                  {uebersetze(sprache, "Wusste ich ✓", "I knew it ✓")}
                </button>
                <button type="button" aria-pressed={selbst === "nicht"} onClick={() => setSelbst("nicht")}>
                  {uebersetze(sprache, "Noch nicht ✗", "Not yet ✗")}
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
  const [sprache] = useAppSprache();
  const paare = d.art === "zuordnen" ? d.paare : d.marken;
  const rechts = useMemo(
    () => mische(paare.map((p) => p[1]), seedAusText(`${id ?? ""}:${d.titel}:${paare.map((p) => p[1]).join("\0")}`)),
    [id, d.titel, paare],
  );
  const [wahl, setWahl] = useState<Record<number, string>>({});
  const ok = paare.map(([, r], i) => wahl[i] === r);
  return (
    <Schale
      id={id}
      d={d}
      style={style}
      bereit={Object.keys(wahl).length === paare.length}
      pruefe={() => zaehle(ok, d.warum, sprache)}
    >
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
              <label key={`${i}-${l}`} data-ok={gezeigt ? ok[i] : undefined}>
                <Markdown text={l} />
                <select value={wahl[i] ?? ""} disabled={gezeigt} onChange={(e) => setWahl({ ...wahl, [i]: e.target.value })}>
                  <option value="" disabled>
                    {uebersetze(sprache, "wählen …", "choose …")}
                  </option>
                  {rechts.map((x, j) => (
                    <option key={`${j}-${x}`} value={x}>
                      {x}
                    </option>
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
  const [sprache] = useAppSprache();
  const [liste, setListe] = useState(() => {
    const gemischt = mische(
      d.schritte.map((text, orig) => ({ orig, text })),
      seedAusText(`${id ?? ""}:${d.titel}:${d.schritte.join("\0")}`),
    );
    // A shuffle may return the solved order; the fixed seed would then keep this tile solved for good.
    return gemischt.every((s, i) => s.text === d.schritte[i]) ? [...gemischt.slice(1), ...gemischt.slice(0, 1)] : gemischt;
  });
  const tausche = (i: number, j: number) =>
    setListe((l) => (j < 0 || j >= l.length ? l : l.map((x, k) => (k === i ? l[j] : k === j ? l[i] : x))));
  const ok = liste.map((s, i) => s.text === d.schritte[i]);
  return (
    <Schale id={id} d={d} style={style} bereit pruefe={() => zaehle(ok, d.warum, sprache)}>
      {(gezeigt) => (
        <ol className="kachel-abf-reihe">
          {liste.map((s, i) => (
            <li key={s.orig} data-ok={gezeigt ? ok[i] : undefined}>
              <div className="kachel-abf-reihe-zeile">
                <Markdown text={s.text} />
                {gezeigt ? (
                  !ok[i] && (
                    <span className="kachel-abf-loesung">
                      {uebersetze(sprache, `war ${s.orig + 1}.`, `was #${s.orig + 1}`)}
                    </span>
                  )
                ) : (
                  <span className="kachel-abf-pfeile">
                    <button
                      type="button"
                      aria-label={uebersetze(sprache, "nach oben", "move up")}
                      disabled={i === 0}
                      onClick={() => tausche(i, i - 1)}
                    >
                      ↑
                    </button>
                    <button
                      type="button"
                      aria-label={uebersetze(sprache, "nach unten", "move down")}
                      disabled={i === liste.length - 1}
                      onClick={() => tausche(i, i + 1)}
                    >
                      ↓
                    </button>
                  </span>
                )}
              </div>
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
  const [sprache] = useAppSprache();
  const [wahl, setWahl] = useState<Record<number, number>>({});
  const ok = d.dinge.map(([, g], i) => wahl[i] === g);
  return (
    <Schale
      id={id}
      d={d}
      style={style}
      bereit={Object.keys(wahl).length === d.dinge.length}
      pruefe={() => zaehle(ok, d.warum, sprache)}
    >
      {(gezeigt) => (
        <div className="kachel-abf-paare">
          {d.dinge.map(([t, g], i) => (
            <div key={`${i}-${t}`} className="kachel-abf-sortier" data-ok={gezeigt ? ok[i] : undefined}>
              <Markdown text={t} />
              <span className="auswahl" role="group" aria-label={uebersetze(sprache, `Gruppe für ${t}`, `Group for ${t}`)}>
                {d.gruppen.map((name, k) => (
                  <button key={`${k}-${name}`} type="button" disabled={gezeigt} aria-pressed={wahl[i] === k} onClick={() => setWahl({ ...wahl, [i]: k })}>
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
  const [sprache] = useAppSprache();
  const [wahl, setWahl] = useState<number | null>(null);
  return (
    <Schale
      id={id}
      d={d}
      style={style}
      bereit={wahl !== null}
      pruefe={() => ({
        stand: wahl === d.falsch ? "richtig" : "falsch",
        text: uebersetze(
          sprache,
          `Falsch war Zeile ${d.falsch + 1}. Richtig ist $${d.richtig}$. ${d.warum}`,
          `Line ${d.falsch + 1} was wrong. Correct is $${d.richtig}$. ${d.warum}`,
        ),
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
  testId,
  titel,
  style,
  frage,
  optionen,
  richtig,
  warumRichtig,
  warumFalsch,
  onWahl,
}: {
  id?: string;
  art: string;
  testId: string;
  titel: string;
  style?: CSSProperties;
  frage: string;
  optionen: string[];
  richtig: number;
  warumRichtig: string;
  warumFalsch: (i: number) => string;
  onWahl?: (a: { gewaehlt: number; geraten: boolean } | { weissNicht: true }) => void;
}) {
  const [sprache] = useAppSprache();
  const [wahl, setWahl] = useState<number | null>(null);
  const [sicher, setSicher] = useState<"sicher" | "unsicher" | "geraten">("sicher");
  const [weissNicht, setWeissNicht] = useState(false);
  const nochmal = useContext(NochmalKontext);
  const optionenSchluessel = optionen.join("\0");
  const ordnung = useMemo(
    () =>
      mische(
        optionen.map((_, i) => i),
        seedAusText(`${id ?? ""}:${titel}:${frage}:${optionenSchluessel}`),
      ),
    [id, titel, frage, optionenSchluessel],
  );
  const geprueft = wahl !== null || weissNicht;
  const stimmt = wahl === richtig;
  return (
    <KachelRahmen
      id={id}
      art={art}
      titel={titel}
      style={style}
      testId={testId}
      fuss={
        geprueft ? (
          <button type="button" onClick={nochmal}>
            {uebersetze(sprache, "Nochmal", "Try again")}
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              setWeissNicht(true);
              onWahl?.({ weissNicht: true });
            }}
          >
            {uebersetze(sprache, "Weiß ich nicht", "I don't know")}
          </button>
        )
      }
    >
      <div className="kachel-abf-inhalt">
        <Markdown text={frage} />
        <div className="kachel-abf-confidence" role="group" aria-label={uebersetze(sprache, "Wie sicher bist du?", "How confident are you?")}>
          <span className="gedaempft klein">{uebersetze(sprache, "Wie sicher?", "How sure?")}</span>
          <span className="auswahl">
            {(
              [
                ["sicher", uebersetze(sprache, "Sicher", "Sure")],
                ["unsicher", uebersetze(sprache, "Unsicher", "Unsure")],
                ["geraten", uebersetze(sprache, "Geraten", "Guessed")],
              ] as const
            ).map(([cid, label]) => (
              <button key={cid} type="button" disabled={geprueft} aria-pressed={sicher === cid} onClick={() => setSicher(cid)}>
                {label}
              </button>
            ))}
          </span>
        </div>
        <div className="kachel-std-optionen">
          {ordnung.map((orig) => (
            <button
              key={orig}
              type="button"
              disabled={geprueft}
              aria-pressed={wahl === orig}
              data-urteil={geprueft ? (orig === richtig ? "richtig" : orig === wahl ? "falsch" : undefined) : undefined}
              onClick={() => {
                setWahl(orig);
                onWahl?.({ gewaehlt: orig, geraten: sicher !== "sicher" });
              }}
            >
              <Markdown text={optionen[orig]} />
            </button>
          ))}
        </div>
      </div>
      {geprueft && (
        <div className="kachel-std-erklaerung" data-stand={weissNicht ? "weiss-nicht" : stimmt ? "richtig" : "falsch"} role="status">
          <b>
            {weissNicht
              ? uebersetze(sprache, "Kein Problem.", "No problem.")
              : stimmt
                ? sicher === "geraten"
                  ? uebersetze(sprache, "Richtig (geraten).", "Correct (guessed).")
                  : uebersetze(sprache, "Richtig.", "Correct.")
                : uebersetze(sprache, "Noch nicht.", "Not quite yet.")}
          </b>{" "}
          {!weissNicht && !stimmt && wahl !== null && warumFalsch(wahl) && (
            <Markdown
              text={uebersetze(
                sprache,
                `**Warum deine nicht stimmt:** ${warumFalsch(wahl)}`,
                `**Why yours is wrong:** ${warumFalsch(wahl)}`,
              )}
            />
          )}
          {warumRichtig && <Markdown text={warumRichtig} />}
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
  const [sprache] = useAppSprache();
  const [text, setText] = useState("");
  const [aktFrage, setAktFrage] = useState(0);
  const fragen = d.fragen?.length
    ? d.fragen
    : [uebersetze(sprache, `Erklär ${d.thema} in eigenen Worten.`, `Explain ${d.thema} in your own words.`)];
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
      bereit
      knopf={uebersetze(sprache, "Fertig", "Done")}
      pruefe={() =>
        zaehle(
          drin,
          uebersetze(
            sprache,
            "Kernpunkte abgedeckt — der Rest kommt beim nächsten Mal zuerst.",
            "Key points covered — the rest will come first next time.",
          ),
          sprache,
        )
      }
    >
      {(gezeigt) => (
        <div className="kachel-feynman-spalten">
          <div className="kachel-feynman-links">
            <ol className="kachel-feynman-fragen">
              {fragen.map((f, i) => (
                <li key={`${i}-${f}`}>
                  <button type="button" className="kachel-feynman-frage" aria-pressed={i === aktFrage} onClick={() => setAktFrage(i)}>
                    <span className="kachel-feynman-nr">{i + 1}.</span>
                    <span className="kachel-feynman-ftext">
                      <Markdown text={f} />
                    </span>
                  </button>
                </li>
              ))}
            </ol>
            {d.kernpunkte.length > 0 && (
              <ul className="kachel-feynman-fragen" aria-label={uebersetze(sprache, "Kernpunkte", "Key points")}>
                {d.kernpunkte.map((k, i) => {
                  const ok = Boolean(drin[i]);
                  return (
                    <li key={`${i}-${k}`} className="kachel-feynman-frage">
                      <span className="kachel-feynman-ftext">
                        {ok || gezeigt ? (
                          <Markdown text={k} />
                        ) : (
                          uebersetze(sprache, `Kernpunkt ${i + 1} · offen`, `Key point ${i + 1} · open`)
                        )}
                      </span>
                      <span
                        className={`kachel-feynman-haken${ok ? " ok" : ""}`}
                        aria-label={ok ? uebersetze(sprache, "erklärt", "explained") : uebersetze(sprache, "offen", "open")}
                      >
                        {ok ? "✓" : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div className="kachel-feynman-transkript">
            <div className="kachel-feynman-transkript-kopf">
              <span className="gedaempft klein">{uebersetze(sprache, "Transkript", "Transcript")}</span>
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
                placeholder={uebersetze(
                  sprache,
                  "Erklär die Fragen links in eigenen Worten …",
                  "Explain the questions on the left in your own words …",
                )}
              />
            )}
          </div>
        </div>
      )}
    </Schale>
  );
}

export type KurzCheckAntwort =
  | { index: number; gewaehlt: number; geraten: boolean }
  | { index: number; weissNicht: true };

function KurzCheck({
  id,
  d,
  style,
  onAntwort,
}: {
  id?: string;
  d: Extract<AbfrageDaten, { art: "kurzcheck" }>;
  style?: CSSProperties;
  onAntwort?: (a: KurzCheckAntwort) => void;
}) {
  const [sprache] = useAppSprache();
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
  const kurzCheckLabel = artName("kurzcheck", sprache);
  return (
    <div
      className={id ? "brett-el kachel-std kachel-abf-kurz" : "kachel-abf-kurz"}
      data-id={id}
      style={style}
      data-testid="kachel-abfrage-kurzcheck"
    >
      <div className="kachel-abf-status" role="group" aria-label={kurzCheckLabel}>
        {d.fragen.map((_, i) => (
          <button key={i} type="button" aria-current={i === n || undefined} data-fertig={i < n || undefined} onClick={() => setN(i)}>
            {i + 1}
          </button>
        ))}
        <span className="kachel-abf-status-luft" />
        <button type="button" className="primaer" onClick={weiter}>
          {fertig
            ? uebersetze(sprache, "Nochmal", "Try again")
            : n + 1 < d.fragen.length
              ? uebersetze(sprache, "Weiter →", "Next →")
              : uebersetze(sprache, "Fertig", "Done")}
        </button>
      </div>
      {fertig ? (
        <KachelRahmen art={kurzCheckLabel} titel={d.titel}>
          <Markdown
            text={uebersetze(
              sprache,
              "**Fertig — weiter zur nächsten Kachel.** Was noch nicht sitzt, kommt morgen zuerst wieder.",
              "**Done — move on to the next tile.** Anything that isn't solid yet will come back first tomorrow.",
            )}
          />
        </KachelRahmen>
      ) : (
        <AbfrageInhalt
          key={n}
          d={{
            ...d.fragen[n],
            titel: uebersetze(sprache, `${d.titel} · ${n + 1} von ${d.fragen.length}`, `${d.titel} · ${n + 1} of ${d.fragen.length}`),
          }}
          onWahl={onAntwort ? (a) => onAntwort({ index: n, ...a }) : undefined}
        />
      )}
    </div>
  );
}

/** Renders any productive `AbfrageDaten` value (also used inside Einstieg pop-up). */
export function AbfrageInhalt(props: {
  id?: string;
  d: AbfrageDaten;
  style?: CSSProperties;
  onAntwort?: (a: KurzCheckAntwort) => void;
  onWahl?: (a: { gewaehlt: number; geraten: boolean } | { weissNicht: true }) => void;
}) {
  const [runde, setRunde] = useState(0);
  return (
    <NochmalKontext.Provider value={() => setRunde((r) => r + 1)}>
      <AbfrageRunde key={runde} {...props} />
    </NochmalKontext.Provider>
  );
}

function AbfrageRunde({
  id,
  d,
  style,
  onAntwort,
  onWahl,
}: {
  id?: string;
  d: AbfrageDaten;
  style?: CSSProperties;
  onAntwort?: (a: KurzCheckAntwort) => void;
  onWahl?: (a: { gewaehlt: number; geraten: boolean } | { weissNicht: true }) => void;
}) {
  const [sprache] = useAppSprache();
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
          art={artName("vorhersage", sprache)}
          testId="kachel-abfrage-vorhersage"
          titel={d.titel}
          style={style}
          frage={d.frage}
          optionen={d.optionen}
          richtig={d.richtig}
          warumRichtig={`${d.ergebnis} ${d.warum}`}
          warumFalsch={() => d.warum}
          onWahl={onWahl}
        />
      );
    case "mc": {
      const warum = d.antworten[d.richtig]?.warum ?? "";
      return (
        <SofortMc
          id={id}
          art={artName("mc", sprache)}
          testId="kachel-abfrage-multiple choice"
          titel={d.titel}
          style={style}
          frage={d.frage}
          optionen={d.antworten.map((a) => a.text)}
          richtig={d.richtig}
          warumRichtig={
            warum
              ? uebersetze(sprache, `**Warum die richtige stimmt:** ${warum}`, `**Why the right one is correct:** ${warum}`)
              : ""
          }
          warumFalsch={(i) => d.antworten[i]?.warum ?? ""}
          onWahl={onWahl}
        />
      );
    }
    case "feynman":
      return <Feynman id={id} d={d} style={style} />;
    case "kurzcheck":
      return <KurzCheck id={id} d={d} style={style} onAntwort={onAntwort} />;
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
  const [sprache] = useAppSprache();
  const art = el.abfrage as AbfrageDaten["art"];
  if (!el.daten || !Object.hasOwn(NAME, art) || !istAbfrageDaten(art, el.daten)) {
    return (
      <KachelRahmen id={el.id} art={uebersetze(sprache, "Abfrage", "Quiz")} titel={el.titel ?? el.abfrage} style={style}>
        <p className="gedaempft klein">
          {uebersetze(sprache, "Abfrage-Daten fehlen oder sind unvollständig.", "Quiz data is missing or incomplete.")}
        </p>
      </KachelRahmen>
    );
  }
  const daten = { ...el.daten, art, titel: (el.daten.titel as string | undefined) ?? el.titel ?? artName(art, sprache) } as AbfrageDaten;
  return <AbfrageInhalt id={el.id} d={daten} style={style} />;
}
