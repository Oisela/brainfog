import { useEffect, useRef, useState, type ReactNode } from "react";
import { istAltGr } from "../layout/tastatur";
import { schreibenEigeneWoerter, schreibenEigenesWort } from "../schreiben/api";
import {
  hinweisStufe,
  jaTaste,
  merkeHinweisStufe,
  merkeJaTaste,
  merkeNeinTaste,
  merkeSchweizerSs,
  merkeSprungTaste,
  merkeWoerterKi,
  neinTaste,
  normalisiereTasteLabel,
  schweizerSs,
  sprungTaste,
  STANDARD_JA,
  STANDARD_NEIN,
  STANDARD_TASTE,
  woerterKi,
  tasteErlaubt,
  type Hinweis,
  type Taste,
} from "../schreiben/reparatur";
import {
  abonniereCoachEinstellung,
  COACH_QUALITAETEN,
  coachQualitaet,
  merkeCoachQualitaet,
  merkeStartStufe,
  startStufe,
  STUFEN,
  type CoachQualitaet,
  type Stufe,
} from "../schreiben/stufe";
import { latexApi, latexEinstellung, type CompilerArt, type CompilerStatus } from "../schreiben/latex/api";
import { Schalter } from "../design/Schalter";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
import { fehlerText } from "./meldungen";

const HINWEISE: readonly { id: Hinweis; titel: string }[] = [
  { id: "aus", titel: "nur Farbe" },
  { id: "grob", titel: "grob" },
  { id: "genau", titel: "genau" },
  { id: "frage", titel: "Frage" },
];

const SCHREIBUNGEN: readonly { id: "ss-nein" | "ss-ja"; titel: string }[] = [
  { id: "ss-nein", titel: "ß" },
  { id: "ss-ja", titel: "ss" },
];

const COMPILER: readonly { id: CompilerArt | "auto"; titel: string }[] = [
  { id: "auto", titel: "Automatisch" },
  { id: "tectonic", titel: "Tectonic (empfohlen)" },
  { id: "latexmk", titel: "System-TeX (latexmk)" },
];

/** The key as the jump key: what it types („§“), else its name („F2“); never literal „Dead“. */
export function tasteAus(e: Pick<KeyboardEvent, "code" | "key">): Taste {
  if (e.key === "Dead") return { code: e.code, label: normalisiereTasteLabel(e.code, e.key) };
  return { code: e.code, label: e.key.length === 1 ? e.key : e.code };
}

const MODIFIER_CODES = /^(Shift|Control|Alt|Meta)(Left|Right)?$|^AltGraph$/;
const DOPPELT_FEHLER = "Diese Taste ist bereits belegt. Nimm eine andere.";
const istBelegt = (neu: Taste, andere: readonly Taste[]) =>
  andere.some((t) => t.code === neu.code || (t.label !== "Dead" && t.label === neu.label));

/** Einstellungen › Schreiben (0.8.30, feature 8): all per device, stored at once. */
export function SeiteSchreiben() {
  const { melde } = useGespeichert();
  const [hinweis, setHinweis] = useState(hinweisStufe);
  const [stufe, setStufe] = useState(startStufe);
  const [qualitaet, setQualitaet] = useState(coachQualitaet);
  const [ss, setSs] = useState(schweizerSs);
  const [ki, setKi] = useState(woerterKi);
  const [eigene, setEigene] = useState<string[]>([]);
  const [eigeneFehler, setEigeneFehler] = useState<string | null>(null);
  const entferntRef = useRef<Set<string>>(new Set());
  const lebtRef = useRef(true);

  useEffect(
    () =>
      abonniereCoachEinstellung(() => {
        setStufe(startStufe());
        setQualitaet(coachQualitaet());
      }),
    [],
  );

  useEffect(() => {
    lebtRef.current = true;
    let weg = false;
    schreibenEigeneWoerter()
      .then((w) => !weg && setEigene(w))
      .catch(() => {});
    return () => {
      weg = true;
      lebtRef.current = false;
    };
  }, []);

  async function entferneWort(w: string) {
    if (entferntRef.current.has(w)) return;
    entferntRef.current.add(w);
    setEigeneFehler(null);
    setEigene((l) => l.filter((x) => x !== w));
    try {
      await schreibenEigenesWort(w, false);
      if (lebtRef.current) melde("eigene");
    } catch (e) {
      if (lebtRef.current) {
        setEigene((l) => (l.includes(w) ? l : [...l, w].sort()));
        setEigeneFehler(fehlerText(e));
      }
    } finally {
      entferntRef.current.delete(w);
    }
  }

  return (
    <section id="e-schreiben" aria-labelledby="h-schreiben">
      <h2 id="h-schreiben">Schreib-Coach</h2>
      <TasteReihe
        zeile="sprungtaste"
        name="Taste zum Springen"
        hilfe="Springt zur nächsten Marke."
        lies={sprungTaste}
        merke={merkeSprungTaste}
        standard={STANDARD_TASTE}
        andere={() => [jaTaste(), neinTaste()]}
      />
      <Reihe zeile="hinweis" name="Hinweis beim Sprung" hilfe="Die Lösung kommt immer erst beim zweiten Mal.">
        <Wahl
          name="Hinweis beim Sprung"
          wahl={HINWEISE}
          an={hinweis}
          onWahl={(h) => {
            setHinweis(h);
            merkeHinweisStufe(h);
            melde("hinweis");
          }}
        />
      </Reihe>
      <Reihe zeile="stufe" name="Coach beim Öffnen" hilfe="Mit welcher Stufe ein Text startet.">
        <Wahl
          name="Coach beim Öffnen"
          wahl={STUFEN}
          an={stufe}
          onWahl={(s: Stufe) => {
            setStufe(s);
            merkeStartStufe(s);
            melde("stufe");
          }}
        />
      </Reihe>
      <Reihe
        zeile="qualitaet"
        name="Gründlichkeit"
        hilfe="Wie gründlich die KI beim Prüfen vorgeht (Modell und Aufwand). Ohne eigene Wahl nutzt „Überdenken“ „Ausgewogen“."
      >
        <Wahl
          name="Gründlichkeit"
          wahl={COACH_QUALITAETEN}
          an={qualitaet}
          onWahl={(q: CoachQualitaet) => {
            setQualitaet(q);
            merkeCoachQualitaet(q);
            melde("qualitaet");
          }}
        />
      </Reihe>
      <Reihe zeile="ss" name="ß oder ss" hilfe="Ob „Straße“ oder „Strasse“ richtig ist.">
        <Wahl
          name="ß oder ss"
          wahl={SCHREIBUNGEN}
          an={ss ? "ss-ja" : "ss-nein"}
          onWahl={(w) => {
            const an = w === "ss-ja";
            setSs(an);
            merkeSchweizerSs(an);
            melde("ss");
          }}
        />
      </Reihe>
      <Reihe zeile="woerter-ki" name="Unbekannte Wörter an die KI" hilfe="Die KI sagt, ob ein unbekanntes Wort stimmt. Das kostet wenig.">
        <Schalter
          an={ki}
          onWechsel={(an) => {
            setKi(an);
            merkeWoerterKi(an);
            melde("woerter-ki");
          }}
        >
          {ki ? "An" : "Aus"}
        </Schalter>
      </Reihe>
      <TasteReihe
        zeile="jataste"
        name="Ja-Taste beim Verschieben"
        hilfe="Der ganze Satz wandert."
        lies={jaTaste}
        merke={merkeJaTaste}
        standard={STANDARD_JA}
        andere={() => [sprungTaste(), neinTaste()]}
      />
      <TasteReihe
        zeile="neintaste"
        name="Nein-Taste beim Verschieben"
        hilfe="Alles bleibt, wie es ist."
        lies={neinTaste}
        merke={merkeNeinTaste}
        standard={STANDARD_NEIN}
        andere={() => [sprungTaste(), jaTaste()]}
      />
      <Reihe zeile="eigene" name="Eigene Wörter" hilfe="Wörter, die für dich stimmen. Sie gelten auf jedem Gerät. An der roten Marke: Strg+Enter.">
        <span className="gedaempft" data-testid="eigene-wort-zahl">
          {eigene.length === 0 ? "keine" : eigene.length}
        </span>
      </Reihe>
      {eigeneFehler && (
        <p className="fehler klein" role="alert">
          {eigeneFehler}
        </p>
      )}
      {eigene.length > 0 && (
        <ul className="eigene-woerter" data-testid="eigene-woerter">
          {eigene.map((w) => (
            <li key={w}>
              <span>{w}</span>
              <button
                type="button"
                aria-label={`${w} entfernen`}
                title={`${w} entfernen`}
                onClick={() => void entferneWort(w)}
              >
                Entfernen
              </button>
            </li>
          ))}
        </ul>
      )}
      <LatexEinstellungen />
    </section>
  );
}

/** „LaTeX & Compiler“ (0.9, L3): which compiler builds, auto build, and what the core found. */
function LatexEinstellungen() {
  const { melde } = useGespeichert();
  const [compiler, setCompiler] = useState(latexEinstellung.compiler);
  const [auto, setAuto] = useState(latexEinstellung.auto);
  const [status, setStatus] = useState<CompilerStatus | null>(null);
  const [statusFehler, setStatusFehler] = useState<string | null>(null);

  useEffect(() => {
    let weg = false;
    latexApi
      .status()
      .then((s) => !weg && setStatus(s))
      .catch((e) => !weg && setStatusFehler(fehlerText(e)));
    return () => {
      weg = true;
    };
  }, []);
  const gefunden = status?.aktiv
    ? `${status.aktiv.art}${status.aktiv.version ? ` ${status.aktiv.version}` : ""} · ${status.aktiv.pfad}`
    : (status?.hinweis ?? "Kein LaTeX-Compiler gefunden. Installiere Tectonic oder ein System-TeX mit latexmk.");
  return (
    <>
      <h3 id="h-latex">LaTeX & Compiler</h3>
      <Reihe zeile="latex-compiler" name="Compiler" hilfe="Tectonic lädt fehlende Pakete selbst; System-TeX für Uni-Vorlagen mit besonderen Paketen.">
        <Wahl
          name="Compiler"
          wahl={COMPILER}
          an={compiler ?? "auto"}
          onWahl={(c) => {
            const neu = c === "auto" ? null : c;
            setCompiler(neu);
            latexEinstellung.merkeCompiler(neu);
            melde("latex-compiler");
          }}
        />
      </Reihe>
      <Reihe zeile="latex-auto" name="Auto-Kompilieren" hilfe="Baut das PDF nach einer kurzen Tipp-Pause und mit Strg+S neu.">
        <Schalter
          an={auto}
          onWechsel={(an) => {
            setAuto(an);
            latexEinstellung.merkeAuto(an);
            melde("latex-auto");
          }}
        >
          {auto ? "An" : "Aus"}
        </Schalter>
      </Reihe>
      <Reihe zeile="latex-gefunden" name="Gefunden" hilfe="Was dieses Gerät zum Bauen hat.">
        {statusFehler ? (
          <span className="fehler klein" role="alert" data-testid="latex-gefunden">
            {statusFehler}
          </span>
        ) : (
          <span className="gedaempft" data-testid="latex-gefunden">
            {status ? gefunden : "wird geprüft …"}
          </span>
        )}
      </Reihe>
    </>
  );
}

/** A key setting: the next key press is the new key, only here (no shortcut of the app may fire). */
function TasteReihe({
  zeile,
  name,
  hilfe,
  lies,
  merke,
  standard,
  andere,
}: {
  zeile: string;
  name: string;
  hilfe: string;
  lies: () => Taste;
  merke: (t: Taste) => void;
  standard: Taste;
  andere: () => readonly Taste[];
}) {
  const { melde } = useGespeichert();
  const [taste, setTaste] = useState(lies);
  const [wartet, setWartet] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const istStandard = taste.code === standard.code && taste.label === standard.label;

  useEffect(() => {
    if (!wartet) return;
    function fang(e: KeyboardEvent) {
      e.preventDefault();
      e.stopPropagation();
      if (e.code === "Escape") {
        setWartet(false);
        return;
      }
      if (MODIFIER_CODES.test(e.code) || e.key === "AltGraph") return;
      if (!tasteErlaubt(e.code, e.key) || e.ctrlKey || e.metaKey || e.altKey || istAltGr(e)) {
        setFehler("Diese Taste tippt oder bewegt den Cursor. Nimm eine andere.");
        return;
      }
      const neu = tasteAus(e);
      if (istBelegt(neu, andere())) {
        setFehler(DOPPELT_FEHLER);
        return;
      }
      merke(neu);
      setTaste(neu);
      setWartet(false);
      setFehler(null);
      melde(zeile);
    }
    window.addEventListener("keydown", fang, true);
    return () => window.removeEventListener("keydown", fang, true);
  }, [wartet, melde, merke, zeile, andere]);

  return (
    <>
      <Reihe zeile={zeile} name={name} hilfe={hilfe}>
        {wartet ? (
          <span className="gedaempft" role="status" data-testid={`${zeile}-wartet`}>
            Drück die neue Taste (Esc bricht ab)
          </span>
        ) : (
          <kbd data-testid={zeile}>{taste.label}</kbd>
        )}
        {!wartet && !istStandard && (
          <button
            type="button"
            onClick={() => {
              if (istBelegt(standard, andere())) {
                setFehler(DOPPELT_FEHLER);
                return;
              }
              merke(standard);
              setTaste(standard);
              setFehler(null);
              melde(zeile);
            }}
          >
            Standard
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setFehler(null);
            setWartet((w) => !w);
          }}
        >
          {wartet ? "Abbrechen" : "Ändern"}
        </button>
      </Reihe>
      {fehler && (
        <p className="klein gedaempft" role="alert">
          {fehler}
        </p>
      )}
    </>
  );
}

function Reihe({ zeile, name, hilfe, children }: { zeile: string; name: string; hilfe: string; children: ReactNode }) {
  return (
    <div className="einstellung">
      <div className="einstellung-text">
        <span className="einstellung-name">{name}</span>
        <span className="einstellung-beschreibung">{hilfe}</span>
      </div>
      <div className="einstellung-wert zeile-knoepfe">
        <GespeichertMarke zeile={zeile} />
        {children}
      </div>
    </div>
  );
}

function Wahl<T extends string>({
  name,
  wahl,
  an,
  onWahl,
}: {
  name: string;
  wahl: readonly { id: T; titel: string }[];
  an: T;
  onWahl: (id: T) => void;
}) {
  return (
    <span className="auswahl" role="group" aria-label={name}>
      {wahl.map((w) => (
        <button key={w.id} type="button" aria-pressed={an === w.id} onClick={() => onWahl(w.id)}>
          {w.titel}
        </button>
      ))}
    </span>
  );
}
