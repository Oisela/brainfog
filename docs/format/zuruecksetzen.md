# Lernstand zurücksetzen

Additiv seit 0.8.22, keine Versionserhöhung und keine Migration. Code: `lern_core::zuruecksetzen`.

Der Lernende fängt beim Lernen bei 0 an: für ein Fach oder alle, für alles bis jetzt oder alles vor einem Tag. Material, Plan und Fristen bleiben, und alles lässt sich rückgängig machen. Logs werden nie geändert oder gelöscht (Regel 6); vergessen heißt: Die Leser lassen Ereignisse weg.

## Ereignisse (`journal/`)
- `{art:"zurueckgesetzt", id, fach?, bis, verlauf, karten}`
  - `id`: eigene ULID.
  - `fach`: ID des Fachs; fehlt es, gilt das Zurücksetzen für alle Fächer.
  - `bis`: Zeitpunkt (ISO mit Zeitzone). Vergessen wird, was davor liegt. „Alles bis heute“ ist der Augenblick des Zurücksetzens, „alles vor dem 1. 12.“ ist 00:00 des 1. 12. im Versatz des Geräts. Ein Tag in der Zukunft gibt den Augenblick des Zurücksetzens: Was danach gelernt wird, zählt immer.
  - `verlauf`: `true`, wenn auch Verlauf und Lernzeit vergessen werden (Häkchen, Standard `false`).
  - `karten`: die Pfade der Kartendateien (relativ zum Vault, mit `/`), die in den Papierkorb gingen.
- `{art:"zuruecksetzen_aufgehoben", id}`: macht das Zurücksetzen mit dieser `id` rückgängig.

Ein Zurücksetzen gilt, solange es kein `zuruecksetzen_aufgehoben` mit seiner `id` gibt, egal in welcher Reihenfolge die Zeilen von zwei Geräten kommen.

## Karten (`papierkorb/karten/`)
- Kartendateien (`faecher/<fach>/karten/`) im Bereich, deren ULID-Zeit vor `bis` liegt, wandern nach `papierkorb/karten/<alter Pfad>`, also z. B. `papierkorb/karten/faecher/<fach>/karten/<id>-<slug>.md`. Importe mit der ULID-Zeit 0 liegen immer davor. Neuere Karten bleiben.
- Zuerst wird das Ereignis angehängt, dann werden die Dateien verschoben. Bricht das Verschieben ab, findet „Rückgängig“ trotzdem jede Karte, die schon im Papierkorb liegt.
- Rückgängig hängt `zuruecksetzen_aufgehoben` an und schiebt jede Karte aus `karten` zurück, wenn sie im Papierkorb liegt und ihr alter Platz frei ist.
- Karten aus Knoten haben keine Datei. Sie bleiben, nur ihre Wiederholungen vor `bis` zählen nicht.
- `papierkorb/` gehört nicht zu den Objekt-Ordnern: Suche, Index, Gehirn und Karten lesen dort nicht. Nur die Zuordnung zum Fach (unten) liest das `fach` der Karten in `papierkorb/karten/`, damit ihre alten Wiederholungen weiter zu ihrem Fach gehören.

## Was die Leser weglassen
Ein Ereignis aus `reviews/`, `fortschritt/` oder `sitzungen/` wird weggelassen, wenn ein geltendes Zurücksetzen es trifft: Seine Zeit `t` liegt vor `bis`, und es gehört zum Bereich. Bei mehreren Zurücksetzungen gilt damit je Fach das späteste `bis`. Ein Ereignis ohne gültige Zeit bleibt.

- **Lernstand** (immer): FSRS der Karten, Stufen C/H/A und Belastungsproben, Einstufungen, das Gehirn mit seinen Belegen (auch `wb_`-Belege vom Whiteboard: Anfang allein, durchgerechnet, was wirkt), Steuerung und Tutor-Tabelle.
- **Verlauf** (nur mit `verlauf: true`): Chronik („Heute gemacht“, Verlauf), die gezählte Lernzeit und die geschafften Tage der Woche.
- **Bleibt immer:** Material, Lektionen, Tafeln, Applets, Themen, Knoten, Notizen, Plan mit seinen erledigten Posten, Fristen, To-dos, Check-out und alles andere in `journal/`.

### Zu welchem Fach ein Ereignis gehört
Der Kern ordnet über die erste Angabe zu, die sich einem Fach zuordnen lässt:
- `karte`: die Kartendatei (`fach`), der Knoten einer Karte aus einem Knoten, bei `v-<a>-<b>` der Knoten `a`;
- `objekt`, `lektion`, `thema`, `knoten` (Text oder Liste), `pruefung`, `fach`: das Objekt und sein `fach`; ein Knoten ohne `fach` über das erste seiner `themen`;
- `brett`: das `fach` in `brett.md`, sonst das Fach seines `thema`;
- `cortex`: das Fach, dessen Titel oder Ordnername ohne ID gleich heißt (wie beim [Umzug](umzug.md)).

Ereignisse einer Sitzung tragen oft nur `sitzung` (z. B. der Schritt einer Lektion, deren `start` die Lektion nennt). Darum gilt: Lässt sich ein Ereignis derselben `sitzung`, `probe`, desselben `brett` oder `plan` einem Fach zuordnen, gehören alle Ereignisse dieser Gruppe dazu. Ein Ereignis, das keinem Fach gehört, zählt nur bei „alle Fächer“.

## Vorschau
Bevor etwas passiert, rechnet der Kern die Zahlen für das Fenster (`zuruecksetzen::vorschau`): wie viele Karten in den Papierkorb wandern, wie viele Wiederholungen (`review`) und wie viele Belege (übrige Ereignisse aus `fortschritt/` und `sitzungen/`) zusätzlich nicht mehr zählen. Schon Vergessenes zählt nicht noch einmal.

## Vorschlag vom Tutor
Tutor und Brücke setzen nie selbst zurück. Sie schlagen nur vor (Werkzeug `zuruecksetzen_vorschlagen`), der Lernende entscheidet in Einstellungen › Lernen; dasselbe Muster wie beim [Plan](plan.md#vorschlag).

- `{art:"zuruecksetzen_vorschlag", vorschlag, fach?, vor?, verlauf, grund, quelle?}`: `vorschlag` ist eine eigene ULID, `vor` ein Tag (`JJJJ-MM-TT`, fehlt er: alles bis heute), `grund` ein Satz (höchstens 500 Zeichen), `quelle` `tutor` oder `bruecke`. Ein unbekanntes Fach oder ein leerer Grund wird abgelehnt.
- `{art:"zuruecksetzen_vorschlag_uebernommen", vorschlag, id}`: nach „Ansehen …“ und „Zurücksetzen“ im Fenster; `id` ist das `zurueckgesetzt`, das daraus wurde. Erst das Zurücksetzen, dann diese Zeile.
- `{art:"zuruecksetzen_vorschlag_gelassen", vorschlag}`: „Lassen“, sonst ändert sich nichts.
- **Offen** ist ein Vorschlag ohne eine dieser beiden Zeilen (immer gerechnet). Ein Entscheid zu einem nicht offenen Vorschlag wird abgelehnt.
- **Im Kern:** `zuruecksetzen::vorschlagen`, `vorschlag_pruefen`, `vorschlaege`, `vorschlag_uebernehmen`, `vorschlag_lassen`.

## Grenzen
Kein echtes Löschen und kein Leeren des Papierkorbs. Einzelne Themen oder Karten lassen sich nicht zurücksetzen. Der Tutor kann ein Zurücksetzen nur vorschlagen, nie selbst auslösen.
