# Die MCP-Brücke im Vault

Ergänzt `docs/FORMAT.md`. Das Dateiformat ist rein additiv, die Schema-Version bleibt 1. Das Verhalten der Werkzeuge hat sich mit `lern-mcp` 0.3.0 geändert, siehe „Geändert gegenüber 0.1.0“ in [`docs/MCP.md`](../MCP.md). Was die Werkzeuge können, steht in [`docs/MCP.md`](../MCP.md); hier steht, was davon in Dateien landet.

## Freigabe (`.lern/mcp.json`)
Hübsch formatiert, Schlüssel sortiert: `{"schreiben": true}`.

- **Standard ist aus.** Fehlt die Datei, ist sie kaputt oder steht dort etwas anderes als `true`, darf die Brücke nur lesen.
- **Pro Gerät:** `.lern/` ist nicht in Git und wird nicht synchronisiert. Eine Freigabe auf dem PC öffnet nichts auf dem Laptop.
- **Nur der Nutzer setzt sie,** in der App unter Einstellungen › MCP. Kein Werkzeug erreicht `.lern/`, eine KI kann sich also nicht selbst freigeben.
- **Gilt sofort:** Der Server liest die Datei bei jeder Schreibaktion, ein Neustart ist nicht nötig.
- **`--nur-lesen`** (oder `LERN_MCP_NUR_LESEN=1`) beim Start von `lern-mcp` geht vor: Dieser Server schreibt nie, gleich was in der Datei steht.
- Der Suchindex unter `.lern/` wird auch ohne Freigabe aktualisiert: Er ist ein lokaler Cache, kein Inhalt.

## Spur (`bruecke/`)
Logs nach Regel 6: `bruecke/<geraet>-<JJJJ-MM>.jsonl`, nur anhängen, in Git. Ohne Gerätename steht dort `unbekannt`. Jede Schreibaktion der Brücke ergibt genau eine Zeile:

```
{"aktion":"geaendert","art":"mcp_schreiben","client":"Claude Desktop","geraet":"pc","id":"01JD…","pfad":"faecher/…/themen/01JD…-x.md","stand":"9f…","stand_vorher":"3a…","t":"2026-10-31T18:04:11+01:00","vorher":"papierkorb/mcp/20261031-180411123-01JD…-x.md","werkzeug":"thema_schreiben"}
```

- `werkzeug`: das MCP-Werkzeug.
- `aktion`: `neu`, `geaendert` oder `geantwortet` (`feedback_beantworten`).
- `pfad`: die Datei relativ zum Vault; bei Applets der Ordner mit `/` am Ende.
- `id` (optional): ID oder Applet-Key.
- `stand`, `stand_vorher` (optional): FNV-1a, 64 Bit, 16 Zeichen hex, über die Bytes der Datei. Für Applets über `meta.json`, ein NUL-Zeichen und `applet.js`. Kein Schutz, sondern ein Zeichen, dass die Datei noch dieselbe ist.
- `vorher` (optional): die Kopie der ersetzten Fassung.
- `client` (optional): wie sich der MCP-Client beim Verbinden genannt hat, höchstens 64 Zeichen. Eine Selbstauskunft, kein Nachweis.

Lässt sich die Zeile nicht schreiben, nimmt die Brücke die Schreibaktion zurück, bei jedem Werkzeug: Es gibt keine Schreibaktion ohne Spur. Eine Datei wird dabei nur zurückgesetzt, wenn sie noch so ist, wie die Brücke sie hinterlassen hat. Gelingt die Rücknahme nicht ganz, nennt die Antwort, was liegen geblieben ist. Ereignisse in einem Log (`notiz_vorschlagen`, `notiz_kommentieren`) werden nie zurückgenommen, denn ein Log wird nur angehängt und nie gekürzt (Regel 6): Sie bleiben stehen, und die Antwort nennt die Datei als liegen geblieben. Für Lesen gibt es das Werkzeug `schreibspur`, die App zeigt unter Einstellungen › MCP die letzten fünf.

Der Tutor der App schreibt über dieselben Wege und nennt sich `client: "tutor"`. Dazu kommt je Werkzeug-Aufruf eine Zeile `art: "tutor_aktion"`, siehe [Werkzeuge und Skills](tutor-werkzeuge.md).

## Sperre (`.lern/mcp.lock`)
Jeder stdio-Client startet einen eigenen Server, deshalb gilt die Sperre über Prozesse hinweg: Prüfen und Schreiben laufen unter einer Dateisperre des Betriebssystems, ein zweiter Schreiber wartet höchstens 30 Sekunden. Der Inhalt der Datei bedeutet nichts, und sie bleibt liegen. Die Sperre hängt an der offenen Datei und endet mit dem Prozess, auch nach einem Absturz; eine verwaiste Sperre gibt es also nicht. Sie gilt für die Brücke, nicht für die App oder Obsidian. Darum liest die Brücke eine Datei direkt vor dem Ersetzen noch einmal; hat sie sich geändert, schreibt sie nichts.

## Alte Fassungen (`papierkorb/mcp/`)
Bevor eine Änderung eine Datei ersetzt, legt die Brücke die alte Fassung als `papierkorb/mcp/<JJJJMMTT-HHMMSSmmm>-<name>` ab. `<name>` ist der Dateiname, bei `fach.md`, `meta.json` und `applet.js` mit ID oder Key davor. `papierkorb/` gehört nicht zu den Objekt-Ordnern, Suche und Index überspringen ihn. Rasterbilder werden nicht kopiert: Ihre Geschichte steht in Git, und Binärdateien gehören nur als Ausnahme ins Vault (Regel 9).

## Was die Brücke in Dateien setzt
- `id` als zweite Zeile, wenn ein neuer Text keine hat.
- `quelle: mcp` in Notizen und Knoten-Vorschlägen. Daran erkennt sie später, ob sie eine Notiz ändern darf.
- LF als Zeilenende, kein BOM, ein Zeilenumbruch am Ende.

## Vorlagen im Beispiel-Vault
`docs/beispiel/vault/.vorlagen/` enthält Beispiele für Inhaltsarten, die sonst im Beispiel-Vault fehlen. Der Ordner ist versteckt, damit Lesen, Suche und `lern pruefe` ihn überspringen.
