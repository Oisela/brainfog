# Automatischer Sync: Schalter und Sperre (`.lern/sync.json`, `.git/lern-sync.lock`)

Additiv seit 3. 11., keine Versionserhöhung. Beides ist gerätelokal: Es liegt nicht im synchronisierten Teil des Vaults, und ein Gerät, das nicht von selbst abgleichen soll, hält die anderen nicht auf.

## Schalter `.lern/sync.json`

Geschrieben von Einstellungen › Daten › „Automatisch synchronisieren“, hübsch formatiert:

```json
{
  "auto": false
}
```

- `auto`: `true` oder `false`. Fehlt die Datei, das Feld, oder ist sie unlesbar, gilt **an**. Der Schalter ist nur der Wunsch des Lernenden; was geschützt werden muss, schützen die Prüfungen unten, nicht er.
- Von Hand abgleichen („Jetzt abgleichen“, `lern sync`) geht unabhängig vom Schalter.

Ob der automatische Sync läuft, entscheidet `lern_core::sync::auto_sperre` in dieser Reihenfolge; der erste Treffer ist der Grund (`AutoAus`), den das Zeichen unten in der Seitenleiste nennt:

1. `testinstanz`: Debug-Build (Live-Modus), eigener App-Datenordner (`LERN_APP_DATEN`, Live-Modus und UI-Test) oder Selbsttest nach einem Update.
2. `live_kopie`: Neben dem Vault-Ordner liegt `echter-vault.txt` (die Kopie des Live-Modus). Gilt auch, wenn die Kopie ein Remote hätte.
3. `schalter`: `auto` ist `false`.
4. `kein_git`, `kein_remote`: Es gibt nichts, womit abgeglichen werden könnte. Das Zeichen bleibt dann leer.

## Wann er abgleicht

Solange ein Vault offen ist und nichts davon zutrifft: beim Öffnen, 60 Sekunden nach der letzten Änderung im Vault (ohne `.git/` und `.lern/`), alle 5 Minuten und beim Beenden der App (höchstens 5 Sekunden, dann schließt sie trotzdem). Ist der Server nicht erreichbar, bleibt alles lokal und der nächste Versuch kommt nach 2 Minuten; ist der Vault gerade belegt (siehe Sperre), nach 20 Sekunden, nach dreimal belegt in Folge erst wieder im 5-Minuten-Takt. Bei einem Konflikt hält er an, bis er gelöst und von Hand abgeglichen ist.

Was als „nicht erreichbar“ gilt, sortiert `lern_core::sync::hindernis` aus Gits Meldung. Abgelehnte Anmeldung, unbekannter Host-Schlüssel, fehlendes Repository und Zertifikatsfehler sind **kein** „offline“: Sie zeigen einen Fehler, weil Warten sie nicht behebt.

Der automatische Sync fragt nie nach (`sync_jetzt_unbeaufsichtigt`): `GCM_INTERACTIVE=never`, damit der Git Credential Manager bei abgelaufenem Token nicht alle 5 Minuten ein Anmeldefenster öffnet, und `GIT_SSH_COMMAND="ssh -o BatchMode=yes -o ConnectTimeout=20 -o ServerAliveInterval=15 -o ServerAliveCountMax=4"`, außer der Nutzer hat selbst `GIT_SSH_COMMAND`, `GIT_SSH` oder `core.sshCommand` gesetzt. Jeder Git-Aufruf von Backup und Sync (App und `lern`) bricht eine HTTPS-Übertragung ab, die 30 Sekunden unter 1000 Byte/s bleibt (`http.lowSpeedLimit`, `http.lowSpeedTime`). So kann kein hängender Server die Sperre unten ewig halten. „Jetzt abgleichen“ darf das Anmeldefenster öffnen, es ist ein Klick.

Nach „Jetzt abgleichen“ zeigt das Zeichen das echte Ergebnis: Klappt es, „synchron“ (mit „offen“, falls inzwischen etwas geändert wurde); scheitert es, dasselbe wie nach einem automatischen Lauf (warten bei „offline“ oder „beschäftigt“, sonst Fehler), und der nächste Versuch richtet sich danach.

Code: `lern_core::sync` (`auto_an`, `auto_setzen`, `auto_sperre`, `AutoTakt`, `AenderungsWache`), `app/src-tauri/src/sicherung.rs`, Tauri-Befehle `auto_sync_stand`, `auto_sync_an`, `auto_sync_setzen`, Ereignis `auto-sync`.

## Sperre `.git/lern-sync.lock`

Auf einem Gerät läuft immer nur ein Abgleich eines Vaults, auch über Prozesse hinweg (App, `lern sync` per Timer auf dem Server, ein zweites Fenster). Die Sperre ist die Dateisperre des Betriebssystems auf `.git/lern-sync.lock`; sie endet mit dem Prozess, auch nach einem Absturz, eine verwaiste Sperre gibt es also nicht. Der Inhalt der Datei bedeutet nichts, sie darf liegen bleiben. Wo `.git` eine Datei ist (verknüpfte Arbeitskopie), liegt sie in `.lern/sync.lock`.

Wer die Sperre nicht bekommt, wartet bis zu 30 Sekunden und gibt dann mit „another sync of this vault is running“ auf; der automatische Sync wertet das als „beschäftigt“ und versucht es kurz darauf wieder.
