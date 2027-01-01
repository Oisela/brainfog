import type { AppSprache } from "../einstellungen/appSprache";

export type BeispielDurchlaufId = "lektion" | "uebung";

export type BeispielInteraktion =
  | { art: "keine" }
  | {
      art: "photonenzahl";
      min: number;
      max: number;
      start: number;
      formel: string;
    }
  | {
      art: "denkfrage";
      frage: string;
      optionen: readonly {
        id: string;
        text: string;
        korrekt: boolean;
        feedback: string;
      }[];
    }
  | {
      art: "nebenErklaerung";
      knopfText: string;
      herleitung: string;
    }
  | {
      art: "notizfeld";
      platzhalter: string;
      hinweis: string;
    }
  | {
      art: "aufdecken";
      teile: readonly {
        id: string;
        titel: string;
        aufgabe: string;
        loesung: string;
      }[];
    }
  | {
      art: "hinweisStufen";
      stufen: readonly {
        id: string;
        titel: string;
        text: string;
      }[];
    }
  | {
      art: "tutorDialog";
      einleitung: string;
      fragen: readonly {
        id: string;
        frage: string;
        antwort: string;
      }[];
    };

export interface BeispielSchritt {
  id: string;
  titel: string;
  inhalt: string;
  /** Calm explanation of how this step is meant to work in the app. */
  soGedachtDe: string;
  soGedachtEn: string;
  interaktion: BeispielInteraktion;
}

export interface BeispielDurchlauf {
  id: BeispielDurchlaufId;
  titel: string;
  untertitel: string;
  schritte: readonly BeispielSchritt[];
}

export interface G2Auswertung {
  n: number;
  g2: number;
  bruch: string;
  subPoisson: boolean;
}

/** Exact second-order coherence at zero delay for a Fock state |n>: g^(2)(0) = 1 - 1/n. */
export function berechneG2Null(n: number): G2Auswertung {
  const geklemmt = Math.max(1, Math.min(8, Math.round(n)));
  const g2 = 1 - 1 / geklemmt;
  const bruch = geklemmt === 1 ? "0" : `${geklemmt - 1}/${geklemmt}`;
  return {
    n: geklemmt,
    g2,
    bruch,
    subPoisson: g2 < 1,
  };
}

/** Returns the localized text of `soGedachtDe` / `soGedachtEn` for a step. */
export function soGedachtText(schritt: BeispielSchritt, sprache: AppSprache): string {
  return sprache === "en" ? schritt.soGedachtEn : schritt.soGedachtDe;
}

const LEKTION_DE: BeispielDurchlauf = {
  id: "lektion",
  titel: "Lektion-Tutorial: Quantenoptik",
  untertitel: "Fock-Zustand vs. klassische Grenze ($g^{(2)}(0) = 1 - 1/n$)",
  schritte: [
    {
      id: "lektion-einstieg",
      titel: "1. Einstieg & Lernziel",
      inhalt: [
        "In einer Brainfog-Lektion arbeitest du ein Uni-Thema Schritt für Schritt durch — nicht als Textwand, sondern in kleinen, überprüfbaren Kacheln.",
        "",
        "**Lernziel dieses Beispiels:** Du verstehst, warum klassische Lichtfelder immer $g^{(2)}(0) \\ge 1$ erfüllen, während ein Fock-Zustand $|n\\rangle$ diese Grenze mit",
        "",
        "$$g^{(2)}(0) = 1 - \\frac{1}{n} < 1$$",
        "",
        "für jede endliche Photonenzahl $n \\ge 1$ verletzt (**Antibunching / Sub-Poisson-Statistik**).",
      ].join("\n"),
      soGedachtDe:
        "Jede Lektion startet mit einem klaren Ziel in zwei Sätzen, damit du vor der ersten Formel weißt, worauf du achtest.",
      soGedachtEn:
        "Every lesson opens with a concise goal so you know what to watch for before the first formula.",
      interaktion: { art: "keine" },
    },
    {
      id: "lektion-kachel",
      titel: "2. Kachel mit schrittweisem Aufbau & Regler",
      inhalt: [
        "Für eine einzelne Mode im Fock-Zustand $|n\\rangle$ zählt der Zähler von $g^{(2)}(0)$ Photonenpaare, der Nenner das Quadrat der mittleren Photonenzahl:",
        "",
        "$$g^{(2)}(0) = \\frac{\\langle \\hat{a}^\\dagger \\hat{a}^\\dagger \\hat{a} \\hat{a} \\rangle}{\\langle \\hat{a}^\\dagger \\hat{a} \\rangle^2} = 1 - \\frac{1}{n}$$",
        "",
        "Verschiebe $n$ und beobachte, wie $g^{(2)}(0)$ gegen die klassische Grenze $1$ läuft, sie aber für endliches $n$ nie erreicht.",
      ].join("\n"),
      soGedachtDe:
        "Interaktive Regler laufen komplett lokal im Browser und machen Grenzwerte direkt spürbar, ohne KI-Aufruf.",
      soGedachtEn:
        "Interactive sliders run purely locally so you can feel limiting cases without any AI call.",
      interaktion: {
        art: "photonenzahl",
        min: 1,
        max: 8,
        start: 1,
        formel: "g^{(2)}(0) = 1 - \\frac{1}{n}",
      },
    },
    {
      id: "lektion-denkfrage",
      titel: "3. Verständnis-Denkfrage (vor der Lösung)",
      inhalt: [
        "Ein einzelnes Photon im Fock-Zustand $|1\\rangle$ trifft auf einen idealen 50:50-Strahlteiler (Hanbury-Brown-Twiss-Aufbau) mit zwei Detektoren.",
      ].join("\n"),
      soGedachtDe:
        "Erst selbst festlegen, dann prüfen: Die kurze Auswahl prüft Verständnis lokal, bevor eine Erklärung gezeigt wird.",
      soGedachtEn:
        "Commit first, then check: a quick local choice tests understanding before revealing the explanation.",
      interaktion: {
        art: "denkfrage",
        frage: "Welchen Wert von $g^{(2)}(0)$ misst der Aufbau idealerweise?",
        optionen: [
          {
            id: "null",
            text: "$g^{(2)}(0) = 0$ — keine gleichzeitigen Klicks an beiden Detektoren",
            korrekt: true,
            feedback:
              "Richtig. Ein einzelnes Photon kann nur an einem der beiden Ausgänge absorbiert werden: $\\langle \\hat{a}^\\dagger \\hat{a}^\\dagger \\hat{a} \\hat{a} \\rangle = 1 \\cdot 0 = 0$, also $g^{(2)}(0) = 0$. Klassische Wellen könnten das nicht erzeugen.",
          },
          {
            id: "eins",
            text: "$g^{(2)}(0) = 1$ — wie bei kohärentem Laserlicht",
            korrekt: false,
            feedback:
              "Nicht ganz. $g^{(2)}(0) = 1$ gilt für einen kohärenten Zustand $|\\alpha\\rangle$ (Poisson-Statistik), weil dort auch Mehrphotonen-Anteile vorkommen. Beim Fock-Zustand $|1\\rangle$ gibt es kein zweites Photon für eine Koinzidenz.",
          },
          {
            id: "zwei",
            text: "$g^{(2)}(0) = 2$ — thermisches Photonen-Bunching",
            korrekt: false,
            feedback:
              "Nicht ganz. $g^{(2)}(0) = 2$ gehört zu thermischem (chaotischem) Licht mit Super-Poisson-Statistik. Ein Fock-Zustand $|1\\rangle$ hat maximale Antibunching-Signatur: $g^{(2)}(0) = 0$.",
          },
        ],
      },
    },
    {
      id: "lektion-hakt",
      titel: "4. „Hakt etwas?“ — Neben-Erklärung auf Abruf",
      inhalt: [
        "Wenn ein Rechenschritt zu schnell geht, bleibt die Hauptseite ruhig. Die detaillierte Operator-Herleitung öffnet sich nur bei Bedarf direkt daneben.",
      ].join("\n"),
      soGedachtDe:
        "Neben-Erklärungen bleiben eingeklappt, damit Fortgeschrittene im Fluss bleiben und du bei Bedarf trotzdem jeden Schritt siehst.",
      soGedachtEn:
        "Side explanations stay collapsed so fluent readers keep moving while full derivations remain one click away.",
      interaktion: {
        art: "nebenErklaerung",
        knopfText: "Herleitung von ⟨â† â† â â⟩ = n(n − 1) anzeigen",
        herleitung: [
          "Mit $\\hat{a}|n\\rangle = \\sqrt{n}\\,|n-1\\rangle$ und $\\hat{a}^\\dagger|n\\rangle = \\sqrt{n+1}\\,|n+1\\rangle$ gilt:",
          "",
          "1. Zweimal anwenden von $\\hat{a}$:",
          "$$\\hat{a}\\hat{a}|n\\rangle = \\sqrt{n}\\,\\hat{a}|n-1\\rangle = \\sqrt{n(n-1)}\\,|n-2\\rangle$$",
          "2. Normquadrat bilden:",
          "$$\\langle n | \\hat{a}^\\dagger \\hat{a}^\\dagger \\hat{a} \\hat{a} | n \\rangle = \\|\\hat{a}\\hat{a}|n\\rangle\\|^2 = n(n-1)$$",
          "3. Durch $\\langle n|\\hat{a}^\\dagger\\hat{a}|n\\rangle^2 = n^2$ teilen:",
          "$$g^{(2)}(0) = \\frac{n(n-1)}{n^2} = 1 - \\frac{1}{n}$$",
        ].join("\n"),
      },
    },
    {
      id: "lektion-abschluss",
      titel: "5. Abschluss-Zusammenfassung",
      inhalt: [
        "**Kernaussage zum Mitnehmen:**",
        "- Klassische Intensitätsfluktuationen erfüllen per Cauchy-Schwarz stets $g^{(2)}(0) = \\frac{\\langle I^2 \\rangle}{\\langle I \\rangle^2} \\ge 1$.",
        "- Fock-Zustände $|n\\rangle$ liefern $g^{(2)}(0) = 1 - \\frac{1}{n} < 1$ (für $n=1$: $g^{(2)}(0)=0$).",
        "- Im echten Betrieb schließt eine Lektion mit einem kurzen Rückblick und plant die nächste Wiederholung.",
        "",
        "Dieses Beispiel hat nichts in deinem Vault oder Gehirn verändert.",
      ].join("\n"),
      soGedachtDe:
        "Am Ende fasst ein kurzer Rückblick den Kern zusammen — im Tutorial komplett lokal ohne Speichern.",
      soGedachtEn:
        "A short wrap-up captures the takeaway at the end — completely local here without saving anything.",
      interaktion: { art: "keine" },
    },
  ],
};

const LEKTION_EN: BeispielDurchlauf = {
  id: "lektion",
  titel: "Lesson tutorial: Quantum optics",
  untertitel: "Fock state vs. classical bound ($g^{(2)}(0) = 1 - 1/n$)",
  schritte: [
    {
      id: "lektion-einstieg",
      titel: "1. Entry & learning goal",
      inhalt: [
        "In a Brainfog lesson you work through a university topic step by step — in focused, checkable tiles instead of a wall of text.",
        "",
        "**Goal of this example:** Understand why classical light fields always satisfy $g^{(2)}(0) \\ge 1$, whereas a Fock state $|n\\rangle$ violates this bound with",
        "",
        "$$g^{(2)}(0) = 1 - \\frac{1}{n} < 1$$",
        "",
        "for every finite photon number $n \\ge 1$ (**antibunching / sub-Poissonian statistics**).",
      ].join("\n"),
      soGedachtDe: LEKTION_DE.schritte[0].soGedachtDe,
      soGedachtEn: LEKTION_DE.schritte[0].soGedachtEn,
      interaktion: { art: "keine" },
    },
    {
      id: "lektion-kachel",
      titel: "2. Stepwise tile & interactive slider",
      inhalt: [
        "For a single mode in a Fock state $|n\\rangle$, the numerator of $g^{(2)}(0)$ counts photon pairs while the denominator squares the mean photon number:",
        "",
        "$$g^{(2)}(0) = \\frac{\\langle \\hat{a}^\\dagger \\hat{a}^\\dagger \\hat{a} \\hat{a} \\rangle}{\\langle \\hat{a}^\\dagger \\hat{a} \\rangle^2} = 1 - \\frac{1}{n}$$",
        "",
        "Move $n$ and watch $g^{(2)}(0)$ approach the classical bound $1$ without ever reaching it for finite $n$.",
      ].join("\n"),
      soGedachtDe: LEKTION_DE.schritte[1].soGedachtDe,
      soGedachtEn: LEKTION_DE.schritte[1].soGedachtEn,
      interaktion: {
        art: "photonenzahl",
        min: 1,
        max: 8,
        start: 1,
        formel: "g^{(2)}(0) = 1 - \\frac{1}{n}",
      },
    },
    {
      id: "lektion-denkfrage",
      titel: "3. Understanding check (before the solution)",
      inhalt: [
        "A single photon in the Fock state $|1\\rangle$ hits an ideal 50:50 beam splitter (Hanbury Brown–Twiss setup) with two detectors.",
      ].join("\n"),
      soGedachtDe: LEKTION_DE.schritte[2].soGedachtDe,
      soGedachtEn: LEKTION_DE.schritte[2].soGedachtEn,
      interaktion: {
        art: "denkfrage",
        frage: "Which value of $g^{(2)}(0)$ does the setup ideally measure?",
        optionen: [
          {
            id: "null",
            text: "$g^{(2)}(0) = 0$ — no simultaneous clicks at both detectors",
            korrekt: true,
            feedback:
              "Correct. One photon can only be absorbed at one output port: $\\langle \\hat{a}^\\dagger \\hat{a}^\\dagger \\hat{a} \\hat{a} \\rangle = 1 \\cdot 0 = 0$, so $g^{(2)}(0) = 0$. Classical waves cannot produce this.",
          },
          {
            id: "eins",
            text: "$g^{(2)}(0) = 1$ — same as coherent laser light",
            korrekt: false,
            feedback:
              "Not quite. $g^{(2)}(0) = 1$ holds for a coherent state $|\\alpha\\rangle$ (Poisson statistics) which includes multi-photon components. For $|1\\rangle$ there is no second photon for a coincidence.",
          },
          {
            id: "zwei",
            text: "$g^{(2)}(0) = 2$ — thermal photon bunching",
            korrekt: false,
            feedback:
              "Not quite. $g^{(2)}(0) = 2$ belongs to thermal (chaotic) light with super-Poissonian statistics. A Fock state $|1\\rangle$ shows maximal antibunching: $g^{(2)}(0) = 0$.",
          },
        ],
      },
    },
    {
      id: "lektion-hakt",
      titel: "4. “Stuck?” — on-demand side explanation",
      inhalt: [
        "Whenever an algebra step moves too fast, the main screen stays calm and the full operator derivation opens on demand right below.",
      ].join("\n"),
      soGedachtDe: LEKTION_DE.schritte[3].soGedachtDe,
      soGedachtEn: LEKTION_DE.schritte[3].soGedachtEn,
      interaktion: {
        art: "nebenErklaerung",
        knopfText: "Show derivation of ⟨â† â† â â⟩ = n(n − 1)",
        herleitung: [
          "Using $\\hat{a}|n\\rangle = \\sqrt{n}\\,|n-1\\rangle$ and $\\hat{a}^\\dagger|n\\rangle = \\sqrt{n+1}\\,|n+1\\rangle$:",
          "",
          "1. Apply $\\hat{a}$ twice:",
          "$$\\hat{a}\\hat{a}|n\\rangle = \\sqrt{n}\\,\\hat{a}|n-1\\rangle = \\sqrt{n(n-1)}\\,|n-2\\rangle$$",
          "2. Take the squared norm:",
          "$$\\langle n | \\hat{a}^\\dagger \\hat{a}^\\dagger \\hat{a} \\hat{a} | n \\rangle = \\|\\hat{a}\\hat{a}|n\\rangle\\|^2 = n(n-1)$$",
          "3. Divide by $\\langle n|\\hat{a}^\\dagger\\hat{a}|n\\rangle^2 = n^2$:",
          "$$g^{(2)}(0) = \\frac{n(n-1)}{n^2} = 1 - \\frac{1}{n}$$",
        ].join("\n"),
      },
    },
    {
      id: "lektion-abschluss",
      titel: "5. Wrap-up summary",
      inhalt: [
        "**Key takeaways:**",
        "- Classical intensity fluctuations obey Cauchy–Schwarz: $g^{(2)}(0) = \\frac{\\langle I^2 \\rangle}{\\langle I \\rangle^2} \\ge 1$.",
        "- Fock states $|n\\rangle$ give $g^{(2)}(0) = 1 - \\frac{1}{n} < 1$ (for $n=1$: $g^{(2)}(0)=0$).",
        "- In real study sessions, a lesson finishes with a brief recap and schedules the next review.",
        "",
        "This example did not modify your vault or brain.",
      ].join("\n"),
      soGedachtDe: LEKTION_DE.schritte[4].soGedachtDe,
      soGedachtEn: LEKTION_DE.schritte[4].soGedachtEn,
      interaktion: { art: "keine" },
    },
  ],
};

const UEBUNG_DE: BeispielDurchlauf = {
  id: "uebung",
  titel: "Übung-Tutorial: Problem Sheet",
  untertitel: "Aufgabe 1a/1b: Normalordnung & Kommutator $[\\hat{a}, \\hat{a}^\\dagger] = 1$",
  schritte: [
    {
      id: "uebung-aufgabe",
      titel: "1. Aufgabenstellung & Ansatz-Marke",
      inhalt: [
        "**Problem Sheet — Aufgabe 1 (Quantenmechanik / Quantenoptik):**",
        "Gegeben seien bosonische Leiteroperatoren mit $[\\hat{a}, \\hat{a}^\\dagger] = \\hat{a}\\hat{a}^\\dagger - \\hat{a}^\\dagger\\hat{a} = 1$ und der Teilchenzahloperator $\\hat{n} = \\hat{a}^\\dagger\\hat{a}$.",
        "",
        "- **Teil 1a:** Zeige $\\hat{a}\\hat{a}^\\dagger |n\\rangle = (n + 1)|n\\rangle$.",
        "- **Teil 1b:** Bringe das Produkt $\\hat{a}^2 (\\hat{a}^\\dagger)^2$ in Normalordnung (alle $\\hat{a}^\\dagger$ links von allen $\\hat{a}$).",
        "",
        "**Ansatz-Marke:** Ersetze bei jedem Vertauschen $\\hat{a}\\hat{a}^\\dagger = \\hat{a}^\\dagger\\hat{a} + 1$.",
      ].join("\n"),
      soGedachtDe:
        "Aufgaben zeigen zuerst die genaue Fragestellung und eine knappe Ansatz-Marke, ohne die Lösung vorwegzunehmen.",
      soGedachtEn:
        "Exercises present the exact prompt and a brief starting cue without spoiling the solution.",
      interaktion: { art: "keine" },
    },
    {
      id: "uebung-entwurf",
      titel: "2. Eigenes Rechnen / Lösungsblatt-Entwurf",
      inhalt: [
        "Notiere deinen eigenen Rechenansatz für Teil 1a oder 1b. Alles bleibt nur im Arbeitsspeicher dieses Dialogs und wird nirgends gespeichert.",
      ].join("\n"),
      soGedachtDe:
        "Erst selbst rechnen schafft den größten Lerneffekt — das lokale Entwurfsfeld hält deine Zwischenschritte beim Vergleich bereit.",
      soGedachtEn:
        "Working it out yourself drives retention — the local scratchpad keeps your intermediate steps visible for comparison.",
      interaktion: {
        art: "notizfeld",
        platzhalter: "z. B. a a† = a† a + 1, also a^2 (a†)^2 = a (a† a + 1) a† = …",
        hinweis: "Nur lokal im Speicher — 0 Vault-Schreibzugriffe.",
      },
    },
    {
      id: "uebung-aufdecken",
      titel: "3. Abdecken & schrittweises Aufdecken (1a & 1b)",
      inhalt: [
        "Decke Teil 1a und Teil 1b getrennt auf, sobald du deinen eigenen Schritt vergleichen möchtest.",
      ].join("\n"),
      soGedachtDe:
        "Getrennte Aufdeck-Karten verhindern, dass du beim Prüfen von Teil 1a schon Teil 1b siehst.",
      soGedachtEn:
        "Separate reveal cards prevent spoiling part 1b while checking part 1a.",
      interaktion: {
        art: "aufdecken",
        teile: [
          {
            id: "1a",
            titel: "Teil 1a: Eigenwert von â â†",
            aufgabe: "Zeige $\\hat{a}\\hat{a}^\\dagger |n\\rangle = (n + 1)|n\\rangle$.",
            loesung: [
              "Mit $[\\hat{a}, \\hat{a}^\\dagger] = 1$ folgt $\\hat{a}\\hat{a}^\\dagger = \\hat{a}^\\dagger\\hat{a} + 1 = \\hat{n} + 1$.",
              "",
              "Anwendung auf den Eigenzustand $|n\\rangle$:",
              "$$\\hat{a}\\hat{a}^\\dagger |n\\rangle = (\\hat{n} + 1)|n\\rangle = (n + 1)|n\\rangle.$$",
            ].join("\n"),
          },
          {
            id: "1b",
            titel: "Teil 1b: Normalordnung von â² (â†)²",
            aufgabe: "Bringe $\\hat{a}^2 (\\hat{a}^\\dagger)^2$ in Normalordnung.",
            loesung: [
              "Schrittweise $\\hat{a}\\hat{a}^\\dagger = \\hat{a}^\\dagger\\hat{a} + 1$ einsetzen:",
              "$$\\hat{a}^2 (\\hat{a}^\\dagger)^2 = \\hat{a}(\\hat{a}\\hat{a}^\\dagger)\\hat{a}^\\dagger = \\hat{a}(\\hat{a}^\\dagger\\hat{a} + 1)\\hat{a}^\\dagger$$",
              "$$= (\\hat{a}\\hat{a}^\\dagger)(\\hat{a}\\hat{a}^\\dagger) + \\hat{a}\\hat{a}^\\dagger = (\\hat{a}^\\dagger\\hat{a} + 1)^2 + (\\hat{a}^\\dagger\\hat{a} + 1)$$",
              "Mit $(\\hat{a}^\\dagger\\hat{a})^2 = \\hat{a}^\\dagger(\\hat{a}\\hat{a}^\\dagger)\\hat{a} = \\hat{a}^\\dagger\\hat{a}^\\dagger\\hat{a}\\hat{a} + \\hat{a}^\\dagger\\hat{a}$ ergibt sich:",
              "$$\\hat{a}^2 (\\hat{a}^\\dagger)^2 = (\\hat{a}^\\dagger)^2 \\hat{a}^2 + 4\\hat{a}^\\dagger\\hat{a} + 2.$$",
            ].join("\n"),
          },
        ],
      },
    },
    {
      id: "uebung-hinweise",
      titel: "4. Gezielter Hinweis statt Spoiler",
      inhalt: [
        "Wenn du feststeckst, musst du nicht sofort die ganze Musterlösung öffnen. Stufenweise Hinweise geben genau den kleinsten nächsten Impuls.",
      ].join("\n"),
      soGedachtDe:
        "Hinweis-Stufen folgen dem Prinzip ‚so wenig Hilfe wie nötig‘: erst Idee, dann Umformung, dann Plausibilitäts-Check.",
      soGedachtEn:
        "Graduated hints follow ‘as little help as needed’: idea first, then intermediate step, then sanity check.",
      interaktion: {
        art: "hinweisStufen",
        stufen: [
          {
            id: "h1",
            titel: "Hinweis 1 — Kleinster Schritt",
            text: "Schreibe $\\hat{a}^2(\\hat{a}^\\dagger)^2 = \\hat{a}(\\hat{a}\\hat{a}^\\dagger)\\hat{a}^\\dagger$ und ersetze das innere Paar $\\hat{a}\\hat{a}^\\dagger$ durch $\\hat{a}^\\dagger\\hat{a} + 1$.",
          },
          {
            id: "h2",
            titel: "Hinweis 2 — Ausmultiplizieren mit $\\hat{n}$",
            text: "Du erhältst $(\\hat{n}+1)(\\hat{n}+2) = \\hat{n}^2 + 3\\hat{n} + 2$. Jetzt muss nur noch $\\hat{n}^2 = \\hat{a}^\\dagger\\hat{a}\\hat{a}^\\dagger\\hat{a}$ normalgeordnet werden.",
          },
          {
            id: "h3",
            titel: "Hinweis 3 — Selbstcheck am Vakuum $|0\\rangle$",
            text: "Teste dein Ergebnis an $|0\\rangle$: $\\hat{a}^2(\\hat{a}^\\dagger)^2|0\\rangle = \\hat{a}^2\\sqrt{2}|2\\rangle = 2|0\\rangle$. Die Konstante am Ende muss also $+2$ sein.",
          },
        ],
      },
    },
    {
      id: "uebung-tutor",
      titel: "5. „Zum Tutor“-Rücksprung & Abschluss",
      inhalt: [
        "Im echten Betrieb springst du aus einer Übung direkt mit Kontext zum Tutor. Hier probierst du einen **lokalen, simulierten Tutor-Rücksprung** ohne KI-Kosten aus:",
      ].join("\n"),
      soGedachtDe:
        "Der Tutor kennt im Echtbetrieb deine aktuelle Aufgabe. Im Tutorial zeigt diese Simulation lokal, wie eine gezielte Rückfrage abläuft.",
      soGedachtEn:
        "In real sessions the tutor already knows your current problem. This local simulation shows how a focused follow-up works.",
      interaktion: {
        art: "tutorDialog",
        einleitung: "Wähle eine typische Rückfrage an den lokalen Beispiel-Tutor:",
        fragen: [
          {
            id: "warum-4",
            frage: "Warum steht am Ende 4 â† â statt 3 â† â?",
            antwort:
              "Aus $(\\hat{n}+1)(\\hat{n}+2) = \\hat{n}^2 + 3\\hat{n} + 2$ kommt beim Normalordnen von $\\hat{n}^2 = \\hat{a}^\\dagger(\\hat{a}\\hat{a}^\\dagger)\\hat{a} = (\\hat{a}^\\dagger)^2\\hat{a}^2 + \\hat{a}^\\dagger\\hat{a}$ noch ein zusätzliches $+\\hat{n}$ dazu. Zusammen sind es $3\\hat{n} + \\hat{n} = 4\\hat{a}^\\dagger\\hat{a}$.",
          },
          {
            id: "probe-n1",
            frage: "Stimmt das Ergebnis auch für |1⟩?",
            antwort:
              "Ja: Links wirkt $\\hat{a}^2(\\hat{a}^\\dagger)^2|1\\rangle = \\sqrt{2}\\sqrt{3}\\,\\hat{a}^2|3\\rangle = 6|1\\rangle$. Rechts ergibt $((\\hat{a}^\\dagger)^2\\hat{a}^2 + 4\\hat{a}^\\dagger\\hat{a} + 2)|1\\rangle = (0 + 4\\cdot 1 + 2)|1\\rangle = 6|1\\rangle$. Beide Seiten stimmen überein.",
          },
        ],
      },
    },
  ],
};

const UEBUNG_EN: BeispielDurchlauf = {
  id: "uebung",
  titel: "Exercise tutorial: Problem Sheet",
  untertitel: "Problem 1a/1b: Normal ordering & commutator $[\\hat{a}, \\hat{a}^\\dagger] = 1$",
  schritte: [
    {
      id: "uebung-aufgabe",
      titel: "1. Problem statement & starting cue",
      inhalt: [
        "**Problem Sheet — Exercise 1 (Quantum Mechanics / Quantum Optics):**",
        "Given bosonic ladder operators with $[\\hat{a}, \\hat{a}^\\dagger] = \\hat{a}\\hat{a}^\\dagger - \\hat{a}^\\dagger\\hat{a} = 1$ and the number operator $\\hat{n} = \\hat{a}^\\dagger\\hat{a}$.",
        "",
        "- **Part 1a:** Show $\\hat{a}\\hat{a}^\\dagger |n\\rangle = (n + 1)|n\\rangle$.",
        "- **Part 1b:** Put the product $\\hat{a}^2 (\\hat{a}^\\dagger)^2$ into normal order (all $\\hat{a}^\\dagger$ to the left of all $\\hat{a}$).",
        "",
        "**Starting cue:** On each swap substitute $\\hat{a}\\hat{a}^\\dagger = \\hat{a}^\\dagger\\hat{a} + 1$.",
      ].join("\n"),
      soGedachtDe: UEBUNG_DE.schritte[0].soGedachtDe,
      soGedachtEn: UEBUNG_DE.schritte[0].soGedachtEn,
      interaktion: { art: "keine" },
    },
    {
      id: "uebung-entwurf",
      titel: "2. Own work / solution scratchpad",
      inhalt: [
        "Jot down your own steps for part 1a or 1b. Everything stays strictly in memory inside this dialog and is never saved.",
      ].join("\n"),
      soGedachtDe: UEBUNG_DE.schritte[1].soGedachtDe,
      soGedachtEn: UEBUNG_DE.schritte[1].soGedachtEn,
      interaktion: {
        art: "notizfeld",
        platzhalter: "e.g. a a† = a† a + 1, so a^2 (a†)^2 = a (a† a + 1) a† = …",
        hinweis: "In-memory only — zero vault writes.",
      },
    },
    {
      id: "uebung-aufdecken",
      titel: "3. Cover & step-by-step reveal (1a & 1b)",
      inhalt: [
        "Reveal part 1a and part 1b independently whenever you are ready to compare your work.",
      ].join("\n"),
      soGedachtDe: UEBUNG_DE.schritte[2].soGedachtDe,
      soGedachtEn: UEBUNG_DE.schritte[2].soGedachtEn,
      interaktion: {
        art: "aufdecken",
        teile: [
          {
            id: "1a",
            titel: "Part 1a: Eigenvalue of â â†",
            aufgabe: "Show $\\hat{a}\\hat{a}^\\dagger |n\\rangle = (n + 1)|n\\rangle$.",
            loesung: [
              "From $[\\hat{a}, \\hat{a}^\\dagger] = 1$ we get $\\hat{a}\\hat{a}^\\dagger = \\hat{a}^\\dagger\\hat{a} + 1 = \\hat{n} + 1$.",
              "",
              "Acting on the eigenstate $|n\\rangle$:",
              "$$\\hat{a}\\hat{a}^\\dagger |n\\rangle = (\\hat{n} + 1)|n\\rangle = (n + 1)|n\\rangle.$$",
            ].join("\n"),
          },
          {
            id: "1b",
            titel: "Part 1b: Normal order of â² (â†)²",
            aufgabe: "Normal-order $\\hat{a}^2 (\\hat{a}^\\dagger)^2$.",
            loesung: [
              "Apply $\\hat{a}\\hat{a}^\\dagger = \\hat{a}^\\dagger\\hat{a} + 1$ step by step:",
              "$$\\hat{a}^2 (\\hat{a}^\\dagger)^2 = \\hat{a}(\\hat{a}\\hat{a}^\\dagger)\\hat{a}^\\dagger = \\hat{a}(\\hat{a}^\\dagger\\hat{a} + 1)\\hat{a}^\\dagger$$",
              "$$= (\\hat{a}\\hat{a}^\\dagger)(\\hat{a}\\hat{a}^\\dagger) + \\hat{a}\\hat{a}^\\dagger = (\\hat{a}^\\dagger\\hat{a} + 1)^2 + (\\hat{a}^\\dagger\\hat{a} + 1)$$",
              "Using $(\\hat{a}^\\dagger\\hat{a})^2 = \\hat{a}^\\dagger(\\hat{a}\\hat{a}^\\dagger)\\hat{a} = \\hat{a}^\\dagger\\hat{a}^\\dagger\\hat{a}\\hat{a} + \\hat{a}^\\dagger\\hat{a}$:",
              "$$\\hat{a}^2 (\\hat{a}^\\dagger)^2 = (\\hat{a}^\\dagger)^2 \\hat{a}^2 + 4\\hat{a}^\\dagger\\hat{a} + 2.$$",
            ].join("\n"),
          },
        ],
      },
    },
    {
      id: "uebung-hinweise",
      titel: "4. Targeted hint instead of spoilers",
      inhalt: [
        "If you get stuck, you do not need to open the full solution right away. Graduated hints give only the smallest next nudge.",
      ].join("\n"),
      soGedachtDe: UEBUNG_DE.schritte[3].soGedachtDe,
      soGedachtEn: UEBUNG_DE.schritte[3].soGedachtEn,
      interaktion: {
        art: "hinweisStufen",
        stufen: [
          {
            id: "h1",
            titel: "Hint 1 — Smallest next step",
            text: "Write $\\hat{a}^2(\\hat{a}^\\dagger)^2 = \\hat{a}(\\hat{a}\\hat{a}^\\dagger)\\hat{a}^\\dagger$ and replace the inner pair $\\hat{a}\\hat{a}^\\dagger$ with $\\hat{a}^\\dagger\\hat{a} + 1$.",
          },
          {
            id: "h2",
            titel: "Hint 2 — Expand in terms of $\\hat{n}$",
            text: "You get $(\\hat{n}+1)(\\hat{n}+2) = \\hat{n}^2 + 3\\hat{n} + 2$. Only $\\hat{n}^2 = \\hat{a}^\\dagger\\hat{a}\\hat{a}^\\dagger\\hat{a}$ remains to be normal-ordered.",
          },
          {
            id: "h3",
            titel: "Hint 3 — Vacuum check on $|0\\rangle$",
            text: "Check your expression on $|0\\rangle$: $\\hat{a}^2(\\hat{a}^\\dagger)^2|0\\rangle = \\hat{a}^2\\sqrt{2}|2\\rangle = 2|0\\rangle$. The constant term must be $+2$.",
          },
        ],
      },
    },
    {
      id: "uebung-tutor",
      titel: "5. “Ask tutor” jump & wrap-up",
      inhalt: [
        "In real study sessions you jump straight to the tutor with exercise context. Here you can try a **local, simulated tutor exchange** at zero AI cost:",
      ].join("\n"),
      soGedachtDe: UEBUNG_DE.schritte[4].soGedachtDe,
      soGedachtEn: UEBUNG_DE.schritte[4].soGedachtEn,
      interaktion: {
        art: "tutorDialog",
        einleitung: "Pick a typical follow-up question for the local example tutor:",
        fragen: [
          {
            id: "warum-4",
            frage: "Why is the coefficient 4 â† â instead of 3 â† â?",
            antwort:
              "From $(\\hat{n}+1)(\\hat{n}+2) = \\hat{n}^2 + 3\\hat{n} + 2$, normal-ordering $\\hat{n}^2 = \\hat{a}^\\dagger(\\hat{a}\\hat{a}^\\dagger)\\hat{a} = (\\hat{a}^\\dagger)^2\\hat{a}^2 + \\hat{a}^\\dagger\\hat{a}$ contributes one extra $+\\hat{n}$, giving $3\\hat{n} + \\hat{n} = 4\\hat{a}^\\dagger\\hat{a}$.",
          },
          {
            id: "probe-n1",
            frage: "Does the result check out on |1⟩?",
            antwort:
              "Yes: on the left $\\hat{a}^2(\\hat{a}^\\dagger)^2|1\\rangle = \\sqrt{2}\\sqrt{3}\\,\\hat{a}^2|3\\rangle = 6|1\\rangle$. On the right $((\\hat{a}^\\dagger)^2\\hat{a}^2 + 4\\hat{a}^\\dagger\\hat{a} + 2)|1\\rangle = (0 + 4\\cdot 1 + 2)|1\\rangle = 6|1\\rangle$. Both sides match.",
          },
        ],
      },
    },
  ],
};

/** Returns the deterministic example walkthrough data for the selected mode and app language. */
export function beispielDurchlauf(id: BeispielDurchlaufId, sprache: AppSprache): BeispielDurchlauf {
  if (id === "uebung") return sprache === "en" ? UEBUNG_EN : UEBUNG_DE;
  return sprache === "en" ? LEKTION_EN : LEKTION_DE;
}
