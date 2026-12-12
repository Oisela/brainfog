import { useEffect, useState } from "react";
import { SymbolBild } from "../../design/SymbolBild";
import { AltpruefungImportDialog } from "../../pruefung/AltpruefungImportDialog";
import { MuendlichProtokoll } from "../../pruefung/MuendlichProtokoll";
import { MuendlichSitzung } from "../../pruefung/MuendlichSitzung";
import { MuendlichStart } from "../../pruefung/MuendlichStart";
import { ProbeSchreibAnsicht } from "../../pruefung/ProbeSchreibAnsicht";
import type {
  AltpruefungImportEntwurf,
  AnsichtZustand,
  AntwortModus,
  AufgabenMarkierung,
  EntwurfSpeicherStand,
  MuendlichAktuelleFrage,
  MuendlichBewertung,
  MuendlichKonfig,
  MuendlichStand,
  MuendlichThemaOption,
  MuendlichVerlaufEintrag,
  ProbeFotoAnhang,
  ProbePhase,
  ProbePruefungDaten,
} from "../../pruefung/typen";

type Bereich = "import" | "schriftlich" | "muendlich";
type MuendlichSchritt = "start" | "sitzung" | "protokoll";

const FAECHER = ["Quantenmechanik I", "Elektrodynamik", "Thermodynamik"];

const THEMEN_QM: MuendlichThemaOption[] = [
  { name: "Harmonischer Oszillator & Leiteroperatoren", standLabel: "H", wahrscheinlichkeit: "sehr häufig (85 %)" },
  { name: "Wasserstoffatom & Bahndrehimpuls", standLabel: "C", wahrscheinlichkeit: "häufig (70 %)" },
  { name: "Zeitunabhängige Störungstheorie", standLabel: "Offen", wahrscheinlichkeit: "häufig (65 %)" },
  { name: "Tunnelprozess & WKB-Näherung", standLabel: "C", wahrscheinlichkeit: "mittel (45 %)" },
  { name: "Spin-1/2 & Pauli-Matrizen", standLabel: "A", wahrscheinlichkeit: "sehr häufig (80 %)" },
];

const THEMEN_NAMEN = THEMEN_QM.map((t) => t.name);

const IMPORT_ENTWUERFE: AltpruefungImportEntwurf[] = [
  {
    dateiName: "QM1_WS25_Haupttermin.pdf",
    seitenAnzahl: 6,
    fach: "Quantenmechanik I",
    titel: "Haupttermin WS 25/26",
    datum: "2026-02-14",
    pruefer: "Prof. Dr. M. Weber",
    dauerMin: 90,
    gesamtpunkte: 40,
    hilfsmittel: "1 Blatt A4 handbeschrieben (beidseitig), kein Taschenrechner",
    aufgespart: false,
    aufgaben: [
      {
        id: "imp-1",
        nr: "1",
        titel: "Leiteroperatoren und Erwartungswert von x² im n-ten Eigenzustand",
        punkte: 10,
        thema: "Harmonischer Oszillator & Leiteroperatoren",
        seite: 2,
        rahmenGesetzt: true,
        ausschnittHinweis: "Seite 2 · oberer Abschnitt",
      },
      {
        id: "imp-2",
        nr: "2",
        titel: "Kugelflächenfunktionen und Entartung im Coulomb-Potential",
        punkte: 12,
        thema: "Wasserstoffatom & Bahndrehimpuls",
        seite: 3,
        rahmenGesetzt: false,
      },
      {
        id: "imp-3",
        nr: "3",
        titel: "Störung 1. und 2. Ordnung für ein schwaches elektrisches Feld (Stark-Effekt)",
        punkte: 10,
        thema: "Zeitunabhängige Störungstheorie",
        seite: 4,
        rahmenGesetzt: false,
      },
      {
        id: "imp-4",
        nr: "4",
        titel: "Spin-Präzession im homogenen Magnetfeld B = B₀ e_z",
        punkte: 8,
        thema: "Spin-1/2 & Pauli-Matrizen",
        seite: 5,
        rahmenGesetzt: true,
      },
    ],
  },
  {
    dateiName: "EDYN_SS25_Nachtermin.pdf",
    seitenAnzahl: 5,
    fach: "Elektrodynamik",
    titel: "Nachtermin SS 25",
    datum: "2025-09-18",
    pruefer: "Prof. Dr. K. Lindner",
    dauerMin: 90,
    gesamtpunkte: 36,
    hilfsmittel: "Ausgeteilte Formelsammlung, nicht programmierbarer Rechner",
    aufgespart: true,
    aufgaben: [
      {
        id: "ed-1",
        nr: "1",
        titel: "Spiegelladung vor geerdeter leitender Kugel",
        punkte: 12,
        thema: "Harmonischer Oszillator & Leiteroperatoren",
        seite: 2,
        rahmenGesetzt: false,
      },
      {
        id: "ed-2",
        nr: "2",
        titel: "Vektorpotential und Multipolentwicklung einer Stromschleife",
        punkte: 12,
        thema: "Wasserstoffatom & Bahndrehimpuls",
        seite: 3,
        rahmenGesetzt: false,
      },
      {
        id: "ed-3",
        nr: "3",
        titel: "Elektromagnetische Wellen an einer dielektrischen Grenzfläche (Brewster-Winkel)",
        punkte: 12,
        thema: "Tunnelprozess & WKB-Näherung",
        seite: 4,
        rahmenGesetzt: false,
      },
    ],
  },
];

const DEMO_PROBE: ProbePruefungDaten = {
  id: "qm1-ws25-haupttermin",
  titel: "Quantenmechanik I — Haupttermin WS 25/26",
  fach: "Quantenmechanik I",
  pruefer: "Prof. Dr. M. Weber",
  datum: "14. 02. 2026",
  dauerMin: 90,
  gesamtpunkte: 40,
  hilfsmittel: "1 Blatt A4 handbeschrieben, kein Rechner",
  pdfDateiName: "QM1_WS25_Haupttermin.pdf",
  aufgaben: [
    {
      id: "a1",
      nr: "1",
      titel: "Harmonischer Oszillator & Leiteroperatoren",
      punkte: 10,
      thema: "Harmonischer Oszillator & Leiteroperatoren",
      seite: 2,
      rahmenHinweis: "Seite 2 · markierter Ausschnitt (Aufgabe 1a–1c)",
      aufgabenText:
        "Betrachten Sie einen eindimensionalen quantenmechanischen harmonischen Oszillator mit Masse m und Kreisfrequenz ω.\n\n(a) Drücken Sie den Ortsoperator x und den Impulsoperator p durch die Leiteroperatoren a und a† aus.\n(b) Berechnen Sie die Erwartungswerte ⟨n|x²|n⟩ und ⟨n|p²|n⟩ im n-ten Energieeigenzustand und prüfen Sie das Virialtheorem.\n(c) Bestimmen Sie das Unschärfeprodukt Δx · Δp in Abhängigkeit von n.",
      formelHinweis: "H = ℏω (a†a + 1/2),   [a, a†] = 1",
    },
    {
      id: "a2",
      nr: "2",
      titel: "Wasserstoffatom & Bahndrehimpuls",
      punkte: 12,
      thema: "Wasserstoffatom & Bahndrehimpuls",
      seite: 3,
      rahmenHinweis: "Seite 3 · automatischer Seitensprung",
      aufgabenText:
        "Ein Elektron im Coulomb-Potential befindet sich im normierten Zustand\n|ψ⟩ = √(1/3) |2, 1, 0⟩ + √(2/3) |2, 1, 1⟩ (in der Basis |n, l, m⟩).\n\n(a) Welche Messwerte von L² und L_z können auftreten und mit welchen Wahrscheinlichkeiten?\n(b) Berechnen Sie den Erwartungswert ⟨L_z⟩ sowie die Standardabweichung ΔL_z.\n(c) Begründen Sie kurz, warum die Energie im ungestörten Wasserstoffatom nicht von l abhängt.",
      formelHinweis: "L² |n,l,m⟩ = ℏ² l(l+1) |n,l,m⟩,   L_z |n,l,m⟩ = ℏ m |n,l,m⟩",
    },
    {
      id: "a3",
      nr: "3",
      titel: "Zeitunabhängige Störungstheorie",
      punkte: 10,
      thema: "Zeitunabhängige Störungstheorie",
      seite: 4,
      rahmenHinweis: "Seite 4 · automatischer Seitensprung",
      aufgabenText:
        "Ein eindimensionaler harmonischer Oszillator wird durch das konstante homogene Feld V = −q E x gestört.\n\n(a) Zeigen Sie mithilfe der Parität, dass die Energiekorrektur 1. Ordnung für alle Eigenzustände |n⟩ verschwindet.\n(b) Berechnen Sie die Energiekorrektur 2. Ordnung ΔE_n^(2) und vergleichen Sie das Ergebnis mit der exakten Lösung durch quadratische Ergänzung.",
      formelHinweis: "ΔE_n^(2) = Σ_{k≠n} |⟨k|V|n⟩|² / (E_n^(0) − E_k^(0))",
    },
    {
      id: "a4",
      nr: "4",
      titel: "Spin-1/2 im homogenen Magnetfeld",
      punkte: 8,
      thema: "Spin-1/2 & Pauli-Matrizen",
      seite: 5,
      rahmenHinweis: "Seite 5 · markierter Ausschnitt",
      aufgabenText:
        "Ein Spin-1/2-Teilchen mit gyromagnetischem Verhältnis γ befindet sich in einem konstanten Magnetfeld B = B₀ e_z. Zur Zeit t = 0 ist der Spin entlang der positiven x-Achse ausgerichtet.\n\n(a) Geben Sie den Anfangszustand |χ(0)⟩ in der S_z-Eigenbasis an.\n(b) Bestimmen Sie |χ(t)⟩ und die Wahrscheinlichkeit, zur Zeit t den Messwert +ℏ/2 für S_x zu erhalten.",
      formelHinweis: "H = −γ B₀ S_z = −(ℏ ω_L / 2) σ_z",
    },
  ],
};

interface DemoMuendlichFrage {
  thema: string;
  frage: string;
  umformuliert: string;
  nachfrage: string;
  beispielStimme: string;
}

const MUENDLICH_FRAGEN: DemoMuendlichFrage[] = [
  {
    thema: "Harmonischer Oszillator & Leiteroperatoren",
    frage:
      "Erklären Sie mir ohne lange Rechnung: Warum kann die Grundzustandsenergie beim harmonischen Oszillator nicht Null sein — und woran sieht man das direkt an den Leiteroperatoren?",
    umformuliert:
      "Anders gefragt: Was verhindert physikalisch, dass ein Teilchen im Parabelpotential einfach im Minimum ruht, und welche Eigenschaft von a|0⟩ = 0 erzwingt das algebraisch?",
    nachfrage:
      "Gut. Und wie verhält sich die Aufenthaltswahrscheinlichkeit für sehr große Quantenzahlen n im Vergleich zum klassischen Pendel?",
    beispielStimme:
      "Weil Ort und Impuls nicht vertauschen, erzwingt die Unschärferelation eine minimale kinetische Energie, wenn das Teilchen im Potential lokalisiert wird. Algebraisch folgt aus H = ℏω(a†a + 1/2) und a|0⟩ = 0 direkt E₀ = 1/2 ℏω.",
  },
  {
    thema: "Wasserstoffatom & Bahndrehimpuls",
    frage:
      "Im reinen Coulomb-Potential sind Zustände mit gleichem n und verschiedenem l entartet. Welche zusätzliche Erhaltungsgröße steckt dahinter, und was passiert mit dieser Entartung in Mehrelektronenatomen?",
    umformuliert:
      "Kurz zugespitzt: Warum liegen 2s und 2p im Wasserstoff auf derselben Energie, im Natrium-Atom aber deutlich auseinander?",
    nachfrage:
      "Welcher der beiden Zustände — 2s oder 2p — liegt bei Abschirmung energetisch tiefer, und warum?",
    beispielStimme:
      "Im reinen 1/r-Potential ist neben dem Drehimpuls auch der Runge-Lenz-Vektor erhalten. In Mehrelektronenatomen schirmen die inneren Elektronen die Kernladung ab, sodass das Potential nicht mehr rein 1/r ist und Zustände mit kleinem l näher an den Kern dringen.",
  },
  {
    thema: "Zeitunabhängige Störungstheorie",
    frage:
      "Wann bricht die nicht-entartete Störungstheorie zusammen, und wie gehen Sie konkret vor, wenn zwei ungestörte Zustände dieselbe Energie haben?",
    umformuliert:
      "Nehmen Sie an, E_k^(0) ≈ E_n^(0) für zwei gekoppelte Zustände: Welcher Term explodiert in der Formel, und wie repariert man den Ansatz?",
    nachfrage:
      "In welcher Basis müssen die ungestörten Zustände gewählt werden, bevor man die Korrektur erster Ordnung abliest?",
    beispielStimme:
      "Sobald der Energienenner E_n^(0) − E_k^(0) klein gegen das Matrixelement ⟨k|V|n⟩ wird, divergiert die Reihe. Man diagonalisiert dann die Störmatrix V direkt im entarteten Unterraum.",
  },
  {
    thema: "Tunnelprozess & WKB-Näherung",
    frage:
      "Was entscheidet bei einer Potentialbarriere darüber, ob die Transmissionswahrscheinlichkeit empfindlicher auf die Höhe oder auf die Breite der Barriere reagiert?",
    umformuliert:
      "Schauen Sie auf den Exponenten im WKB-Tunnelintegral: Wie gehen Barrierenbreite d und Energieüberschuss (V₀ − E) ein?",
    nachfrage:
      "Und wo verliert die WKB-Näherung an den Rändern der Barriere ihre Gültigkeit?",
    beispielStimme:
      "Im WKB-Exponenten steht −2 ∫ κ(x) dx mit κ = √(2m(V−E))/ℏ. Die Breite geht linear in den Exponenten ein, die Barrierenhöhe dagegen nur unter der Wurzel.",
  },
];

const INITIAL_BEWERTUNGEN: MuendlichBewertung[] = [
  {
    id: "bew-1",
    thema: "Harmonischer Oszillator & Leiteroperatoren",
    stand: "sitzt",
    urspruenglicherStand: "sitzt",
    vorherStand: "H",
    staerke: "Verknüpfung zwischen Unschärferelation und algebraischem Grundzustand a|0⟩ = 0 sicher erklärt.",
    luecke: "Bei großem n fehlte kurz das Stichwort klassische Umkehrpunkte (Maximum der Aufenthaltsdichte).",
    musterAntwort:
      "Für große n konzentriert sich |ψ_n(x)|² nahe der klassischen Umkehrpunkte, weil das Teilchen dort die kleinste Geschwindigkeit hat (Korrespondenzprinzip).",
  },
  {
    id: "bew-2",
    thema: "Wasserstoffatom & Bahndrehimpuls",
    stand: "wacklig",
    urspruenglicherStand: "wacklig",
    vorherStand: "C",
    staerke: "Abschirmung in Mehrelektronenatomen physikalisch sauber beschrieben.",
    luecke: "Zentrifugalbarriere l(l+1)/(2mr²) als Grund für das tiefere Eindringen der s-Orbitale blieb ungenau.",
    musterAntwort:
      "s-Zustände (l = 0) besitzen keine Zentrifugalbarriere, haben daher eine endliche Aufenthaltsdichte am Kern, spüren eine höhere effektive Kernladung Z_eff und liegen energetisch tiefer als p-Zustände.",
  },
  {
    id: "bew-3",
    thema: "Zeitunabhängige Störungstheorie",
    stand: "nicht",
    urspruenglicherStand: "nicht",
    vorherStand: "Offen",
    staerke: "Problem des kleinen Energienenners erkannt.",
    luecke: "Säkulargleichung im entarteten Unterraum wurde übersprungen („Weiter ohne Antwort“).",
    musterAntwort:
      "Im entarteten Unterraum löst man det(V_ij − ΔE^(1) δ_ij) = 0; die Eigenwerte liefern die Aufspaltung 1. Ordnung und die Eigenvektoren die richtigen nullten Zustände.",
  },
  {
    id: "bew-4",
    thema: "Spin-1/2 & Pauli-Matrizen",
    stand: "sitzt",
    urspruenglicherStand: "sitzt",
    vorherStand: "A",
    staerke: "Larmor-Präzession und zeitabhängige Messwahrscheinlichkeit für S_x ohne Zögern hergeleitet.",
    luecke: "Keine erkennbare Lücke im abgefragten Umfang.",
  },
];

function aktuelleUhrzeit(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

/**
 * Clickable developer walkthrough for Feature 2 (v0.9):
 * A) Altprüfungen-Import, B) Schriftliche Probeprüfung, C) Mündliche Prüfung (Start → Sitzung → Protokoll).
 */
export function V09PruefungSpiel({
  onSchliessen,
  startBereich,
  startMuendlichSchritt,
}: {
  onSchliessen: () => void;
  startBereich?: Bereich;
  startMuendlichSchritt?: MuendlichSchritt;
}) {
  const [bereich, setBereich] = useState<Bereich>(startBereich ?? "import");
  const [zustand, setZustand] = useState<AnsichtZustand>("normal");

  useEffect(() => {
    if (startBereich) setBereich(startBereich);
  }, [startBereich]);

  /* ---- State A: Altprüfungen-Import ---- */
  const [entwurfIndex, setEntwurfIndex] = useState(0);
  const [importEntwurf, setImportEntwurf] = useState<AltpruefungImportEntwurf>(
    IMPORT_ENTWUERFE[0],
  );
  const [importGespeichert, setImportGespeichert] = useState<string | null>(null);

  /* ---- State B: Schriftliche Probeprüfung ---- */
  const [probePhase, setProbePhase] = useState<ProbePhase>("laeuft");
  const [antwortModus, setAntwortModus] = useState<AntwortModus>("app");
  const [aktiveAufgabeId, setAktiveAufgabeId] = useState<string>("a1");
  const [restSekunden, setRestSekunden] = useState<number>(74 * 60 + 22);
  const [zeigeZeitProPunkt, setZeigeZeitProPunkt] = useState<boolean>(false);
  const [antwortenMap, setAntwortenMap] = useState<Record<string, string>>({
    a1: "a) Orts- und Impulsoperator:\nx = sqrt(hbar / (2 m omega)) * (a + a†)\np = i * sqrt(hbar * m * omega / 2) * (a† - a)\n\nb) Erwartungswert x²:\n<n| (a + a†)² |n> = <n| a a† + a† a |n> = 2n + 1\n=> <n|x²|n> = hbar / (2 m omega) * (2n + 1)",
    a2: "Normierung prüfen: 1/3 + 2/3 = 1.\nAlle Basiszustände haben l = 1 => L² = 2 hbar² mit Wahrscheinlichkeit 1.",
    a3: "",
    a4: "",
  });
  const [fotosMap, setFotosMap] = useState<Record<string, ProbeFotoAnhang[]>>({
    a1: [
      {
        id: "foto-1",
        dateiName: "Rechnung_Aufgabe1_Skizze.jpg",
        quelle: "tablet",
        zeitpunkt: "10:12",
        groesseHinweis: "1280 px",
      },
    ],
  });
  const [flaggen, setFlaggen] = useState<Record<string, AufgabenMarkierung>>({
    a1: { fertig: true, flagge: false },
    a2: { fertig: false, flagge: true },
    a3: { fertig: false, flagge: false },
    a4: { fertig: false, flagge: false },
  });
  const [entwurfStand, setEntwurfStand] = useState<EntwurfSpeicherStand>({
    status: "gespeichert",
    zeitstempel: "10:14",
    pfadHinweis: ".lern/probe-entwurf/qm1-ws25.json",
  });

  /* ---- State C: Mündliche Prüfung ---- */
  const [muendlichSchritt, setMuendlichSchritt] = useState<MuendlichSchritt>(
    startMuendlichSchritt ?? "start",
  );
  useEffect(() => {
    if (startMuendlichSchritt) setMuendlichSchritt(startMuendlichSchritt);
  }, [startMuendlichSchritt]);
  const [muendlichKonfig, setMuendlichKonfig] = useState<MuendlichKonfig>({
    fach: "Quantenmechanik I",
    themenWahl: "wahrscheinlich",
    ausgewaehlteThemen: THEMEN_NAMEN.slice(0, 3),
    stil: "pruefer",
    dauerMin: 30,
    eingabe: "stimme",
    mitWhiteboard: true,
    blindesLos: false,
  });
  const [sitzungRestSekunden, setSitzungRestSekunden] = useState<number | null>(24 * 60 + 10);
  const [sitzungPausiert, setSitzungPausiert] = useState<boolean>(false);
  const [mikroAktiv, setMikroAktiv] = useState<boolean>(false);
  const [vorlesenAn, setVorlesenAn] = useState<boolean>(true);
  const [frageIndex, setFrageIndex] = useState<number>(0);
  const [nachfrageNr, setNachfrageNr] = useState<number>(0);
  const [umformuliertAktiv, setUmformuliertAktiv] = useState<boolean>(false);
  const [transkriptLive, setTranskriptLive] = useState<string>("");
  const [verlauf, setVerlauf] = useState<MuendlichVerlaufEintrag[]>([
    {
      id: "v-1",
      rolle: "pruefer",
      art: "frage",
      thema: MUENDLICH_FRAGEN[0].thema,
      zeitLabel: "10:02",
      text: MUENDLICH_FRAGEN[0].frage,
    },
  ]);
  const [bewertungen, setBewertungen] = useState<MuendlichBewertung[]>(INITIAL_BEWERTUNGEN);
  const [protokollUebernommen, setProtokollUebernommen] = useState<boolean>(false);
  const [lueckenEingeplant, setLueckenEingeplant] = useState<boolean>(false);

  // Calm 1-second timer tick for active written mock exam and oral session
  useEffect(() => {
    if (zustand !== "normal") return;
    const id = window.setInterval(() => {
      if (bereich === "schriftlich" && probePhase === "laeuft") {
        setRestSekunden((alt) => {
          if (alt <= 1) {
            setProbePhase("zeit_um");
            return 0;
          }
          return alt - 1;
        });
      }
      if (
        bereich === "muendlich" &&
        muendlichSchritt === "sitzung" &&
        !sitzungPausiert &&
        sitzungRestSekunden !== null
      ) {
        setSitzungRestSekunden((alt) => (alt !== null && alt > 0 ? alt - 1 : alt));
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [bereich, muendlichSchritt, probePhase, sitzungPausiert, sitzungRestSekunden, zustand]);

  /* ---- Handlers A ---- */
  function handleAnderePdf() {
    const naechster = (entwurfIndex + 1) % IMPORT_ENTWUERFE.length;
    setEntwurfIndex(naechster);
    setImportEntwurf(IMPORT_ENTWUERFE[naechster]);
    setImportGespeichert(null);
    if (zustand === "leer" || zustand === "fehler") setZustand("normal");
  }

  function handleRahmenMarkieren(aufgabeId: string) {
    setImportEntwurf((alt) => ({
      ...alt,
      aufgaben: alt.aufgaben.map((a) =>
        a.id === aufgabeId ? { ...a, rahmenGesetzt: !a.rahmenGesetzt } : a,
      ),
    }));
  }

  function handleImportSpeichern(entwurf: AltpruefungImportEntwurf) {
    setImportEntwurf(entwurf);
    setImportGespeichert(
      `Altprüfung „${entwurf.titel}“ (${entwurf.aufgaben.length} Teilaufgaben) im Fach ${entwurf.fach} gespeichert.`,
    );
  }

  /* ---- Handlers B ---- */
  function handleAntwortAendern(aufgabeId: string, text: string) {
    setAntwortenMap((alt) => ({ ...alt, [aufgabeId]: text }));
    setEntwurfStand({
      status: "gespeichert",
      zeitstempel: aktuelleUhrzeit(),
      pfadHinweis: ".lern/probe-entwurf/qm1-ws25.json",
    });
  }

  function handleFotoAnhaengen(aufgabeId: string, quelle: "datei" | "kamera" | "tablet" = "datei") {
    const liste = fotosMap[aufgabeId] ?? [];
    const nr = liste.length + 1;
    const neu: ProbeFotoAnhang = {
      id: `foto-${Date.now()}-${nr}`,
      dateiName:
        quelle === "tablet"
          ? `Boox_Notiz_${aufgabeId}_${nr}.png`
          : `Papier_Foto_${aufgabeId}_${nr}.jpg`,
      quelle,
      zeitpunkt: aktuelleUhrzeit(),
      groesseHinweis: "1420 px",
    };
    setFotosMap((alt) => ({ ...alt, [aufgabeId]: [...liste, neu] }));
    setEntwurfStand({
      status: "gespeichert",
      zeitstempel: aktuelleUhrzeit(),
      pfadHinweis: ".lern/probe-entwurf/qm1-ws25.json",
    });
  }

  function handleFotoEntfernen(aufgabeId: string, fotoId: string) {
    setFotosMap((alt) => ({
      ...alt,
      [aufgabeId]: (alt[aufgabeId] ?? []).filter((f) => f.id !== fotoId),
    }));
  }

  /* ---- Handlers C ---- */
  const aktiveDemoFrage = MUENDLICH_FRAGEN[frageIndex] ?? MUENDLICH_FRAGEN[0];
  const aktuelleFrage: MuendlichAktuelleFrage = {
    nr: frageIndex + 1,
    gesamt: MUENDLICH_FRAGEN.length,
    thema: aktiveDemoFrage.thema,
    frage:
      nachfrageNr > 0
        ? aktiveDemoFrage.nachfrage
        : umformuliertAktiv
          ? aktiveDemoFrage.umformuliert
          : aktiveDemoFrage.frage,
    nachfrageNr,
    maxNachfragen: 2,
  };

  function starteMuendlich(konfig: MuendlichKonfig) {
    setMuendlichKonfig(konfig);
    setFrageIndex(0);
    setNachfrageNr(0);
    setUmformuliertAktiv(false);
    setSitzungPausiert(false);
    setMikroAktiv(false);
    setTranskriptLive("");
    setSitzungRestSekunden(konfig.dauerMin === 0 ? null : konfig.dauerMin * 60);
    setVerlauf([
      {
        id: `v-start-${Date.now()}`,
        rolle: "pruefer",
        art: "frage",
        thema: MUENDLICH_FRAGEN[0].thema,
        zeitLabel: aktuelleUhrzeit(),
        text: MUENDLICH_FRAGEN[0].frage,
      },
    ]);
    setMuendlichSchritt("sitzung");
  }

  function handleMikroToggle() {
    const neu = !mikroAktiv;
    setMikroAktiv(neu);
    if (neu && !transkriptLive.trim()) {
      setTranskriptLive(aktiveDemoFrage.beispielStimme);
    }
  }

  function handleAntwortSenden(text: string) {
    const zeit = aktuelleUhrzeit();
    const lernEintrag: MuendlichVerlaufEintrag = {
      id: `v-l-${Date.now()}`,
      rolle: "lernender",
      art: "antwort",
      zeitLabel: zeit,
      text,
    };
    setTranskriptLive("");
    setMikroAktiv(false);

    if (nachfrageNr === 0) {
      setNachfrageNr(1);
      setUmformuliertAktiv(false);
      setVerlauf((alt) => [
        ...alt,
        lernEintrag,
        {
          id: `v-p-${Date.now() + 1}`,
          rolle: "pruefer",
          art: "nachfrage",
          thema: aktiveDemoFrage.thema,
          zeitLabel: zeit,
          text: aktiveDemoFrage.nachfrage,
        },
      ]);
      return;
    }

    const naechster = frageIndex + 1;
    if (naechster < MUENDLICH_FRAGEN.length) {
      const f = MUENDLICH_FRAGEN[naechster];
      setFrageIndex(naechster);
      setNachfrageNr(0);
      setUmformuliertAktiv(false);
      setVerlauf((alt) => [
        ...alt,
        lernEintrag,
        {
          id: `v-p-${Date.now() + 1}`,
          rolle: "pruefer",
          art: "frage",
          thema: f.thema,
          zeitLabel: zeit,
          text: f.frage,
        },
      ]);
    } else {
      setVerlauf((alt) => [...alt, lernEintrag]);
      setMuendlichSchritt("protokoll");
    }
  }

  function handleUmformulieren() {
    setUmformuliertAktiv(true);
    setVerlauf((alt) => [
      ...alt,
      {
        id: `v-u-${Date.now()}`,
        rolle: "pruefer",
        art: "umformuliert",
        thema: aktiveDemoFrage.thema,
        zeitLabel: aktuelleUhrzeit(),
        text: aktiveDemoFrage.umformuliert,
      },
    ]);
  }

  function handleWeiterOhneAntwort() {
    const zeit = aktuelleUhrzeit();
    const naechster = frageIndex + 1;
    const uebersprungen: MuendlichVerlaufEintrag = {
      id: `v-skip-${Date.now()}`,
      rolle: "lernender",
      art: "uebersprungen",
      zeitLabel: zeit,
      text: "Weiß ich nicht — bitte weiter zum nächsten Thema.",
    };
    setTranskriptLive("");
    setMikroAktiv(false);

    if (naechster < MUENDLICH_FRAGEN.length) {
      const f = MUENDLICH_FRAGEN[naechster];
      setFrageIndex(naechster);
      setNachfrageNr(0);
      setUmformuliertAktiv(false);
      setVerlauf((alt) => [
        ...alt,
        uebersprungen,
        {
          id: `v-next-${Date.now() + 1}`,
          rolle: "pruefer",
          art: "frage",
          thema: f.thema,
          zeitLabel: zeit,
          text: f.frage,
        },
      ]);
    } else {
      setVerlauf((alt) => [...alt, uebersprungen]);
      setMuendlichSchritt("protokoll");
    }
  }

  function handleStandAendern(bewertungId: string, stand: MuendlichStand) {
    setBewertungen((alt) =>
      alt.map((b) => (b.id === bewertungId ? { ...b, stand } : b)),
    );
  }

  return (
    <div className="prf-spiel-huelle">
      {/* Top bar: calm horizontal tabs + D12 state switch + close */}
      <header className="prf-spiel-kopf">
        <div className="reiter prf-spiel-reiter" role="tablist" aria-label="Prüfungs-Bereiche v0.9">
          <button
            type="button"
            role="tab"
            aria-selected={bereich === "import"}
            onClick={() => setBereich("import")}
          >
            <span className="nr">A</span>
            <span>Altprüfungen-Import</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bereich === "schriftlich"}
            onClick={() => setBereich("schriftlich")}
          >
            <span className="nr">B</span>
            <span>Schriftliche Probeprüfung</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={bereich === "muendlich"}
            onClick={() => setBereich("muendlich")}
          >
            <span className="nr">C</span>
            <span>Mündliche Prüfung</span>
          </button>
        </div>

        <div className="prf-spiel-kopf-rechts">
          <div className="auswahl" role="group" aria-label="Ansichts-Zustand nach D12">
            {(
              [
                { wert: "normal", label: "Normal" },
                { wert: "leer", label: "Leer" },
                { wert: "laden", label: "Laden" },
                { wert: "fehler", label: "Fehler" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.wert}
                type="button"
                aria-pressed={zustand === opt.wert}
                onClick={() => setZustand(opt.wert)}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button type="button" className="mit-symbol" onClick={onSchliessen}>
            <SymbolBild name="schliessen" groesse={15} />
            Schließen
          </button>
        </div>
      </header>

      {/* Subtle contextual sub-bar for B (written exam options) and C (oral exam phase jump) */}
      {bereich === "schriftlich" && zustand === "normal" && (
        <div className="prf-spiel-unterleiste">
          <div className="zeile">
            <span className="klein gedaempft">Antwort-Art:</span>
            <div className="auswahl" role="group" aria-label="Antwort-Art">
              <button
                type="button"
                aria-pressed={antwortModus === "app"}
                onClick={() => setAntwortModus("app")}
              >
                Direkt in der App
              </button>
              <button
                type="button"
                aria-pressed={antwortModus === "papier"}
                onClick={() => setAntwortModus("papier")}
              >
                Papier / Tablet
              </button>
            </div>
          </div>

          <div className="zeile-knoepfe">
            <button
              type="button"
              onClick={() => {
                setRestSekunden(0);
                setProbePhase("zeit_um");
              }}
            >
              „Zeit um“ simulieren
            </button>
            <button
              type="button"
              onClick={() => {
                setRestSekunden(74 * 60 + 22);
                setProbePhase("laeuft");
              }}
            >
              Uhr zurücksetzen
            </button>
          </div>
        </div>
      )}

      {bereich === "muendlich" && (
        <div className="prf-spiel-unterleiste">
          <div className="zeile">
            <span className="klein gedaempft">Ablauf-Schritt:</span>
            <div className="auswahl" role="group" aria-label="Schritt der mündlichen Prüfung">
              <button
                type="button"
                aria-pressed={muendlichSchritt === "start"}
                onClick={() => setMuendlichSchritt("start")}
              >
                1 · Start
              </button>
              <button
                type="button"
                aria-pressed={muendlichSchritt === "sitzung"}
                onClick={() => setMuendlichSchritt("sitzung")}
              >
                2 · Sitzung
              </button>
              <button
                type="button"
                aria-pressed={muendlichSchritt === "protokoll"}
                onClick={() => setMuendlichSchritt("protokoll")}
              >
                3 · Protokoll
              </button>
            </div>
          </div>
          <span className="klein gedaempft">
            Durchlauf klickbar: Start → Sitzung → Protokoll
          </span>
        </div>
      )}

      <main className="prf-spiel-inhalt">
        {bereich === "import" && (
          <AltpruefungImportDialog
            zustand={zustand}
            entwurf={zustand === "leer" ? null : importEntwurf}
            verfuegbareFaecher={FAECHER}
            verfuegbareThemen={THEMEN_NAMEN}
            gespeichertHinweis={importGespeichert}
            onPdfWaehlen={handleAnderePdf}
            onEntwurfAendern={(neu) => {
              setImportEntwurf(neu);
              setImportGespeichert(null);
            }}
            onRahmenMarkieren={handleRahmenMarkieren}
            onSpeichern={handleImportSpeichern}
            onAbbrechen={onSchliessen}
            onFehlerAktion={() => setZustand("normal")}
          />
        )}

        {bereich === "schriftlich" && (
          <ProbeSchreibAnsicht
            zustand={zustand}
            pruefung={zustand === "leer" ? null : DEMO_PROBE}
            phase={probePhase}
            uhr={{
              restSekunden,
              gesamtSekunden: DEMO_PROBE.dauerMin * 60,
              laeuft: probePhase === "laeuft",
              pausiert: probePhase === "pausiert",
              zeigeZeitProPunkt,
            }}
            antwortenMap={antwortenMap}
            fotosMap={fotosMap}
            flaggen={flaggen}
            aktiveAufgabeId={aktiveAufgabeId}
            antwortModus={antwortModus}
            entwurfStand={entwurfStand}
            onAufgabeWaehlen={setAktiveAufgabeId}
            onAntwortAendern={handleAntwortAendern}
            onMarkierungAendern={(id, markierung) =>
              setFlaggen((alt) => ({ ...alt, [id]: markierung }))
            }
            onFotoAnhaengen={handleFotoAnhaengen}
            onFotoEntfernen={handleFotoEntfernen}
            onPauseToggle={() =>
              setProbePhase((p) => (p === "pausiert" ? "laeuft" : "pausiert"))
            }
            onZeitAnzeigeWechseln={() => setZeigeZeitProPunkt((v) => !v)}
            onWeiterrechnen={() => {
              setRestSekunden(15 * 60);
              setProbePhase("laeuft");
            }}
            onAbgeben={() => setProbePhase("abgegeben")}
            onNeuStarten={() => {
              setZustand("normal");
              setRestSekunden(74 * 60 + 22);
              setProbePhase("laeuft");
            }}
            onFehlerAktion={() => setZustand("normal")}
          />
        )}

        {bereich === "muendlich" && muendlichSchritt === "start" && (
          <MuendlichStart
            zustand={zustand}
            verfuegbareFaecher={FAECHER}
            themenOptionen={THEMEN_QM}
            konfig={muendlichKonfig}
            onKonfigAendern={setMuendlichKonfig}
            onStarten={starteMuendlich}
            onFehlerAktion={() => setZustand("normal")}
          />
        )}

        {bereich === "muendlich" && muendlichSchritt === "sitzung" && (
          <MuendlichSitzung
            zustand={zustand}
            fach={muendlichKonfig.fach}
            stil={muendlichKonfig.stil}
            modus={muendlichKonfig.eingabe}
            blindesLos={muendlichKonfig.blindesLos}
            mitWhiteboard={muendlichKonfig.mitWhiteboard}
            restSekunden={sitzungRestSekunden}
            pausiert={sitzungPausiert}
            mikroAktiv={mikroAktiv}
            vorlesenAn={vorlesenAn}
            verlauf={verlauf}
            aktuelleFrage={zustand === "leer" ? null : aktuelleFrage}
            transkriptLive={transkriptLive}
            fehler={{
              typ: "mikrofon",
              meldung:
                "Mikrofon ist stummgeschaltet oder nicht freigegeben. Du kannst die laufende Prüfung direkt auf „Tippen“ umstellen.",
            }}
            onModusWechseln={(modus) => {
              setMuendlichKonfig((alt) => ({ ...alt, eingabe: modus }));
              if (zustand === "fehler") setZustand("normal");
            }}
            onMikroToggle={handleMikroToggle}
            onVorlesenToggle={() => setVorlesenAn((v) => !v)}
            onPauseToggle={() => setSitzungPausiert((p) => !p)}
            onTranskriptAendern={setTranskriptLive}
            onAntwortSenden={handleAntwortSenden}
            onWeiterOhneAntwort={handleWeiterOhneAntwort}
            onUmformulieren={handleUmformulieren}
            onBeenden={() => {
              setZustand("normal");
              setProtokollUebernommen(false);
              setLueckenEingeplant(false);
              setMuendlichSchritt("protokoll");
            }}
            onFehlerAktion={() => setZustand("normal")}
          />
        )}

        {bereich === "muendlich" && muendlichSchritt === "protokoll" && (
          <MuendlichProtokoll
            zustand={zustand}
            fach={muendlichKonfig.fach}
            stil={muendlichKonfig.stil}
            dauerSekunden={18 * 60 + 20}
            datumLabel="12. 12. 2026"
            fazit="Grundlagen beim harmonischen Oszillator und Spin-1/2 sitzen sicher und ohne Zögern. Bei Abschirmung im Wasserstoffatom und bei der entarteten Störungstheorie lohnen sich gezielte kurze Nachübungen."
            bewertungen={bewertungen}
            verlauf={verlauf}
            uebernommen={protokollUebernommen}
            lueckenEingeplant={lueckenEingeplant}
            onStandAendern={handleStandAendern}
            onUebernehmen={() => setProtokollUebernommen(true)}
            onLueckenEinplanen={() => setLueckenEingeplant(true)}
            onNeuePruefung={() => {
              setZustand("normal");
              setProtokollUebernommen(false);
              setLueckenEingeplant(false);
              setMuendlichSchritt("start");
            }}
            onFehlerAktion={() => setZustand("normal")}
          />
        )}
      </main>
    </div>
  );
}
