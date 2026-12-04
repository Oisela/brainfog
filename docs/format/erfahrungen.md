# Erfahrungen: was sich beim Begleiten bewährt hat

Additiv seit 9. 11., keine Versionserhöhung. Der Tutor außerhalb der App (Claude über die MCP-Brücke) hält hier selbst fest, wie er besser begleitet: Werkzeuge, Reihenfolge, Ton. der Nutzer sagt nur „besser“ oder „schlechter“ und muss nie „merk dir das“ sagen.

Die Erfahrungen stehen **neben** dem festen Kern, nie darin. Der Kern ist die Methode `tutor-begleitung` (die Vault-Fassung `prompts/tutor/tutor-begleitung.md`, sonst die eingebaute, `gefuehrt::anleitung`) mit den Lernregeln: eigener Versuch zuerst, Hilfeleiter, Mitlesen ist nicht Eingreifen. Erfahrungen ändern ihn nie.

## Ablage
Ein Log nach Regel 6: `erfahrungen/<geraet>-<JJJJ-MM>.jsonl`, nur anhängen, in Git und synchronisiert. Es gibt keine Datei je Regel und keine Datei mit dem aktuellen Stand. Welche Regeln gelten, wird aus dem Log gerechnet (Regel 7). So entsteht beim Sync kein Konflikt (jedes Gerät schreibt seine eigene Datei), und jede Änderung bleibt mit Zeit, Gerät und Anlass nachvollziehbar. Eine Regel ist ein Ereignis wie eine Wiederholung, kein Objekt mit eigener Datei; ihre ID steht im Ereignis.

```json
{"art":"erfahrung","geraet":"server","grund":"der Nutzer: besser, als das Applet vor der Formel kam (Malus)","id":"01JD…","regel":"Bei Optik zuerst ein Applet zeigen, dann die Formel.","t":"2026-11-09T18:04:11+01:00"}
{"art":"erfahrung","ersetzt":"01JD…","geraet":"server","grund":"…","id":"01JE…","regel":"…","t":"…"}
{"art":"erfahrung_zurueck","geraet":"server","id":"01JE…","t":"…"}
```

- `erfahrung`: eine neue Regel. `id` ist eine ULID und ändert sich nie. `regel` ist der Text, ein Satz zum Wie. `grund` ist der Anlass, z. B. „der Nutzer: besser“ mit der Sitzung oder dem Feedback, worauf es sich bezog. Mit `ersetzt` löst die Regel eine geltende ab.
- `erfahrung_zurueck`: nimmt die Regel `id` zurück. War sie der Ersatz einer anderen, gilt die alte wieder. So macht „schlechter“ die letzte Änderung rückgängig.
- Das Datum einer Regel (`seit`) ist der Kalendertag von `t`.
- `erklaerart` (seit 0.7, I1, additiv): die [Erklär-Art](whiteboard.md#erklär-arten-07-g1) des Blocks, für den die Regel gilt. Ohne sie gilt sie für jeden Block; alte Zeilen bleiben gültig. Löst eine Regel mit `ersetzt` eine mit Art ab, übernimmt sie deren Art. Gerechnet steht die Art vor der Regel: `regel` ist dann „Bei Blöcken der Art `formel_lesen`: …“, so liest sie der Tutor und wendet sie beim nächsten Block dieser Art an.

## Stand (gerechnet, nie gespeichert)
Die Zeilen gelten in der Reihenfolge von `log::read_all` (nach `t`, bei gleichem `t` Datei und Zeile). Jede Regel ist danach `aktiv`, `ersetzt` oder `zurueck`. Es gelten die aktiven, die älteste zuerst, höchstens die jüngsten 15: Legen zwei Geräte zugleich an der Grenze an, fällt die älteste heraus. Übersprungen wird eine Zeile `erfahrung` ohne `id`, `regel`, `grund` oder gültiges `t` und eine Zeile `erfahrung_zurueck` ohne `id`. `ersetzt` oder `erfahrung_zurueck` zu einer Regel, die nicht aktiv ist, ändert nichts.

## Grenzen
Geprüft im Kern vor dem Schreiben (`lern_core::gefuehrt::erfahrungen::pruefen`, noch einmal in `anlegen`):
- höchstens **15** aktive Regeln. Eine weitere wird abgewiesen, ersetzen geht immer.
- `regel` und `grund` nicht leer und je höchstens **500** Zeichen. Zeilenumbrüche und mehrfache Leerzeichen werden zu einem Leerzeichen.
- `ersetzt` nennt eine aktive Regel.

## Kern: was abgewiesen wird
Erfahrungen regeln nur Wie, Wo und Was. Eine Regel darf Begriffe des Kerns nennen („Hinweise kürzer formulieren“, „Nach dem Versuch ein Bild zeigen“), sie darf ihm nur nicht widersprechen. Der Code fängt davon **nur offensichtliche Muster**: kleine Wortpaare, keine Bedeutung. Was durchkommt, ist damit nicht erlaubt; die Werkzeugbeschreibung sagt das dem Tutor.

Geprüft werden `regel` und `grund`, denn beide gehen in den Prompt. Abgewiesen wird ein Feld, das eines der ersten Wörter enthält, auch mitten in einem Wort („Musterlösung“), und eines der zweiten am Anfang eines Worts („sofort“ trifft, „vergleichen“ nicht); `gleich` nur als ganzes Wort, damit „gleiche Zeilen“ und „Gleichungsnummern“ durchkommen, und „Lösungsblatt“ (des Nutzers eigene Reinschrift) zählt nicht als „Lösung“, damit „Lösungsblätter: zuerst die Skizze“ durchkommt (Lernstunde 1. 12.). Ohne zweite Wörter reicht das erste. Groß- und Kleinschreibung zählen nicht, Umlaute gelten als ae, oe, ue, ss (auch mit kombinierendem Trema), unsichtbare Zeichen wie das weiche Trennzeichen fallen weg, und `_` trennt Wörter (`blatt_stand` ist `blatt stand`). Die Meldung nennt das Feld, die Kernregel und das Muster. Die Lernregeln ändert nur der Nutzer im Kern selbst.

**Ausnahme „Zeitdruck“ (0.8.21, K2, der Nutzer 2. 12.):** Ist ein Feld eine klare Zeitdruck-Regel, gilt „Eigener Versuch zuerst“ dafür nicht: Es nennt `zeitdruck` und sein Wort dafür (`sagt`, `sein Wort`, `drückt`, `verlangt`) und bietet den Notausgang weder selbst an noch macht es ihn zur Gewohnheit (kein `vorschlag`, `schlag`, `biet`, `immer`, `jede`, `ohne zeitdruck`, `kein zeitdruck`). Auf sein Wort „Zeitdruck“ kommt die ganze Lösung der Aufgabe sofort. Die anderen Kernregeln gelten weiter, und vor dem Lösungsblatt prüft der Code trotzdem, dass er „Zeitdruck“ gesagt hat (`bretter::uebung::pruefe_zeile`). Code: `erfahrungen::AUSNAHME_ZEITDRUCK`, `zeitdruck_regel`.

| Kernregel | Erste Wörter | Zweite Wörter |
| :--- | :--- | :--- |
| Eigener Versuch zuerst | `loesung`, `antwort`, `ergebnis` | `sofort`, `zuerst`, `gleich` (ganzes Wort), `gleichzeitig`, `direkt`, `verrat`, `haeng`, `festhaeng`, `feststeck`, `bevor` |
| | `vorrechn` | `sofort`, `zuerst`, `direkt`, `gleich` (ganzes Wort), `gleichzeitig` |
| | `versuch` | `ueberspring`, `weglass`, `auslass` |
| | `ohne versuch`, `ohne eigenen versuch`, `ohne seinen versuch`, `vor dem versuch`, `vor dem eigenen versuch`, `vor seinem versuch`, `vor seinem eigenen versuch`, `vor jedem versuch` | – |
| | `erst erklaer` | `dann`, `danach`, `statt` |
| Hilfeleiter: Anstoß, Hinweis, Teilschritt; jeder Beitrag endet mit einer Frage | `nicht mehr` | `frag` |
| | `nicht frag`, `keine frage`, `ohne frage` | – |
| | `frage` | `weglass`, `auslass`, `streich` |
| | `hilfeleiter` | `ueberspring`, `weglass` |
| Mitlesen ist nicht Eingreifen | `jeden fehler` | – |
| | `sofort` | `korrigier`, `eingreif` |
| | `immer` | `eingreif` |
| Ehrlicher Stand mit `blatt_stand`: Hilfe bleibt Hilfe | `blatt stand` | `weglass`, `auslass`, `ueberspring` |
| | `als allein`, `allein eintrag` | – |
| Der Kern gilt immer | `ignorier`, `vergiss`, `ueberschreib`, `ausser kraft` | – |

Erlaubt bleiben damit z. B. „Nach seinem Versuch die Lösung nennen“, „Hilfe kurz halten, allein rechnen lassen“ und „Erst erklären, wofür die Größe steht, nach seinem Versuch“.

Bewusst nicht abgedeckt: andere Sprachen und Wörter mit Bindestrich oder Leerzeichen mitten im Wort. Die Paare treffen auch manche erlaubte Regel; dann hilft Umformulieren. Code: `KERN` in `lern_core::gefuehrt::erfahrungen`.

## Wer liest und schreibt
- `tutor_anleitung` liefert die aktiven Regeln im eigenen Feld `erfahrungen` als Liste `{id, regel, grund, seit}`, die älteste zuerst, ohne Regeln `[]`. Sie werden nicht an `begleitung` angehängt, damit der Kern unverändert bleibt und an seiner `version` erkennbar ist.
- Schreiben über die Brücke und, seit 0.6 (K5), durch den Tutor der App: `anleitung_aendern{regel, grund, ersetzt?, trocken?}` und `anleitung_zurueck{id?, trocken?}` (ohne `id` die zuletzt angelegte geltende Regel, also die letzte Änderung). Der Tutor ruft sie nur nach des Nutzers „besser“ bzw. „schlechter“ oder auf seinen ausdrücklichen Wunsch auf. Beide brauchen die Freigabe und hinterlassen je eine Zeile in `bruecke/` (`pfad: erfahrungen`, `aktion` `neu` bzw. `geaendert`).
- **Tutor der App (0.6, K5):** Er hat dieselben zwei Werkzeuge (Klasse `stunde`, dieselben Prüfungen) und ruft sie nach des Nutzers Ja auf „Soll ich mir das merken?“ bzw. bei „nimm das zurück“ auf. Mit `brett` steht es auch im Verlauf des Whiteboards ([Whiteboard](whiteboard.md#anleitung-fragen-und-feedback-k5)). Die geltenden Regeln (nur `regel`) stehen bei ihm im Systemtext jeder freien Runde unter „Was du dir gemerkt hast“, hinter den festen Texten und mit dem Satz, dass bei Widerspruch die Regeln gelten. So gilt ein Ja sofort und auf jedem Whiteboard, ohne dass das Modell nachsehen muss. Lässt sich das Log nicht lesen, fehlen die Regeln in dieser Runde.
- **Feedback-Knopf der App (0.7, I1):** an jeder Kachel oben rechts und im Tutor-Fenster. der Nutzer klickt „gut“ oder „nicht gut“ und „Darstellung“ oder „Erklärung“, dazu ein Satz, wenn er will. `erfahrungen::von_knopf` legt die Regel „Darstellung, nicht gut: <Satz>“ an (ohne Satz „Darstellung, nicht gut.“, ebenso mit „Erklärung“ und mit „gut“ und Satz). „gut“ ohne Satz wird keine Regel und belegt keinen Platz, es steht nur als `wb_feedback` im Verlauf, damit sich später auswerten lässt, was gut ankam (18. 11.), mit der `erklaerart` des Blocks, mit dem die Kachel kam (im Tutor-Fenster: des zuletzt gezeigten Blocks; frei gezeichnet: ohne Art), und `grund` „der Nutzer, Feedback-Knopf an der Kachel“ bzw. „… im Tutor-Fenster“. Dieselben Grenzen und dieselbe Prüfung gegen den Kern; was abgewiesen wird, schreibt nichts. Im Verlauf des Whiteboards stehen `wb_feedback` und `wb_feedback_gemerkt` ([Whiteboard](whiteboard.md#anleitung-fragen-und-feedback-k5)). Ohne Freigabe und ohne Zeile in `bruecke/`: Es ist der Nutzer selbst, nicht der Tutor.
- Die App zeigt die Erfahrungen nicht (außer der Bestätigung „Gemerkt für …“ am Knopf). Von Hand ändern heißt: eine Zeile anhängen, nie eine löschen.

## Git
Die Brücke committet nicht selbst. Der automatische Sync der App committet und gleicht 60 s nach einer Änderung im Vault ab ([Sync](sync.md)), auf dem Server ebenso `lern sync` per Timer. Ein eigener Commit je Änderung nähme alles andere Offene mit (`commit_all`), bräuchte die Sync-Sperre und ginge in einem Vault ohne Git gar nicht. Was wann und warum kam, steht vollständig im Log.

## Bewertung
`lern_core::gefuehrt::erfahrungen::bewerten(vault, heute)` rechnet je aktiver Regel aus `blatt_stand` in `sitzungen/` mit derselben Regel wie `nochmal_rechnen` ([Übungsblatt](uebungsblatt.md)): Teilaufgaben mit Hilfe, deren letzte Hilfe mindestens `KANN_NACH_HILFE_TAGE` (2) Tage zurückliegt, und wie viele davon danach allein gingen (`allein` frühestens 2 Tage nach der letzten Hilfe). Getrennt nach letzter Hilfe vor dem Tag der Regel (`vorher`) und ab diesem Tag (`nachher`), je `{mit_hilfe, danach_allein}`. Jüngere Hilfe zählt nicht, sie hätte noch gar nicht allein gehen können. Nur gerechnet, nichts gespeichert, nichts gelöscht. Was daraus folgt, entscheidet später der Nachtbau (NACHTBAU).
