# Lehrmotor-Agent

Additiv zu `docs/FORMAT.md`, keine Versionserhöhung. Code: `crates/lern-agent`. Grundlage: `docs/LEHRMOTOR-SPEZ.md`, Abschnitte 3.1, 3.5 und 5.

Eine Agenten-Sitzung besteht nur aus Ereignissen in `sitzungen/` (Regel 6, `sitzung` ist ihre ULID). Diese Ereignisse sind die einzige Wahrheit: Für jede Anfrage baut der Agent den Verlauf neu daraus auf (`lern_agent::lade`). Die Eingabe wird gespeichert, bevor ein Modell läuft. Jede Antwort des Modells und jedes Werkzeug-Ergebnis wird angehängt, sobald es da ist. Ein Absturz kostet also höchstens den laufenden Aufruf. Pro Sitzung läuft auf einem Gerät höchstens ein Zug, ein zweiter bekommt „läuft schon“.

Alle `art`-Werte tragen den Präfix `agent_`. Kein Leser von Fortschritt, Note, FSRS oder Gehirn kennt sie. Leser ignorieren unbekannte Felder.

Die **Lernzeit** zählt sie mit, wie alle Ereignisse mit `sitzung` (auch für die Obergrenze des Tages): Agenten-Sitzungen sind Lehren, kein freier Chat. Ein Ende-Ereignis gibt es nicht, deshalb gilt die Regel für offene Sitzungen: Ist das letzte Ereignis höchstens 10 Minuten alt, zählt die Zeit bis jetzt, sonst nur bis zu diesem Ereignis. Das MCP-Werkzeug `sitzungen` liefert die Ereignisse ebenfalls aus, samt `roh` mit den Denkblöcken.

## Ereignisse
- `{art:"agent_start", modell}`: das starke Modell beim Anlegen, als Stempel. Ohne starkes Modell wird keine Sitzung angelegt („Modelle nicht eingerichtet“).
- `{art:"agent_nachricht", id, rolle:"nutzer"|"modell", teile:[…], roh?}`: eine Nachricht. `id` ist eine ULID. Jedes Teil hat `art`:
  - `{art:"text", text}`
  - `{art:"aufruf", id, name, eingabe}`: ein Werkzeugaufruf des Modells.
  - `{art:"ergebnis", id, text, fehler}`: das Ergebnis zum Aufruf mit derselben `id`.

  `roh` steht nur beim Modell: die Inhaltsblöcke, wie der Anbieter sie geschickt hat (auch Denkblöcke mit Signatur). Sie gehen unverändert zurück. Bilder und andere Binärdaten stehen nie im Log.
- `{art:"agent_turn", turn, nachricht, modell, schritte:[{tokens_ein, tokens_aus, tokens_cache_lesen?, tokens_cache_schreiben?}]}`: ein Zug. `turn` ist eine ULID, `nachricht` die `id` der Eingabe, die ihn auslöste. Jeder Aufruf des Modells ist ein Schritt. Nicht gemeldete Werte fehlen, sie sind nie 0. Ein gescheiterter Zug steht mit den Schritten da, die er hatte (auch keinem).

## Beim Lesen
- **Unterbrochene Aufrufe:** Hat ein Aufruf des Modells kein Ergebnis, bekommt er beim Neuaufbau ein künstliches Ergebnis „Unterbrochen“ mit `fehler: true`, direkt nach der Nachricht des Modells.
- **Leere Antworten des Modells** (`roh` ist eine leere Liste, oder ohne `roh` keine Teile, etwa `end_turn` ohne Block) werden übersprungen. Die API lehnt leere Inhalte ab, sonst schlüge jeder spätere Zug der Sitzung fehl.
- **Nutzer-Nachrichten hintereinander** (ein Zug, dessen Aufruf scheiterte) werden zu einer zusammengefasst, Ergebnisse zuerst.
- **Kosten:** Preise werden nie gespeichert. `lern_agent::Turn::kosten_usd` rechnet sie beim Lesen aus der Preistabelle im Kern. Für das Budget zählt wie immer `ausgaben/` (`zweck: "agent"`, mit `sitzung`).
- Eine Zeile, die sich nicht lesen lässt, wird übersprungen.

## Werkzeuge und Modell-Plätze
Werkzeuge werden in einer Registry angemeldet (`lern_agent::Registry`). Sie kennt die drei Modell-Plätze stark, günstig und Vision. Ein leerer Platz ergibt eine ehrliche Ablehnung, keinen stillen Ersatz. Werkzeug-Argumente werden an einer Stelle repariert: ein Objekt als Text und Felder, die laut Schema Objekt oder Liste sind, aber als JSON-Text kamen. Alles andere geht als Fehler an das Modell zurück. Ein Zug hat höchstens 8 Aufrufe, der letzte ohne Werkzeuge.
