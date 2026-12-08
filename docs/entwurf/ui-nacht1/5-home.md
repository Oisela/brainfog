# Stück 5: Home (nach Stück 1)

Vorlage ist der Zweig `claude/project-thread-c6x6h1` (holen mit `git fetch origin claude/project-thread-c6x6h1`), dort die Workflows unter `app/src/dev/spiel/` und der Bauplan `docs/entwurf/BAUPLAN-neue-oberflaeche.md`. Nicht übernehmen: `app/src/dev/`, `useVariante`, `import.meta.env.DEV`-Zweige, `nochOffen`. Die Vorschlags-Regeln hängen dort an `.shell:has(> .reiter-links)`; hier gelten sie ohne Schalter. Regeln: `app/src/design/REGELN.md` (Symbole), Gleiches gleich bauen, kein Knopf ohne Wirkung, weicher runder Schimmer unter dem Zeiger. Keine neue Logik im Kern. Kosten des Stücks in den PR schreiben.

**Vorlage ansehen:** Workflow „Lektion“, Schritt „Ankommen“, auf Home die Reiter Woche und Jahr.
**Dateien:** `tag/Home.tsx`, `tag/Lichterkette.tsx`, `tag/lichterkette.css`, `tag/home.css`, `ansichten/Heute.tsx`.
**Muss:**
- Die Kette der Woche hat eine feste Schrittweite, bleibt mittig und legt sich bei wenig Platz in Bögen; sie ist immer eine verbundene Linie. Die Karte eines Punktes steht darunter und verschiebt nichts.
- Oben der Gruß nach Tageszeit, getippt, der Zeiger blinkt ein paar Mal und verschwindet. Keine Uhr.
- Reiter oben, daneben Datum und eine kleine Wochenwahl.
- Unten nebeneinander Fristen (fest breit) und Prüfungen (nehmen den Rest). Ein Klick auf einen Kalendertag legt eine Frist an diesem Tag an. Home rollt nicht als Seite.
- „Heute außerdem“ und „Als Liste“ fallen weg.
- Die Übersicht je Cortex in der Jahresplanung wird in diesem Stück nicht gebaut (braucht Daten aus Stück 6); der Reiter Jahr zeigt die Kette wie heute.
**Abnahme:** `src/tag`, `src/ansichten` grün; `src/design/bewegung.test.ts` verbietet `prefers-reduced-motion`-Sonderwege, daran halten. Bild bei schmalem und breitem Fenster im PR.
