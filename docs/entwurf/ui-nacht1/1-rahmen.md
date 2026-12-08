# Stück 1: Rahmen (zuerst, Grundlage für Lektion und Übung)

Vorlage ist der Zweig `claude/project-thread-c6x6h1` (holen mit `git fetch origin claude/project-thread-c6x6h1`), dort die Workflows unter `app/src/dev/spiel/` und der Bauplan `docs/entwurf/BAUPLAN-neue-oberflaeche.md`. Nicht übernehmen: `app/src/dev/`, `useVariante`, `import.meta.env.DEV`-Zweige, `nochOffen`. Die Vorschlags-Regeln hängen dort an `.shell:has(> .reiter-links)`; hier gelten sie ohne Schalter. Regeln: `app/src/design/REGELN.md` (Symbole), Gleiches gleich bauen, kein Knopf ohne Wirkung, weicher runder Schimmer unter dem Zeiger. Keine neue Logik im Kern. Kosten des Stücks in den PR schreiben.

**Vorlage ansehen:** Workflow „Lektion“, Schritt „Ankommen“.
**Dateien:** `layout/ReiterLinks.tsx`, `layout/reiter-links.css`, `layout/Kopfzeile.tsx`, `layout/Shell.tsx`, `layout/ansichten.ts`, `ansichten/Heute.tsx` (nur das Ereignis `lern-schluss`).
**Muss:**
- Links die Leiste mit dem Verlauf (suchen, anheften, sortieren, umbenennen, Rechtsklick-Menü wie in Dateien), zuklappbar je Seite.
- Rechts immer der Tutor; sein Knopf zum Ausklappen sitzt an der Kante der App.
- Oben nur Symbole mit Namen beim Überfahren. Rechts oben: Wiederholen, Fokus, Mond („Schluss für heute“). Unten links: Feedback, Bau, Einstellungen als runde Symbole.
- Wiederholen ist ein eigener Ort, die Zeile „Übersicht | Wiederholen“ unter Cortex fällt weg. Der Ort „Schreiben“ fällt aus der Kopfzeile.
- Bei Check-in und „Schluss für heute“ weder Verlauf noch Tutor.
- Der Schalter `useVariante("reiter", …)` ist weg, es gibt nur noch diese Ansicht.
**Abnahme:** Tests in `src/layout` angepasst und grün (`Kopfzeile.test.tsx` kennt heute die Zeile unter Cortex). Mit der Tastatur ist jeder Ort erreichbar, der Fokus-Ring bleibt. Bild vorher und nachher im PR.
**Hotspot:** `Kopfzeile.tsx` und `reiter-links.css` gehören diesem Stück; Stück 2 und 5 warten darauf.
