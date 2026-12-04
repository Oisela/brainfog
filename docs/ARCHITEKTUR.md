# Architektur

Geschrieben, damit du sie verstehst, auch ohne jede Zeile Rust zu lesen.

## Das Bild in einem Satz
Deine Lerndaten liegen als **lesbare Dateien in einem Ordner** (dem *Vault*). Ein **Rust-Kern** kennt die Regeln für diesen Ordner, und **App**, **Kommandozeile** und **Claude** (über MCP) benutzen alle denselben Kern.

```
          ┌──────────── Tauri-App (React) ────────────┐
          │   Heute · Fächer · Notizen · Wiederholen  │
          └───────────────────┬───────────────────────┘
 lern-cli (Terminal) ─────────┤
 lern-mcp (Claude, Nacht) ────┤
                              ▼
                    ┌──── lern-core (Rust) ─────┐
                    │ Format · Logs · Index ·   │
                    │ Sync · FSRS · Import      │
                    └───────────┬───────────────┘
                                ▼
                 Vault-Ordner (Markdown, JSONL)  ⇄  Git (privates Repo)
                 .lern/ = Cache (Index, Geräte-Name), nicht in Git
```

## Warum so
- **Dateien statt Datenbank:** Deine Daten überleben jede App, sind für Menschen und KI lesbar, und Backups sind einfach.
- **Ein Kern:** Regeln wie „nur anhängen“ oder „atomar schreiben“ gibt es genau einmal. Fehler werden einmal behoben, und das wirkt dann überall.
- **Logs statt Zustand:** Wiederholungen und Fortschritt werden als Ereignisse angehängt (pro Gerät eine Datei). Der aktuelle Stand wird daraus berechnet. Zwei Geräte geraten dabei praktisch nie in Konflikt.
- **Git als Sync:** voller Verlauf, jedes Gerät hat eine komplette Kopie, und die Nachtläufe in der Cloud kommen auch dran.

## Erweitern ohne Umbau (Grundsatz)
Die Plattform ist des Nutzers Basis fürs ganze Studium. Sieht er woanders eine gute Funktion, wird sie **hier eingebaut**, statt das Programm zu wechseln. Sie bleibt dabei **eine zusammenhängende App**, kein Baukasten aus Einzelteilen. Neue Funktionen (z. B. To-dos) hängen über dieselben Objekte, Links und Ereignisse an allem anderen. Ein To-do kann also auf eine Lektion oder Prüfung zeigen und erscheint in „Heute“. Damit das über Jahre wartbar bleibt, gelten diese Regeln:

1. **Vier stabile Schnittstellen:**
   - das **Dateiformat** (`docs/FORMAT.md`, mit `schema`-Version)
   - die **öffentliche API von `lern-core`**
   - die **MCP-Werkzeuge** von `lern-mcp`
   - das **Applet-Protokoll** (v1)

   Diese Schnittstellen wachsen nur **additiv**. Eine Änderung, die Bestehendes bricht, braucht eine neue Version und eine Migration.
2. **Getrennt im Code, verbunden in der Sache:** Eine neue Funktion bekommt im Code ein eigenes Modul und greift nicht in die Interna anderer Module. In der App ist sie aber kein Fremdkörper: Sie nutzt den gemeinsamen Objekt-Typ mit ID, Frontmatter und `[[Links]]`, schreibt Ereignisse in die gemeinsamen Logs, erscheint in Suche, Gehirn und „Heute“ und folgt demselben Design.
3. **Unbekannte Felder bleiben erhalten:** Ältere Versionen zerstören keine Daten, die neuere Funktionen angelegt haben.
4. **MCP ist gleichrangig mit der App.** Was die App kann, kann auch CLI und MCP, weil alle denselben Kern nutzen. So können externe Werkzeuge (Claude, Open WebUI, Skripte) alles nutzen, Damit ist es egal, ob der Nutzer mit der App, Claude, Open WebUI oder Odysseus arbeitet: Alle sehen dieselben Daten und Funktionen.
5. **KI-Anbieter sitzen hinter einer dünnen Schnittstelle** (`lern-ki`). Prompts liegen als Dateien vor und sind versioniert.
6. **Nichts geht kaputt, ohne dass es einen Weg zurück gibt:**
   - Vor jedem Update entsteht ein Snapshot; jedes Backup lässt sich aus der App wieder einspielen (als neuer Commit, vorher wird der jetzige Stand gesichert).
   - Ältere Versionen bleiben als GitHub-Releases installierbar (Zurück-Knopf „Vorige Version wiederherstellen“).
   - Der erste Start einer neuen Version prüft den Vault und meldet neue Fehler deutlich (app/README.md, „Zurück nach einem Update“).
   - Backups laufen automatisch und werden geprüft.
   - Die Lern-Logs werden nur angehängt, dadurch lässt sich jeder Stand wiederherstellen.
7. **Schnell und flüssig ist eine Anforderung, kein Bonus.** Richtwerte auf des Nutzers Laptop:
   - App-Start bis „Heute“ unter 1 s
   - Ansichtswechsel unter 100 ms
   - Suche während des Tippens unter 50 ms
   - Schritt aufdecken ohne sichtbares Ruckeln
   - Stift-Latenz so niedrig wie möglich

   Rechenarbeit (Parsen, Index, Fortschritt) läuft im Rust-Kern, nicht im Frontend. Lange Listen werden virtualisiert, KaTeX-Ausgaben gecacht. Schlechtere Werte sind ein Prüf-Befund.
8. **Funktionen aus anderen Programmen** werden in eigenen Worten als Spezifikation beschrieben und neu gebaut. Code wird nie kopiert (Lizenzen, vgl. `docs/LEHRMOTOR-SPEZ.md`).

## Was wo ist
| Ordner | Inhalt |
|---|---|
| `crates/lern-core` | die Logik, mit Tests |
| `crates/lern-agent` | Agenten-Loop des Lehrmotors über `lern-ki-http`: Sitzungs-Log als einzige Wahrheit, Werkzeug-Registry, Modell-Plätze, siehe [format/agent.md](format/agent.md) |
| `crates/lern-cli` | Befehle wie `lern init`, `lern info` |
| `crates/lern-mcp` | MCP-Server: dieselben Funktionen für Claude, Open WebUI und andere Werkzeuge |
| `crates/lern-sprache` | Sprache zu Text auf dem Gerät: Ton aufbereiten, Whisper auf `candle`, die Modelldateien. Nur die Desktop-Hülle bindet es ein, `lern-core` bleibt frei von Tensor-Code. Warum dieser Weg: [SPRACHE.md](SPRACHE.md) |
| `app/` | die Oberfläche (folgt) |
| `docs/` | Plan, Architektur, Datenformat |
| `docs/FAHRPLAN.md` | Was gebaut wird, je Version |

## Stand
Siehe `docs/FAHRPLAN.md`.
