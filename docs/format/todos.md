# To-dos und Fristen (0.8.7, 0.8.20)

Format aus 0.8.7, G1 (Typen: `lern_core::todo`), gerechnet ab K2, gezeigt auf Home ab A2, vom Tutor angelegt ab T1. Eine einfache Liste: der Nutzer diktiert oder tippt einen Punkt, der Tutor darf auch einen anlegen, abhaken. Additiv, keine Versionserhöhung.

To-dos sind keine Objekte mit eigener Datei, sondern zwei Arten von Log-Ereignissen in `journal/`. Die Liste wird bei jedem Aufruf daraus berechnet, nichts davon wird gespeichert. So gehen sie über die Synchronisation wie jedes Log, ohne Konflikte.

## Ereignisse in `journal/`

```json
{"art":"todo","bis":"2026-11-27","geraet":"pc","t":"2026-11-24T09:12:00+01:00","text":"Blatt 6 abgeben","todo":"01KB6X6K0M4R0B9D6N2Q3S5T7V"}
{"art":"todo","geraet":"pc","quelle":"tutor","t":"2026-11-24T10:03:00+01:00","text":"Altprüfung 2024 hochladen","todo":"01KB6Z1C2D3E4F5G6H7J8K9M0N"}
{"art":"todo_erledigt","geraet":"pc","t":"2026-11-26T18:40:00+01:00","todo":"01KB6X6K0M4R0B9D6N2Q3S5T7V"}
```

- **`{art:"todo", todo, text, bis?, quelle?}`:** ein neues To-do. `todo` ist eine neue ID (ULID), `text` der Punkt, getrimmt, nicht leer, höchstens 200 Zeichen (`todo::MAX_TEXT_ZEICHEN`); längere werden beim Anlegen abgelehnt, nicht gekürzt. `bis` ist ein Datum `JJJJ-MM-TT` und steht nur da, wenn der Nutzer eines sagt („bis Freitag“); das Rechnen von „Freitag“ zu einem Datum macht der Schreiber (App oder Tutor), nicht das Format. `quelle: "tutor"` steht da, wenn der Tutor es angelegt hat; fehlt sie, hat der Nutzer es selbst angelegt.
- **`{art:"todo_erledigt", todo}`:** abgehakt. Zurückholen gibt es nicht (nicht verlangt).

## Fristen (0.8.20)

Format aus 0.8.20, G1 (Entscheidung von Main: To-dos gehen in den Fristen auf, kein zweites Objekt). Eine **Frist** ist ein To-do mit `bis`, wahlweise mit Fach. Additiv, keine Versionserhöhung; alte Zeilen `todo` und `todo_erledigt` bleiben, wie sie sind, und gelten weiter.

```json
{"art":"todo","bis":"2027-01-12","fach":"01KB6X6K0M4R0B9D6N2Q3S5T71","geraet":"pc","t":"2026-12-09T10:00:00+01:00","text":"Blatt 10 abgeben","todo":"01KB6X6K0M4R0B9D6N2Q3S5T7A"}
{"art":"todo_geaendert","bis":"2027-01-13","geraet":"pc","t":"2026-12-10T09:00:00+01:00","todo":"01KB6X6K0M4R0B9D6N2Q3S5T7A"}
```

- **`fach`** (neu, optional) am `todo`: ID des Fachs, zu dem die Frist gehört (steht dann auch oben im Fach). Ein unbekanntes Fach lehnt der Kern beim Anlegen ab (`todo::frist_anlegen`); eine unlesbare ID beim Lesen lässt nur das Fach weg, nicht die Frist.
- **`{art:"todo_geaendert", todo, text?, bis?, fach?}`** (neu): ändert, was in der Zeile steht. `bis: null` und `fach: null` nehmen Tag bzw. Fach weg; `text` gilt mit denselben Regeln wie beim Anlegen. Änderungen zählen in Log-Reihenfolge; eine Zeile mit einem unlesbaren Feld zählt ganz nicht. Eine Änderung vor dem Anlegen (andere Uhr) geht verloren. Im Kern: `todo::aendern` (lehnt ein unbekanntes To-do, eine leere Änderung, leeren oder zu langen Text und ein unbekanntes Fach ab).
- **Abhaken** bleibt `todo_erledigt`.
- **Blätter** bringen ihre Frist selbst mit (`abgabe` am Übungsblatt, siehe [Übungsblatt](uebungsblatt.md)); dafür wird kein To-do angelegt. Fristen sammeln (Blatt-Abgaben, To-dos mit `bis`, Termine) und „2 von 4 Aufgaben fertig“ rechnet D1.
- **Form für App und Tutor** (`todo::Todo`): dazu `fach` (ID), nur wenn gesetzt.

## Die Liste (abgeleitet, nie gespeichert)

- Ein To-do ist **offen**, solange es zu seiner ID kein `todo_erledigt` gibt. Die Liste auf Home zeigt nur offene To-dos: erst die mit `bis`, das früheste zuerst, dann die ohne, das älteste zuerst. Ein überschrittenes `bis` bleibt stehen, ohne Vorwurf und ohne Farbe dafür.
- **Unlesbar heißt: übersprungen.** Eine Zeile ohne gültige ID, mit leerem oder zu langem Text oder mit einem `bis`, das kein Datum ist, zählt nicht. Gibt es dieselbe ID zweimal, gilt die erste Zeile (nach `t`, dann Reihenfolge aus `log::read_all`). Ein `todo_erledigt` ohne passendes To-do zählt nicht; eines vor dem Anlegen (andere Uhr eines Geräts) zählt trotzdem.
- **Form für App und Tutor** (`todo::Todo`): `{id, text, bis, vom_tutor}`, `bis` als `JJJJ-MM-TT` oder `null`.
- **Gebaut** (K2): `todo::anlegen` (lehnt leer und zu lang ab), `todo::abhaken` (ein unbekanntes To-do wird abgelehnt, zweimal abhaken schreibt nichts mehr), `todo::offene` (die Liste oben). Home bekommt die Liste mit `heute::heute` (Feld `todos`), die App schreibt über `todo_anlegen` (`bis` als `JJJJ-MM-TT` oder leer) und `todo_abhaken`.

## Grenzen

Keine Verknüpfung mit Lektionen, Dateien oder dem Plan (nur mit einem Fach), keine Wiederholung, keine Erinnerung. Erledigte To-dos zeigt Home nicht; sie bleiben nur im Log.
