# Plan, Fach pausieren und Fachfarbe (0.8.20)

Format aus 0.8.20, G1 (Typen: `lern_core::plan`, `lern_core::pause`), gelesen und geschrieben im Kern ab K1, Fortschritt ab K2, über Tutor und Brücke ab T1 und T2. Additiv, keine Versionserhöhung: Ältere Versionen kennen `plaene/` und die neuen Zeilen nicht und lassen sie liegen.

Den Plan schreibt der Nutzer mit dem Tutor oder Claude. Die App schreibt ihn nie von selbst; sie misst aus den Logs, was davon geschafft ist, und macht Vorschläge. Der gerechnete Plan aus 0.8.7 (`zeitplan::wochenplan`, `plan_tag`) ist etwas anderes und fällt mit T1 weg, siehe [Heute](heute.md), „Änderungen am Wochenplan“.

## Ort, ID und Datei

- **Ort:** `plaene/<id>-<slug>.md`, eine Datei je Plan (Grundregeln 1 und 2). Der Ordner liegt im Vault-Git und geht über den Sync.
- **Typ:** `typ: plan`, `schema: 1`, `id` (ULID), `titel`. Unbekannte Felder bleiben beim Schreiben erhalten (Grundregel 4); der Kern ersetzt nur seine eigenen Schlüssel `titel`, `wochen`, `meilensteine`, `streichen` und `hintergrund`. Auch unbekannte Felder **in** einer Woche, einem Fach der Woche, einem Posten, einem Meilenstein, einem Schritt von `streichen` und im Hintergrund bleiben stehen; sie zählen für diese Version aber nicht (ein Tippfehler wie `lerntag:` setzt also kein Kontingent), und `lern pruefe` meldet sie als Warnung.
- **Text** unter dem Frontmatter: frei, z. B. des Nutzers Notiz zum Plan. Die App zeigt ihn in der Übersicht.
- **Welcher Plan gilt:** an einem Tag der, dessen Wochen den Tag enthalten; tun das mehrere, der mit der größten ID (der jüngste, `plan::gilt_am`). Ein alter Plan bleibt liegen und wird nicht gelöscht.
- **Nie in der Datei:** was erledigt ist, wie weit eine Woche ist, wie voll sie ist. Das kommt immer aus den Logs (siehe unten).

```yaml
---
id: 01KB6X6K0M4R0B9D6N2Q3S5T7V
typ: plan
schema: 1
titel: Bis zu den Prüfungen Ende Jänner
wochen:
- ab: 2026-12-07
  titel: Diese Woche
  tage: {2026-12-09: ganz, 2026-12-10: ganz, 2026-12-11: reise, 2026-12-12: halb}
  faecher:
  - fach: 01KB6X6K0M4R0B9D6N2Q3S5T71
    lerntage: 1.5
    posten:
    - {id: 01KB6X6K0M4R0B9D6N2Q3S5T72, thema: 01KB6X6K0M4R0B9D6N2Q3S5T73}
    - {id: 01KB6X6K0M4R0B9D6N2Q3S5T74, pruefung: 01KB6X6K0M4R0B9D6N2Q3S5T75, nr: '3'}
    - {id: 01KB6X6K0M4R0B9D6N2Q3S5T76, datei: 01KB6X6K0M4R0B9D6N2Q3S5T77, seite: 12, text: Skript 4.2 lesen}
    - {id: 01KB6X6K0M4R0B9D6N2Q3S5T78, text: WSP-Text fertig schreiben}
meilensteine:
- {tag: 2026-12-23, titel: Check, bedingung: T3 Kapitel 1–5 einmal durch, T4 vier Themen einmal gerechnet}
streichen:
- {text: T4 Stufe 3, posten: [01KB6X6K0M4R0B9D6N2Q3S5T72]}
- {text: T3 B-Teile}
hintergrund:
  nicht_im_plan: [E4 (pausiert)]
  beruht_auf: [Ein Lerntag sind 5 bis 6 Stunden, ein halber 2,5 bis 3.]
  regeln: [Zuerst auf Kosten von T4.]
---
Notiz zum Plan.
```

## Felder

- **`wochen`** (Pflicht, mindestens eine): aufsteigend, jede Woche einmal.
  - **`ab`:** der Montag der Woche (`JJJJ-MM-TT`).
  - **`titel`** (optional): wie die Woche heißt („Zwischen den Jahren“). Ohne Titel nennt die App die Tage.
  - **`tage`:** Tag (`JJJJ-MM-TT`, in dieser Woche) → `ganz` (1 Lerntag), `halb` (½), `reise` (0, aber leichte Posten wie Lesen im Zug dürfen dort stehen) oder `frei` (0). Ein Tag, der fehlt, ist frei. Die Lerntage der Woche sind die Summe. Keine Uhrzeiten.
  - **`faecher`:** je Fach höchstens einmal: `fach` (ID eines Fachs), `lerntage` (Kontingent in halben Tagen, ≥ 0, Standard 0) und `posten` in der Reihenfolge, in der sie dran sind.
- **Posten:** `id` (ULID, im ganzen Plan eindeutig; über sie zählen Logs, Check-in und Check-out) und höchstens **ein** Ziel:
  - `thema` (ID eines Themas),
  - `lektion` (ID einer Aufgabe, also einer Lektion mit `rolle`),
  - `pruefung` (ID eines Blatts oder einer Altprüfung) mit `nr` (Teilaufgabe, ein String wie in der Prüfung; ohne `nr` die ganze),
  - `datei` (feste Kennung einer Datei im Datei-Vault, siehe [Dateien](dateien.md), oder seit G2 die ID einer `quelle` im Vault, wie bei der Entscheidung je Datei in [Format Fach](fach.md#womit-wir-lernen-entscheidung-je-datei-journal); nie ein Pfad) mit `seite` (ab 1, optional).
  - `text` (höchstens 200 Zeichen): ohne Ziel Pflicht (freier Posten), mit Ziel die Beschriftung. `nr` gibt es nur mit `pruefung`, `seite` nur mit `datei`.
  - Additiv seit 0.8.29: `tag` (`JJJJ-MM-TT`, optionaler geplanter Tag in derselben Woche; erscheint dadurch auch im Kalender unter `heute::fristen`), `farbe` (`'#rrggbb'` in Anführungszeichen, optionale eigene Farbe je Punkt) und `zeichen` (optionales eigenes Symbol je Punkt, einzeilig, höchstens 32 Zeichen).
- **`meilensteine`** (optional): `{tag, titel, bedingung?}`, z. B. der Check am 23. 12. Die Bedingung ist Text; ob sie erfüllt ist, rechnet K2.
- **`streichen`** (optional): die Streichreihenfolge, ein Schritt nach dem anderen: `{text, posten?}`. `text` sagt, was wegfällt („T4 Stufe 3“), `posten` nennt die Posten dazu, falls es sie im Plan gibt. Von selbst wird nichts gestrichen; der Vorschlag am Ende der Woche folgt dieser Liste.
- **`hintergrund`** (optional): was die Übersicht in Worten zeigt: `nicht_im_plan` (was bewusst nicht drin ist), `beruht_auf` (Annahmen), `regeln` (des Nutzers Regeln). Was im Plan ist (je Fach mit Tagen) und wie viele Lerntage verplant gegen vorhanden sind, wird gerechnet, nicht geschrieben.

## Erledigt: nur aus den Logs

Ob ein Posten erledigt ist (allein, mit Hilfe), rechnet der Kern aus den Logs, die es schon gibt: Stufen und Whiteboard-Belege beim Thema und bei der Aufgabe, `blatt_stand` und `wb_teilaufgabe` beim Blatt, Probeprüfungen bei der Altprüfung (Regeln: K2). Was kein Log hat (freier Text, eine PDF-Seite), hakt der Nutzer von Hand ab:

```json
{"art":"posten_erledigt","geraet":"pc","plan":"01KB6X6K0M4R0B9D6N2Q3S5T7V","posten":"01KB6X6K0M4R0B9D6N2Q3S5T78","t":"2026-12-09T17:20:00+01:00"}
```

- **`{art:"posten_erledigt", plan, posten}`** in `journal/`: von Hand abgehakt, zählt bei jeder Art von Posten als erledigt. Zweimal abhaken schreibt nichts mehr, einen Posten, den der Plan nicht hat, lehnt der Kern ab (`plan::posten_abhaken`, gelesen mit `plan::abgehakte_posten`). Zurückholen gibt es nicht.

## Notizen und Wochen-Status: nur aus den Logs (0.8.29, WP1)

- **`{art:"posten_notiz", plan, posten, text}`** in `journal/`: eigene Notiz je Punkt (höchstens 2000 Zeichen; `text: ""` leert sie). Das jüngste Ereignis je `(plan, posten)` zählt. Ändert `plaene/` nicht, sodass offene Plan-Vorschläge gültig bleiben.
- **`{art:"woche_erledigt", plan, woche}`** und **`{art:"woche_offen", plan, woche}`** in `journal/`: eine Kalenderwoche (`woche` ist der Montag `JJJJ-MM-TT`) von Hand abhaken bzw. wieder auf offen setzen. Das jüngste Ereignis je `(plan, woche)` überschreibt den gerechneten Wochen-Status (`Geschafft` bzw. `Laeuft`/`Geplant`).
- **`{art:"woche_notiz", plan, woche, text}`** in `journal/`: kurzer Satz (einzeilig, höchstens 500 Zeichen; `""` leert ihn) als Zusammenfassung oder Notiz je KW. Das jüngste Ereignis zählt.

## Plan geändert

```json
{"art":"plan_geaendert","geraet":"pc","nachher":{"id":"01KB…","titel":"…","wochen":[…]},"plan":"01KB6X6K0M4R0B9D6N2Q3S5T7V","quelle":"bruecke","t":"2026-12-01T20:10:00+01:00","vorher":{…}}
```

- **`{art:"plan_geaendert", plan, vorher?, nachher, quelle?}`** in `journal/`: jede Änderung am Plan, auch das Anlegen (dann ohne `vorher`). `vorher` und `nachher` sind der ganze Plan in derselben Form wie die Datei (Schlüssel wie oben, der Text als `text`). `quelle` ist `tutor` oder `bruecke`; fehlt sie, hat der Nutzer selbst geändert. Geschrieben wird erst nach des Nutzers Klick (siehe „Vorschlag“).
- **Im Kern:** `plan::schreiben(vault, plan, quelle)` prüft den Plan, lehnt ihn bei einem Fehler ganz ab, schreibt die Datei atomar und hängt die Zeile an. Ein unveränderter Plan schreibt nichts; ist die Datei des Plans unlesbar (etwa nach einem Sync-Konflikt), lehnt der Kern ab, statt eine zweite Datei mit derselben ID anzulegen. `plan::alle` liest alle Pläne, `plan::lesen` einen nach ID, `plan::gilt_am` den gültigen.

## Vorschlag

Tutor und Brücke schreiben nie direkt in `plaene/`, sondern hängen einen Vorschlag an `journal/`. Erst des Nutzers Klick auf „Übernehmen“ schreibt den Plan; „Lassen“ fasst `plaene/` nicht an.

```json
{"art":"plan_vorschlag","bedacht":["E4 pausiert"],"geraet":"pc","grund":"Freitag Heimfahrt","hinweis":"Alternativ Sa halb.","nachher":{…},"nachteile":["Woche voll"],"plan":"01KB6X6K0M4R0B9D6N2Q3S5T7V","quelle":"tutor","t":"2026-12-01T20:05:00+01:00","vorher":{…},"vorschlag":"01KB6X6K0M4R0B9D6N2Q3S5T79"}
{"art":"plan_vorschlag_uebernommen","geraet":"pc","plan":"01KB6X6K0M4R0B9D6N2Q3S5T7V","t":"2026-12-01T20:10:00+01:00","vorschlag":"01KB6X6K0M4R0B9D6N2Q3S5T79"}
{"art":"plan_vorschlag_gelassen","geraet":"pc","plan":"01KB6X6K0M4R0B9D6N2Q3S5T7V","t":"2026-12-01T20:10:00+01:00","vorschlag":"01KB6X6K0M4R0B9D6N2Q3S5T79"}
```

- **`{art:"plan_vorschlag", vorschlag, plan, vorher?, nachher, quelle?, grund?, bedacht?, nachteile?, hinweis?}`:** `vorschlag` ist eine eigene ULID; `vorher` (fehlt beim Anlegen) und `nachher` haben dieselbe Form wie bei `plan_geaendert`. Optional: `quelle` (`tutor` oder `bruecke`), `grund`, `hinweis` (je höchstens 500 Zeichen) sowie die Listen `bedacht` und `nachteile` (höchstens 20 Einträge zu je 500 Zeichen). Ein ungültiger Plan oder ein Vorschlag ohne Änderung wird abgelehnt.
- **`{art:"plan_vorschlag_uebernommen", vorschlag, plan}`** und **`{art:"plan_vorschlag_gelassen", vorschlag, plan}`:** der Entscheid des Lernenden.
- **Status (immer gerechnet, nie gespeichert):** `offen` (noch kein Entscheid und der Plan auf der Platte entspricht noch `vorher`), `uebernommen`, `gelassen` oder `veraltet` (kein Entscheid, aber der Plan wurde inzwischen geändert oder ist unlesbar).
- **Wer zuerst schreibt, gewinnt:** `plan::vorschlag_uebernehmen` prüft, dass der Plan auf der Platte noch genau `vorher` entspricht, schreibt über `plan::schreiben` (inkl. `plan_geaendert`) und hängt dann `plan_vorschlag_uebernommen` an. Ein veralteter Vorschlag lässt sich nicht mehr übernehmen, nur noch verwerfen (`plan::vorschlag_lassen`). Treffen nach einem Sync mehrere Entscheide für denselben Vorschlag zusammen, gewinnt ein `uebernommen` immer vor einem `gelassen`, weil `plaene/` schon geschrieben wurde; sonst gilt die Reihenfolge nach Zeit und Log.
- **Im Kern:** `plan::vorschlagen`, `plan::vorschlaege`, `plan::offene_vorschlaege`, `plan::vorschlag_lesen`, `plan::vorschlag_uebernehmen`, `plan::vorschlag_lassen` sowie die Auslastung und der Vorher/Nachher-Vergleich (`plan::wochen_auslastung`, `plan::auslastung`, `plan::vergleichen`).

## Lernreihenfolge (0.9, SZLP)

Immer gerechnet, nie gespeichert (`plan::didaktik`); am Format ändert sich nichts. Die offenen Posten einer Woche kommen Block für Block dran, für „Weiter“, den Tagesvorschlag und die Vorschau eines Vorschlags gleich:

- **Grundlagen zuerst:** Ein Posten wartet auf die offenen Posten der Woche, die lehren, was er braucht (`voraussetzungen` und `knoten` der Lektionen; ein Blatt braucht seine Themen).
- **Abwechslung:** höchstens zwei Posten eines Fachs hintereinander, solange ein anderes Fach weiterkann.
- **Wiederholung nach Neuem:** Nach einem neuen Thema kommt, wenn da, etwas zum Abrufen: ein Posten mit fälligen Karten oder Lücken oder eine Aufgabe zu genau diesem Thema. Neue Posten legt die App dafür nicht an.
- **Prüfungsnähe:** dann das Fach mit der näheren Prüfung (unter 14 Tagen, gerechnet ab Beginn der Woche).
- **Vergessen:** dann fällige Karten (FSRS) des Themas und Posten, die nur mit Hilfe gingen.
- Sonst das Fach mit dem größten Rest, dann die Reihenfolge im Plan.

`plan::begruenden` gibt je Plan die Posten in dieser Reihenfolge mit kurzen Gründen (z. B. „Prüfung in 5 T.“, „Grundlage zuerst“). Dieselben Gründe stehen auf Home bei „Weiter“ und auf der Karte eines offenen Postens (`plan::weiter`, `plan::punkt_ziel`). Nahe Abgabefristen und Aufgaben mit Hilfe gehen im Tagesvorschlag wie bisher vor.

## Fach pausieren

„Pausiert“ ist **kein Feld** am Fach, sondern ein Paar Log-Zeilen in `journal/`, weil beim Fortsetzen die Tage der Pause gebraucht werden (fällige Karten über mehrere Tage verteilen, D2):

```json
{"art":"fach_pausiert","fach":"01KB6X6K0M4R0B9D6N2Q3S5T71","geraet":"pc","quelle":"bruecke","t":"2026-12-01T20:15:00+01:00","tag":"2026-12-01"}
{"art":"fach_fortgesetzt","fach":"01KB6X6K0M4R0B9D6N2Q3S5T71","geraet":"pc","t":"2027-02-02T09:00:00+01:00","tag":"2027-02-02"}
```

- **`{art:"fach_pausiert", fach, tag, quelle?}`** und **`{art:"fach_fortgesetzt", fach, tag, quelle?}`:** `tag` ist der Lerntag der Pause bzw. des Fortsetzens. `quelle` wie oben; die Brücke darf pausieren und fortsetzen (Werkzeug: T2).
- **Rechnen** (`pause::pausen`): je Fach die Pausen in Log-Reihenfolge, `{von, bis?}`, offen ohne `bis`. Pausieren während einer Pause und Fortsetzen ohne Pause ändern nichts (der Kern schreibt dann auch nichts). Am Tag des Fortsetzens ist das Fach nicht mehr pausiert (`pause::pausiert`). Ein unbekanntes Fach lehnt der Kern ab; Zeilen ohne gültiges `fach` oder `tag` werden übersprungen.
- **Was die Pause bewirkt** (Home, Karten: D2; Plan: K2; `lage`: T2): Das Fach fehlt dort, sein Stand bleibt erhalten.

## Fachfarbe

- **`farbe`** am Fach (`fach.md`), optional: `'#rrggbb'`, in Anführungszeichen (ein `#` ohne sie beginnt in YAML einen Kommentar). Fehlt sie, nimmt die App ihre eigene Farbe für das Fach.
- **Im Kern:** `bearbeiten::setze_farbe(vault, fach, farbe?)` ändert nur diese Zeile, klein geschrieben; leer entfernt sie. Regel in `felder::fach_pruefen` (siehe [Feldregeln](felder.md)), auch an importierten Fächern erlaubt (wie `prio`).

## Abgleich und Update-Hinweis (0.8.56, P2)

Additiv in `journal/`, damit der Änderungs-Detektor (`plan::aenderungen`) ohne KI-Aufruf erkennt, ob sich seit dem letzten Abgleich Quellen, Prüfungstermine oder verschobene Blöcke geändert haben:

- **`{art:"plan_abgleich", tag, termine, quellen}`:** Vergleichsstand nach einem übernommenen Plan (`tag` als `JJJJ-MM-TT`, `termine` als `{fach_id: iso}`, `quellen` als Liste bekannter Quellen-IDs).
- **`{art:"plan_hinweis_snooze", bis}`:** Stellt den Update-Hinweis bis zum Tag `bis` (`JJJJ-MM-TT`, exklusiv) zurück; `bis: null` hebt die Rückstellung sofort auf.

## Prüfen

`lern pruefe <vault>` prüft jede Datei in `plaene/` (`plan::pruefe`): lesbar, `typ: plan`, ID nur einmal, `ab` ein Montag, Wochen aufsteigend, Tage und `posten.tag` in ihrer Woche, jedes Fach je Woche einmal, `lerntage` in halben Tagen, Posten-IDs eindeutig, je Posten höchstens ein Ziel und die passenden Zusätze, `posten.farbe` (`#rrggbb`) und `posten.zeichen` (einzeilig bis 32 Zeichen), Meilensteine mit Titel, `streichen` nur mit Posten des Plans, und dass `fach`, `thema`, `lektion` und `pruefung` Objekte dieser Art im Vault sind (Fehler). Unbekannte Felder im Plan sind eine Warnung. Dazu jede `farbe` am Fach (Fehler) und die Zeilen dieses Formats in `journal/`, die ihr Leser überspringen würde (`plan_geaendert`, `plan_vorschlag`, `plan_vorschlag_uebernommen`, `plan_vorschlag_gelassen`, `posten_erledigt`, `posten_notiz`, `woche_erledigt`, `woche_offen`, `woche_notiz`, `plan_abgleich`, `plan_hinweis_snooze`, `checkin`, `checkout`, `fach_pausiert`, `fach_fortgesetzt`, `todo_geaendert`; Warnung).

## Migration

Keine: Alles hier ist neu und additiv (`plaene/`, neue Zeilen, ein neues Feld). Alte Zeilen bleiben lesbar und werden nie umgeschrieben: `todo` und `todo_erledigt` (siehe [To-dos und Fristen](todos.md)), `checkout` mit `satz` (siehe [Check-in und Check-out](checkin.md)) und `plan_tag` (bleibt liegen; wer ihn liest, fällt mit T1 weg). Der Plan, der heute als Notiz im Vault liegt, wird nicht umgewandelt: Claude trägt ihn mit der Nutzer über die Brücke neu ein (Testpunkt 1).
