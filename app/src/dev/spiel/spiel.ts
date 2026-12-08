import type { BrettApi } from "../../brett/api";
import type { ChatFrageDaten } from "../../brett/chat";
import type { AnsichtId } from "../../layout/ansichten";
import type { Austausch } from "../../tutor/typen";
import type { BrettLiegend } from "../../../../typen/BrettLiegend";
import type { BrettStand } from "../../../../typen/BrettStand";

// Dev walk-throughs with the real view (8. 12.): a walk-through is a list of steps, each one says
// what the real building blocks show (page, board, talk, open question, a window). Nothing is read
// from or written to a vault. Dev only, never in a release.

export type Fenster = "messen" | "bereit" | "abschluss-lektion" | "abschluss-uebung";

export interface Schritt {
  name: string;
  /** One calm line for him: what this step is about. */
  hinweis: string;
  /** What runs behind this step and is not on screen: for him to see, and the order for the builders. */
  dahinter?: string[];
  ansicht: AnsichtId;
  brett?: BrettStand;
  verlauf: Austausch[];
  frage?: Omit<ChatFrageDaten, "brett">;
  fenster?: Fenster;
  /** What runs in the background, as the dots in the middle of the header: preparing, ready, or needing him. */
  symbole?: ("laeuft" | "bereit" | "wartet")[];
  /**
   * Where it goes from here, by what he clicks or says: a part of his answer → the name of the step.
   * `"*"` is every other answer and the button „Weiter“; without it the next step in the list.
   */
  wege?: Record<string, string>;
}

export const SPIEL_BRETT = "spiel-brett";

const t = (frage: string, antwort: string): Austausch => ({ frage, antwort });

/** One tile: a box with its number and title, a text and (if any) a formula inside. */
function kachel(n: number, titel: string, text: string, formel?: string): BrettLiegend[] {
  const x = (n - 1) * 78, id = `k${n}`;
  const teile: BrettLiegend[] = [
    { art: "kasten", id, wer: "tutor", schritt: n, titel: `${n} · ${titel}`, x, y: 0, b: 70, h: 44 },
    { art: "text", id: `${id}t`, wer: "tutor", schritt: n, text, x: x + 4, y: 9, b: 62 },
  ];
  if (formel) teile.push({ art: "formel", id: `${id}f`, wer: "tutor", schritt: n, formel, farbe: "accent", x: x + 6, y: 28 });
  return teile;
}

const brett = (titel: string, ...kacheln: BrettLiegend[][]): BrettStand => {
  // shortcut: without steps, so every tile of the walk-through step shows at once; the real lesson
  // plays its tiles step by step from the log (wb_ events), which a played state does not have.
  const elemente = kacheln.flat().map((e) => ({ ...e, schritt: undefined }));
  return { id: SPIEL_BRETT, titel, elemente, fremde: [], verbindungen: [], schritte: [], gemeldet: [] };
};

const K1 = kachel(1, "Snellius", "Licht wird an der Grenze gebrochen. Ins dichtere Medium knickt es zum Lot hin.", "$n_1 \\sin\\alpha = n_2 \\sin\\beta$");
const K2 = kachel(2, "Brewster-Winkel", "Stehen reflektierter und gebrochener Strahl senkrecht aufeinander, fehlt im Reflex der parallele Anteil.", "$\\tan\\theta_B = \\frac{n_2}{n_1}$");
// shortcut: the version numbers ride in the title; a tile needs a real list of versions with its numbers top right (core + BrettFlaeche).
const K2v3 = kachel(2, "Brewster-Winkel      Version  1 · 2 · [3]", "Die Dipole im Glas schwingen quer zum gebrochenen Strahl. In ihre eigene Achse strahlen sie nicht. Genau dorthin müsste der Reflex gehen.", "$\\theta_B + \\beta = 90^\\circ$");
const K3 = kachel(3, "Polarisation", "Beim Brewster-Winkel ist das reflektierte Licht ganz senkrecht zur Einfallsebene polarisiert.");
const NEBEN: BrettLiegend[] = [
  { art: "kasten", id: "n1", wer: "tutor", schritt: 2, titel: "Nebenbei · Tangens", x: 78, y: 50, b: 44, h: 26 },
  { art: "formel", id: "n1f", wer: "tutor", schritt: 2, formel: "$\\tan\\theta = \\frac{\\text{Gegenkathete}}{\\text{Ankathete}}$", x: 82, y: 60 },
];
const LEKTION = "Polarisation durch Reflexion";

const A1 = kachel(1, "Aufgabe 3b", "Unpolarisiertes Licht fällt unter 30° aus Luft auf Glas mit n = 1,5. Welcher Anteil wird reflektiert?");
const A2 = (zeilen: number): BrettLiegend[] => [
  { art: "kasten", id: "l", wer: "tutor", schritt: 2, titel: "Lösungsblatt", x: 78, y: 0, b: 70, h: 60 },
  ...[
    "$\\sin\\beta = \\frac{\\sin 30^\\circ}{1{,}5} \\Rightarrow \\beta \\approx 19{,}5^\\circ$",
    "$r_s = -\\frac{\\sin(\\alpha-\\beta)}{\\sin(\\alpha+\\beta)} \\approx -0{,}24$",
    "$r_p = \\frac{\\tan(\\alpha-\\beta)}{\\tan(\\alpha+\\beta)} \\approx 0{,}16$",
    "$R = \\tfrac12 (r_s^2 + r_p^2) \\approx 4{,}2\\,\\%$",
  ]
    .slice(0, zeilen)
    .map((formel, i): BrettLiegend => ({ art: "formel", id: `l${i}`, wer: "tutor", schritt: 2, formel, x: 82, y: 10 + i * 12 })),
];
const THEORIE: BrettLiegend[] = [
  { art: "kasten", id: "th", wer: "tutor", schritt: 3, titel: "Theorie · senkrecht und parallel", x: 0, y: 50, b: 70, h: 26 },
  { art: "text", id: "tht", wer: "tutor", schritt: 3, text: "Senkrecht (s) und parallel (p) meinen die Schwingung des Feldes zur Einfallsebene. Unpolarisiert heißt: je zur Hälfte.", x: 4, y: 59, b: 62 },
];
const UEBUNG = "Blatt 7 · Aufgabe 3";

export const DURCHLAEUFE: Record<string, Schritt[]> = {
  Lektion: [
    { name: "Ankommen", ansicht: "heute", hinweis: "Du bist auf Home, der Tutor steht rechts und schlägt eins vor. Du kannst auch etwas anderes anklicken.", dahinter: ["Plan lesen: was steht heute an", "Cortex fragen: was kann er dazu schon", "Einen Vorschlag machen, nicht mehrere"], verlauf: [t("", "Heute steht Optik an: Polarisation durch Reflexion. Soll ich die Lektion vorbereiten?")], symbole: ["bereit", "bereit"] },
    { name: "Messen", ansicht: "heute", hinweis: "Vor dem Bauen prüft ein Helfer kurz nach, was du noch weißt. Im eigenen Fenster, der Chat bleibt frei.", dahinter: ["Helfer liest die Quelle und kennt das Thema", "Cortex fragen: was davon sitzt, was ist alt", "Zwei bis drei echte Prüffragen stellen, keine Selbsteinschätzung", "Ergebnis an den Cortex zurückmelden", "Der Tutor-Chat bleibt dabei frei"], verlauf: [t("", "Heute steht Optik an: Polarisation durch Reflexion. Soll ich die Lektion vorbereiten?"), t("Ja, los.", "Ich bereite vor. Zwei kurze Fragen kommen gleich in einem Fenster.")], fenster: "messen", symbole: ["wartet", "laeuft"] },
    { name: "Bereit", ansicht: "heute", hinweis: "Die Lektion ist fertig gebaut. Du bleibst auf Home, bis du „Los“ drückst.", dahinter: ["Kacheln fertig bauen: kürzester Weg von „kann er“ zu „Ziel“", "Je Kachel Denkfrage und Nachhaken vorbereiten", "Symbol oben leuchtet auf, er bleibt auf Home"], verlauf: [t("Ja, los.", "Ich bereite vor. Zwei kurze Fragen kommen gleich in einem Fenster.")], fenster: "bereit", symbole: ["bereit", "laeuft"] },
    { name: "Kachel 1", ansicht: "tutor", hinweis: "Der Tutor zeigt eine Kachel und erklärt sie. Mehr ist nicht zu sehen.", brett: brett(LEKTION, K1), dahinter: ["Tutor sagt nur „zeig Kachel 1“, platziert nichts selbst", "Kachel ist fest gebaut, groß, nummeriert"], verlauf: [t("", "Wir fangen bei dem an, was du schon kennst: Brechung. Schau auf Kachel 1.")] },
    { name: "Denkfrage", ansicht: "tutor", hinweis: "Eine Frage, die hinführt. Sie steht fest über dem Feld, du kannst klicken oder sagen.", brett: brett(LEKTION, K1), dahinter: ["Frage und Antworten kommen aus der Vorbereitung", "Frage bleibt fest über dem Feld, Chat läuft darüber weiter", "Antwort prüfen, bei falsch nachhaken statt auflösen", "Ergebnis je Kachel merken"], verlauf: [t("", "Wir fangen bei dem an, was du schon kennst: Brechung. Schau auf Kachel 1.")], frage: { frage: "spiel-f1", text: "Was denkst du: Was passiert mit dem reflektierten Licht, wenn Reflex und gebrochener Strahl genau senkrecht aufeinander stehen?", optionen: [{ text: "Es wird heller" }, { text: "Ein Teil der Schwingung fehlt darin", erklaerung: "Genau. Welcher Teil, zeigt die nächste Kachel." }, { text: "Es verschwindet ganz" }, { text: "Weiß ich nicht" }] }, wege: { "Weiß ich nicht": "Nachhaken", "*": "Kachel 2" } },
    { name: "Nachhaken", ansicht: "tutor", hinweis: "Abzweig: Du hast „Weiß ich nicht“ gewählt. Der Tutor löst nicht auf, er gibt einen kleineren Schritt.", dahinter: ["„Weiß ich nicht“ ist kein Fehler, wird aber gemerkt", "Kleinere Frage aus der Vorbereitung nehmen, nicht die Lösung sagen"], brett: brett(LEKTION, K1), verlauf: [t("Weiß ich nicht.", "Kein Problem, kleiner Schritt: Licht ist eine Schwingung quer zur Richtung. Kann ein Dipol in seine eigene Schwingungsrichtung abstrahlen?")], frage: { frage: "spiel-f1b", text: "Strahlt ein Dipol in seine eigene Achse?", optionen: [{ text: "Ja" }, { text: "Nein", erklaerung: "Genau, und das nutzt die nächste Kachel." }, { text: "Weiß ich nicht" }] } },
    { name: "Kachel 2", ansicht: "tutor", hinweis: "Die nächste Kachel kommt rechts daneben.", brett: brett(LEKTION, K1, K2), dahinter: ["Nächste Kachel erst nach der Antwort", "Antwort geht in den Cortex-Stand der Kachel"], verlauf: [t("Ein Teil der Schwingung fehlt darin.", "Richtige Richtung. Kachel 2 zeigt, welcher Teil und bei welchem Winkel.")], wege: { "Verstehe ich nicht": "Verstehe ich nicht" } },
    { name: "Verstehe ich nicht", ansicht: "tutor", hinweis: "Neue Erklärung = neue Version derselben Kachel. Die Nummern stehen vorerst im Titel der Kachel; als Knöpfe oben rechts gibt es sie in der App noch nicht.", brett: brett(LEKTION, K1, K2v3), dahinter: ["Neue Erklärung als neue Version derselben Kachel anlegen", "Versionen zählen (geht in den Abschluss)", "Letzte Version gilt, alte bleiben abrufbar", "Muss schnell gehen: Ziel 2 bis 4 Sekunden"], verlauf: [t("Ich verstehe die Kachel nicht.", "Dann anders, mit den Dipolen im Glas. Das ist jetzt Version 3 von Kachel 2."), t("Jetzt ja.", "Gut, dann bleibt diese Version stehen.")] },
    { name: "Vorwissen fehlt", ansicht: "tutor", hinweis: "Fehlt etwas von früher, bleibt es als kleine Kachel daneben stehen.", brett: brett(LEKTION, K1, K2v3, NEBEN), dahinter: ["Erkennen: Frage gehört nicht zur Kachel, sondern zu Vorwissen", "Kleine Nebenkachel bauen und daneben lassen", "Lücke im Cortex vermerken"], verlauf: [t("Warum hier Tangens?", "Das gehört nicht zur Kachel, aber du brauchst es. Ich lege es daneben.")] },
    { name: "Abschluss", ansicht: "tutor", hinweis: "Ein klarer Schlusspunkt. Der Tutor sieht dasselbe Fenster.", brett: brett(LEKTION, K1, K2v3, NEBEN, K3), dahinter: ["Je Kachel auswerten: sitzt oder nochmal", "Karten vorschlagen (höchstens wenige)", "Cortex aktualisieren", "Sitzung eintragen", "Der Tutor bekommt den Inhalt des Fensters als Daten"], verlauf: [t("", "Geschafft. Kachel 2 hat drei Anläufe gebraucht, die hole ich morgen kurz wieder hoch.")], fenster: "abschluss-lektion" },
  ],
  Übung: [
    { name: "Ankommen", ansicht: "heute", hinweis: "Vorbereiten, Messen und Bereit laufen wie bei der Lektion.", dahinter: ["Wie Lektion: Blatt lesen, Cortex fragen, nachprüfen", "Je Aufgabe Lösungsweg und Feynman-Punkte vorbereiten"], verlauf: [t("Die Übung.", "Blatt 7 ist vorbereitet. Wie willst du anfangen?")], frage: { frage: "spiel-u0", text: "Womit anfangen?", optionen: [{ text: "Direkt zur Aufgabe" }, { text: "Erst kurz die Theorie dazu" }] }, wege: { Theorie: "Theorie zuerst", "*": "Aufgabe" } },
    { name: "Theorie zuerst", ansicht: "tutor", hinweis: "Abzweig: Du hast „Erst die Theorie“ gewählt. Zuerst kommt eine kleine Lektion, die Aufgabe danach daneben.", dahinter: ["Theorie zur Aufgabe ist beim Vorbereiten mitgebaut", "Läuft wie eine kleine Lektion: Kachel, Denkfrage", "Danach dieselbe Aufgabe wie im anderen Weg"], brett: brett(UEBUNG, [...THEORIE.map((e) => ({ ...e, y: (e as { y: number }).y - 50 }) as BrettLiegend)]), verlauf: [t("Erst kurz die Theorie dazu.", "Gut. Zuerst: Was heißt senkrecht und parallel zur Einfallsebene? Schau auf die Kachel.")] },
    { name: "Aufgabe", ansicht: "tutor", hinweis: "Links die Aufgabe, rechts daneben wächst das Lösungsblatt.", brett: brett(UEBUNG, A1), dahinter: ["Aufgabe aus dem Blatt als Kachel", "Lösungsblatt ist vorbereitet, aber noch zugedeckt"], verlauf: [t("", "Lies die Aufgabe. Wie würdest du anfangen?")] },
    { name: "Ansatz", ansicht: "tutor", hinweis: "Kein Ankreuzen: Du sagst deinen Ansatz, der Tutor gibt nur die Richtung.", brett: brett(UEBUNG, A1, A2(1)), dahinter: ["Seinen Ansatz mit dem vorbereiteten Weg vergleichen", "Nur Richtung sagen, nichts vorrechnen", "Passende Zeile im Lösungsblatt aufdecken"], verlauf: [t("Erst den Winkel im Glas, dann Fresnel.", "Richtige Richtung. Der Winkel steht schon auf dem Blatt, rechne weiter.")], wege: { Hinweis: "Hänger", vorrechnen: "Hänger" } },
    { name: "Hänger", ansicht: "tutor", hinweis: "Hilfe geht direkt ins Lösungsblatt: Der Schritt wird dort ausführlich vorgerechnet.", brett: brett(UEBUNG, A1, A2(3)), dahinter: ["Erkennen, an welchem Schritt er hängt", "Diesen Schritt ausführlicher ins Lösungsblatt schreiben", "Vermerken: Schritt mit Hilfe"], verlauf: [t("Bei r_p komme ich nicht weiter.", "Ich rechne den Schritt auf dem Blatt vor. Schau auf die dritte Zeile.")] },
    { name: "Theorie fehlt", ansicht: "tutor", hinweis: "Der Tutor merkt selbst, dass etwas fehlt, und legt eine kleine Theorie dazu.", brett: brett(UEBUNG, A1, A2(3), THEORIE), dahinter: ["Tutor erkennt selbst, dass Wissen fehlt", "Kurze Theorie-Kachel bauen (kleine Lektion)", "Lücke im Cortex vermerken"], verlauf: [t("", "Dir fehlt der Unterschied zwischen senkrecht und parallel. Ich lege eine kurze Theorie darunter.")] },
    { name: "Erklär es mir", ansicht: "tutor", hinweis: "Am Ende erklärst du die Aufgabe. Der Tutor fragt nach wie ein Mitstudent.", brett: brett(UEBUNG, A1, A2(4), THEORIE), dahinter: ["Feynman-Punkte aus der Vorbereitung abhaken", "Tutor fragt nach wie ein Mitstudent, nicht aufgezwungen"], verlauf: [t("", "Fertig gerechnet. Erklär mir die Aufgabe in deinen Worten: Warum zwei Koeffizienten?")], frage: { frage: "spiel-f2", form: "feynman", text: "Erklär mir die Aufgabe in deinen Worten.", optionen: [] } },
    { name: "Abschluss", ansicht: "tutor", hinweis: "Kurzer Check zu dem, was gehakt hat. Zu jeder Aufgabe bleibt ein schönes Blatt.", brett: brett(UEBUNG, A1, A2(4), THEORIE), dahinter: ["Je Aufgabe: allein oder mit Hilfe", "Kurzer Check zu dem, was gehakt hat", "Schönes Blatt je Aufgabe ablegen", "Cortex aktualisieren, Sitzung eintragen"], verlauf: [t("", "Bei 3b hat Schritt 3 gehakt. Sonst sitzt das Blatt.")], fenster: "abschluss-uebung" },
  ],
};

/**
 * The version of each walk-through, shown beside its name: one up with every change to its steps,
 * so he sees at a glance whether he looks at the newest.
 */
export const VERSIONEN: Record<string, number> = { Lektion: 6, Übung: 5 };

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
    const b = spiel.schritt()?.brett;
    if (b) for (const fn of brettHoerer) fn(b);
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
const jetzt = () => spiel.schritt()?.brett ?? LEER;

/** The board of the running step instead of one from the vault. */
export const spielBrettApi: BrettApi = {
  liste: async () => [],
  lesen: async () => jetzt(),
  anlegen: () => Promise.reject("Im Durchlauf wird nichts angelegt."),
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
