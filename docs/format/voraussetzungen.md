# Voraussetzungen eines Lernpfads

Additiv seit 6. 11., keine Versionserhöhung. Ältere Leser ignorieren das Feld.

## Feld
Optional im Frontmatter einer `lektion`:

```yaml
voraussetzungen: [<knoten-id>, <knoten-id>]
```

Knoten, die der Lernpfad voraussetzt und nicht selbst lehrt (z. B. „Fourier-Transformation“ vor einem Lernpfad zur Fourier-Optik). Es sind IDs bestätigter Knoten (`knoten/`), wie in `knoten`.

## Prüfung (`lern pruefe`, MCP `lektion_pruefen`)
- **Fehler:** `voraussetzungen` ist keine Liste von IDs, oder eine ID ist kein bestätigter Knoten im Vault.
- **Warnung „Fachbegriff“:** Ein Schritt benutzt einen Begriff, der weder vorher eingeführt noch als Voraussetzung genannt ist. Es ist nur eine Warnung, der Lernpfad bleibt benutzbar.
  - **Begriffe** sind `titel` und `aliase` der Knoten desselben Fachs (`fach` des Knotens gleich `fach` der Lektion), außer `art: aufgabe`. Begriffe unter 4 Zeichen zählen nicht.
  - **Benutzt** heißt: Der Begriff steht in einer Zeile des Schritts (ab seiner Überschrift bis vor den nächsten Schritt), ohne Rücksicht auf Groß- und Kleinschreibung und am Anfang eines Worts. „Fourier-Ebenen“ benutzt also „Fourier-Ebene“.
  - **Eingeführt** ist ein Knoten, wenn er in `voraussetzungen` steht, ein Schritt bis einschließlich diesem ihn in `lehrt` nennt oder einer seiner Begriffe bis dahin (auch in der Einleitung) als neuer Term `==…==` markiert ist.
  - Gemeldet wird jeder Knoten nur einmal, in der ersten Zeile, die ihn benutzt.

## Beim Start
Bevor eine Lektion startet, rechnet der Kern (`lernen::unsichere_voraussetzungen`) die Voraussetzungen gegen den [Lernstand](lernstand.md): Unsicher ist ein Knoten, der noch nicht `sitzt`. Gespeichert wird nichts.
- **App:** zeigt die unsicheren Voraussetzungen vor der Wahl der Stufe mit ihrer `aussage` als kurze Auffrischung. Startet ein Thema direkt in einer Stufe, öffnet die App bei unsicheren Voraussetzungen stattdessen die Wahl.
- **MCP:** `lektion_lesen` liefert dieselbe Liste als `voraussetzungen_unsicher`, aus derselben Funktion.
