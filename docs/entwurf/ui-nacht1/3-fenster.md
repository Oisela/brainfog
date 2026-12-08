# Stück 3: Fenster von Lektion und Übung (parallel zu Stück 1)

Vorlage ist der Zweig `claude/project-thread-c6x6h1` (holen mit `git fetch origin claude/project-thread-c6x6h1`), dort die Workflows unter `app/src/dev/spiel/` und der Bauplan `docs/entwurf/BAUPLAN-neue-oberflaeche.md`. Nicht übernehmen: `app/src/dev/`, `useVariante`, `import.meta.env.DEV`-Zweige, `nochOffen`. Die Vorschlags-Regeln hängen dort an `.shell:has(> .reiter-links)`; hier gelten sie ohne Schalter. Regeln: `app/src/design/REGELN.md` (Symbole), Gleiches gleich bauen, kein Knopf ohne Wirkung, weicher runder Schimmer unter dem Zeiger. Keine neue Logik im Kern. Kosten des Stücks in den PR schreiben.

**Vorlage ansehen:** Workflow „Lektion“ und „Übung“, Schritte „Vorbereiten“ und „Abschluss“. Aussehen: `.ende-*` in `dev/spiel/spiel.css`, Aufbau: `Ende` in `dev/spiel/Spiel.tsx`.
**Dateien:** `brett/lektion.css`, die Start-Fenster von Lektion und Übung in `brett/`, das Abschluss-Fenster der geführten Sitzung (`tutor/gefuehrt/`), `design/Dialog.tsx` nur wenn nötig.
**Muss:**
- Start Lektion und Start Übung behalten alle Angaben (Lektion: Quellen, Seiten, Sprache, Nähe, Genauigkeit, Modell; Übung: Blatt, Aufgaben, Davor, Wie, Zeitdruck).
- Jedes dieser Fenster ist mindestens so hoch wie sein Inhalt und rollt erst, wenn der Bildschirm zu klein ist. Der Fuß mit den Knöpfen steht unten rechts.
- Abschluss im Aussehen der Vorlage: Kopf mit Marke, Rückblick als Kacheln, Karten-Vorschläge zum Anhaken (er wählt ausdrücklich, Klick zeigt die Rückseite), Fuß mit „Zur Übersicht“ und „Weiter“.
- Runde Haken sind rund, das Kreuz sitzt mittig: Die Regel `.lektion-fenster :is(button, …)` zählt als 0,2,1 und zieht sonst alles in die Länge.
- Was die App heute nicht weiß (zum Beispiel „Im Cortex geändert“), wird weggelassen, nicht gespielt.
**Abnahme:** vorhandene Tests der Fenster grün, ein Test für das Anhaken der Karten. Bild vorher und nachher im PR.
