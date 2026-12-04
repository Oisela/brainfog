# Umzug der alten Inhalte in Cortex-Ordner (Version 0.6)

Ergänzt `docs/FORMAT.md` und [Dateien](dateien.md).

Mit Version 0.6 ziehen alte Lektionen, Tafeln, Applets und Notizen des Lern-Vaults per einmaligem Befehl in die Cortex-Ordner eines Datei-Vaults. Die Originaldateien bleiben unverändert erhalten (Kopieren statt Verschieben).

## Wohin Inhalte ziehen

Ein Cortex ist ein Ordner auf der obersten Ebene des Datei-Vaults, der dem früheren Fach entspricht und die Unterordner `Whiteboards/`, `Applets/` und `Lektionen/` (`dateien::CORTEX_ORDNER`) trägt.

- **Lektionen:** `<Cortex>/Lektionen/<Titel>.md` (mit YAML-Kopf; fehlt der Titel, bleibt `<id>-<slug>.md`; bei Namensgleichheit im selben Lauf `<Titel> 2.md`, `<Titel> 3.md`, …)
- **Applets:** `<Cortex>/Applets/<key>/` (Unterordner mit dem Applet-Namen, Inhalt unverändert)
- **Tafeln (Whiteboards):** `<Cortex>/Applets/<Titel>/` (Unterordner mit dem bereinigten Titel der Tafel; fehlt er, bleibt `<id>-<slug>/`; Inhalt unverändert)
- **Notizen mit Fach:** `<Cortex>/<Titel>.md` (oberste Ebene des Cortex, ohne YAML-Kopf)
- **Notizen ohne Fach:** `Notizen/<unterordner>/<Titel>.md` (Unterordner aus `notizen/` bleiben erhalten, ohne YAML-Kopf)
- **Bilder:** Aus Notizen und Lektionen referenzierte Bilder aus `anhang/` werden nach `<datei-vault>/anhang/<pfad>` mitkopiert. Dadurch bleiben Verweise `![…](anhang/…)` und `:::bild` weiter gültig.
- **Verweise:** In kopierten Notizen und Lektionen werden Wiki-Links `[[…]]` auf umgezogene Objekte umgeschrieben (nur der Zielteil vor `|` bzw. `#` auf den neuen Namen); Verweise auf nicht umgezogene Objekte bleiben unverändert, sodass `dateien::verweis_ziel` im Datei-Vault weiter auflöst.

## Fach → Cortex Zuordnung

1. **Über den Namen:** Ein Fach passt zu einem Cortex, wenn der Titel des Fachs oder sein Slug dem Ordnernamen des Cortex entspricht. Der Namensabgleich ignoriert Groß-/Kleinschreibung und behandelt Umlaute wie in `dateien::gefaltet` (ä/ö/ü/ß als ae/oe/ue/ss).
2. **Über `--zuordnung`:** `--zuordnung <fach-id>=<ordner>` (mehrfach erlaubt) für Fälle, in denen der Name abweicht.
3. **Keine Mutmaßungen:** Ein Fach ohne passenden Cortex wird gemeldet und übersprungen.
4. **Applets und Tafeln ohne Fach:** Ein Applet bekommt sein Fach wie in der Applet-Liste (`applets::applets_liste`: über Thema, Lektion oder Knoten); gehört es zu mehreren Fächern, wird es gemeldet und übersprungen. Eine Tafel bekommt ihr Fach über `thema` in `tafel.md`. Fehlt das Fach, wird das Objekt gemeldet und übersprungen.

## Sicherheit und Idempotenz

- **Atomares Schreiben:** Alle Dateien werden über `lern_core::atomic::write_atomic` geschrieben.
- **Kollisionsschutz:** Liegt eine Datei am Ziel bereits vor und stimmt der Inhalt überein, geschieht nichts. Unterscheidet sich der Inhalt, wird die Datei nicht überschrieben, sondern als Kollision gemeldet. Ein zweiter Lauf ändert somit nichts. Wurde ein Vault zuvor noch mit den alten Kennungs-Namen umgezogen, kommen beim nächsten Lauf die neuen Namen dazu (die alten bleiben liegen, nichts wird gelöscht).
- **Probelauf (Dry-run):** Ohne `--wirklich` schreibt der Befehl nichts auf die Platte, sondern zeigt jede geplante Aktion (`Quelle -> Ziel`) bzw. Überspringung zeilenweise an und gibt am Ende eine Zusammenfassung aus.

## Gedächtnis

Im Reallauf (`--wirklich`) wird:
1. Für jeden zugeordneten Cortex, in dem in diesem Lauf mindestens ein Objekt kopiert wird oder schon identisch liegt, der Schalter `cortex: an` gesetzt (`dateien::schalter_setzen`).
2. Der Datei-Vault eingelesen (`dateien::einlesen`).
3. Jede angekommene Datei mit ihrer Art (`lektion`, `applet`, `notiz`, `sonstiges`) und ihrem Cortex eingeordnet (`dateien::einordnen`).

## Befehl

```bash
lern umzug --nach <datei-vault> [--zuordnung <fach-id>=<ordner>]… [--wirklich]
```

- `--nach`: Pfad zum Datei-Vault.
- `--zuordnung`: Zuordnung `FACH-ID=ORDNER` für abweichende Ordnernamen.
- `--wirklich`: Führt das Schreiben und die Gedächtnis-Einträge aus; fehlt die Option, läuft ein Probelauf.
