# Format Fach: Art einer Aufgabe, Schalter und Notation, Prüfung, Lernmittel, Karten verbessern (0.8.20, 0.8.21)

Format aus 0.8.20, G2 (Code: `lern_core::fachformat`, Setzer in `lern_core::bearbeiten`), gebaut auf G1 ([Plan](plan.md)). Die Fach-Seite baut darauf in F1 (Themen als Blöcke), F2 (Reiter „Prüfung“) und F3 (Karten). Additiv, keine Versionserhöhung: Ältere Versionen kennen die neuen Felder und Zeilen nicht und lassen sie liegen.

## Hauptskriptum für die Suche

`hauptskriptum` in `fach.md` nennt optional genau eine PDF, beispielsweise `hauptskriptum: Optik/Kurs.pdf`. Der Pfad ist relativ zum PDF-Ordner wie bei `zeige_pdf`. `fach_schreiben` kann das Feld setzen oder entfernen. Die PDF darf auf einem anderen Gerät liegen. Bei der Suche mit diesem Fach kommt ein passender Texttreffer aus der PDF zuerst. Fehlt er, gilt die normale [Rangfolge der Quellen](leseplan.md#rangfolge-der-quellen-qp1). Für ältere Fächer ohne Feld gilt diese Rangfolge ebenfalls.

## Art einer Aufgabe: verstehen oder können

der Nutzer unterscheidet zwei Arten von Aufgaben (Testpunkt 21): solche, die er **einmal durchgeht, um Verständnis zu gewinnen**, und solche, die er **für die Prüfung allein können muss**. Eigene Aufgabentypen gibt es nicht.

- **`zweck`** (`verstehen` | `koennen`), optional:
  - an einer **Lektion** (`lektion` im Frontmatter), auch an einer Aufgabe mit `rolle`;
  - an einer **Teilaufgabe** eines Blatts oder einer Altprüfung (`teilaufgaben[].zweck`, neben `nr`).
- **Fehlt es** (oder ist es kaputt), gilt: Teilaufgaben und Lektionen mit `rolle` sind `koennen`, ein Lernpfad (Lektion ohne `rolle`) ist `verstehen`. So bedeutet jede bestehende Datei, was sie bisher bedeutet hat: Aufgaben behalten ihre zwei Kästchen „mit Hilfe“ und „allein“.
- **Fertig** (nur gerechnet, nie gespeichert, Regeln in F1): Eine Aufgabe zum Verstehen ist nach einmal Durchgehen fertig (Lektion zu Ende, oder eine Zeile `blatt_stand` mit `allein` oder `hilfe`); eine zum Können hat die zwei Kästchen und zählt für die Prüfung erst nach den Regeln aus [Übungsblatt](uebungsblatt.md#stand-einer-teilaufgabe).

```yaml
teilaufgaben:
- {nr: '2.2', punkte: 1, themen: [01KB…], zweck: verstehen}
- {nr: '2.3', punkte: 1, themen: [01KB…]}        # koennen
```

- **Lesen:** `fachformat::zweck_lektion(doc)`, `fachformat::zweck_teilaufgaben(doc)` (je `nr`).
- **Schreiben:** `fachformat::setze_zweck(vault, objekt, nr?, zweck?)`: ohne `nr` an einer Lektion (nur diese Zeile ändert sich), mit `nr` an der Teilaufgabe einer Prüfung (wie `blatt::blatt_schreiben` wird das Frontmatter neu geschrieben, der Text bleibt). `None` entfernt das Feld. Objekte mit `herkunft` lehnt der Kern ab: Der Import würde es überschreiben. `blatt_schreiben` behält `zweck` einer Teilaufgabe, die es weiter gibt (es behält unbekannte Felder).

## Schalter am Fach und je Blatt, Notation (0.8.21, G2b)

Code: `lern_core::fachformat` (Lesen, Blatt, Log), Setzer am Fach in `lern_core::bearbeiten`. Additiv, keine Versionserhöhung, keine Migration: Fehlt ein Schalter, gilt, was bisher galt.

```yaml
# fach.md
uebung_zweck: verstehen     # Aufgaben aus Übungsblättern: verstehen | koennen
notation: eigen             # Lösungen in: skriptum | eigen
```

```yaml
# Blatt (typ: pruefung, art: uebung)
zweck: koennen              # dieses Blatt anders als sein Fach
```

- **`uebung_zweck`** (`verstehen` | `koennen`) in `fach.md`: ob Aufgaben aus Übungsblättern „zum Verstehen“ oder „muss ich können“ sind (Testpunkt 22). Fehlt es, `koennen`, so behalten bestehende Blätter ihre zwei Kästchen. Gilt nur für Blätter (`art: uebung`), nie für Altprüfungen.
- **`zweck` am Blatt** (oben im Frontmatter, nur `art: uebung`): das Blatt anders als sein Fach.
- **Was gilt** für eine Teilaufgabe: ihr eigenes `zweck`, sonst das des Blatts, sonst `uebung_zweck` des Fachs, sonst `koennen` (`fachformat::zweck_blatt`, `fachformat::zweck_teilaufgaben_im_fach`). `zweck_teilaufgaben` liest weiter nur die Teilaufgaben selbst; seit K3 lesen Fach, Plan, Übersicht und Steuerung nach der neuen Regel. Am Weg der Übung ändert der Schalter nichts, nur am Danach (fertig nach einmal Erklären oder kommt wieder, K3).
- **`notation`** (`skriptum` | `eigen`) in `fach.md`: ob Lösungen die Schreibweise des Skriptums nehmen (Standard, siehe [Leseplan › Notation](leseplan.md#notation)) oder des Nutzers eigene (Testpunkt 23). Fehlt es, `skriptum` (`fachformat::schreibweise`).
- **Schreiben:** `bearbeiten::setze_uebung_zweck(vault, fach, Some(Zweck) | None)` und `bearbeiten::setze_notation(vault, fach, Some(Schreibweise) | None)`, beide über `setze_fach` und auch an einem importierten Fach (Einstellungen des Lernenden, wie `prio`). Am Blatt `fachformat::setze_zweck(vault, blatt, None, …)`; importierte Blätter (`herkunft`) lehnt der Kern ab, Altprüfungen auch. `None` entfernt die Zeile.
- **Prüfen** (`lern pruefe`, `felder::fach_pruefen`): ein anderer Wert als die genannten ist ein Fehler, am Fach wie am Blatt. Die Leser sind tolerant: Kaputt gilt als fehlend.

### Stand je Teilaufgabe und was danach kommt (0.8.21, K3)

Code: `lern_core::uebungsstand`, Leser in `blatt`, `themenbloecke`, `plan::fortschritt` und `steuerung`. Nichts davon steht in einer Datei, alles kommt aus den Logs.

- **Welches Blatt:** `wb_plan.pruefung` nennt die ID des Übungsblatts, wenn die Übung vom Blatt aus gestartet wurde (`UebungWunsch.pruefung`, seit K3; die Fach-Seite gibt sie mit). Fehlt sie (ältere Whiteboards, Start ohne Blatt), gilt der Dateiname als Rückfall: `wb_plan.blatt` gehört zum Übungsblatt (`art: uebung`), dessen `link` dieselbe Datei nennt (ohne `#page=…`, Groß- und Kleinschreibung egal).
- **Welche Teilaufgabe:** `schritt` ist die Aufgabe mit der ersten Zahl in ihrem Titel („Aufgabe 3: …“, sonst ihr Platz ab 1), `teil` die Teilaufgabe mit ihrem Buchstaben („b) …“, sonst ihr Platz ab `a`). Zusammen ergeben sie die `nr` (`3b`, ohne Teile `3`); `1a`, `1 a)` und `1.A` gelten als gleich. Passt keine `nr` des Blatts, zählt die Stelle nicht.
- **Stand** (`UebungStand`, je Teilaufgabe in `BlattTeil.uebung` und `BlockAufgabe.uebung`): `erklaert` (ein `wb_erklaeren` mit `ohne_korrektur` oder `mit_korrektur`), sonst `gezeigt` (ein `wb_ansatz` `gezeigt` mit `grund: zeitdruck` oder unter Stufe 4, also „nur zeigen“; der gezeigte erste Schritt der Stufe 4 ist Hilfe, danach rechnet er selbst), sonst `uebersprungen` (Erklären übersprungen), sonst `gerechnet` (ein `wb_teilaufgabe` oder eine Antwort `allein`/`hilfe` von `blatt_stand`), sonst `offen`.
- **Fertig** (`PostenStand` in Fach, Plan und Übersicht): „zum Verstehen“ ist nach einmal Erklären `allein` (fertig), vorher zählt eine gerechnete Teilaufgabe als angefangen. „Muss ich können“ ist `allein`, sobald ein Versuch auf dem Whiteboard ohne Hilfe ging (wie `wb_teilaufgabe` sonst zählt), sonst angefangen. Antworten von `blatt_stand` zählen wie bisher.
- **Kommt wieder:** Nur „muss ich können“. Eine Teilaufgabe auf dem Whiteboard ist ein Versuch ihrer alten Aufgabe (`<blatt>#<nr>`) für Karten-Kette und „Übungen wiederholen“ ([Steuerung](steuerung.md#karten-kette-085-k4)): allein Good, mit Hilfe Hard, gezeigt Again. „Zum Verstehen“ kommt nie wieder: nicht in der Kette, nicht unter „Nochmal rechnen“, `wieder` ist falsch.
- **`Blatt.zweck` und `BlattTeil.zweck`:** was gilt (Regel oben), damit die Fach-Seite den Schalter zeigt.
- **Schreibweise an den Tutor** (`fachformat::schreibweise_fuer_tutor`): Der Auftrag zum Vorbereiten einer Übung nennt die Schreibweise des Fachs (über den Cortex des Blatts). Zwei Dinge heißen hier `notation` und sind getrennt: der Schalter in `fach.md` (wessen Schreibweise) und die Symbolliste im [Leseplan](leseplan.md#notation) (wie das Skriptum ein Symbol schreibt). Bei `eigen` steht im Auftrag der Abschnitt **„Meine Notation“** aus dem Lernprofil (`profil/lernprofil.md`, eine Überschrift beliebiger Ebene bis zur nächsten gleich hohen). Fehlt er, fällt der Auftrag sichtbar auf das Skriptum zurück und sagt dem Tutor, dass er es der Nutzer einmal sagt. Bei `skriptum` die Symbolliste des Leseplans, ohne eine nichts.

### Schalter geändert (`journal/`)

```json
{"art":"schalter_geaendert","blatt":"01M6…","fach":"01KB…","feld":"zweck","geraet":"pc","nachher":"koennen","t":"2026-12-08T09:10:00+01:00","vorher":"verstehen"}
```

- **`{art:"schalter_geaendert", fach, blatt?, feld, vorher?, nachher?, quelle?}`:** jede Änderung eines Schalters, mit Zeit `t`. Ohne `blatt` am Fach (`feld` ist `uebung_zweck` oder `notation`), mit `blatt` an einem Blatt (`feld` ist `zweck`). `vorher` und `nachher` wie bei `angabe_geaendert`; fehlt einer, war bzw. ist die Zeile weg. `quelle` wie dort.
- **Im Kern:** `setze_fach` und `setze_zweck` (am Blatt) schreiben die Zeile nur, wenn sich wirklich etwas ändert. Die Brücke (`fach_schreiben`) schreibt sie mit `quelle: bruecke` bzw. `tutor`; wer sonst vorbei schreibt, ruft `fachformat::schalter_protokollieren`. Die Datei gilt, das Log ist der Verlauf.

## Die Prüfung: wann, bei wem, was erlaubt ist, Form

Der Reiter „Prüfung“ sammelt, was für das Fach entschieden ist; Tutor, Claude, Karten und Probeprüfungen ziehen ihre Angaben von hier (Testpunkt 22). Vorhanden sind schon `datum`, `termine`, `zeit`, `ort`, `prof` und `formelsammlung` (siehe [Altprüfung](altpruefung.md)). Neu in `fach.md`:

```yaml
formelsammlung: {modus: keine, text: Nötige Integrale stehen in der Angabe.}
taschenrechner: false
form: {art: schriftlich, dauer: 90, punkte: 40, text: fünf Rechenaufgaben}
```

- **„Erlaubt“** in der App sind zwei Felder: die Unterlagen wie bisher als `formelsammlung` (`modus` keine, gestellt, eigene, unklar; der Name bleibt, damit Karten, Kette und Brücke gelten) und neu **`taschenrechner`** (`true` | `false`; fehlt es, ist es nicht bekannt). Ein eigenes Feld, weil der Nutzer es mit einem Klick umstellt und der Tutor den neuen Stand nennen muss.
- **`form`**, jedes Teil optional: `art` (`schriftlich` | `muendlich`), `dauer` (ganze Minuten, > 0), `punkte` (Zahl > 0), `text` (eine Zeile, höchstens 200 Zeichen, z. B. „fünf Rechenaufgaben“).
- **Anmeldung** ist kein Feld, sondern eine Frist des Fachs (To-do mit `bis` und `fach`, siehe [To-dos und Fristen](todos.md)).
- **Lesen für den Reiter** (F2): `angaben::lies(doc)` liefert neben `prof`, `hilfsmittel` und `termine` auch `taschenrechner` und `form`. Eine KI-Probeprüfung nimmt Prüfer, Form, Hilfsmittel und Taschenrechner von hier in ihren Auftrag (`kiprobe::auftrag`).
- **Lesen** tolerant: `fachformat::taschenrechner(doc)` (kein bool gilt als nicht gesetzt), `fachformat::form(doc)` (unbrauchbare Teile entfallen). **Schreiben** streng: `bearbeiten::setze_taschenrechner(vault, fach, Some(bool) | None)` und `bearbeiten::setze_form(vault, fach, &Form)` (leer entfernt die Zeile), beide über `bearbeiten::setze_fach` mit den Regeln aus [Feldregeln](felder.md).

### Angabe geändert (`journal/`)

```json
{"art":"angabe_geaendert","fach":"01KB…","feld":"taschenrechner","geraet":"pc","nachher":true,"t":"2026-12-01T20:10:00+01:00","vorher":false}
```

- **`{art:"angabe_geaendert", fach, feld, vorher?, nachher?, quelle?}`:** jede Änderung einer Prüfungsangabe (`feld` einer von `datum`, `termine`, `prof`, `formelsammlung`, `taschenrechner`, `form`). `vorher` und `nachher` sind der Wert der Zeile, wie er in `fach.md` steht (als JSON); fehlt einer, war bzw. ist die Zeile weg. `quelle` wie beim Plan (`tutor`, `bruecke`; ohne: der Nutzer).
- **Im Kern:** `bearbeiten::setze_fach` schreibt die Zeile nach jeder Änderung, die eines dieser Felder wirklich ändert; das gilt für alle Setzer der App (`setze_pruefungsdatum`, `setze_termine`, `setze_pruefer`, `setze_hilfsmittel`, `setze_taschenrechner`, `setze_form`). Wer an `setze_fach` vorbei schreibt (Brücke, Tutor), ruft `fachformat::angabe_protokollieren` mit seiner `quelle` (T2). Die Datei gilt: Was in `fach.md` steht, ist die Angabe; das Log ist der Verlauf.

## Womit wir lernen: Entscheidung je Datei (`journal/`)

Je Fach steht fest, welche Dateien durchgearbeitet werden, welche nur zum Nachschlagen dienen und welche nicht („dass man gleich sieht, was haben wir entschieden“). Eine Datei auf „nicht“ kommt in Vorschlägen nicht mehr vor (F2).

```json
{"art":"lernmittel","datei":"01KB…","entscheidung":"durcharbeiten","fach":"01KB…","geraet":"pc","t":"2026-12-01T20:12:00+01:00","text":"Kapitel 1 bis 6"}
```

- **`{art:"lernmittel", fach, datei, entscheidung, text?, quelle?}`:** `datei` ist die feste Kennung einer Datei im Datei-Vault (siehe [Dateien](dateien.md)) oder die ID eines Objekts im Vault (`quelle`, Blatt, Altprüfung); nie ein Pfad. Dieselbe Regel gilt für `datei` am Posten eines Plans (siehe [Plan](plan.md)). `entscheidung` ist `durcharbeiten`, `nachschlagen` oder `nicht`. `text` sagt es genauer („Kapitel 1 bis 6“, „Hauptquelle“), eine Zeile, höchstens 200 Zeichen.
- **Rechnen** (`fachformat::lernmittel(vault, fach)`): je Datei die letzte Zeile, in der Reihenfolge, in der die Dateien zuerst kamen. Eine Liste in einer Datei gibt es nicht, damit Entscheidungen von zwei Geräten sich beim Sync nie überschreiben.
- **Schreiben** (`fachformat::entscheiden(vault, lernmittel, quelle?)`): Dieselbe Entscheidung mit demselben Text noch einmal schreibt nichts; ein unbekanntes Fach und ein zu langer Text werden abgelehnt. Ob es die Datei gibt, prüft der Kern nicht: Datei-Vaults liegen nicht auf jedem Gerät.
- Eine Zeile wieder entfernen gibt es nicht; „nicht“ ist die Entscheidung dafür.
- **Liste im Reiter „Prüfung“** (S5, `fachformat::lernmittel_liste(vault, fach, heute)`): Blätter und Altprüfungen des Fachs (keine KI-Probeprüfungen), die Dateien, die seine Posten im geltenden Plan nennen, und alles andere, wofür es eine Entscheidung gibt; je Zeile Titel (Dateiname aus dem Datei-Vault, sonst Titel des Objekts, sonst „Datei“), Art und die letzte Entscheidung oder keine.
- **Wirkung auf Vorschläge** (F2): Tagesvorschlag und „Weiter“ (`plan::regeln`) lassen jeden Punkt weg, dessen Posten-`datei` oder `pruefung` bzw. dessen Blatt im selben Fach auf „nicht“ steht, auch bei naher Frist. Was der Nutzer selbst in „Dein Tag“ gelegt hat, bleibt.

## Zustand einer Altprüfung

Wird **nie gespeichert**, sondern aus Datei und Logs gerechnet (`fachformat::zustand(pruefung, sitzungen)`):

| Zustand | wann |
|---|---|
| `geschrieben` | eine Probeprüfung dieser Prüfung wurde abgegeben (`probe_abgabe` in `sitzungen/`) |
| `aufgespart` | sonst, wenn sie zurückgehalten ist (`unberuehrt` nicht `false`, wie bisher) |
| `zum_ueben` | sonst |

Geschrieben geht vor aufgespart: Eine aufgesparte Prüfung ist verbraucht, sobald sie geschrieben ist, auch wenn `unberuehrt` noch in der Datei steht. Aufsparen ist weiter das Feld `unberuehrt` (`altpruefung::markiere_unberuehrt`), das nur der Nutzer setzt; der Tutor schlägt es nur vor (siehe unten).

**Liste im Reiter** (F2, `fachformat::altpruefungen(vault, fach, pruefungen, heute)`): je Prüfung `PruefungKurz` mit `einschaetzung` (nur echte Prüfungen, siehe [Altprüfung](altpruefung.md)), `zustand` und `im_plan` (die Montage der Wochen des Plans, der heute gilt, mit einem Posten auf diese Prüfung; leer fehlt das Feld). Alles gerechnet: Ändert der Nutzer den Prüfer, ändert sich die Einschätzung beim nächsten Lesen.

### Aufsparen als Vorschlag (`journal/`)

```json
{"art":"aufsparen_vorschlag","fach":"01KB…","geraet":"pc","grund":"die zwei neuesten","pruefungen":["01KB…","01KB…"],"quelle":"tutor","t":"2026-12-01T20:15:00+01:00","vorschlag":"01KB…"}
{"art":"aufsparen_vorschlag_uebernommen","geraet":"pc","t":"2026-12-01T20:16:00+01:00","vorschlag":"01KB…"}
{"art":"aufsparen_vorschlag_gelassen","geraet":"pc","t":"2026-12-01T20:16:00+01:00","vorschlag":"01KB…"}
```

- **`{art:"aufsparen_vorschlag", vorschlag, fach, pruefungen, grund?, quelle?}`:** `vorschlag` ist eine eigene ULID, `pruefungen` die IDs (doppelte zählen einmal), `grund` eine Zeile mit höchstens 200 Zeichen, `quelle` wie oben. Abgelehnt: keine Prüfung genannt, unbekanntes Fach, eine Prüfung nicht aus diesem Fach, oder eine schon aufgesparte oder geschriebene. Der Vorschlag ändert keine Prüfung.
- **`{art:"aufsparen_vorschlag_uebernommen", vorschlag}`:** der Nutzer hat bestätigt. Erst dann setzt der Kern `unberuehrt: true` an jeder genannten Prüfung, die es noch gibt, und schreibt danach die Zeile; scheitert eine Datei, bleibt der Vorschlag offen und lässt sich noch einmal bestätigen. Ab dann ist die Prüfung zu, auch über die Brücke.
- **`{art:"aufsparen_vorschlag_gelassen", vorschlag}`:** der Nutzer hat ihn gelassen, nichts ändert sich.
- **Im Kern:** `fachformat::aufsparen_vorschlagen`, `aufsparen_offen` (offen heißt: noch keine der zwei Entscheid-Zeilen, älteste zuerst), `aufsparen_uebernehmen`, `aufsparen_lassen`. Ein entschiedener Vorschlag lässt sich nicht noch einmal entscheiden. Das Werkzeug für Tutor und Brücke baut T2. Eine KI-Probeprüfung hat dieselben Zustände; „noch nicht geprüft“ bleibt `ki` (siehe [KI-Probeprüfungen](ki-probe.md)). Einschätzung (Prüfer, Alter, wie wichtig) und Platz im Plan werden ebenfalls gerechnet (F2, K1).

## Karte verbessern (`reviews/`)

Beim Lernen sagt der Nutzer an einer Karte, was daran schlecht ist; diese Karten sammeln sich unter „zum Verbessern“. „Alle verbessern“ lässt den Tutor neue Fassungen vorschlagen, er übernimmt je Karte oder lässt sie (Testpunkt 25). Anders als „Karte ist schlecht“ ([Karten](karten.md#karte-ist-schlecht-085)) bleibt die Karte dabei im Lernen.

```json
{"art":"karte_verbessern","geraet":"pc","grund":"Frage ist zu lang, ich weiß nicht, was gefragt ist","karte":"01KB…","sitzung":"01KB…","t":"2026-12-02T18:00:00+01:00"}
{"art":"karte_verbessert","geraet":"pc","karte":"01KB…","t":"2026-12-03T19:00:00+01:00","uebernommen":true}
```

- **`{art:"karte_verbessern", karte, grund, sitzung?}`:** markiert. `karte` wie in `review`, `grund` sein Satz (Pflicht, eine Zeile, höchstens 200 Zeichen). Noch einmal markieren ersetzt den Satz.
- **`{art:"karte_verbessert", karte, uebernommen}`:** die Markierung ist erledigt; `uebernommen: true` heißt, die neue Fassung steht jetzt in der Karte, `false`, er hat sie gelassen. Beides beendet die Markierung; eine Karte, die nicht markiert ist, lehnt der Kern ab.
- **Rechnen** (`fachformat::zum_verbessern(events)`): markierte Karten ohne spätere `karte_verbessert`-Zeile, älteste Markierung zuerst, mit dem letzten Satz.
- **Schreiben:** `fachformat::karte_markieren(vault, karte, grund, sitzung?)` und `fachformat::karte_verbessert(vault, karte, uebernommen)`.
- **Neue Fassung (F3):** `karten::verbessern::zum_verbessern(vault, fach, heute)` gibt die markierten Karten eines Fachs, älteste Markierung zuerst, je mit Zeile der Karten-Liste, seinem Satz und den Feldern „vorher“ samt `stand` (wie „Karten ändern“ in [Karten](karten.md#karten-ändern)). Das ist, was der Tutor für seinen Vorschlag bekommt. Vorschläge werden nicht gespeichert. `karten::bearbeiten::pruefen(vault, karte, stand, felder)` prüft einen Vorschlag, ohne zu schreiben. `karten::verbessern::uebernehmen(vault, karte, stand, felder, heute)` lehnt eine nicht markierte Karte ab, schreibt sonst die Fassung genau wie der Editor (atomar, gleiche ID und Datei, FSRS-Stand bleibt, nichts überschreibt eine inzwischen geänderte Datei) und erst danach `karte_verbessert` mit `uebernommen: true`. Lassen ist `karte_verbessert` mit `false`. **„Alle verbessern“ (S5):** `karten::verbessern::auftrag(liste)` schreibt dem Tutor die änderbaren markierten Karten mit Satz und Feldern und verlangt ein JSON-Array `[{karte, felder}]`; `karten::verbessern::vorschlaege_lesen(vault, liste, antwort)` liest das Array aus seiner Antwort, behält nur markierte, änderbare Karten und ihre Felder und prüft jede Fassung mit `bearbeiten::pruefen` (Fehler je Karte in `fehler`). Gespeichert wird erst beim Klick auf „Übernehmen“. Was der Editor nicht ändern kann, kann auch der Vorschlag nicht: Knoten aus einem Import, Paare und Varianten haben `gesperrt` und lassen sich nur lassen. Eine importierte Kartendatei bekommt wie beim Editor `bearbeitet: true`, damit der Import die neue Fassung stehen lässt.

## Prüfen

`lern pruefe <vault>` prüft dazu (`fachformat::pruefe`): `zweck` an Lektionen und Teilaufgaben, `taschenrechner` und `form` an jedem Fach (Fehler), und die Zeilen `lernmittel`, `angabe_geaendert`, `karte_verbessern`, `karte_verbessert`, `aufsparen_vorschlag`, `aufsparen_vorschlag_uebernommen` und `aufsparen_vorschlag_gelassen`, die ihr Leser überspringen würde (Warnung). Dieselben Regeln für `taschenrechner` und `form` gelten beim Schreiben über App und Brücke (`felder::fach_pruefen`).

## Migration

Keine nötig: Alles ist neu und additiv (zwei Felder am Fach, ein Feld an Lektion und Teilaufgabe, vier Log-Zeilen). Die Standardwerte von `zweck` sind so gewählt, dass bestehende Dateien bedeuten, was sie bisher bedeutet haben; `formelsammlung` behält Namen und Werte, ein Taschenrechner, der heute nur in ihrem `text` steht, bleibt dort lesbar, bis der Nutzer den Schalter setzt. Zurückgehaltene Prüfungen (`unberuehrt`) sind ohne Änderung `aufgespart`, abgegebene Probeprüfungen ohne Änderung `geschrieben`.
