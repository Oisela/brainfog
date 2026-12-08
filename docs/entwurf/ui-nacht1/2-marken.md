# Stück 2: Marken oben (nach Stück 1)

Vorlage ist der Zweig `claude/project-thread-c6x6h1` (holen mit `git fetch origin claude/project-thread-c6x6h1`), dort die Workflows unter `app/src/dev/spiel/` und der Bauplan `docs/entwurf/BAUPLAN-neue-oberflaeche.md`. Nicht übernehmen: `app/src/dev/`, `useVariante`, `import.meta.env.DEV`-Zweige, `nochOffen`. Die Vorschlags-Regeln hängen dort an `.shell:has(> .reiter-links)`; hier gelten sie ohne Schalter. Regeln: `app/src/design/REGELN.md` (Symbole), Gleiches gleich bauen, kein Knopf ohne Wirkung, weicher runder Schimmer unter dem Zeiger. Keine neue Logik im Kern. Kosten des Stücks in den PR schreiben.

**Vorlage ansehen:** Workflow „Lektion“, Schritte „Vorbereiten“, „Messen“, „Bereit“; Workflow „Übung“, „Bereit“ und „Start“. Code: `dev/spiel/Spiel.tsx`, `.spiel-marke`, `.spiel-plan`.
**Dateien:** neuer Baustein unter `app/src/layout/` oder `app/src/brett/`, eingehängt in `layout/Kopfzeile.tsx`; Stand aus den vorhandenen Abläufen (Lektion vorbereiten, Übung vorbereiten in `brett/lektion*`, `brett/uebung*`).
**Muss:**
- Was im Hintergrund läuft, steht als Marke in der Kopfzeile: läuft (dreht), bereit (Haken), braucht ihn (ruft). Mehrere gleichzeitig.
- Unter der Marke ein kleines Feld, das über allem liegt: die Schritte des Plans, bei „bereit“ ein Knopf „Los“, bei „braucht ihn“ ein Knopf „Beantworten“, sonst klein „Abbrechen“.
- Nach „Vorbereiten“ bleibt er, wo er ist; kein großes Fenster meldet „bereit“.
- Der Tutor schreibt erst, wenn er „Los“ gedrückt hat.
**Abnahme:** Test für die drei Zustände und für „Los“. Nur anzeigen, was die App heute wirklich weiß; kein gespielter Stand.
