# Vorschläge und Kommentare zu Notizen

Ergänzt `docs/FORMAT.md`. Rein additiv, die Schema-Version bleibt 1: Ältere Versionen kennen den Ordner nicht und lassen ihn liegen.

Eine KI über die MCP-Brücke hilft beim Schreiben einer Notiz, auch einer, die der Nutzer selbst geschrieben hat: Sie schlägt vor („hier würde ich es anders machen“), korrigiert und kommentiert. **Die Notiz ändert sich dabei nie.** Erst des Nutzers „Annehmen“ in der App setzt einen Vorschlag in den Text; „Ablehnen“ lässt ihn, wie er ist. Beides und seine Antworten liest die KI später zurück.

## Ablage
Logs nach Regel 6: `notizen-vorschlaege/<geraet>-<JJJJ-MM>.jsonl`, nur anhängen, Schlüssel sortiert, eine Zeile pro Ereignis, in Git. Ohne Gerätename steht dort `unbekannt`.

Warum nicht eine Datei pro Notiz: Die KI schreibt auf dem Server, der Nutzer entscheidet auf dem Laptop. Zwei Geräte, die an dieselbe Datei anhängen, ergeben beim Sync einen Konflikt; getrennte Dateien pro Gerät nie. Welche Ereignisse zu einer Notiz bzw. Datei gehören, sagt das Feld `notiz` (ULID der Notiz oder stabiler Datei-Kennung) bzw. `datei` (normierter relativer `.md`-Pfad).

Der Ordner liegt neben `notizen/`, nicht darin: Der Notizbaum, die Suche und Obsidian sehen ihn nicht als Notiz (kein `.md`).

## Ereignisse
Jedes trägt `art`, `t` (ISO mit Zeitzone, Millisekunden), `geraet` sowie entweder `notiz` (ID der Notiz bzw. stabile Datei-Kennung einer Datei-Vault-Markdown-Datei) **oder** `datei` (normierter relativer `.md`-Pfad ohne führendes `/` oder `\`, ohne Laufwerkspräfix/`..`/`\0`, ergänzt seit 0.8.48, FB2437).

> **Kompatibilität (`lern-core`, seit 0.8.48 / FB2437):** `Ziel::Notiz(Id)` schreibt weiterhin `notiz` unverändert; `Ziel::Datei(pfad)` nutzt additiv das Feld `datei`. Das Rust-Feld `VorschlagListe.notiz` ist dafür von `Id` auf `String` erweitert (im JSON-Format weiterhin ein String, für Notiz-IDs unverändert). Bestehende Logs und Notiz-IDs bleiben vollständig kompatibel.

| `art` | Felder | Bedeutung |
|---|---|---|
| `vorschlag` | `id`, `anker` {`text`, `davor`?, `danach`?}, `ersatz`, `grund`, `sorte`, `stand`, `von`, `client`? | Ersetze `anker.text` durch `ersatz` (leer = löschen). |
| `kommentar` | `id`, `anker`?, `text`, `stand`, `von`, `client`? | Anmerkung ohne Änderung, an einer Stelle oder zur ganzen Notiz. |
| `antwort` | `zu`, `text`, `von` | Eine Antwort im Verlauf eines Vorschlags oder Kommentars. |
| `angenommen` | `zu` | der Nutzer hat den Vorschlag angenommen. |
| `abgelehnt` | `zu` | der Nutzer hat den Vorschlag abgelehnt. |
| `erledigt` | `zu` | der Nutzer ist mit dem Kommentar fertig. |
| `zurueckgenommen` | `zu` | Wieder offen (Rückgängig nach Annehmen oder Ablehnen). |

```
{"anker":{"davor":"Die ","text":"Masse ist"},"art":"vorschlag","client":"claude-ai","ersatz":"Masse bleibt","geraet":"tower","grund":"Trägheit ist ein Zustand, kein Ereignis.","id":"01JD…","notiz":"01JC…","sorte":"stil","stand":"9f3a…","t":"2026-11-03T18:04:11.123+01:00","von":"mcp"}
{"art":"angenommen","geraet":"surface","notiz":"01JC…","t":"2026-11-03T19:10:02.500+01:00","zu":"01JD…"}
```

- **`id`**: ULID des Vorschlags oder Kommentars, vom Programm vergeben.
- **`von`**: `mcp` (die Brücke), `tutor` (der Tutor der App, über dieselben Werkzeuge, siehe [Tutor-Werkzeuge](tutor-werkzeuge.md)) oder `nutzer` (nur bei `antwort`). Ein unbekannter Wert wird angezeigt, wie er ist.
- **`client`**: wie sich der MCP-Client genannt hat, höchstens 64 Zeichen, eine Selbstauskunft.
- **`stand`**: der Stand der Notiz (wie beim Speichern, FNV-1a über den Text mit LF), auf den sich der Eintrag bezieht. Nur zur Nachverfolgung; was gilt, entscheidet der Anker.
- **`sorte`**: `korrektur` (Standard), `stil`, `inhalt` oder `frage`. Nur Anzeige.
- **`anker`**: der genaue Originaltext aus dem Markdown-Quelltext, dazu wahlweise die Zeichen direkt davor und danach. Positionen werden nicht gespeichert, sie veralten mit dem ersten Tastendruck; ein Text, der noch genau einmal dasteht, ist noch dieselbe Stelle.

## Stand, nur berechnet (Regel 7)
- **Offen**: kein Entscheid, oder der letzte war `zurueckgenommen`.
- **Angenommen**, **abgelehnt**, **erledigt**: der letzte Entscheid. Bei mehreren gilt der letzte in der Zeitfolge.
- **Veraltet**: offen, aber der Anker steht im aktuellen Text nicht mehr genau einmal (mit `davor` und `danach`). Er lässt sich nicht annehmen, nur ablehnen.

Ablehnen (bzw. bei Kommentaren erledigen) geht nur bei **offen** oder **veraltet**; sonst lehnt der Kern ab („Schon angenommen.“ usw.). Ein angenommener Vorschlag wird erst zurückgenommen, sonst stünde sein Text in der Notiz, während die Liste „abgelehnt“ sagt.

Entscheide zählen nur für die passende Art: `angenommen` und `abgelehnt` für Vorschläge, `erledigt` für Kommentare. Antworten und Entscheide zu einer unbekannten `id` werden übergangen. Eine kaputte Zeile kostet nur sich (Regel 6).

## Anker finden
`lern_core::notiz_vorschlaege::finde`: alle Stellen des Ankertexts im Text, auch überlappende („aa“ steht in „aaa“ zweimal), davon die, vor denen `davor` und nach denen `danach` steht. Genau eine heißt gefunden. Für die App liefert der Kern die Stelle in UTF-16-Einheiten (wie JavaScript zählt) und die Zeile.

Beim Vorschlagen prüft der Kern, alle oder keiner:
- Anker 3 bis 2000 Zeichen, `davor`/`danach` höchstens 200, Ersatz höchstens 8000, Grund, Kommentar und Antwort 1 bis 2000 Zeichen, höchstens 50 Vorschläge je Aufruf.
- Anker genau einmal in der Notiz; sonst sagt der Fehler, ob er fehlt, mehrfach vorkommt oder der Kontext nicht passt.
- Ersatz ungleich Anker, gleich viele `$` (gerade oder ungerade) wie der Anker, sonst öffnete er eine Formel.
- Die Vorschläge eines Aufrufs überschneiden sich nicht; aneinander grenzen dürfen sie.

## Annehmen
- **Im Editor (die App):** Der Kern sucht die Anker im Text des Editors, auch ungespeichert, vermerkt `angenommen` und gibt die Ersetzungen zurück. Der Editor setzt sie als **einen** Schritt seiner Geschichte ein, Strg+Z nimmt ihn zurück; gespeichert wird wie beim Tippen, mit der Stand-Prüfung von [Notizen](notizen.md#schreiben). „Rückgängig“ in der Liste setzt den alten Text wieder ein (auch nach weiterem Tippen) und vermerkt `zurueckgenommen`. Strg+Z allein ändert nur den Text, der Vorschlag bleibt angenommen.
- **Mehrere auf einmal** („Alle annehmen“): Alle Anker werden im selben Text gesucht und zusammen ersetzt. Einer, der sich mit einem früheren überschneidet, bleibt offen und wird danach im neuen Text neu gesucht. Nacheinander annehmen sucht die übrigen jedes Mal neu.
- **In der Datei** (`annehmen_gespeichert`, ohne Editor): mit dem Stand der Fassung; steht in der Datei ein anderer Text, wird nichts geschrieben und nichts vermerkt. **Noch ungenutzt:** Weder die App noch die Brücke ruft die Funktion auf, nur Tests.

## Die Brücke
`notiz_vorschlagen`, `notiz_kommentieren` (mit `zu` eine Antwort) und `notiz_vorschlaege` (lesen), siehe [`docs/MCP.md`](../MCP.md), „Beim Schreiben helfen“. Sie brauchen die Freigabe wie jedes Schreibwerkzeug, `trocken: true` prüft nur, und jede Schreibaktion hinterlässt eine Zeile in `bruecke/` mit `pfad` = der Log-Datei und `id` = der Notiz ([Die MCP-Brücke im Vault](bruecke.md)). Lässt sich diese Zeile nicht schreiben, kürzt die Brücke die Log-Datei wieder auf die Länge davor, sofern seitdem niemand angehängt hat. Die Notiz selbst schreibt die Brücke nie, auch nicht nach einem Annehmen.
