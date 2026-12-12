// Shared types for exam import, written mock exam writing view, and oral exam mode (v0.9).

export type AnsichtZustand = "normal" | "leer" | "laden" | "fehler";

/* ---- A) Altprüfungen-Import ---- */

export interface AltpruefungAufgabeEntwurf {
  id: string;
  nr: string;
  titel: string;
  punkte: number;
  thema: string;
  seite: number;
  rahmenGesetzt: boolean;
  ausschnittHinweis?: string;
}

export interface AltpruefungImportEntwurf {
  dateiName: string;
  seitenAnzahl: number;
  fach: string;
  titel: string;
  datum: string;
  pruefer: string;
  dauerMin: number;
  gesamtpunkte: number;
  hilfsmittel: string;
  aufgespart: boolean;
  aufgaben: AltpruefungAufgabeEntwurf[];
}

export interface AltpruefungImportFehler {
  meldung: string;
  aktionLabel?: string;
  typ?: "ki" | "pdf";
}

export interface AltpruefungImportDialogProps {
  zustand?: AnsichtZustand;
  entwurf: AltpruefungImportEntwurf | null;
  verfuegbareFaecher: string[];
  verfuegbareThemen: string[];
  ladeText?: string;
  fehler?: AltpruefungImportFehler | null;
  gespeichertHinweis?: string | null;
  alsDialog?: boolean;
  onPdfWaehlen: () => void;
  onEntwurfAendern: (entwurf: AltpruefungImportEntwurf) => void;
  onRahmenMarkieren: (aufgabeId: string) => void;
  onSpeichern: (entwurf: AltpruefungImportEntwurf) => void;
  onAbbrechen: () => void;
  onFehlerAktion?: () => void;
}

/* ---- B) Schriftliche Probeprüfung (Schreib-Ansicht) ---- */

export type ProbePhase = "start" | "laeuft" | "pausiert" | "zeit_um" | "abgegeben";
export type AntwortModus = "app" | "papier";

export interface ProbeFotoAnhang {
  id: string;
  dateiName: string;
  quelle: "datei" | "kamera" | "tablet";
  zeitpunkt: string;
  groesseHinweis: string;
}

export interface ProbeTeilaufgabe {
  id: string;
  nr: string;
  titel: string;
  punkte: number;
  thema: string;
  seite: number;
  aufgabenText: string;
  formelHinweis?: string;
  rahmenHinweis?: string;
}

export interface ProbePruefungDaten {
  id: string;
  titel: string;
  fach: string;
  pruefer: string;
  datum: string;
  dauerMin: number;
  gesamtpunkte: number;
  hilfsmittel: string;
  pdfDateiName: string;
  aufgaben: ProbeTeilaufgabe[];
}

export interface ProbeUhrStand {
  restSekunden: number;
  gesamtSekunden: number;
  ueberzeitSekunden?: number;
  laeuft: boolean;
  pausiert: boolean;
  zeigeZeitProPunkt?: boolean;
}

export interface AufgabenMarkierung {
  fertig: boolean;
  flagge: boolean;
}

export interface EntwurfSpeicherStand {
  status: "gespeichert" | "speichert" | "ungespeichert";
  zeitstempel: string;
  pfadHinweis?: string;
}

export interface ProbeSchreibAnsichtProps {
  zustand?: AnsichtZustand;
  pruefung: ProbePruefungDaten | null;
  phase: ProbePhase;
  uhr: ProbeUhrStand;
  antwortenMap: Record<string, string>;
  fotosMap?: Record<string, ProbeFotoAnhang[]>;
  flaggen: Record<string, AufgabenMarkierung>;
  aktiveAufgabeId?: string;
  antwortModus?: AntwortModus;
  entwurfStand?: EntwurfSpeicherStand;
  ladeText?: string;
  fehlerText?: string;
  onAufgabeWaehlen?: (aufgabeId: string) => void;
  onAntwortAendern: (aufgabeId: string, text: string) => void;
  onMarkierungAendern: (aufgabeId: string, markierung: AufgabenMarkierung) => void;
  onFotoAnhaengen: (aufgabeId: string, quelle?: "datei" | "kamera" | "tablet") => void;
  onFotoEntfernen?: (aufgabeId: string, fotoId: string) => void;
  onPauseToggle: () => void;
  onZeitAnzeigeWechseln?: () => void;
  onWeiterrechnen?: () => void;
  onAbgeben: () => void;
  onNeuStarten?: () => void;
  onFehlerAktion?: () => void;
}

/* ---- C) Mündliche Prüfung (Feynman-Prüfer-Modus) ---- */

export type MuendlichThemenWahl = "ganzes_fach" | "wahrscheinlich" | "schwach" | "eigene";
export type MuendlichStil = "locker" | "pruefer" | "streng";
export type MuendlichEingabe = "stimme" | "tippen";
export type MuendlichDauer = 15 | 30 | 45 | 0;
export type MuendlichStand = "sitzt" | "wacklig" | "nicht";

export interface MuendlichThemaOption {
  name: string;
  standLabel: "A" | "H" | "C" | "Offen";
  wahrscheinlichkeit: string;
}

export interface MuendlichKonfig {
  fach: string;
  themenWahl: MuendlichThemenWahl;
  ausgewaehlteThemen: string[];
  stil: MuendlichStil;
  dauerMin: MuendlichDauer;
  eingabe: MuendlichEingabe;
  mitWhiteboard: boolean;
  blindesLos: boolean;
}

export interface MuendlichStartProps {
  zustand?: AnsichtZustand;
  verfuegbareFaecher: string[];
  themenOptionen: MuendlichThemaOption[];
  konfig: MuendlichKonfig;
  fehlerText?: string;
  onKonfigAendern: (konfig: MuendlichKonfig) => void;
  onStarten: (konfig: MuendlichKonfig) => void;
  onFehlerAktion?: () => void;
}

export interface MuendlichVerlaufEintrag {
  id: string;
  rolle: "pruefer" | "lernender";
  text: string;
  zeitLabel: string;
  art?: "frage" | "nachfrage" | "umformuliert" | "antwort" | "uebersprungen";
  thema?: string;
}

export interface MuendlichAktuelleFrage {
  nr: number;
  gesamt: number;
  thema: string;
  frage: string;
  nachfrageNr: number;
  maxNachfragen: number;
}

export interface MuendlichSitzungFehler {
  meldung: string;
  typ: "mikrofon" | "ki";
}

export interface MuendlichSitzungProps {
  zustand?: AnsichtZustand;
  fach: string;
  stil: MuendlichStil;
  modus: MuendlichEingabe;
  blindesLos?: boolean;
  mitWhiteboard?: boolean;
  restSekunden: number | null;
  pausiert: boolean;
  mikroAktiv: boolean;
  vorlesenAn: boolean;
  verlauf: MuendlichVerlaufEintrag[];
  aktuelleFrage: MuendlichAktuelleFrage | null;
  transkriptLive: string;
  prueferDenkt?: boolean;
  fehler?: MuendlichSitzungFehler | null;
  onModusWechseln: (modus: MuendlichEingabe) => void;
  onMikroToggle: () => void;
  onVorlesenToggle: () => void;
  onPauseToggle: () => void;
  onTranskriptAendern: (text: string) => void;
  onAntwortSenden: (text: string) => void;
  onWeiterOhneAntwort: () => void;
  onUmformulieren: () => void;
  onBeenden: () => void;
  onFehlerAktion?: () => void;
}

export interface MuendlichBewertung {
  id: string;
  thema: string;
  stand: MuendlichStand;
  urspruenglicherStand: MuendlichStand;
  staerke: string;
  luecke: string;
  musterAntwort?: string;
  vorherStand?: "A" | "H" | "C" | "Offen";
}

export interface MuendlichProtokollProps {
  zustand?: AnsichtZustand;
  fach: string;
  stil: MuendlichStil;
  dauerSekunden: number;
  datumLabel: string;
  fazit: string;
  bewertungen: MuendlichBewertung[];
  verlauf?: MuendlichVerlaufEintrag[];
  uebernommen?: boolean;
  lueckenEingeplant?: boolean;
  fehlerText?: string;
  onStandAendern: (bewertungId: string, stand: MuendlichStand) => void;
  onUebernehmen: () => void;
  onLueckenEinplanen: () => void;
  onNeuePruefung: () => void;
  onFehlerAktion?: () => void;
}
