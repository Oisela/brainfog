//! English wording of the fixed German error sentences that leave through a command.
//!
//! Inside the shell an error stays the German sentence it always was: code compares some of them
//! (`OHNE_KEY`, `OHNE_MODELL`), and they cross threads and crates as plain text. Only at the
//! command boundary [`uebersetze`] swaps in the language of the window. Typed errors that know
//! both languages (`meldung(sprache)`) do not need this table.

/// `(German, English)`; `{}` stands for a detail that goes over unchanged or, if it is itself a
/// sentence of this table, translated. The test below keeps the German side equal to its source.
const SAETZE: &[(&str, &str)] = &[
    // lib.rs
    ("Es ist kein Vault geöffnet.", "No vault is open."),
    ("Befehle nur aus dem Hauptfenster.", "Commands are only allowed from the main window."),
    ("Ungültige ID: {}", "Invalid ID: {}"),
    ("Ungültige Lektions-ID.", "Invalid lesson ID."),
    ("Unbekannte Stufe {}.", "Unknown level {}."),
    ("Unbekannte Tiefe {}.", "Unknown depth {}."),
    ("Unbekannte Art {}", "Unknown kind {}"),
    ("Kein Datum: {}", "Not a date: {}"),
    ("Es gibt noch keine Lektion zum Weitermachen.", "There is no lesson to continue yet."),
    ("Dieses Fach gibt es nicht.", "This subject does not exist."),
    ("Diese Prüfung gibt es nicht.", "This exam does not exist."),
    ("Diese Probeprüfung gibt es nicht.", "This mock exam does not exist."),
    ("Die Prüfung dieser Probeprüfung gibt es nicht mehr.", "The exam behind this mock exam no longer exists."),
    ("Diese Prüfung hat keine Teilaufgaben, die man danach korrigieren könnte.", "This exam has no subtasks that could be corrected afterwards."),
    ("Die Probeprüfung läuft gerade nicht.", "The mock exam is not running."),
    ("Die Probeprüfung ist nicht pausiert.", "The mock exam is not paused."),
    ("Die Probeprüfung ist schon abgegeben.", "The mock exam has already been handed in."),
    ("Die Probeprüfung ist noch nicht abgegeben.", "The mock exam has not been handed in yet."),
    ("Korrigieren geht erst nach der Abgabe.", "You can only correct after handing in."),
    ("Die Erwartung gilt nur vor der ersten Korrektur.", "The expectation only counts before the first correction."),
    ("Ungültiger Gerätename: Bitte 1–32 Zeichen aus a–z, 0–9 oder '-' verwenden.", "Invalid device name: use 1–32 characters from a–z, 0–9 or '-'."),
    ("Kein Vault geöffnet. Das Feedback wurde nicht gespeichert.", "No vault is open. The feedback was not saved."),
    ("Im Sprach-Feedback war kein Wort zu verstehen.", "No words could be understood in the voice feedback."),
    ("Bitte schreib kurz etwas auf.", "Please write a few words."),
    ("Datei nicht lesbar.", "File not readable."),
    ("Diese Datei liegt außerhalb der erlaubten Ordner (nur im Vault oder direkt ins Fenster gezogen).", "This file is outside the allowed folders (only in the vault or dragged into the window)."),
    ("Das kommt aus einem Import und ist in der App schreibgeschützt.", "This comes from an import and is read-only in the app."),
    ("Der Name darf nicht leer sein.", "The name must not be empty."),
    ("Das muss in eine Zeile passen.", "This must fit on one line."),
    ("Der Name muss in eine Zeile passen.", "The name must fit on one line."),
    ("Die beiden Themen haben keine eigene Nummer (nr), darum entscheidet der Titel. Die Reihenfolge lässt sich hier nicht ändern.", "Both topics have no number of their own (nr), so the title decides their order. You cannot reorder them here."),
    ("Diese Zeile ist ungewöhnlich geschrieben. Bitte in der Datei selbst ändern.", "This line uses an unusual format. Please edit it directly in the file."),
    // verbindungen.rs, lern_core::verbindungen
    ("Die Datei mit deinen Verbindungen lässt sich nicht lesen. Unter Einstellungen › Verbindungen kannst du sie neu anlegen.", "The file with your connections cannot be read. You can create it again in Settings › Connections."),
    ("Diese Denkstufe gibt es nicht.", "This reasoning level does not exist."),
    ("Die Verbindungen sind noch nicht angelegt.", "The connections have not been set up yet."),
    ("Die Verbindung dieser Sitzung gibt es nicht mehr.", "The connection of this session no longer exists."),
    ("„{}“: Diese Art von Verbindung gibt es in dieser Fassung der App nicht. Wähle eine andere unter Einstellungen › Verbindungen.", "“{}”: This connection type is not available in this build of the app. Pick another one in Settings › Connections."),
    ("Diese Art von Verbindung gibt es in dieser Fassung der App nicht.", "This connection type is not available in this build of the app."),
    ("Das Abo gibt es in dieser Fassung der App nicht.", "Subscription mode is not available in this build of the app."),
    ("Der Anbieter hat keine Modelle gemeldet.", "The provider reported no models."),
    ("Die Modellliste ließ sich nicht speichern: {}", "The model list could not be saved: {}"),
    ("Anbieter nicht erreichbar.", "Provider not reachable."),
    ("Die Modellliste konnte nicht abgerufen werden.", "The model list could not be fetched."),
    ("Kein Schlüssel im Schlüsselbund.", "No key in the keychain."),
    ("Bitte zuerst einen Schlüssel eingeben.", "Please enter an API key first."),
    ("Diese Art von Verbindung nutzt keinen API-Schlüssel.", "This connection type does not use an API key."),
    ("Der Schlüssel funktioniert.", "The key works."),
    ("Für diese Verbindung liegt kein Schlüssel im Schlüsselbund.", "There is no key for this connection in the keychain."),
    ("Diese Verbindung gibt es nicht mehr.", "This connection no longer exists."),
    ("Angemeldet, die Verbindung steht.", "Signed in, the connection works."),
    ("Diese Verbindung hat keinen Schlüssel.", "This connection has no key."),
    ("„{}“ ist noch gewählt für {}. Wähle dort zuerst eine andere Verbindung, dann kannst du sie löschen.", "“{}” is still selected for {}. Pick another connection there first, then you can delete it."),
    ("den freien Tutor", "the free tutor"),
    ("die Vorbereitung", "preparation"),
    ("den geführten Tutor", "the guided tutor"),
    ("den freien Tutor und die Vorbereitung", "the free tutor and preparation"),
    ("den freien und den geführten Tutor", "the free and the guided tutor"),
    ("die Vorbereitung und den geführten Tutor", "preparation and the guided tutor"),
    ("den freien Tutor, die Vorbereitung und den geführten Tutor", "the free tutor, preparation, and the guided tutor"),
    // lern_ki_http::eigener_server
    ("Die Adresse muss mit http:// oder https:// beginnen, z. B. http://localhost:11434.", "The address must start with http:// or https://, e.g. http://localhost:11434."),
    ("Die Adresse ist ungültig. Trag sie so ein: http://localhost:11434.", "The address is invalid. Enter it like this: http://localhost:11434."),
    ("In der Adresse dürfen keine Zugangsdaten stehen. Trag den Schlüssel in das Feld darunter ein.", "The address must not contain credentials. Enter the key in the field below."),
    ("Diese Adresse ist öffentlich und unverschlüsselt (http). Mit Schlüssel geht nur https, sonst kann ihn jeder auf dem Weg mitlesen.", "This address is public and unencrypted (http). With a key only https works, otherwise anyone on the way can read it."),
    ("Dein eigener Modell-Server ist nicht erreichbar. Läuft er, und stimmt die Adresse unter Einstellungen › Verbindungen?", "Your own model server cannot be reached. Is it running, and is the address in Settings › Connections right?"),
    ("Dein eigener Modell-Server hat nicht rechtzeitig geantwortet oder die Verbindung getrennt. Lädt er das Modell noch, versuch es gleich noch einmal.", "Your own model server did not answer in time or closed the connection. If it is still loading the model, try again in a moment."),
    ("Dein eigener Modell-Server hat den Zugriff abgelehnt. Prüfe den Schlüssel unter Einstellungen › Verbindungen.", "Your own model server denied access. Check the key in Settings › Connections."),
    ("Dein eigener Modell-Server leitet auf eine andere Adresse um. Trag die richtige Adresse direkt ein.", "Your own model server redirects to another address. Enter the right address directly."),
    ("Unter dieser Adresse antwortet keine OpenAI-kompatible Schnittstelle (/v1/models).", "No OpenAI-compatible API answers at this address (/v1/models)."),
    ("Der Server läuft, hat aber noch kein Sprachmodell. Lade zuerst eins, z. B. mit „ollama pull“.", "The server is running but has no language model yet. Load one first, e.g. with “ollama pull”."),
    ("Das Modell „{}“ kann auf deinem Server keine Werkzeuge aufrufen. Der Tutor braucht sie hier. Wähle ein Modell, das „tools“ unterstützt.", "The model “{}” cannot call tools on your server. The tutor needs them here. Pick a model that supports “tools”."),
    ("Das Modell „{}“ gibt es auf deinem Server nicht. Prüfe die Verbindung unter Einstellungen › Verbindungen neu.", "Your server does not have the model “{}”. Check the connection again in Settings › Connections."),
    ("Dein eigener Modell-Server meldet einen Fehler ({}). Oft reicht der Speicher für das Modell nicht.", "Your own model server reports an error ({}). Often there is not enough memory for the model."),
    ("Dein eigener Modell-Server hat die Anfrage abgelehnt: Guthaben oder Limit aufgebraucht.", "Your own model server rejected the request: credit or limit used up."),
    ("Dein eigener Modell-Server hat die Anfrage abgelehnt: {}", "Your own model server rejected the request: {}"),
    ("Dein eigener Modell-Server ist nicht richtig eingerichtet: {}", "Your own model server is not set up correctly: {}"),
    ("Dein eigener Modell-Server hatte noch nichts geschrieben ({})", "Your own model server had not written anything yet ({})"),
    ("Dein eigener Modell-Server war mitten in der Antwort ({})", "Your own model server was in the middle of its answer ({})"),
    ("„{}“: Prüfe zuerst die Verbindung und wähle ein Modell deines Servers.", "“{}”: Check the connection first and pick a model of your server."),
    ("Der Server antwortet.", "The server answers."),
    ("Der Browser ließ sich nicht öffnen: {}", "The browser could not be opened: {}"),
    ("Für diesen Tutor ist keine Verbindung eingestellt. Wähle eine unter Einstellungen › Verbindungen.", "No connection is set for this tutor. Pick one in Settings › Connections."),
    ("Eine Verbindung hat keine gültige ID.", "A connection has no valid ID."),
    ("Zwei Verbindungen haben dieselbe ID.", "Two connections have the same ID."),
    ("Eine Verbindung braucht einen Namen.", "A connection needs a name."),
    ("Ungültige OpenRouter-Modell-ID. Bitte im Format provider/model angeben (z. B. anthropic/claude-sonnet-4).", "Invalid OpenRouter model ID. Please use the format provider/model (e.g. anthropic/claude-sonnet-4)."),
    ("„{}“: Dieses Modell gibt es für diese Verbindung nicht.", "“{}”: This model does not exist for this connection."),
    ("„{}“: Der Eintrag im Schlüsselbund passt nicht.", "“{}”: The keychain entry does not match."),
    ("Ein Tutor nennt eine Verbindung, die es nicht gibt.", "A tutor refers to a connection that does not exist."),
    ("Die Fallback-Reihenfolge enthält eine Verbindung doppelt.", "The fallback order contains a connection twice."),
    ("Die Fallback-Reihenfolge nennt eine Verbindung, die es nicht gibt.", "The fallback order refers to a connection that does not exist."),
    ("Das Kostenlimit für den Fallback muss mindestens 0 sein.", "The cost limit for the fallback must be at least 0."),
    ("Diese Verbindung gibt es nicht.", "This connection does not exist."),
    ("Mit dieser Verbindung kann der Tutor nicht antworten.", "The tutor cannot answer with this connection."),
    ("Dieses Modell gibt es für diese Verbindung nicht.", "This model does not exist for this connection."),
    // lern_ki_http
    ("Ohne API-Schlüssel bleibt der Tutor still. Du hinterlegst ihn unter Einstellungen › Verbindungen.", "Without an API key the tutor stays silent. You can add one in Settings › Connections."),
    ("Das KI-Budget ist aufgebraucht. Die Lektion läuft ohne Tutor weiter.", "The AI budget is used up. The lesson continues without the tutor."),
    ("Bitte unter Einstellungen › Verbindungen neu mit ChatGPT anmelden.", "Please sign in with ChatGPT again in Settings › Connections."),
    ("Der API-Schlüssel wurde abgelehnt.", "The API key was rejected."),
    ("Das Guthaben oder Limit bei diesem Anbieter ist aufgebraucht. Bitte prüfe dein Konto.", "The credit or limit with this provider is used up. Please check your account."),
    ("Die eingestellte Modell-ID wurde vom Anbieter nicht erkannt. Bitte prüfe die Modell-ID oder wähle eine Vorlage.", "The provider does not know this model ID. Please check it or pick a preset."),
    ("Zu viele Anfragen. Versuch es später noch einmal.", "Too many requests. Please try again later."),
    ("Der KI-Dienst hat gerade ein Problem ({}).", "The AI service is having a problem right now ({})."),
    ("Die Anfrage wurde abgelehnt ({}): {}", "The request was rejected ({}): {}"),
    ("Keine Verbindung zum KI-Dienst: {}", "No connection to the AI service: {}"),
    ("Netzfehler beim KI-Dienst: {}", "Network error with the AI service: {}"),
    ("Die Antwort brach ab: {}", "The response broke off: {}"),
    ("Der KI-Dienst meldet {}: {}", "The AI service reports {}: {}"),
    ("Der HTTP-Client ließ sich nicht einrichten: {}", "The HTTP client could not be set up: {}"),
    ("Die Frage ist leer.", "The question is empty."),
    ("Der Tutor antwortet noch. Einen Moment.", "The tutor is still answering. One moment."),
    ("Budget-Stopp: {} $ von {} $ sind ausgegeben, der nächste Aufruf passt nicht mehr hinein. Die Sitzung bleibt gespeichert, du kannst sie fortsetzen, sobald das Budget höher ist (Einstellungen › Lernen).", "Budget stop: ${} of ${} spent, the next call no longer fits. The session stays saved; you can continue once the budget is higher (Settings › Learning)."),
    ("{} Der Aufruf hat {} $ gekostet.", "{} The call cost ${}."),
    ("Keine Antwort.", "No response."),
    ("Der Dienst antwortet mit Status {}.", "The service responded with status {}."),
    ("Die Antwort ist zu groß.", "The response is too large."),
    ("Die Datei ließ sich nicht schreiben.", "Could not write the file."),
    ("Server nicht erreichbar ({}).", "Server not reachable ({})."),
    ("Anmeldung abgelehnt — bitte Zugangsdaten prüfen.", "Sign-in rejected — please check your credentials."),
    ("Ressource nicht gefunden ({}).", "Resource not found ({})."),
    ("Der Sync-Server meldet Status {}.", "The sync server reports status {}."),
    ("Ungültige Sync-Konfiguration: {}", "Invalid sync configuration: {}"),
    ("Ungültiges Sync-Manifest vom Server: {}", "Invalid sync manifest from the server: {}"),
    // lern_core::ki, gefuehrt, kiprobe, web_kachel (their `Display`, sent on as text)
    ("Das KI-Budget reicht nicht: {} $ von {} $ sind ausgegeben. Die Lektion läuft ohne Tutor weiter.", "AI budget exceeded: ${} of ${} spent. The lesson continues without the tutor."),
    ("Die Grenze dieser Verbindung reicht nicht: {} $ von {} $ sind ausgegeben. Du kannst sie unter Einstellungen › Verbindungen erhöhen.", "Connection limit reached: ${} of ${} spent. You can raise it in Settings › Connections."),
    ("Kein Gerätename gesetzt. Setze ihn mit `lern geraet <name>`.", "No device name set. Set it with `lern geraet <name>`."),
    ("Sag kurz, was du lernen willst.", "Say briefly what you want to learn."),
    ("Das Feld ist leer.", "The field is empty."),
    ("Diese Sitzung gibt es nicht.", "This session does not exist."),
    ("Für dieses Fach gibt es noch keine Themen, also keine Grundlage.", "This subject has no topics yet, so there is no basis for an exam."),
    ("Die Antwort passt nicht, es wurde nichts gespeichert: {}", "The response did not match the plan, nothing was saved: {}"),
    // tutor.rs, pruefung.rs
    ("Ohne Schlüssel in der Standard-API-Verbindung bleibt das hier still. Du hinterlegst ihn unter Einstellungen › Verbindungen.", "Without a key in the default API connection this stays silent. You can add one in Settings › Connections."),
    ("Auf diesem System gibt es noch keinen Schlüsselbund für den API-Schlüssel. Der Tutor bleibt aus, die Lektion läuft weiter.", "This system has no keychain for the API key yet. The tutor stays off, the lesson continues."),
    ("Der API-Schlüssel ist gerade nicht lesbar.", "The API key cannot be read right now."),
    ("Der Schlüsselbund des Systems antwortet nicht, darum kann die App den API-Schlüssel weder lesen noch speichern. Der Tutor über das Abo braucht keinen Schlüssel und läuft weiter.", "The system keychain does not respond, so the app can neither read nor save the API key. The tutor on a subscription needs no key and keeps working."),
    ("Gerade läuft keine Lektion.", "No lesson is running right now."),
    ("Der Schlüssel ist leer oder enthält Leerzeichen.", "The key is empty or contains spaces."),
    ("Das Geheimnis darf nicht leer sein.", "The secret must not be empty."),
    ("Dieses Modell oder dieser Aufwand steht nicht zur Wahl.", "This model or effort is not available."),
    ("Eine Lektion ist ungültig.", "A lesson is invalid."),
    ("Diese Quelle gibt es nicht.", "This source does not exist."),
    ("Das Modell dieser Sitzung steht hier nicht zur Wahl.", "The model of this session is not available here."),
    ("Das KI-Budget reicht dafür nicht.", "The AI budget is not enough for this."),
    ("Das Foto ist zu groß (höchstens 2 MB).", "The photo is too large (at most 2 MB)."),
    ("Das KI-Budget reicht für diese Prüfung nicht.", "The AI budget is not enough for this exam."),
    ("Prüfungsmodus aktiv: Der Tutor ist während einer laufenden schriftlichen Probeprüfung stummgeschaltet. Gib die Prüfung ab, um wieder Hilfe zu erhalten.", "Exam mode is on: the tutor is muted during a running written mock exam. Hand in the exam to get help again."),
    // ab_training.rs
    ("`{}` ungültig ({}). Bitte Minitest erneut starten oder ein anderes Modell wählen.", "`{}` is invalid ({}). Please restart the mini test or pick another model."),
    ("unerwarteter Text statt JSON-Objekt für Variante", "unexpected text instead of a JSON object for the variant"),
    ("Antwort enthält kein gültiges Varianten-Objekt. Bitte Minitest erneut starten oder ein anderes Modell wählen.", "Response does not contain a valid variants object. Please restart the mini test or pick another model."),
    ("Antwort enthält keine `variante_a`. Bitte Minitest erneut starten.", "Response is missing `variante_a`. Please restart the mini test."),
    ("Antwort enthält keine `variante_b`. Bitte Minitest erneut starten.", "Response is missing `variante_b`. Please restart the mini test."),
    ("Mindestens eine Variante hat leeres HTML geliefert.", "At least one variant returned empty HTML."),
    ("Das Modell hat die Erzeugung abgelehnt.", "The model refused to generate a response."),
    ("Die Antwort wurde am Token-Limit abgeschnitten. Bitte noch einmal versuchen oder knapperes Feedback geben.", "The response was cut off at the token limit. Please try again or give shorter feedback."),
    ("Das Modell hat keine gültigen A/B-Varianten geliefert.", "The model did not return valid A/B variants."),
    ("„{}“ ist kein Sprachmodell und kann hier nicht genutzt werden.", "“{}” is not a language model and cannot be used here."),
    ("Ungültige A/B-Datei im Vault: {}", "Invalid A/B file in vault: {}"),
    ("Ungültige Vorlage-ID: {}", "Invalid template ID: {}"),
    ("Ungültige G2-Kalibrierungsdatei im Vault: {}", "Invalid G2 calibration file in vault: {}"),
    ("G2-Kalibrierung muss ein JSON-Objekt sein.", "G2 calibration must be a JSON object."),
    ("Vorlagen-HTML darf nicht leer sein.", "Template HTML must not be empty."),
    ("Vorlagen-HTML ist zu groß (maximal {} KB).", "Template HTML is too large (at most {} KB)."),
    ("Benchmark-Datei im Vault ungültig: {}", "Invalid benchmark file in vault: {}"),
    ("Keine Verbindung für den Benchmark gewählt.", "No connection selected for the benchmark."),
    ("Die gewählte Verbindung „{}“ ist nicht mehr vorhanden. Bitte Liste neu laden.", "The selected connection “{}” no longer exists. Please reload the list."),
    ("Benchmark konnte nicht gespeichert werden: {}", "Could not save benchmark: {}"),
    // brett.rs
    ("Diese Datei gibt es nicht.", "This file does not exist."),
    ("Weiterleitung auf eine ungültige oder private Adresse wurde blockiert.", "A redirect to an invalid or private address was blocked."),
    ("Zu viele Weiterleitungen.", "Too many redirects."),
    ("„{}“ ist keine ID.", "“{}” is not an ID."),
    ("{} ist keine Kennung", "{} is not an identifier"),
    ("Dieses Lösungsblatt gibt es auf diesem Gerät nicht.", "This solution sheet does not exist on this device."),
    ("Das Lösungsblatt ist zu groß, um es als PDF zu speichern.", "The solution sheet is too large to save as a PDF."),
    ("Eine Seite ist kein Base64: {}", "A page is not Base64: {}"),
    ("Die URL ist ungültig. Erlaubt sind nur öffentliche http- und https-Adressen.", "The URL is invalid. Only public http and https addresses are allowed."),
    ("Die URL zeigt auf eine private oder lokale Adresse und wird blockiert.", "The URL points to a private or local address and is blocked."),
    ("Die Adresse konnte nicht aufgelöst werden.", "The address could not be resolved."),
    // dateien.rs
    ("Dieser Vault ist auf diesem Gerät nicht eingerichtet.", "This vault is not set up on this device."),
    ("Ungültige Zeichen im Drive-Befehl.", "Invalid characters in Drive command."),
    ("Mit systemctl ist über die App nur `systemctl --user start <dienst>.service` erlaubt.", "With systemctl the app only allows `systemctl --user start <service>.service`."),
    ("Mit rclone sind über die App nur die Unterbefehle `bisync`, `sync` und `copy` erlaubt.", "With rclone the app only allows the subcommands `bisync`, `sync` and `copy`."),
    ("Optionen für rclone sind über die App nicht erlaubt; bitte über `lern` oder einen systemd-Dienst setzen.", "Options for rclone are not allowed in the app; please set them with `lern` or a systemd service."),
    ("Mit rclone erwartet die App genau Unterbefehl, Quelle und Ziel ohne Optionen; andere Befehle bitte über `lern` setzen.", "With rclone the app expects exactly a subcommand, source and destination without options; please set other commands with `lern`."),
    ("Mit rclone erwartet die App genau ein Remote (`Name:Pfad` aus Buchstaben, Ziffern, `_`, `-`) und einen lokalen Ordner; andere Befehle bitte über `lern` setzen.", "With rclone the app expects exactly one remote (`name:path` of letters, digits, `_`, `-`) and one local folder; please set other commands with `lern`."),
    ("Über die App sind nur `rclone` (bisync/sync/copy) oder `systemctl --user start <dienst>.service` erlaubt; andere Befehle bitte über `lern` setzen.", "The app only allows `rclone` (bisync/sync/copy) or `systemctl --user start <service>.service`; please set other commands with `lern`."),
    // sicherung.rs, update.rs
    ("Dieses Backup gehört zu einem anderen Vault; nichts geändert.", "This backup belongs to another vault; nothing was changed."),
    ("Dieser Vault hat keine lesbare ID mehr, darum lässt sich kein Backup zuordnen; nichts geändert.", "This vault no longer has a readable ID, so no backup can be matched; nothing was changed."),
    ("Im Backup ist kein Vault (vault.json fehlt); nichts geändert.", "The backup contains no vault (vault.json is missing); nothing was changed."),
    ("Im Backup stehen Konfliktmarken, in: {}; nichts geändert.", "The backup contains conflict markers in: {}; nothing was changed."),
    ("Das Backup gibt es nicht mehr; nichts geändert.", "The backup no longer exists; nothing was changed."),
    ("Wiederherstellen fehlgeschlagen: {}", "Restore failed: {}"),
    ("Keine Release-Version: {}", "Not a release version: {}"),
    ("Ungültige Update-Adresse: {}", "Invalid update URL: {}"),
    ("Keine Verbindung", "No connection"),
    ("Signatur passt nicht", "Signature does not match"),
    ("Release nicht gefunden", "Release not found"),
    ("Kein passendes Paket für dieses System", "No matching package for this system"),
    ("Berechtigung verweigert", "Permission denied"),
    ("Installation fehlgeschlagen", "Installation failed"),
    ("Update fehlgeschlagen", "Update failed"),
    ("v{} ist für dieses System nicht installierbar.", "v{} cannot be installed on this system."),
    // sync_v2.rs
    ("Sync-Konfiguration ließ sich nicht lesen: {}", "The sync configuration could not be read: {}"),
    ("Die Sync-Konfiguration ist beschädigt und ließ sich nicht lesen.", "The sync configuration is damaged and could not be read."),
    ("Der Sync-Takt muss mindestens {} Sekunden betragen.", "The sync interval must be at least {} seconds."),
    ("Bitte gib einen S3/R2-Endpoint an.", "Please enter an S3/R2 endpoint."),
    ("Bitte gib einen S3/R2-Bucket an.", "Please enter an S3/R2 bucket."),
    ("Bitte gib eine Access-Key-ID an.", "Please enter an access key ID."),
    ("Bitte gib eine WebDAV-Adresse an.", "Please enter a WebDAV address."),
    ("Bitte gib einen WebDAV-Benutzernamen an.", "Please enter a WebDAV user name."),
    ("Sync-Konfiguration ließ sich nicht kodieren: {}", "The sync configuration could not be encoded: {}"),
    ("Sync-Konfiguration ließ sich nicht speichern: {}", "The sync configuration could not be saved: {}"),
    ("Sync v2 ist derzeit ausgeschaltet.", "Sync v2 is currently switched off."),
    ("Der Ordner .sync-v2 ist eine Verknüpfung (Symlink), kein Sync.", "The folder .sync-v2 is a symlink, no sync."),
    ("Binärkonflikte können nicht als Textkonflikt gelöst werden.", "Binary conflicts cannot be resolved as text conflicts."),
    ("Binärdateien lassen sich nicht absatzweise zusammenführen.", "Binary files cannot be merged paragraph by paragraph."),
    ("Die Datei „{}“ ist auf dem Sync-Ziel nicht mehr vorhanden.", "The file “{}” no longer exists on the sync destination."),
    ("Die lokale Datei „{}“ wurde nicht gefunden.", "The local file “{}” was not found."),
    ("Lokale Datei „{}“ ließ sich nicht lesen: {}", "The local file “{}” could not be read: {}"),
    ("Ungültiger Wiederherstellungs-Schlüssel.", "Invalid recovery key."),
    ("Im Schlüsselbund ist kein Sync-Geheimnis gespeichert.", "There is no sync secret in the keychain."),
    ("E2E-Verschlüsselung ist aktiv, aber kein Wiederherstellungs-Schlüssel im Schlüsselbund.", "End-to-end encryption is on, but there is no recovery key in the keychain."),
    ("Gespeicherter E2E-Schlüssel ist ungültig.", "The stored end-to-end key is invalid."),
    ("Im Schlüsselbund ist bereits ein E2E-Schlüssel gespeichert. Entferne ihn zuerst, bevor ein neuer erzeugt wird.", "There already is an end-to-end key in the keychain. Remove it first before creating a new one."),
    // kamera.rs, liveblick.rs
    ("Kamera-Kalibrierung lesen: {}", "Read camera calibration: {}"),
    ("Kamera-Kalibrierung ungültig: {}", "Invalid camera calibration: {}"),
    ("Ungültige Kamera-Kennung.", "Invalid camera ID."),
    ("Drehung muss 0, 90, 180 oder 270 Grad sein.", "Rotation must be 0, 90, 180 or 270 degrees."),
    ("Kamera-Kalibrierung serialisieren: {}", "Serialize camera calibration: {}"),
    ("Kamera-Kalibrierung speichern: {}", "Save camera calibration: {}"),
    ("Bilddaten überschreiten das Größenlimit (max. 16 MB Base64).", "Image data exceeds the size limit (max. 16 MB Base64)."),
    ("Leere Bilddaten erhalten.", "Received empty image data."),
    ("Ungültige Base64-Bilddaten.", "Invalid Base64 image data."),
    ("Whiteboard-Foto speichern: {}", "Save whiteboard photo: {}"),
    ("Noch kein Whiteboard-Bild zum Speichern vorhanden.", "There is no whiteboard image to save yet."),
    ("Keine Live-Quelle aktiv.", "No live source active."),
    ("Fremde Fenster und Bildschirm-Ausschnitte kann Brainfog hier noch nicht aufnehmen. Nutze das Schreibblatt oder den Boox-Ordner.", "Brainfog cannot capture other windows or parts of the screen here yet. Use the scratchpad or the Boox folder."),
    ("Das Bild ist größer als 20 MB.", "The image is larger than 20 MB."),
    ("Das Bild ist nicht lesbar.", "The image cannot be read."),
    ("Der Boox-Ordner liefert seine Bilder selbst.", "The Boox folder supplies its own images."),
    ("Pausiert: Brainfog schaut gerade nicht hin.", "Paused: Brainfog is not watching right now."),
    ("Auf dem Schreibblatt ist noch nichts angekommen.", "Nothing has arrived on the scratchpad yet."),
    // sprache.rs, mikrofon.rs, lern_sprache
    ("Spracherkennung ist in diesem Build nicht eingebaut.", "Speech recognition is not included in this build."),
    ("Das Sprachmodell fehlt. Lade es einmal unter Einstellungen › Sprache.", "The speech model is missing. Download it once in Settings › Tutor & Voice."),
    ("Ich habe nichts gehört. Prüfe, ob das Mikrofon an ist und die App es benutzen darf.", "I did not hear anything. Check that the microphone is on and the app may use it."),
    ("Es läuft schon eine Aufnahme.", "A recording is already running."),
    ("Es läuft keine Aufnahme.", "No recording is running."),
    ("Gemini Transcribe ist noch nicht verbunden. Bitte wähle in den Einstellungen Lokal oder ElevenLabs.", "Gemini Transcribe is not connected yet. Please pick Local or ElevenLabs in the settings."),
    ("ElevenLabs Scribe nicht verfügbar ({}) – höre lokal.", "ElevenLabs Scribe is not available ({}) – listening locally."),
    ("Verbindung unerwartet beendet", "connection closed unexpectedly"),
    ("Keine Verbindung zum Download. Prüfe das Netz und versuch es noch einmal.", "No connection for the download. Check your network and try again."),
    ("Das Modell ließ sich nicht laden: {}", "The model could not be downloaded: {}"),
    ("Das Modell wird schon geladen.", "The model is already downloading."),
    ("Unbekanntes Modell: {}", "Unknown model: {}"),
    ("Gerade wird ein Modell geladen. Lösche danach.", "A model is currently downloading. Delete afterwards."),
    ("Das Modell ließ sich nicht löschen: {}", "The model could not be deleted: {}"),
    ("Es wurde kein Mikrofon gefunden. Schließ eins an oder wähle in den Systemeinstellungen ein Eingabegerät.", "No microphone was found. Connect one or pick an input device in the system settings."),
    ("Die App darf das Mikrofon nicht benutzen. Erlaube es unter Windows in Einstellungen › Datenschutz und Sicherheit › Mikrofon für Desktop-Apps.", "The app may not use the microphone. On Windows, allow it in Settings › Privacy & security › Microphone for desktop apps."),
    ("Das Mikrofon ist gerade belegt. Beende die andere Aufnahme und versuch es noch einmal.", "The microphone is in use. Stop the other recording and try again."),
    ("Das Mikrofon ließ sich nicht öffnen: {}", "The microphone could not be opened: {}"),
    ("Das Sprachmodell ist unvollständig oder beschädigt ({}). Lade es unter Einstellungen › Tutor & Stimme neu.", "The speech model is incomplete or damaged ({}). Reload it in Settings › Tutor & Voice."),
    ("Die Spracherkennung ist fehlgeschlagen: {}", "Speech recognition failed: {}"),
    ("Die Modelldatei ließ sich nicht schreiben: {}", "Could not write the model file: {}"),
    // lern_core::rss
    ("Unter dieser Adresse liegt kein lesbarer RSS- oder Atom-Feed.", "There is no readable RSS or Atom feed at this address."),
    ("Diesen Feed gibt es nicht mehr.", "This feed no longer exists."),
    ("Dieser Artikel ist nicht mehr da, der Feed nennt ihn nicht mehr.", "This article is gone; the feed no longer lists it."),
    ("Diesen Feed hast du schon abonniert.", "You already subscribe to this feed."),
    ("Mehr als 50 Feeds gehen nicht. Bestell zuerst einen ab.", "More than 50 feeds are not possible. Unsubscribe from one first."),
    ("Diese Seite liefert keinen Lesetext. Öffne das Original im Browser.", "This page provides no reader text. Open the original in the browser."),
    // "Gemini: <sentence>", "Keine Verbindung: <raw error>". Last, so whole sentences go first.
    ("{}: {}", "{}: {}"),
];

/// The sentence in the language of the window. What the table does not know (texts of git, the
/// system or a provider) stays as it is.
pub(crate) fn uebersetze(sprache: &str, text: String) -> String {
    if crate::normalisiere_sprache(sprache) == "en" {
        englisch(&text).unwrap_or(text)
    } else {
        text
    }
}

/// [`uebersetze`] for the result of a command.
pub(crate) fn lokal<T>(sprache: &str, ergebnis: Result<T, String>) -> Result<T, String> {
    ergebnis.map_err(|e| uebersetze(sprache, e))
}

/// [`lokal`] for a command that needs `?` and `.await` on the way.
pub(crate) async fn lokal_async<T>(
    sprache: &str,
    befehl: impl std::future::Future<Output = Result<T, String>>,
) -> Result<T, String> {
    lokal(sprache, befehl.await)
}

fn englisch(text: &str) -> Option<String> {
    SAETZE.iter().find_map(|(de, en)| {
        let details = details(de, text)?;
        let mut teile = en.split("{}");
        let mut aus = teile.next().unwrap_or_default().to_string();
        for (detail, teil) in details.iter().zip(teile) {
            aus.push_str(&englisch(detail).unwrap_or_else(|| detail.to_string()));
            aus.push_str(teil);
        }
        Some(aus)
    })
}

/// What stands at each `{}` if `text` has the form of `muster`.
fn details<'a>(muster: &str, text: &'a str) -> Option<Vec<&'a str>> {
    let (kopf, rest_muster) = match muster.split_once("{}") {
        None => return (muster == text).then(Vec::new),
        Some(m) => m,
    };
    let mut rest = text.strip_prefix(kopf)?;
    let mut gefunden = Vec::new();
    let mut teile = rest_muster.split("{}").peekable();
    while let Some(teil) = teile.next() {
        let ende = if teile.peek().is_none() {
            rest.strip_suffix(teil)?.len()
        } else {
            rest.find(teil)?
        };
        if ende == 0 {
            return None;
        }
        gefunden.push(&rest[..ende]);
        rest = &rest[ende + teil.len()..];
    }
    Some(gefunden)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translates_whole_sentences_details_and_nested_sentences() {
        let en = |t: &str| uebersetze("en", t.to_string());
        assert_eq!(
            en(lern_ki_http::OHNE_KEY),
            "Without an API key the tutor stays silent. You can add one in Settings › Connections."
        );
        assert_eq!(en("Unbekannte Stufe \"x\"."), "Unknown level \"x\".");
        assert_eq!(
            en("„Stimme“ ist kein Sprachmodell und kann hier nicht genutzt werden."),
            "“Stimme” is not a language model and cannot be used here."
        );
        assert_eq!(
            en("Das KI-Budget reicht nicht: 1.50 $ von 2.00 $ sind ausgegeben. Die Lektion läuft ohne Tutor weiter."),
            "AI budget exceeded: $1.50 of $2.00 spent. The lesson continues without the tutor."
        );
        assert_eq!(
            en("Das Modell ließ sich nicht laden: Keine Antwort."),
            "The model could not be downloaded: No response."
        );
        assert_eq!(en("fatal: bad object HEAD"), "fatal: bad object HEAD");
        assert_eq!(uebersetze("de", "Keine Antwort.".into()), "Keine Antwort.");
    }

    /// A German sentence reworded at its source would silently come out German again.
    #[test]
    fn every_german_sentence_still_stands_in_its_source() {
        let wurzel = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut quellen = String::new();
        for datei in [
            "src/lib.rs",
            "src/ab_training.rs",
            "src/brett.rs",
            "src/dateien.rs",
            "src/kamera.rs",
            "src/liveblick.rs",
            "src/mikrofon.rs",
            "src/pruefung.rs",
            "src/sicherung.rs",
            "src/sprache.rs",
            "src/sync_v2.rs",
            "src/tutor.rs",
            "src/update.rs",
            "src/verbindungen.rs",
            "../../crates/lern-core/src/gefuehrt.rs",
            "../../crates/lern-core/src/ki.rs",
            "../../crates/lern-core/src/kiprobe.rs",
            "../../crates/lern-core/src/rss.rs",
            "../../crates/lern-core/src/tiefe.rs",
            "../../crates/lern-core/src/verbindungen.rs",
            "../../crates/lern-core/src/web_kachel.rs",
            "../../crates/lern-ki-http/src/abruf.rs",
            "../../crates/lern-ki-http/src/chatgpt_anmeldung.rs",
            "../../crates/lern-ki-http/src/eigener_server.rs",
            "../../crates/lern-ki-http/src/lib.rs",
            "../../crates/lern-ki-http/src/panel.rs",
            "../../crates/lern-ki-http/src/sync_transport.rs",
            "../../crates/lern-sprache/src/lib.rs",
        ] {
            quellen.push_str(&std::fs::read_to_string(wurzel.join(datei)).unwrap());
        }
        let quellen = platzhalter(&zeilen_verbinden(&quellen));
        let fehlt: Vec<_> = SAETZE
            .iter()
            .filter(|(de, _)| !quellen.contains(&format!("\"{de}\"")))
            .collect();
        assert!(fehlt.is_empty(), "nicht (mehr) in der Quelle: {fehlt:#?}");
        for (de, en) in SAETZE {
            assert_eq!(de.matches("{}").count(), en.matches("{}").count(), "{de}");
        }
    }

    /// `"a \⏎   b"` is the string `"a b"`.
    fn zeilen_verbinden(text: &str) -> String {
        let mut teile = text.split("\\\n");
        let mut aus = teile.next().unwrap_or_default().to_string();
        for teil in teile {
            aus.push_str(teil.trim_start());
        }
        aus
    }

    /// `{e}`, `{key:?}` and `{0:.2}` become `{}`.
    fn platzhalter(text: &str) -> String {
        let mut aus = String::new();
        let mut rest = text;
        while let Some((vor, nach)) = rest.split_once('{') {
            aus.push_str(vor);
            aus.push('{');
            rest = match nach.split_once('}') {
                Some((name, danach)) if !name.contains(['\n', '"', '{']) => {
                    aus.push('}');
                    danach
                }
                _ => nach,
            };
        }
        aus.push_str(rest);
        aus
    }
}
