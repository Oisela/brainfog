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
import { uebersetze, useAppSprache, type AppSprache } from "./appSprache";
import { GespeichertMarke, useGespeichert } from "./gespeichert";
import { fehlerText } from "./meldungen";

function hinweiseOptionen(sprache: AppSprache): readonly { id: Hinweis; titel: string }[] {
  return [
    { id: "aus", titel: uebersetze(sprache, "nur Farbe", "color only") },
    { id: "grob", titel: uebersetze(sprache, "grob", "broad") },
    { id: "genau", titel: uebersetze(sprache, "genau", "specific") },
    { id: "frage", titel: uebersetze(sprache, "Frage", "question") },
  ];
}

const STUFE_EN: Record<Stufe, string> = {
  aus: "Off",
  woerter: "Words",
  saetze: "Sentences",
  schnell: "Fast",
};

const QUALITAET_EN: Record<CoachQualitaet, string> = {
  sanft: "Gentle",
  ausgewogen: "Balanced",
  gruendlich: "Thorough",
};

const SCHREIBUNGEN: readonly { id: "ss-nein" | "ss-ja"; titel: string }[] = [
  { id: "ss-nein", titel: "ß" },
  { id: "ss-ja", titel: "ss" },
];

function compilerOptionen(sprache: AppSprache): readonly { id: CompilerArt | "auto"; titel: string }[] {
  return [
    { id: "auto", titel: uebersetze(sprache, "Automatisch", "Automatic") },
    { id: "tectonic", titel: uebersetze(sprache, "Tectonic (empfohlen)", "Tectonic (recommended)") },
    { id: "latexmk", titel: uebersetze(sprache, "System-TeX (latexmk)", "System TeX (latexmk)") },
  ];
}

/** The key as the jump key: what it types („§“), else its name („F2“); never literal „Dead“. */
export function tasteAus(e: Pick<KeyboardEvent, "code" | "key">): Taste {
  if (e.key === "Dead") return { code: e.code, label: normalisiereTasteLabel(e.code, e.key) };
  return { code: e.code, label: e.key.length === 1 ? e.key : e.code };
}

const MODIFIER_CODES = /^(Shift|Control|Alt|Meta)(Left|Right)?$|^AltGraph$/;
const istBelegt = (neu: Taste, andere: readonly Taste[]) =>
  andere.some((t) => t.code === neu.code || (t.label !== "Dead" && t.label === neu.label));

/** Einstellungen › Schreiben (0.8.30, feature 8): all per device, stored at once. */
export function SeiteSchreiben() {
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
        setEigeneFehler(fehlerText(e, sprache));
      }
    } finally {
      entferntRef.current.delete(w);
    }
  }

  const stufen = STUFEN.map((s) => ({
    id: s.id,
    titel: sprache === "en" ? STUFE_EN[s.id] : s.titel,
  }));
  const qualitaeten = COACH_QUALITAETEN.map((q) => ({
    id: q.id,
    titel: sprache === "en" ? QUALITAET_EN[q.id] : q.titel,
  }));

  return (
    <section id="e-schreiben" aria-labelledby="h-schreiben">
      <h2 id="h-schreiben">{t("Schreib-Coach", "Writing coach")}</h2>
      <TasteReihe
        zeile="sprungtaste"
        name={t("Taste zum Springen", "Jump key")}
        hilfe={t("Springt zur nächsten Marke.", "Jumps to the next mark.")}
        lies={sprungTaste}
        merke={merkeSprungTaste}
        standard={STANDARD_TASTE}
        andere={() => [jaTaste(), neinTaste()]}
      />
      <Reihe
        zeile="hinweis"
        name={t("Hinweis beim Sprung", "Hint on jump")}
        hilfe={t("Die Lösung kommt immer erst beim zweiten Mal.", "The solution is only shown on the second press.")}
      >
        <Wahl
          name={t("Hinweis beim Sprung", "Hint on jump")}
          wahl={hinweiseOptionen(sprache)}
          an={hinweis}
          onWahl={(h) => {
            setHinweis(h);
            merkeHinweisStufe(h);
            melde("hinweis");
          }}
        />
      </Reihe>
      <Reihe
        zeile="stufe"
        name={t("Coach beim Öffnen", "Coach on open")}
        hilfe={t("Mit welcher Stufe ein Text startet.", "Which level a text starts with.")}
      >
        <Wahl
          name={t("Coach beim Öffnen", "Coach on open")}
          wahl={stufen}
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
        name={t("Gründlichkeit", "Thoroughness")}
        hilfe={t(
          "Wie gründlich die KI beim Prüfen vorgeht (Modell und Aufwand). Ohne eigene Wahl nutzt „Überdenken“ „Ausgewogen“.",
          "How thoroughly the AI checks text (model and effort). Without a custom choice, “Reconsider” uses “Balanced”.",
        )}
      >
        <Wahl
          name={t("Gründlichkeit", "Thoroughness")}
          wahl={qualitaeten}
          an={qualitaet}
          onWahl={(q: CoachQualitaet) => {
            setQualitaet(q);
            merkeCoachQualitaet(q);
            melde("qualitaet");
          }}
        />
      </Reihe>
      <Reihe
        zeile="ss"
        name={t("ß oder ss", "ß or ss")}
        hilfe={t("Ob „Straße“ oder „Strasse“ richtig ist.", "Whether “Straße” or “Strasse” is considered correct.")}
      >
        <Wahl
          name={t("ß oder ss", "ß or ss")}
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
      <Reihe
        zeile="woerter-ki"
        name={t("Unbekannte Wörter an die KI", "Send unknown words to AI")}
        hilfe={t("Die KI sagt, ob ein unbekanntes Wort stimmt. Das kostet wenig.", "The AI checks whether an unknown word is valid. Low cost.")}
      >
        <Schalter
          an={ki}
          onWechsel={(an) => {
            setKi(an);
            merkeWoerterKi(an);
            melde("woerter-ki");
          }}
        >
          {ki ? t("An", "On") : t("Aus", "Off")}
        </Schalter>
      </Reihe>
      <TasteReihe
        zeile="jataste"
        name={t("Ja-Taste beim Verschieben", "Yes key when moving")}
        hilfe={t("Der ganze Satz wandert.", "Moves the entire sentence.")}
        lies={jaTaste}
        merke={merkeJaTaste}
        standard={STANDARD_JA}
        andere={() => [sprungTaste(), neinTaste()]}
      />
      <TasteReihe
        zeile="neintaste"
        name={t("Nein-Taste beim Verschieben", "No key when moving")}
        hilfe={t("Alles bleibt, wie es ist.", "Keeps everything as is.")}
        lies={neinTaste}
        merke={merkeNeinTaste}
        standard={STANDARD_NEIN}
        andere={() => [sprungTaste(), jaTaste()]}
      />
      <Reihe
        zeile="eigene"
        name={t("Eigene Wörter", "Custom words")}
        hilfe={t(
          "Wörter, die für dich stimmen. Sie gelten auf jedem Gerät. An der roten Marke: Strg+Enter.",
          "Words that are valid for you. They apply on every device. At a red mark: Ctrl+Enter.",
        )}
      >
        <span className="gedaempft" data-testid="eigene-wort-zahl">
          {eigene.length === 0 ? t("keine", "none") : eigene.length}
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
                aria-label={t(`${w} entfernen`, `Remove ${w}`)}
                title={t(`${w} entfernen`, `Remove ${w}`)}
                onClick={() => void entferneWort(w)}
              >
                {t("Entfernen", "Remove")}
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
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
      .catch((e) => !weg && setStatusFehler(fehlerText(e, sprache)));
    return () => {
      weg = true;
    };
  }, [sprache]);
  const gefunden = status?.aktiv
    ? `${status.aktiv.art}${status.aktiv.version ? ` ${status.aktiv.version}` : ""} · ${status.aktiv.pfad}`
    : (status?.hinweis ??
      t(
        "Kein LaTeX-Compiler gefunden. Installiere Tectonic oder ein System-TeX mit latexmk.",
        "No LaTeX compiler found. Install Tectonic or a system TeX with latexmk.",
      ));
  return (
    <>
      <h3 id="h-latex">{t("LaTeX & Compiler", "LaTeX & Compiler")}</h3>
      <Reihe
        zeile="latex-compiler"
        name={t("Compiler", "Compiler")}
        hilfe={t(
          "Tectonic lädt fehlende Pakete selbst; System-TeX für Uni-Vorlagen mit besonderen Paketen.",
          "Tectonic downloads missing packages automatically; system TeX for university templates with special packages.",
        )}
      >
        <Wahl
          name={t("Compiler", "Compiler")}
          wahl={compilerOptionen(sprache)}
          an={compiler ?? "auto"}
          onWahl={(c) => {
            const neu = c === "auto" ? null : c;
            setCompiler(neu);
            latexEinstellung.merkeCompiler(neu);
            melde("latex-compiler");
          }}
        />
      </Reihe>
      <Reihe
        zeile="latex-auto"
        name={t("Auto-Kompilieren", "Auto-compile")}
        hilfe={t(
          "Baut das PDF nach einer kurzen Tipp-Pause und mit Strg+S neu.",
          "Rebuilds the PDF after a short typing pause and on Ctrl+S.",
        )}
      >
        <Schalter
          an={auto}
          onWechsel={(an) => {
            setAuto(an);
            latexEinstellung.merkeAuto(an);
            melde("latex-auto");
          }}
        >
          {auto ? t("An", "On") : t("Aus", "Off")}
        </Schalter>
      </Reihe>
      <Reihe
        zeile="latex-gefunden"
        name={t("Gefunden", "Detected")}
        hilfe={t("Was dieses Gerät zum Bauen hat.", "What this device has available for building.")}
      >
        {statusFehler ? (
          <span className="fehler klein" role="alert" data-testid="latex-gefunden">
            {statusFehler}
          </span>
        ) : (
          <span className="gedaempft" data-testid="latex-gefunden">
            {status ? gefunden : t("wird geprüft …", "checking …")}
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
  const [sprache] = useAppSprache();
  const t = (de: string, en: string) => uebersetze(sprache, de, en);
  const doppeltFehler = t(
    "Diese Taste ist bereits belegt. Nimm eine andere.",
    "This key is already assigned. Choose another one.",
  );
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
        setFehler(
          t(
            "Diese Taste tippt oder bewegt den Cursor. Nimm eine andere.",
            "This key types a character or moves the cursor. Choose another one.",
          ),
        );
        return;
      }
      const neu = tasteAus(e);
      if (istBelegt(neu, andere())) {
        setFehler(doppeltFehler);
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
  }, [wartet, melde, merke, zeile, andere, sprache, doppeltFehler]);

  return (
    <>
      <Reihe zeile={zeile} name={name} hilfe={hilfe}>
        {wartet ? (
          <span className="gedaempft" role="status" data-testid={`${zeile}-wartet`}>
            {t("Drück die neue Taste (Esc bricht ab)", "Press the new key (Esc cancels)")}
          </span>
        ) : (
          <kbd data-testid={zeile}>{taste.label}</kbd>
        )}
        {!wartet && !istStandard && (
          <button
            type="button"
            onClick={() => {
              if (istBelegt(standard, andere())) {
                setFehler(doppeltFehler);
                return;
              }
              merke(standard);
              setTaste(standard);
              setFehler(null);
              melde(zeile);
            }}
          >
            {t("Standard", "Default")}
          </button>
        )}
        <button
          type="button"
          onClick={() => {
            setFehler(null);
            setWartet((w) => !w);
          }}
        >
          {wartet ? t("Abbrechen", "Cancel") : t("Ändern", "Change")}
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
