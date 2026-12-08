# Bauplan: neue Oberfläche (Stand 8. 12. 2026, nachts)

Freigabe und Grenze: 150 $ API-Guthaben bis Freitag, 11. 12. (sein Wort, 8. 12.). Je Stück die
Kosten messen und in den PR schreiben. Ist die Grenze erreicht, wird nichts Neues begonnen.

## Vorlage

Der Zweig `claude/project-thread-c6x6h1` enthält die klickbaren Workflows mit gespielten Daten
(`app/src/dev/spiel/`, im Test-Vault rechts die Leiste „Workflow“: Lektion, Übung, Cortex). So
soll es aussehen und sich anfühlen. Zu jedem Schritt steht in `app/src/dev/spiel/spiel.ts` unter
`dahinter`, was dahinter laufen muss. Die Regeln für Symbole und gemeinsame Bausteine stehen in
`app/src/design/REGELN.md`, Abschnitt „Symbole“.

Nicht übernehmen: alles unter `app/src/dev/`, `useVariante(...)`, `import.meta.env.DEV`-Zweige,
`nochOffen`, die Leiste im Test-Vault. Die Vorschlags-Regeln hängen heute an
`.shell:has(> .reiter-links)`; im echten Bau gelten sie ohne diesen Schalter.

Für jedes Stück gilt: Gleiches wird gleich gebaut (vorhandene Bausteine suchen), nur Symbole mit
Namen beim Überfahren, kein Knopf ohne Wirkung, weicher runder Schimmer unter dem Zeiger, runde
Dinge sind wirklich rund (die Regel `.lektion-fenster :is(button, …)` zählt als 0,2,1).

## Nacht 1: nur Oberfläche, keine neue Logik im Kern

1. **Rahmen.** Leiste links mit Verlauf (`layout/ReiterLinks.tsx`, `reiter-links.css`), oben nur
   Symbole, rechts oben Wiederholen, Fokus, Mond („Schluss für heute“), unten links Feedback, Bau,
   Einstellungen. Der Ort „Schreiben“ fällt weg. Bei Check-in und „Schluss“ weder Verlauf noch
   Tutor. Fertig: der Schalter „reiter“ ist weg, die Ansicht ist die einzige.
2. **Home.** Kette der Woche mit fester Schrittweite, die sich bei wenig Platz in Bögen legt
   (`tag/Lichterkette.tsx`), Karte unter dem Punkt, Gruß nach Tageszeit, Wochenwahl klein im Kopf,
   Fristen fest breit und Prüfungen daneben, Klick auf einen Kalendertag legt eine Frist an, keine
   Seitenrolle. Die Übersicht je Cortex in der Jahresplanung (`tag/CortexKacheln.tsx`) bleibt
   gespielt, bis Stück 6 die Daten liefert: nicht in dieses Stück.
3. **Dateien.** Rechtsklick auf Ordner (Menü wie bei Dateien), weicher Schimmer, Schreib-Coach in
   jeder md-Datei mit der Zeile ganz unten über die volle Breite, „Lektion“ und „Übung“ unten
   rechts, PDF-Kachel mit der Leiste aus Dateien und Rückweg auf 100 %. Eine gemeinsame Anbindung
   des Coachs für `SchreibSeite` und `MdDatei` statt der Kopie.
4. **Marken oben.** Was im Hintergrund läuft, als Marke in der Kopfzeile mit dem kleinen Feld
   darunter (Plan, „Los“ wenn bereit, „Beantworten“ wenn er gebraucht wird, „Abbrechen“). Ein
   Baustein, an die vorhandenen Abläufe (Lektion vorbereiten, Übung vorbereiten) gehängt.
5. **Fenster.** Start Lektion, Start Übung und Abschluss im Aussehen des Abschluss-Fensters aus der
   Vorlage (`ende-*` in `dev/spiel/spiel.css`), so hoch wie der Inhalt, Fuß unten rechts. Der
   Abschluss zeigt, was heute schon bekannt ist; was fehlt (Karten-Vorschläge, Cortex-Änderungen)
   wird weggelassen, nicht gespielt.

## Danach: mit Logik, je Stück vorher eine genaue Beschreibung

6. Cortex einrichten: Angaben am Cortex speichern (Art, Hauptskriptum, Prüfer, Form, Hilfsmittel,
   prüfungsrelevant je Datei und Kapitel, Altprüfungen mit Jahr, Prof, Aufgaben, Anmerkung). Das
   ändert das Datenformat: zuerst `docs/FORMAT.md` und eine Migration. Dazu Ordner durchsehen,
   einsortieren, indexieren.
7. Nachprüfen vor dem Bauen im Fenster, Ergebnis an den Cortex.
8. Lektion mit festen, nummerierten Kacheln; der Tutor zeigt nur „Kachel n“.
9. Übung mit Spalten je Aufgabe, Lösungsblatt zeilenweise, Erklären im Tutor.
10. Auftrag und Üben im Coach der Dateien (hängen heute an der Notiz-ID).

## Offen bei ihm

Fragen 30 (Workflow „Nachschauen“), 35 (Onboarding) und 46 (wo Wiederholen stehen soll). Vieles
aus der Vorlage hat er noch nicht am Bildschirm abgenommen; die Nummern stehen in der Leiste unter
„Geändert“.
