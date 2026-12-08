import type { BrettApi } from "../../brett/api";
import type { ChatFrageDaten } from "../../brett/chat";
import type { AnsichtId } from "../../layout/ansichten";
import type { Austausch } from "../../tutor/typen";
import type { BrettStand } from "../../../../typen/BrettStand";

// Dev walk-throughs with the real view (8. 12.): a walk-through is a list of steps, each one says
// what the real building blocks show (page, board, talk, open question, a window). Nothing is read
// from or written to a vault. Dev only, never in a release.

export type Fenster = "start" | "start-uebung" | "messen" | "bereit" | "abschluss-lektion" | "abschluss-uebung";

export interface Schritt {
  name: string;
  /** One calm line for him: what this step is about. */
  hinweis: string;
  /** What runs behind this step and is not on screen: for him to see, and the order for the builders. */
  dahinter?: string[];
  ansicht: AnsichtId;
  brett?: Kacheln;
  verlauf: Austausch[];
  frage?: Omit<ChatFrageDaten, "brett">;
  fenster?: Fenster;
  /** What runs in the background, as the dots in the middle of the header: preparing, ready, or needing him. */
  /** What runs in the background, as marks in the header: kind and its words. */
  symbole?: ["laeuft" | "bereit" | "wartet", string][];
  /**
   * Where it goes from here, by what he clicks or says: a part of his answer → the name of the step.
   * `"*"` is every other answer and the button „Weiter“; without it the next step in the list.
   */
  wege?: Record<string, string>;
}

export const SPIEL_BRETT = "spiel-brett";

const t = (frage: string, antwort: string): Austausch => ({ frage, antwort });

/**
 * One tile as the concept has it (8. 12.): a fixed, large HTML tile the tutor only points at, not
 * board elements he places. `versionen` are its explanations so far, the last one shows; `neben`
 * stands to its right (missing prior knowledge); `verdeckt` blurs it while a question is open.
 */
export interface Kachel {
  n?: number;
  titel: string;
  versionen: string[];
  bild?: "brechung" | "brewster";
  neben?: boolean;
  verdeckt?: boolean;
  /** A board the tutor draws on, as a tile of the same page (not a window beside it). */
  tafel?: boolean;
  /** The real solution sheet (brett/kacheln/Loesungsblatt), with this many lines uncovered. */
  blatt?: number;
  /** In the sheet: step 3 written out as a chain (he was stuck there), a note of the tutor at line 2. */
  lang?: boolean;
  notiz?: string;
  /** A column of its own beside the task (theory), not the small side tile. */
  spalte?: boolean;
  /** A page of the main script, opened beside the task. */
  seite?: number;
}
export interface Kacheln {
  titel: string;
  kacheln: Kachel[];
}
const kachel = (n: number, titel: string, text: string, bild?: Kachel["bild"]): Kachel => ({ n, titel, versionen: [text], bild });
const brett = (titel: string, ...kacheln: Kachel[]): Kacheln => ({ titel, kacheln });
const zu = (k: Kachel): Kachel => ({ ...k, verdeckt: true });

const K1 = kachel(
  1,
  "Snellius: Brechung an der Grenze",
  "Licht trifft schräg auf die Grenze zwischen zwei Stoffen. Ein Teil wird **reflektiert**, ein Teil geht hinein und wird **gebrochen**.\n\n- Winkel misst man immer zum **Lot**, nicht zur Fläche.\n- Ins dichtere Medium (größeres $n$) knickt der Strahl **zum Lot hin**.\n- Der reflektierte Strahl geht unter demselben Winkel weg, wie er ankam.\n\n$$n_1 \\sin\\alpha = n_2 \\sin\\beta$$\n\nLuft: $n_1 \\approx 1$. Glas: $n_2 \\approx 1{,}5$.",
  "brechung",
);
const K2 = kachel(
  2,
  "Brewster-Winkel",
  "Bei einem bestimmten Einfallswinkel stehen reflektierter und gebrochener Strahl **senkrecht** aufeinander.\n\n- Dann fehlt im Reflex der Anteil, der **parallel** zur Einfallsebene schwingt.\n- Der Reflex ist ganz **senkrecht** polarisiert.\n\n$$\\theta_B + \\beta = 90^\\circ \\quad\\Rightarrow\\quad \\tan\\theta_B = \\frac{n_2}{n_1}$$\n\nLuft auf Glas: $\\theta_B \\approx 56^\\circ$.",
  "brewster",
);
const K2v3: Kachel = {
  ...K2,
  versionen: [
    K2.versionen[0],
    "Zweiter Anlauf, über die Formel: Setze $\\beta = 90^\\circ - \\theta_B$ in Snellius ein. Aus $\\sin\\beta$ wird $\\cos\\theta_B$, und es bleibt\n\n$$\\tan\\theta_B = \\frac{n_2}{n_1}$$",
    "Dritter Anlauf, über das Bild: Das Licht bringt die **Dipole im Glas** zum Schwingen, quer zum gebrochenen Strahl.\n\n- Ein Dipol strahlt **nicht** in seine eigene Achse.\n- Beim Brewster-Winkel zeigt genau diese Achse in die Richtung des Reflexes.\n- Also kommt dort vom parallelen Anteil nichts an.\n\n$$\\theta_B + \\beta = 90^\\circ$$",
  ],
};
const K3 = kachel(3, "Polarisation", "Beim Brewster-Winkel ist das reflektierte Licht ganz **senkrecht** zur Einfallsebene polarisiert.\n\n- Darum nehmen Polfilter Spiegelungen auf Wasser und Glas weg.\n- Bei anderen Winkeln ist der Reflex nur **teilweise** polarisiert.");
// The board beside tile 2 (8. 12.): the versions belong to the board; only when it sits does it become the tile.
const TAFEL1: Kachel = { titel: "Tafel · Brewster-Winkel", neben: true, tafel: true, versionen: ["Der Strahl trifft die Grenze, ein Teil geht hinein, ein Teil kommt zurück."] };
const TAFEL3: Kachel = { ...TAFEL1, versionen: [TAFEL1.versionen[0], "Beim Brewster-Winkel stehen Reflex und gebrochener Strahl **genau senkrecht** aufeinander.", K2v3.versionen[2]] };
const K2NEU: Kachel = { ...K2, versionen: [K2.versionen[0], K2v3.versionen[2]] };
const NEBEN: Kachel = { titel: "Nebenbei · Tangens", neben: true, versionen: ["$$\\tan\\theta = \\frac{\\text{Gegenkathete}}{\\text{Ankathete}} = \\frac{\\sin\\theta}{\\cos\\theta}$$"] };
const LEKTION = "Polarisation durch Reflexion";

// The task stands in its solution sheet (8. 12.): statement and sketch on top, the lines grow below.
const A = (zeilen: number, mit: Partial<Kachel> = {}): Kachel => ({ n: 1, titel: "Aufgabe 3b", versionen: ["Unpolarisiertes Licht fällt unter $\\alpha = 30^\\circ$ aus Luft auf Glas mit $n = 1{,}5$.\n\n**Welcher Anteil wird reflektiert?**"], bild: "brechung", blatt: zeilen, ...mit });
const TAFEL: Kachel = { titel: "Tafel · Zwischenfrage", neben: true, tafel: true, versionen: [""] };
const THEORIE: Kachel = { titel: "Theorie · senkrecht und parallel", neben: true, spalte: true, versionen: ["**Senkrecht (s)** und **parallel (p)** meinen die Schwingung des Feldes zur Einfallsebene.\n\n- Unpolarisiert heißt: je zur Hälfte s und p.\n- Jeder Anteil hat seinen eigenen Koeffizienten, $r_s$ und $r_p$."] };
const SKRIPT: Kachel = { titel: "Skriptum · 8.3 Fresnel-Formeln", neben: true, spalte: true, seite: 212, versionen: ["**8.3 Reflexion an der Grenzfläche**\n\nUnpolarisiertes Licht denkt man sich als zwei gleich starke Anteile: **senkrecht** und **parallel** zur Einfallsebene. Jeder Anteil wird für sich reflektiert.\n\n$$R = \\tfrac12\\left(r_s^2 + r_p^2\\right)$$\n\n*Lies bis zum Ende des Absatzes, dann versuch den Ansatz noch einmal.*"] };
const UEBUNG = "Blatt 7 · Aufgabe 3";

export const DURCHLAEUFE: Record<string, Schritt[]> = {
  Lektion: [
    { name: "Ankommen", ansicht: "heute", hinweis: "Du bist auf Home, der Tutor steht rechts und schlägt eins vor. Unter „Geplant“ kannst du die Lektion auch selbst anklicken.", dahinter: ["Plan lesen: was steht heute an", "Cortex fragen: was kann er dazu schon", "Einen Vorschlag machen, nicht mehrere"], verlauf: [t("", "Heute steht Optik an: Polarisation durch Reflexion. Soll ich die Lektion vorbereiten?")], frage: { frage: "spiel-l0", text: "Lektion vorbereiten?", optionen: [{ text: "Ja, vorbereiten" }, { text: "Etwas anderes" }] }, symbole: [["bereit", "Karten · bereit"], ["laeuft", "Übung 3 · baut 2 von 4"]] },
    { name: "Vorbereiten", ansicht: "heute", hinweis: "Das echte Start-Fenster der Lektion: Quellen, Seiten, Sprache, Nähe, Genauigkeit, Modell. Deine Knöpfe gehen, aber es wird nichts Echtes vorbereitet: „Vorbereiten“ zeigt kurz den Fortschritt und geht dann zum nächsten Schritt.", dahinter: ["Quellen beim Anhaken schon einlesen (Fortschritt im Fenster)", "Angaben an den Helfer geben, der vorbereitet", "Fenster zu, er bleibt auf Home, Symbol oben läuft"], verlauf: [t("Ja, los.", "Gut. Sag mir im Fenster, woraus und wie genau.")], fenster: "start", symbole: [["wartet", "Brewster-Winkel · Angaben fehlen"], ["laeuft", "Übung 3 · baut 3 von 4"]] },
    { name: "Messen", ansicht: "heute", hinweis: "Vor dem Bauen prüft ein Helfer kurz nach, was du noch weißt. Die Marke oben ruft dich: Klick sie an, dann kommt das Fenster. Du kannst es wegklicken und wieder holen.", dahinter: ["Helfer liest die Quelle und kennt das Thema", "Cortex fragen: was davon sitzt, was ist alt", "Zwei bis drei echte Prüffragen stellen, keine Selbsteinschätzung", "Ergebnis an den Cortex zurückmelden", "Der Tutor-Chat bleibt dabei frei"], verlauf: [t("", "Heute steht Optik an: Polarisation durch Reflexion. Soll ich die Lektion vorbereiten?"), t("Ja, los.", "Ich bereite vor. Zwei kurze Fragen kommen gleich in einem Fenster.")], fenster: "messen", symbole: [["wartet", "Brewster-Winkel · braucht dich"], ["laeuft", "Übung 3 · baut 3 von 4"]] },
    { name: "Baut fertig", ansicht: "heute", hinweis: "Nach dem Abgeben geht das Fenster zu. Der Helfer passt die Lektion an deine Antworten an, die Marke oben läuft weiter. Das darf einen Moment dauern.", dahinter: ["Antworten auswerten und an den Cortex melden", "Kacheln an das anpassen, was fehlt (hier: Tangens als Nebenkachel)", "Marke oben zeigt den Stand, er bleibt auf Home"], verlauf: [t("Ja, los.", "Danke. Ich passe die Lektion an deine Antworten an.")], symbole: [["laeuft", "Brewster-Winkel · passt die Kacheln an"], ["laeuft", "Übung 3 · baut 3 von 4"]] },
    { name: "Bereit", ansicht: "heute", hinweis: "Die Lektion ist fertig gebaut. Du bleibst auf Home. Die Marke oben ist grün: Ein Klick darauf zeigt den kleinen Plan mit „Los“. Kein großes Fenster.", dahinter: ["Kacheln fertig bauen: kürzester Weg von „kann er“ zu „Ziel“", "Je Kachel Denkfrage und Nachhaken vorbereiten", "Symbol oben leuchtet auf, er bleibt auf Home"], verlauf: [t("Ja, los.", "Ich bereite vor. Zwei kurze Fragen kommen gleich in einem Fenster.")], symbole: [["bereit", "Brewster-Winkel · bereit"], ["bereit", "Übung 3 · bereit"]] },
    { name: "Denkfrage 1", ansicht: "tutor", hinweis: "Der Tutor zeigt nicht gleich alles. Erst fragt er, was du denkst. Die Kachel ist da, aber noch verschwommen.", brett: brett(LEKTION, zu(K1)), dahinter: ["Jede Kachel beginnt mit einer Frage aus der Vorbereitung, nie mit der Formel", "Frage bleibt fest über dem Feld, klicken oder sagen", "Antwort merken, erst dann aufdecken"], verlauf: [t("", "Wir fangen bei dem an, was du schon kennst. Erst eine Frage, dann die Kachel.")], frage: { frage: "spiel-f0", text: "Was denkst du: Licht geht schräg von Luft in Glas. Wohin knickt der Strahl?", optionen: [{ text: "Zum Lot hin", erklaerung: "Genau. Warum, steht auf der Kachel." }, { text: "Vom Lot weg" }, { text: "Gar nicht" }, { text: "Weiß ich nicht" }] } },
    { name: "Kachel 1", ansicht: "tutor", hinweis: "Jetzt deckt der Tutor die Kachel auf und hakt nach: „Bist du sicher? Was wäre, wenn …“. In der App zeigt er dabei mit dem Zeiger auf die Stelle; Schieber und 3D-Ansichten gehören auch in eine Kachel, hier ist es vereinfacht.", brett: brett(LEKTION, K1), dahinter: ["Tutor sagt nur „zeig Kachel 1“, platziert nichts selbst", "Kachel ist fest gebaut, groß, nummeriert", "Zeiger des Tutors auf die Stelle, über die er spricht", "Nachhaken: „Bist du sicher?“ mit einer Gegenfrage", "Kachel darf Schieber oder ein Applet (auch 3D) enthalten"], verlauf: [t("Zum Lot hin.", "Richtig. Bist du sicher? Was wäre, wenn das Licht aus dem Glas herauskommt?"), t("Dann vom Lot weg.", "Genau. Das ist Snellius, schau auf die Formel in Kachel 1.")] },
    { name: "Denkfrage 2", ansicht: "tutor", hinweis: "Wieder zuerst eine Frage, die hinführt. Die nächste Kachel steht verschwommen darunter.", brett: brett(LEKTION, K1, zu(K2)), dahinter: ["Frage und Antworten kommen aus der Vorbereitung", "Frage bleibt fest über dem Feld, Chat läuft darüber weiter", "Antwort prüfen, bei falsch nachhaken statt auflösen", "Ergebnis je Kachel merken"], verlauf: [t("", "Weiter. Stell dir vor, Reflex und gebrochener Strahl stehen genau senkrecht aufeinander.")], frage: { frage: "spiel-f1", text: "Was denkst du: Was passiert mit dem reflektierten Licht, wenn Reflex und gebrochener Strahl genau senkrecht aufeinander stehen?", optionen: [{ text: "Es wird heller" }, { text: "Ein Teil der Schwingung fehlt darin", erklaerung: "Genau. Welcher Teil, zeigt die nächste Kachel." }, { text: "Es verschwindet ganz" }, { text: "Weiß ich nicht" }, { text: "Das Vorherige ist mir noch nicht klar" }] }, wege: { "Weiß ich nicht": "Nachhaken", Vorherige: "Vorheriges unklar", "*": "Kachel 2" } },
    { name: "Nachhaken", ansicht: "tutor", hinweis: "Abzweig: Du hast „Weiß ich nicht“ gewählt. Der Tutor löst nicht auf, er gibt einen kleineren Schritt.", dahinter: ["„Weiß ich nicht“ ist kein Fehler, wird aber gemerkt", "Kleinere Frage aus der Vorbereitung nehmen, nicht die Lösung sagen"], brett: brett(LEKTION, K1, zu(K2)), verlauf: [t("Weiß ich nicht.", "Kein Problem, kleiner Schritt: Licht ist eine Schwingung quer zur Richtung. Kann ein Dipol in seine eigene Schwingungsrichtung abstrahlen?")], frage: { frage: "spiel-f1b", text: "Strahlt ein Dipol in seine eigene Achse?", optionen: [{ text: "Ja" }, { text: "Nein", erklaerung: "Genau, und das nutzt die nächste Kachel." }, { text: "Weiß ich nicht" }] }, wege: { "*": "Kachel 2" } },
    { name: "Vorheriges unklar", ansicht: "tutor", hinweis: "Abzweig: Du sagst bei der Folgefrage, dass du das Vorherige noch nicht verstanden hast. Der Tutor geht nicht weiter, sondern bei Kachel 1 tiefer, mit einer Tafel daneben. Du brauchst also keinen Knopf „verstanden“: Die Folgefrage ist der Übergang, und deine Antwort entscheidet.", brett: brett(LEKTION, K1, { ...TAFEL1, titel: "Tafel · Brechung", versionen: ["Im Glas ist das Licht langsamer. Die Seite des Strahls, die zuerst eintaucht, bremst zuerst: der Strahl schwenkt **zum Lot**."] }), dahinter: ["Jede Folgefrage hat die Antwort „Das Vorherige ist mir noch nicht klar“ (auch gesprochen)", "Dann nicht weiter, sondern Tafel neben die vorige Kachel", "Kein eigener „Verstanden“-Knopf: weiter geht es über die Folgefrage", "Vermerken: Kachel 1 brauchte einen zweiten Anlauf"], verlauf: [t("Das Vorherige ist mir noch nicht klar.", "Gut, dass du es sagst. Dann bleiben wir bei Kachel 1, ich zeichne es dir daneben auf.")], wege: { "*": "Denkfrage 2" } },
    { name: "Kachel 2", ansicht: "tutor", hinweis: "Die nächste Kachel kommt darunter, das Whiteboard fährt hin.", brett: brett(LEKTION, K1, K2), dahinter: ["Nächste Kachel erst nach der Antwort", "Whiteboard folgt dem Tutor zur neuen Kachel", "Antwort geht in den Cortex-Stand der Kachel"], verlauf: [t("Ein Teil der Schwingung fehlt darin.", "Richtige Richtung. Kachel 2 zeigt, welcher Teil und bei welchem Winkel.")] },
    { name: "Verstehe ich nicht", ansicht: "tutor", hinweis: "Du verstehst die Kachel nicht. Der Tutor macht rechts daneben eine schnelle Tafel und erklärt es dort anders. Das Whiteboard fährt zur Tafel.", brett: brett(LEKTION, K1, K2, TAFEL1), dahinter: ["Tutor legt eine Tafel rechts neben die Kachel (schnell: Ziel 2 bis 4 Sekunden)", "Whiteboard folgt zur Tafel", "Die Kachel selbst bleibt, wie sie ist"], verlauf: [t("Ich verstehe die Kachel nicht.", "Dann zeichne ich es dir auf, rechts neben Kachel 2.")] },
    { name: "Noch ein Anlauf", ansicht: "tutor", hinweis: "Sitzt es noch nicht, ändert der Tutor die Tafel: Version 2, Version 3. Die Nummern stehen an der Tafel, du kannst zurückgehen.", brett: brett(LEKTION, K1, K2, TAFEL3), dahinter: ["Neue Erklärung = neue Version der Tafel, nicht der Kachel", "Alte Versionen bleiben an der Tafel abrufbar (1, 2, 3)", "Versionen zählen (geht in den Abschluss)"], verlauf: [t("Immer noch nicht.", "Dann mit dem rechten Winkel: Version 2."), t("Und warum fehlt dann ein Teil?", "Version 3: der Dipol im Glas strahlt nicht in seine eigene Achse.")] },
    { name: "Tafel wird Kachel", ansicht: "tutor", hinweis: "Jetzt sitzt es. Erst jetzt schiebt der Tutor die Tafel hinüber: Sie wird die neue Kachel 2. Die alte Fassung bleibt als frühere Version abrufbar.", brett: brett(LEKTION, K1, K2NEU), dahinter: ["Erst wenn er es verstanden hat: Tafel in die Kachel umwandeln", "Alte Kachel bleibt als Version 1 erhalten", "Tafel rechts verschwindet, Whiteboard fährt zurück zur Kachel"], verlauf: [t("Jetzt ja.", "Gut. Dann wird diese Erklärung deine Kachel 2.")] },
    { name: "Zwischenfrage", ansicht: "tutor", hinweis: "Fragst du etwas nebenbei, legt der Tutor eine kurze Tafel daneben. Sie ist vorübergehend und nimmt der Kachel keinen Platz weg.", brett: brett(LEKTION, K1, K2NEU, TAFEL), dahinter: ["Tutor entscheidet selbst, dass eine Tafel hilft", "Tafel liegt rechts neben der Kachel, auf derselben Fläche", "Sie ist nur vorübergehend und lässt sich wegnehmen", "Muss schnell gehen: Ziel 2 bis 4 Sekunden"], verlauf: [t("Wie liegen die zwei Strahlen genau zueinander?", "Ich zeichne es dir kurz auf, rechts neben Kachel 2.")] },
    { name: "Vorwissen fehlt", ansicht: "tutor", hinweis: "Fehlt etwas von früher, bleibt es als kleine Kachel rechts daneben stehen.", brett: brett(LEKTION, K1, K2NEU, NEBEN), dahinter: ["Erkennen: Frage gehört nicht zur Kachel, sondern zu Vorwissen", "Kleine Nebenkachel bauen und daneben lassen", "Lücke im Cortex vermerken"], verlauf: [t("Warum hier Tangens?", "Das gehört nicht zur Kachel, aber du brauchst es. Ich lege es daneben.")] },
    { name: "Weitere Kacheln", ansicht: "tutor", hinweis: "So geht es Kachel für Kachel weiter (3, 4, 5 …), jede mit Frage, Aufdecken und Nachhaken. Hier nur Kachel 3 als Beispiel, erst nach der letzten kommt der Abschluss.", brett: brett(LEKTION, K1, K2NEU, NEBEN, K3), dahinter: ["Alle geplanten Kacheln der Reihe nach, keine wird übersprungen", "Abschluss erst nach der letzten Kachel oder wenn er aufhören will"], verlauf: [t("", "Weiter mit Kachel 3: Was macht ein Polfilter mit so einem Reflex?")] },
    { name: "Abschluss", ansicht: "tutor", hinweis: "Ein klarer Schlusspunkt. Der Tutor sieht dasselbe Fenster.", brett: brett(LEKTION, K1, K2NEU, NEBEN, K3), dahinter: ["Je Kachel auswerten: sitzt oder nochmal", "Karten vorschlagen (höchstens wenige)", "Cortex aktualisieren", "Sitzung eintragen", "Der Tutor bekommt den Inhalt des Fensters als Daten"], verlauf: [t("", "Geschafft. Kachel 2 hat drei Anläufe gebraucht, die hole ich morgen kurz wieder hoch.")], fenster: "abschluss-lektion" },
  ],
  Übung: [
    { name: "Ankommen", ansicht: "heute", hinweis: "Du bist auf Home. Unter „Geplant“ steht das Übungsblatt, ein Klick darauf startet es. Oder du sagst es dem Tutor.", dahinter: ["Plan lesen: welches Blatt steht an", "Einen Vorschlag machen"], verlauf: [t("", "Heute steht Blatt 7 an, Aufgabe 3. Soll ich die Übung vorbereiten?")], frage: { frage: "spiel-ua", text: "Übung vorbereiten?", optionen: [{ text: "Ja, vorbereiten" }, { text: "Etwas anderes" }] } },
    { name: "Vorbereiten", ansicht: "heute", hinweis: "Das echte Start-Fenster der Übung: Blatt, Aufgaben, Womit anfangen, Wer rechnet, Zeitdruck, Modell. Deine Knöpfe gehen, aber es wird nichts Echtes vorbereitet: „Vorbereiten“ zeigt kurz den Fortschritt und geht dann zum nächsten Schritt.", dahinter: ["Blatt beim Anhaken schon einlesen (Fortschritt im Fenster, nur wenn nötig)", "Je Aufgabe Lösungsweg und Feynman-Punkte vorbereiten", "Fenster zu, er bleibt auf Home, Marke oben läuft"], verlauf: [t("Ja, die Übung.", "Gut. Sag mir im Fenster, welches Blatt und wie.")], fenster: "start-uebung", symbole: [["laeuft", "Übung 3 · liest das Blatt"]] },
    { name: "Messen", ansicht: "heute", hinweis: "Wie bei der Lektion: Vor dem Start prüft ein Helfer kurz nach, was du von der Theorie noch weißt. Kommt nur, wenn Theorie dabei ist.", dahinter: ["Nur wenn „Erst die Theorie“ gewählt ist oder der Cortex Lücken meldet", "Zwei bis drei echte Prüffragen, keine Selbsteinschätzung", "Ergebnis an den Cortex zurückmelden"], verlauf: [t("Ja, die Übung.", "Ich bereite vor. Zwei kurze Fragen kommen gleich in einem Fenster.")], fenster: "messen", symbole: [["wartet", "Übung 3 · braucht dich"]] },
    { name: "Bereit", ansicht: "heute", hinweis: "Die Übung ist vorbereitet, die Marke oben ist grün: Ein Klick darauf zeigt den kleinen Plan mit „Los“. Der Tutor schreibt hier noch nichts: Er bekommt erst einen Anstoß, wenn du startest.", dahinter: ["Marke oben wird grün, er bleibt auf Home", "Weg nach seiner Wahl: Theorie zuerst oder gleich die Aufgabe"], verlauf: [], symbole: [["bereit", "Übung 3 · bereit"]] },
    { name: "Start", ansicht: "tutor", hinweis: "Du hast gestartet und bist auf der Seite der Übung. Erst jetzt bekommt der Tutor seinen Anstoß und schreibt. Je nach Antwort geht es über die Theorie oder direkt zur Aufgabe (darum springt die Schrittnummer: die Abzweige zählen mit).", brett: brett(UEBUNG, zu(A(0))), dahinter: ["Klick auf die grüne Marke öffnet die Seite der Übung", "Erst dann den Tutor anstoßen (kein Text vorher im Chat)", "Weg nach seiner Wahl: Theorie zuerst oder gleich die Aufgabe"], verlauf: [t("", "Los geht es mit Blatt 7, Aufgabe 3. Wie willst du anfangen?")], frage: { frage: "spiel-u0", text: "Womit anfangen?", optionen: [{ text: "Direkt zur Aufgabe" }, { text: "Erst kurz die Theorie dazu" }] }, wege: { Theorie: "Theorie zuerst", "*": "Aufgabe" } },
    { name: "Theorie zuerst", ansicht: "tutor", hinweis: "Abzweig: Du hast „Erst die Theorie“ gewählt. Die Theorie steht in ihrer eigenen Spalte rechts, die Aufgabe links ist noch zugedeckt.", dahinter: ["Theorie zur Aufgabe ist beim Vorbereiten mitgebaut", "Läuft wie eine kleine Lektion: Kachel, Denkfrage, Check-in", "Danach dieselbe Aufgabe wie im anderen Weg"], brett: brett(UEBUNG, zu(A(0)), THEORIE), verlauf: [t("Erst kurz die Theorie dazu.", "Gut. Zuerst: Was heißt senkrecht und parallel zur Einfallsebene? Schau auf die Kachel.")] },
    { name: "Aufgabe", ansicht: "tutor", hinweis: "Die Aufgabe steht im Lösungsblatt: oben Angabe und Skizze mit den Winkeln, darunter wachsen die Zeilen.", brett: brett(UEBUNG, A(0)), dahinter: ["Angabe aus dem Blatt übernehmen, Skizze dazu bauen (welcher Winkel ist wo)", "Lösungsblatt ist vorbereitet, aber noch zugedeckt"], verlauf: [t("", "Lies die Aufgabe. Wie würdest du anfangen?")] },
    { name: "Ansatz", ansicht: "tutor", hinweis: "Kein Ankreuzen: Du sagst deinen Ansatz, der Tutor gibt nur die Richtung.", brett: brett(UEBUNG, A(1)), dahinter: ["Seinen Ansatz mit dem vorbereiteten Weg vergleichen", "Nur Richtung sagen, nichts vorrechnen", "Passende Zeile im Lösungsblatt aufdecken"], verlauf: [t("Erst den Winkel im Glas, dann Fresnel.", "Richtige Richtung. Der Winkel steht schon auf dem Blatt, rechne weiter.")] },
    { name: "Ansatz daneben", ansicht: "tutor", hinweis: "Derselbe Schritt, wenn dein Ansatz nicht stimmt: Der Tutor sagt nicht die Lösung, nur in welche Richtung du denken sollst. Das Blatt deckt nichts auf.", brett: brett(UEBUNG, A(0)), dahinter: ["Ansatz mit dem vorbereiteten Weg vergleichen: passt nicht", "Nur die Richtung nennen, nichts aufdecken", "Vermerken: Ansatz erst im zweiten Anlauf"], verlauf: [t("Ich nehme einfach R = r².", "Denk in Richtung: Das Licht ist unpolarisiert. Was heißt das für die zwei Schwingungsrichtungen?")] },
    { name: "Wieder daneben", ansicht: "tutor", hinweis: "Auch der zweite Ansatz passt nicht. Der Tutor bietet die Stelle im Hauptskriptum an. Du entscheidest: jetzt lesen oder später.", brett: brett(UEBUNG, A(0)), dahinter: ["Zweiter Ansatz passt wieder nicht", "Passende Stelle im Hauptskriptum suchen (Kapitel, Seite)", "Anbieten, nicht aufzwingen: jetzt oder später", "„Später“ als offenen Punkt für den Abschluss merken"], verlauf: [t("Dann R = r_s².", "Noch nicht. Im Skriptum steht es in Kapitel 8.3, Seite 212. Willst du es kurz lesen?")], frage: { frage: "spiel-u2", text: "Kapitel 8.3 im Skriptum lesen?", optionen: [{ text: "Ja, jetzt lesen" }, { text: "Später" }] }, wege: { Später: "Rechenfehler", "*": "Im Skriptum lesen" } },
    { name: "Im Skriptum lesen", ansicht: "tutor", hinweis: "Die Seite aus dem Hauptskriptum steht rechts neben der Aufgabe. Der Tutor sagt, welcher Absatz. Schreibweise und Formeln der ganzen Übung folgen diesem Skriptum.", brett: brett(UEBUNG, A(0), SKRIPT), dahinter: ["Seite des Hauptskriptums als eigene Spalte neben der Aufgabe öffnen: die echte PDF-Kachel (blättern, markieren)", "Klick ins PDF: das Rad blättert im PDF; Klick daneben: wieder das Whiteboard", "Der Zeiger des Tutors fährt zur Stelle, die er meint", "Tutor oder er nehmen das PDF wieder weg, es darf auch stehen bleiben", "Absatz markieren, den er lesen soll", "Danach denselben Ansatz noch einmal fragen", "Hauptskriptum je Cortex: in Dateien per Rechtsklick gesetzt"], verlauf: [t("Ja, jetzt lesen.", "Seite 212 ist offen. Lies den Absatz über unpolarisiertes Licht, dann sag mir den Ansatz noch einmal.")] },
    { name: "Rechenfehler", ansicht: "tutor", hinweis: "Du hast gerechnet, aber das Ergebnis stimmt nicht. Der Tutor rechnet nicht vor, er zeigt nur auf die Zeile, in der es auseinanderläuft.", brett: brett(UEBUNG, A(2)), dahinter: ["Sein Ergebnis mit dem Blatt vergleichen", "Die erste Zeile finden, die abweicht", "Nur auf die Zeile zeigen, nichts ersetzen", "Vermerken: Rechenfehler, nicht Verständnis"], verlauf: [t("Ich komme auf r_s = 0,24.", "Fast. Schau auf Zeile 2: Welches Vorzeichen steht vor dem Bruch?")] },
    { name: "Hänger", ansicht: "tutor", hinweis: "Du kommst nicht weiter. Der Tutor ersetzt den Schritt im Lösungsblatt durch eine ausführliche Fassung (Schritt 3 ist jetzt eine ganze Kette).", brett: brett(UEBUNG, A(3, { lang: true })), dahinter: ["Erkennen, an welchem Schritt er hängt", "Diesen Schritt im Lösungsblatt ersetzen: ausführlicher, Zeile für Zeile", "Die kurze Fassung bleibt als frühere Version erhalten", "Vermerken: Schritt mit Hilfe"], verlauf: [t("Bei r_p komme ich nicht weiter.", "Ich schreibe dir Schritt 3 auf dem Blatt ausführlich hin. Schau drauf.")] },
    { name: "Zeile erklären", ansicht: "tutor", hinweis: "Du fragst zu einer Zeile nach. Die Erklärung bleibt als Notiz direkt an dieser Zeile stehen, nicht nur im Chat.", brett: brett(UEBUNG, A(3, { lang: true, notiz: "Das Minus heißt: Die Welle wird beim Reflex um eine halbe Schwingung versetzt. Für $R$ zählt nur $r_s^2$." })), dahinter: ["Erkennen, welche Zeile gemeint ist", "Kurz erklären und als Notiz an die Zeile hängen", "Gehört es nicht aufs Blatt, wird es Theorie (nächster Schritt)"], verlauf: [t("Warum ist r_s negativ?", "Das Minus ist ein Phasensprung. Ich schreibe es dir an die Zeile.")] },
    { name: "Theorie fehlt", ansicht: "tutor", hinweis: "Der Tutor merkt selbst, dass etwas fehlt, und legt eine kleine Theorie in die Spalte daneben.", brett: brett(UEBUNG, A(3, { lang: true }), THEORIE), dahinter: ["Tutor erkennt selbst, dass Wissen fehlt", "Kurze Theorie-Kachel bauen (kleine Lektion, mit Check-in)", "Lücke im Cortex vermerken"], verlauf: [t("", "Dir fehlt der Unterschied zwischen senkrecht und parallel. Ich lege eine kurze Theorie daneben.")] },
    { name: "Tutor rechnet vor", ansicht: "tutor", hinweis: "Der andere Weg bei „Wer rechnet?“: Hast du „Der Tutor rechnet vor“ gewählt, deckt er das Blatt Zeile für Zeile selbst auf und erklärt dabei. Der Rest bleibt gleich.", brett: brett(UEBUNG, A(4), THEORIE), dahinter: ["Wahl aus dem Start-Fenster: Tutor rechnet vor", "Zeilen nacheinander aufdecken, jede kurz erklären", "Am Ende trotzdem „Erklär es mir“"], verlauf: [t("", "Ich rechne vor. Zeile 1: der Winkel im Glas aus Snellius."), t("", "Zeile 2 und 3: die zwei Koeffizienten. Zeile 4: der Mittelwert, weil das Licht unpolarisiert ist.")] },
    { name: "Erklär es mir", ansicht: "tutor", hinweis: "Am Ende erklärst du die Aufgabe. Der Tutor fragt nach wie ein Mitstudent.", brett: brett(UEBUNG, A(4, { lang: true }), THEORIE), dahinter: ["Feynman-Punkte aus der Vorbereitung abhaken", "Tutor fragt nach wie ein Mitstudent, nicht aufgezwungen"], verlauf: [t("", "Fertig gerechnet. Erklär mir die Aufgabe in deinen Worten: Warum zwei Koeffizienten?")], frage: { frage: "spiel-f2", form: "feynman", text: "Erklär mir die Aufgabe in deinen Worten.", optionen: [] } },
    { name: "Abschluss", ansicht: "tutor", hinweis: "Kurzer Check zu dem, was gehakt hat. Zu jeder Aufgabe bleibt ein schönes Blatt.", brett: brett(UEBUNG, A(4, { lang: true }), THEORIE), dahinter: ["Je Aufgabe: allein oder mit Hilfe", "Kurzer Check zu dem, was gehakt hat", "Schönes Blatt je Aufgabe ablegen", "Cortex aktualisieren, Sitzung eintragen"], verlauf: [t("", "Bei 3b hat Schritt 3 gehakt. Sonst sitzt das Blatt.")], fenster: "abschluss-uebung" },
  ],
  // 8. 12. night: binding a folder as a Cortex. The window is the played set-up (dev/spiel/CortexStart), opened from the right-click menu of a folder in Dateien; its steps move this list along.
  Cortex: [
    { name: "Ordner wählen", ansicht: "dateien", hinweis: "Du bist in Dateien. Rechtsklick auf einen Ordner, dann „Zum Cortex machen“. Bei einem Ordner, der schon ein Cortex ist, steht dort „neu einrichten“ und „entfernen“.", dahinter: ["Rechtsklick-Menü für Ordner (gab es bisher nicht)", "Prüfen, ob der Ordner schon ein Cortex ist oder in einem liegt"], verlauf: [] },
    { name: "Durchsehen", ansicht: "dateien", hinweis: "Der Tutor sieht den Ordner selbst durch: lesen, einsortieren, indexieren. Du siehst nur drei Zeilen, die nacheinander fertig werden. Schließt du das Fenster, läuft es oben als Symbol weiter.", dahinter: ["Jede Datei lesen und ihrer Art zuordnen (Skript, Übungsblatt, Folien, Altprüfung)", "Index bauen: Kapitel, Aufgaben, Seiten", "Vorschlag fürs Hauptskriptum und für prüfungsrelevant ableiten", "Läuft als Helfer im Hintergrund, Marke oben"], verlauf: [], symbole: [["laeuft", "Cortex · wird eingerichtet"]] },
    { name: "Fragen an dich", ansicht: "dateien", hinweis: "Hast du das Fenster geschlossen, ruft dich die Marke oben: darunter steht „Beantworten“. Was der Tutor nicht wissen kann: Fach, Projekt oder Research Area; Hauptskriptum; wer prüft; schriftlich oder mündlich; ob Taschenrechner, Cheat Sheet oder Formelsammlung erlaubt sind; wie du es können musst. Der Vorschlag ist schon eingetragen.", dahinter: ["Antworten am Cortex speichern, nicht in der Planung", "Die Planung liest sie nur (Gewicht, Reihenfolge, wie tief)", "Der Tutor richtet Schreibweise und Formeln nach dem Hauptskriptum", "Erlaubte Hilfsmittel steuern den Tutor: mit Taschenrechner kein Kopfrechnen verlangen, mit Formelsammlung keine Formeln abfragen", "Projekt und Research Area haben keine Prüfung: die Prüfungsfelder fallen weg"], verlauf: [], symbole: [["wartet", "Cortex · braucht dich"]] },
    { name: "Altprüfungen", ansicht: "dateien", hinweis: "Der Tutor zeigt, welche Altprüfungen er gefunden hat, mit Jahr. Du kannst alles richtigstellen: das Jahr, gleicher Prof, anderer Prof oder weiß nicht, eine falsch erkannte streichen, eine übersehene dazunehmen, nur einzelne Aufgaben nehmen, eine Anmerkung dazuschreiben (zum Beispiel „anderer Stil“). Gleicher Prof und neu zählt am meisten.", dahinter: ["Altprüfungen erkennen, Jahr und Prüfer aus Kopfzeile oder Dateiname lesen", "Gewicht je Altprüfung: gleicher Prof vor anderem, neu vor alt", "Seine Anmerkung je Altprüfung dem Tutor mitgeben (anderer Stil: Aufgaben nur zum Üben, nicht als Muster)", "Nur die genannten Aufgaben einer Altprüfung verwenden", "Übungsaufgaben von prüfungsnahen Aufgaben unterscheiden", "Zurückgehaltene Prüfungen nie öffnen"], verlauf: [], symbole: [["wartet", "Cortex · braucht dich"]] },
    { name: "Prüfungsrelevant", ansicht: "dateien", hinweis: "Der Tutor schlägt vor, was für die Prüfung zählt, du hakst ab. Erst je Datei, später je Kapitel.", dahinter: ["Auswahl am Cortex speichern", "Offen: je Datei oder je Kapitel (Frage 26)"], verlauf: [], symbole: [["wartet", "Cortex · braucht dich"]] },
    { name: "Cortex steht", ansicht: "dateien", hinweis: "Der Ordner ist ein Cortex: Er steht in der Cortex-Übersicht und auf Home in der Jahresplanung. Entfernen geht wieder über den Rechtsklick, die Dateien bleiben.", dahinter: ["Cortex anlegen, Ordner markieren", "Planung neu rechnen", "Entfernen löscht nur die Anbindung, nie Dateien und nie den Lernstand ohne Nachfrage"], verlauf: [t("", "Der Cortex steht. Soll ich gleich einen Plan dafür vorschlagen?")], symbole: [["bereit", "Cortex · eingerichtet"]] },
  ],
};

/**
 * Notes to him, as numbered buttons in the strip: a question I have, or a fix I made. A click leads
 * to the step it is about (and may press something there) and shows the note; he answers
 * „Frage 1: …“ or „Fix 2: …“ and crosses it off.
 */
export interface Merker {
  /** "Frage": I need his answer (A or B). "Fix": something I changed; he only speaks up if it is wrong. */
  art: "Frage" | "Fix";
  /** One count for both kinds, never given twice: „14“ is one thing for good, whatever was crossed off. */
  nr: number;
  text: string;
  lauf: string;
  schritt: string;
  /** Pressed once the step stands, e.g. a tab of Home. */
  klick?: string;
  /** What it is about on the page: lights up for a moment. */
  zeig?: string;
}
const JAHR = '[data-testid="reiter-monat"]';
export const MERKER: Merker[] = [
  { art: "Fix", nr: 1, text: "Home: Reiter ganz oben, daneben Datum und Kalenderwoche (klein). Uhr und Begrüßung sind weg.", lauf: "Lektion", schritt: "Ankommen", zeig: ".heute-kopf" },
  { art: "Fix", nr: 2, text: "Home: Die Kette bleibt in der Mitte. Klick auf einen Punkt: Die Karte kommt darunter und verschiebt nichts.", lauf: "Lektion", schritt: "Ankommen", zeig: ".lichterkette" },
  { art: "Fix", nr: 4, text: "Oben rechts: der Mond für „Schluss für heute“ ganz rechts, Feedback unten links bei den Einstellungen. Bei Schluss und Check-in sind Verlauf und Tutor weg.", lauf: "Lektion", schritt: "Ankommen", zeig: ".kopf-mond" },
  { art: "Fix", nr: 5, text: "Plan unter einer Marke: „Abbrechen“ ist klein und schließt den Plan.", lauf: "Lektion", schritt: "Baut fertig", zeig: ".spiel-marken" },
  { art: "Fix", nr: 6, text: "Nachprüfen: Haken und Kreuz stehen beide rechts, grün und rot. Der Knopf ist unten rechts.", lauf: "Lektion", schritt: "Messen" },
  { art: "Fix", nr: 7, text: "Nach Kachel 2 geht es mit Kachel 3 weiter, erst danach kommt der Abschluss.", lauf: "Lektion", schritt: "Weitere Kacheln", zeig: ".spiel-reihe:last-child" },
  { art: "Fix", nr: 25, text: "Jahresplanung, Übersicht: je Cortex eine Karte mit Zähler und Balken. Darin kleine Vierecke mit der Nummer, gruppiert nach Art (Vorlesung, Kapitel, Übung), die Farbe zeigt den Stand. Wiederholen steht hier nicht mehr.", lauf: "Lektion", schritt: "Ankommen", klick: JAHR, zeig: ".cortex-kacheln" },
  { art: "Fix", nr: 13, text: "PDF-Kachel: dieselbe Leiste wie in Dateien. Klick auf die Prozentzahl geht zurück auf 100 %.", lauf: "Übung", schritt: "Im Skriptum lesen", zeig: ".spiel-pdf .pdf-leiste" },
  { art: "Fix", nr: 14, text: "Fristen: Klick auf einen Tag im Kalender, dann steht darunter das Feld für eine neue Frist an diesem Tag.", lauf: "Lektion", schritt: "Ankommen", zeig: ".home-kalender-einzel" },
  { art: "Fix", nr: 16, text: "PDF-Kachel: Markieren, Stift, Radierer und Notiz sind jetzt da und schreiben wie in Dateien ins PDF.", lauf: "Übung", schritt: "Im Skriptum lesen", zeig: ".spiel-pdf .pdf-leiste" },
  { art: "Fix", nr: 17, text: "Begrüßung: Dieser Knopf lässt sie noch einmal schreiben (ein Klick auf den Spruch auch). Der Cursor steht beim Schreiben still, blinkt danach ein paar Mal und verschwindet.", lauf: "Lektion", schritt: "Ankommen", klick: ".home-gruss", zeig: ".home-gruss" },
  { art: "Fix", nr: 18, text: "Die gelbe Leiste ist ganz rechts, die App hört davor auf (der Griff des Tutors liegt nicht mehr dahinter).", lauf: "Lektion", schritt: "Ankommen", zeig: ".testvault-streifen" },
  { art: "Fix", nr: 21, text: "Leiste links zugeklappt: Bau, Einstellungen und Feedback stehen oben im Kopf, jetzt wirklich nur als Symbole. Der Name kommt beim Darüberfahren.", lauf: "Lektion", schritt: "Ankommen", zeig: ".kopf-orte[aria-label=\"Werkstatt\"]" },
  { art: "Fix", nr: 23, text: "Fenster am Ende der Lektion nach deinem Bild: Kopf mit Ort und „2/3 sitzen“, Kachel-Rückblick, Karten zum Ankreuzen mit „Alle auswählen“, „Im Cortex geändert“ als Kacheln, unten „Morgen …“ mit „Zur Übersicht“ und „Weiter“.", lauf: "Lektion", schritt: "Abschluss", zeig: ".spiel-fenster.ende" },
  { art: "Fix", nr: 24, text: "Dasselbe Fenster am Ende der Übung, mit Aufgaben-Rückblick statt Kacheln.", lauf: "Übung", schritt: "Abschluss", zeig: ".spiel-fenster.ende" },
  { art: "Fix", nr: 27, text: "Dateien: Rechtsklick auf einen Ordner zeigt „Zum Cortex machen“ (bei einem Cortex: neu einrichten, entfernen). Danach kommt das Fenster zum Einrichten in drei Schritten: Tutor sieht durch, Fragen an dich, prüfungsrelevant abhaken. Gespielt, es wird nichts angelegt.", lauf: "Cortex", schritt: "Ordner wählen", zeig: ".explorer .baum-ordner" },
  { art: "Fix", nr: 28, text: "Dateien: Zeile unter dem Zeiger bekommt nur noch einen weichen, runden Schimmer statt der eckigen Fläche.", lauf: "Lektion", schritt: "Ankommen", klick: 'button[aria-label="Dateien"]', zeig: ".explorer .baum-zeile" },
  { art: "Fix", nr: 29, text: "Wiederholen ist oben rechts ein eigenes Symbol und nicht mehr unter Cortex. Die Zeile „Übersicht | Wiederholen“ im Cortex ist weg.", lauf: "Lektion", schritt: "Ankommen", zeig: ".kopf-wieder" },
  { art: "Fix", nr: 31, text: "Neuer Workflow „Cortex“: Ordner wählen, Durchsehen, Fragen an dich, Prüfungsrelevant, Cortex steht. Das Fenster öffnest du selbst mit Rechtsklick auf einen Ordner; die Schritte in der Leiste laufen mit.", lauf: "Cortex", schritt: "Ordner wählen", zeig: ".explorer .baum-ordner" },
  { art: "Fix", nr: 32, text: "Home: Der Kalender rechts bleibt immer gleich breit, die Prüfungen darunter nehmen die restliche Höhe. Eingabefelder dort sind rund.", lauf: "Lektion", schritt: "Ankommen", zeig: ".home-rechts" },
  { art: "Fix", nr: 36, text: "Dateien: Jede md-Datei hat jetzt den Schreib-Coach. Marken im Text, unten die Coach-Zeile mit Stufe, Überdenken und Wörterzahl. Auftrag und Üben fehlen hier noch.", lauf: "Cortex", schritt: "Ordner wählen", zeig: ".explorer-md-coach" },
  { art: "Fix", nr: 33, text: "Der Knopf zum Ausklappen des Tutors sitzt am rechten Rand der App, links von der gelben Leiste.", lauf: "Lektion", schritt: "Ankommen", zeig: ".hans-spalte-knopf" },
  { art: "Fix", nr: 34, text: "Braucht der Tutor dich, steht unter der Marke oben „Beantworten“. Im Workflow Cortex öffnet das direkt die Fragen.", lauf: "Cortex", schritt: "Fragen an dich", zeig: ".spiel-marke" },
  { art: "Fix", nr: 37, text: "Der Ort „Schreiben“ ist oben weg, der Coach steht in den Dateien. Auftrag und Üben sind dadurch vorerst nicht erreichbar.", lauf: "Cortex", schritt: "Ordner wählen", zeig: ".kopf-orte" },
  { art: "Fix", nr: 39, text: "In einer md-Datei steht „Verlinkt von“ über dem Coach, der Coach sitzt immer ganz unten.", lauf: "Cortex", schritt: "Ordner wählen", zeig: ".explorer-md-coach" },
  { art: "Fix", nr: 40, text: "Cortex einrichten, Altprüfungen: Jahr ändern, gleicher oder anderer Prof, mit × streichen, unten eine übersehene dazunehmen, nur einzelne Aufgaben, Anmerkung wie „anderer Stil“.", lauf: "Cortex", schritt: "Altprüfungen", zeig: ".cortex-start-liste" },
  { art: "Fix", nr: 42, text: "Überall: Was unter dem Zeiger liegt, schimmert weich und rund (Verlauf links, Zeilen in allen Bäumen, kleine Menüs). Kein gelber Ring mehr um kleine Knöpfe.", lauf: "Lektion", schritt: "Ankommen", zeig: ".reiter-verlauf" },
  { art: "Fix", nr: 43, text: "Auf der Seite Wiederholen leuchtet oben das Wiederholen-Symbol und nicht mehr Cortex.", lauf: "Lektion", schritt: "Ankommen", zeig: ".kopf-wieder" },
  { art: "Frage", nr: 30, text: "Was meinst du mit dem Workflow „Nachschauen von so Sachen“? Im Cortex nachsehen, was eingestellt ist (Skriptum, Prüfer, prüfungsrelevant), oder etwas anderes?", lauf: "Cortex", schritt: "Cortex steht" },
  { art: "Frage", nr: 35, text: "Onboarding: A = beim allerersten Start der App gleich einen Ordner als Cortex einrichten. B = im Cortex-Fenster am Anfang kurz erklären, was ein Cortex ist. A, B oder beides?", lauf: "Cortex", schritt: "Ordner wählen" },
];

/**
 * The version of each walk-through, shown beside its name: one up with every change to its steps,
 * so he sees at a glance whether he looks at the newest.
 */
export const VERSIONEN: Record<string, number> = { Lektion: 17, Übung: 16, Cortex: 5 };

type Stand = { lauf: string; schritt: number; weg?: number[] } | null;
// Kept over a hot reload, so an edit here does not throw him out of the step he looks at.
const MERKE = "dev-spiel";
let stand: Stand = null;
try {
  const g = JSON.parse(sessionStorage.getItem(MERKE) ?? "null");
  if (g && DURCHLAEUFE[g.lauf]?.[g.schritt]) stand = g;
} catch {
  // No storage: starts without a walk-through.
}
const hoerer = new Set<() => void>();
const brettHoerer = new Set<(s: BrettStand) => void>();

export const spiel = {
  zustand: (): Stand => stand,
  abonniere(fn: () => void) {
    hoerer.add(fn);
    return () => void hoerer.delete(fn);
  },
  schritt: (): Schritt | null => (stand ? DURCHLAEUFE[stand.lauf][stand.schritt] : null),
  setze(neu: Stand) {
    if (neu) neu = { ...neu, schritt: Math.max(0, Math.min(neu.schritt, DURCHLAEUFE[neu.lauf].length - 1)) };
    stand = neu;
    try {
      sessionStorage.setItem(MERKE, JSON.stringify(neu));
    } catch {
      // See above.
    }
    for (const fn of hoerer) fn();
    if (spiel.schritt()?.brett) for (const fn of brettHoerer) fn(jetzt());
  },
  /** On from here: by his answer (a click on the real question, a sentence in the real field) or by „Weiter“. */
  weiter(antwort = "") {
    if (!stand) return;
    const liste = DURCHLAEUFE[stand.lauf], wege = liste[stand.schritt].wege ?? {};
    const ziel = Object.entries(wege).find(([teil]) => teil !== "*" && antwort.includes(teil))?.[1] ?? wege["*"];
    const n = ziel ? liste.findIndex((s) => s.name === ziel) : stand.schritt + 1;
    if (n < 0 || n >= liste.length) return;
    spiel.setze({ lauf: stand.lauf, schritt: n, weg: [...(stand.weg ?? []), stand.schritt] });
  },
  /** Back the way he came, not up the list: a branch leads back to where it left. */
  zurueck() {
    const weg = stand?.weg ?? [];
    if (stand && weg.length) spiel.setze({ lauf: stand.lauf, schritt: weg[weg.length - 1], weg: weg.slice(0, -1) });
  },
};

const LEER: BrettStand = { id: SPIEL_BRETT, titel: "", elemente: [], fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
const jetzt = (): BrettStand => ({ ...LEER, titel: spiel.schritt()?.brett?.titel ?? LEER.titel });

/** The board of the running step instead of one from the vault. */
export const spielBrettApi: BrettApi = {
  liste: async () => [],
  lesen: async () => jetzt(),
  anlegen: () => Promise.reject("Im Workflow wird nichts angelegt."),
  // His own strokes and moves are not kept: the step shows what it shows.
  anhaengen: async () => jetzt(),
  wache: async () => {},
  bei: async (fn) => {
    brettHoerer.add(fn);
    return () => void brettHoerer.delete(fn);
  },
  verlauf: async () => [],
  beiVerlauf: async () => () => {},
};
