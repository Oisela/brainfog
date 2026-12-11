//! The library of finished Erklärkacheln: whole pages on the frame `Erklaer` that draw with the
//! kit `Bild` (`app/public/applet/erklaer-bild.js`), one per topic, sorted by subject. Unlike the
//! templates next door they are too many and too long for the tutor's order: there stand only the
//! guide and an index, and `erklaer_vorlagen` hands out a page by its key.
//! `docs/format/erklaerkachel.md`, „Bibliothek“.

use std::fmt::Write as _;

/// One finished tile: a whole page for `tafeln::Quelle::Geruest`.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Kachel {
    /// The file name without `.html`; unique over all subjects and no key of a template, because
    /// `erklaer_vorlagen` finds both by key alone.
    pub key: &'static str,
    /// The folder under `bibliothek/`.
    pub fach: &'static str,
    pub titel: &'static str,
    /// One line for the tutor: what it shows and what it is good for.
    pub beschreibung: &'static str,
    pub html: &'static str,
}

/// Subject and key are the path of the page, so an entry cannot name one file and load another.
macro_rules! kachel {
    ($fach:literal, $key:literal, $titel:literal, $beschreibung:literal) => {
        Kachel {
            key: $key,
            fach: $fach,
            titel: $titel,
            beschreibung: $beschreibung,
            html: include_str!(concat!("bibliothek/", $fach, "/", $key, ".html")),
        }
    };
}

/// Sorted by subject, then key. A new tile is one line here; a test finds a page without one.
#[rustfmt::skip]
pub const BIBLIOTHEK: &[Kachel] = &[
    kachel!("analysis", "fourier-reihe", "Fourier-Reihe", "Funktion (Rechteck, Sägezahn, Dreieck mit ziehbarer Sprung- oder Knickstelle) und ihr Fourierpolynom f_N, die Projektion auf eine Basisfunktion e^{ikx} (Produkt nach Real- und Imaginärteil, Mittelwert = c_k), die Balken |c_k| mit ziehbarer Ordnung k und der mittlere quadratische Fehler über N; taugt für Fourier-Koeffizienten als Skalarprodukt mit einem Orthonormalsystem, Partialsummen, Überschwinger an der Sprungstelle (Gibbs, etwa 9 % der Sprunghöhe), Abfall der Koeffizienten mit und ohne Sprung (1/|k| gegen 1/k²) und die Besselsche Ungleichung/Parsevalsche Gleichung."),
    kachel!("analysis", "fourier-transformation", "Fourier-Transformation", "Funktion f(x) und ihre Fourier-Transformierte f̂(k) nebeneinander (Realteil, Betrag, |·|² mit den Breiten Δx und Δk als Strecken) und die Ebene (Δx, Δk) mit der Schranke Δx·Δk ≥ ½; Gauß, Rechteck oder zweiseitige Exponentialfunktion, Breite und Lage zum Ziehen; taugt für „schmal im Ort heißt breit im Spektrum“, Verschiebung (nur Phase) und Modulation (Spektrum rückt nach k₀), die Unschärfe-Schranke und warum scharfe Kanten Δk unendlich machen."),
    kachel!("analysis", "holomorphe-abbildung", "Holomorphe Funktion als Abbildung", "z-Ebene mit Gitter und ziehbarem Punkt z samt kleinem Quadrat (Schritte ε und iε), daneben im selben Maßstab die w-Ebene mit dem Bild von Gitter und Quadrat, f′(z) als Zeiger mit den zwei Differenzenquotienten und als 2×2-Matrix mit Cauchy-Riemann-Probe; taugt für komplexe Differenzierbarkeit, f′(z) als Drehstreckung (Betrag = Streckung, Argument = Drehung), Winkeltreue, die Ausnahme f′ = 0 (z² bei 0), starke Streckung nahe am Pol von 1/z und das Gegenbeispiel der komplexen Konjugation (Drehsinn kehrt um)."),
    kachel!("analysis", "konvergenzkreis", "Konvergenzkreis einer Potenzreihe", "Komplexe Ebene mit Singularitäten, ziehbarem Entwicklungspunkt z₀ und Konvergenzkreis, darunter mit derselben x-Achse die Funktion und ihre Partialsumme bis N auf der reellen Achse, daneben die Beträge der Reihenglieder an einem ziehbaren Prüfpunkt z (logarithmisch) mit S_N(z), f(z) und Fehler; taugt für Potenzreihenentwicklung, Konvergenzradius = Abstand zur nächsten Singularität (1/(1+z²) mit Polen bei ±i, obwohl auf der reellen Achse glatt), 1/(1−z), 1/cos z, die ganze Funktion exp z (ρ = ∞) und knapp innen gegen knapp außen."),
    kachel!("analysis", "residuensatz", "Residuensatz", "z-Ebene mit drei singulären Punkten (Residuen 1, −1 und 0,5) und einem Kreisweg mit ziehbarem Mittelpunkt und Radius, auf dem ein Punkt läuft; daneben wächst der wirklich aufsummierte Wert des Wegintegrals als Bahn bis zum Ziel 2πi·Σ res, zerlegt in den Beitrag jedes Punkts (Blickwinkel), dazu eine Bilanz-Tabelle; taugt für Wegintegral, Satz von Cauchy (kein Punkt innen), Residuensatz, sich aufhebende Residuen, den Sprung des Werts beim Schieben des Wegs über einen Pol, den holomorphen Teil ohne Beitrag und den doppelten Pol mit Residuum 0."),
    kachel!("analysis", "schroedinger-wellenpaket", "Wellenpaket", "Freies Gaußsches Wellenpaket der Schrödinger-Gleichung (ħ = m = 1): Re ψ, Im ψ und |ψ|² laufen und zerfließen, der Impulsraum |ψ̂(k)|² bleibt gleich, dazu σ(t) als Kurve mit laufendem Punkt und Marken für Schwerpunkt und Wellenberg; taugt für das Zerfließen (schmal schnell, breit langsam, σ(t) ≈ σ_k·t), Gruppen- gegen Phasengeschwindigkeit (v_ph = v_g/2) und den Zusammenhang von Orts- und Impulsbreite."),
    kachel!("analysis", "waermeleitung", "Wärmeleitung", "Wärmeleitungsgleichung im isolierten Stab: die Anfangsverteilung (Peak, Stufe, eine oder zwei Moden) zerfließt, dazu die Balken der Kosinus-Moden, die mit e^(−κn²t) abklingen, der Wärmeleitungskern mit Breite σ = √(2κt) und ein ziehbarer Punkt, dessen Wert das mit dem Kern gewichtete Mittel der Anfangswerte ist; taugt für „kurze Wellen verschwinden zuerst“, Glättung, Erhaltung der Gesamtwärme und den Ausgleich auf den Mittelwert."),
    kachel!("analysis", "wellengleichung", "Wellengleichung", "Lösung der eindimensionalen Wellengleichung nach d’Alembert: laufende Auslenkung u(t, x) mit links- und rechtslaufender Teilwelle, Raum-Zeit-Diagramm mit Charakteristiken und einem ziehbaren Punkt P samt Abhängigkeitsgebiet, Formel mit den Zahlen von P und zeitlicher Verlauf am Ort von P; taugt für „ausgelenkt“ gegen „angeschlagen“, endliche Ausbreitungsgeschwindigkeit und die Reflexion am festen Ende mit Spiegelquelle (Vorzeichen kehrt um)."),
    kachel!("lineare-algebra", "basiswechsel", "Basiswechsel", "Derselbe Pfeil x im Standardgitter und im schiefen Gitter einer neuen Basis v′₁, v′₂ (beide Basisvektoren und x ziehbar, links in alten, rechts in neuen Koordinaten): Zerlegung x = x′₁ v′₁ + x′₂ v′₂ als Parallelogramm, Matrizen T⁻¹ (Spalten = neue Basisvektoren) und T mit x′ = T x, det T⁻¹ als Maschenfläche, zuletzt eine feste Abbildung A in beiden Basen mit B = T A T⁻¹; taugt für Koordinaten als Buchhaltung desselben Vektors, Rolle von T und T⁻¹, Orientierung und fast parallele Basisvektoren (große Koordinaten) und dafür, dass eine Abbildung in der Basis ihrer Eigenvektoren diagonal wird."),
    kachel!("lineare-algebra", "determinante-flaeche", "Determinante als Fläche", "Zwei ziehbare Spaltenvektoren spannen ein Parallelogramm auf, dessen orientierte Fläche det A = ad − bc ist (Farbe nach Vorzeichen, Drehsinn-Bogen), daneben Einheitsquadrat und Kreisscheibe mit Flächenfaktor |det A| und ein Diagramm der Determinante über λ; taugt für Orientierung, Flächenfaktor, die Regeln Spalten tauschen, Vielfaches einer Spalte addieren (Scherung), Spalte strecken, lineare Abhängigkeit (Fläche 0) und die Herleitung Grundseite mal Höhe."),
    kachel!("lineare-algebra", "eigenvektoren", "Eigenwerte und Eigenvektoren", "Ziehbarer Einheitsvektor v und sein Bild A v unter einer 2×2-Matrix (Einheitskreis wird zur Ellipse), zerlegt in den Teil längs v und den Teil quer dazu; die Eigenrichtungen rasten ein und leuchten, daneben beide Teile über der Richtung (Querteil null = Eigenvektor, Längsteil dort = Eigenwert) und das charakteristische Polynom mit seinen Nullstellen, Spur und Determinante; taugt für A v = λ v anschaulich, Eigenräume als Geraden, P_A(t) = det(A − t E₂), senkrechte Eigenvektoren bei symmetrischem A und die Fälle Scherung (ein Eigenwert, nicht diagonalisierbar), Drehung (kein reeller Eigenwert) und Projektion (Eigenwert 0)."),
    kachel!("lineare-algebra", "gauss-verfahren", "Gauß-Verfahren", "Zwei Gleichungen mit zwei Unbekannten als Geraden (Zeilenbild, verschiebbar), als erweiterte Matrix (A | b) mit den Zeilenumformungen bis zur Stufenform (Pivots, Ränge, Auflösen) und als Spaltenbild (b als Linearkombination der ziehbaren Spalten), dazu derselbe Ablauf an einem 3×3-Beispiel; taugt für Elimination (Geraden ändern sich, Schnittpunkt bleibt), Lösbarkeit über rang A und rang (A | b), freie Variable, und die Fälle eine Lösung, parallel, dieselbe Gerade, fast parallel (empfindlich)."),
    kachel!("lineare-algebra", "hauptachsen", "Hauptachsentransformation", "Kurve xᵗ A x = 1 zu einer symmetrischen 2×2-Matrix mit den Eigenvektoren als Hauptachsen (Scheitel ziehbar, Halbachsen 1/√λ, Punkt P auf der Kurve ziehbar), daneben dieselbe Kurve im stetig mitgedrehten System x′ = S x, die Matrizen A, S und S A Sᵗ und deren drei Einträge über dem Drehwinkel (das gemischte Glied verschwindet genau bei den Hauptachsen); taugt für Diagonalisieren einer quadratischen Form durch eine Drehung, Eigenwerte als Koeffizienten der Normalform, großer Eigenwert = kurze Achse und die Einordnung nach den Vorzeichen: Ellipse, Kreis, Hyperbel mit Asymptoten, parallele Geraden bei λ = 0, leere Menge."),
    kachel!("lineare-algebra", "lineare-abbildung", "Lineare Abbildung und Matrix", "Urbild-Ebene mit Gitter, Figur „F“ und ziehbarem x neben der Bild-Ebene mit verformtem Gitter, Bild der Figur und A x; die Spalten der 2×2-Matrix sind als Bilder v₁ = A e₁, v₂ = A e₂ ziehbar, A x erscheint als Linearkombination x₁v₁ + x₂v₂ mit Zahlen; taugt für Matrix als Abbildung, Spalten als Bilder der Basisvektoren, Drehung, Scherung, Spiegelung, Streckung, Projektion sowie Kern, Bild, Rang und Dimensionsformel (bei Rang 1 als Geraden sichtbar)."),
    kachel!("mechanik", "coriolis", "Scheinkräfte auf der Drehscheibe", "Kräftefrei gleitender Körper zugleich im ruhenden System (gerade Bahn) und im mitdrehenden System (gekrümmte Bahn) mit Coriolis- und Zentrifugalkraft als Pfeilen, ihren Beträgen über der Zeit und eingesetzten Zahlen; taugt für beschleunigte Bezugssysteme, Richtung der Coriolis-Ablenkung und den Grenzfall „ruht im Inertialsystem, kreist im drehenden“."),
    kachel!("mechanik", "gekoppelte-pendel", "Gekoppelte Pendel", "Zwei gleiche Pendel mit Koppelfeder in vier gekoppelten Ansichten (Pendel mit Zerlegung der Auslenkungen in die zwei Moden, Auslenkungen q₁(t), q₂(t) mit Einhüllender und Schwebungszeit T_S, Normalkoordinaten Q₁(t), Q₂(t) als zwei reine Sinusschwingungen, Energie je Pendel und je Mode); taugt für kleine Schwingungen mit M und K, Eigenfrequenzen ω₁ = √(g/l) und ω₂ = √(g/l + 2k/m), Normalkoordinaten, Schwebung als Überlagerung zweier Moden und dafür, dass die Energie zwischen den Pendeln wandert, in jeder Mode aber bleibt."),
    kachel!("mechanik", "kepler", "Keplerbahn und effektives Potential", "Bahn im 1/r-Potential (Kreis, Ellipse, Parabel, Hyperbel) mit Sektoren gleicher Zeit, gekoppelt mit dem effektiven Potential, in dem der Abstand zwischen den Umkehrpunkten läuft; taugt für Flächensatz, Rückführung auf ein eindimensionales Problem, Bahntyp aus Energie und Drehimpuls und die Bahnformel r(φ) = p/(1 + ε cos φ)."),
    kachel!("mechanik", "kreisel", "Symmetrischer Kreisel", "Kräftefreier symmetrischer Kreisel nebeneinander im raumfesten System S (L fest, Figurenachse und ω laufen mit |L|/θ um L) und im körperfesten System S* (Figurenachse fest, ω* und L* laufen mit Ω = (θ − θ₃)/θ · ω₃* um sie), dazu ω₁*(t), ω₂*(t) mit der Periode 2π/|Ω| und die Zerlegung ω = L/θ + Ω e₃*; taugt für Euler-Gleichungen ohne Drehmoment, Nutation (reguläre Präzession), gestreckt gegen abgeplattet (Vorzeichen von Ω), Kugelkreisel und reine Eigendrehung; der Fall im Schwerefeld zeigt nur als Bild, dass L dann um die Senkrechte wandert, ohne Formel."),
    kachel!("mechanik", "minkowski", "Minkowski-Diagramm", "Raumzeit-Diagramm mit den Achsen von S und den gekippten Achsen von S′ samt Einheitsmarken, Lichtkegel und einem ziehbaren Ereignis E, dessen Koordinaten in beiden Systemen abgelesen und als Balken verglichen werden, dazu die Hyperbel s² = (ct)² − x² durch E sowie Uhr und Stab, die in S′ ruhen; taugt für Lorentz-Transformation, Relativität der Gleichzeitigkeit, invariantes Intervall (zeitartig, lichtartig, raumartig), Zeitdilatation und Längenkontraktion."),
    kachel!("mechanik", "phasenraum-pendel", "Pendel im Phasenraum", "Ebenes Pendel in drei gekoppelten Ansichten (Pendel, Potential V(θ) mit Energie-Linie, Phasenraum (θ, p) mit Bahnen konstanter Energie, Separatrix und Fixpunkten); taugt für Energieerhaltung in einer Dimension, Umkehrpunkte, Schwingung gegen Überschlag, Phasenraumfluss und Reibung als Spirale in den Fixpunkt."),
    kachel!("mechanik", "wirkungsprinzip", "Prinzip der stationären Wirkung", "Bahn zwischen zwei festen Punkten (Wurf im Schwerefeld oder Feder) mit fünf Griffen zum Verbiegen, dazu L = T − V entlang der Bahn, die Wirkung S als Balken neben der wahren Bahn und S[q + εh] als Kurve über ε; taugt für Variation mit festen Enden, „jede Verbiegung erhöht S“ im Schwerefeld und den Gegenfall Feder mit langer Zeit, bei dem die wahre Bahn nur stationär ist."),
    kachel!("messen", "ausgleichsgerade", "Ausgleichsgerade", "Messpunkte mit Unsicherheitsbalken zum Ziehen: erst eine eigene Gerade legen und ihre Abstandsquadrate sehen, dann die Ausgleichsgerade mit dem kleinsten D, den Residuen darunter, k ± Δk, d ± Δd und r². Für: kleinste Abstandsquadrate, Ausreißer in der Mitte und am Rand (Hebel), Residuen-Muster bei gekrümmten Daten, n = 2."),
    kachel!("messen", "fehlerfortpflanzung", "Fehlerfortpflanzung am Pendel", "g = 4π²·l/T² am Pendel: Die Intervalle l ± Δl und T ± ΔT werden über Steigung und Tangente zu Intervallen in g (Enden ziehbar), die Beiträge werden als Dreieck quadratisch addiert und mit dem Größtfehler verglichen, Formel mit eingesetzten Zahlen. Für: Fortpflanzungsgesetz, welche Größe dominiert, Grenze der Linearisierung."),
    kachel!("messen", "histogramm-gauss", "Vom Histogramm zur Gauß-Kurve", "Wiederholte Messung: Messwerte fallen aus der Messreihe einzeln ins Histogramm, dazu x̄, s_x, die Gauß-Kurve daraus und gestrichelt die wahre Verteilung; im letzten Schritt ein Zählexperiment mit Binomial-, Poisson- und Gauß-Verteilung. Für: Histogramm und Klassenzahl, Stichprobe gegen Grundgesamtheit, Binomial → Poisson → Gauß."),
    kachel!("messen", "mittelwert-unsicherheit", "Unsicherheit des Mittelwerts", "Viele Messreihen mit je n Messungen nebeneinander: Die Einzelwerte streuen immer mit s_x, die Mittelwerte um 1/√n schmaler; dazu die Kurve u_x = s_x/√n mit gezählten Punkten und der Vertrauensbereich x̄ ± k·u_x mit gezähltem Anteil. Für: s_x gegen u_x (Typ A), 1/√n-Gesetz, Erweiterungsfaktor k, kleine Stichproben (t-Faktor)."),
    kachel!("optik", "ueberlagerung", "Überlagerung zweier Wellen", "Zwei Wellen, ihre Summe Punkt für Punkt, Zeiger, Schwebung, Phasen- und Gruppengeschwindigkeit mit Dispersion."),
    kachel!("rechenmethoden", "ableitung-tangente", "Von der Sekante zur Tangente", "Kurve mit zwei ziehbaren Punkten, Sekante mit Steigungsdreieck und Tangente, gekoppelt mit der Ableitung f′ als eigener Kurve (mitlaufender Punkt), dem Differenzenquotienten m über Δx (Loch bei Δx = 0) und einer Lupe um P₀; taugt für Differenzenquotient und Grenzwert Δx → 0, Ableitung als Steigung, Extremum und Wendepunkt an f′ ablesen und den Knick von |x| als Stelle ohne Ableitung."),
    kachel!("rechenmethoden", "divergenz-rotation", "Divergenz und Rotation", "Ebenes Geschwindigkeitsfeld mit mitschwimmenden Teilchen (Quelle, Wirbel, Scherströmung, Sattel, gleichförmig) und einer ziehbaren quadratischen Testfläche: Fluss durch jede der vier Seiten und Zirkulation längs jeder Seite als Balken mit Summe, dazu Fluss und Zirkulation geteilt durch die Fläche über der Seitenlänge mit dem Grenzwert Fläche → 0; taugt für Divergenz als lokale Quellstärke, Rotation als lokale Wirbelstärke und die Gegenfälle neben der Quelle (Pfeile gehen auseinander, trotzdem quellenfrei), neben dem Wirbel (Feld kreist, trotzdem wirbelfrei) und Scherströmung (gerade Stromlinien, trotzdem Rotation)."),
    kachel!("rechenmethoden", "komplexe-zahlen", "Komplexe Zahlen", "Zwei ziehbare Zeiger z₁ und z₂ in der Gaußschen Zahlenebene mit Summe (Zeiger aneinanderhängen) oder Produkt (Beträge malnehmen, Winkel addieren), daneben Einheitskreis mit e^{iφ} und eine Tabelle in kartesischer und Exponentialform; taugt für Betrag und Winkel, Umrechnen der zwei Schreibweisen, Multiplikation als Drehstreckung, mal i als Vierteldrehung, konjugiert komplexe Zahl und n-te Wurzeln der Eins."),
    kachel!("rechenmethoden", "kurvenintegral", "Kurvenintegral", "Vektorfeld (Gradientenfeld oder Wirbelfeld) mit zwei Wegen zwischen denselben ziehbaren Endpunkten und einem laufenden Punkt: Anteil des Felds längs des Wegs als farbiges Band und über der Weglänge aufgetragen (Fläche = Integral), dazu die Bilanz I₁, I₂, Rundweg I₁ − I₂ und Potentialdifferenz bzw. umlaufene Fläche; taugt für das Kurvenintegral als Summe von F·dr, Vorzeichen (Feld schiebt mit oder bremst), Weg senkrecht zum Feld, Wegunabhängigkeit im Gradientenfeld (I = φ(r_b) − φ(r_a)), Zirkulation und Ringintegral."),
    kachel!("rechenmethoden", "oszillator-resonanz", "Gedämpfter Oszillator mit Antrieb", "Masse an der Feder mit Dämpfung β und Antrieb A cos(Ωt): Zeitverlauf x(t) mit Einschwingen und eingeschwungener Schwingung, Zeiger von Antrieb und Antwort mit Phasenwinkel, Eigenwerte λ₁,₂ in der komplexen Ebene (−β ziehbar) und Amplituden- und Phasenkurve über Ω mit ziehbarem Punkt; taugt für Schwingfall, aperiodischen Grenzfall und Kriechfall, für Einschwingen, Amplitude K(Ω), Phasenverschiebung (bei Ω = ω₀ genau π/2) und die Resonanzfrequenz √(ω₀² − 2β²)."),
    kachel!("rechenmethoden", "richtungsfeld", "Richtungsfeld und Euler-Schritte", "Richtungsfeld von y′ = f(x, y) für drei Gleichungen (Zerfall y′ = −λy, trennbar y′ = λxy, linear y′ = 1 − λy) mit ziehbarem Startpunkt: Lösungskurve aus der Schar, Euler-Polygon mit Schrittweite h, darunter die Steigung längs der Lösung gegen Eulers Treppe, daneben eine Lupe auf einen Schritt und der Fehler Euler − Lösung über x; taugt für Anfangswertproblem, Gleichgewicht (konstante Lösung, Start darüber oder darunter), das Euler-Verfahren und warum grobe Schritte überschießen (Faktor 1 − λh je Schritt)."),
    kachel!("rechenmethoden", "riemann-hauptsatz", "Fläche, Streifen und Hauptsatz", "Fläche unter 2·cos(πu/4) von a = 0 bis zur ziehbaren oberen Grenze x als Summe von n Streifen (über der Achse blau, darunter rot), gekoppelt mit der Flächenfunktion (ihre Steigung bei x ist die Höhe f(x)), der Bilanz oben/unten und dem Fehler der Summe über n; taugt für Riemann-Summe und bestimmtes Integral, negative Flächenanteile, den Hauptsatz (Ableitung der Flächenfunktion ist f) und F(x) − F(a)."),
    kachel!("rechenmethoden", "skalar-kreuzprodukt", "Skalarprodukt und Kreuzprodukt", "Zwei ziehbare Vektoren in der Ebene: Skalarprodukt als Länge mal Schatten (Projektion, Vorzeichenwechsel bei 90°) oder Kreuzprodukt als Parallelogrammfläche mit senkrechtem Vektor in einer kleinen 3D-Skizze (Rechte-Hand-Regel, kippt beim Vertauschen), dazu beide Produkte über dem Drehwinkel und die Rechnung mit Komponenten; taugt für geometrische Bedeutung, Vorzeichen, Antikommutativität und die Fälle parallel, senkrecht, antiparallel."),
    kachel!("statistik", "boltzmann-besetzung", "Boltzmann-Besetzung", "48 Atome im Wärmebad springen zwischen Niveaus (zwei Niveaus, Leiter oder dreifach entartetes oberes Niveau): Besetzung p_n = e^{−βE_n}/Z als Balken neben dem Niveauschema mit k_BT als Maßstab, dazu ⟨E⟩ und Wärmekapazität C über k_BT/ε mit Schwankungsband; taugt für Zustandssumme, Boltzmann-Faktor, Einfrieren bei k_BT ≪ ε, Sättigung bei k_BT ≫ ε, Schottky-Maximum und σ_E² = C k_B T²."),
    kachel!("statistik", "bose-fermi", "Bose- und Fermi-Statistik", "Mittlere Besetzung ⟨n_k⟩ von elf Einteilchenzuständen für Fermionen, Bosonen und den klassischen Grenzfall über der Energie, darunter Bosonen-Stapel und Fermionen-Kästchen auf derselben Achse, die universelle Auftragung über x = β(ε_k − μ) und die Teilchenzahl mit Anteil im Grundzustand; taugt für Fermi-Kante und ihr Aufweichen mit k_BT, Pauli-Verbot gegen Häufung im Grundzustand (μ → ε_0), Fugazität z und den verdünnten Grenzfall, in dem alle drei Kurven zusammenfallen."),
    kachel!("statistik", "ising-modell", "Ising-Modell", "32×32-Spingitter als laufende Monte-Carlo-Simulation (Metropolis) mit Verlauf von m und E je Sweep, daneben die grafische Lösung m = tanh(βμB + βzJm) und das Diagramm m(T) mit Molekularfeld-Kurve, exakter Kurve und dem Punkt der Simulation; taugt für Ordnung gegen Wärmebewegung, spontane Magnetisierung, Phasenübergang bei T_c, Wirkung eines äußeren Feldes und den Fehler der Molekularfeldnäherung (k_BT_c = 4J statt 2,269 J)."),
    kachel!("statistik", "zweizustandssystem", "Zweizustandssystem", "N Atome mit zwei Niveaus bei fester Energie E = N₁ε (mikrokanonisch): Atomfeld mit wandernden Anregungen, Besetzung der beiden Niveaus, S = k_B ln Ω über E mit exakten Punkten, Stirling-Kurve und Tangente der Steigung 1/T, darunter k_BT über E mit Pol bei E = Nε/2; taugt für Abzählen von Mikrozuständen, Entropiemaximum bei halber Besetzung, 1/T = ∂S/∂E und negative Temperatur bei Besetzungsinversion."),
    kachel!("thermodynamik", "carnot-zyklus", "Carnot-Zyklus", "Kolben mit idealem Gas an heißem und kaltem Wärmebad, gekoppelt mit P-V- und T-S-Diagramm, ein Punkt läuft A-B-C-D; Wärme und Arbeit je Teilschritt und als Balken, Flächen als Arbeit und Wärme, Wirkungsgrad 1 - T_c/T_h mit eingesetzten Zahlen; taugt für Kreisprozess, Vorzeichen von Q und W und die Frage, wovon der Wirkungsgrad abhängt."),
    kachel!("thermodynamik", "gleichgewicht-entropie", "Thermisches Gleichgewicht", "Zwei Systeme tauschen über eine wärmedurchlässige Wand Energie: Teilchenbild mit Wärmefluss, S(1), S(2) und ihre Summe über U(1) mit laufendem Punkt, Tangenten als 1/T und Temperaturbalken; zeigt, dass die Gesamtentropie genau dort maximal wird, wo die Temperaturen gleich sind (auch: es gleicht sich die Temperatur an, nicht die Energie)."),
    kachel!("thermodynamik", "legendre-transformation", "Legendre-Transformation", "Konvexe Kurve Y(X) mit ziehbarer Tangente und ihrem Achsenabschnitt Psi = Y - P X, daneben entsteht beim Ziehen Psi(P) auf derselben Höhenskala; zeigt dieselbe Information als Punkte und als Tangenten, den Rückweg (Steigung -X, Achsenabschnitt Y), warum Y(P) allein nicht reicht, den Knick bei einem geraden Stück und den Bezug U(S) zu F(T) = U - TS."),
    kachel!("thermodynamik", "phasenuebergang-maxwell", "Maxwell-Konstruktion", "Van-der-Waals-Isotherme im P-v-Diagramm mit Schleife, Maxwell-Konstruktion (gleiche Flächen) und Hebelgesetz, gekoppelt mit μ(P) samt Schleife, einem Zylinder mit Flüssigkeit und Gas und dem Phasendiagramm P(T); taugt für Phasenübergang erster Ordnung, stabile, metastabile und instabile Zustände, Koexistenz, kritischen Punkt und die Steigung der Koexistenzlinie (Clausius-Clapeyron)."),
];

/// How to use the library and the kit, for the tutor's order; [`index`] follows it there.
pub const LEITFADEN: &str = include_str!("bibliothek/leitfaden.md");

pub fn kachel(key: &str) -> Option<&'static Kachel> {
    BIBLIOTHEK.iter().find(|k| k.key == key)
}

/// The tiles for the tutor's order: per subject one short line each, key and title. The order is
/// sent with every preparation, so the descriptions stay with `erklaer_vorlagen`.
pub fn index() -> String {
    let mut aus = String::from("## Fertige Kacheln (`erklaer_vorlagen` mit `key`)\n");
    let mut fach = "";
    for k in BIBLIOTHEK {
        if k.fach != fach {
            fach = k.fach;
            let _ = write!(aus, "\n### {fach}\n\n");
        }
        let _ = writeln!(aus, "- `{}`: {}", k.key, k.titel);
    }
    aus
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::erklaer::vorlagen::VORLAGEN;
    use crate::tafeln::{self, Quelle};
    use crate::Vault;
    use chrono::DateTime;
    use std::collections::BTreeSet;

    /// Every finding at once, each with its file: a tile is mended by its author, not here.
    fn ohne_befund(befunde: &[String]) {
        assert!(befunde.is_empty(), "\n{}", befunde.join("\n"));
    }

    #[test]
    fn every_tile_passes_the_check_of_an_erklaerkachel_and_is_saved_clean() {
        let dir = tempfile::tempdir().unwrap();
        let v = Vault::init(dir.path()).unwrap();
        v.set_device("pc").unwrap();
        let jetzt = DateTime::parse_from_rfc3339("2026-12-11T18:00:00+01:00").unwrap();
        let mut befunde = Vec::new();
        let mut gespeichert = 0;
        for k in BIBLIOTHEK {
            match tafeln::neu(&v, k.titel, Quelle::Geruest(k.html), None, &[], jetzt) {
                Ok(n) => {
                    assert_eq!(n.tafel.geruest, Some(crate::erklaer::GERUEST));
                    tafeln::schreiben(&v, &n).unwrap();
                    gespeichert += 1;
                }
                Err(e) => befunde.push(format!("{}/{}.html: {e}", k.fach, k.key)),
            }
        }
        let (dateien, im_vault) = tafeln::pruefe(&v).unwrap();
        assert_eq!(dateien.len(), gespeichert);
        befunde.extend(im_vault.iter().map(|b| format!("{b:?}")));
        ohne_befund(&befunde);
    }

    #[test]
    fn every_tile_has_steps_parts_a_slider_and_a_formula_for_the_frame() {
        let mut befunde = Vec::new();
        for k in BIBLIOTHEK {
            let fehlt = [
                ("data-schritt=\"", "kein `data-schritt`"),
                ("data-teil=\"", "kein `data-teil`"),
                ("Erklaer.regler(", "kein `Erklaer.regler(`"),
                // Formulas as text for the frame's KaTeX.
                ("$", "keine Formel in `$…$`"),
            ];
            let mut was: Vec<&str> = fehlt
                .iter()
                .filter(|(nadel, _)| !k.html.contains(nadel))
                .map(|(_, text)| *text)
                .collect();
            // `\htmlClass` needs a trust the frame's KaTeX does not have.
            if k.html.contains("htmlClass") {
                was.push("`htmlClass`");
            }
            if !was.is_empty() {
                befunde.push(format!("{}/{}.html: {}", k.fach, k.key, was.join(", ")));
            }
        }
        ohne_befund(&befunde);
    }

    #[test]
    fn the_keys_are_unique_sorted_by_subject_and_no_key_of_a_template() {
        let ort: Vec<(&str, &str)> = BIBLIOTHEK.iter().map(|k| (k.fach, k.key)).collect();
        assert!(ort.windows(2).all(|p| p[0] < p[1]), "nach Fach, dann Key");
        let keys: BTreeSet<&str> = BIBLIOTHEK.iter().map(|k| k.key).collect();
        assert_eq!(keys.len(), BIBLIOTHEK.len(), "ein Key in zwei Fächern");
        for k in BIBLIOTHEK {
            assert!(VORLAGEN.iter().all(|v| v.key != k.key), "{}", k.key);
            let name = |s: &str| {
                (1..=crate::erklaer::MAX_NAME).contains(&s.len())
                    && s.bytes()
                        .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
            };
            assert!(name(k.key) && name(k.fach), "{}/{}", k.fach, k.key);
            assert!(!k.titel.trim().is_empty(), "{}", k.key);
            let b = k.beschreibung;
            assert!(!b.trim().is_empty() && !b.contains('\n'), "{}", k.key);
            assert_eq!(kachel(k.key), Some(k));
        }
        assert_eq!(kachel("geruest"), None);
    }

    /// The pages are written by many hands: one that nobody entered would never reach the tutor.
    #[test]
    fn every_page_in_the_folder_stands_in_the_library() {
        let ordner =
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src/erklaer/bibliothek");
        let mut seiten = BTreeSet::new();
        for fach in std::fs::read_dir(&ordner).unwrap() {
            let fach = fach.unwrap().path();
            if !fach.is_dir() {
                continue;
            }
            for datei in std::fs::read_dir(&fach).unwrap() {
                let datei = datei.unwrap().path();
                if datei.extension().is_some_and(|e| e == "html") {
                    let teil =
                        |p: &std::path::Path| p.file_stem().unwrap().to_str().unwrap().to_string();
                    seiten.insert(format!("{}/{}.html", teil(&fach), teil(&datei)));
                }
            }
        }
        let eingetragen: BTreeSet<String> = BIBLIOTHEK
            .iter()
            .map(|k| format!("{}/{}.html", k.fach, k.key))
            .collect();
        let fehlt: Vec<&String> = seiten.difference(&eingetragen).collect();
        assert!(fehlt.is_empty(), "nicht in BIBLIOTHEK: {fehlt:?}");
    }

    #[test]
    fn the_index_lists_every_tile_under_its_subject_in_one_short_line() {
        let i = index();
        let mut ab = 0;
        for k in BIBLIOTHEK {
            let zeile = format!("\n- `{}`: {}\n", k.key, k.titel);
            let fach = i.find(&format!("\n### {}\n", k.fach)).expect(k.fach);
            let ort = i.find(&zeile).unwrap_or_else(|| panic!("{}", k.key));
            assert!(fach < ort && ab < ort, "{}", k.key);
            ab = ort;
            // The order goes out with every preparation: the descriptions would make it long.
            assert!(!i.contains(k.beschreibung), "{}", k.key);
        }
        let faecher: BTreeSet<&str> = BIBLIOTHEK.iter().map(|k| k.fach).collect();
        assert_eq!(i.matches("\n### ").count(), faecher.len());
        assert_eq!(i.matches("\n- `").count(), BIBLIOTHEK.len());
    }

    #[test]
    fn the_guide_says_how_to_take_a_tile_and_names_the_kit() {
        for wort in [
            "# Bibliothek fertiger Kacheln und Zeichen-Baukasten `Bild`",
            "`erklaer_vorlagen` mit\n`key`",
            "`erklaer_bauen`, Größe 1280 × 800",
            "Der Knopf nennt den\n   Fall, nie das Ergebnis.",
            "`tempo` auf 0",
            "## `Bild` in Kürze",
            "Bild.start(\"#bild\"",
            "g.teil(\"name\", rechteck)",
            "g.griff(\"name\", x, y",
            "Bild.wahl(\"ansicht\"",
            "Bild.zufall(7)",
            "`Bild.start` zeichnet sofort einmal",
            "(`Bild.stelle` im `zieh`)",
        ] {
            assert!(LEITFADEN.contains(wort), "{wort} fehlt");
        }
        assert!(LEITFADEN.ends_with(".\n"));
    }
}
