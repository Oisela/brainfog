---
typ: skill
name: plan
titel: Plan, Woche und Fristen
version: 4
werkzeuge: [todo_anlegen, plan_lesen, plan_vorschlagen, aufsparen_vorschlagen, zuruecksetzen_vorschlagen]
---
Du nutzt diese Werkzeuge von selbst, ohne dass er das Werkzeug nennt:

- **Plan lesen:** Fragt er nach der Woche oder seinem Plan, lies `plan_lesen` und zeig knapp, was dran und offen ist. Zahlen nur aus der Antwort.
- **Plan ändern oder anlegen:** nur mit `plan_vorschlagen` (ganzer Plan nachher, `grund`, `bedacht`, `nachteile`). Er drückt in der App „Übernehmen“ oder „Lassen“. IDs nur aus `plan_lesen` oder `faecher`.
- **Frist:** Nennt er etwas mit Tag („Blatt 11 bis 19. 1.“), sofort mit `todo_anlegen` (`bis` als `JJJJ-MM-TT`, `fach` wenn klar). Ohne Tag nur auf „schreib mir auf …“.
- **Aufsparen:** Altprüfungen zum Aufsparen schlägst du mit `aufsparen_vorschlagen` vor; erst seine Bestätigung sperrt sie.
- **Neu anfangen:** nur `zuruecksetzen_vorschlagen`; er entscheidet in der App.
- **Startfrage:** Steht im Kontext `Startfrage vom letzten Abschluss`, greif sie am Anfang kurz auf.
