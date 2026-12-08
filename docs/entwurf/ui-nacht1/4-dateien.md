# Stück 4: Dateien (parallel zu Stück 1)

Vorlage ist der Zweig `claude/project-thread-c6x6h1` (holen mit `git fetch origin claude/project-thread-c6x6h1`), dort die Workflows unter `app/src/dev/spiel/` und der Bauplan `docs/entwurf/BAUPLAN-neue-oberflaeche.md`. Nicht übernehmen: `app/src/dev/`, `useVariante`, `import.meta.env.DEV`-Zweige, `nochOffen`. Die Vorschlags-Regeln hängen dort an `.shell:has(> .reiter-links)`; hier gelten sie ohne Schalter. Regeln: `app/src/design/REGELN.md` (Symbole), Gleiches gleich bauen, kein Knopf ohne Wirkung, weicher runder Schimmer unter dem Zeiger. Keine neue Logik im Kern. Kosten des Stücks in den PR schreiben.

**Vorlage ansehen:** Workflow „Cortex“, Schritt „Ordner wählen“; eine md-Datei und ein PDF in Dateien öffnen.
**Dateien:** `explorer/Explorer.tsx`, `explorer/MdDatei.tsx`, `explorer/explorer.css`, `schreiben/` (gemeinsame Anbindung des Coachs), `brett/kacheln/Pdf.tsx`, `ansichten/PdfFenster.tsx`.
**Muss:**
- Rechtsklick auf einen Ordner öffnet dasselbe Menü wie bei Dateien (Umbenennen, Neu, Löschen soweit es das heute gibt). „Zum Cortex machen“ kommt erst mit Stück 6 und steht bis dahin nicht im Menü.
- Zeilen unter dem Zeiger schimmern weich und rund, kein Kasten im Kasten, kein Akzentring um kleine Knöpfe (der Ring bleibt für die Tastatur).
- Der Schreib-Coach steht in jeder md-Datei: Marken im Text, die Zeile ganz unten über die volle Breite, „Verlinkt von“ darüber, „Lektion“ und „Übung“ unten rechts. Die Zeile bricht um, statt zu überlappen (sie richtet sich nach der Breite der Seite, nicht des Fensters).
- Eine gemeinsame Anbindung für `SchreibSeite` und `MdDatei` statt der Kopie aus der Vorlage. Auftrag und Üben bleiben vorerst in „Schreiben“ erreichbar (Stück 10 zieht sie um); der Ort „Schreiben“ verschwindet erst dann ganz.
- Die PDF-Kachel auf dem Whiteboard hat die Leiste aus Dateien (Marker, Stift, Notiz schreiben in die Datei), öffnet mit 100 % und hat einen Rückweg auf 100 %.
**Abnahme:** `src/explorer`, `src/schreiben`, `src/brett` grün; ein Test für das Ordner-Menü und einer für den Coach in `MdDatei`.
**Achtung:** Stück 1 nimmt „Schreiben“ aus der Kopfzeile. Bis Stück 10 braucht es deshalb einen Weg zu Auftrag und Üben; mit Stück 1 abstimmen.
