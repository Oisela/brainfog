// Explanation scaffold per template. A template used to tell the tutor only WHAT is coupled on
// the tile; it did not say where to point first or in which order, so explanations skipped the
// prediction or the check. The scaffold travels with the template into the briefing.
//
// Every scaffold follows the same backbone so it is predictable for the tutor:
// orient → ask for a prediction → show and couple → name it → check at a limit.

export interface GeruestSchritt {
  /** Where on the tile the tutor points. */
  wo: string;
  /** What the tutor does or says there. */
  tun: string;
}

export interface VorlageGeruest {
  /** Fixed order; the tutor may shorten the wording, never the order. */
  schritte: readonly GeruestSchritt[];
  /** The one step that gets dropped most easily and costs the most understanding. */
  nieUeberspringen: string;
  /** Question that shows whether the tile did its job. */
  kontrollfrage: string;
}

/** Used for templates the admin adds later: they have no hand-written scaffold yet. */
export const GERUEST_ALLGEMEIN: VorlageGeruest = {
  schritte: [
    { wo: "Ganzes Bild", tun: "Sag, was zu sehen ist und was Achsen oder Teile bedeuten." },
    { wo: "Wichtigste Stelle", tun: "Hol eine Vorhersage ab, bevor du etwas bewegst oder aufdeckst." },
    { wo: "Bild und Formel", tun: "Zeig an einer Stelle, welcher Teil des Bildes zu welchem Term gehört." },
    { wo: "Grenzfall", tun: "Prüfe einen Grenzfall: Passt das Bild zur Formel?" },
  ],
  nieUeberspringen: "Die Vorhersage vor dem Zeigen.",
  kontrollfrage: "Erklär in einem Satz, was sich ändert und warum?",
};

export const VORLAGEN_GERUEST: Readonly<Record<string, VorlageGeruest>> = {
  "funktion-regler": {
    schritte: [
      { wo: "Achsen der Kurve", tun: "Sag, was auf x und was auf y liegt." },
      { wo: "Formel, farbiger Parameter", tun: "Frag zuerst: Was macht die Kurve, wenn dieser Parameter wächst? Antwort abwarten." },
      { wo: "Ein Regler", tun: "Bewege nur einen Regler, langsam. Zeig, was sich an der Kurve ändert und was gleich bleibt." },
      { wo: "Markierter Kennwert an der Kurve", tun: "Lies einen Wert ab (z. B. die Halbwertsstelle) und rechne ihn mit der Formel nach." },
      { wo: "Regler am Rand", tun: "Grenzfall: Parameter 0 oder sehr groß. Passt das Bild zur Formel?" },
    ],
    nieUeberspringen: "Die Vorhersage, bevor ein Regler bewegt wird.",
    kontrollfrage: "Welcher Parameter ändert die Höhe, welcher die Form der Kurve?",
  },
  "ableitung-integral": {
    schritte: [
      { wo: "Obere Kurve f(x)", tun: "Zeig, was die Kurve beschreibt und wo sie unter der Achse liegt." },
      { wo: "Fläche bis zur Grenze x", tun: "Lass schätzen: Wächst die Fläche hier schnell oder langsam? Zählt sie positiv oder negativ?" },
      { wo: "Regler für die Grenze", tun: "Schieb die Grenze ein kleines Stück. Zeig oben den neuen Streifen und unten, wie F(x) dabei steigt oder fällt." },
      { wo: "Untere Kurve F(x)", tun: "Benenne die Kopplung: Die Steigung unten ist die Höhe oben, F′(x) = f(x)." },
      { wo: "Nullstelle von f", tun: "Prüfe dort: F hat an dieser Stelle ein Maximum oder Minimum." },
    ],
    nieUeberspringen: "Das Vorzeichen: Fläche unter der Achse zählt negativ.",
    kontrollfrage: "Wo ist F am größten, und was macht f genau dort?",
  },
  "verteilung-grenzwert": {
    schritte: [
      { wo: "Ein Balken", tun: "Sag, was ein Balken ist: die Wahrscheinlichkeit für genau k Treffer bei N Versuchen." },
      { wo: "N-Regler bei kleinem N", tun: "Lass vorhersagen: Wie sieht das Bild bei viel mehr Versuchen aus?" },
      { wo: "N-Regler hochziehen", tun: "Zeig, wie die Balken unter die glatte Kurve wachsen. Die Mitte liegt bei N·p, die Breite wächst nur wie √N." },
      { wo: "Anzeige σ²", tun: "Benenne, ab wann die Näherung trägt: σ² = N·p·(1−p) größer als 9." },
      { wo: "p-Regler am Rand", tun: "Gegenprobe: p nahe 0 oder 1. Die Balken werden schief, die Glocke passt schlechter." },
    ],
    nieUeberspringen: "Die Bedingung, ab wann die Näherung gilt.",
    kontrollfrage: "Du verdoppelst N. Wie ändern sich Mitte und Breite?",
  },
  "vektoren-ebene": {
    schritte: [
      { wo: "Bezugsrichtungen", tun: "Sag zuerst, relativ wozu zerlegt wird und von welcher Achse der Winkel zählt." },
      { wo: "Vektorpfeil", tun: "Lass schätzen: Welche Komponente ist bei diesem Winkel größer?" },
      { wo: "Projektionslinien", tun: "Zeig das rechtwinklige Dreieck: Jede Komponente ist der Betrag mal cos oder sin des Winkels." },
      { wo: "Komponentengleichung", tun: "Lies beide Komponenten ab und prüfe den Betrag mit Pythagoras. Bei Intensitäten zählt das Quadrat der Komponente." },
      { wo: "Winkel-Regler auf 0° und 90°", tun: "Grenzfälle: Eine Komponente verschwindet ganz." },
    ],
    nieUeberspringen: "Zu sagen, welcher Winkel gemeint ist und von wo er zählt.",
    kontrollfrage: "Bei welchem Winkel sind beide Komponenten gleich groß?",
  },
  "feldlinien-2d": {
    schritte: [
      { wo: "Ladungen", tun: "Zeig die Quellen: Linien starten an Plus und enden an Minus." },
      { wo: "Probeladung auf einer Feldlinie", tun: "Lass vorhersagen: Wohin zeigt die Kraft hier? Sie liegt tangential an der Linie." },
      { wo: "Dichte der Linien", tun: "Zeig eine dichte und eine dünne Stelle: Wo die Linien dicht liegen, ist das Feld stark." },
      { wo: "Gestrichelte Äquipotentiale", tun: "Zeig, dass sie überall senkrecht auf den Feldlinien stehen. Entlang von ihnen kostet Verschieben keine Arbeit." },
      { wo: "Abstands-Regler und Vergleichsbalken", tun: "Abstand verdoppeln und ablesen: Punktladung fällt wie 1/r², Dipol wie 1/r³." },
    ],
    nieUeberspringen: "Dass Feldlinien Richtung und Stärke zeigen und keine Bahnen von Teilchen sind.",
    kontrollfrage: "Warum können sich zwei Feldlinien nie schneiden?",
  },
  "3d-feld": {
    schritte: [
      { wo: "Ganze Szene, einmal drehen", tun: "Erst orientieren: Wo liegt die Ladung, welche Fläche ist nur gedacht?" },
      { wo: "Normalenpfeile auf Mantel und Deckel", tun: "Lass vorhersagen: Durch welche Teilfläche geht Feld hindurch?" },
      { wo: "Mantel", tun: "Zeig: Feld und Normale sind parallel, das Feld ist auf dem ganzen Mantel gleich stark. Darum wird aus dem Integral E mal Fläche." },
      { wo: "Deckel und Boden", tun: "Zeig: Das Feld liegt in der Fläche, die Normale steht senkrecht dazu, der Beitrag ist 0." },
      { wo: "Radius-Regler", tun: "Radius ändern: Die Fläche wächst wie r, das Feld fällt wie 1/r, der Fluss bleibt gleich." },
    ],
    nieUeberspringen: "Die Begründung über die Symmetrie, warum E vor das Integral darf.",
    kontrollfrage: "Was ändert sich am Fluss, wenn der Zylinder doppelt so lang ist?",
  },
  "koordinaten-element": {
    schritte: [
      { wo: "Punkt mit r, θ, φ", tun: "Zeig, wie jeder der drei Werte den Punkt bewegt." },
      { wo: "Markiertes Volumenstück", tun: "Lass vorhersagen: Wird das Stück größer, wenn es weiter außen liegt?" },
      { wo: "Die drei Kanten, einzeln", tun: "Jede Kante nacheinander zeigen und ihre Länge nennen: dr, r·dθ, r·sin θ·dφ. Ein Winkel allein ist keine Länge." },
      { wo: "Produktformel", tun: "Die drei Kanten multiplizieren: dV = r² sin θ dr dθ dφ." },
      { wo: "θ-Regler zum Pol", tun: "Grenzfall: Am Pol schrumpft die φ-Kante auf 0, das Stück verschwindet." },
    ],
    nieUeberspringen: "Woher r und sin θ kommen: Bogenlänge ist Radius mal Winkel.",
    kontrollfrage: "Welche der drei Kanten hängt von θ ab, und warum?",
  },
  "welle-phase": {
    schritte: [
      { wo: "Die zwei Einzelwellen", tun: "Zeig beide Wellen und was sie unterscheidet: nur die Phase." },
      { wo: "Phasen-Regler bei 0", tun: "Lass vorhersagen: Was passiert mit der Summe bei einer halben Wellenlänge Versatz?" },
      { wo: "Eine feste Stelle x", tun: "Regler langsam bis π ziehen. An dieser Stelle beide Ausschläge addieren und mit der Summenwelle vergleichen." },
      { wo: "Anzeige Gangunterschied", tun: "Übersetzen: Zur Phase Δφ gehört der Gangunterschied Δs = Δφ/2π · λ." },
      { wo: "Δφ = 0, π, 2π", tun: "Die drei Fälle benennen: verstärken, auslöschen, wieder verstärken." },
    ],
    nieUeberspringen: "Das Addieren der Ausschläge an einer festen Stelle.",
    kontrollfrage: "Bei welchem Gangunterschied löschen sich zwei gleich starke Wellen aus?",
  },
  "phasor-komplex": {
    schritte: [
      { wo: "Zeiger links", tun: "Zeig am Zeiger: Länge ist die Amplitude, Winkel ist die Phase." },
      { wo: "Reelle Achse", tun: "Lass vorhersagen: Wo steht der Zeiger, wenn die Welle durch Null geht?" },
      { wo: "Linie vom Zeiger zur Welle", tun: "Zeiger drehen lassen: Sein Schatten auf der reellen Achse ist der Ausschlag der Welle." },
      { wo: "Formel", tun: "Benennen: Der Realteil von A·e^(i(ωt+φ)) ist A·cos(ωt+φ)." },
      { wo: "Phasen-Regler", tun: "Startwinkel ändern: Die Welle verschiebt sich, ihre Form bleibt." },
    ],
    nieUeberspringen: "Dass nur der Realteil die messbare Größe ist.",
    kontrollfrage: "Der Zeiger steht senkrecht nach oben. Wie groß ist der Ausschlag gerade?",
  },
  "komplexe-ebene": {
    schritte: [
      { wo: "Achsen und Polstellen (×)", tun: "Zeig, wo die Funktion nicht definiert ist." },
      { wo: "Kontur mit Pfeil", tun: "Umlaufsinn nennen (gegen den Uhrzeiger zählt positiv). Lass vorhersagen: Welche Pole liegen innen?" },
      { wo: "Radius-Regler", tun: "Kontur wachsen lassen, bis ein Pol hineinrutscht. Nur Pole im Innern zählen." },
      { wo: "Residuen-Kasten", tun: "Für jeden inneren Pol das Residuum ausrechnen, dann 2πi mal die Summe." },
      { wo: "Bogen", tun: "Begründen, warum der Bogen für R → ∞ nichts beiträgt. Erst dann ist das Konturintegral das reelle Integral." },
    ],
    nieUeberspringen: "Die Abschätzung des Bogens und den Umlaufsinn.",
    kontrollfrage: "Der Weg läuft im Uhrzeigersinn. Was ändert sich am Ergebnis?",
  },
  strahlengang: {
    schritte: [
      { wo: "Optische Achse, Linse, Brennpunkte", tun: "Zeig f auf beiden Seiten und die Gegenstandsweite g." },
      { wo: "Gegenstand", tun: "Lass vorhersagen: Entsteht das Bild hinter der Linse oder auf der Seite des Gegenstands?" },
      { wo: "Die drei Hauptstrahlen, einzeln", tun: "Nacheinander zeichnen: Parallelstrahl geht durch den Brennpunkt, Mittelpunktstrahl geradeaus, Brennpunktstrahl wird parallel." },
      { wo: "Schnittpunkt der Strahlen", tun: "Bildweite b ablesen und mit 1/f = 1/g + 1/b nachrechnen. Das Vorzeichen von V = −b/g sagt: aufrecht oder umgekehrt." },
      { wo: "g-Regler durch g = f", tun: "Übergang zeigen: Bei g = f laufen die Strahlen parallel, darunter entsteht ein virtuelles Bild." },
    ],
    nieUeberspringen: "Den dritten Strahl als Kontrolle. Zwei Strahlen geben das Bild, der dritte prüft es.",
    kontrollfrage: "Wo muss der Gegenstand stehen, damit das Bild gleich groß ist?",
  },
  "geometrie-schnitt": {
    schritte: [
      { wo: "Grenzfläche, Lot, Medien", tun: "Zeig n₁, n₂ und das Lot. Alle Winkel zählen vom Lot." },
      { wo: "Einfallender Strahl", tun: "Lass vorhersagen: Wird der Strahl im dichteren Medium zum Lot hin oder vom Lot weg gebrochen?" },
      { wo: "Winkel-Regler θ₁", tun: "Langsam ziehen. Reflexionswinkel ist gleich Einfallswinkel, den Brechungswinkel aus Snellius ablesen." },
      { wo: "Winkel zwischen Reflex und gebrochenem Strahl", tun: "Auf den 90°-Marker zeigen: Am Brewster-Winkel verschwindet der p-Anteil im Reflex." },
      { wo: "Anzeige θ_B", tun: "Den Wert mit tan θ_B = n₂/n₁ nachrechnen und mit dem Regler vergleichen." },
    ],
    nieUeberspringen: "Zu sagen, welche Polarisation gemeint ist: p liegt in der Einfallsebene, s steht senkrecht dazu.",
    kontrollfrage: "Warum verschwindet nur der p-Anteil und nicht der s-Anteil?",
  },
  "herleitung-fluss": {
    schritte: [
      { wo: "Zielformel oben", tun: "Erst das Ziel zeigen und sagen, wovon wir starten." },
      { wo: "Erste Zeile", tun: "Frag: Was stört uns hier noch auf dem Weg zum Ziel?" },
      { wo: "Jede Zeile, einzeln", tun: "Nur einen Term ändern. Den geänderten Term zeigen und die Warum-Spalte sagen." },
      { wo: "Lücke", tun: "Einen Schritt selbst machen lassen, bevor er aufgedeckt wird." },
      { wo: "Letzte Zeile und Zielformel", tun: "Vergleichen: Steht jetzt genau das Ziel da? Einmal mit einem Zahlenwert prüfen." },
    ],
    nieUeberspringen: "Das Warum jeder Zeile. Eine Zeile ohne Grund ist nur Abschreiben.",
    kontrollfrage: "Welcher Schritt braucht die Physik, welche sind reine Umformung?",
  },
  "vergleich-zwei-faelle": {
    schritte: [
      { wo: "Spaltenköpfe", tun: "Beide Fälle nennen und sagen, was bei beiden gleich ist." },
      { wo: "Erste Zeile", tun: "Lass vorhersagen: Worin werden sich die beiden unterscheiden?" },
      { wo: "Zeile für Zeile", tun: "Immer links und rechts dieselbe Zeile zusammen zeigen. Nie eine Spalte ganz vorlesen." },
      { wo: "Zeile mit dem Kern-Unterschied", tun: "Den einen entscheidenden Unterschied markieren und begründen." },
      { wo: "Merksatz", tun: "In einem Satz sagen lassen, woran man die Fälle auseinanderhält." },
    ],
    nieUeberspringen: "Die Begründung für den Kern-Unterschied. Eine Tabelle ohne Warum wird nur auswendig gelernt.",
    kontrollfrage: "Woran erkennst du in einer Aufgabe, welcher der beiden Fälle vorliegt?",
  },
  "prozess-system": {
    schritte: [
      { wo: "Startblock", tun: "Sagen, mit welcher Frage man in den Ablauf einsteigt." },
      { wo: "Erste Verzweigung", tun: "Die Entscheidungsfrage stellen und beantworten lassen, bevor der Pfad aufleuchtet." },
      { wo: "Aktiver Pfad", tun: "Block für Block folgen. Bei jedem Pfeil sagen, warum es dort weitergeht." },
      { wo: "Die anderen Pfade", tun: "Für jeden anderen Ausgang ein kurzes Gegenbeispiel nennen." },
      { wo: "Endblock", tun: "Am Ende steht eine Handlung: Was rechne ich jetzt konkret?" },
    ],
    nieUeberspringen: "Die Bedingung an jedem Pfeil. Ohne sie ist der Baum nur eine Liste.",
    kontrollfrage: "Welches Beispiel führt in den anderen Ast?",
  },
  "potential-niveaus": {
    schritte: [
      { wo: "Potentialverlauf V(x)", tun: "Zeig Boden, Wände und Breite L. Die Höhe im Bild ist Energie." },
      { wo: "Niveaulinie E_n", tun: "Lass vorhersagen: Liegt das Niveau im endlichen Topf höher oder tiefer als im unendlichen?" },
      { wo: "Wellenfunktion auf dem Niveau", tun: "Knoten zählen: Zustand n hat n − 1 Knoten. Stärker gekrümmt heißt mehr Energie." },
      { wo: "Bereich in der Wand", tun: "Im endlichen Topf klingt ψ in der Wand ab und springt nicht auf 0. Die Welle hat mehr Platz, darum sinkt E_n." },
      { wo: "Breiten-Regler", tun: "Topf breiter machen: Alle Niveaus sinken, im unendlichen Topf genau wie 1/L²." },
    ],
    nieUeberspringen: "Dass ψ nur auf der Niveaulinie eingezeichnet ist. Der Ausschlag von ψ ist keine Energie.",
    kontrollfrage: "Warum hat der Grundzustand nicht die Energie 0?",
  },
  "matrix-abbildung": {
    schritte: [
      { wo: "Gitter und Matrix", tun: "Zeig die Basisvektoren e₁ und e₂. Die Spalten der Matrix sind ihre Bilder." },
      { wo: "Regler", tun: "Lass vorhersagen: Welcher Vektor behält seine Richtung?" },
      { wo: "Verformtes Gitter", tun: "Regler ziehen und beide Basisvektoren verfolgen: Einer bleibt auf seiner Geraden, der andere kippt." },
      { wo: "Eigenrichtung", tun: "Benennen: Bleibt die Richtung, ist es ein Eigenvektor. Der Streckfaktor ist der Eigenwert λ." },
      { wo: "Eine Gitterzelle", tun: "Determinante ablesen: Sie sagt, um welchen Faktor sich die Fläche ändert." },
    ],
    nieUeberspringen: "Dass ein Eigenvektor gestreckt werden darf. Nur seine Richtung bleibt.",
    kontrollfrage: "Was bedeutet der Eigenwert 1 für einen Vektor?",
  },
  "bloch-poincare-3d": {
    schritte: [
      { wo: "Pole und Äquator", tun: "Zeig, welche Zustände an den Polen sitzen und welche auf dem Äquator." },
      { wo: "Zustandspfeil", tun: "Lass vorhersagen: Wohin wandert der Pfeil, wenn nur die Phase φ wächst?" },
      { wo: "θ-Regler", tun: "θ ändert die Anteile: am Pol 100 % ein Zustand, am Äquator halb und halb." },
      { wo: "φ-Regler", tun: "φ dreht um die Achse: Die Anteile bleiben, nur die relative Phase ändert sich." },
      { wo: "Zwei gegenüberliegende Punkte", tun: "Zeig: Sie sind orthogonal. Darum steht in der Formel der halbe Winkel." },
    ],
    nieUeberspringen: "Den Faktor 2 zwischen dem Winkel auf der Kugel und dem Winkel im Zustand.",
    kontrollfrage: "Welcher Punkt der Kugel gehört zu gleich viel |0⟩ und |1⟩ mit Phase 90°?",
  },
  "abfrage-sortieren": {
    schritte: [
      { wo: "Aufgabe", tun: "Das Ziel der Herleitung nennen. Keine Zeile vorlesen." },
      { wo: "Gemischte Schritte", tun: "Fragen: Womit muss man anfangen, und warum?" },
      { wo: "Rot markierte Zeilen", tun: "Nicht die Lösung sagen. Fragen: Was brauchst du, bevor dieser Schritt geht?" },
      { wo: "Richtige Reihenfolge", tun: "Jeden Übergang in einem Satz begründen lassen." },
    ],
    nieUeberspringen: "Die Begründung der Reihenfolge. Richtig geraten zählt nicht.",
    kontrollfrage: "Welcher Schritt bringt die Physik hinein, welche sind nur Umformung?",
  },
  "abfrage-regler-abgleich": {
    schritte: [
      { wo: "Zielkurve", tun: "Erst ablesen lassen: Wie hoch ist die Spitze, wo startet die Kurve bei x = 0?" },
      { wo: "Regler", tun: "Vor dem Ziehen eine Zahl nennen lassen. Erst dann stellen." },
      { wo: "Eigene Kurve und Zielkurve", tun: "Abweichung benennen lassen: zu hoch, zu flach, nach links oder nach rechts verschoben." },
      { wo: "Prüf-Knopf", tun: "Nach dem Treffer fragen: Woran hast du die Phase erkannt?" },
    ],
    nieUeberspringen: "Das Ablesen vor dem Ziehen. Ohne das ist es nur Probieren.",
    kontrollfrage: "Du erhöhst die Phase um 180°. Wie sieht die Kurve dann aus?",
  },
  "abfrage-fehler-finden": {
    schritte: [
      { wo: "Rechnung", tun: "Sagen: Genau ein Schritt ist falsch. Nicht verraten, welche Art Fehler es ist." },
      { wo: "Jede Zeile", tun: "Zeile für Zeile prüfen lassen: Folgt sie aus der Zeile davor?" },
      { wo: "Angeklickte Zeile", tun: "Bei falscher Wahl erklären, warum diese Zeile stimmt. Folgefehler vom Ursprung trennen." },
      { wo: "Gefundener Fehler", tun: "Richtig rechnen lassen und das Ergebnis an einem Grenzfall prüfen." },
    ],
    nieUeberspringen: "Die Probe am Ende: Vorzeichen, Einheit, Grenzfall.",
    kontrollfrage: "Woran hättest du am Endergebnis allein gesehen, dass etwas nicht stimmt?",
  },
};

/** Scaffold of a template; templates without their own get the general one. */
export function geruestFuer(key: string): VorlageGeruest {
  return VORLAGEN_GERUEST[key] ?? GERUEST_ALLGEMEIN;
}

/** The scaffold as plain lines for the tutor briefing. */
export function geruestAlsText(key: string): string {
  const geruest = geruestFuer(key);
  return [
    `ERKLÄR-ABLAUF ZU ${key} (feste Reihenfolge, nichts auslassen):`,
    ...geruest.schritte.map((s, i) => `${i + 1}. [${s.wo}] ${s.tun}`),
    `Nie überspringen: ${geruest.nieUeberspringen}`,
    `Kontrollfrage: ${geruest.kontrollfrage}`,
  ].join("\n");
}
