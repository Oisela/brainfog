import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import type { SchreibMarke, SchreibMarken, SchreibZaehlung } from "../../schreiben/api";
import type { UeberStand } from "../../schreiben/coach";
import type { Rand } from "../../schreiben/CoachZeile";
import { LatexArbeitsflaeche } from "../../schreiben/latex/LatexArbeitsflaeche";
import { LatexNeuDialog, STANDARD_LATEX_VORLAGEN } from "../../schreiben/latex/LatexNeuDialog";
import type {
  KompilierStand,
  LatexAuftragPunkt,
  LatexDatei,
  LatexFehler,
  LatexGliederungPunkt,
  LatexNeuEingabe,
  LatexPdfSeite,
  LatexProjekt,
  LatexUebWort,
  LatexVorlage,
  LatexVorlageId,
} from "../../schreiben/latex/typen";
import type { Stufe } from "../../schreiben/stufe";

type SpielReiter = "arbeitsflaeche" | "neu";
type SpielZustand = "normal" | "leer" | "laden" | "fehler";
type FehlerVariante = "syntax" | "compiler";

const MAIN_TEX_STANDARD = `\\documentclass[11pt,a4paper]{article}
\\usepackage[ngerman]{babel}
\\usepackage{amsmath,siunitx,booktabs,graphicx}
\\usepackage[backend=biber]{biblatex}
\\addbibresource{literatur.bib}

\\title{Laborprotokoll: Fadenpendel und Erdbeschleunigung}
\\author{Praktikumsgruppe B4 -- Experimentalphysik I}
\\date{12. Dezember 2026}

\\begin{document}
\\maketitle

\\section{Einleitung}
Ziel dieses Versuchs ist die Bestimmung der lokalen Erdbeschleunigung $g$
mithilfe eines mathematischen Fadenpendels. Besonderes Augenmerk liegt
auf einer sauberen Fehlerfortpflanzung nach \\cite{demtroeder2018}.

\\section{Theoretische Grundlagen}
Für kleine Auslenkwinkel ($\\varphi < 5^\\circ$) gilt für die
Schwingungsdauer $T$ bei Fadenlänge $l$:
\\begin{equation}
  T = 2\\pi \\sqrt{\\frac{l}{g}}
  \\label{eq:pendel}
\\end{equation}
Durch Umstellen ergibt sich $g = 4\\pi^2 l / T^2$ sowie die relative
Unsicherheit $\\Delta g / g = \\Delta l / l + 2 \\Delta T / T$.

\\section{Versuchsaufbau und Durchführung}
Eine Stahlkugel wurde an einem dünnen Faden befestigt. Zur Messung der
Periodendauer wurden jeweils zehn Schwingungen mit einer digitalen
Stopuhr gemessen und anschließend gemittelt \\cite{halliday2018}.

\\section{Messwerte und Auswertung}
\\input{messdaten}

\\section{Diskussion}
Der bestimmte Wert stimmt innerhalb der Fehlergrenzen mit dem
Literaturwert überein. Geringe Reibungsverlußte an der Aufhängung und
die endliche Auslenkung erklären die leichte Abweichung.

\\printbibliography
\\end{document}`;

const MESSDATEN_TEX = `% Ausgelagerte Messtabelle (eingebunden via \\input{messdaten})
\\subsection{Messreihe Fadenlänge und Periodendauer}
\\begin{table}[h]
  \\centering
  \\begin{tabular}{ccc}
    \\toprule
    Fadenlänge $l$ [m] & Periodendauer $T$ [s] & $g$ [m/s$^2$] \\\\
    \\midrule
    0,500 $\\pm$ 0,002 & 1,421 $\\pm$ 0,008 & 9,78 $\\pm$ 0,12 \\\\
    0,750 $\\pm$ 0,002 & 1,739 $\\pm$ 0,008 & 9,79 $\\pm$ 0,09 \\\\
    1,000 $\\pm$ 0,002 & 2,008 $\\pm$ 0,008 & 9,79 $\\pm$ 0,08 \\\\
    \\bottomrule
  \\end{tabular}
\\end{table}`;

const LITERATUR_BIB = `@book{demtroeder2018,
  author    = {Wolfgang Demtröder},
  title     = {Experimentalphysik 1: Mechanik und Wärme},
  publisher = {Springer Spektrum},
  year      = {2018},
  edition   = {8}
}

@book{halliday2018,
  author    = {David Halliday and Robert Resnick and Jearl Walker},
  title     = {Halliday Physik},
  publisher = {Wiley-VCH},
  year      = {2018}
}`;

const BILD_PLATZHALTER = `% Bilddatei im Projektordner: bilder/pendel-skizze.pdf
% Vorschlag zum Einfügen in main.tex:
\\begin{figure}[h]
  \\centering
  \\includegraphics[width=0.65\\linewidth]{bilder/pendel-skizze.pdf}
  \\caption{Schematischer Aufbau des Fadenpendels.}
  \\label{fig:pendel}
\\end{figure}`;

const VORLAGEN_INHALT: Record<string, string> = {
  leer: `\\documentclass[11pt,a4paper]{article}
\\usepackage[ngerman]{babel}
\\usepackage{amsmath}

\\title{Neues Dokument}
\\date{\\today}

\\begin{document}
\\maketitle

\\section{Einstieg}
Hier beginnt der Fließtext. Der Schreib-Coach prüft nur normalen Text
und ignoriert LaTeX-Befehle sowie Formeln wie $E = m c^2$.

\\end{document}`,
  laborprotokoll: MAIN_TEX_STANDARD,
  uebungsabgabe: `\\documentclass[11pt,a4paper]{article}
\\usepackage[ngerman]{babel}
\\usepackage{amsmath,amsthm}

\\title{Übungsblatt 04 -- Analysis II}
\\author{Übungsgruppe 2}
\\date{12. Dezember 2026}

\\begin{document}
\\maketitle

\\section{Aufgabe 1: Partielle Ableitungen}
Wir betrachten die Funktion $f(x,y) = x^2 y + \\sin(xy)$ auf $\\mathbb{R}^2$.
Für den Gradienten ergibt sich $\\nabla f(x,y) = (2xy + y\\cos(xy), x^2 + x\\cos(xy))^T$.

\\section{Aufgabe 2: Satz von Schwarz}
Da $f$ zweimal stetig differenzierbar ist, stimmen die gemischten
Ableitungen $f_{xy}$ und $f_{yx}$ überein.

\\end{document}`,
  wissenschaftlich: `\\documentclass[12pt,a4paper]{report}
\\usepackage[ngerman]{babel}
\\usepackage{amsmath,csquotes}
\\usepackage[backend=biber]{biblatex}
\\addbibresource{literatur.bib}

\\title{Wissenschaftliche Arbeit: Spektralanalyse}
\\author{Seminar Experimentalphysik}
\\date{12. Dezember 2026}

\\begin{document}
\\maketitle

\\begin{abstract}
Diese Arbeit untersucht die Linienbreite atomarer Übergänge mithilfe
eines Gitterspektrometers und vergleicht die Ergebnisse mit der Theorie.
\\end{abstract}

\\section{Einleitung}
Optische Spektroskopie ermöglicht präzise Rückschlüsse auf
Energieniveaus in Atomen \\cite{demtroeder2018}.

\\printbibliography
\\end{document}`,
};

const AUFTRAG_PUNKTE_STANDARD: LatexAuftragPunkt[] = [
  {
    id: "p1",
    text: "Versuchsziel und Formel für die Schwingungsdauer herleiten",
    erledigt: true,
    hinweis: "Formel (1) vorhanden",
  },
  {
    id: "p2",
    text: "Messdaten vollständig mit Messunsicherheiten angeben",
    erledigt: true,
    hinweis: "3 Messreihen in messdaten.tex",
  },
  {
    id: "p3",
    text: "Systematische Fehlerquellen in der Diskussion bewerten",
    erledigt: false,
    hinweis: "Rechtschreibung in Zeile 39 noch offen",
  },
  {
    id: "p4",
    text: "Mindestens zwei Fachquellen sauber zitieren",
    erledigt: true,
    hinweis: "demtroeder2018, halliday2018",
  },
];

const UEBEN_WOERTER_STANDARD: LatexUebWort[] = [
  { wort: "Stopuhr", richtig: "Stoppuhr", anzahl: 2 },
  { wort: "Reibungsverlußte", richtig: "Reibungsverluste", anzahl: 1 },
];

const BEKANNT_FEHLER_WOERTER: ReadonlyArray<{ falsch: string; richtig: string; frage: string }> = [
  {
    falsch: "Stopuhr",
    richtig: "Stoppuhr",
    frage: "Rechtschreibung im Fließtext: „Stopuhr“ (Doppel-p bei Stoppuhr).",
  },
  {
    falsch: "Reibungsverlußte",
    richtig: "Reibungsverluste",
    frage: "Rechtschreibung im Fließtext: „Reibungsverlußte“ mit einfachem s.",
  },
];

/** Extracts plain prose word counts and demo Coach marks without touching LaTeX commands/math. */
function analysiereLatexFuerCoach(
  text: string,
  eigeneWoerter: ReadonlySet<string>,
  mitUeberdenken: boolean,
): { zaehlung: SchreibZaehlung; marken: SchreibMarken } {
  const bereinigt = text
    .replace(/%[^\n]*/g, " ")
    .replace(/\\begin\{equation\}[\s\S]*?\\end\{equation\}/g, " ")
    .replace(/\$[^$\n]*\$/g, " ")
    .replace(/\\[a-zA-Z@]+(\[[^\]]*\])?(\{[^}]*\})?/g, " ");

  const woerter = bereinigt
    .split(/\s+/)
    .map((w) => w.replace(/[^a-zA-ZäöüÄÖÜß-]/g, ""))
    .filter((w) => w.length > 1);

  const zaehlung: SchreibZaehlung = {
    words: woerter.length + 14, // includes bibliography lines
    without_references: woerter.length,
  };

  const markenListe: SchreibMarke[] = [];
  for (const eintrag of BEKANNT_FEHLER_WOERTER) {
    if (eigeneWoerter.has(eintrag.falsch)) continue;
    let index = text.indexOf(eintrag.falsch);
    while (index !== -1) {
      markenListe.push({
        start: index,
        end: index + eintrag.falsch.length,
        word: eintrag.falsch,
        art: "wort",
        frage: eintrag.frage,
        right: eintrag.richtig,
      });
      index = text.indexOf(eintrag.falsch, index + eintrag.falsch.length);
    }
  }

  if (mitUeberdenken) {
    const stelle = text.indexOf("leichte Abweichung");
    if (stelle !== -1) {
      markenListe.push({
        start: stelle,
        end: stelle + "leichte Abweichung".length,
        word: "leichte Abweichung",
        art: "anmerkung",
        frage: "Überdenken: Nenne hier noch die konkrete prozentuale Abweichung zum Literaturwert (9,81 m/s²).",
        right: "",
      });
    }
  }

  markenListe.sort((a, b) => a.start - b.start);

  return {
    zaehlung,
    marken: {
      marken: markenListe,
      wortliste: true,
      fehler: null,
    },
  };
}

/** Extracts \section / \subsection headings across project .tex files. */
function extrahiereGliederung(dateiInhalte: Record<string, string>): LatexGliederungPunkt[] {
  const punkte: LatexGliederungPunkt[] = [];
  let seite = 1;
  const reihenfolge = Object.keys(dateiInhalte).filter((p) => p.endsWith(".tex"));

  for (const pfad of reihenfolge) {
    const zeilen = dateiInhalte[pfad].split("\n");
    zeilen.forEach((z, idx) => {
      const m = z.match(/\\(sub)?(sub)?section\{([^}]+)\}/);
      if (!m) return;
      const ebene = (m[2] ? 3 : m[1] ? 2 : 1) as 1 | 2 | 3;
      if (punkte.length >= 3) seite = 2;
      punkte.push({
        id: `${pfad}-${idx + 1}`,
        ebene,
        titel: m[3],
        datei: pfad,
        zeile: idx + 1,
        seite,
      });
    });
  }
  return punkte;
}

/** Checks LaTeX source for unclosed braces to produce realistic live syntax errors. */
function pruefeSyntax(datei: string, text: string): LatexFehler[] {
  const fehler: LatexFehler[] = [];
  const zeilen = text.split("\n");
  zeilen.forEach((z, idx) => {
    const ohneKommentar = z.replace(/%.*$/, "");
    const auf = (ohneKommentar.match(/\{/g) ?? []).length;
    const zu = (ohneKommentar.match(/\}/g) ?? []).length;
    if (auf > zu) {
      fehler.push({
        id: `syn-${datei}-${idx + 1}`,
        schwere: "fehler",
        datei,
        zeile: idx + 1,
        meldung: `Fehlende schließende Klammer „}“ in Zeile ${idx + 1} (erwartet nach Ausdruck).`,
        kontext: z.trim(),
      });
    }
  });
  return fehler;
}

/** Builds structured preview pages from the current LaTeX project for SyncTeX simulation. */
function bauePdfVorschau(projektName: string, mainText: string): LatexPdfSeite[] {
  const hatStoppuhrKorrigiert = !mainText.includes("Stopuhr");
  const titelTreffer = mainText.match(/\\title\{([^}]+)\}/);
  const autorTreffer = mainText.match(/\\author\{([^}]+)\}/);

  return [
    {
      nummer: 1,
      bloecke: [
        {
          id: "pdf-titel",
          art: "titel",
          text: titelTreffer?.[1] ?? projektName,
          untertitel: `${autorTreffer?.[1] ?? "Praktikumsgruppe B4"} · 12. Dezember 2026`,
          datei: "main.tex",
          zeileVon: 7,
          zeileBis: 9,
        },
        {
          id: "pdf-sec-1",
          art: "ueberschrift",
          text: "1. Einleitung",
          datei: "main.tex",
          zeileVon: 14,
          zeileBis: 14,
        },
        {
          id: "pdf-p-1",
          art: "absatz",
          text: "Ziel dieses Versuchs ist die Bestimmung der lokalen Erdbeschleunigung g mithilfe eines mathematischen Fadenpendels. Besonderes Augenmerk liegt auf einer sauberen Fehlerfortpflanzung nach [Demtröder 2018].",
          datei: "main.tex",
          zeileVon: 15,
          zeileBis: 17,
        },
        {
          id: "pdf-sec-2",
          art: "ueberschrift",
          text: "2. Theoretische Grundlagen",
          datei: "main.tex",
          zeileVon: 19,
          zeileBis: 19,
        },
        {
          id: "pdf-eq-1",
          art: "formel",
          text: "T = 2π · √(l / g)   ⇒   g = 4π² · l / T²",
          untertitel: "(1)",
          datei: "main.tex",
          zeileVon: 22,
          zeileBis: 25,
        },
        {
          id: "pdf-sec-3",
          art: "ueberschrift",
          text: "3. Versuchsaufbau und Durchführung",
          datei: "main.tex",
          zeileVon: 29,
          zeileBis: 29,
        },
        {
          id: "pdf-p-3",
          art: "absatz",
          text: `Eine Stahlkugel wurde an einem dünnen Faden befestigt. Zur Messung der Periodendauer wurden jeweils zehn Schwingungen mit einer digitalen ${hatStoppuhrKorrigiert ? "Stoppuhr" : "Stopuhr"} gemessen und anschließend gemittelt [Halliday 2018].`,
          datei: "main.tex",
          zeileVon: 30,
          zeileBis: 32,
        },
      ],
    },
    {
      nummer: 2,
      bloecke: [
        {
          id: "pdf-sec-4",
          art: "ueberschrift",
          text: "4. Messwerte und Auswertung",
          datei: "main.tex",
          zeileVon: 34,
          zeileBis: 35,
        },
        {
          id: "pdf-tab-1",
          art: "tabelle",
          text: "Messreihe Fadenlänge und Periodendauer",
          untertitel: "Tabelle 1: Gemessene Periodendauer T und berechnete Erdbeschleunigung g (aus messdaten.tex)",
          datei: "messdaten.tex",
          zeileVon: 3,
          zeileBis: 13,
          tabellenZeilen: [
            ["Fadenlänge l [m]", "Periodendauer T [s]", "g [m/s²]"],
            ["0,500 ± 0,002", "1,421 ± 0,008", "9,78 ± 0,12"],
            ["0,750 ± 0,002", "1,739 ± 0,008", "9,79 ± 0,09"],
            ["1,000 ± 0,002", "2,008 ± 0,008", "9,79 ± 0,08"],
          ],
        },
        {
          id: "pdf-sec-5",
          art: "ueberschrift",
          text: "5. Diskussion",
          datei: "main.tex",
          zeileVon: 37,
          zeileBis: 37,
        },
        {
          id: "pdf-p-5",
          art: "absatz",
          text: "Der bestimmte Wert stimmt innerhalb der Fehlergrenzen mit dem Literaturwert überein. Geringe Reibungsverluste an der Aufhängung und die endliche Auslenkung erklären die leichte Abweichung.",
          datei: "main.tex",
          zeileVon: 38,
          zeileBis: 40,
        },
        {
          id: "pdf-lit",
          art: "literatur",
          text: "Literatur: [1] W. Demtröder, Experimentalphysik 1, Springer Spektrum (2018). [2] D. Halliday, R. Resnick, J. Walker, Halliday Physik, Wiley-VCH (2018).",
          datei: "literatur.bib",
          zeileVon: 1,
          zeileBis: 13,
        },
      ],
    },
  ];
}

const STANDARD_WARNUNG: LatexFehler = {
  id: "warn-overfull",
  schwere: "warnung",
  datei: "messdaten.tex",
  zeile: 8,
  meldung: "Overfull \\hbox (2.4pt zu breit) in Tabellenzelle.",
};

/**
 * Clickable v0.9 prototype walkthrough for Feature 1 (Overleaf clone + Schreib-Coach).
 * Holds all mock state, D12 state toggles, and simulated compiler/SyncTeX interactions.
 */
export function V09LatexSpiel({
  onSchliessen,
  startReiter,
  startZustand,
}: {
  onSchliessen: () => void;
  startReiter?: SpielReiter;
  startZustand?: SpielZustand;
}) {
  const [reiter, setReiter] = useState<SpielReiter>(startReiter ?? "arbeitsflaeche");
  const [zustand, setZustand] = useState<SpielZustand>(startZustand ?? "normal");
  const [fehlerVariante, setFehlerVariante] = useState<FehlerVariante>("syntax");

  useEffect(() => {
    if (startReiter) setReiter(startReiter);
  }, [startReiter]);

  useEffect(() => {
    if (startZustand) setZustand(startZustand);
  }, [startZustand]);

  const [projekt, setProjekt] = useState<LatexProjekt>({
    id: "protokoll-pendel",
    name: "Laborprotokoll Fadenpendel",
    ordner: "Physik/Praktikum-1",
    hauptdatei: "main.tex",
    vorlageId: "laborprotokoll",
    zuletztKompiliert: "10:28",
    dauerSek: 0.7,
  });

  const [dateien, setDateien] = useState<LatexDatei[]>([
    { pfad: "main.tex", name: "main.tex", art: "tex", istHauptdatei: true },
    { pfad: "messdaten.tex", name: "messdaten.tex", art: "tex" },
    { pfad: "literatur.bib", name: "literatur.bib", art: "bib" },
    { pfad: "bilder/pendel-skizze.pdf", name: "pendel-skizze.pdf", ordner: "bilder", art: "bild" },
  ]);

  const [dateiInhalte, setDateiInhalte] = useState<Record<string, string>>({
    "main.tex": MAIN_TEX_STANDARD,
    "messdaten.tex": MESSDATEN_TEX,
    "literatur.bib": LITERATUR_BIB,
    "bilder/pendel-skizze.pdf": BILD_PLATZHALTER,
  });

  const [aktiveDatei, setAktiveDatei] = useState("main.tex");
  const [autoBuild, setAutoBuild] = useState(false);
  const [kompilierStand, setKompilierStand] = useState<KompilierStand>("ok");
  const [fehlerListe, setFehlerListe] = useState<LatexFehler[]>([STANDARD_WARNUNG]);
  const [rohLog, setRohLog] = useState(
    "Running Tectonic 0.15.0 (XeTeX engine) ...\nCompiling main.tex -> .lern/tex-build/protokoll-pendel/main.pdf\nSyncTeX written to main.synctex.gz\nOverfull \\hbox (2.4pt too wide) in messdaten.tex line 8\nBuild finished in 0.7 s (0 errors, 1 warning).",
  );
  const [pdfSeiten, setPdfSeiten] = useState<LatexPdfSeite[]>(() =>
    bauePdfVorschau("Laborprotokoll Fadenpendel", MAIN_TEX_STANDARD),
  );

  // Coach state
  const [coachStufe, setCoachStufe] = useState<Stufe>("woerter");
  const [coachRand, setCoachRand] = useState<Rand>(null);
  const [eigeneWoerter, setEigeneWoerter] = useState<Set<string>>(() => new Set());
  const [aktiveMarkeIndex, setAktiveMarkeIndex] = useState<number | null>(null);
  const [ueberStand, setUeberStand] = useState<UeberStand | null>(null);

  // Navigation & feedback state
  const [hervorgehobeneZeile, setHervorgehobeneZeile] = useState<number | null>(null);
  const [hervorgehobenerPdfBlockId, setHervorgehobenerPdfBlockId] = useState<string | null>(null);
  const [statusHinweis, setStatusHinweis] = useState<string | null>(null);
  const [eigeneVorlagen, setEigeneVorlagen] = useState<LatexVorlage[]>([]);

  const kompilierTimerRef = useRef<number | null>(null);
  const autoBuildTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (kompilierTimerRef.current) window.clearTimeout(kompilierTimerRef.current);
      if (autoBuildTimerRef.current) window.clearTimeout(autoBuildTimerRef.current);
    };
  }, []);

  const aktiverText = dateiInhalte[aktiveDatei] ?? "";
  const gliederung = useMemo(() => extrahiereGliederung(dateiInhalte), [dateiInhalte]);

  const { zaehlung, marken } = useMemo(
    () =>
      analysiereLatexFuerCoach(
        dateiInhalte["main.tex"] ?? "",
        eigeneWoerter,
        Boolean(ueberStand && ueberStand.anmerkungen > 0),
      ),
    [dateiInhalte, eigeneWoerter, ueberStand],
  );

  const zeigeHinweis = useCallback((nachricht: string) => {
    setStatusHinweis(nachricht);
  }, []);

  const starteKompilieren = useCallback(
    (aktuellInhalte?: Record<string, string>) => {
      if (kompilierTimerRef.current) window.clearTimeout(kompilierTimerRef.current);
      const inhalte = aktuellInhalte ?? dateiInhalte;
      setKompilierStand("laeuft");
      setZustand("normal");
      zeigeHinweis(`Kompiliert ${projekt.hauptdatei} …`);

      kompilierTimerRef.current = window.setTimeout(() => {
        const hauptInhalt = inhalte[projekt.hauptdatei] ?? "";
        const syntaxFehler = pruefeSyntax(projekt.hauptdatei, hauptInhalt);

        if (syntaxFehler.length > 0) {
          setKompilierStand("fehler");
          setFehlerListe([...syntaxFehler, STANDARD_WARNUNG]);
          setRohLog(
            `Running Tectonic 0.15.0 ...\n! Missing } inserted.\n<inserted text> }\nl.${syntaxFehler[0].zeile} ${syntaxFehler[0].kontext ?? ""}\nBuild failed (${syntaxFehler.length} error(s)). Previous PDF kept.`,
          );
          setProjekt((p) => ({ ...p, veraltet: true }));
          zeigeHinweis(`Kompilieren fehlgeschlagen: ${syntaxFehler.length} Syntaxfehler in ${projekt.hauptdatei}.`);
          return;
        }

        const neueSeiten = bauePdfVorschau(projekt.name, hauptInhalt);
        setPdfSeiten(neueSeiten);
        setKompilierStand("ok");
        setFehlerListe([STANDARD_WARNUNG]);
        setProjekt((p) => ({ ...p, dauerSek: 0.6, veraltet: false }));
        setRohLog(
          `Running Tectonic 0.15.0 ...\nCompiling ${projekt.hauptdatei} -> .lern/tex-build/${projekt.id}/main.pdf\nSyncTeX updated.\nBuild finished in 0.6 s (0 errors, 1 warning).`,
        );
        zeigeHinweis(`PDF aktualisiert (0,6 s) — Scroll-Position erhalten.`);
      }, 650);
    },
    [dateiInhalte, projekt.hauptdatei, projekt.id, projekt.name, zeigeHinweis],
  );

  function wechselZustand(neu: SpielZustand) {
    setZustand(neu);
    setHervorgehobeneZeile(null);
    setHervorgehobenerPdfBlockId(null);

    if (neu === "normal") {
      setDateiInhalte((alt) => ({
        ...alt,
        "main.tex": alt["main.tex"].replace("\\sqrt{\\frac{l}{g}", "\\sqrt{\\frac{l}{g}}"),
      }));
      setKompilierStand("ok");
      setFehlerListe([STANDARD_WARNUNG]);
      zeigeHinweis("Normal-Zustand: LaTeX-Projekt geladen und synchron.");
    } else if (neu === "laden") {
      setKompilierStand("laeuft");
      zeigeHinweis("Lade-Zustand (D12): Compiler läuft, vorheriges PDF bleibt sichtbar.");
    } else if (neu === "fehler") {
      anwendeFehlerVariante(fehlerVariante);
    } else if (neu === "leer") {
      setStatusHinweis(null);
    }
  }

  function anwendeFehlerVariante(variante: FehlerVariante) {
    setFehlerVariante(variante);
    if (variante === "syntax") {
      // Introduce a realistic missing closing brace on line 23 of main.tex
      setDateiInhalte((alt) => {
        const kaputt = alt["main.tex"].includes("\\sqrt{\\frac{l}{g}}")
          ? alt["main.tex"].replace("\\sqrt{\\frac{l}{g}}", "\\sqrt{\\frac{l}{g}")
          : alt["main.tex"];
        return { ...alt, "main.tex": kaputt };
      });
      setAktiveDatei("main.tex");
      setKompilierStand("fehler");
      setFehlerListe([
        {
          id: "syn-main-23",
          schwere: "fehler",
          datei: "main.tex",
          zeile: 23,
          meldung: "Missing } inserted — schließende Klammer in \\sqrt{\\frac{l}{g} fehlt.",
          kontext: "  T = 2\\pi \\sqrt{\\frac{l}{g}",
        },
        STANDARD_WARNUNG,
      ]);
      setRohLog(
        "Running Tectonic 0.15.0 ...\n! Missing } inserted.\n<inserted text> }\nl.23   T = 2\\pi \\sqrt{\\frac{l}{g}\n? Emergency stop.\nPrevious PDF stays visible (marked as outdated).",
      );
      zeigeHinweis("Fehlerfall A (Syntaxfehler): Altes PDF bleibt mit Hinweis „Stand veraltet“ stehen.");
    } else {
      setKompilierStand("fehler");
      setFehlerListe([]);
      zeigeHinweis("Fehlerfall B: Kein LaTeX-Compiler gefunden — 1-Klick-Ausweg im PDF-Bereich.");
    }
  }

  function handleTextAendern(neuerText: string) {
    const aktualisiert = { ...dateiInhalte, [aktiveDatei]: neuerText };
    setDateiInhalte(aktualisiert);

    if (autoBuild && zustand !== "fehler") {
      if (autoBuildTimerRef.current) window.clearTimeout(autoBuildTimerRef.current);
      autoBuildTimerRef.current = window.setTimeout(() => {
        starteKompilieren(aktualisiert);
      }, 1500);
    }
  }

  function handleVorwaertsSprung(zeile: number) {
    const alleBloecke = pdfSeiten.flatMap((s) => s.bloecke);
    const treffer =
      alleBloecke.find(
        (b) => b.datei === aktiveDatei && zeile >= b.zeileVon && zeile <= b.zeileBis,
      ) ??
      alleBloecke.find((b) => b.datei === aktiveDatei && b.zeileVon >= zeile) ??
      alleBloecke[0];

    if (treffer) {
      setHervorgehobenerPdfBlockId(treffer.id);
      zeigeHinweis(`SyncTeX Vorwärts-Sprung: ${aktiveDatei} Zeile ${zeile} → PDF-Block „${treffer.text.slice(0, 36)}“.`);
    }
  }

  function handleRueckwaertsSprung(datei: string, zeile: number) {
    setAktiveDatei(datei);
    setHervorgehobeneZeile(zeile);
    zeigeHinweis(`SyncTeX Rückwärts-Sprung: PDF → ${datei}, Zeile ${zeile}.`);
  }

  function handleCoachSpringen() {
    if (marken.marken.length === 0) return;
    setAktiveDatei("main.tex");
    const naechster =
      aktiveMarkeIndex == null ? 0 : (aktiveMarkeIndex + 1) % marken.marken.length;
    setAktiveMarkeIndex(naechster);
    const ziel = marken.marken[naechster];
    const zeilenBisStart = (dateiInhalte["main.tex"] ?? "").slice(0, ziel.start).split("\n").length;
    setHervorgehobeneZeile(zeilenBisStart);
    zeigeHinweis(`Schreib-Coach: Sprung zu „${ziel.word}“ in Zeile ${zeilenBisStart}.`);
  }

  function handleMarkeKorrigieren(index: number) {
    const m = marken.marken[index];
    if (!m || !m.right) return;
    const alt = dateiInhalte["main.tex"] ?? "";
    const neu = alt.slice(0, m.start) + m.right + alt.slice(m.end);
    const aktualisiert = { ...dateiInhalte, "main.tex": neu };
    setDateiInhalte(aktualisiert);
    setAktiveMarkeIndex(null);
    zeigeHinweis(`„${m.word}“ durch „${m.right}“ ersetzt.`);
    if (autoBuild) starteKompilieren(aktualisiert);
  }

  function handleWortStimmt() {
    if (aktiveMarkeIndex == null) return;
    const m = marken.marken[aktiveMarkeIndex];
    if (!m) return;
    setEigeneWoerter((alt) => {
      const neu = new Set(alt);
      neu.add(m.word);
      return neu;
    });
    setAktiveMarkeIndex(null);
    zeigeHinweis(`„${m.word}“ zu den eigenen Wörtern hinzugefügt.`);
  }

  function handleUeberdenken() {
    setUeberStand({ laeuft: true, anmerkungen: 0, vorschlaege: 0, fehler: null });
    window.setTimeout(() => {
      setUeberStand({ laeuft: false, anmerkungen: 1, vorschlaege: 0, fehler: null });
      zeigeHinweis("Überdenken abgeschlossen: 1 inhaltliche Anmerkung im Abschnitt Diskussion.");
    }, 550);
  }

  function handleProjektErstellen(eingabe: LatexNeuEingabe) {
    const vorlageText =
      VORLAGEN_INHALT[eingabe.vorlageId] ??
      eigeneVorlagen.find((v) => v.id === eingabe.vorlageId)?.inhaltBeispiel ??
      VORLAGEN_INHALT.leer;

    const neuesProjekt: LatexProjekt = {
      id: `proj-${Date.now()}`,
      name: eingabe.name,
      ordner: eingabe.zielordner,
      hauptdatei: "main.tex",
      vorlageId: eingabe.vorlageId,
      dauerSek: 0.5,
    };

    const hatMessdaten = eingabe.vorlageId === "laborprotokoll";
    const neueDateien: LatexDatei[] = [
      { pfad: "main.tex", name: "main.tex", art: "tex", istHauptdatei: true },
      ...(hatMessdaten ? [{ pfad: "messdaten.tex", name: "messdaten.tex", art: "tex" as const }] : []),
      { pfad: "literatur.bib", name: "literatur.bib", art: "bib" },
      { pfad: "bilder/pendel-skizze.pdf", name: "pendel-skizze.pdf", ordner: "bilder", art: "bild" },
    ];

    const neueInhalte: Record<string, string> = {
      "main.tex": vorlageText,
      ...(hatMessdaten ? { "messdaten.tex": MESSDATEN_TEX } : {}),
      "literatur.bib": LITERATUR_BIB,
      "bilder/pendel-skizze.pdf": BILD_PLATZHALTER,
    };

    setProjekt(neuesProjekt);
    setDateien(neueDateien);
    setDateiInhalte(neueInhalte);
    setAktiveDatei("main.tex");
    setPdfSeiten(bauePdfVorschau(eingabe.name, vorlageText));
    setKompilierStand("ok");
    setFehlerListe([]);
    setZustand("normal");
    setReiter("arbeitsflaeche");
    zeigeHinweis(`Projekt „${eingabe.name}“ in ${eingabe.zielordner} angelegt.`);
  }

  function handleAlsVorlageSpeichern(vorlageTitel: string) {
    const id: LatexVorlageId = `eigen-${Date.now()}`;
    const neueVorlage: LatexVorlage = {
      id,
      titel: vorlageTitel,
      kurz: `Gespeichert aus „${projekt.name}“ (${dateien.length} Dateien).`,
      dateien: dateien.map((d) => d.pfad),
      istEigen: true,
      inhaltBeispiel: dateiInhalte[projekt.hauptdatei] ?? MAIN_TEX_STANDARD,
    };
    setEigeneVorlagen((alt) => [...alt, neueVorlage]);
  }

  const effektiverStand: KompilierStand =
    zustand === "laden" ? "laeuft" : zustand === "fehler" ? "fehler" : kompilierStand;
  const compilerFehlt = zustand === "fehler" && fehlerVariante === "compiler";
  const aktiverWortHinweis =
    aktiveMarkeIndex != null ? (marken.marken[aktiveMarkeIndex]?.word ?? null) : null;

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100%",
        minHeight: 0,
        background: "var(--paper)",
      }}
      data-testid="v09-latex-spiel"
    >
      {/* Calm dev walkthrough top bar */}
      <div
        style={{
          flex: "none",
          display: "flex",
          flexWrap: "wrap",
          alignItems: "center",
          justifyContent: "space-between",
          gap: "var(--s2) var(--s4)",
          padding: "var(--s2) var(--s4)",
          borderBottom: "1px solid var(--rule)",
          background: "var(--sheet)",
        }}
      >
        <div className="zeile">
          <strong>Overleaf-Klon &amp; Schreib-Coach</strong>
          <div className="reiter" role="tablist" aria-label="Prototyp-Ansicht" style={{ borderBottom: 0 }}>
            <button
              type="button"
              role="tab"
              aria-selected={reiter === "arbeitsflaeche"}
              onClick={() => setReiter("arbeitsflaeche")}
            >
              Arbeitsfläche
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={reiter === "neu"}
              onClick={() => setReiter("neu")}
            >
              Neues Projekt
            </button>
          </div>
        </div>

        <div className="zeile">
          {reiter === "arbeitsflaeche" && (
            <>
              <div className="auswahl" role="group" aria-label="Zustand nach D12">
                {(
                  [
                    ["normal", "Normal"],
                    ["leer", "Leer"],
                    ["laden", "Laden"],
                    ["fehler", "Fehler"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={zustand === id}
                    onClick={() => wechselZustand(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {zustand === "fehler" && (
                <div className="auswahl" role="group" aria-label="Fehlerfall wählen">
                  <button
                    type="button"
                    aria-pressed={fehlerVariante === "syntax"}
                    onClick={() => anwendeFehlerVariante("syntax")}
                  >
                    Syntaxfehler
                  </button>
                  <button
                    type="button"
                    aria-pressed={fehlerVariante === "compiler"}
                    onClick={() => anwendeFehlerVariante("compiler")}
                  >
                    Kein Compiler
                  </button>
                </div>
              )}
            </>
          )}

          <button type="button" className="mit-symbol" onClick={onSchliessen}>
            <SymbolBild name="schliessen" groesse={15} />
            Schließen
          </button>
        </div>
      </div>

      {/* Main prototype body */}
      <div style={{ flex: 1, minHeight: 0, overflow: reiter === "neu" ? "auto" : "hidden" }}>
        {reiter === "arbeitsflaeche" ? (
          <LatexArbeitsflaeche
            projekt={zustand === "leer" ? null : projekt}
            dateien={dateien}
            aktiveDatei={aktiveDatei}
            onDateiWaehlen={(pfad) => {
              setAktiveDatei(pfad);
              setHervorgehobeneZeile(null);
            }}
            onHauptdateiAendern={(pfad) => {
              setProjekt((p) => ({ ...p, hauptdatei: pfad }));
              zeigeHinweis(`Hauptdatei auf ${pfad} umgestellt.`);
            }}
            onBildHinzufuegen={() => {
              const neuPfad = `bilder/messkurve-${dateien.length}.png`;
              setDateien((alt) => [
                ...alt,
                { pfad: neuPfad, name: neuPfad.split("/")[1], ordner: "bilder", art: "bild" },
              ]);
              setDateiInhalte((alt) => ({
                ...alt,
                [neuPfad]: `% Bild hinzugefügt: ${neuPfad}\n\\includegraphics[width=0.7\\linewidth]{${neuPfad}}`,
              }));
              zeigeHinweis(`Bild „${neuPfad}“ hinzugefügt (\\includegraphics-Snippet bereit).`);
            }}
            gliederung={gliederung}
            aktiverText={aktiverText}
            onTextAendern={handleTextAendern}
            pdfBytes={null}
            pdfVorschauSeiten={pdfSeiten}
            kompilierStand={effektiverStand}
            compilerFehlt={compilerFehlt}
            fehlerListe={fehlerListe}
            rohLog={rohLog}
            autoBuild={autoBuild}
            onAutoBuildWechsel={(an) => {
              setAutoBuild(an);
              zeigeHinweis(
                an
                  ? "Auto-Build aktiv: Kompiliert automatisch nach 1,5 s Tipp-Pause."
                  : "Auto-Build aus: Kompilieren per Strg+S oder Knopfdruck.",
              );
            }}
            coachProps={{
              stufe: coachStufe,
              onStufe: (s) => {
                setCoachStufe(s);
                if (s === "aus") setAktiveMarkeIndex(null);
              },
              zaehlung,
              marken,
              rand: coachRand,
              onRand: (r) => setCoachRand((alt) => (alt === r ? null : r)),
              verlangt: "250 bis 600 Wörter",
              uebenAnzahl: UEBEN_WOERTER_STANDARD.length,
              ueber: ueberStand,
              onUeberdenken: handleUeberdenken,
              wort: aktiverWortHinweis,
              onWortStimmt: handleWortStimmt,
              onSpringe: handleCoachSpringen,
              auftragTitel: "Auftrag: Laborprotokoll",
              auftragPunkte: AUFTRAG_PUNKTE_STANDARD,
              uebenWoerter: UEBEN_WOERTER_STANDARD,
              aktiveMarkeIndex,
              onMarkeKorrigieren: handleMarkeKorrigieren,
            }}
            onKompilieren={() => starteKompilieren()}
            onVorwaertsSprung={handleVorwaertsSprung}
            onRueckwaertsSprung={handleRueckwaertsSprung}
            onExportPdf={() =>
              zeigeHinweis(`PDF „${projekt.name}.pdf“ für den Export vorbereitet (System-Speicherdialog).`)
            }
            onFehlerAnTutor={(f) =>
              zeigeHinweis(
                `Fehler aus ${f.datei}:${f.zeile} samt 10 Zeilen Kontext an den Tutor übergeben (Quelltext bleibt unverändert).`,
              )
            }
            onNeuesProjekt={() => setReiter("neu")}
            onTectonicInstallieren={() => {
              zeigeHinweis("Tectonic 0.15.0 heruntergeladen und geprüft (SHA-256 OK). Kompiliere …");
              wechselZustand("normal");
              starteKompilieren();
            }}
            onSystemTexKonfigurieren={() =>
              zeigeHinweis("Öffnet Einstellungen › Lernen & Schreiben › LaTeX & Compiler.")
            }
            onZitatEinfuegen={() => {
              const aktuell = dateiInhalte[aktiveDatei] ?? "";
              handleTextAendern(`${aktuell}\n\\cite{demtroeder2018}`);
              zeigeHinweis("Zitat \\cite{demtroeder2018} aus literatur.bib eingefügt.");
            }}
            hervorgehobeneZeile={hervorgehobeneZeile}
            hervorgehobenerPdfBlockId={hervorgehobenerPdfBlockId}
            statusHinweis={statusHinweis}
          />
        ) : (
          <div style={{ padding: "var(--s4)", scrollbarGutter: "stable" }}>
            <LatexNeuDialog
              eingebettet
              eigeneVorlagen={eigeneVorlagen}
              standardOrdner={projekt.ordner}
              aktuellesProjektName={projekt.name}
              onErstellen={handleProjektErstellen}
              onAlsVorlageSpeichern={handleAlsVorlageSpeichern}
              onAbbrechen={() => setReiter("arbeitsflaeche")}
            />
            <p className="klein gedaempft" style={{ textAlign: "center", marginTop: "var(--s2)" }}>
              {STANDARD_LATEX_VORLAGEN.length} Standard-Vorlagen + {eigeneVorlagen.length} eigene{" "}
              {eigeneVorlagen.length === 1 ? "Vorlage" : "Vorlagen"} verfügbar.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
