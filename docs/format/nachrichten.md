# Nachrichten auf „Heute“ (`nachrichten.json`)

Additiv, keine Versionserhöhung. Eine Zeile mit höchstens drei Meldungen aus Feeds, die der Lernende wählt. Die Auswahl macht eine Regel im Kern, keine KI. **Standard ist aus:** Die App ruft fremde Server erst nach seinem Ja.

Die Datei liegt im Wurzelordner des Vaults und gilt damit auf allen Geräten. Hübsch formatiert, Schlüssel sortiert, atomar geschrieben:

```json
{
  "an": true,
  "angebot_weg": true,
  "quellen": [
    {
      "adresse": "https://rss.arxiv.org/rss/cond-mat",
      "name": "arXiv cond-mat",
      "thema": "Physik"
    }
  ],
  "themen": {
    "Weltall": false
  }
}
```

- `an` (bool): Nur ein sauberes `true` schaltet ein. Alles andere heißt aus, auch ein Text oder eine Zahl.
- `angebot_weg` (bool): Das kleine Angebot auf „Heute“ erscheint nicht mehr. Das setzt „Nein danke“ und jedes Ein- oder Ausschalten.
- `quellen` (Liste): `adresse` (nur `https://` mit Host, ohne Zugangsdaten, höchstens 2000 Bytes), `name` (1 bis 60 Zeichen), `thema` (1 bis 30 Zeichen, freier Text), höchstens 20 Einträge. Jede Adresse steht nur einmal. **Fehlt der Schlüssel, gelten die Startquellen der laufenden App** (`START_QUELLEN` in `lern_core::nachrichten`); eine leere Liste bleibt leer. Die erste Änderung an den Quellen schreibt die ganze Liste. Ein Eintrag, der die Prüfung nicht besteht, wird beim Lesen übergangen und fällt bei der nächsten Änderung der Quellen weg.
- `themen` (Objekt Thema → bool): Nur `false` schaltet ein Thema aus. Fehlt ein Thema, ist es an, das Thema einer neuen Quelle zeigt sich also sofort. Die Liste der Themen kommt aus den Quellen, ein Eintrag ohne Quelle bleibt stehen und wirkt erst wieder, wenn eine Quelle das Thema hat. Ein neues Thema übernimmt die Schreibweise eines vorhandenen, wenn es sich nur in Groß- und Kleinschreibung unterscheidet.

Fehlt die Datei, ist alles aus. Ist sie unlesbar (z. B. Konfliktmarken nach einem Sync) oder keine JSON-Zuordnung, gilt der Standard: aus, Startquellen, und sie hält den Vault nicht auf. Die nächste Änderung ersetzt eine unlesbare Datei, unbekannte Schlüssel einer lesbaren bleiben erhalten. Was nichts ändert, schreibt nichts. Ändern zwei Geräte die Datei ohne Sync dazwischen, kann wie bei `lernzeit.json` ein Sync-Konflikt entstehen.

Die Adressen stehen im Vault-Git und in der Oberfläche. Für private Adressen mit Geheimnis ist diese Liste nicht gedacht, dafür gibt es den Kalender in `.lern/`.

Die Brücke schreibt die Datei nie (`GESCHUETZT` in `lern_core::bruecke`, siehe [Brücke](bruecke.md)).

## Zwischenstand (`.lern/nachrichten-stand.json`)

Nur lokal, nicht in Git, in keinem Backup und außerhalb der Brücke. Nach Adresse: `abgerufen` und `versuch` (RFC 3339) und `eintraege` [{`titel`, `link`, `datum`?}], je Quelle die neuesten 60. Abgeleitet und jederzeit ersetzbar: Eine kaputte Datei gilt als leer. Ausschalten löscht sie, Entfernen einer Quelle löscht deren Teil. Eine Antwort, die danach noch eintrifft, wird verworfen.

## Abruf

Die Hülle ruft ab, was der Kern fällig nennt: nur wenn `an`, nur Quellen eingeschalteter Themen, je Quelle höchstens alle 4 Stunden und nach einem Fehlversuch frühestens nach 30 Minuten. Grenzen des Abrufs: 5 s Verbinden, 15 s insgesamt, 4 MiB, Weiterleitungen nur auf https (`lern_ki_http::hole`). Netzfehler und Antworten, die kein Feed sind (etwa eine Anmeldeseite mit Status 200), lassen die letzten Einträge stehen; in den Einstellungen steht dann ein Hinweis bei der Quelle.

## Lesen der Feeds

RSS 2.0, RSS 1.0 (RDF) und Atom, UTF-8 oder, wenn die Deklaration es sagt, Latin-1. Fremde Daten:

- Das XML geht durch `roxmltree`, das jede Dokumenttyp-Deklaration ablehnt. Es werden also weder interne noch externe Entities aufgelöst.
- Titel: HTML entfernt, Entities aufgelöst, Steuerzeichen und unsichtbare Richtungszeichen entfernt, höchstens 200 Zeichen. Die Oberfläche setzt sie nur als Text.
- Links: nur https, Regeln wie bei `adresse`. Ein Eintrag ohne Titel oder ohne solchen Link fällt weg. Geöffnet wird nur, was im Zwischenstand steht (`nachricht_oeffnen`).
- `datum` aus `pubDate`, `dc:date`, `published` oder `updated`, als RFC 3339 in UTC.

## Auswahl

Eingeschaltete Themen, neueste zuerst, höchstens drei. Ohne Datum kommt zuletzt, ein Datum mehr als einen Tag in der Zukunft gilt als ohne Datum. Derselbe Artikel kommt einmal: gleicher Link (ohne Anker und Schrägstrich am Ende) oder gleicher Titel (nur Buchstaben und Ziffern). Bei gleichem Zeitpunkt, arXiv datiert einen ganzen Tag gleich, kommen zuerst die Einträge mit Bezug zum Gehirn, dann nach Titel.

**Bezug zum Gehirn:** Wortvergleich des Titels mit den Titeln aller Knoten und Themen, ohne Füllwörter, ohne Zahlen, ohne Wörter unter 3 Buchstaben, Umlaute gefaltet. Zwei Wörter gelten als gleich, wenn sie es sind oder mindestens 4 Anfangsbuchstaben und zwei Drittel des längeren Worts teilen (Supraleitung, Supraleiter). Alle Wörter des Gehirn-Titels müssen im Eintrag stehen. Passen mehrere, gewinnt der mit den meisten Wörtern, dann der längere, dann nach Name. Die Zeile sagt „passt zu <Titel>“, sonst den Namen der Quelle. Nichts davon wird gespeichert.

Code: `lern_core::nachrichten`, Hülle `app/src-tauri/src/nachrichten.rs`, Oberfläche `app/src/nachrichten/`.
