# Brain Fog Web Clipper (Chrome / Chromium MV3)

Speichert markierte Textstellen aus dem Web als saubere Markdown-Clips mit YAML-Frontmatter für Brain Fog (`<vault>/eingang/web-clips/`).

## Installation (entpackte Erweiterung)

1. In Chrome oder Chromium `chrome://extensions` öffnen.
2. Oben rechts **Entwicklermodus** (*Developer mode*) aktivieren.
3. **Entpackte Erweiterung laden** (*Load unpacked*) wählen.
4. Diesen Ordner (`extensions/chrome-clipper`) auswählen.

## Nutzung

- **Kontextmenü:** Text auf einer Webseite markieren → Rechtsklick → **„In Brain Fog merken“**.
- **Popup:** Auf das Erweiterungssymbol klicken, um Titel, URL, Markierung, optionale Notiz und Tags zu prüfen oder zu ergänzen.

### Übergabe an Brain Fog

1. Die Erweiterung sendet den Clip per `POST http://127.0.0.1:17420/clip` (Port im Popup konfigurierbar) an die laufende App.
2. Ist die App nicht erreichbar, lädt die Erweiterung den Clip automatisch als `.md`-Datei herunter (`brainfog-clips/<datum>-<slug>-<kurzid>.md`), die direkt in `<vault>/eingang/web-clips/` abgelegt werden kann.

## Tests

```bash
node --test extensions/chrome-clipper/clipper.test.mjs
```
