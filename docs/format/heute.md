# Heute: Infofeld, Wetter, Kalender, Pausen

Additiv, keine Versionserhöhung. Was in `FORMAT.md` zu „Heute“ gehört, aber dort zu lang wäre.

## Nächstes Ziel und „Im Plan“ (abgeleitet, nie gespeichert)
`lern_core::zeitplan` rechnet beides bei jedem Aufruf aus den Dateien und Logs.

- **Nächstes Ziel** ist das Fach mit dem frühesten `datum`, das nicht vorbei ist; der Tag selbst zählt noch. Ohne Datum gibt es kein Ziel. Das Ziel führt das Prüfungsband unten rechts an, mit Zeitskala und Plan; Guthaben und Kalender stehen im Infofeld links, das Wetter in seiner Zeile unter dem Gruß.
- **Lernbeginn** ist `start` im `fach.md`. Fehlt er oder ist er unlesbar, gilt der Tag der ersten Lernsitzung (`start` mit `modus: "lern"`) einer Lektion des Fachs. Gibt es auch die nicht, zeigt die App nur die Tage bis zum Datum, ohne Zeitskala und ohne Aussage zum Plan.
- **Zeitskala:** der Anteil der Kalendertage von Lernbeginn bis Datum, die vorbei sind (0 bis 1). Liegt das Datum nicht nach dem Lernbeginn, gibt es keine.
- **Plan** (Regel der alten Lernzentrale): Ab Lernbeginn verteilt sich der Stoff gleichmäßig über die Lerntage (Montag bis Freitag 1, Samstag 0,5, Sonntag 0), bis 7 Tage vor dem Datum; startet das Fach später, bis zum Datum. **Stoff** sind die Lernpfade des Fachs: Lektionen eines Themas ohne `rolle`. Erledigt ist ein Lernpfad, wenn eine Lernsitzung bis zum Ende kam (`abgeschlossen` in `LektionKurz`, `ende{grund: fertig}`); nur angefangen (`begonnen`) zählt nicht (seit 6. 11.; vorher zählte jeder angefangene Pfad, und „Heute“ zeigte „fertig“, obwohl alles nur angefangen war). Der Balken auf „Heute“ zählt weiter die angefangenen (`begonnen`). Stufen zählen hier nicht. Ohne Lernpfade gibt es keine Aussage.
- **Ergebnis** ist nur ein Wort, nie eine Zahl: `startet` (Lernbeginn liegt vorn), `fertig` (alle Lernpfade abgeschlossen), `im_plan` (höchstens 1 Lerntag zurück, gerundet) oder `hinten`. Die App zeigt es grau.

## Start-Paket einer Stunde (abgeleitet, nie gespeichert)
`lern_core::stunde::start(vault, jetzt, fach?)` gibt dem Tutor in einem Aufruf, womit eine Stunde anfängt. Es rechnet nichts neu, sondern setzt die Antworten der zuständigen Module zusammen. Ohne `fach` gilt das Fach der nächsten Prüfung.

- `weiter`: Lektion und Schritt, die „Heute“ öffnen würde (`heute::heute`, Feld `weiter`), mit `nummer`/`schritte` für „Schritt n/m“.
- `blatt`: das Blatt mit der nächsten Abgabe, die nicht vorbei ist und an dem noch etwas offen ist (`blatt::naechstes`), mit `frist` und `offen` (offen oder nur mit Hilfe gelöst).
- `dran`: der Knopf des Fachs mit Grund (`steuerung::jetzt`); ohne Fach die erste Empfehlung aus `steuerung::lage`.
- `wege`: in dieser Reihenfolge, nur was es gibt: `{art:"weiter"}` und `{art:"blatt"}` (verweisen auf die Felder oben), `{art:"ueben", knoten:[{id, titel}]}` mit höchstens 5 Knoten der Schwächen aus `steuerung::lage`, der schwächste zuerst. Jeder Weg hat `dauer_min` (seit 12. 11., additiv), eine Schätzung nur aus eigenen Daten, sonst `null`:
  - `weiter`: offene Schritte (`schritte − nummer + 1`) mal die mittlere Zeit von einem aufgedeckten Schritt (`schritt`) zum nächsten in derselben Sitzung, über alle Geräte, aufgerundet auf ganze Minuten. Lücken über 10 Minuten (`lernzeit`, Pause) zählen nicht, Sitzungen mit `sprung` oder `modus: "bau"` auch nicht. Unter 5 gemessenen Lücken: `null`.
  - `blatt` und `ueben`: immer `null`, kein Log misst die Zeit einer Aufgabe oder eines geübten Knotens.
- `heute_gemacht` (seit 12. 11., additiv): höchstens 8 Einträge der Chronik (`gehirn::chronik`, Form `ChronikEintrag`, `docs/format/verlauf.md`), neuester zuerst, nur vom Tag von `jetzt`. Der Tag eines Ereignisses gilt in seinem eigenen Offset wie in `lernzeit`, Ereignisse nach `jetzt` zählen nicht. Dabei sind nur Lektionen, Aufgaben, Tutor-Sitzungen (ohne freies Gespräch), Karten und abgegebene Probeprüfungen; Lektionen zurückgehaltener Prüfungen und laufende Probeprüfungen fehlen.
- `pruefung`: das nächste Ziel wie im Prüfungsband (`zeitplan::naechstes_ziel`), mit `datum` und `tage_bis`.
- `hinweise`: kurze Sätze. „Lange nicht da“, wenn die letzte Lernsitzung nach der Regel von `Frische` verblasst ist (ab 28 Tagen), sonst ab 2 Tagen „mit etwas Bekanntem anfangen“ (die Regel des sicheren Einstiegs).

**Zurückgehalten bleibt draußen.** Lektionen und Blätter zurückgehaltener Prüfungen lassen schon die Quellen weg. Führt der Knopf zur Probeprüfung einer zurückgehaltenen Prüfung, fällt `dran` weg, und statt Titel und ID steht nur der Hinweis, dass eine Probeprüfung ansteht und in der App startet.

**Lektionen zurückgehaltener Prüfungen** (seit 12. 11.): `lernen::lektionen` liefert sie mit `verdeckt: true` und leerem `titel`, für App und Ablage gleich. Die MCP-Brücke und die Tutor-Sicht lassen sie wie bisher ganz weg.

**Knapp:** Für den Beispiel-Vault ist das JSON unter 1500 Zeichen (Test), damit es ganz in einen Prompt passt.

## Ablage: Dinge mit Stand (abgeleitet, nie gespeichert)
`lern_core::ablage::regal(vault, fach, thema?, jetzt)` gibt für ein Thema, oder ohne `thema` für das ganze Fach, die vier festen Fächer `lernpfade`, `tafeln`, `applets`, `unterlagen`, jedes immer da, auch leer. Ein Ding (`Ding`) hat `art` (`lektion`, `tafel`, `applet`, `leseplan`, `blatt`, `pruefung`), `ziel` (ID oder Schlüssel), `titel`, `stand`, `verdeckt`, `kaputt`, `link`, bei Lektionen `rolle` und `dauer_min`, bei Tafeln `datum`, bei Plan und Blatt `teile` (`nr`, `titel`, `stand`, `link`, `seiten`, `verdeckt`). Tauri-Befehl `ablage_regal`.

`stand` hat für jede Art dieselben Wörter (`DingStand`, schlechtestes zuerst): `nicht_vorbereitet`, `offen`, `erklaert`, `geuebt`, `sitzt` wie ein Abschnitt (`leseplan::stand`), dazu `laeuft` (angefangen, nicht durch) und für Aufgaben `mit_hilfe` und `gerechnet`. `null` heißt: Der Kern weiß dazu noch nichts (Tafeln, Applets, Altprüfungen).
- **Lektion:** unberührt `offen`, angefangen `laeuft`, abgeschlossen der Stand ihrer Knoten nach der Regel der Abschnitte, mindestens `erklaert`.
- **Abschnitt:** sein Status aus `leseplan::stand`, nicht der Haken. Der Plan als Ding: haben alle gezeigten Abschnitte denselben Stand, dieser, sonst `laeuft`. Im ganzen Fach steht der Plan ohne Teile, im Thema mit dessen Abschnitten.
- **Aufgabe eines Blatts:** `offen`, `mit_hilfe` oder `gerechnet` (allein). Das Blatt: alles offen `offen`, alles gelöst `gerechnet` (mit Hilfe bei einer: `mit_hilfe`), sonst `laeuft`. Eine Aufgabe nennt ihr Thema erst nach der ersten Antwort, vorher steht sie nur im ganzen Fach.
- **Zurückgehalten:** Eine Lektion einer zurückgehaltenen Prüfung hat `verdeckt: true` und leeren `titel`; die Prüfung selbst steht im ganzen Fach mit Namen, `verdeckt: true` und ohne `link`. Abschnitte auf ihrem PDF sind `verdeckt` und ohne `link`.

## Abgaben
Hat ein [Blatt](uebungsblatt.md) in den nächsten drei Tagen eine Abgabe und ist noch nicht alles allein gelöst, steht eine ruhige Zeile über „Üben · …“. Ein Klick öffnet das Blatt im Fach. Ohne solche Abgabe steht dort nichts.

## Weiterlesen
Hat ein Fach einen [Leseplan](leseplan.md) mit offenen Abschnitten, steht unter den Abgaben eine Zeile mit dem nächsten Abschnitt, „Weiterlesen“ und „Gelesen“. Ohne Plan oder wenn alles gelesen ist, steht dort nichts.

## API-Guthaben
Der Stand aus `ausgaben/` und `ki.json` wie beim Tutor (siehe „KI-Budget“ in `FORMAT.md`). Die Zeile fehlt, solange weder ein Schlüssel hinterlegt ist noch etwas ausgegeben wurde.

## Wetter und Kalender (`.lern/`, nur auf diesem Gerät)
Beides ist aus, bis der Nutzer es unter Einstellungen › Lernen einträgt. Alles dazu liegt in `.lern/` und gehört damit weder in Git noch in ein Backup; die MCP-Brücke kommt dort nicht hin. Ohne Einstellung geht keine Anfrage hinaus.

- `.lern/heute.json`: `{"wetter": {"name", "breite", "laenge"}, "kalender": {"adresse": "https://…"} | {"datei": "C:/…"}}`, beides optional, unbekannte Schlüssel bleiben. Unlesbar heißt: aus. Der Ort wird nur beim Speichern einmal über die Geocoding-Suche von Open-Meteo aufgelöst.
- `.lern/heute-stand.json`: letzte Wetter-Antwort und Zeitpunkte der Abrufe und Versuche. Zur Wetter-Antwort gehört `stunden` (`[{zeit, grad}]`, `zeit` mit Versatz); ältere Dateien ohne dieses Feld bleiben gültig.
- `.lern/heute-kalender.ics`: die letzte gültige Kopie des Kalenders. Die Termine des Tages werden bei jedem Aufruf daraus berechnet, deshalb stimmen sie auch ohne Netz am nächsten Tag noch. Wer den Kalender entfernt oder ändert, löscht die Kopie mit.

**Die Kalender-Adresse ist ein Geheimnis.** Sie kann ein Token enthalten. Sie steht nur in `.lern/heute.json`. Die Oberfläche bekommt sie nie zurück, sie erfährt nur, ob es eine Adresse oder eine Datei ist; Fehlermeldungen und `Debug`-Ausgaben nennen sie nicht. Es gibt nur `https` (`webcal` wird zu `https`), keine Weiterleitung weg von `https` und keinen `Referer`.

**Abruf:** Der Kern rechnet nur, was fällig ist; die Hülle holt es im Hintergrund, nachdem „Heute“ den letzten Stand schon aus den lokalen Dateien gezeigt hat. Wetter gilt 30 Minuten, ein Kalender 60, eine Datei wird jedes Mal gelesen. Nach einem Fehlschlag wartet der nächste Versuch 10 Minuten. Eine Antwort, die kein Kalender ist (etwa eine Anmeldeseite), ersetzt die Kopie nicht. Antworten sind auf 5 MiB begrenzt. Fehler zeigen nichts an: Das Feld bleibt leer oder nennt den alten Stand. Wetter älter als ein Kalendertag wird nicht mehr gezeigt, ein Kalender schon.

**Kalender lesen** (`lern_core::kalender`): `VEVENT` mit `DTSTART`, `DTEND` oder `DURATION`, `RRULE` (täglich, wöchentlich, monatlich, jährlich, mit `INTERVAL`, `COUNT`, `UNTIL`, `BYDAY`, `BYMONTHDAY`, `BYMONTH`), `EXDATE`, `RECURRENCE-ID` und `STATUS:CANCELLED`. Zeiten mit `TZID` gelten als Ortszeit, UTC wird umgerechnet. `RDATE` und stündliche Regeln gibt es nicht; ein kaputter Eintrag wird übersprungen.

## Himmel und Wetterlage
Hinter „Heute“ steht ein Himmel über Wien, eine flache Illustration in Farbebenen (`app/src/heute-himmel/`). Er bleibt auch im hellen Design dunkel, weil er nur einen Look hat.

**Wetterlage** (`art` in `Wetter`, abgeleitet, nie gespeichert): `lern_core::aussen` bildet den WMO-Code von Open-Meteo ab.

| `art` | Codes |
|---|---|
| `klar` | 0, 1 |
| `wolken` | 2, 3 und jeder unbekannte Code |
| `nebel` | 45, 48 |
| `regen` | 51 bis 67, 80 bis 82, 95 bis 99 (auch Gewitter und gefrierender Regen) |
| `schnee` | 71 bis 77, 85, 86 |

**Stunden** (`stunden` in `Wetter`): die nächste volle Stunde und zwei weitere im Abstand von je drei Stunden, bei jedem Aufruf aus der gespeicherten Antwort berechnet und in der Uhrzeit des Geräts angegeben. Die Antwort reicht zwei Tage. Fehlen Stunden, stehen weniger da, nie erfundene.

**Ohne Ort** gibt es kein Wetter und keine Anfrage; der Himmel zeigt dann einen Tag mit einigen Wolken. „Heute“ fragt einmal mit einem leeren Eingabefeld nach dem Ort; einen festen Standardort gibt es im Code nicht. Erst „Speichern“ schickt den getippten Ort hinaus, danach gilt der gespeicherte Ort. „Nicht jetzt“ merkt sich das Gerät (`lern.ortFrage` im Speicher der Oberfläche, nicht im Vault), ebenso, dass schon ein Ort gesetzt war. Andere Orte gehen über Einstellungen › Lernen.

**Bild:** Tageszeit aus der Uhr, Lage aus `art`. WebGL rechnet das Bild einmal, danach schieben nur noch CSS-Animationen fertige Ebenen (Wolken, Regen, Schnee, Nebel, Riesenrad). Neu gerechnet wird nur bei Wetterwechsel, nach einer Größenänderung und alle 4 Minuten für den Sonnenstand. Weil „Heute“ lange offen bleiben kann, fragt die Seite alle 10 Minuten, was fällig ist; ob etwas hinausgeht, entscheiden die Regeln unter „Abruf“.

Die Einstellung „Animationen“ auf Dezent oder Aus und `prefers-reduced-motion` zeigen ein Standbild. Ist das Fenster verdeckt oder der Fokus-Modus an, steht alles an seinem Platz, und es wird nichts gerechnet. Ohne WebGL bleibt ein ruhiger Verlauf in den Farben der Tageszeit.

In Entwicklungs-Builds zeigt `#himmel=<art>,<stunde>` in der Adresse jede Lage und Tageszeit (etwa `#himmel=regen,21`). In Release-Builds wirkt das nicht.

## Pausen (`lernzeit.json`)
Zusätzliche Schlüssel neben `tagesgrenze_min`: `pomodoro_an` (Pausen aktiv, boolesch, Standard `true`), `pomodoro_arbeit_min` (Minuten echter Lernzeit bis zur Pause, 1 bis 240, Standard 25; ein alter Wert 0 wird als `pomodoro_an: false` gelesen) und `pomodoro_pause_min` (Länge der Pause, 1 bis 60, Standard 5). Fehlt ein Wert oder ist er ungültig, gilt der Standard.

Die Uhr selbst ist kein Lerndatum. Sie lebt nur im Fenster, zählt ungesehen und läuft nur, solange eine Lektion, eine Runde Karten oder eine Tutor-Sitzung läuft, das Fenster den Fokus hat und die letzte Regung höchstens 10 Minuten her ist (wie `PAUSE_AB_MIN` der Lernzeit). In der Probeprüfung läuft sie nicht. Wer eine Pause lang nicht lernt, hat sie gehabt: Die Arbeitszeit beginnt von vorn.

**Ereignis in `sitzungen/`:** `{art:"lernpause", von, bis}`, eine Zeile, wenn eine Pause endet, durch die Zeit oder durch Überspringen. Es hat keine `sitzung`, weil es für alle offenen gilt. Die Lernzeit zieht diese Spanne von den Abständen ab, bevor sie sie auf 10 Minuten kappt; sonst zählte die Pause in einer offenen Lektion als Lernzeit. Stürzt die App in der Pause ab, fehlt die Zeile, und bis zu 10 Minuten zählen mit.

## Lernzeit je Wochentag (`lernzeit.json`, 0.8.5)
Format aus 0.8.5, G1 (Lesen: `lernzeit::grenze_je_tag`), gerechnet ab K2 (`lernzeit::tagesgrenze_am`, `lernzeit_heute`; `tagesgrenze` bleibt die eine Grenze der Einstellungen), eingestellt in A1. der Nutzer stellt einmal je Wochentag ein, wie viel Zeit er hat; danach richten sich Karten und Wiederholungen, ab 0.8.7 auch der Wochenplan. Additiv, keine Versionserhöhung.

```json
{
  "tagesgrenze_je_tag": {
    "di": 90,
    "mo": 30,
    "sa": 0
  },
  "tagesgrenze_min": 60
}
```

- **Schlüssel** `tagesgrenze_je_tag`: ein Objekt mit den Wochentagen `mo`, `di`, `mi`, `do`, `fr`, `sa`, `so`, je ganze Minuten von 0 bis 1440. `0` heißt: an diesem Tag ist keine Lernzeit eingeplant; die Grenze ist dann gleich erreicht, blockiert wird wie bei jeder Grenze nichts.
- **Welche Grenze heute gilt:** der Wert des heutigen Wochentags, im Versatz von `jetzt` (der Uhr des Geräts). Fehlt er oder ist er ungültig (Text, Bruch, negativ, über 1440, unbekannter Schlüssel), gilt `tagesgrenze_min` wie bisher, ohne sie keine Grenze. Ist `tagesgrenze_je_tag` kein Objekt oder die Datei unlesbar, gilt das für alle Tage. Ein Vault ohne den Schlüssel verhält sich also genau wie vorher.
- **Setzen** (K2, `lernzeit::setze_grenze_je_tag`): je Wochentag einzeln, ein Tag ohne Wert wird aus dem Objekt entfernt, ein leeres Objekt fällt weg. Andere Schlüssel einer lesbaren Datei bleiben, eine unlesbare wird ersetzt, wie bei `tagesgrenze_min` (`docs/FORMAT.md`, „Tagesobergrenze“).
- **Ziel-Behaltensraten** der drei Wichtigkeiten (`behaltensrate_muss`, `behaltensrate_behalten`, `behaltensrate_nicht_vergessen`) stehen in derselben Datei, siehe [Lernstand](lernstand.md#wichtigkeit-die-drei-stufen).

## Lerntag und Tagwechsel nach 4 Uhr (0.8.7)
Format aus 0.8.7, G1 (`heute::lerntag`, `heute::TAGWECHSEL_STUNDE`), gerechnet ab K1 bis K3. Der neue Tag beginnt beim ersten Öffnen nach 4 Uhr früh, ohne eingestellte Uhrzeit. Nichts davon wird gespeichert, auch nicht, wann die App geöffnet wurde.

- **Lerntag** eines Zeitpunkts ist das Kalenderdatum 4 Stunden davor, im Versatz des Zeitpunkts selbst: `2026-11-27T01:30+01:00` gehört zum 26. 11., `2026-11-27T04:00+01:00` zum 27. 11. Für `jetzt` gilt die Uhr des Geräts, für ein Ereignis aus dem Log sein eigenes `t` (wie in `lernzeit`).
- **Tagwechsel:** Wer nach Mitternacht noch lernt, ist noch im alten Tag. Der neue Lerntag beginnt, sobald die App nach 4 Uhr fragt, also beim ersten Öffnen am Morgen. Bleibt das Fenster über Nacht offen, wechselt Home beim nächsten Aufruf nach 4 Uhr.
- **Wo er gilt:** für alles, was 0.8.7 „heute“ nennt: Home, Checkout, Startfrage, die Tage des Wochenplans. Was schon nach Mitternacht zählt (Tagesgrenze der Lernzeit, neue Karten pro Tag, Mindestabstand der Stufen), bleibt dabei.
- **In `heute::heute` (K2):** `lerntag` ist der Lerntag von `jetzt`; `tage_seit_letzter_lernsitzung` zählt Lerntage (vorher Kalendertage im Versatz von `jetzt`), also auch den sicheren Einstieg ab 2 Tagen.

## Home kennt Whiteboards und To-dos (0.8.7, K2)
Zusätzliche Felder von `heute::heute`, abgeleitet, nie gespeichert:
- `whiteboard`: das zuletzt benutzte Whiteboard (`bretter::whiteboards::liste`, Form `Whiteboard`: `id`, `titel`, `cortex`, `zuletzt`), aber nur, wenn sein letztes `wb_…`-Ereignis jünger ist als die letzte Lernsitzung einer Lektion und als eine Fortsetzungsmarke mit Lektion. Dann geht es dort weiter, nicht bei `weiter`. Sonst `null`. `weiter` bleibt davon unberührt.
- `todos`: die offenen [To-dos](todos.md) in der Reihenfolge von Home.

## Checkout am Abend (`journal/`, 0.8.7)
Format aus 0.8.7, G1 (`heute::ART_CHECKOUT`), geschrieben und gerechnet ab K3, gezeigt ab A3. „Schluss für heute“ zeigt, was dazukam, fragt in einem Satz „Was war verwirrend?“, passt den Plan an und zeigt, was morgen dran ist. Additiv, keine Versionserhöhung.

```json
{"art":"checkout","geraet":"pc","satz":"Warum die Phase bei der Reflexion springt.","t":"2026-11-26T21:40:00+01:00"}
```

- **`{art:"checkout", satz?}`:** eine Zeile je „Schluss für heute“. `satz` ist die Antwort auf „Was war verwirrend?“, getrimmt, höchstens 500 Zeichen (`heute::MAX_SATZ_ZEICHEN`); längere werden abgelehnt, nicht gekürzt. Bei „Nichts“ oder leerer Antwort fehlt `satz`. Was dazukam und was morgen dran ist, steht nicht im Log, es wird aus den Logs gerechnet. Die Fortsetzungsmarke (`fortsetzung`) bleibt davon getrennt.
- **Ruhe bis morgen:** Gibt es einen Checkout im Lerntag von `jetzt`, zeigt die App bis zum nächsten Lerntag nichts Fälliges mehr (keine fälligen Karten, keine Schritte des Tages). Lernen bleibt möglich, es wird nur nichts angeboten.
- **Startfrage:** Der Satz des jüngsten Checkouts eines früheren Lerntags ist die Startfrage des Tutors. Fehlt dort `satz`, gibt es keine; ein älterer Satz rückt nicht nach. Ein ausgelassener Tag ändert daran nichts.
- **Mehrere Checkouts** an einem Lerntag: Der jüngste zählt für die Startfrage, jeder für die Ruhe.
- **Ab 0.8.20** schreibt der Check-out `tag`, `notiz`, `geschafft` und `morgen` statt `satz`, siehe [Check-in und Check-out](checkin.md). Diese Zeilen bleiben lesbar.
- **Im Kern (K3):** `heute::abend_vorschau(vault, jetzt)` rechnet `dazugekommen` (nur Geschafftes des Lerntags: `anfaenge_allein`, `durchgerechnet_allein`, `karten`, `themen_neu`, `lektionen_fertig`) (bis 0.8.19 dazu den gerechneten `plan` samt `morgen`, entfallen mit 0.8.20, T1); `heute::abend_abschliessen(vault, jetzt, satz?)` schreibt die Zeile und gibt dasselbe zurück. `heute::heute` liefert `ruhe` und `startfrage`.

## Änderungen am Wochenplan (`journal/`, 0.8.7)
**Entfallen mit 0.8.20, T1:** Niemand schreibt oder liest diese Zeilen mehr; sie bleiben im Log liegen. Zur Geschichte: Format aus 0.8.7, G1, gerechnet ab K1, geschrieben über den Tutor ab T1. Der Plan selbst wird jeden Abend aus Gehirn, Stufen, Prüfungsdatum und Lernzeit neu gerechnet und nie gespeichert; gespeichert wird nur, was der Nutzer selbst ändert. Additiv, keine Versionserhöhung.

```json
{"art":"plan_tag","geraet":"pc","minuten":0,"quelle":"tutor","t":"2026-11-24T19:05:00+01:00","tag":"2026-11-26"}
{"art":"plan_tag","geraet":"pc","minuten":90,"quelle":"tutor","t":"2026-11-24T19:05:00+01:00","tag":"2026-11-27"}
```

- **`{art:"plan_tag", tag, minuten, quelle?}`:** Für den Lerntag `tag` (`JJJJ-MM-TT`) rechnet der Plan mit `minuten` statt mit der Lernzeit des Wochentags (`tagesgrenze_je_tag`, sonst `tagesgrenze_min`). Ganze Minuten von 0 bis 1440; `0` heißt: an diesem Tag nichts. `minuten: null` nimmt die Änderung zurück. `quelle: "tutor"` wie bei den [To-dos](todos.md).
- **Einen Tag verschieben** sind zwei Zeilen mit demselben `t`: der alte Tag bekommt weniger (meist 0), der neue mehr. Danach verteilt der Plan den Rest neu, wie jeden Abend.
- **Ab 0.8.20** gilt der geschriebene [Plan](plan.md); der gerechnete fällt mit T1 weg. Zeilen `plan_tag` bleiben im Log liegen und werden nie umgeschrieben.
- **Welche gilt:** je `tag` die jüngste Zeile. Zeilen mit ungültigem `tag` oder `minuten` werden übersprungen. Tage vor dem heutigen Lerntag zählen nicht mehr.
- **Die Regeln des Plans bleiben:** Er deckelt die Last je Tag und schiebt nichts auf den Vortag der Prüfung, auch wenn dieser Tag Minuten bekommt.

## Wochenplan (abgeleitet, nie gespeichert, 0.8.7)
**Entfallen mit 0.8.20, T1** (an seine Stelle tritt der geschriebene [Plan](plan.md)). Zur Geschichte: `zeitplan::wochenplan(vault, jetzt, ab)` rechnete bei jedem Aufruf, was an welchem Lerntag bis zur Prüfung dran ist (K1). `ab` ist der erste Tag des Plans, frühestens der Lerntag von `jetzt`; der Checkout am Abend gibt den nächsten Lerntag, dann verteilt der Plan den Rest ab morgen neu. Ein ausgelassener Tag ändert nichts an den Regeln: Der Plan rechnet einfach ab dem neuen Tag, ohne Berg und ohne ein Wort über Rückstand.

- **Fächer:** jedes Fach mit Prüfungsdatum ab `ab`, ohne Gebiete. Ohne solches Fach ist der Plan leer. Die Tage reichen von `ab` bis zur letzten Prüfung.
- **Was ein Thema braucht** (`gehirn::handlung::thema_handlung`, aus den Whiteboard-Belegen wie beim Ring „bereit“): nie gesehen `erklaeren` (30 Minuten), gesehen, aber Anfang und Durchrechnen nicht beide allein `ueben` (20), sonst nichts bis zur Schlusswiederholung. Die Minuten sind feste Größen, keine Messung.
- **Lernphase und Schlusswiederholung:** Erklären und Üben liegen vor `wiederholung_ab` (7 Tage vor dem Datum). Liegt der Plan schon in dieser Woche, bis 3 Tage vor dem Datum (`SCHONFRIST_TAGE`). Jedes Thema auf `muss` oder `behalten` bekommt in der letzten Woche einmal `wiederholen` (15). `nicht_vergessen` bekommt keine.
- **Reihenfolge:** zuerst die früheste Frist, dann `muss` vor `behalten` vor `nicht_vergessen`, angefangene Themen vor neuen, dann die Reihenfolge des Fachs. Jeder Schritt kommt auf den ersten Tag seines Fensters mit Platz.
- **Last je Tag:** die Minuten des Tags (`plan_tag`, sonst die Lernzeit des Wochentags, sonst `tagesgrenze_min`, sonst 60 mit Hinweis), höchstens 240 (`MAX_LAST_MIN`). Ein Schritt passt nur ganz hinein. Was vor der Prüfung keinen Platz findet, zählt `passt_nicht` im Fach; es wird nie auf einen Tag gehäuft.
- **Ruhe:** Am Tag vor einer Prüfung und am Prüfungstag plant er nichts (`ruhe: true`, `minuten: 0`), auch wenn dieser Tag über `plan_tag` Minuten bekommt.
- **Wenig Belege:** Hat weniger als die Hälfte der Themen eines Fachs einen Whiteboard-Beleg, ist `wenig_belege` gesetzt, und `hinweise` sagt „<Fach>: noch zu wenig gesehen, der Plan ist grob.“
- **Ändern** (für den Tutor, T1): `zeitplan::tag_aendern(vault, jetzt, tag, minuten?, vom_tutor)` schreibt eine Zeile `plan_tag`, `zeitplan::tag_verschieben(vault, jetzt, von, nach, vom_tutor)` zwei mit demselben `t` (`von` bekommt 0, `nach` seine Minuten plus die von `von`, höchstens 1440). Vergangene Tage, mehr als 1440 Minuten und derselbe Tag werden abgelehnt.
