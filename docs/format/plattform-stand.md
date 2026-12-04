# Bau-Stand und Guthaben (`~/.cache/plattform/`)

Nicht Teil des Vaults. Drei Dateien beschreiben, wie es um das Bauen steht: offene PRs, Agenten, Warteschlange, nächste Version, Guthaben der Abos und der Stopp-Schalter. Geschrieben werden sie vom Skript `scripts/bau/stand.py` (bis 19. 11. `~/.local/bin/plattform-stand`). Lesen dürfen sie die Leitung, `~/.local/bin/plattform-uebergabe` und ab DASHBOARD-1 die App über `lern-core` (`docs/plan/dashboard-in-app.md`).

- **Ort:** `$HOME/.cache/plattform/` auf dem PC, auf dem gebaut wird. Auf anderen Geräten fehlt der Ordner, das ist kein Fehler.
- **Nicht im Vault, nicht in Git, nicht im Vault-Sync.** Die Dateien sind flüchtig und gehören zu genau einem Rechner. Sie sind nie Quelle der Wahrheit: Die stehen auf GitHub, in `AUFGABEN.md` und in den Protokollen der Agenten.
- **Schreiben:** nur `scripts/bau/stand.py`, atomar (`<name>.json.neu`, dann umbenennen), JSON mit sortierten Schlüsseln, Einzug 1, UTF-8. Kein Agent meldet sich selbst an oder ab, auch nicht über MCP: Die Agenten-Liste entsteht aus den Protokollen der Agenten, damit nichts vergessen werden kann.
- **Lesen ist tolerant:** Jedes Feld kann fehlen (ein Werkzeug war nicht erreichbar), unbekannte Felder werden übergangen. Eine unlesbare Datei gilt als fehlend, mit einer Meldung.
- **Aufgefrischt** wird alle zehn Minuten von einem Timer am PC (`scripts/bau/systemd/plattform-stand.timer`, seit 19. 11.). Wie alt die Datei ist, steht in `stand`.

## `bau.json`

```json
{
 "agenten": [
  {"art": "general-purpose", "aufgabe": "Bauer: BUEHNE-8 Claude sieht die Bühne", "ende": null, "modell": "claude-opus-5-5",
   "start": "2026-11-11T09:19:44.483Z", "still_min": 3, "stufe": "medium", "zustand": "laeuft"}
 ],
 "agenten_verlauf": [
  {"art": "general-purpose", "aufgabe": "Prüfer #261", "ende": "2026-11-11T09:25:27.618Z", "modell": "claude-opus-5-5",
   "start": "2026-11-11T09:19:44.483Z", "still_min": 15, "stufe": "medium", "zustand": "fertig"}
 ],
 "antigravity_laeuft": true,
 "gebaut": [
  {"am": "2026-11-11T09:22:02Z", "nr": 256, "repo": "lernplattform", "titel": "docs(ablauf): …", "url": "https://github.com/Oisela/lernplattform/pull/256"}
 ],
 "in_arbeit": [
  {"branch": "claude/ablauf-skripte", "entwurf": false, "nr": 261, "repo": "lernplattform", "titel": "feat(scripts): …",
   "url": "https://github.com/Oisela/lernplattform/pull/261", "urteil": ""}
 ],
 "laeufer": [{"modell": "Standard", "ordner": "wt-handschrift-1", "rolle": "Helfer", "seit_min": 42}],
 "platte_prozent": 61,
 "platte_voll": null,
 "release": {"aenderungen_seit": 4, "beispiele": ["8021a94 feat(app): …"], "inhalt_naechste": [{"nr": 182, "titel": "feat(app): …"}],
             "letzte": "v0.4.9", "naechste": "v0.4.10"},
 "stand": "2026-11-11T09:41:11+00:00",
 "warteschlange": [{"id": "PRUEFUNG-LINK-VERDECKT", "titel": ""}]
}
```

- `stand`: Zeitpunkt des Laufs, ISO mit Zeitzone (UTC).
- `in_arbeit`: offene PRs beider Repos. `repo` ist `lernplattform` oder `vault`, dazu `nr`, `titel`, `url`, `branch`, `entwurf` (bool), `urteil`, `modell` und `still_min` (unten).
- `gebaut`: die zuletzt gemergten PRs beider Repos, höchstens 15, neueste zuerst: `repo`, `nr`, `titel`, `am` (ISO), `url`.
- `warteschlange`: offene Karten mit dem Label `stueck` ohne `in arbeit` (`docs/ABLAUF.md`, „Karten auf GitHub“), höchstens 25: `id` (`#<nummer>`) und `titel`. Bis 19. 11. aus `AUFGABEN.md`.
- `release`: `letzte` (jüngster Tag, leer ohne Tag), `naechste` (nächste Patch-Version, leer ohne Tag), `aenderungen_seit` (Commits unter `app/` und `crates/` seit dem Tag), `beispiele` (bis 8 Zeilen `git log --oneline`), `inhalt_naechste` (`nr`, `titel` der PRs, die mit der nächsten Version kommen). Optional `hinweis` (ein Satz der Leitung).
- `agenten`: Claude-Agenten (Bauer, Prüfer, …) der Lernplattform, die noch nicht fertig sind, älteste zuerst. `art` (Agententyp), `aufgabe` (Beschreibung beim Start), `modell` und `stufe` (aus der letzten Antwort, sonst `null`), `start`, `ende` (`null`), `zustand` (`laeuft`; `unklar`, wenn das Protokoll seit über 45 Minuten still ist: abgestürzt oder Sitzung zu), `still_min` (Minuten seit der letzten Zeile).
- `agenten_verlauf`: fertige Agenten der letzten 48 Stunden, höchstens 30, zuletzt fertig zuerst, Felder wie oben mit `zustand: fertig` und `ende`.
- `laeufer`: laufende Antigravity-Prozesse: `rolle` (`Leitung` oder `Helfer`), `ordner` (Arbeitskopie), `modell` (`Standard` ohne Angabe), `seit_min`. `antigravity_laeuft` ist `true`, wenn die Liste nicht leer ist.
- `platte_prozent`: belegter Anteil der volleren der beiden Platten (`/` und `/mnt/daten`), ganze Zahl oder `null`.
- `platte_voll`: `null`, oder die Zeile von `scripts/bau/aufraeumen.py --platz`, wenn auf `/mnt/daten` auch nach dem Aufräumen weniger als 20 GB frei sind (dann startet die Warteschlange nichts); steht auch unter den Alarmen.
- `in_arbeit[].urteil`: das Wort des neuesten Urteils des Prüfers (`MERGEN`, `NACHBESSERN`, `WARTET`) oder leer; `modell`: die Modell-ID aus dem Abschnitt „Herkunft“ des PRs oder `null`; `still_min`: Minuten seit der letzten Änderung am PR.
- `stuecke` (seit 19. 11.): je Protokoll von `scripts/bau/stueck.py` aus den letzten 48 Stunden die neueste Zeile: `id`, `seit`, `schritt` (`schritt`, `start`, `bauer`, `pruefer`, `ende`), `angabe` (z. B. Rolle, Schlüssel, Modell und Stufe), `still_min` und `lebt` (bool: ein Lauf von `stueck.py` führt das Stück noch; steht das Protokoll nicht bei `ende` und lebt keiner, gibt es den Alarm „Spur tot“).
- `alarme` (seit 19. 11.): Liste kurzer deutscher Sätze, was ein Mensch ansehen sollte; leer heißt alles ruhig. Die Regeln stehen in `scripts/bau/systemd/README.md`.

## `guthaben.json`

```json
{
 "antigravity": {
  "gemini": {"fuenf_h_reset": "2026-11-11T14:41:19Z", "fuenf_h_uebrig": 100.0, "woche_reset": "2026-11-14T11:59:00Z", "woche_uebrig": 14.0},
  "argon": {"woche_reset": "2026-11-14T14:04:25Z", "woche_uebrig": 0.0}
 },
 "claude": {"fable_woche_reset": "Nov 13, 3pm (Europe/Vienna)", "fable_woche_reset_iso": "2026-11-13T14:00:00Z", "fable_woche_verbraucht": 47.0,
            "fuenf_h_reset": "2:20pm (Europe/Vienna)", "fuenf_h_reset_iso": "2026-11-11T13:20:00Z", "fuenf_h_verbraucht": 33.0,
            "woche_reset": "Nov 13, 3pm (Europe/Vienna)", "woche_reset_iso": "2026-11-13T14:00:00Z", "woche_verbraucht": 88.0},
 "stand": "2026-11-11T09:41:11+00:00"
}
```

- `claude`: Claude-Abo, Werte in Prozent **verbraucht**. Drei Fenster: `fuenf_h` (fehlt, wenn kein 5-Stunden-Fenster läuft), `woche` (alle Modelle) und `fable_woche` (Wochen-Topf für Fable, seit 25. 11.). `<fenster>_reset` ist Text, wie Claude Code ihn ausgibt, kein ISO-Datum; angezeigt wird er unverändert. `<fenster>_reset_iso` (seit 25. 11.) ist derselbe Zeitpunkt in UTC als ISO-Text (`2026-11-13T14:00:00Z`), berechnet von `reset_iso` in `scripts/bau/stand.py`; der Schlüssel fehlt, wenn der Text nicht lesbar war. Damit rechnet `scripts/bau/guthaben.py`.
- `antigravity`: je Modellgruppe (`gemini`, `argon`, `opus`) Werte in Prozent **übrig** (andersherum als bei Claude), Rücksetzzeitpunkte als ISO.
- Fehlt eine Gruppe oder ein Wert, war die Ausgabe des Werkzeugs nicht lesbar. Dann zeigt die App nichts dafür und rechnet nichts.

## `bau-pause`

Existiert die Datei, ist das Bauen pausiert (`docs/ABLAUF.md`, Entscheidung 27). Nur ihr Dasein zählt, der Inhalt nicht. Gesetzt und entfernt wird sie über `~/.local/bin/bau-schalter`.


## Daneben, nur Text (seit 19. 11.)

- `morgen.txt`: fünf Zeilen (gemergt in 24 Stunden, läuft, Alarm, offen, Guthaben der Woche). Wird bei jedem Lauf ersetzt.
- `guthaben-verlauf.jsonl`: je Lauf eine Zeile mit dem Inhalt von `guthaben.json`, nur angehängt. Daraus lässt sich nachrechnen, wohin Guthaben ging und was verfiel.
- `~/.cache/statuslicht/bau`: zwei Zeilen für eine Taste am Stream Deck: `Bau` und `ok` oder die Zahl der Alarme.
