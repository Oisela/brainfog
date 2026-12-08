# Gestaltungsregeln der App

Prüfbare Abhakliste für Reviews und PRs: `docs/DESIGN-REGELN.md` (D1–D22).

Kurz und verbindlich. Die Werte stehen in `tokens.css`, die Bausteine in `base.css` und `notizbuch.css`. Die Struktur (Token-Namen, Stufen-Formen, Fachkarte, Kapitel-Raster) stammt aus der Lernzentrale. Das Aussehen ist seit 0.8.20 das **Notizbuch** (30. 11., Vorlage derivenotes.com, nichts davon kopiert): helles, fein gepunktetes Papier, Tinte, Inter, ein gedämpftes Grün, mittlere Ecken, von Hand gezeichnete Linien. Lichtbank, Graphit und das Schema Papier sind darin aufgegangen.

## Die drei Abläufe (daran richten sich die Ansichten aus)
Höchstens 2–3 Klicks, klare Beschriftungen, keine Sackgassen. Jede Ansicht zeigt, wo man ist (Titel oder Brotkrumen „Fächer / E4“, „Lektionen / Titel“) und wie man zurückkommt.

- **A „Hinsetzen: Was ist heute dran?“** Heute → Hauptknopf „Weiterlernen“ (läuft eine Lektion) → Spieler, **1 Klick**; oder „Lernpfad öffnen“ (nächstes Thema des Fachs mit der nächsten Prüfung) → Wahl der Stufe → Spieler, **2 Klicks**.
- **B „Ein Thema durchlernen“** Cortex → Zeile des Fachs → Reiter „Themen“ → Kästchen oder Block des Themas → „Lernpfad“ oder eine Aufgabe → Wahl der Stufe (C „mit Erklärung“, H „mit Hilfe“, A „aus dem Kopf“, je ein Satz, die gewohnte Stufe als Hauptknopf) → Spieler → Kernaussage → Bilanz mit „Weiter mit &lt;nächstes Thema&gt;“ oder „Andere Lektion“. Die Wahl zeigt die Stufe als Buchstaben ohne Stufenfarbe.
- **C „Vor der Prüfung wiederholen“** Cortex: je Fach ein Kästchen pro Thema (gefüllt in der Fachfarbe = sitzt, halb = mit Hilfe, Ring = diese Woche dran) → das Fach öffnet bei „Themen“ → Klick aufs Kästchen springt zum Block des Themas. Die Stufen-Tabelle steht unter „Mehr“. Home zeigt je Prüfung einen Balken „allein gekonnt“.

## Farbrollen
- `paper` Seite, `sheet` Karten und Seitenleiste, `faint` Hover und leere Balken, `rule` Haarlinien, `rule-stark` der Rand von Knöpfen, Feldern und Kästchen.
- `ink` Text, `muted` Nebentext.
- `accent` ist der **einzige** Akzent, ein gedämpftes Grün: Hauptknopf, aktueller Ort, gewählte Option, heute, Fokus, Verweise, das eine Wort im Titel, Handschrift. `accent-soft` ist seine Fläche für den aktuellen Ort. Nie als Fläche für Deko, „nicht überall grün“.
- Stufen: offen gestrichelt (`st0`), C Ocker-Ring (`st1`), H Moos mit Füllung (`st2`), A volle Tinte (`st3`). Immer Farbe **und** Form **und** Buchstabe.
- `due` Rost = Prüfung nah, `ok`/`bad` richtig/falsch, immer mit Wort oder Zeichen.
- Status (`.status` in `base.css`): `status-offen` grau, `status-laeuft` Blau, `status-geloest` Grün, `status-hilfe` Ocker, `status-fehler` gedämpftes Rot. Nur als kleine Marke, Randlinie oder Wort, nie als Fläche; das Wort sagt es immer mit. Gilt in Lektionsliste, Spieler (Ergebnis, Hinweise, Lösung) und Bilanz.
- Fortschritt auf Heute in der Fachfarbe (`x1`–`x5`), nie in Stufenfarben und nie mit „noch offen“-Zahlen. Die Ringe (UI-NEU-2) zeigen je Fach den Anteil bearbeiteter Lernpfade, keine Stufen. Das Infofeld ist grau: „hinter dem Plan“ ist ein Wort in `muted`, nie eine Farbe und nie eine Zahl, und Netzfehler zeigen nichts.
- `pause` ist die eine farbige Vollfläche der App (Pausen), hell und dunkel gleich.
- Ein Aussehen, hell und dunkel; das dunkle Schema ist aus dem hellen abgeleitet (dieselben Rollen, das Grün angehoben). Farbschema Hell, Dunkel oder System, Standard ist Hell (18. 11.). Jede Textfarbe hält 4,5 : 1 auf `paper`, `sheet` und `faint` (`kontrast.test.ts`), darum sind Grau, Rost und die Fachfarben etwas dunkler als im Entwurf. Keine Verläufe und keine Schatten außer Fokusring, Papier und Rahmen (unten, „Notizbuch“).

## Schrift
- Schriften liegen gebündelt in `design/schriften/` (OFL-1.1, Lizenz daneben, ABLAUF Nr. 30), nie aus dem Netz und nie eine nur installierte: `--sans` Inter (mit optischer Größe, Titel bekommen den Display-Schnitt), `--serif` STIX Two Text, `--hand` Playpen Sans, `--atkinson` Atkinson Hyperlegible Next, `--mono` Atkinson Hyperlegible Mono. Die Handschrift des Entwurfs (Excalifont) ist nicht eingebaut: Ihre Lizenz ließ sich nicht belegen (die Schriftdatei sagt „All rights reserved“, ein Lizenztext liegt nicht bei).
- Lesetext in `--lesefont` (Standard Inter, umschaltbar auf Atkinson oder Serif, Lesemodus = serifenlos + 2 px).
- Bedienung (Knöpfe, Reiter, Seitenleiste, Zahlen, Etiketten) und Überschriften in `--sans`. Titel in 650, Abschnitte in 600, leicht eng gesetzt.
- Skala wie im Entwurf: 13 Etikett · 14 klein · 15 Bedienung · 17 Text · 20 Abschnitt (h2) · 32 Titel (h1). Keine anderen Größen. Ein Pixel unter Lichtbank, weil Inter rund 7 % breiter läuft als Atkinson und größer wirkt: So behält jede Beschriftung ihren Platz. Die Zeilenhöhen sind geblieben.
- Etiketten in Satzschreibung, nie in Großbuchstaben. Zahlen tabellarisch (`tabular-nums`). Monospace nur für Pfade und Code.

## Abstände und Raster
- 4-px-Raster: `--s1` 4 · `--s2` 8 · `--s3` 12 · `--s4` 16 · `--s6` 24 · `--s8` 32. Dichte „kompakt“ verkleinert sie, nicht die Schrift.
- Seiten wachsen mit dem Fenster und halten nur den kleinen Rand `--seite-rand`; die Einstellung „Breite der Seiten“ begrenzt `--seite-max` auf Wunsch (1440 oder 1120 px). Fließtext bleibt bei 68 Zeichen (`--zeile-max`).
- Was auf breiten Fenstern zu lang würde, teilt sich in Spalten (`repeat(auto-fill, minmax(…))`), nicht in leere Ränder: Themen, Lektionen, Abschnitte der Einstellungen, Teilaufgaben.
- Kanten fluchten: Karteninhalt, Raster und Knöpfe auf derselben linken Linie.

## Formen
- Mittlere Ecken (nicht rund, nicht kantig): `--r-sm` (6 px, wie die Werkzeuge des Whiteboards; 4. 12.) für Knöpfe, Felder, Zellen; `--r-md` (8 px) für Karten und Dialoge; `--r-xs` (4 px) für Marken, Chips, Kästchen und Tooltips. Kleines (Tastenkürzel, Balken) bekommt die halbe Ecke. Listenzeilen mit Haarlinie bleiben eckig. `--r-rund` nur für den Schalter. Ringe sind Kreise. Keine Pillen-Knöpfe, keine festen Pixel-Radien in Komponenten.
- **Symbole** kommen aus `design/SymbolBild.tsx`: eigene Inline-SVG auf 20-px-Raster, eine Strichstärke, `currentColor`. Immer Beiwerk: Das Wort oder `aria-label` trägt die Bedeutung. Keine Symbolbibliothek.
- **Eine Knopfhöhe:** `--knopf-h` (44 px, kompakt 30 px) für jeden Knopf, jedes einzeilige Feld und die Segmentwahl; nur Chips (Fehlertypen) nutzen `--knopf-h-klein`. Knöpfe in einer Zeile sind gleich hoch.
- **Tastenkürzel** stehen als kleines `<kbd>` rechts neben dem Wort, nie darunter; ein Knopf mit Kürzel bricht nicht um.
- **Ein/Aus** ist ein echter Schalter (`design/Schalter.tsx`, `role="switch"`), kein Knopf mit „ja/nein“ im Text.
- Karte = `sheet` + 1 px `rule`. Nicht alles in Karten packen: Listen und Reiter stehen frei auf dem Papier.

## Notizbuch (0.8.20, A1)
Woraus die Seiten gebaut werden. Alles ist selbst gezeichnet oder gerechnet; die Striche sind Masken aus `tokens.css` (`--tinte-*`), nehmen also jede Farbe und beide Schemata. Ein Strich ist immer Beiwerk: Das Wort daneben trägt die Bedeutung.

| Baustein | Wo | So |
|---|---|---|
| Papier | `body` (`--papier-bild`) | liegt unter jeder Seite; eine Ansicht mit eigener Fläche deckt es zu |
| Wort im Titel | `.titelwort`, `.titelpunkt` | `<h1>Dein <em class="titelwort">Tag</em><span class="titelpunkt">.</span></h1>`, ein Wort je Titel |
| Randnotiz | `.randnotiz` | Handschrift, klein und grün, nie für etwas, das man zum Handeln lesen muss |
| Linie | `.tinte-linie`, `.tinte-unter` | `<hr class="tinte-linie">` zwischen Abschnitten; `.tinte-unter` zeichnet sie unter ein Element (Überschrift, Kopfzeile), das dafür unten Platz lässt |
| Strich am Rand | `.tinte-rand` | links an einer Fach-Zeile oder einem Block; Farbe über `--strich-farbe` (Fachfarbe) |
| Rahmen | `.rahmen`, `.rahmen-akzent`, `.rahmen-frist` | um das Wichtige einer Seite (Dein Tag, diese Woche, Fristen, Vorschläge), innen eine Spur weißer; nicht um alles, und kein Rahmen im Rahmen |
| Haken, Kreis | `design/Tinte.tsx`: `<Haken zieht />`, `<Kreis art="leer\|laeuft\|voll" />` | so groß wie die Schrift (`1em`), Farbe der Schrift; `zieht` zeichnet den Haken beim Erscheinen |
| Skizzen | `<Skizze name="heft\|fahne\|gipfel\|woche\|sonne\|mond" />` | 128 × 96 px neben einem Abschnitt, zeichnet sich selbst; auf schmalen Fenstern weglassen |
| Balken | `<Balken anteil={0.6} farbe="var(--x1)" name="T3 diese Woche" />` | Fortschritt wie von Hand ausgemalt, in der Fachfarbe; `name` ist Pflicht (Screenreader) |
| Übergang | `.wird-scharf` | Unscharfes wird scharf; nur für Kleines (ein Schritt, ein Titel), nie für eine ganze Seite |
| Logo | `design/Logo.tsx` | „Brainfog“ mit dem Licht als i-Punkt, immer so; steht in der Kopfzeile und als Titel der Vault-Wahl |
| Start | `design/Start.tsx` | läuft in `App.tsx` über der ladenden App, Klick oder Taste überspringt; entfällt mit „Weniger Bewegung“ |

## Erklärtext
- Erklärender Kleintext steht nicht auf der Seite, sondern in `design/Hilfe.tsx`: ein stilles Zeichen neben dem, was es erklärt, der Text beim Drüberfahren, bei Tastatur-Fokus und beim Antippen. Nicht `title=`, das erreicht weder Tastatur noch Touch.
- Auf der Seite bleibt, was man zum Handeln braucht: Fehler, Warnungen, Status, Zahlen, der Hinweis auf den nächsten Schritt. Pflicht-Erklärungen zeigen sich einmal, wie im Plan.
- In Lernansichten (Lektion, Runde, Probeprüfung) wird nichts versteckt, was beim Lernen gebraucht wird.

## Zustände
- Jede Bedienung reagiert: Hover (`faint`, dunklerer Rand), Fokus (2 px `accent`-Ring, nur Tastatur), gedrückt (1 px nach unten), deaktiviert (45 %).
- Bewegung antwortet auf eine Handlung und läuft nur über `opacity` und `transform`, damit sie nie ein Layout auslöst; die Breite der Seitenleiste springt deshalb, nur ihre Wörter blenden ein.
- Übergänge 150 ms (Farben), 200 ms (Balken). Bestätigung höchstens 0,8 s, nie in Schleife (Ausnahme: das Licht am i von „Brainfog“, am Start und im Logo, das ganz sanft atmet, wie im Entwurf). Bewegung schaltet allein der Schalter „Weniger Bewegung“ ab (Einstellungen › Darstellung, Standard aus, `data-anim="aus"`). `prefers-reduced-motion` wird **nicht** gefragt (30. 11.): Ein Desktop, dessen eigene Animationen aus sind, meldet es jeder Seite, und die App stünde still. Was sich selbst zeichnet oder einblendet, ist darum ohne Animation vollständig: Verstecken nur innerhalb der eigenen Keyframes (`from`), nie im Grundzustand.
- Laden: ein ruhiger Satz an der Stelle des Inhalts. Leer: sagen, was fehlt und was man tun kann.

## Hierarchie
- Pro Ansicht **ein** Hauptziel und **ein** Hauptknopf (`button.primaer`). Alles andere ist Rahmenknopf oder Verweis.
- Titelzeile: Titel links, höchstens eine stille Aktion rechts.

## Symbole (8. 12.)

Ein Symbol bedeutet überall dasselbe. Vor einem neuen Knopf hier nachsehen; fehlt eines, kommt es in `SymbolBild.tsx` und in diese Liste. Wo ein Symbol steht, steht kein Wort daneben: Der Name kommt beim Darüberfahren (`title`) und als `aria-label`. In einem Menü haben entweder alle Einträge ein Symbol oder keiner.

| Symbol (`SymbolBild`) | Bedeutet | Steht z. B. |
|---|---|---|
| `mikrofon` | Vorlesung, Sprechen, Diktat | Kette, Cortex-Kachel, Feld des Tutors |
| `buch` | Theorie, Lektion | Kette, Cortex-Kachel, „Lektion erstellen“ |
| `aufgaben` | Übungsblatt, Übung | Kette, Cortex-Kachel, „Übung erstellen“ |
| `wiederholen` | Karten wiederholen | Kette, Cortex-Kachel |
| `kopieren` | Karteikarten (neu, vorgeschlagen) | Abschluss |
| `gehirn` | Cortex, Gehirn | Abschluss, Orte |
| `oeffnen` | Öffnen | Rechtsklick-Menüs |
| `stift` | Umbenennen, Schreiben | Rechtsklick-Menüs, PDF |
| `pin` | Anpinnen, Lösen | Verlauf |
| `papierkorb` | Löschen (immer mit Nachfrage) | Rechtsklick-Menüs |
| `einstellungen` | Einstellungen | Leiste links unten, Tutor |
| `feedback` | Feedback | Leiste links unten (zugeklappt: Kopf) |
| `fokus` | Fokus-Modus | Kopf rechts |
| Mond | Schluss für heute | Kopf, ganz rechts |
| `einklappen` / `ausklappen` | Leiste zu / auf | Verlauf, Tutor |
| `info` (ⓘ) | Erklärung beim Darüberfahren | überall statt Erklärtext |
| `textmarker`, `radierer`, `notizen`, `ausschnitt` | Werkzeuge im PDF | PDF in Dateien und als Kachel (gleiche Leiste) |

Rechtsklick-Menüs sehen überall aus wie das der Dateien (`explorer-menue explorer-kontext`). Multiple Choice sieht überall aus wie im Chat des Tutors (`chat-frage-*`). Ein PDF zeigt überall `PdfFenster` mit derselben Leiste.

## Nicht
- Lila oder blaue Verläufe, Schatten unter jeder Karte, Emojis als Marker, alles zentriert.
- Großbuchstaben-Etiketten über jedem Block, Pfeile an Knopftexten, Ausrufezeichen.
