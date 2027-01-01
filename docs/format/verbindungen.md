# Verbindungen des Tutors

Neu seit 11. 11. („API-Key oder Abo sind einfach mehrere Verbindungen, die man machen kann. Beim Tutor stellt man ein: ich nehme die und die Verbindung, und bei der Verbindung ist hinterlegt, welche Modelle wofür.“)

Eine **Verbindung** ist ein Weg zu einem Modell: ein API-Schlüssel, ein Abo. Es kann mehrere geben, auch mehrere derselben Art. Der freie und der geführte Tutor nennen je eine Verbindung.

## Ort

`verbindungen.json` im Datenordner der App (`app_data_dir`, oder der Ordner aus `LERN_APP_DATEN`). **Nicht im Vault und nicht im Sync**: Was auf einem Gerät geht (ein angemeldetes `claude`, ein Schlüssel im Schlüsselbund), gilt nur dort. Hübsch formatiert, Schlüssel sortiert, atomar geschrieben.

Geheimnisse stehen nie in der Datei. Eine Verbindung mit Schlüssel nennt nur den Eintrag im Schlüsselbund des Systems (Dienst `lernplattform`, Konto aus `schluessel`).

## Aufbau

```json
{
  "schema": "verbindungen/1",
  "tutoren": {
    "frei": "abo",
    "gefuehrt": "api"
  },
  "verbindungen": [
    {
      "art": "anthropic-api",
      "id": "api",
      "modelle": { "normal": "claude-opus-5-5", "schnell": "claude-sonnet-5-5" },
      "name": "API-Schlüssel",
      "schluessel": "anthropic-api-key"
    },
    {
      "art": "claude-abo",
      "id": "abo",
      "modelle": { "normal": "claude-opus-5-5", "schnell": "claude-sonnet-5-5" },
      "name": "Claude-Abo"
    }
  ]
}
```

Je Verbindung:
- **`id`**: fest, eindeutig in der Datei, nur Buchstaben, Ziffern und `-`. Ändert sich beim Umbenennen nicht.
- **`name`**: was die Oberfläche zeigt, frei wählbar, nicht leer.
- **`art`**: wer antwortet und wie. Gebaut sind:
  - `anthropic-api`: die Messages API mit einem eigenen Schlüssel. Kostet je Aufruf, deshalb gilt das KI-Budget (siehe unten).
  - `openai-api`: ChatGPT über die Responses API (`store: false`) mit einem eigenen Schlüssel, vorerst nur für den freien Tutor. Kostet je Aufruf, KI-Budget gilt.
  - `openai-abo`: ChatGPT über das Abo („Sign in with ChatGPT“, OAuth mit PKCE), vorerst nur für den freien Tutor. Kostet je Aufruf nichts, kein Budget.
  - `google-api`: Gemini über `generateContent` mit einem eigenen Schlüssel, vorerst nur für den freien Tutor. Kostet je Aufruf, KI-Budget gilt. Nur mit einem Schlüssel aus einem Projekt mit Abrechnung nutzen, denn in der kostenlosen Stufe nutzt Google die Eingaben für seine Produkte.
  - `openrouter`: OpenRouter über die OpenAI-kompatible Responses API (`https://openrouter.ai/api/v1`, `store: false`) mit einem eigenen Schlüssel. Kostet je Aufruf, KI-Budget gilt.
  - `claude-abo`: das lokale `claude` (Claude Code) mit seiner Anmeldung, nur in einer App mit dem Feature `abo-motor` (das Linux-Release seit v0.6.0, `scripts/release-lokal.sh`). Kostet je Aufruf nichts, kein Budget.
  - `eigener-server` (additiv): ein eigener Modell-Server auf diesem Rechner, im Heimnetz oder entfernt (Ollama, LM Studio, llama.cpp, vLLM) über die OpenAI-kompatible Schnittstelle. Kostet je Aufruf nichts, kein Budget. Siehe „Eigener Modell-Server“.
  - `elevenlabs` (0.6.5): Ohr und Stimme, kein Gehirn. ElevenLabs Scribe Echtzeit (Spracherkennung) und Eleven v4 Turbo (Stimme: Deutsch Helmut Stieglbauer, Englisch Michael C. Vincent) mit einem eigenen Schlüssel. Kein Tutor darf sie nennen; sie steht nicht in der Wahl des Gehirns. Kosten zählen getrennt vom Budget des Gehirns. `modelle` ist bedeutungslos.
- **`modelle`**: welches Modell wofür. `normal` nimmt der Tutor zum Vorbereiten (Lektion und Übung, 0.8 S2), `schnell` fürs Gespräch; eine neue geführte Sitzung bietet weiter `normal` (vorgewählt) und `schnell` an. Optionales `auswahl` (bei `openrouter`): eigene Liste gültiger Modell-IDs; ist sie gesetzt, zeigen die Modell-Auswahlen nur diese Modelle (plus aktives `normal`/`schnell`) statt aller eingebauten Vorschläge. Gültig sind die Modelle der Art (für `anthropic-api` und `claude-abo`: `claude-fable-5-2`, `claude-opus-5-5`, `claude-sonnet-5-5`, `claude-haiku-5-5`; für `openai-api` und `openai-abo`: `gpt-6.1-sol`, `gpt-6-luna`, `gpt-6.2-sol`, `gpt-6.2-astra`, `gpt-6.1-terra`, `gpt-6-astra`; für `google-api`: `gemini-4-argon`, `gemini-3.8-flash`, `gemini-4-neon`, `gemini-4-carbon`, `gemini-helium`, `gemini-3.5-flash-lite`; für `openrouter`: jede freie Modell-ID, die `openrouter_modell_gueltig` erfüllt — nicht leer, höchstens 128 Zeichen, nur ASCII-Buchstaben, Ziffern und `/`, `-`, `_`, `.`, `:`, kein führender oder abschließender Slash und kein `//`, z. B. `anthropic/claude-sonnet-4`).
- **`schluessel`** (`anthropic-api`, `openai-api`, `google-api`, `openrouter` und `elevenlabs`): Konto im Schlüsselbund. Die erste `anthropic-api`-Verbindung nutzt `anthropic-api-key`, den Eintrag, den Korrektur, KI-Probeprüfung, Blatt-Lesen und das Lektions-Panel weiter nehmen; die Oberfläche nennt sie **Standard-API-Verbindung**, dort setzt man diesen Schlüssel (ein eigenes Feld „KI-Schlüssel“ gibt es nicht mehr), und sie lässt sich nicht löschen. Weitere `anthropic-api`-Verbindungen bekommen `anthropic-api-key-<id>` über `konto_fuer`; jede `openai-api`-Verbindung bekommt `openai-api-key-<id>` über `openai_konto_fuer`, jede `google-api`-Verbindung bekommt `google-api-key-<id>` über `google_konto_fuer`, jede `openrouter`-Verbindung bekommt `openrouter-api-key-<id>` über `openrouter_konto_fuer` und jede `elevenlabs`-Verbindung bekommt `elevenlabs-api-key-<id>` über `elevenlabs_konto_fuer` (nie `anthropic-api-key` oder `anthropic-api-key-<id>`). Gibt es keine `anthropic-api`-Verbindung mit `anthropic-api-key` mehr, bekommt die nächste neue `anthropic-api`-Verbindung ihn. Löschen einer Verbindung entfernt ihren Eintrag, nie `anthropic-api-key`. `openai-abo` trägt kein `schluessel`-Feld; alle `openai-abo`-Verbindungen teilen sich im Schlüsselbund (Dienst `lernplattform`, Konto `openai-abo-token`) einen JSON-Eintrag mit Refresh-Token, `client_id` und (falls bekannt) `email`. Das Zugangs-Token bleibt nur im Speicher, weil ein JWT allein über die 1280 Zeichen kommen kann, die der Windows-Schlüsselbund erlaubt; nach jedem Start wird es einmal erneuert.
- Fehlt `modelle` (oder einer der Zwecke), gilt `normal` Opus 5.5 und `schnell` Sonnet 5.5; die Datei bleibt lesbar.

`tutoren`:
- **`frei`**: die Verbindung des freien Tutors (Gespräch).
- **`vorbereiten`** (0.8, S2, additiv): die Verbindung zum Vorbereiten von Lektion und Übung. **Fehlt sie, gilt dieselbe wie `frei`** (Vorgabe).
- **`gefuehrt`**: die des geführten Tutors. **Fehlt sie, gilt dieselbe wie `frei`** (Vorgabe).
- **`frei_aufwand`** (0.7, K8, additiv): die Denkstufe des freien Tutors (Gespräch), `auto`, `low`, `medium` oder `high`, auf jeder Verbindung (Messages API `output_config.effort`, Claude-Abo `--effort`, ChatGPT `reasoning.effort`, Gemini `thinkingConfig.thinkingLevel`). Bei `auto` (Standard, wenn das Feld fehlt oder unbekannt ist) wählt der Tutor die Stufe je Zug über den Klassifizierer; `low`, `medium` und `high` gelten fest.
- **`vorbereiten_aufwand`** (0.8.22, VB1, additiv): die Denkstufe zum Vorbereiten von Lektionen und Übungen sowie für Korrektur und KI-Probeprüfung, `low`, `medium` oder `high`. Fehlt sie oder ist sie unbekannt, gilt `medium`.

Auf oberster Ebene (additiv):
- **`fallback.aktiv`** (0.8.88, #3035, optionaler Wahrheitswert): schaltet das automatische Ausweichen auf andere Verbindungen bei Limit, Ausfall oder fehlendem Schlüssel ein oder aus. Fehlt das Feld (oder der ganze Block `fallback`), gilt `true` (bisheriges Verhalten). Bei `false` wird direkt die Fehlermeldung der gewählten Verbindung zurückgegeben.
- **`decision_router`** (0.8.59, DR2636, optionaler Wahrheitswert): schaltet den schnellen Gemini-Decision-Router vor dem Live-Assembler ein oder aus. Fehlt das Feld, gilt `true` (aktiv, sobald mindestens eine `google-api`-Verbindung einen Schlüssel hat und das KI-Budget reicht; sonst lautloser 0-ms-Rückfall auf die lokale Heuristik).

**Zahnrad im Tutor-Fenster (0.7, K8; getrennt in 0.8, S2):** je eine Auswahl für **Gespräch** (schnell) und **Vorbereiten** (stark) aus allen Modellen aller Verbindungen, deren Art ein Gehirn ist und die diese Fassung ausführen kann (also nie `elevenlabs`), dazu die Denkstufe. Gespräch setzt `tutoren.frei` auf die Verbindung, `modelle.schnell` dieser Verbindung auf das Modell und `frei_aufwand` (`tutor_frei_waehlen`, `waehle_frei`); fehlten `tutoren.gefuehrt` oder `tutoren.vorbereiten`, behalten sie die bisherige Verbindung von `frei`. Vorbereiten setzt `tutoren.vorbereiten` und `modelle.normal` (`tutor_vorbereiten_waehlen`, `waehle_vorbereiten`).

**Dieselbe Wahl in den Einstellungen (0.8.22, MR1):** Einstellungen › Verbindungen › „Wer nutzt welche Verbindung“ zeigt unter „Modell und Denkstufe“ dieselben zwei Zeilen wie das Zahnrad (Gespräch, Vorbereitung); beide schreiben über dieselben Befehle dieselben Felder. Der geführte Tutor hat kein eigenes Modell in der Datei: Er wählt es je Sitzung.

**Limit (0.8.22, AW1):** Meldet eine Verbindung ein Limit (Abo leer, Quote, 429; erkannt im Code in `lern_core::limit`), probiert der freie Tutor (Gespräch und Vorbereitung) dieselbe Runde auf der nächsten Verbindung in der Reihenfolge dieser Datei, die ein Gehirn ist, und sagt es in der Hinweiszeile („Weiter mit …“). Die leere Verbindung wird übersprungen, bis ihr Limit endet (die Zeit der Meldung, sonst 30 Minuten); das merkt sich die App nur, solange sie läuft, nichts davon steht in der Datei. Andere Fehler wechseln nie. Geführter Tutor und Live wechseln noch nicht.

Nennt ein Tutor keine oder eine nicht vorhandene Verbindung, sagt er ruhig: „Für diesen Tutor ist keine Verbindung eingestellt …“ und bleibt grau.

## Eigener Modell-Server

```json
{
  "adresse": "http://localhost:11434",
  "art": "eigener-server",
  "id": "heim",
  "modelle": { "auswahl": ["qwen3:8b", "llama3.2:3b"], "normal": "qwen3:8b", "schnell": "llama3.2:3b" },
  "name": "Ollama",
  "schluessel": "eigener-server-key-heim"
}
```

- **`adresse`** (Pflicht): `http` oder `https`, Host, Port, optional ein Pfad; ohne das `/v1` am Ende (die App schneidet es ab). Keine Zugangsdaten, keine Parameter. `localhost` und private Netze (auch Namen ohne Punkt, `.local`, Tailscale) sind der Normalfall. Öffentliche Adressen über `http` gehen nur ohne Schlüssel, und die Einstellungen warnen dauerhaft. Gesetzt wird sie nur in den Einstellungen, nie aus Inhalten des Vaults oder eines Modells.
- **`schluessel`** (optional): Konto `eigener-server-key-<id>` (`eigener_server_konto_fuer`), nur wenn der Server einen Schlüssel verlangt. Ändert sich die Adresse, löscht die App den alten Eintrag vor dem Speichern: Ein Schlüssel gilt nur für den Server, für den er eingegeben wurde. Umleitungen folgt die App nie.
- **`modelle.auswahl`**: die Sprachmodelle, die der Server bei „Verbindung prüfen“ genannt hat (`GET /v1/models`, ohne Einbettungsmodelle). `normal` und `schnell` sind daraus; es gibt keine eingebaute Liste. Modell-IDs sind frei (höchstens 256 Zeichen, keine Steuerzeichen). Eine ID, die der Server nicht mehr nennt, bleibt als „nicht mehr auf dem Server“ stehen.
- Gefragt wird `POST /v1/chat/completions` als Strom. Die Denkstufe wird nicht gesendet. Meldet der Server Token, zählen sie mit 0 €.
- **Kein Ausweichen:** Fällt der Server aus, sagt die App das. Was für ihn bestimmt war, geht weder über den Limit-Wechsel noch über den Decision-Router oder die Standard-API-Verbindung an einen Anbieter. Löschen lässt sich die Verbindung erst, wenn kein Tutor sie mehr nutzt (`pruefe_loeschen`; auch ein leerer Platz, der `frei` folgt, zählt); die Meldung nennt, wo sie noch gewählt ist. Ist sie die einzige Verbindung mit Sprachmodell, geht das Löschen immer: Dann gibt es nichts, wohin etwas wandern könnte. Umgekehrt darf der Limit-Wechsel von einem Anbieter zum eigenen Server gehen; kann der nicht antworten (aus, falsch eingerichtet, Anfrage abgelehnt, Abbruch vor dem ersten Wort), geht es mit der nächsten erlaubten Verbindung weiter. Nach dem ersten Wort antwortet keine zweite Verbindung.

Ältere Fassungen der App behandeln die Art wie jede unbekannte: Die Verbindung bleibt stehen, ist dort aber nicht wählbar.

## Aktuelle Modelllisten (0.8.89, #3010)

Neben dieser Datei liegt `modelle-cache.json` (Schema `modelle-cache/1`): je Art (`anthropic-api`, `openai-api`, `google-api`, `openrouter`) die zuletzt vom Anbieter geholte Modellliste (`id`, `name`) und der Zeitpunkt (`abgerufen`, Unix-Sekunden). Keine Schlüssel, nichts Persönliches. Die App holt eine Liste beim Start und beim Öffnen von Einstellungen › Verbindungen im Hintergrund neu, wenn sie fehlt oder älter als 24 Stunden ist; „Modelle aktualisieren“ holt alle sofort. Geholt wird über den offiziellen Listen-Endpunkt (Anthropic und OpenAI `GET /v1/models`, Gemini `GET /v1beta/models`, OpenRouter `GET /api/v1/models`, öffentlich), gefiltert auf Chat-Modelle (keine Embeddings, Sprache, Bilder, Moderation).

Die Auswahl zeigt je Verbindung zuerst die eingebaute Liste, dann die geholten Modelle, die dort fehlen (in den Einstellungen mit „vom Anbieter“); die Abos nehmen die Liste ihrer API. Ein gespeichertes Modell, das der Anbieter nicht mehr nennt, bleibt sichtbar (als „nicht mehr verfügbar“). Schlägt ein Abruf fehl (offline, Zeitüberschreitung, Schlüssel fehlt oder abgelehnt), bleibt die letzte gute Liste, sonst gilt die eingebaute. OpenRouter behält seine eigene Liste (`modelle.auswahl`); der Katalog dient nur als Vorschlag beim Hinzufügen. Fehlt die Datei oder ist sie unlesbar, gilt sie als leer.

## Spätere Arten

Das Format ist offen: `art` ist ein Text, und Felder, die diese Version nicht kennt, bleiben beim Schreiben erhalten, überall in der Datei (oben, in `tutoren`, in jeder Verbindung und in `modelle`). Eine Verbindung, deren Art diese Fassung der App nicht ausführen kann (unbekannte Art, oder `claude-abo` ohne Feature `abo-motor`), bleibt in der Liste stehen, ist aber nicht wählbar (Zustand „nicht in diesem Build“). Geplant: `antigravity` und `sprache` (Live-Transkript; dafür kommt ein weiterer Zweck neben `normal` und `schnell`).

**Budget je Verbindung:** steht nicht hier, sondern im Vault unter der `id` der Verbindung (`ki.json`, `budget_je_verbindung`, siehe `docs/format/ki-budget.md`), weil Ausgaben und Budget über alle Geräte zählen. Für alle Verbindungen mit Kosten je Aufruf gilt zusätzlich das gemeinsame Budget. Ein `budget_usd` in dieser Datei (von Hand geschrieben) bleibt erhalten, wird aber nicht geprüft.

## Unlesbare Datei

Ist die Datei kein gültiges JSON in dieser Form oder steht in `schema` etwas anderes als `verbindungen/1`, bleibt die App bedienbar: Die Tutoren sagen ruhig, dass die Verbindungen nicht lesbar sind, und gespeichert wird nichts. Einstellungen › Verbindungen bietet einen Weg zurück, „Verbindungen neu anlegen“: Die Datei wird in `verbindungen.kaputt-<JJJJ-MM-TT>.json` umbenannt (ist der Name vergeben, mit `-2`, `-3`, …), nichts wird gelöscht, und eine neue Datei entsteht wie bei der Migration. Die Schlüssel im Schlüsselbund bleiben, wo sie sind.

## Migration

Fehlt die Datei, legt die App sie beim ersten Start an (bevor ein Tutor seinen Stand liest), aus dem, was bis dahin auf dem Gerät galt:
- immer eine Verbindung `api` („API-Schlüssel“, `anthropic-api`, Schlüssel `anthropic-api-key`, also der bisherige Schlüssel ohne erneute Eingabe). `normal` ist Opus 5.5 (bisher fest im freien Tutor). `schnell` ist das bisherige Standard-Modell geführter Sitzungen dieses Geräts (`lern.tutorModell` im Fenster), wenn es ein anderes war, sonst Sonnet 5.5. Danach liest die App diesen Wert nicht mehr: Eine neue geführte Sitzung beginnt immer mit `normal` der Verbindung.
- mit Feature `abo-motor` eine Verbindung `abo` („Claude-Abo“), `normal` ist das bisher gewählte Abo-Modell (`opus` → Opus 5.5, `sonnet` → Sonnet 5.5).
- `tutoren.frei` ist `abo`, wenn der freie Tutor bisher über das Abo lief, sonst `api`. Lief er über das Abo, steht `tutoren.gefuehrt` ausdrücklich auf `api`, denn der geführte Tutor lief bisher immer über den Schlüssel.

Bis die Datei geschrieben ist, gilt dieselbe Fassung ohne die Angaben des Geräts (nur `api`, und mit Feature `abo`).
