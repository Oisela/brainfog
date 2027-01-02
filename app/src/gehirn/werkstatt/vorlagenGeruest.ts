// Explanation scaffold per template. A template used to tell the tutor only WHAT is coupled on
// the tile; it did not say where to point first or in which order, so explanations skipped the
// prediction or the check. The scaffold travels with the template into the briefing.
//
// Every scaffold follows the same backbone so it is predictable for the tutor:
// orient → ask for a prediction → show and couple → name it → check at a limit.

import { leseAppSprache, type AppSprache } from "../../einstellungen/appSprache";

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
  "experiment-aufbau": {
    schritte: [
      { wo: "Quelle, Strahlteiler, Detektoren D₁/D₂", tun: "Zeig den Weg eines Photons von der Quelle bis zu beiden Detektoren." },
      { wo: "Strahlteiler (50:50)", tun: "Lass vorhersagen: Klicken bei einem einzelnen Photon beide Detektoren gleichzeitig oder nur einer?" },
      { wo: "Phasen-/Modus-Regler", tun: "Schalte zwischen Einzelphoton und klassischer Welle bzw. verschiebe die Phase und zeig die Zählraten." },
      { wo: "Koinzidenz-Anzeige", tun: "Benenne das Messergebnis: g⁽²⁾(0) = 0 (Anti-Bunching) beim Einzelphoton vs. Interferenz am Ausgang." },
      { wo: "Grenzfall ohne Strahlteiler / Δφ = π", tun: "Prüfe, welcher Detektor dunkel bleibt und warum." },
    ],
    nieUeberspringen: "Die Vorhersage vor dem Umschalten: Was messen D₁ und D₂ gleichzeitig?",
    kontrollfrage: "Warum beweist eine Koinzidenzrate von 0 bei HBT den Teilchencharakter einzelner Photonen?",
  },
  "operator-kommutator": {
    schritte: [
      { wo: "Zustandsleiter |0⟩, |1⟩, |2⟩, …", tun: "Zeig die Stufen der Leiter und den konstanten Abstand ℏω." },
      { wo: "Aktueller Zustand |n⟩", tun: "Lass vorhersagen: Auf welcher Stufe landest du nach a†|n⟩ bzw. a|n⟩ — und was passiert bei a|0⟩?" },
      { wo: "Sprungpfeile a† (hoch) und a (runter)", tun: "Zeig den Vorfaktor direkt am Pfeil: √(n+1) beim Aufsteiger, √n beim Absteiger." },
      { wo: "Kommutator-Vergleich a·a† vs. a†·a", tun: "Beide Wege hintereinander gehen und die Vorfaktoren vergleichen: (n+1) − n = 1." },
      { wo: "Grundzustand |0⟩", tun: "Grenzfall: a|0⟩ = 0 bricht die Leiter nach unten ab." },
    ],
    nieUeberspringen: "Dass die Reihenfolge von a und a† den Faktor um 1 ändert: [a, a†] = 1.",
    kontrollfrage: "Welcher Faktor entsteht, wenn du zuerst a† und dann a auf |2⟩ anwendest?",
  },
  "phasendiagramm-thermo": {
    schritte: [
      { wo: "Achsen p und V", tun: "Sag, was auf den Achsen liegt und in welchem Umlaufsinn der Kreisprozess läuft." },
      { wo: "Isotherme und Adiabate", tun: "Lass vorhersagen: Welche der beiden Kurven fällt im pV-Diagramm steiler ab?" },
      { wo: "Eingeschlossene Fläche", tun: "Zeig die 4 Teilschritte der Reihe nach: Expansion leistet Arbeit, Kompression kostet Arbeit — die Differenz ist die Fläche." },
      { wo: "Temperatur-Regler T_h / T_k", tun: "Verändere das Temperaturverhältnis und lies ab, wie Fläche und Wirkungsgrad η = 1 − T_k/T_h wachsen." },
      { wo: "Grenzfall T_k → T_h", tun: "Wenn beide Temperaturen gleich sind, schrumpft die Fläche auf 0 und η = 0." },
    ],
    nieUeberspringen: "Den Umlaufsinn: Im Uhrzeigersinn liefert der Prozess Arbeit (Kraftmaschine), gegen den Uhrzeigersinn nimmt er sie auf (Wärmepumpe).",
    kontrollfrage: "Warum kann der Carnot-Wirkungsgrad für endliche Temperaturen nie 100 % erreichen?",
  },
  "schaltkreis-bode": {
    schritte: [
      { wo: "RC-Schaltbild links", tun: "Zeig Eingang U_e, Widerstand R, Kondensator C und Ausgang U_a." },
      { wo: "Frequenz-Grenzfall f → 0 und f → ∞", tun: "Lass vorhersagen: Sperrt oder leitet der Kondensator bei hohen Frequenzen?" },
      { wo: "Bode-Amplitudengang rechts", tun: "Zeig den Knick bei f_g = 1/(2πRC): dort fällt |H| auf −3 dB (1/√2) und dahinter mit −20 dB/Dekade." },
      { wo: "Phasengang", tun: "Koppeln: Genau bei f_g liegt die Phase bei −45°, für hohe Frequenzen geht sie gegen −90°." },
      { wo: "R/C-Regler", tun: "Verdopple R oder C und zeig, wie sich f_g nach links verschiebt." },
    ],
    nieUeberspringen: "Die physikalische Bedeutung von −3 dB bei f_g: halbe Leistung, |H| = 1/√2 und genau −45° Phase.",
    kontrollfrage: "Wie ändert sich die Grenzfrequenz f_g, wenn du die Kapazität C verdoppelst?",
  },
};

const GERUEST_ALLGEMEIN_EN: VorlageGeruest = {
  schritte: [
    { wo: "Full visual", tun: "State what is shown and what the axes or parts mean." },
    { wo: "Key spot", tun: "Ask for a prediction before moving or revealing anything." },
    { wo: "Visual and formula", tun: "Point to one place showing which part of the visual matches which term." },
    { wo: "Limit case", tun: "Check a boundary case: does the visual match the formula?" },
  ],
  nieUeberspringen: "The prediction before showing.",
  kontrollfrage: "Explain in one sentence what changes and why.",
};

const VORLAGEN_GERUEST_EN: Readonly<Record<string, VorlageGeruest>> = {
  "funktion-regler": {
    schritte: [
      { wo: "Curve axes", tun: "State what is on x and what is on y." },
      { wo: "Formula, colored parameter", tun: "Ask first: what does the curve do when this parameter grows? Wait for an answer." },
      { wo: "One slider", tun: "Move only one slider, slowly. Show what changes on the curve and what stays the same." },
      { wo: "Marked readout on curve", tun: "Read one value (e.g. the half-value point) and verify it with the formula." },
      { wo: "Slider at edge", tun: "Limit case: parameter 0 or very large. Does the visual match the formula?" },
    ],
    nieUeberspringen: "The prediction before moving a slider.",
    kontrollfrage: "Which parameter changes the height, and which changes the shape of the curve?",
  },
  "ableitung-integral": {
    schritte: [
      { wo: "Upper curve f(x)", tun: "Show what the curve describes and where it dips below the axis." },
      { wo: "Area up to bound x", tun: "Have the learner estimate: is the area growing fast or slowly here? Positive or negative?" },
      { wo: "Bound slider", tun: "Nudge the bound slightly. Show the new strip above and how F(x) rises or falls below." },
      { wo: "Lower curve F(x)", tun: "Name the coupling: the slope below is the height above, F′(x) = f(x)." },
      { wo: "Zero of f", tun: "Check there: F has a maximum or minimum at this point." },
    ],
    nieUeberspringen: "The sign: area below the axis counts as negative.",
    kontrollfrage: "Where is F largest, and what is f doing right there?",
  },
  "verteilung-grenzwert": {
    schritte: [
      { wo: "One bar", tun: "Explain what a bar means: the probability of exactly k hits in N trials." },
      { wo: "N slider at small N", tun: "Ask for a prediction: how does the chart look with many more trials?" },
      { wo: "Raise N slider", tun: "Show how bars grow under the smooth curve. Center sits at N·p, width grows only like √N." },
      { wo: "σ² readout", tun: "Name when the approximation holds: σ² = N·p·(1−p) greater than 9." },
      { wo: "p slider at edge", tun: "Counter-check: p near 0 or 1. Bars turn skewed, the bell fits worse." },
    ],
    nieUeberspringen: "The condition for when the approximation holds.",
    kontrollfrage: "You double N. How do the center and width change?",
  },
  "vektoren-ebene": {
    schritte: [
      { wo: "Reference axes", tun: "State first what we decompose relative to and from which axis the angle is measured." },
      { wo: "Vector arrow", tun: "Ask for an estimate: which component is larger at this angle?" },
      { wo: "Projection lines", tun: "Show the right triangle: each component is magnitude times cos or sin of the angle." },
      { wo: "Component equation", tun: "Read both components and check magnitude with Pythagoras. For intensities, the squared component counts." },
      { wo: "Angle slider at 0° and 90°", tun: "Limit cases: one component vanishes completely." },
    ],
    nieUeberspringen: "Stating which angle is meant and where it is measured from.",
    kontrollfrage: "At which angle are both components equal?",
  },
  "feldlinien-2d": {
    schritte: [
      { wo: "Charges", tun: "Show the sources: lines start on positive and end on negative charges." },
      { wo: "Test charge on a field line", tun: "Ask for a prediction: which way does the force point here? Tangent to the line." },
      { wo: "Line density", tun: "Compare a dense and sparse region: where lines pack tightly, the field is strong." },
      { wo: "Dashed equipotentials", tun: "Show they are perpendicular to field lines everywhere. Moving along them costs zero work." },
      { wo: "Distance slider and comparison bar", tun: "Double the distance and read off: point charge drops as 1/r², dipole as 1/r³." },
    ],
    nieUeberspringen: "That field lines show direction and strength, not particle trajectories.",
    kontrollfrage: "Why can two field lines never cross?",
  },
  "3d-feld": {
    schritte: [
      { wo: "Whole scene, rotate once", tun: "Orient first: where is the charge, which surface is imaginary?" },
      { wo: "Normal arrows on wall and caps", tun: "Ask for a prediction: which part of the surface has field passing through?" },
      { wo: "Cylinder wall", tun: "Show: field and normal are parallel and E is constant across the wall, so the integral becomes E times area." },
      { wo: "Top and bottom caps", tun: "Show: field lies in the surface, normal is perpendicular, contribution is 0." },
      { wo: "Radius slider", tun: "Change radius: area grows as r, field drops as 1/r, flux stays constant." },
    ],
    nieUeberspringen: "The symmetry argument for pulling E out of the integral.",
    kontrollfrage: "How does the flux change if the cylinder is twice as long?",
  },
  "koordinaten-element": {
    schritte: [
      { wo: "Point with r, θ, φ", tun: "Show how each of the three coordinates moves the point." },
      { wo: "Highlighted volume element", tun: "Ask for a prediction: does the patch grow larger further out?" },
      { wo: "Three edges, one by one", tun: "Point to each edge in turn and state its length: dr, r·dθ, r·sin θ·dφ. An angle alone is not a length." },
      { wo: "Product formula", tun: "Multiply the three edges: dV = r² sin θ dr dθ dφ." },
      { wo: "θ slider toward the pole", tun: "Limit case: at the pole the φ edge shrinks to 0 and the patch vanishes." },
    ],
    nieUeberspringen: "Where r and sin θ come from: arc length equals radius times angle.",
    kontrollfrage: "Which of the three edges depends on θ, and why?",
  },
  "welle-phase": {
    schritte: [
      { wo: "Two individual waves", tun: "Show both waves and what distinguishes them: only the phase." },
      { wo: "Phase slider at 0", tun: "Ask for a prediction: what happens to the sum at half a wavelength offset?" },
      { wo: "One fixed position x", tun: "Drag slider slowly to π. Add both displacements at x and compare with the sum wave." },
      { wo: "Path-difference readout", tun: "Translate: phase Δφ corresponds to path difference Δs = Δφ/2π · λ." },
      { wo: "Δφ = 0, π, 2π", tun: "Name the three cases: reinforce, cancel, reinforce again." },
    ],
    nieUeberspringen: "Adding the displacements at one fixed point.",
    kontrollfrage: "At what path difference do two equal waves cancel out?",
  },
  "phasor-komplex": {
    schritte: [
      { wo: "Phasor on the left", tun: "Show on the phasor: length is amplitude, angle is phase." },
      { wo: "Real axis", tun: "Ask for a prediction: where does the phasor point when the wave crosses zero?" },
      { wo: "Line from phasor to wave", tun: "Let the phasor rotate: its shadow on the real axis is the wave displacement." },
      { wo: "Formula", tun: "Name it: the real part of A·e^(i(ωt+φ)) is A·cos(ωt+φ)." },
      { wo: "Phase slider", tun: "Change starting angle: the wave shifts, its shape stays the same." },
    ],
    nieUeberspringen: "That only the real part is the measurable quantity.",
    kontrollfrage: "The phasor points straight up. What is the displacement right now?",
  },
  "komplexe-ebene": {
    schritte: [
      { wo: "Axes and poles (×)", tun: "Show where the function is undefined." },
      { wo: "Contour with arrow", tun: "State orientation (counter-clockwise is positive). Ask for a prediction: which poles lie inside?" },
      { wo: "Radius slider", tun: "Grow the contour until a pole slips inside. Only interior poles count." },
      { wo: "Residue box", tun: "Compute the residue for each interior pole, then multiply the sum by 2πi." },
      { wo: "Arc", tun: "Justify why the arc contributes nothing as R → ∞. Only then does the contour integral equal the real integral." },
    ],
    nieUeberspringen: "The arc estimate and the orientation.",
    kontrollfrage: "The path runs clockwise. What changes in the result?",
  },
  strahlengang: {
    schritte: [
      { wo: "Optical axis, lens, focal points", tun: "Show f on both sides and the object distance g." },
      { wo: "Object", tun: "Ask for a prediction: does the image form behind the lens or on the object's side?" },
      { wo: "Three principal rays, one by one", tun: "Draw in order: parallel ray through focus, center ray straight through, focal ray emerges parallel." },
      { wo: "Ray intersection", tun: "Read image distance b and verify with 1/f = 1/g + 1/b. The sign of V = −b/g tells upright vs. inverted." },
      { wo: "g slider across g = f", tun: "Show the transition: at g = f rays run parallel, below it a virtual image forms." },
    ],
    nieUeberspringen: "The third ray as a check. Two rays locate the image, the third verifies it.",
    kontrollfrage: "Where must the object stand so the image has the same size?",
  },
  "geometrie-schnitt": {
    schritte: [
      { wo: "Interface, normal, media", tun: "Show n₁, n₂, and the normal. All angles are measured from the normal." },
      { wo: "Incident ray", tun: "Ask for a prediction: does the ray bend toward or away from the normal in the denser medium?" },
      { wo: "Angle slider θ₁", tun: "Drag slowly. Reflection angle equals incidence angle; read refraction angle from Snell's law." },
      { wo: "Angle between reflected and refracted ray", tun: "Point to the 90° marker: at Brewster's angle the p-component vanishes in reflection." },
      { wo: "θ_B readout", tun: "Verify the value with tan θ_B = n₂/n₁ and compare with the slider." },
    ],
    nieUeberspringen: "Stating which polarization is meant: p lies in the plane of incidence, s is perpendicular.",
    kontrollfrage: "Why does only the p-component vanish and not the s-component?",
  },
  "herleitung-fluss": {
    schritte: [
      { wo: "Target formula at top", tun: "Show the target first and state where we start." },
      { wo: "First line", tun: "Ask: what is still in our way here on the path to the target?" },
      { wo: "Each line, one by one", tun: "Change only one term. Highlight the changed term and state the Why column." },
      { wo: "Gap", tun: "Have the learner do one step themselves before revealing it." },
      { wo: "Final line and target formula", tun: "Compare: does it match the target exactly? Sanity-check once with a number." },
    ],
    nieUeberspringen: "The Why of every line. A line without a reason is just copying.",
    kontrollfrage: "Which step brings in the physics, and which are pure algebra?",
  },
  "vergleich-zwei-faelle": {
    schritte: [
      { wo: "Column headers", tun: "Name both cases and say what they have in common." },
      { wo: "First row", tun: "Ask for a prediction: how will the two differ?" },
      { wo: "Row by row", tun: "Always show the same row left and right together. Never read one column straight down." },
      { wo: "Core difference row", tun: "Highlight the one decisive difference and explain why." },
      { wo: "Takeaway", tun: "Have the learner state in one sentence how to tell the cases apart." },
    ],
    nieUeberspringen: "The reason for the core difference. A table without why is just rote memorization.",
    kontrollfrage: "How do you recognize in a problem which of the two cases applies?",
  },
  "prozess-system": {
    schritte: [
      { wo: "Start block", tun: "State the entry question for the flow." },
      { wo: "First branch", tun: "Ask the decision question and get an answer before lighting up the path." },
      { wo: "Active path", tun: "Follow block by block. At every arrow, state why we go that way." },
      { wo: "Other paths", tun: "Give a short counter-example for every other outcome." },
      { wo: "End block", tun: "End with an action: what do I actually compute now?" },
    ],
    nieUeberspringen: "The condition on each arrow. Without it, the tree is just a list.",
    kontrollfrage: "Which example leads down the other branch?",
  },
  "potential-niveaus": {
    schritte: [
      { wo: "Potential V(x)", tun: "Show floor, walls, and width L. Vertical height in the plot is energy." },
      { wo: "Energy level E_n", tun: "Ask for a prediction: is the level higher or lower in a finite well than an infinite one?" },
      { wo: "Wavefunction on the level", tun: "Count nodes: state n has n − 1 nodes. Stronger curvature means higher energy." },
      { wo: "Region inside the wall", tun: "In a finite well ψ decays into the wall instead of dropping to 0. More room means lower E_n." },
      { wo: "Width slider", tun: "Widen the well: all levels drop, scaling as 1/L² in the infinite well." },
    ],
    nieUeberspringen: "That ψ is drawn on top of the level line — its amplitude is not energy.",
    kontrollfrage: "Why does the ground state not have energy 0?",
  },
  "matrix-abbildung": {
    schritte: [
      { wo: "Grid and matrix", tun: "Show basis vectors e₁ and e₂. The matrix columns are their images." },
      { wo: "Slider", tun: "Ask for a prediction: which vector keeps its direction?" },
      { wo: "Deformed grid", tun: "Drag the slider and watch both basis vectors: one stays on its line, the other tilts." },
      { wo: "Eigendirection", tun: "Name it: if the direction stays fixed, it is an eigenvector. The stretch factor is the eigenvalue λ." },
      { wo: "One grid cell", tun: "Read the determinant: it gives the factor by which area scales." },
    ],
    nieUeberspringen: "That an eigenvector may be stretched — only its direction stays unchanged.",
    kontrollfrage: "What does eigenvalue 1 mean for a vector?",
  },
  "bloch-poincare-3d": {
    schritte: [
      { wo: "Poles and equator", tun: "Show which states sit at the poles and which sit on the equator." },
      { wo: "State arrow", tun: "Ask for a prediction: where does the arrow move if only phase φ increases?" },
      { wo: "θ slider", tun: "θ changes the weights: 100% one state at a pole, 50/50 on the equator." },
      { wo: "φ slider", tun: "φ rotates around the axis: weights stay fixed, only the relative phase changes." },
      { wo: "Two opposite points", tun: "Show: they are orthogonal. That is why the formula uses the half-angle." },
    ],
    nieUeberspringen: "The factor of 2 between the angle on the sphere and the angle in the state.",
    kontrollfrage: "Which point on the sphere corresponds to equal |0⟩ and |1⟩ with 90° phase?",
  },
  "abfrage-sortieren": {
    schritte: [
      { wo: "Task", tun: "Name the target of the derivation. Do not read any line aloud." },
      { wo: "Shuffled steps", tun: "Ask: what must we start with, and why?" },
      { wo: "Red-marked lines", tun: "Don't give the answer. Ask: what do you need before this step works?" },
      { wo: "Correct order", tun: "Have the learner justify every transition in one sentence." },
    ],
    nieUeberspringen: "Justifying the order. Lucky guessing does not count.",
    kontrollfrage: "Which step brings in the physics, and which are pure algebra?",
  },
  "abfrage-regler-abgleich": {
    schritte: [
      { wo: "Target curve", tun: "Read off first: how high is the peak, where does the curve start at x = 0?" },
      { wo: "Sliders", tun: "Have the learner state a number before dragging. Only then adjust." },
      { wo: "Own curve and target curve", tun: "Name the mismatch: too high, too flat, shifted left or right." },
      { wo: "Check button", tun: "After a match, ask: how did you tell the phase?" },
    ],
    nieUeberspringen: "Reading off values before dragging. Without that it's just trial and error.",
    kontrollfrage: "You increase the phase by 180°. How does the curve look then?",
  },
  "abfrage-fehler-finden": {
    schritte: [
      { wo: "Calculation", tun: "Say: exactly one step is wrong. Don't reveal what kind of error it is." },
      { wo: "Each line", tun: "Check line by line: does it follow from the previous line?" },
      { wo: "Clicked line", tun: "If wrong choice, explain why that line holds. Separate downstream errors from the root cause." },
      { wo: "Found error", tun: "Have them redo it correctly and check the result on a limit case." },
    ],
    nieUeberspringen: "The sanity check at the end: sign, unit, limit case.",
    kontrollfrage: "How could you have spotted from the final result alone that something was off?",
  },
  "experiment-aufbau": {
    schritte: [
      { wo: "Source, beam splitter, detectors D₁/D₂", tun: "Trace a photon's path from the source to both detectors." },
      { wo: "50:50 beam splitter", tun: "Ask for a prediction: for a single photon, do both detectors click together or only one?" },
      { wo: "Phase / mode slider", tun: "Switch between single photon and classical wave or vary the phase, and read the count rates." },
      { wo: "Coincidence readout", tun: "Name the result: g⁽²⁾(0) = 0 (antibunching) for single photons vs. interference at the output." },
      { wo: "Limit case Δφ = π", tun: "Check which detector goes dark and why." },
    ],
    nieUeberspringen: "The prediction before switching: what do D₁ and D₂ measure simultaneously?",
    kontrollfrage: "Why does zero coincidence rate in HBT demonstrate the particle nature of single photons?",
  },
  "operator-kommutator": {
    schritte: [
      { wo: "State ladder |0⟩, |1⟩, |2⟩, …", tun: "Show the rungs of the ladder and the uniform spacing ℏω." },
      { wo: "Current state |n⟩", tun: "Ask for a prediction: which rung do you land on after a†|n⟩ or a|n⟩ — and what happens to a|0⟩?" },
      { wo: "Step arrows a† (up) and a (down)", tun: "Show the prefactor directly on the arrow: √(n+1) going up, √n going down." },
      { wo: "Commutator comparison a·a† vs. a†·a", tun: "Walk both orders and subtract the prefactors: (n+1) − n = 1." },
      { wo: "Ground state |0⟩", tun: "Limit case: a|0⟩ = 0 terminates the ladder from below." },
    ],
    nieUeberspringen: "That reversing the order of a and a† shifts the factor by 1: [a, a†] = 1.",
    kontrollfrage: "What prefactor do you get when applying a† first and then a to |2⟩?",
  },
  "phasendiagramm-thermo": {
    schritte: [
      { wo: "Axes p and V", tun: "State what is on each axis and the cycle orientation." },
      { wo: "Isotherm and adiabat", tun: "Ask for a prediction: which curve drops more steeply in the pV diagram?" },
      { wo: "Enclosed area", tun: "Follow the 4 legs in order: expansion does work, compression costs work — the net work is the enclosed area." },
      { wo: "Temperature sliders T_h / T_k", tun: "Vary the temperature ratio and read how area and efficiency η = 1 − T_k/T_h grow." },
      { wo: "Limit case T_k → T_h", tun: "When both temperatures match, the area collapses to 0 and η = 0." },
    ],
    nieUeberspringen: "The cycle orientation: clockwise delivers work (heat engine), counter-clockwise absorbs work (heat pump).",
    kontrollfrage: "Why can Carnot efficiency never reach 100% at finite temperatures?",
  },
  "schaltkreis-bode": {
    schritte: [
      { wo: "RC circuit on the left", tun: "Show input U_e, resistor R, capacitor C, and output U_a." },
      { wo: "Frequency limits f → 0 and f → ∞", tun: "Ask for a prediction: does the capacitor block or pass high frequencies?" },
      { wo: "Bode magnitude plot on the right", tun: "Point to the corner at f_g = 1/(2πRC): |H| drops to −3 dB (1/√2) and rolls off at −20 dB/decade." },
      { wo: "Phase plot", tun: "Couple it: right at f_g the phase is −45°, approaching −90° at high frequencies." },
      { wo: "R/C slider", tun: "Double R or C and watch f_g shift left." },
    ],
    nieUeberspringen: "The physical meaning of −3 dB at f_g: half power, |H| = 1/√2, and −45° phase.",
    kontrollfrage: "How does the cutoff frequency f_g change if you double the capacitance C?",
  },
};

/** Scaffold of a template; templates without their own get the general one. */
export function geruestFuer(key: string, sprache: AppSprache = leseAppSprache()): VorlageGeruest {
  if (sprache === "en") {
    return VORLAGEN_GERUEST_EN[key] ?? GERUEST_ALLGEMEIN_EN;
  }
  return VORLAGEN_GERUEST[key] ?? GERUEST_ALLGEMEIN;
}

/** The scaffold as plain lines for the tutor briefing. */
export function geruestAlsText(key: string, sprache: AppSprache = leseAppSprache()): string {
  const geruest = geruestFuer(key, sprache);
  if (sprache === "en") {
    return [
      `EXPLANATION SCAFFOLD FOR ${key} (fixed order, do not skip):`,
      ...geruest.schritte.map((s, i) => `${i + 1}. [${s.wo}] ${s.tun}`),
      `Never skip: ${geruest.nieUeberspringen}`,
      `Check question: ${geruest.kontrollfrage}`,
    ].join("\n");
  }
  return [
    `ERKLÄR-ABLAUF ZU ${key} (feste Reihenfolge, nichts auslassen):`,
    ...geruest.schritte.map((s, i) => `${i + 1}. [${s.wo}] ${s.tun}`),
    `Nie überspringen: ${geruest.nieUeberspringen}`,
    `Kontrollfrage: ${geruest.kontrollfrage}`,
  ].join("\n");
}
