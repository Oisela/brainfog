# Feeds lesen (`rss/`)

Additiv, keine Versionserhöhung. Abonnierte RSS- und Atom-Feeds samt Gelesen-Stand für die Ansicht „Feeds“. Ältere Versionen kennen den Ordner nicht und lassen ihn liegen. Die drei Meldungen auf „Heute“ sind etwas anderes und haben ihre eigene Datei, siehe [Nachrichten](nachrichten.md); deren Quellen bietet die Ansicht nur zum Abonnieren an.

## Abo (`rss/<id>-<slug>.md`)

Ein Feed ist ein Objekt mit eigener ID und eigener Datei, atomar geschrieben:

```markdown
---
id: 01JD…
typ: feed
schema: 1
titel: Welt der Physik
adresse: https://www.weltderphysik.de/forschung.rss
---
```

- `adresse` (Pflicht): öffentliche `http`- oder `https`-Adresse nach den Regeln der Web-Kachel (`web_kachel::pruefe_url`), also keine Zugangsdaten und keine privaten oder lokalen Ziele. Adressen mit Geheimnis gehören nicht hierher, die Datei steht im Vault-Git.
- `titel` kommt beim Abonnieren aus dem Feed, sonst ist es die Domain.
- Höchstens 50 Feeds. Abbestellen löscht die Datei. Abonnieren zwei Geräte ohne Sync denselben Feed, liegen zwei Dateien mit derselben Adresse da: Gezeigt wird die mit der kleineren ID, Abbestellen löscht beide.
- Eine Datei, die sich nicht lesen lässt oder keine gültige `adresse` hat, wird übergangen; `lern pruefe` meldet sie.

## Gelesen (`rss/<geraet>-<JJJJ-MM>.jsonl`)

Ein Log wie jedes andere (FORMAT.md, Regel 6): `{art:"gelesen", feed, artikel, gelesen}`.

- `artikel`: 32 Hex-Zeichen, SHA-256 aus Adresse des Feeds und Kennung des Eintrags (`guid`/`id`, sonst Link, sonst Titel und Datum). Der Wert ist auf jedem Gerät gleich und gilt auch nach erneutem Abonnieren.
- `feed`: ID des Abos, nur zum Nachvollziehen.
- `gelesen` (bool): Die jüngste Zeile je `artikel` zählt, `false` heißt wieder ungelesen. Was nichts ändert, schreibt keine Zeile.

Zähler und Stand werden immer daraus gerechnet, nie gespeichert.

## Zwischenstand (`.lern/rss/<id>.json`)

Nur lokal, nicht in Git, jederzeit ersetzbar. Je Feed `abgerufen`, `versuch`, `fehler` und die neuesten 60 Artikel als reiner Text. Eine kaputte Datei gilt als leer, Abbestellen löscht sie. Ein geladener ganzer Artikel bleibt stehen, solange der Feed ihn nennt.

## Abruf

Nur beim Abonnieren, beim Öffnen der Ansicht und auf „Aktualisieren“, nie im Hintergrund. Beim Öffnen höchstens alle 30 Minuten je Feed. Der Abruf ist der der Web-Kachel: Jede Adresse und jede Weiterleitung wird vorher aufgelöst und gegen private Ziele geprüft; 5 s Verbinden, 15 s je Antwort, höchstens 5 Weiterleitungen, 4 MiB. Scheitert er, bleiben die letzten Artikel stehen und der Grund steht beim Feed.

## Lesen der Feeds

RSS 2.0, RSS 1.0 (RDF) und Atom. Alles ist fremder Text:

- **Zeichensatz:** UTF-8, sonst BOM, XML-Deklaration oder `charset` der Antwort.
- **Kaputtes XML:** Ist die Datei nicht wohlgeformt, folgt ein zweiter Versuch: ohne Steuerzeichen, mit entschärften `&` und bis zum letzten vollständigen Eintrag. Eine Dokumenttyp-Deklaration wird immer abgelehnt, Entities werden also nie aufgelöst.
- **Inhalt:** nur Überschriften und Absätze als Text, höchstens 200 Blöcke und 40 000 Zeichen je Artikel. Kein HTML, keine Bilder, keine Skripte.
- **Links:** aufgelöst gegen `xml:base`, die Seite des Feeds oder seine Adresse; nur öffentliche `http`- und `https`-Ziele, sonst hat der Artikel keinen Link.
- Fehlt der Titel, steht der Anfang des Textes da. Ein Eintrag ohne Titel, Text und Link fällt weg.

## Übernehmen als Notiz

Ein Artikel wird eine normale [Notiz](notizen.md), auf Wunsch im Fach, mit Titel, Quellenzeile (Feed, Link, Tag des Abrufs) und Text. Zusätzliche Felder, die ältere Versionen unberührt lassen: `url` (Link des Artikels), `abgerufen` (`JJJJ-MM-TT`) und `rss` (die Kennung `artikel` von oben).

Gibt es schon eine Notiz mit demselben `rss` oder derselben `url`, wird keine zweite angelegt und die vorhandene nicht angefasst. Eine gelöschte Notiz im Papierkorb zählt nicht.

Die Brücke schreibt nie in `rss/` (`GESCHUETZT` in `lern_core::bruecke`, siehe [Brücke](bruecke.md)).

Code: `lern_core::rss`, Hülle `app/src-tauri/src/rss.rs`, Oberfläche `app/src/rss/`.
