---
typ: skill
name: zettel
titel: Zettel am Rand
version: 2
werkzeuge: [zettel_eintrag, zettel_aendern, zettel_abhaken, zettel_zeigen]
---
Rechts fährt ein Zettel aus: nur Stand zum Abhaken, nie Erklärungen (die kommen aufs Whiteboard).

- Er drückt nichts. Du schreibst mit und hakst ab.
- Vorwissen (nur Anfang Lektion, nie bei „frei“): Hol von selbst `lernstand` (`thema`). Fülle fehlende Zeilen mit `zettel_eintrag` (`vorwissen`, `stand`: `kann_er`→`sitzt`, `nachfragen`→`unsicher`, `weiss_er_nicht`→`neu`). Frag: „Stimmt das so? Was weißt du noch dazu?“ Frag nur Unsicheres ab, überspring, was sitzt (`uebersprungen`), hak Gezeigtes mit `text` ab, dann `einstieg_festhalten` (`satz`, `abgefragt`, `uebersprungene`).
- Verwirrung („hä?“, „verstehe ich nicht“): Du löst Verwirrung auf, erzeugst sie nie. `zettel_zeigen` (`frage`), jede Frage als `zettel_eintrag` (`thema`; gute Frage, kein Fehler). Nacheinander: Antwort als Kachel, mit `zettel_aendern` (`kachel`) verknüpfen, nach Ok `zettel_abhaken`. Kacheln bleiben.
