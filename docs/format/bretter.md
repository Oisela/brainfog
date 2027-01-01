# Bretter (B0)

Ergänzt „Typen“ und „Log-Ereignisse“ in `docs/FORMAT.md`. Rein additiv, die Schema-Version bleibt 1: Ältere Versionen kennen den Ordner `bretter/` nicht und lassen ihn liegen. Dieses Dokument ist der Vertrag für den Bau (B1 bis B7, [am Ende](#bauplan)); noch ist nichts davon gebaut.

Ein Brett ist eine Fläche, auf die der Tutor und der Nutzer Elemente legen: Texte, Formeln, Rechnungszeilen, Kästen, Pfeile, Pfade, dazu vorhandene Tafeln und Applets als Karten. Gespeichert wird kein fertiges Bild, sondern ein Log: wer was wann gelegt, geändert, weggenommen oder verbunden hat. Was gerade auf dem Brett liegt, rechnet der Kern aus diesem Log; die Lektions-Tafel ist ein Brett, dessen Elemente einen `schritt` tragen, und „Schritt für Schritt abspielen“ ist das Log in seiner Reihenfolge.

**Log statt Datei: Entscheidung nach Empfehlung von Fable, 11. 11. 2026.** Der Tutor (eigener Prozess über `lern-mcp`) und der Nutzer schreiben gleichzeitig auf dasselbe Brett. Eine Datei, die beide ersetzen, gibt Konflikte; ein Log, an das beide anhängen, nicht. Zwei Geräte schreiben in zwei Dateien (Grundregel 6), Git führt sie ohne Konflikt zusammen. Eine erste Fassung dieses Dokuments hatte die Lage in einer Datei, das gilt nicht mehr.

**Seit 0.6 (F1)** ist das Brett das Whiteboard des Tutors, und was darauf liegt, heißt in der Oberfläche **Kachel**. Dazu gekommen sind die Kacheln `rechnung`, `graph`, `tabelle`, `dreid` und `strich` ([unten](#kacheln-06-f1)); Block und Verlauf stehen in [Whiteboard](whiteboard.md). Das **Wandern der Terme ist gestrichen** (13. 11.: fliegende Zeichen waren unverständlich); es war nie gebaut.

**Warum nicht die Tafel:** Eine [Tafel](tafeln.md) wird nie geändert, läuft abgeschottet und darf nichts einbetten. Sie bleibt, wie sie ist, und liegt auf dem Brett als Karte `tafel`.

## Ort und Dateien
`bretter/<id>-<slug>/`, in Git und synchronisiert. `<id>` ist eine ULID, der Slug kommt aus dem Titel (Grundregeln 1 und 2). Programme finden ein Brett über die ersten 26 Zeichen des Ordnernamens, nie über den Slug. Keine Unterordner.

- **`brett.md`:** der Kopf, nur Frontmatter.
  - Pflicht: `id` (gleich dem Anfang des Ordnernamens), `typ: brett`, `schema: 1`, `titel` (eine Zeile, 1–200 Zeichen).
  - Optional: `fach` (ID), `thema` (ID), `lektion` (ID: das Brett dieser Lektion). Ohne alle drei ist es ein **freies Brett**.
  - Optional: `cortex` (0.6, K1): der Name des Cortex-Ordners; dann ist das Brett ein **Whiteboard** dieses Cortex ([Whiteboard](whiteboard.md#whiteboards-je-cortex)).
  - Optional: `begleit` (0.9, WBB3): die Datei, zu der das Brett gehört, als feste Kennung oder, ohne eine, als Pfad des PDFs; dann ist es ihr **Begleit-Board** ([Whiteboard](whiteboard.md#begleit-board-09-wbb3)). Bretter ohne das Feld gelten weiter wie bisher.
  - Den Titel ändert die App zeilenweise wie bei Fach und Thema. Der Text unter dem Frontmatter bleibt leer.
- **`<geraet>-<JJJJ-MM>.jsonl`:** die Ereignisse, eine Datei je Gerät und Monat, nur angehängt über `lern_core::log::append` (Grundregel 6). Tutor und App auf demselben Gerät schreiben in dieselbe Datei; `append` schreibt jede Zeile in einem Aufruf, so mischen sich zwei Zeilen nicht.

Angelegt wird ein Brett als Ganzes: `brett.md` atomar in `bretter/.neu-<id>/`, das danach umbenannt wird, wie bei Tafeln.

## Ereignisse
Jede Zeile hat wie alle Logs `t`, `geraet` und `art` (Grundregel 8: JSON kompakt, Schlüssel sortiert). Dazu tragen alle sechs **`wer`**: `tutor` oder `ich` (der Lernende); `brett_einschub` nur `tutor`.

| `art` | Felder | Wirkung |
|---|---|---|
| `brett_lege` | `element`, `wer`, optional `schritt`, `satz`, `einschub` | legt ein Element (Form unten). `schritt` ist eine ganze Zahl ab 1, `satz` der Untertitel des Schritts (1–300 Zeichen, Formeln in `$…$`), `einschub` die ULID eines über `schritt_einfuegen` angelegten Zwischenschritts (LK5) |
| `brett_aendere` | `id`, `felder`, `wer` | ändert Felder eines liegenden Elements oder einer Verbindung. `felder` ersetzt die genannten Felder, `null` entfernt ein optionales (siehe „Was `felder` darf“) |
| `brett_weg` | `id`, `wer` | nimmt ein Element oder eine Verbindung weg. Mit einem Element verschwinden seine Verbindungen aus dem Stand, ohne eigene Zeile |
| `brett_verbinde` | `id`, `von`, `nach`, `wer`, optional `text`, `richtung`, `farbe`, `seite`, `von_seite` | verbindet zwei liegende Elemente. `text` ist eine Beschriftung (eine Zeile, 1–200 Zeichen). `richtung` bestimmt die Pfeilspitzen, `farbe` ist eine der Farben der Elemente (sieben kräftige und elf sanfte, siehe unten) (ohne: die Linie in der Grundfarbe). `seite` (`oben`, `rechts`, `unten`, `links`) ist der Punkt der Zielkachel (`nach`), an dem der Pfeil einrastet; ohne `seite` sucht die Fläche den kürzesten Weg. `von_seite` (VA2, additiv, dieselben vier Wörter) ist der Punkt der Startkachel (`von`), an dem er den Pfeil herausgezogen hat; der Pfeil verlässt sie dort. Ohne `von_seite` beginnt er wie bisher am Rand Richtung Ziel. Beide sind mit `brett_aendere` änderbar, `null` nimmt sie weg. Ein unbekanntes Wort in `richtung` oder `seite` macht die Zeile ungültig. Ein unbekanntes Wort in `farbe` (etwa von einer neueren Version) zeichnet beim Lesen wie ohne Farbe, wie bei einem Element; beim Schreiben lehnt der Kern es ab (auch bei `brett_aendere` an einer Verbindung). Eine ältere Version der App überspringt ein `brett_aendere` mit `seite` und meldet es (wie jedes unbekannte Feld) |
| `brett_antwort` | `id`, `gewaehlt`, `wer`, `richtig` | des Nutzers Antwort auf eine liegende `frage` (BRETT-K1, siehe unten) |
| `brett_einschub` | `id`, `plan`, `nach`, `titel`, `kacheln`, `wer`, optional `abschnitt` | fügt in einer laufenden Lektion einen Zwischenschritt nach Punkt `nach` (ab 1, bei Kapiteln mit `abschnitt` ab 1) ein und verschiebt die Tutor-Kacheln in `kacheln` atomar um 64 Einheiten nach unten (`wer` ist `tutor`, LK5) |

- **`schritt` und `satz`:** `schritt` ist eine ganze Zahl ab 1. Ist `schritt` etwas anderes (0, negativ, Kommazahl, Text) oder steht `satz` ohne `schritt` da, ist die ganze Zeile ungültig: beim Lesen übersprungen und gemeldet, beim Schreiben abgelehnt.
- **IDs:** Elemente und Verbindungen haben je eine ULID, in einem gemeinsamen Namensraum je Brett, nie wiederverwendet. Gibt es die `id` eines `brett_lege` oder `brett_verbinde` im Brett schon (Element oder Verbindung, liegend oder weggenommen), wird die Zeile übersprungen und gemeldet. Eine ULID, weil zwei Geräte und zwei Prozesse sonst dieselbe nächste Nummer vergeben.
- **`t` setzt der Kern:** `t = max(jetzt, t des letzten Ereignisses dieses Bretts + 1 s)`. So liegt jedes Ereignis nach allem, was der Schreiber vom Brett kannte, auch wenn seine Uhr nachgeht oder zwei Ereignisse in dieselbe Sekunde fallen. Wer schreibt, gibt `t` nicht mit.
- **Ziehen schreibt einmal:** Die App hängt `brett_aendere` beim Loslassen an, nicht während des Ziehens.
- Die **Pfeilrichtung** `ohne` zeichnet die Linie ohne Spitze, `ziel` mit einer Spitze bei `nach`, `beide` mit je einer Spitze bei `von` und `nach`. `ziel` ist der Standard, auch für alte Verbindungen. `von` und `nach` bestimmen die Endpunkte und dienen zur Prüfung auf doppelte Verbindungen.
- **Andere `art`-Werte** im Log eines Bretts (von einer neueren Version) werden übergangen, ohne Meldung. Das ist Absicht und anders als bei einer unbekannten Element-`art`, die gemeldet wird: Ein unbekanntes Ereignis ändert nichts, was diese Version zeigen könnte, ein unbekanntes Element liegt dagegen auf der Fläche.

### Was `felder` darf
- Nur Felder der Element-Art aus der Tabelle unten (außer `id` und `art`), bei einer Verbindung `text`, `richtung`, `farbe` und `seite` (`null` gibt die Seite wieder frei). `id`, `art`, `wer`, `schritt` und `satz` sind nie änderbar. Steht etwas anderes in `felder`, wird die Zeile beim Lesen übersprungen und gemeldet und beim Schreiben abgelehnt.
- `null` entfernt ein optionales Feld; `null` für ein Pflichtfeld macht die Zeile ungültig. Ergibt die Änderung ein Element, das die Regeln nicht besteht, gilt dasselbe, und das Element bleibt, wie es war.
- An einem Element einer unbekannten `art` übernimmt der Kern Änderungen beim Lesen ungeprüft (bis auf die verbotenen Felder oben), beim Schreiben lehnt er sie ab.

## Elemente
Gemeinsam: `id`, `art`, optional `farbe`: die sieben kräftigen `accent`, `gruen`, `orange`, `pink`, `rot`, `ink`, `muted` (wie in den Vorlagen) und seit 0.8.20 additiv die elf sanften `gelb`, `blau`, `himmelblau`, `tuerkis`, `hellgruen`, `mint`, `sand`, `pfirsich`, `rosa`, `lila`, `lavendel`: ausgewaschene Töne, die die App je Hell und Dunkel so wählt, dass Schrift darin lesbar bleibt (Kontrast mindestens 4,5 zu 1). Alte Bretter mit den sieben bleiben unverändert lesbar; ein älterer Stand der App liest ein neues Wort wie eine unbekannte Farbe (ohne Farbe). Die Lage ist in **Brett-Einheiten**: Die App zeichnet eine Einheit bei 100 % Zoom als 10 CSS-Pixel. `x` und `y` sind die linke obere Ecke, `y` wächst nach unten, beide dürfen negativ sein. **Grenzen:** jede Koordinate (`x`, `y` und beide Zahlen von `pfeil.von` und `pfeil.nach`) von −10 000 bis 10 000, `b` und `h` (auch `text.b`) von 1 bis 2 000. Die App schreibt ganze Zahlen, gelesen werden auch andere.

**Lesen tolerant, schreiben streng:** Beim Lesen werden unbekannte Felder eines Elements übergangen, und eine unbekannte `farbe` zeichnet wie ohne Farbe (auch an einer Verbindung); ungültig ist ein Element nur bei fehlenden oder falschen Pflichtfeldern und verletzten Grenzen, Mustern oder Längen. Beim Schreiben lehnt der Kern unbekannte Felder und Farben ab.

Der Wortschatz ist der der Vorlage `whiteboard` ([Tafeln](tafeln.md)), bis auf die Lage: Auf dem Brett ist `x`, `y` immer die linke obere Ecke, auch bei Formeln.

| `art` | Pflicht | Optional |
|---|---|---|
| `text` | `x`, `y`, `text` (1–2 000 Zeichen) | `groesse` (`klein`, `normal`, `gross`), `b` (Breite für den Umbruch) |
| `formel` | `x`, `y` und genau eines von: `formel` (1–500 Zeichen, genau eine Formel `$…$`) oder `zeilen` (FG1, 2–8 je `{formel, text?, herkunft?, marke?}`) | `herkunft` (`Quelle` oder `"hergeleitet"`, 0.8), `marke` (`auswendig`, `formelblatt`, `hergeleitet`, 0.8); mit `zeilen` stehen beide an jeder Zeile, nicht an der Kachel |
| `zeile` | `x`, `y`, `rechnung`, `formel` (1–500 Zeichen, genau eine Formel `$…$`) | `warum` (höchstens 80 Zeichen), `herkunft`, `marke` (0.8) |
| `kasten` | `x`, `y`, `b`, `h` | `titel` (höchstens 60 Zeichen) |
| `pfeil` | `von`, `nach` (je `[x, y]`) | `spitze` (bool, Standard `true`; `false` ist eine Strecke), `gestrichelt` (bool), `text` (höchstens 80 Zeichen) |
| `pfad` | `x`, `y`, `b`, `h`, `d` (Muster unten) | `gestrichelt` (bool), `fuellen` (bool) |
| `tafel` | `x`, `y`, `b`, `h`, `ziel` (ULID einer Tafel unter `tafeln/`) | |
| `applet` | `x`, `y`, `b`, `h`, `ziel` (Key aus `a-z`, `0-9`, `-`, wie unter `applets/`) | |
| `lektion` | `x`, `y`, `b`, `h`, `ziel` (ULID einer Lektion unter `faecher/*/lektionen/`) | |
| `notiz` | `x`, `y`, `b`, `h`, `ziel` (feste Kennung einer `.md`-Datei im Datei-Vault, 0.8.9) | |
| `pdf` | `x`, `y`, `b`, `h`, `ziel` (feste Kennung einer `.pdf`-Datei im Datei-Vault, 0.8.9) | `seite` (ab 1, die Seite, auf der sie aufgeht; ohne: Seite 1, NO9) |
| `brett` | `x`, `y`, `b`, `h`, `ziel` (ID eines anderen Bretts, meist eines Whiteboards, 0.8.9) | |
| `loesungsblatt` | `x`, `y`, `b`, `h`, `ziel` (ULID eines Lösungsblatts unter `loesungsblaetter/`, 0.8.21, gebaut mit A1, [Lösungsblatt](loesungsblatt.md#auf-dem-whiteboard)) | |
| `gruppe` | `x`, `y`, `b`, `h` (0.8.9) | `titel` (höchstens 60 Zeichen) |
| `web` | `x`, `y`, `b`, `h`, `url` (öffentliche http(s)-Adresse, 0.9) | `titel` (höchstens 60 Zeichen); als Web-Ausschnitt (0.9, RW2): `auszug` (1–2 000 Zeichen, Formeln als `\(…\)`), `bild` (Pfad unter `anhang/` wie bei `bild`), `stelle` (Block im Lese-Modus, ab 0), `von` (ID der Quell-Web-Kachel), `abgerufen` (`JJJJ-MM-TT`) |
| `ausschnitt` | `x`, `y`, `b`, `h`, `quelle`, `seite` (ab 1), `bereich` (`{x, y, b, h}`), `text` (1–300 Zeichen) | |
| `bild` | `x`, `y`, `b`, `h`, `pfad` (Bild unter `anhang/`, Regeln wie in [Bilder](bilder.md#ablage); mit Strg+V eingefügte liegen als `anhang/wb/<ID>.png`, `.jpg` oder `.webp`, höchstens 2 MB und 4096 Pixel je Seite, 0.7) | `text` (was es zeigt, 1–300 Zeichen) |
| `frage` | `x`, `y`, `b`, `h`, `text` (1–500 Zeichen), `optionen` (2–5 je `{text, erklaerung?}`), `richtig` (`[i]`) | `frage` (KW4) |
| `rechnung` | `x`, `y`, `zeilen` (1–50 je `{links, rechts, zeichen?, warum?, herkunft?, marke?, ausfuehrlich?, einsetzen?}`) | `titel` (höchstens 60 Zeichen), `b` |
| `graph` | `x`, `y`, `b`, `h`, `funktionen` (1–5 je `{ausdruck, name?, farbe?}`), `x_achse`, `y_achse` (je `{von, bis, name?, einheit?}`) | `titel`, `variable`, `regler` (höchstens 3 je `{name, von, bis, wert, schritt?}`), `groesse` (`klein`, `normal`, `gross`) |
| `tabelle` | `x`, `y`, `b`, `h`, `spalten` (1–8 je `{name, einheit?}`), `zeilen` (1–50, je eine Liste mit einer Zelle je Spalte) | `titel`, `graph` (ID einer Graph-Kachel) |
| `dreid` | `x`, `y`, `b`, `h`, dazu mindestens eines von `koerper`, `pfeile`, `feld` | `titel`, `koerper` (höchstens 20), `pfeile` (höchstens 200), `feld`, `bereich`, `regler` |
| `strich` | `punkte` (1–2 000 je `[x, y]`) | `breite` (0,1 bis 10 Brett-Einheiten), `tonspur_id` (ULID der Vorlesung), `audio_ms` (ms ab Aufnahmebeginn; beide gemeinsam, FL10K/FL10A) |
| `abfrage` | `x`, `y`, `b`, `h`, `abfrage` (`luecke`, `erinnern`, `zuordnen`, `beschriften`, `reihenfolge`, `einsortieren`, `fehler`, `vorhersage`, `mc`, `feynman`, `kurzcheck`, 0.9) | `titel` (höchstens 60 Zeichen), `daten` (Objekt je Abfrage-Art, höchstens 8 Ebenen tief; jeder Text darin nach den Formel-Regeln unten) |
| `anwendung` | `x`, `y`, `b`, `h`, `text` (1–2 000 Zeichen, 0.9) | `titel` (höchstens 60 Zeichen) |
| `kopie` | `x`, `y`, `b`, `h`, `popup` (`einstieg`, `abschluss`, 0.9) | `titel` (höchstens 60 Zeichen) |

- **Matrix-Raster** (0.9, WBA2): Jede Kachel außer `pfeil` und `strich` darf dazu tragen: `raster` (Name, 1–60 Zeichen), `col` und `row` (nur zusammen, 0–50), `spanB` und `spanH` (nur 1×1, 2×1, 1×2, 2×2, 2×3), `buchstabe` (A–Z), `aufdecken` (bool) und `rechenrahmen` (1–40 Zeichen aus `a-z`, `0-9`, `-`; Kacheln mit gleichem Namen teilen sich eine Zelle). Aus der Zelle rechnet der Kern den Platz; er schiebt eine solche Kachel nie weg und lehnt eine belegte Zelle ab.
- **Texte und Formeln** (alles kommt auch vom Modell):

  | Feld | ist |
  |---|---|
  | `formel.formel`, `zeile.formel` | genau eine Formel: beginnt und endet mit `$`, kein `$$`, innen kein weiteres unmaskiertes `$` |
  | `text.text`, `satz`, `zeile.warum`, `kasten.titel`, `pfeil.text`, `text` einer Verbindung | Text mit Formeln in `$…$` (`\$` ist kein Formelanfang, Grundregel 3), kein Markdown, kein HTML |

  - KaTeX läuft immer mit `trust: false`. Einzige Ausnahme sind `zeile.formel` und `links` und `rechts` einer Zeile von `rechnung`: Dort erlaubt eine `trust`-Funktion genau `\htmlClass` mit einer Klasse nach `^t-[a-z0-9-]+$`, sonst nichts (kein `\href`, `\url`, `\includegraphics`, `\htmlId`, `\htmlStyle`, `\htmlData`). Nur während die Formel-Engine eine Zeile einer `rechnung` ändert, gelten dort dazu ihre eigenen Klassen `f-weg` und `f-neu` (A3).
  - Text wird nur als Textknoten gesetzt, nie per `innerHTML` aus Modelltext; HTML entsteht nur aus der Ausgabe von KaTeX.
- **`formel` mit `zeilen`** (FG1) sind Formeln, die der Tutor zusammen erklärt, in einer Kachel untereinander, ohne Ausrichtung am Zeichen (das ist die `rechnung`). Je Zeile genau eine Formel `$…$` (1–500 Zeichen) und `text` (höchstens 80 Zeichen, Text wie `warum`) daneben. Zeiger und Schritte nennen eine Zeile mit `zeile` (ab 0); ein Schritt mit `zeile` zeigt die Zeilen bis dorthin. **Regel im Kern:** Legt ein `brett_block` in `elemente` mehrere `formel` hintereinander, werden sie eine `formel` mit `zeilen` (`herkunft` und `marke` gehen in die Zeile). Schritte und Zeiger, die eine davon mit ihrer Nummer nannten, nennen danach Kachel und Zeile; spätere Nummern rücken nach. Einzeln bleiben eine Formel mit eigenem Platz, eigener Farbe oder sonst einem Feld (außer der ersten), eine, die `neben`, `unter`, `an`, `graph` oder `verbinde` mit ihrer Nummer nennt, und Formeln mit Marken `\htmlClass` (sie werden `zeile`). **Auch in `brett_lege`** (Übung und freies Brett): Mehrere `formel` hintereinander in einem Aufruf werden eine `formel` mit `zeilen`, die Kachel behält die ID der ersten; die Antwort nennt die übrigen unter `zusammengefasst`. Nicht zusammengefasst wird, wenn der Tutor die erste mit `neben`, `unter` oder `an` setzt (dann bleibt die ganze Folge, wie gelegt), eine Formel mit einem anderen Feld, eine, die ein anderes Ereignis des Aufrufs nennt, eine mit eigenem `satz`, und auf einem freien Brett eine Folge nur aus Relationen (`$a = b$`): Die wird nach WB2 eine `rechnung`. Höchstens 8 Zeilen, danach beginnt eine neue Kachel (`bretter::formeln_falten`).
- **`zeile`** ist eine einzelne Rechnungszeile (vor 0.6; neue Rechnungen sind eine Kachel `rechnung`). `rechnung` (aus `a-z`, `0-9`, `-`, 1–40 Zeichen) nennt die Rechnung, zu der sie gehört. Terme tragen Marken `\htmlClass{t-<name>}{…}` und sind damit ansprechbar: Der Tutor zeigt auf einen Term über seine Marke ([Whiteboard](whiteboard.md#stelle-und-zeiger)). `warum` steht rechts daneben. Das Wandern der Terme zwischen zwei Zeilen ist seit 0.6 gestrichen.
- **`pfad`** ist eine Skizze aus geprüften Pfaddaten, **kein freies SVG**. `d` passt auf `^[MLHVCSQTAZmlhvcsqtaz0-9.,+\- ]{1,5000}$`: Befehle, Ziffern, Punkt, Komma, Vorzeichen und Leerzeichen, kein Exponent `e`, kein Tab, kein Zeilenumbruch. Gezeichnet wird `<svg viewBox="0 0 100 100" preserveAspectRatio="none" overflow="hidden">` im Rechteck `x`, `y`, `b`, `h`; der Bereich 0..100 ist diese Zeichenvorgabe, keine Prüfregel (was hinausragt, wird abgeschnitten). `d` wird nur als Attribut gesetzt (React-Prop oder `setAttribute`), nie in SVG-Text eingesetzt. Freie Skizzen (Strahlengang, Feldlinien als SVG) bleiben in einer Karte `tafel`, in ihrer Sandbox.
- **`ziel`:** `tafel.ziel` ist eine ULID, `applet.ziel` ein Key aus `a-z`, `0-9` und `-` (wie in [Applets](../FORMAT.md#applets)). Sonst besteht das Element die Regeln nicht: beim Lesen übersprungen und gemeldet, beim Schreiben abgelehnt. Pfade zu Tafel und Applet entstehen nur aus geprüften Werten, auch wenn das Log aus Git oder von Hand kommt.
- **`tafel`** zeigt eine vorhandene, unveränderliche Tafel in ihrem Rahmen, auch eine aus der Vorlage `whiteboard`. Eine bessere Fassung ist eine neue Tafel und ein neues Element.
- **`applet`** zeigt ein Applet im vorhandenen Rahmen (`AppletRahmen`). Tafel und Applet sind teuer: Höchstens drei Rahmen laufen gleichzeitig, die übrigen stehen als Platzhalter mit Titel da, bis man sie anklickt.
- **`lektion`** zeigt Titel und Text einer Lektion nur zum Lesen (ohne Rahmen und ohne Schritte); gehört sie zu einer zurückgehaltenen Prüfung, lehnt der Kern das Legen und das Ändern von `ziel` ab und `brett_lektion` gibt ihren Text nie heraus.
- **`ausschnitt`** (BRETT-K1) zeigt eine Stelle aus einem PDF (Skript, Übungsblatt, Altprüfung) in der Form von `buehne::PdfStelle` mit `Markierung` ([Bühne](buehne.md#auf-dem-pdf-zeigen-buehne-9)). `quelle` ist bevorzugt die ID einer Quelle unter `quellen/`, sonst der Pfad unter einem PDF-Ordner (`Optik/Skript.pdf`, Muster wie bei `zeige_pdf`); ein Pfad gilt nur auf Geräten mit derselben Ordnerstruktur. `bereich` ist das Rechteck in Anteilen der Seite (0..1 von links oben, `b` und `h` größer als 0, ganz auf der Seite), `text` der Ersatz, wenn das PDF auf dem Gerät fehlt. Das Bild wird nie gespeichert (Grundregel 9).
  - **Zurückgehalten:** Gehört das PDF zu einer zurückgehaltenen Prüfung (`steuerung::zurueckgehaltene_pdfs`, verglichen nach Dateiname wie bei `zeige_pdf`; bei einer Quellen-ID ihr `datei`), lehnt der Kern das Legen und das Ändern von `quelle` ab. Steht trotzdem eines im Log (von Hand, aus Git, oder die Prüfung wurde erst danach zurückgehalten), lässt `bretter::lesen` es samt seinen Verbindungen weg und meldet es in `gemeldet` (ohne `datei` und `zeile`); weder die App noch der Tutor sehen es. `lern pruefe` warnt.
  - **Ziel:** Eine Quellen-ID, die es nicht gibt, wird beim Schreiben abgelehnt und von `lern pruefe` gewarnt. Ein Pfad gilt je Gerät: Beim Schreiben muss das PDF auf dem schreibenden Gerät zu finden sein (`pdf::fund`), sonst wird abgelehnt, mit dem Hinweis, was als `quelle` zu schicken ist; `lern pruefe` prüft Pfade nicht. Ob die `seite` im PDF liegt, sieht erst die App.
- **`web`** (0.9) zeigt eine Webseite im Lese-Modus; Formeln der Seite stehen dort als `\(TeX\)`, Bilder als eigener Block mit Alt-Text. **Web-Ausschnitt** (RW2): Was er dort markiert (Text, Formel) oder bei einem Bild „Aufs Whiteboard ziehen“ wählt, wird eine `web`-Kachel mit `auszug` oder `bild` neben der Quelle; ein Bild wird dafür wie ein eingefügtes unter `anhang/wb/` gespeichert. Die Quellen-Zeile (Titel, Domain, Abrufdatum) führt zurück zur Kachel `von` und hebt den Block `stelle` hervor; liegt sie nicht mehr auf dem Whiteboard, öffnet sich `url` im Browser. Additiv ohne Migration: Ältere Leser verwerfen die neuen Felder über `bereinigt` und zeigen die ganze Seite.
  - **YouTube-Video** (#1873, kein neues Feld): Nennt `url` ein einzelnes YouTube-Video (`watch`, `youtu.be`, `shorts`, `live`, `embed`, auch mit `t=` oder `start=`), zeigt die Kachel statt des Lesetexts das Video mit Notizen. Eine Notiz dazu ist ein gewöhnlicher Web-Ausschnitt: `auszug` ist ihr Text, `url` der normale Link auf die Sekunde (`https://www.youtube.com/watch?v=<ID>&t=83s`), `von` die Kachel. Zur Video-Kachel gehören alle Ausschnitte auf dem Whiteboard mit derselben Video-ID, in der Reihenfolge des Videos. Ältere Leser zeigen den Ausschnitt wie jeden anderen.
- **`notiz`, `pdf`, `brett` und `gruppe`** (0.8.9): siehe [Kacheln für eigene Übersichten](#kacheln-für-eigene-übersichten-089).
- **`frage`** (BRETT-K1) ist eine Multiple-Choice-Frage mit dem Wortschatz von `auswahl` in `sitzungen/` (`docs/FORMAT.md`, „Fragen“): `optionen` je `{text, erklaerung?}`, `richtig` die Indizes in Originalreihenfolge, hier genau einer (eine Liste, damit „mehrere richtig“ später ohne Umbau geht). `erklaerung` (1–300 Zeichen) zeigt die App nach der Antwort zu dieser Antwort. `text`, `optionen.text` und `optionen.erklaerung` sind Text mit Formeln wie `text.text`; `optionen.text` höchstens 200 Zeichen. Beim Schreiben sind in `optionen` und `bereich` keine weiteren Felder erlaubt. **KW4:** Mit `frage` (ULID eines `wb_frage`) ist die Karte die Kontrollfrage des Tutors: Sie wird als `wb_frage_beantwortet` beantwortet und vom Kern bewertet, nicht mit `brett_antwort` ([Whiteboard](whiteboard.md), „Neben-Kachel“).

### Kacheln (0.6, F1)
Gebaut im Kern mit F1 (`bretter::kacheln`), in der App liegen sie als Platzhalter (`app/src/brett/kacheln/`), bis ihr Stück sie zeichnet (I1, I2, A4); die `rechnung` zeichnet seit A3 die [Formel-Engine](whiteboard.md#formel-engine-a3). Ältere Versionen führen sie unter `fremde`. Für alle gilt: Der Tutor liefert nur Daten, die App zeichnet (Code vor KI).

- **Verschachtelte Felder sind streng, auch beim Lesen:** Eine Zeile, Achse, Funktion, Spalte, ein Regler, Körper, Pfeil oder Feld mit einem unbekannten Feld oder einer unbekannten `farbe` besteht die Regeln nicht (übersprungen und gemeldet, beim Schreiben abgelehnt). Tolerant bleibt nur die oberste Ebene der Kachel. So erreicht nichts Ungeprüftes die Fläche.
- **Texte** in diesen Kacheln (`titel`, `name`, `einheit`, `warum`, Text einer Zelle, `text` eines Pfeils) sind eine Zeile mit Formeln in `$…$` wie `text.text`, ohne die Befehle, die aus der Formel hinausreichen.
- **`rechnung`** ist eine ganze Rechnung in einer Kachel. Die Zeilen wachsen nach unten, alte bleiben stehen.
  - Je Zeile `links` und `rechts`, je genau eine Formel `$…$` (1–500 Zeichen), dazwischen `zeichen`: ohne Angabe `=`, sonst eines von `=`, `\approx`, `\neq`, `\equiv`, `\sim`, `\propto`, `<`, `>`, `\le`, `\ge`, `\ll`, `\gg`, `\Rightarrow`, `\Leftrightarrow`. An diesem Zeichen richtet die App alle Zeilen aus; darum sind die Seiten getrennte Felder und kein Text, den jemand zerlegen müsste.
  - `warum` (höchstens 80 Zeichen) ist die Rechenanweisung (z. B. „$-3$“, „ausklammern“), immer ganz rechts in einer eigenen Spalte; während die Zeile entsteht, in der Akzentfarbe.
  - `einsetzen` (0.8.34, E2) nennt die ID einer Nebenformel (`formel`, `rechnung` oder `zeile`), die vor der Rechnung liegt, sonst lehnt der Kern ab; in `brett_lege`/`brett_block` geht auch ihre Nummer im Aufruf: Beim Abspielen zeigt der Zeiger der App auf sie, nimmt sie und zieht sie auf die Stelle der Zeile darüber, die wegfällt ([Whiteboard](whiteboard.md#stelle-und-zeiger), „Engines“). Die Zeile braucht dafür so lange, wie der Zeiger braucht. Fällt nichts weg, wird nur ein- und ausgeblendet.
  - `ausfuehrlich: true` macht eine Zeile zum Zwischenschritt: Sie steht nur mit der Detailstufe „ausführlich“ (Einstellungen › Darstellung); mit „kurz“ kommt die nächste Zeile direkt aus der davor (Testfeld `lvl: 2`).
  - **Wie eine Zeile kommt** (Testfeld „Umformung“, 11. 12.): Die erste wird getippt, jede weitere entsteht aus der darüber. Die App rechnet aus beiden Zeilen (längste gemeinsame Folge der Bausteine, je Seite) die Schritte eines Cursors: hingehen, markieren, löschen, tippen. Gezeigt mit Cursor oder durch Einblenden (Wegfallendes rot weg, Neues blau an derselben Stelle). „Passend“ (Standard) nimmt den Cursor beim Rüberbringen, Einfügen und Ausklammern (laut `warum` oder weil ein Term die Seite wechselt), sonst Einblenden; fest wählbar in Einstellungen › Darstellung. Darum muss jede Zeile aus der darüber folgen.
  - **Freies Brett (WB2):** Legt der Tutor dort `formel`-Kacheln mit einem Relationszeichen (`$a = b$`) nacheinander, ohne `schritt` und `satz`, fasst der Kern sie zu **einer** `rechnung` zusammen, die nach unten wächst (jede Formel wird eine Zeile, `herkunft` bleibt). Dasselbe gilt über Aufrufe hinweg, wenn zuletzt eine `rechnung` des Tutors lag. Die `marke` geht mit in die Zeile (die Brücke schlägt sie seit K3 für jede Formel mit `herkunft` vor, darum hält sie nichts einzeln). Nicht zusammengefasst werden Formeln mit `schritt` oder `satz`, ohne Relationszeichen, auf Brettern zu Fach, Thema oder Lektion, und nichts, was eine Verbindung benennt oder einen Prüffehler ergäbe (dann bleibt es, wie es gelegt wurde). Die Antwort von `brett_lege` nennt die entfallenen Ids unter `zusammengefasst`.
  - `herkunft` (`Quelle` im Skriptum oder `"hergeleitet"`) und `marke` (`auswendig`, `formelblatt` oder `hergeleitet`) sind ab 0.8 (G1) optional an jeder Rechenzeile sowie an `formel` und `zeile`; alte Zeilen ohne sie bleiben gültig. Seit K3 verlangt der Kern `herkunft` an jeder Formel, die der Tutor legt oder neu schreibt, die `marke` schlägt das Programm vor ([Whiteboard](whiteboard.md#block)).
  - Marken `\htmlClass{t-<name>}{…}` sind in `links` und `rechts` erlaubt, damit der Tutor auf einen Term zeigen kann.
  - **Eine neue Zeile ist eine Änderung der Kachel:** `brett_aendere` mit `felder: {zeilen: […]}`, die ganze Liste mit der neuen Zeile am Ende. Kein eigenes Ereignis.
  - Ohne `b` ist sie 40 Einheiten breit; die Höhe folgt aus den Zeilen. Ob eine Formel sich setzen lässt (KaTeX), prüft die Formel-Engine der App vor dem Erscheinen (A3). Kommt die Kachel mit einem Block, lehnt der Kern vorher ab, was KaTeX sicher nicht setzt ([Whiteboard](whiteboard.md#block), K2).
- **`graph`**: Der Tutor gibt Funktionen und Bereich, die App zeichnet Achsen, Skala und Kurven.
  - `ausdruck` (1–200 Zeichen) ist ein Rechenausdruck aus Buchstaben, Ziffern und `_ + - * / ^ ( ) . ,` und Leerzeichen, sonst nichts. Er wird **nie als Code ausgeführt**: Die App liest ihn mit einem eigenen Leser (I1), der `+ - * / ^` (`^` rechtsassoziativ, `-x^2` ist `-(x^2)`), Klammern, Dezimalpunkt, weggelassenes Malzeichen nur nach Zahl vor Name oder `(`, die Konstanten `pi` und `e` sowie `sin`, `cos`, `tan`, `asin`, `acos`, `atan`, `sinh`, `cosh`, `tanh`, `exp`, `ln` (natürlich), `log` (Zehnerlogarithmus), `sqrt` und `abs` kennt. Zahlen in Exponent-Schreibweise (`1e-3`, `2.5E+2`) liest er wie der Kern (`pruefen::ausdruck`); ist ein Regler `e`, `E` oder `e` mit Ziffern (z. B. `e3`) deklariert, geht der Name vor (`2e3` mit Regler `e` nennt den unbekannten Namen `e3`), und `e` ohne folgende Ziffer bleibt die Eulersche Zahl (`2e-x`). Diese Lesart gilt seit 0.7; vorher hieß `2e-1*x` still (2·e − 1)·x.
  - `variable` ist der Name der Veränderlichen im Ausdruck, ohne Angabe `x`; die Namen der `regler` sind weitere Größen darin. Namen beginnen mit einem Buchstaben und haben nur Buchstaben, Ziffern und `_`, höchstens 16 Zeichen; kein Regler heißt zweimal gleich.
  - Achsen haben einen festen Maßstab: `von` kleiner als `bis`, dazu `name` und `einheit` (je höchstens 40 Zeichen). Regler: `von` kleiner als `bis`, `wert` dazwischen, `schritt` größer als 0 und höchstens `bis` − `von`. Alle Zahlen bis ±1e9.
  - Dass die alte Kurve gestrichelt stehen bleibt, ist Bedienung der App und steht in keinem Log.
- **`tabelle`**: `zeilen` hat je Zeile genau eine Zelle je Spalte; eine Zelle ist eine Zahl oder ein Text (1–60 Zeichen). `graph` nennt die Graph-Kachel desselben Bretts, zu der sie gehört (Zeile antippen, Punkt springt mit); die erste Spalte ist dann die Veränderliche. Der Kern prüft nur, dass `graph` eine ULID ist; legt der Tutor beide in einem Aufruf, nennt er den Graph mit seiner Nummer in `elemente` (`1` ist das erste, wie bei `verbinde`), und `brett_lege`/`brett_block` setzen die ID ein (Nachtest 0.6, N5); liegt die Kachel nicht (mehr), steht die Tabelle für sich. Antippen einer Zeile schreibt `wb_gezeigt`, der Punkt im Graph ist Bedienung und steht in keinem Log.
- **`dreid`** ist eine 3D-Szene aus Daten, in Modell-Koordinaten (Zahlen bis ±1e9), zum Drehen.
  - `koerper` je `{form, ort, mass, farbe?}`: `form` ist `kugel`, `quader` oder `zylinder`, `ort` die Mitte `[x, y, z]`, `mass` die Ausdehnung je Achse (größer als 0).
  - `pfeile` je `{von, nach, farbe?, text?}`: Vektorpfeile von `[x, y, z]` nach `[x, y, z]`.
  - `feld` `{x, y, z, gitter?}`: drei Rechenausdrücke (wie `graph.ausdruck`) in `x`, `y`, `z` und den Reglern; die App zeichnet die Pfeile auf einem Gitter mit `gitter` Punkten je Achse (2 bis 9, ohne Angabe 5).
  - `bereich` ist die halbe Kantenlänge des gezeigten Würfels (größer als 0, ohne Angabe 5), `regler` wie bei `graph`.
  - Die App zeichnet mit three.js, z zeigt nach oben, Feldpfeile auf 0,9 Gitterabstände skaliert, Reglerwerte nur in der App (kein Log).
- **`strich`** ist ein Freihand-Strich: eine Punkteliste in Brett-Einheiten (Koordinaten wie überall −10 000 bis 10 000), ein Element je Strich. 2 000 Punkte bleiben unter den 64 KB einer Zeile. Verschieben ersetzt `punkte` als Ganzes. Optional zeigen `tonspur_id` (ULID der Vorlesungsaufnahme) und `audio_ms` (Millisekunden ab Aufnahmebeginn, immer zusammen gesetzt) auf die Tonstelle, die beim Ansetzen des Stifts lief (`handschrift::Strich`, FL10K/FL10A; Verschieben erhält beide Felder). Ein Tipp ruft `handschrift::tonstelle_fuer_punkt` auf und springt exakt an `audio_ms`. Keine Schema-Erhöhung: bestehende Striche ohne die Felder bleiben gültig, und bei `None` werden sie nicht geschrieben.

### Kacheln für eigene Übersichten (0.8.9)
Gebaut im Kern mit 0.8.9 G1 (`bretter::kacheln`, `bretter::platz::kreis`), die App zeichnet sie ab A2 bis A6. der Nutzer baut damit eigene Übersichten wie in Obsidian Canvas ([Abnahmeliste](../nachbau/obsidian-canvas.md)). Ältere Versionen führen die vier Arten unter `fremde`.

- **`ziel` ist eine feste Kennung, nie ein Pfad:** `notiz` und `pdf` nennen die Datei mit ihrer festen Kennung aus dem Gedächtnis der Datei-Vaults ([Dateien](dateien.md#feste-kennung)). So zeigt die Kachel dieselbe Datei weiter, wenn der Nutzer sie umbenennt, verschiebt oder einsortiert. Der Text einer Notiz steht nie im Log, nur in ihrer Datei.
- **Beim Schreiben** (Legen und Ändern von `ziel`) muss die Datei im Gedächtnis eines Datei-Vaults dieses Geräts stehen, bei `notiz` mit der Endung `.md`, bei `pdf` mit `.pdf` (Groß- und Kleinschreibung egal), sonst wird abgelehnt. Beim Lesen prüft der Kern nur die Form (eine ULID): Das Gedächtnis liegt je Gerät anders weit vor, und eine Datei, die hier fehlt, zeigt die App als Ersatz ([Wenn ein Ziel fehlt](#wenn-ein-ziel-fehlt)).
- **`pdf` aus einer zurückgehaltenen Prüfung** wird wie ein `ausschnitt` behandelt (verglichen nach Dateiname, `steuerung::pdf_verdeckt`): Legen und Ändern von `ziel` lehnt der Kern ab, und steht trotzdem eine im Log, lässt `bretter::lesen` sie samt ihren Verbindungen weg und meldet sie in `gemeldet` (ohne `datei` und `zeile`); `lern pruefe` warnt. Ein PDF, das dieses Gerät nicht kennt, kann der Kern nicht zuordnen; es bleibt, die App kann es hier ohnehin nicht öffnen.
- **`brett`** zeigt ein anderes Brett verkleinert. Ein Brett enthält sich nie selbst, auch nicht über Umwege (Abnahmeliste, Punkt 21): Beim Legen und beim Ändern von `ziel` lehnt der Kern ab, wenn `ziel` das Brett selbst ist oder das Brett schon als Kachel in `ziel` liegt, in beliebiger Tiefe (`platz::kreis`, liest jedes Brett höchstens einmal), mit dem Satz „ein Whiteboard kann sich nicht selbst enthalten“. Ein `ziel`, das es nicht gibt, wird abgelehnt und von `lern pruefe` gewarnt. Entsteht ein Kreis trotzdem (zwei Geräte zugleich), bleibt er im Log; die verkleinerte Ansicht der App zeigt Brett-Kacheln darin nur als Rahmen, nie tiefer als eine Ebene.
- **`gruppe`** ist ein Rahmen mit Titel. Welche Kacheln dazugehören, steht nirgends: Die App rechnet es aus der Lage (eine Kachel ganz im Rahmen gehört dazu) und verschiebt sie mit. Wegnehmen der Gruppe lässt die Kacheln liegen.
- **Farbe:** alle vier haben `farbe` wie jede Kachel; sie ist nur des Nutzers Ordnung, der Kern liest nichts daraus.
- **Neue Karte** (`kacheln::karte_anlegen`, Abnahmeliste, Punkte 29 und 29a): eine leere Datei `<Cortex>/Whiteboards/Neue Karte.md` neben der Datei des Whiteboards (belegt: „Neue Karte 2“, „Neue Karte 3“, …; nie etwas überschreiben), eingelesen, damit sie ihre feste Kennung hat, und als `notiz` mit `wer: ich` an `x`, `y` gelegt (26 × 14 Einheiten). Nur auf einem Whiteboard mit Cortex, den es auf diesem Gerät gibt; sonst abgelehnt. Die Datei wird **nicht eingeordnet**: Solange sie nie umbenannt wurde, bekommt sie keinen Vorschlag; benennt der Nutzer sie um, bekommt sie ihren Vorschlag wie jede neue Datei seit 0.5, er stimmt zu, und die Kachel zeigt weiter auf dieselbe Kennung ([Dateien](dateien.md#vorschlag-05-d2)). Scheitert das Legen, wird die leere Datei wieder gelöscht.
- **In eine Notiz-Kachel schreiben** (`kacheln::notiz_schreiben`): wie „Notiz bearbeiten“ auf der Seite „Dateien“ (`dateien::text_schreiben`, atomar, kein Kopf, abgelehnt, wenn die Datei inzwischen anders geändert wurde), nur für eine liegende `notiz`. Zum Lesen findet `kacheln::kachel_datei` zur Kennung den Datei-Vault und den Pfad.
- **Schreibt ins Log** ([Whiteboard](whiteboard.md#verlauf-ereignisse-wb_)): „Kachel gelegt“ (`wb_kachel_gelegt`) nach jedem angehängten `brett_lege` einer `notiz`, eines `pdf` oder eines `brett`, mit `datei` bei Notiz und PDF; „Notiz geändert“ (`wb_notiz_geaendert`) mit `datei` nach jedem Schreiben in eine Notiz-Kachel. Scheitert die Zeile „Kachel gelegt“, bleibt die Kachel trotzdem liegen.

**Typ für App und Kern** (B1 erzeugt ihn mit `ts-rs`, dieser Text ist die Vorgabe):

```ts
type Farbe = "accent" | "gruen" | "orange" | "pink" | "rot" | "ink" | "muted"
  | "gelb" | "blau" | "himmelblau" | "tuerkis" | "hellgruen" | "mint" | "sand" | "pfirsich" | "rosa" | "lila" | "lavendel";
type Basis = { id: string; farbe?: Farbe };
type Rahmen = { x: number; y: number; b: number; h: number };
type BrettElement = Basis & (
  | { art: "text"; x: number; y: number; text: string; groesse?: "klein" | "normal" | "gross"; b?: number }
  | { art: "formel"; x: number; y: number; formel: string }
  | { art: "zeile"; x: number; y: number; rechnung: string; formel: string; warum?: string }
  | ({ art: "kasten"; titel?: string } & Rahmen)
  | { art: "pfeil"; von: [number, number]; nach: [number, number]; spitze?: boolean; gestrichelt?: boolean; text?: string }
  | ({ art: "pfad"; d: string; gestrichelt?: boolean; fuellen?: boolean } & Rahmen)
  | ({ art: "tafel"; ziel: string } & Rahmen)
  | ({ art: "applet"; ziel: string } & Rahmen)
  | ({ art: "lektion"; ziel: string } & Rahmen)
  // 0.8.9 (G1); steht noch nicht in `typen/BrettElement.ts`, bis die App die Kacheln zeichnet (A2 bis A6).
  // `ziel` ist bei notiz und pdf die feste Kennung der Datei, bei brett die ID des Bretts:
  | ({ art: "notiz"; ziel: string } & Rahmen)
  // seite: die Seite, auf der es offen ist (NO9, ohne: Seite 1); markiere: ein Satz auf dieser Seite, den die App einrahmt, 1 bis 2000 Zeichen (NA1):
  | ({ art: "pdf"; ziel: string; seite?: number; markiere?: string } & Rahmen)
  | ({ art: "brett"; ziel: string } & Rahmen)
  | ({ art: "gruppe"; titel?: string } & Rahmen)
  | ({ art: "ausschnitt"; quelle: string; seite: number; bereich: Rahmen; text: string } & Rahmen) // bereich in Anteilen der Seite
  | ({ art: "frage"; text: string; optionen: { text: string; erklaerung?: string }[]; richtig: number[] } & Rahmen)
  // 0.7 (G1); steht noch nicht in `typen/BrettElement.ts`, bis die App die Kachel zeichnet (I4):
  | ({ art: "bild"; pfad: string; text?: string } & Rahmen)
  // 0.6 (F1):
  | { art: "rechnung"; x: number; y: number; zeilen: { links: string; rechts: string; zeichen?: string; warum?: string }[]; titel?: string; b?: number }
  | ({ art: "graph"; funktionen: { ausdruck: string; name?: string; farbe?: Farbe }[]; x_achse: Achse; y_achse: Achse; titel?: string; variable?: string; regler?: Regler[]; groesse?: "klein" | "normal" | "gross" } & Rahmen)
  | ({ art: "tabelle"; spalten: { name: string; einheit?: string }[]; zeilen: (number | string)[][]; titel?: string; graph?: string } & Rahmen)
  | ({ art: "dreid"; titel?: string; koerper?: { form: "kugel" | "quader" | "zylinder"; ort: Punkt3; mass: Punkt3; farbe?: Farbe }[];
       pfeile?: { von: Punkt3; nach: Punkt3; farbe?: Farbe; text?: string }[]; feld?: { x: string; y: string; z: string; gitter?: number };
       bereich?: number; regler?: Regler[] } & Rahmen)
  | { art: "strich"; punkte: [number, number][]; breite?: number; tonspur_id?: string; audio_ms?: number }
);
type Achse = { von: number; bis: number; name?: string; einheit?: string };
type Regler = { name: string; von: number; bis: number; wert: number; schritt?: number };
type Punkt3 = [number, number, number];
type Wer = "tutor" | "ich";
// Gerechnet, nie gespeichert (Antwort von brett_lesen und dem Befehl der App):
type BrettStand = {
  id: string; titel: string; fach?: string; thema?: string; lektion?: string;
  elemente: (BrettElement & { wer: Wer; schritt?: number })[];   // in Log-Reihenfolge = Stapelung
  fremde: { id: string; art: string; wer: Wer; schritt?: number }[]; // liegende Elemente einer unbekannten art
  verbindungen: { id: string; von: string; nach: string; text?: string; wer: Wer }[];
  schritte: { nr: number; satz?: string }[];                    // aufsteigend
  gemeldet: { grund: string; id?: string; datei?: string; zeile?: number }[];
  // id: die id der übersprungenen Zeile, falls sie eine hat;
  // datei und zeile: Herkunft der Zeile (B1 liest selbst Zeile für Zeile und setzt beide,
  // außer bei einem verborgenen ausschnitt, BRETT-K1)
  antworten?: { id: string; gewaehlt: number; text: string; ist_richtig: boolean; t: string }[]; // BRETT-K1, fehlt ohne
};
```

**Erzeugt (B1, `typen/`):** dieselbe Form unter eindeutigen Namen: `BrettStand`, `BrettElement`, `BrettLiegend` (ein Eintrag von `elemente`, `BrettElement & { wer; schritt? }`), `BrettFremd`, `BrettVerbindung`, `BrettSchritt`, `BrettGemeldet`, `Farbe`, `Wer`, ab BRETT-K1 `BrettAntwort` und `BrettOption` (`bereich` ist `PdfBereich` der Bühne). Seit F1 dazu die Teile der Kacheln: `BrettRechenzeile`, `BrettFunktion`, `BrettAchse`, `BrettRegler`, `BrettSpalte`, `BrettZelle`, `BrettKoerper`, `BrettVektor` (ein Pfeil in `dreid`), `BrettFeld`. `Rahmen` ist kein eigener Typ, `x`, `y`, `b`, `h` stehen in den Varianten. Dazu `BrettKopf` (Antwort von `liste`): `id`, `titel`, optional `fach`, `thema`, `lektion`, und `ordner` (der Ordner des Bretts relativ zum Vault, mit `/`).

## Der Stand
Der Kern liest alle Log-Dateien des Bretts Zeile für Zeile (`bretter::log_zeilen`, in derselben Ordnung wie `log::read_all`, aber mit Datei und Zeile je Ereignis): nach `t` als Zeitpunkt sortiert, bei gleichem `t` nach Dateiname (also Gerät, `<geraet>-<JJJJ-MM>.jsonl`) und dann Zeile. Das hängt nicht davon ab, in welcher Reihenfolge die Dateien auf einem Gerät ankamen, zwei Geräte rechnen also denselben Stand. Nach der ID wird nie sortiert: Im Beispiel hat der Pfeil eine größere ULID als die später gelegte zweite Zeile, und das ist richtig so. Dann wendet er die Ereignisse der Reihe nach an:
- Eine Zeile, die kein JSON ist, wird übersprungen und mit Datei und Zeile gemeldet wie in jedem Log (Grundregel 6). Ein Ereignis ohne `t` oder mit ungültigem `t` wird übersprungen und gemeldet, ebenso eines, dem ein Pflichtfeld fehlt.
- `brett_lege` legt das Element oben auf den Stapel. Doppelte IDs: siehe „Ereignisse“.
- `brett_aendere` und `brett_weg` auf eine `id`, die nicht liegt (nie gelegt oder schon weg), werden übersprungen und gemeldet. Das ist der Normalfall, wenn ein Gerät etwas ändert, das ein anderes gerade weggenommen hat: Wegnehmen gewinnt. Ändern zwei Geräte dasselbe Feld, gilt das spätere Ereignis.
- Ungültige Änderungen: siehe „Was `felder` darf“.
- `brett_verbinde` mit `von` oder `nach`, das nicht liegt, mit `von` gleich `nach` oder mit demselben `von` und `nach` wie eine liegende Verbindung, wird übersprungen und gemeldet. Die Gegenrichtung (`nach` → `von`) ist eine eigene Verbindung und erlaubt; nach `brett_weg` darf dasselbe Paar mit neuer `id` wieder verbunden werden.
- Ein Element einer **unbekannten `art`** (von einer neueren Version) bleibt liegen und steht in `fremde`. Es zählt in die 500 Elemente und in seinen Schritt. Die App zeichnet es nicht, sondern sagt „1 Element kennt diese Version nicht“; Verbindungen zu ihm bleiben gültig, ändern und wegnehmen geht.
- Liegen nach dem Lesen mehr als 500 Elemente (zwei Schreiber haben gleichzeitig gegen 499 geprüft), bleiben alle liegen, mit Warnung. Nichts wird abgeschnitten.

**Schritte:**
- Nur angewandte `brett_lege` zählen, übersprungene nicht.
- Ein Schritt steht in `schritte`, solange mindestens ein Element (auch aus `fremde`) mit diesem `schritt` liegt. Sind alle weg, fehlt der Schritt.
- Sein Satz ist der letzte `satz` aller angewandten `brett_lege` dieses Schritts im Log, auch solcher, deren Element inzwischen weg ist. Ohne einen solchen hat der Schritt keinen `satz`.
- Abspielen zeigt die Schritte aufsteigend und in jedem Schritt die Elemente in Log-Reihenfolge, jeweils in ihrem heutigen Stand.
- Elemente ohne `schritt` gehören zu keinem Schritt und sind **immer zu sehen**, auch beim Abspielen (11. 11.).

**Antworten (`brett_antwort`, BRETT-K1):** `{art:"brett_antwort", id, gewaehlt, richtig, wer:"ich"}`. `id` nennt eine liegende `frage`, `gewaehlt` ist der Index der Antwort in `optionen` (Originalreihenfolge). Code vor KI: Ob sie richtig ist, rechnet der Kern aus `richtig` der Frage, wie sie zu diesem Zeitpunkt im Log liegt; beim Schreiben setzt er `richtig` selbst (was mitgeschickt wird, zählt nicht), beim Lesen rechnet er neu, das Feld in der Zeile ist nur eine Momentaufnahme. Mehrere Antworten auf dieselbe Frage sind erlaubt und stehen alle da. Im Stand steht jede unter `antworten` (`id`, `gewaehlt`, `text` der gewählten Antwort, `ist_richtig`, `t`; anders als `richtig` der Frage ein Wahrheitswert), in Log-Reihenfolge, solange die Frage liegt; `brett_lesen` liefert sie mit. Übersprungen und gemeldet, beim Schreiben abgelehnt: `wer` nicht `ich` (der Tutor antwortet nicht), `id` liegt nicht oder ist keine `frage`, `gewaehlt` fehlt, ist keine ganze Zahl ab 0 oder zu groß. Ältere Versionen übergehen das Ereignis ohne Meldung und führen `ausschnitt` und `frage` unter `fremde`.

## Beispiel (Optik)
Der Tutor erklärt den Brewster-Winkel in vier Schritten, der Nutzer schiebt danach die Formel und färbt sie. Dieselben Dateien liegen im Beispiel-Vault unter `docs/beispiel/vault/bretter/01M75B3740M9S346Q3D25VT4F5-brewster-winkel/`, als freies Brett (der Beispiel-Vault hat kein Fach Optik), damit B1 und B2 dieselben Testdaten haben.

`brett.md`:
```markdown
---
id: 01M75B3740M9S346Q3D25VT4F5
typ: brett
schema: 1
titel: Brewster-Winkel
---
```

`laptop-2026-11.jsonl` (acht Zeilen):
```json
{"art":"brett_lege","element":{"art":"text","groesse":"gross","id":"01M75B3838V37E3S3E28JT97KB","text":"Brewster-Winkel","x":4,"y":2},"geraet":"laptop","satz":"Wann ist reflektiertes Licht ganz polarisiert?","schritt":1,"t":"2026-11-11T14:02:10+01:00","wer":"tutor"}
{"art":"brett_lege","element":{"art":"kasten","b":70,"h":40,"id":"01M75B392G6CQ643DZVMXXQKFB","titel":"Reflexion an Glas","x":2,"y":10},"geraet":"laptop","schritt":1,"t":"2026-11-11T14:02:11+01:00","wer":"tutor"}
{"art":"brett_lege","element":{"art":"formel","formel":"$\\tan\\theta_B = \\frac{n_2}{n_1}$","id":"01M75B3A1RF5KZNWJ47TAN9ZT2","x":6,"y":16},"geraet":"laptop","satz":"Stehen reflektierter und gebrochener Strahl senkrecht, fehlt der p-Anteil.","schritt":2,"t":"2026-11-11T14:02:40+01:00","wer":"tutor"}
{"art":"brett_lege","element":{"art":"zeile","formel":"$\\theta_B = \\arctan \\frac{\\htmlClass{t-n}{n_2}}{n_1}$","id":"01M75B3B104MNPZX45HY43KWJR","rechnung":"brewster","x":80,"y":16},"geraet":"laptop","satz":"Nach dem Winkel aufgelöst.","schritt":3,"t":"2026-11-11T14:03:05+01:00","wer":"tutor"}
{"art":"brett_lege","element":{"art":"pfeil","id":"01M75B3CZGAWSH8VHTPRE95B9E","nach":[78,20],"text":"auflösen","von":[52,20]},"geraet":"laptop","schritt":3,"t":"2026-11-11T14:03:06+01:00","wer":"tutor"}
{"art":"brett_lege","element":{"art":"zeile","formel":"$\\theta_B = \\arctan \\htmlClass{t-n}{1{,}5} \\approx 56{,}3^\\circ$","id":"01M75B3C08P1XPA7Z3DJ8FSSZ5","rechnung":"brewster","warum":"$n_1 = 1$","x":80,"y":24},"geraet":"laptop","satz":"Für Glas mit $n_2 = 1{,}5$ an Luft.","schritt":4,"t":"2026-11-11T14:03:30+01:00","wer":"tutor"}
{"art":"brett_verbinde","geraet":"laptop","id":"01M75B3DYRE0ZBGJ09TQM83XSS","nach":"01M75B392G6CQ643DZVMXXQKFB","t":"2026-11-11T14:03:31+01:00","text":"gilt für diesen Fall","von":"01M75B3C08P1XPA7Z3DJ8FSSZ5","wer":"tutor"}
{"art":"brett_aendere","felder":{"farbe":"accent","x":6,"y":30},"geraet":"laptop","id":"01M75B3A1RF5KZNWJ47TAN9ZT2","t":"2026-11-11T14:05:12+01:00","wer":"ich"}
```

Daraus gerechnet (eine Zeile je Eintrag, Schlüssel sortiert):
```json
{
  "elemente": [
    {"art":"text","groesse":"gross","id":"01M75B3838V37E3S3E28JT97KB","schritt":1,"text":"Brewster-Winkel","wer":"tutor","x":4,"y":2},
    {"art":"kasten","b":70,"h":40,"id":"01M75B392G6CQ643DZVMXXQKFB","schritt":1,"titel":"Reflexion an Glas","wer":"tutor","x":2,"y":10},
    {"art":"formel","farbe":"accent","formel":"$\\tan\\theta_B = \\frac{n_2}{n_1}$","id":"01M75B3A1RF5KZNWJ47TAN9ZT2","schritt":2,"wer":"tutor","x":6,"y":30},
    {"art":"zeile","formel":"$\\theta_B = \\arctan \\frac{\\htmlClass{t-n}{n_2}}{n_1}$","id":"01M75B3B104MNPZX45HY43KWJR","rechnung":"brewster","schritt":3,"wer":"tutor","x":80,"y":16},
    {"art":"pfeil","id":"01M75B3CZGAWSH8VHTPRE95B9E","nach":[78,20],"schritt":3,"text":"auflösen","von":[52,20],"wer":"tutor"},
    {"art":"zeile","formel":"$\\theta_B = \\arctan \\htmlClass{t-n}{1{,}5} \\approx 56{,}3^\\circ$","id":"01M75B3C08P1XPA7Z3DJ8FSSZ5","rechnung":"brewster","schritt":4,"warum":"$n_1 = 1$","wer":"tutor","x":80,"y":24}
  ],
  "fremde": [],
  "gemeldet": [],
  "id": "01M75B3740M9S346Q3D25VT4F5",
  "schritte": [
    {"nr":1,"satz":"Wann ist reflektiertes Licht ganz polarisiert?"},
    {"nr":2,"satz":"Stehen reflektierter und gebrochener Strahl senkrecht, fehlt der p-Anteil."},
    {"nr":3,"satz":"Nach dem Winkel aufgelöst."},
    {"nr":4,"satz":"Für Glas mit $n_2 = 1{,}5$ an Luft."}
  ],
  "titel": "Brewster-Winkel",
  "verbindungen": [
    {"id":"01M75B3DYRE0ZBGJ09TQM83XSS","nach":"01M75B392G6CQ643DZVMXXQKFB","text":"gilt für diesen Fall","von":"01M75B3C08P1XPA7Z3DJ8FSSZ5","wer":"tutor"}
  ]
}
```
Die Formel trägt nach des Nutzers Änderung `x: 6`, `y: 30`, `farbe: accent`, und `wer` bleibt `tutor`: `wer` am Element sagt, wer es gelegt hat.

## Schreiben
- Nur über `lern_core::bretter` (ab B1): Die App und der Tutor (`lern-mcp`) reichen ein Ereignis ein, der Kern prüft es gegen den Stand und hängt es an. Einen Vergleich mit dem gelesenen `stand` wie bei Notizen braucht es nicht, denn niemand ersetzt etwas.
- **Abgelehnt, nichts wird angehängt**, mit einer Meldung, die das Ereignis, das Feld und bei Zahlen die Grenze nennt:
  - alles, was der Stand überspringen würde (oben);
  - ein Element einer unbekannten `art` und jede Änderung an einem solchen (beim Lesen bleibt es, schreiben darf man es nicht);
  - unbekannte Felder und Farben, verbotene Felder in `felder`;
  - Lage außerhalb der Grenzen (jede Koordinate, auch `pfeil.von` und `pfeil.nach`, −10 000 bis 10 000, `b` und `h` 1 bis 2 000), Texte über ihrer Länge, `ziel` oder `pfad.d` gegen ihr Muster;
  - ein `ziel` von `tafel` oder `applet`, das es im Vault nicht gibt (beim Legen und beim Ändern von `ziel`), ebenso die Quellen-ID eines `ausschnitt`;
  - ein `ausschnitt` aus dem PDF einer zurückgehaltenen Prüfung (beim Legen und beim Ändern von `quelle`);
  - bei `notiz` und `pdf` eine Kennung, die kein Datei-Vault dieses Geräts kennt, oder eine Datei mit der falschen Endung; ein `pdf` einer zurückgehaltenen Prüfung; bei `brett` ein Brett, das es nicht gibt, das Brett selbst oder eines, das es schon enthält (0.8.9);
  - beim Anlegen des Bretts oder Ändern des Kopfs ein `fach`, `thema` oder eine `lektion`, die es nicht gibt, oder eine Lektion einer zurückgehaltenen Prüfung;
  - das 501. liegende Element (siehe „Grenzen“).
- **Eine Sperre je Brett (B6):** Lesen, Prüfen und Anhängen laufen unter einer Sperre des Bretts (`.lern/brett-sperren/<id>.lock`, nur auf dem Gerät, gehalten vom Betriebssystem wie die Sperre der Brücke, also nach einem Absturz nie verwaist). Ohne sie könnten App und Tutor, zwei Prozesse, gegen denselben Stand prüfen und beide anhängen, etwa beide den 500. Platz nehmen. Andere Bretter warten nicht.
- **Wer schreibt:** die App mit `wer: ich`, der Tutor mit `wer: tutor`. Ob der Tutor direkt legt oder vorschlägt, folgt dem Profil seiner Verbindung (Entscheidung „ein Tutor, Grenzen einstellbar“); ein Vorschlag ist kein Ereignis im Brett.

### Flüchtiges gehört nicht ins Log
Was der Nutzer gerade ausgewählt hat, wohin er zeigt und wo die Kamera steht, ist flüchtig und steht im Bühnen-Zustand (`.lern/buehne-zustand.json`, seit B6 additiv ein Feld `brett: {id, schritt, schritte}`, `gewaehlt` und `punkt` sind noch nicht gebaut, siehe [B7](#zurück-zum-tutor-b7)), nicht im Log, siehe [Bühne](buehne.md).

## Grenzen
- **Höchstens 500 liegende Elemente je Brett**, `fremde` mitgezählt, **Striche nicht**. `lern pruefe` warnt ab 400, das 501. wird beim Schreiben abgelehnt. Weggenommene zählen nicht. Liegen beim Lesen mehr als 500, bleiben alle liegen, mit Warnung (siehe „Der Stand“). Die Zahl ist gesetzt, nicht gemessen: Formeln sind KaTeX im DOM, einige hundert davon sollten flüssig gehen; B2 misst mit 300 Elementen, ein schlechteres Ergebnis senkt die Grenze. Die Warnung ab 400 lässt Platz, bevor das Schreiben scheitert. **Striche haben eine eigene Grenze von 5 000** (Audit 0.6, Befund 3): Ein Stiftstrich ist ein Element, und 10 bis 15 Zeilen Handschrift füllten die 500, danach nahm das Brett auch keinen Block des Tutors mehr an. Ein Strich ist ein SVG-Pfad, kein KaTeX; der 5 001. wird abgelehnt.
- **Log je Brett:** `lern pruefe` warnt ab 5 000 Ereignissen (alle Dateien des Bretts zusammen). Gesetzt, damit ein Brett, auf dem lange geschoben wurde, auffällt, bevor das Lesen spürbar dauert. Kürzen wäre ein eigener Schritt und gehört nicht in die erste Fassung.
- **Eine Zeile** ist höchstens 64 KB lang (Texte und `d` liegen weit darunter); eine längere wird beim Schreiben abgelehnt und beim Lesen übersprungen und gemeldet.

## Wenn ein Ziel fehlt
Ein Element wird nie von selbst weggenommen. Fehlt das Ziel einer Karte, bleibt sie an ihrem Platz und zeigt einen Ersatz; Verbindungen bleiben.
- **Tafel fehlt:** „Tafel fehlt“ mit der ID, wie das Tutor-Fenster.
- **Applet fehlt oder ist kaputt:** der Grund aus der Applet-Liste („`meta.json` kaputt“, „`applet.js` fehlt“). Vorerst zeigt die App in beiden Fällen „Applet fehlt“ mit dem Key, weil der Kern keinen Grund liefert; der Grund kommt als Folge.
- **PDF eines `ausschnitt` fehlt oder ist gesperrt** (BRETT-K2): „PDF fehlt“ bzw. „PDF gesperrt“ mit dem `text` des Elements und dem Grund. Die Quelle löst der Kern auf (`bretter::ausschnitt_pdf`, Befehl `brett_ausschnitt_pdf`): eine Quellen-ID wird zu ihrer `datei`, eine fehlende Quelle und das PDF einer zurückgehaltenen Prüfung lehnt er ab; die Seite kommt dann über `pdf_lesen` wie jedes PDF.
- **Notiz oder PDF fehlt auf diesem Gerät** (0.8.9): „Datei fehlt“ bzw. „kommt noch“, wenn das Gedächtnis sie kennt, Drive sie aber noch nicht gebracht hat. **Whiteboard fehlt:** „Whiteboard fehlt“.
- **Tafel besteht die Prüfung nicht** ([Tafeln](tafeln.md#prüfen)): „Tafel nicht anzeigbar“ mit dem Grund; die App zeigt sie nicht.
- **`lektion` einer zurückgehaltenen Prüfung** (erst nach dem Anlegen zurückgehalten): Das Brett bleibt, aber weder die App noch `brett_lesen` noch `wo_bin_ich` nennen die Lektion; die Liste „Bretter je Lektion“ führt es nicht.

## Prüfen (`lern pruefe`)
**Fehler:**
- `brett.md` fehlt, ist nicht lesbar oder hat Konfliktmarken; Pflichtfelder fehlen; `typ` nicht `brett`, `schema` nicht `1`; `id` keine ULID oder nicht gleich dem Anfang des Ordnernamens; `titel` leer, mehrzeilig oder über 200 Zeichen.
- Zwei Bretter mit derselben `id`.
- `fach`, `thema` oder `lektion` da, aber keine ULID.

**Warnungen** (das Brett geht, das Gemeldete fehlt im Stand oder zeigt einen Ersatz):
- Jede übersprungene Zeile mit ihrem Grund und, wenn sie eine hat, ihrer `id`, dazu Datei und Zeile. Gründe: kein JSON, `t` fehlt oder ungültig, fehlendes Pflichtfeld, ungültiges `schritt` oder `satz` ohne `schritt`, Element, das die Regeln nicht besteht, doppelte `id`, verbotenes Feld in `felder`, Änderung oder Wegnahme eines nicht liegenden Elements, Verbindung auf ein nicht liegendes Element, auf sich selbst oder mit demselben `von` und `nach` wie eine liegende.
- Ein Element einer unbekannten `art` (eine unbekannte Ereignis-`art` dagegen nicht, siehe „Ereignisse“).
- Eine Datei im Ordner, die weder `brett.md` noch eine Log-Datei nach dem Schema `<geraet>-<JJJJ-MM>.jsonl` ist. Versteckte Dateien (mit `.` am Anfang, etwa `.DS_Store`) übergeht `lern pruefe` ohne Meldung.
- Ein Ordner `bretter/.neu-<id>/`: „abgebrochenes Anlegen“.
- Ein `ausschnitt` oder `pdf` aus einer zurückgehaltenen Prüfung, oder die Quellen-ID eines `ausschnitt` gibt es nicht.
- Ein `ziel` (Tafel, Applet, Brett), das es nicht gibt. Die Kennung einer `notiz` oder eines `pdf` prüft `lern pruefe` nicht (das Gedächtnis liegt je Gerät anders weit vor). Beim Schreiben ist das ein Fehler, danach nur eine Warnung: Eine Tafel zu löschen ist erlaubt und soll das Brett nicht kaputt machen.
- `fach`, `thema` oder `lektion` gibt es nicht; `thema` gehört nicht zu `fach`; `lektion` gehört zu einer zurückgehaltenen Prüfung.
- Zwei Bretter mit derselben `lektion`: Das Brett der Lektion ist das mit der kleinsten ID, wie bei der Notiz am Thema.
- Mehr als 400 liegende Elemente ohne Striche (über 500 erst recht), mehr als 5 000 Ereignisse (darin zählt jeder Strich).
- Text unter dem Frontmatter von `brett.md`.

## Gerechnet, nie gespeichert
Grundregel 7: Nichts davon steht im Vault.
- Der Stand eines Bretts (oben).
- **Bretter je Fach, Thema und Lektion** aus dem Kopf; ein Brett mit `thema`, aber ohne `fach`, steht beim Fach des Themas. Freie Bretter stehen für sich.
- **Rückverweise:** auf welchen Brettern eine Tafel oder ein Applet liegt.
- Später, wenn es gebraucht wird: die Farbe eines Elements nach Lernstand über die Knoten seines Ziels (`knoten` der Tafel, der `meta.json` des Applets).

## Später ohne Umbau
Jede dieser Arten ist eine neue `art` in `brett_lege`; ältere Versionen führen sie unter `fremde`:
- **`ausschnitt`:** im Kern gebaut mit BRETT-K1, siehe „Elemente“.
- **`notiz`:** im Kern gebaut mit 0.8.9 G1, siehe [Kacheln für eigene Übersichten](#kacheln-für-eigene-übersichten-089). `ziel` ist die feste Kennung einer Datei im Datei-Vault, nicht die ID einer alten Notiz unter `notizen/`.
- **`strich`:** im Kern gebaut mit F1 (0.6), siehe „Kacheln“.
- **`kreis` und `einsetzen`** kommen nicht als Elemente: Seit 0.6 sind Kreis, Pfeil und Farbe flüchtige Zeiger eines Blocks ([Whiteboard](whiteboard.md#stelle-und-zeiger)), und wie eine Zeile aus der vorigen entsteht, rechnet die Formel-Engine der App aus den beiden Zeilen.
- **`abdecken`:** kein Element, sondern Bedienung der App; soll es als Beleg zählen, wird es ein Ereignis in `sitzungen/`, nie im Brett.

**Bewusst nicht in der ersten Fassung:** Gruppen und Bretter in Brettern (seit 0.8.9 da), freies SVG auf der Fläche, Markdown in `text`, Kürzen des Logs.

## Der Tutor am Brett (B4)
Nachtrag, gebaut mit B4. Zwei Werkzeuge, für den Tutor der App, `lern-mcp --rolle tutor` und die Brücke gleich (`lern_mcp::bretter`); die Regeln bleiben die des Kerns oben.

- **`brett_lege`** schreibt einen ganzen Schritt in einem Aufruf: `elemente` (die `id` vergibt immer das Programm, eine mitgeschickte wird ersetzt) mit gemeinsamem `schritt` und `satz`, dazu `verbinde`, `aendere` und `weg`. Daraus werden Ereignisse in der Reihenfolge `aendere`, `weg`, `elemente`, `verbinde`, je eines eine Zeile mit `wer: tutor`; `satz` steht nur beim ersten Element (ein Schritt, ein Satz). Seit 0.7 nimmt das Werkzeug nur einen sprechbaren `satz` (eine Zeile ohne `$ \ ^ _ { }`, [Whiteboard](whiteboard.md#block)); im Log bleiben ältere Zeilen mit `$…$` gültig. In `verbinde` nennen `von` und `nach` eine ID oder die Nummer eines Elements dieses Aufrufs (`1` ist das erste), so verbindet ein Aufruf, was er gerade legt. Höchstens 50 Ereignisse je Aufruf.
- **Alles oder nichts:** `bretter::anhaengen_alle` prüft jedes Ereignis gegen den Stand, den die vorigen hinterlassen, wie es `anhaengen` einzeln täte, und hängt erst an, wenn alle durchgehen; `t` wächst je Ereignis um eine Sekunde. Angehängt wird mit einem Aufruf (`log::append_many`): Alle Log-Dateien werden zuerst geöffnet, dann je Datei ein Schreiben und ein Sync. Kann eine nicht geöffnet werden (ein Block über das Monatsende), liegt keine Zeile (Audit 0.6, Befund 9). Eine Ablehnung ist die Meldung des Kerns, wörtlich und mit der Nummer: „Ereignis 2 von 4: `brett_lege` abgelehnt: `x` ist 20000, erlaubt sind −10 000 bis 10 000 Brett-Einheiten. Nichts wurde geschrieben.“ So kann das Modell genau dieses Feld berichtigen. Ein neues Brett wird erst angelegt, wenn die Prüfung (`bretter::pruefen` gegen ein leeres Brett) durch ist: Ein abgelehnter Schritt lässt kein leeres Brett zurück.
- **Warum ein Werkzeug und nicht vier:** Ein Schritt ist fast immer „lege drei Dinge und verbinde zwei davon“. Mit einem Werkzeug je Ereignis wären das fünf Aufrufe, und ein Fehler beim vierten ließe einen halben Schritt liegen. Die IDs vergibt das Programm, weil ein Modell keine ULIDs erfinden soll; deshalb die Nummern in `verbinde`. `aendere` und `weg` braucht der Tutor selten, sie kosten aber nur zwei optionale Listen im selben Schema.
- **Welches Brett:** `brett` nennt eines. Sonst, wenn auch `lektion` und `thema` fehlen, gilt das Whiteboard, das in der App offen ist (`app.buehne`, sonst `links.buehne` aus `wo_bin_ich`, nur ein frischer Stand; ist es für den Tutor zu, zählt es nicht; Audit 0.6, Befund 6). Sonst gilt das Brett der Stunde (`bretter::der_stunde`): **eins je Lektion** (`lektion`, ohne Angabe die in der App offene aus `wo_bin_ich`), ohne Lektion **eins je Thema und Tag** (`thema`), ohne beides **ein neues Whiteboard**, wenn die App läuft und kein Brett zeigt (Nachtest 0.6, N1: sonst landete eine neue Frage auf dem ersten Whiteboard des Tages), und ohne App (ein anderer Client) **das freie Brett des Tages**. Der Tag ist der, an dem das Brett angelegt wurde (seine ID), in der Zeitzone des Geräts. Fehlt es, legt `brett_lege` es an: Titel der Lektion, „<Thema> (12. 11. 2026)“ oder „Whiteboard vom 12. 11. 2026“; jedes neue ohne Lektion wird ein Whiteboard ohne Cortex ([Whiteboard](whiteboard.md#whiteboards-je-cortex)); ein Brett einer Lektion trägt auch deren Thema. Von mehreren gilt das mit der kleinsten ID, wie bei „Prüfen“. Nie wird bei jedem Aufruf ein neues angelegt.
- **`brett_lesen`** gibt den Stand kurz (`bretter::kurz`, kompaktes JSON): je Element `id`, `art`, `lage` `[x, y, b, h]`, `kurz` (die ersten 20 Zeichen von Text, Formel, Titel oder Ziel; was der Nutzer selbst gelegt hat, ganz, bis 2000 Zeichen), `schritt` und `wer: ich`, wenn der Nutzer es gelegt hat (`tutor` steht nicht da); dazu `schritte`, `verbindungen` und `farben` (je Farbe, die ein Element trägt, der Kurztext des ersten: Eine Farbe bedeutet auf einem Whiteboard überall dasselbe, Zeichenregel 6; seit 0.7 nach einem Block mit `art` auch `orange: streichen` und `accent: kreis, pfeil`, wenn kein Element die Farbe schon trägt, denn diese Zeiger färbt die App selbst). `belegt` und `frei` gibt es seit 0.7 nicht mehr (unten, „Platz“). `fremde` und `gemeldet` stehen nur als Anzahl da, wenn es welche gibt; `antworten` (wie im Stand) nur, wenn der Nutzer auf eine `frage` geantwortet hat. Seit 0.6 dazu, was der Tutor zum Zeigen und Ändern braucht, so wie es liegt: `zeilen` (`rechnung`, `tabelle`), `funktionen`, `variable`, `regler` (`graph`), `regler`, `feld` (`dreid`). des Nutzers Striche (`strich` mit `wer: ich`) stehen nicht einzeln da, sondern als ein Eintrag am Ende: `{art: "strich", wer: "ich", anzahl, lage}` mit dem Rechteck um alle (Audit 0.6, Befund 14: einzeln mit Punkten waren es bei 300 Strichen rund 38 000 Zeichen je Aufruf). Lesen kann der Tutor sie als Bild an des Nutzers Nachricht ([Whiteboard](whiteboard.md), A7). Striche des Tutors bleiben einzeln, ohne `punkte`. Für ein Brett mit 15 Elementen bleibt die Antwort unter 2000 Zeichen, auch mit Hunderten Strichen.
- **Gezeigt, sonst geschätzt (Gesamtblick 0.6, Befund 1):** Zeigt die App das Brett, meldet die Fläche je Element die Kiste, wie sie es zeigt, im Bühnen-Zustand (`brett.kisten`, siehe [Bühne](buehne.md#brett-b6)): nach dem Schieben (unten) und bei einer Rechnung oder Tabelle, die ein Block noch abspielt, mit der Höhe aller ihrer Zeilen (je so hoch wie die letzte gezeigte). `kurz` nimmt für `lage` diese Kisten, und der Kern legt nach ihnen (unten, „Platz“) (`bretter::gezeigt`, nur aus einem Zustand, der höchstens fünf Minuten alt ist); so liegt der nächste Block dort, wo die Dinge wirklich liegen. Ohne Meldung (Brett nicht offen, ältere App) schätzt der Kern wie bisher. Text, Formel und Zeile haben keine Größe im Log. `kurz` schätzt sie aus der Länge (ein Zeichen etwa 0,8 Einheiten breit, eine Zeile 2,4 hoch, `gross` 1,6-fach, `klein` 0,8-fach; Formel-Quelltext halb so breit, wie er Zeichen hat; ohne `b` umbricht ein Text bei 60; eine `rechnung` ist ohne `b` 40 breit und je Zeile 6,5 hoch, dazu 5 für Titel und Rand, so wie die App sie zeigt; ein `strich` ist das Rechteck um seine Punkte). Das reicht, um daneben oder darunter zu schreiben, ohne zu überlappen; wie die Fläche (B2) setzt, rechnet der Kern nicht nach.
- **Platz (0.7, G2, `bretter/platz.rs`): Der Tutor gibt keine Koordinaten.** `x` und `y` eines neuen Elements zählen nicht, der Kern setzt sie (`platz::lege`), bevor er prüft; im Log steht das Element wie bisher mit `x` und `y`, das Format ändert sich nicht. Am Element sagt der Tutor höchstens eines von drei Wörtern, je mit der ID eines liegenden Elements oder der Nummer eines früheren dieses Aufrufs; sie stehen nie im Log:
  - **nichts:** Das erste Element kommt unter die letzte Spalte (an ihren linken Rand, 4 Einheiten Abstand; leeres Brett `[2, 2]`). Eine Spalte beginnt oben, mindestens 3 Einheiten rechts von allem davor, das höher als drei Viertel seiner Breite war; gibt es keine solche Stelle, ist alles eine Spalte. Was der Nutzer selbst gelegt hat, zählt dabei nicht, es ist nur im Weg. Ist alles, was liegt, höher als drei Viertel seiner Breite, beginnt rechts daneben eine neue Spalte, oben (4 Einheiten Abstand; Test Z1: „Ganzes Brett“ war eine schmale Spalte). Jedes weitere Element kommt rechts neben das davor (4 Einheiten, BL2; die Zeilen einer Rechnung untereinander nur 2), ab 100 Einheiten Breite in eine neue Reihe darunter; ein `text` (Merksatz, Schluss) beginnt immer eine neue Reihe am linken Rand des Blocks. Ein `dreid` steht rechts neben der letzten Skizze (`pfad` oder `kasten`, nicht `an` etwas) desselben Aufrufs, auf ihrer Höhe (Test Z1b, Punkt 23: „Skizze und daneben 3D“; eine Legende dazwischen schob das Modell sonst unter alles). Gelegt wird es gleich nach der Skizze und ihren Teilen (`an` ihr), vor allem, was dazwischen steht (Z1d: eine Formel daneben schob es 72 Einheiten weg); die Reihenfolge im Log bleibt die des Aufrufs.
  - **nichts bei einer `zeile`:** unter die letzte `zeile` derselben `rechnung` (auch aus diesem Aufruf), so stehen die Umformungen einer Rechnung untereinander (Zeichenregel 5). Gibt es noch keine, gilt die Regel davor.
  - **`neben`:** rechts neben dieses Element; mit `zeile` auf der Höhe dieser Zeile einer `rechnung` oder `tabelle` (Nebenrechnung).
  - **`unter`:** darunter, am selben linken Rand.
  - **`an`:** an einer Zeichnung (`pfad`, `kasten`, `bild`): an `punkt` (`[x, y]` in ihrem Feld 0–100, wie `pfad.d`), ohne `punkt` rechts daneben auf halber Höhe. So sitzt eine Beschriftung direkt an ihrem Teil (Zeichenregel 4). Mit `punkt` bleibt sie ganz in der Zeichnung; ein Teil der Zeichnung selbst (`pfad`, `kasten`, `bild`) sitzt mit seiner Mitte auf dem Punkt, eine Beschriftung mit ihrer linken oberen Ecke (Z1d: der Kreis der Ladung saß neben der Mitte der Feldlinien); läge sie auf einem Pfeil, rückt sie neben ihn (bei einem steilen rechts oder links, bei einem flachen darüber oder darunter; Test Z1). `pfeil` und `strich` brauchen `an` immer; `von`, `nach` und `punkte` sind dann Punkte in diesem Feld, der Kern rechnet sie um. An eine Kachel geht `an` nicht: Die Fläche würde die Beschriftung wegschieben.
  - Eine Skizze des Tutors (`pfad`) hat in der App einen Rahmen mit dem Titel „Skizze“ 3 Einheiten über der Zeichnung, 1,4 links und rechts und 1,2 darunter; diesen Rahmen hält der Kern frei wie die Zeichnung selbst (Kopf 3, sonst je 2 Einheiten; Test Z1b: ein Merksatz lag auf seinem unteren Rand). `neben` und `unter` einer Skizze heißt neben und unter ihrem Rahmen.
  - Ist der Platz belegt, rückt das Element weiter (nach rechts, bei `unter` und einer neuen Reihe nach unten), bis es frei liegt: Kacheln überlappen nie (Zeichenregel 1). Belegt ist, was liegt, mit der Kiste, die die App zeigt, sonst der geschätzten; was der Aufruf mit `weg` entfernt, zählt nicht.
  - `aendere` mit `x` oder `y` lehnt das Werkzeug ab. Ein `text` des Tutors ist ein Merksatz: höchstens 80 Zeichen, `$…$` nicht mitgezählt, auch in `aendere` (Zeichenregel 8); des Nutzers eigene Texte bleiben bei 2000.
  - `kachel_bauen` nimmt nur noch `b` und `h`.
- **Die acht Zeichenregeln (0.7), wer sie hält:** 1 Kacheln überlappen nie: Kern (`platz`), Rest die Fläche (unten). 2 Bleibende Pfeile laufen nicht durch Text: die Fläche führt eine Verbindung außen um die Kacheln im Weg (`umweg` in `geometrie.ts`). 3 Zeiger verschwinden wieder: Abspielen (Stück A2). 4 Beschriftung am Teil: `an`. 5 Gleichzeichen untereinander: Kachel `rechnung`; Nebenrechnung mit `neben` und `zeile`. 6 Eine Farbe, eine Bedeutung: `farben` in `kurz`, gehalten vom Tutor. 7 Neues ganz im Bild, nicht unter dem Tutor-Fenster: die Kamera rahmt nur den Teil über dem offenen Fenster (`ueberFenster`), außer es ist groß gezogen. 8 Kein Fließtext: Merksatz-Grenze oben.
- **Nichts liegt übereinander (Nachtrag nach dem 0.6-Test, Befund 3; seit 0.7 nur noch der Rest):** Der Kern legt nach gezeigten Kisten, die Größe der Elemente eines Aufrufs muss er aber schätzen. Die Schätzung reicht nicht immer (eine Rechnung mit Anmerkungen ist doppelt so hoch). Darum schiebt die Fläche beim Zeichnen jede Kachel des Tutors (`text`, `formel`, `zeile`, `rechnung`, `graph`, `tabelle`, `dreid`, `ausschnitt`, `frage`, `lektion`, `tafel`, `applet`), die auf einer früher gelegten liegt, nach unten, bis sie frei liegt, oder nach rechts, wenn sie neben ihr liegt (sie beginnt weiter rechts und ragt seitlich weniger hinein als von oben; so bleibt eine Reihe eine Reihe, Test Z1) (gemessene Größen, ganze Einheiten, mindestens 32 px Luft, BL1; nur die Zeilen einer Rechnung stehen enger; `entzerre` in `geometrie.ts`). Das ist nur Anzeige, im Log bleibt der Ort des Kerns. Schiebt der Nutzer eine solche Kachel, steht danach der Ort im Log, an dem er sie sah. Was er selbst gelegt hat, bleibt, wo es ist, ebenso Zeichnungen (`pfeil`, `pfad`, `strich`, `kasten`). Ausnahme seit Test Z1b: Eine Skizze des Tutors (ein `pfad`, der an keiner Zeichnung liegt) rückt mit ihrem Rahmen und allem, was an ihr liegt (Beschriftungen, Pfeile, Teile), wie eine Kachel; sie lag sonst unter einer Rechnung, die breiter kam als geschätzt. Zum Rahmen zählt auch die Beschriftung eines Pfeils an ihr. Die geschobenen Kisten gehen an den Kern zurück (oben), damit er nach ihnen legt. Grenze: Ein Pfeil oder Kasten, der lag, bevor eine Kachel geschoben wurde, wandert nicht mit; Verbindungen und flüchtige Zeichen schon.
- **Zurückgehalten:** Ein Brett, dessen `lektion` zu einer zurückgehaltenen Prüfung gehört, ist für den Tutor zu (`bretter::fuer_tutor`), lesend wie schreibend, ebenso eines, dessen `lektion` keine gültige ID ist (im Zweifel zu), mit oder ohne `brett`; `der_stunde` wählt es nie, auch nicht als Brett des Themas, und eine solche Lektion bekommt kein neues.
- **Freigabe:** Beim Tutor gehört `brett_lege` zur Klasse `Stunde` ([Werkzeuge des Tutors](tutor-werkzeuge.md)): ohne Klick, unter `--nur-lesen` abgelehnt. Über die Brücke braucht es wie jedes Schreiben den Schalter. Beide schreiben eine Zeile in die Spur (`werkzeug: brett_lege`, `pfad`: der Ordner des Bretts, `id`: seine ID, auch bei einem neuen; lässt sie sich nicht schreiben, wird das neue Brett wieder entfernt).
- **Was dem Lernenden gehört** (vorläufig, Entscheidung der Hauptsitzung vom 12. 11., der Nutzer kann es lockern): Mit `aendere` und `weg` ändert oder entfernt der Tutor nur, was er selbst gelegt hat (`wer: tutor`). Ein Element oder eine Verbindung mit `wer: ich` lehnt der Kern ab: „<id> gehört dem Lernenden (`wer: ich`); der Tutor ändert und nimmt nur weg, was er selbst gelegt hat.“ Verbinden zu seinen Elementen bleibt erlaubt.
- **Zeigen:** Seit B6 öffnet `brett_lege` das Brett im Tutor-Fenster, siehe [Bühne](buehne.md#brett-b6).

## Abspielen (B6)
Gebaut mit B6, nur in der App (`app/src/brett/BrettAbspielen.tsx`, Logik in `stand.ts`). Bei welchem Schritt man steht, gehört der Ansicht: Sie meldet ihn flüchtig im Bühnen-Zustand (`brett: {id, schritt, schritte}`, siehe [Bühne](buehne.md#brett-b6)), damit der Tutor über `wo_bin_ich` liest, was der Nutzer sieht. In keiner Datei des Vaults und in keinem Log.

- Ein Brett mit Schritten öffnet bei Schritt 1. „Weiter“ und Enter (nicht auf einem Knopf oder Feld) zeigen den nächsten, „Zurück“ den vorigen; am letzten Schritt wird „Weiter“ zu „Von vorn“. Gezählt wird über die liegenden Schritte (`schritte`), nicht über ihre Nummern: Fehlt Schritt 2, folgt auf 1 die 3.
- Zu sehen sind die Elemente ohne `schritt` und die bis zum gezeigten Schritt (wie in „Der Stand“). Der Satz des Schritts steht als Untertitel unten. Der Blick fährt zum neuen Schritt und rahmt nur ihn, nie unter 100 % (13. 11.: alles bis dahin zu rahmen machte die Schrift mit jedem Schritt kleiner, bis etwa 8 px). Ist der Schritt größer als das Fenster, bleibt es bei 100 % und er steht oben links. „Zum Schritt“ (`Z`) tut dasselbe, „Ganzes Brett“ (`0`) zeigt weiter alles, auch kleiner. Mit `prefers-reduced-motion` springt er.
- Legt der Tutor live einen neuen Schritt und steht der Nutzer am letzten, geht die Ansicht mit (er hat schon alles gesehen). Steht er weiter vorn, bleibt sie, wo sie ist, und „Weiter“ führt hin. Ein Brett ohne Schritte zeigt alles und hat keine Schritt-Knöpfe.
- **Noch nicht:** das automatische Abspielen im Takt. Das Wandern der Terme (B8) ist seit 0.6 gestrichen.

## Zurück zum Tutor (B7)
Gebaut mit B7, nur in der App (`BrettAbspielen.tsx`, `BrettFlaeche.tsx`, Logik in `stand.ts`). Eine Stunde ist „Schritt, Stopp, Frage oder Enter“ (12. 11.); der Rückweg geht über die eine Tutor-Leiste (Hans), kein eigenes Fenster. Ins Log kommt nur, was der Nutzer selbst schreibt oder schiebt.

- **Weiter am letzten Schritt:** Steht der Nutzer am letzten liegenden Schritt, schicken „Weiter“ und Enter dem freien Tutor die Nachricht „Weiter: Leg den nächsten Schritt auf das Brett.“ über den Weg der Leiste (`sendeAnTutor`, Aktion `weiter`). Vor dem letzten Schritt bleibt es beim nächsten Schritt, ohne Nachricht; ein Brett ohne Schritte hat weiter keine Schritt-Knöpfe. „Von vorn“ steht am letzten Schritt daneben.
- **Nur einmal:** Solange der Tutor an irgendeiner Frage arbeitet, tun „Weiter“ und Enter am letzten Schritt nichts; an der eigenen zeigt das Brett „Tutor legt den nächsten Schritt …“ und sperrt „Weiter“. Legt er den Schritt, geht die Ansicht mit (wie in B6). Hört keine Leiste zu (in einer Lektion, in der Probeprüfung), sagt das Brett: „Der Tutor ist hier gerade nicht da.“ Steht im sichtbaren Schritt eine unbeantwortete `frage`, geht nichts an den Tutor: das Brett sagt „Beantworte zuerst die Frage.“ und gibt ihr den Fokus.
- **Stopp:** Solange der Tutor den nächsten Schritt legt und sich abbrechen lässt (wie „Abbrechen“ in der Leiste), steht neben „Weiter“ der Knopf „Stopp“; er bricht die Frage ab (`freiSteuerung.abbrechen`). Was der Tutor schon gelegt hat, bleibt liegen.
- **Frage dazu:** An jedem gezeigten Element sitzt oben rechts ein kleiner Knopf (`?`, beim Zeigen oder mit dem Fokus „Frage dazu“; mit Tab erreichbar). Er setzt den Bezug `Zu „<kurz>“ (<id>): ` in das Feld der Leiste und gibt ihm den Fokus; `kurz` sind wie in `brett_lesen` die ersten 20 Zeichen von Text, Formel, Titel oder Ziel. der Nutzer tippt oder diktiert die Frage und schickt sie wie jede andere.
- **Kontext:** Jede Frage aus der Leiste trägt, solange ein Brett auf der Bühne liegt, `brett: {id, schritt, schritte}` (dieselbe Form wie im [Bühnen-Zustand](buehne.md#brett-b6)), beim Senden gelesen. Die Schale nennt es dem Modell nur, wenn der Tutor das Brett lesen darf (`bretter::fuer_tutor`): „Offenes Brett: <Titel> (<id>), gesehen bis Schritt 3, 4 Schritte liegen“ oder „ohne Schritte, alles zu sehen“. Seit R4 (0.6) trägt es dazu `kisten` (wie im Bühnen-Zustand), und die Schale hängt eine Zeile „Lage auf dem Brett (Einheiten, wie gezeigt; alles mit brett_lesen)“ an: JSON mit `zuletzt` (die letzten acht Elemente aus `kurz`) und `farben` (seit 0.7 ohne `belegt` und `frei`), damit der Tutor für den nächsten Block nicht erst `brett_lesen` braucht (Gesamtblick 0.6, Befund 8 b).
- **Enter gehört dem, was den Fokus hat:** Knöpfe, Links, Felder, editierbare Stellen, eine offene Auswahl (`role=radio`, `role=option`) und Dialoge (`role=dialog`) behalten ihr Enter. Ausnahme (Nachtrag nach dem 0.6-Test, Befund 5): Das Chat-Feld der Leiste gibt Enter ans Brett weiter, wenn es nichts zu senden hat (leer, keine neuen Striche), denn dort steht der Fokus nach jeder Frage. Enter gilt auch, wenn nichts den Fokus hat.
- **Selbst schreiben:** Im Tutor-Fenster wählt man das Text-Werkzeug und klickt auf die leere Fläche; das legt ein Feld an diese Stelle (ein Doppelklick auf die leere Fläche legt nichts an). Enter (oder Klick daneben) legt den Text als `text` mit `wer: ich`, ohne `schritt` (er ist also immer zu sehen), an ganzen Einheiten; Esc oder ein leeres Feld legt nichts. Im Feld gehören alle Tasten dem Feld, auch Enter, `0`, `Z`, `+`.
- **Schieben:** Ziehen an einem `text`, einer `formel`, einer `zeile` oder am Titel eines `kasten` verschiebt das Element, egal wer es gelegt hat; beim Loslassen hängt die App genau ein `brett_aendere` mit `felder: {x, y}` und `wer: ich` an (ganze Einheiten, nichts unter einer Einheit). Bis der neue Stand kommt, bleibt es am neuen Platz. Pfeile, Pfade, Tafeln und Applets und der Rest eines Kastens schieben weiter die Fläche.
- **Abgelehnt:** Lehnt der Kern ab, springt das Element zurück und die Meldung des Kerns steht oben links auf dem Brett.
- **Noch nicht:** `gewaehlt` (das gewählte Element) und `punkt` (wohin er zeigt) im Bühnen-Zustand, der Bezug geht bisher nur über „Frage dazu“ im Text; ein Fehler-Ereignis der Dateiwache; Pfeile, Pfade und Karten schieben; eigenen Text ändern oder wegnehmen.

## Bauplan
Je Zeile ein PR. Prüfung nach `docs/ABLAUF.md`.

| ID | Was | Bereich | Abnahme (prüfbar) | Voraussetzung |
|---|---|---|---|---|
| **B1** | Kern | neu `crates/lern-core/src/bretter.rs`, `lern pruefe` | Tests: legen, ändern, wegnehmen, verbinden. Das Beispiel-Brett ergibt genau den Stand oben. Zwei Geräte in vertauschter Reihenfolge der Dateien ergeben denselben Stand. Ändern nach Wegnehmen wird übersprungen und gemeldet. Eine unbekannte Art bleibt im Log, steht in `fremde`, zählt in die 500 und ihren Schritt und wird beim Schreiben abgelehnt. Ein `brett_aendere` mit früherem `t` als sein `brett_lege` (Uhr eines Geräts geht nach) wird übersprungen; ein vom Kern geschriebenes `t` liegt immer mindestens 1 s nach dem letzten Ereignis. `schritt: 0` und `satz` ohne `schritt` sind ungültig. `applet.ziel: "../x"` und ein `pfad.d` mit `e` werden übersprungen und beim Schreiben abgelehnt. Das 501. Element wird abgelehnt. Jeder Fehler und jede Warnung aus „Prüfen“ hat einen Fall. Der TS-Typ aus `ts-rs` entspricht dem Typ oben | B0 |
| **B2** | Fläche mit Testdaten | neu `app/src/brett/` | Das Beispiel-Brett zeichnet sich wie beschrieben. Kamera: ziehen, Mausrad, `0`, `+`, `-`, `Z`. 300 Elemente ziehen und zoomen ohne Ruckeln, gemessen im Testbuild unter Linux (Bildrate im PR). UI-Bilder hell und dunkel. Alles per Tastatur | B0 |
| **B3** | Anschluss | neu `app/src-tauri/src/brett.rs`, `app/src/brett/api.ts` | Ein Ereignis, das ein anderer Prozess anhängt, erscheint in unter 1 s und zeichnet sich (Dateiwache). Ein App-Neustart zeigt denselben Stand. Schieben hängt genau ein `brett_aendere` an | B1, B2 |
| **B4** | Tutor-Werkzeuge und Zustand | `skills.rs`, `lern-mcp/src/tutor.rs`, `server.rs`, `buehne.rs`, `wobinich.rs`, `docs/format/buehne.md` | Der Tutor legt mit `brett_lege` einen Schritt mit drei Elementen und einem Satz (drei Zeilen, ein `satz`). `brett_lesen` liefert den Stand. `wo_bin_ich` nennt das gewählte Element. Ein Element außerhalb der Fläche wird mit Feld und Grenze abgelehnt | B1, nach WISSEN-3 |
| **B5** | Karten `tafel` und `applet` | `app/src/brett/`, nutzt `AppletRahmen` | Eine vorhandene Tafel und ein Applet liegen als Karten da und fahren mit der Kamera. Höchstens drei Rahmen laufen gleichzeitig, der vierte ist ein Platzhalter. Fehlende Ziele zeigen den Ersatz aus „Wenn ein Ziel fehlt“. **Bedienung (gebaut):** Eine Karte im Blick bekommt einen freien Rahmen, außerhalb oder über der Grenze steht sie als Platzhalter mit Titel da; ein Klick (oder Eingabe) startet sie auch über der Grenze, dann ruht die am längsten geweckte. Bis zum Klick nimmt der Rahmen keine Zeiger an, Ziehen verschiebt die Fläche; Esc oder ein Druck daneben gibt den Fokus an die Fläche zurück | B2 |
| **B6** | Schritte, Abspielen, Brett auf der Bühne | `app/src/brett/`, `buehne.rs` | Zurück, Weiter, Abspielen über die Schritte des Beispiels, der Satz steht als Untertitel. Der Blick fährt mit. `brett_lege` öffnet das Brett im Tutor-Fenster, `wo_bin_ich` nennt den gezeigten Schritt. Eine Sperre je Brett. Das Wandern ist nicht dabei (seit 0.6 gestrichen) | B3, B4 |
| **B8** | ~~Vorrechnen aufs Brett (Terme wandern)~~ | | **Gestrichen mit 0.6** (13. 11.), nie gebaut. Vorrechnen ist seit 0.6 die Kachel `rechnung` mit der Formel-Engine der App | |
| **B7** | Selbst schreiben und zeigen | `app/src/brett/`, Tutor-Leiste | Text-Werkzeug und Klick auf die Fläche legen einen `text` mit `wer: ich`. „Das verstehe ich nicht“ schickt die ID des gewählten Elements an den Tutor. **Gebaut** als „Weiter“ und „Stopp“ am letzten Schritt, „Frage dazu“, selbst schreiben und schieben, siehe [oben](#zurück-zum-tutor-b7) | B3, B4 |

**Parallel:** B1 und B2 gleichzeitig, B5 neben B3. **Nicht parallel:** B4 mit KERN-3, KERN-4 und WISSEN-3 (gleiche Dateien; Reihenfolge WISSEN-3 → B4 → KERN-3 → KERN-4). B3, B6 und B7 nacheinander (gleicher Ordner).
