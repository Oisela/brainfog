# Brain Fog

**Eine Lern-App, die dich zuerst selbst denken lässt.** Ein Tutor, der fragt, bevor er erklärt, ein Whiteboard, auf dem die Erklärung Schritt für Schritt entsteht, und alle Daten als lesbare Dateien auf dem eigenen Gerät.

Ich studiere Physik und baue die App für mein eigenes Studium. Sie ist offen, damit andere hineinschauen, daraus lernen und sie ab 1.0 selbst nutzen können.

[Startseite und Live-Demo](https://oisela.github.io/brainfog/) · [Releases](https://github.com/Oisela/brainfog/releases) · [English](README.md)

![Eine Lektion in Brain Fog: Der Tutor führt auf dem Whiteboard durch den Brewster-Winkel, mit einem Graphen zum Verstellen, einer Herleitung und einer Kontrollfrage](docs/bilder/readme/lesson.gif)

> [!IMPORTANT]
> **Brain Fog steht bei 0.8 und ist noch nicht für dich gedacht.** Die App läuft jeden Tag, aber für eine Person auf einem Rechner. Jede Woche ändert sich etwas, und manches weiter unten ist erst ein Entwurf. **1.0 ist die erste Version für andere**, mit einem viel einfacheren Einstieg. Bis dahin: umsehen, die Demo ausprobieren, später wiederkommen.

## Warum

Eine KI, die dir die Lösung gibt, fühlt sich nach Lernen an. Meistens ist es keins.

- Schülerinnen und Schüler mit normalem GPT-4 waren beim Üben 48 % besser. In der Prüfung ohne KI lagen sie 17 % unter denen, die nie eine hatten. Ein Tutor, der nur Hinweise gab, vermied den Schaden. ([Bastani et al., PNAS 2025](https://doi.org/10.1073/pnas.2422633122), rund 1.000 Schülerinnen und Schüler)
- In einer Physik-Vorlesung an der Uni brachte ein geführter KI-Tutor mehr als den doppelten Lernzuwachs einer aktiven Präsenzübung, in kürzerer Zeit. ([Kestin et al., Sci. Rep. 2025](https://doi.org/10.1038/s41598-025-97652-6), 194 Studierende)
- In der passiven Vorlesung hatten Studierende das Gefühl, mehr zu lernen, und lernten weniger. Anstrengung fühlt sich schlechter an, als sie ist. ([Deslauriers et al., PNAS 2019](https://doi.org/10.1073/pnas.1821936116))

Brain Fog ist um eine Regel gebaut, und sie steht im Code, nicht im Ermessen des Modells: **Dein eigener Versuch kommt zuerst.** Hilfe kommt in Stufen, und die Lösung bleibt gesperrt, bis du es versucht hast.

## Wie es aussieht

Die Bilder zeigen die echte App, gebaut aus dem aktuellen Code, mit den erfundenen Beispieldaten aus diesem Repo.

| | |
|---|---|
| ![Die Woche auf der Startseite als Kette kleiner Schritte, mit Fristen und Prüfungen](docs/bilder/readme/home.png) | ![Eine Karte mit Formel und den drei Antworten: wusste ich nicht, mit Mühe, sofort gewusst](docs/bilder/readme/review.png) |
| **Deine Woche** als Kette kleiner Schritte, mit Fristen und Prüfungen. | **Wiederholen** mit FSRS. Du bewertest dich selbst, die App plant. |

![Das ganze Whiteboard einer Lektion: ein Merksatz, ein Graph mit Regler, eine Herleitung und eine Kontrollfrage](docs/bilder/readme/board.png)

**Eine Lektion ist ein Whiteboard.** Der Tutor legt Kachel für Kachel: einen Merksatz, einen Graphen mit Regler, eine Herleitung Zeile für Zeile, eine Frage an dich. Du kannst darauf schreiben, zwischendurch fragen und später zurückkommen.

## Was heute geht

Täglich in Gebrauch, mit Ecken und Kanten:

- **Geführter Tutor.** Erst dein Versuch. Hilfe kommt als Leiter: die Stelle im Skriptum, die Theorie, eine Leitfrage, der erste Schritt. Der Kern zeigt keine Lösung vor einem Versuch.
- **Lektionen und Übungen auf dem Whiteboard.** Graphen mit Reglern, Herleitungen, 3D, Kontrollfragen. In der Übung wächst das Lösungsblatt Zeile für Zeile, und jede Zeile hält fest, woher sie kommt: von dir, aus einem Hinweis oder vom Tutor.
- **Wiederholen** mit FSRS-Karten und Multiple Choice. Fortschritt wird nie als Zahl gespeichert, sondern immer aus Logs berechnet, an die nur angehängt wird.
- **Planen.** Wochenplan je Fach, Fristen, Prüfungen, ein kurzer Check-in am Morgen und ein Check-out am Abend.
- **Deine eigenen Dateien.** PDFs und Markdown-Notizen mit LaTeX. Ein Fach-Ordner wird zum *Cortex*: Der Tutor weiß, welches Skriptum gilt, welche Schreibweise du nutzt und was die Prüfung verlangt.
- **Die App merkt sich, wo es hakte.** Was du allein konntest, wo du Hilfe brauchtest und was geholfen hat, wird je Thema aus den Logs gelesen, und der Tutor kann danach fragen.
- **Vorlesung aufnehmen.** Aufnehmen, beim Zuhören Marker setzen, die Marker danach aufarbeiten.
- **Offen für andere Werkzeuge.** Ein MCP-Server gibt Claude oder jedem anderen MCP-Programm dieselben Werkzeuge wie der App.
- **Deins.** Lesbare Dateien in einem Ordner, Sync über dein eigenes privates Git-Repo, Backups, signierte Updates, ein Klick zurück zur vorigen Version. Linux und Windows.

Den KI-Zugang bringst du selbst mit (API-Schlüssel oder MCP-Programm). Wiederholen, Planen, Dateien und das Whiteboard gehen auch ohne.

## Was noch ein Entwurf ist

Die neue **Gehirn-Seite** und die **Cortex-Werkstatt** in der [Demo](https://oisela.github.io/brainfog/) zeigen, wohin es geht. Sie laufen mit festen Beispieldaten und sind noch nicht mit dem Tutor verbunden.

![Entwurf: ein 3D-Gehirn zeigt, was der Tutor über dich gelernt hat, mit den sechs Gedächtnissen G1 bis G6](docs/bilder/readme/brain.gif)

| Idee | Stand |
|---|---|
| Ein 3D-Gehirn zeigt, was der Tutor über dich gelernt hat | nur Bild, Beispieldaten |
| Sechs Gedächtnisse (G1 bis G6), von festen Lehrregeln bis zu deinem persönlichen Stil | Fach-Regeln (G4) und Themen-Stand aus den Logs (G5) gibt es im Kern; die Seite zeigt Beispieldaten, der Rest ist Entwurf |
| Ein Assembler packt nur das Wichtige in ein kurzes Briefing für den Tutor | Entwurf |
| Ein Katalog mit 21 Kachel-Mustern, von denen der Tutor die besten drei bekommt | Entwurf; der echte Tutor hat heute 6 Vorlagen |
| A/B-Training: Wähle die Erklärung, die dir besser hilft | die Wahl wird gespeichert, ändert den Tutor aber noch nicht |
| Eine Hintergrund-Prüfung schlägt kleine Regeländerungen vor, jede mit Rückgängig | Entwurf |

![Entwurf: wie der Cortex als System arbeiten soll](docs/bilder/readme/workshop.png)

## Was 1.0 heißt

1.0 ist der Punkt, an dem ich einer Mitstudentin sagen würde: Installier es.

- ein erster Start in Minuten, nicht an einem Abend
- viel weniger Schalter und Ansichten
- die Entwürfe oben sind echt oder weg

Kein Datum. Fertig ist es, wenn es funktioniert.

## Aufbau

```
          Desktop-App (Tauri 2, React)
 lern-cli (Terminal) ──────┐
 lern-mcp (Claude, MCP) ───┤
                           ▼
                  lern-core (Rust)
          Format · Logs · Index · Sync · FSRS
                           ▼
        Vault-Ordner (Markdown, JSONL)  ⇄  Git
```

Ein Rust-Kern kennt die Regeln. App, Kommandozeile und MCP-Server benutzen alle denselben Kern, also wirkt jeder Fix überall. Was sich rechnen lässt, rechnet der Code; die KI bekommt fertige Daten und formuliert nur.

| Ordner | Inhalt |
|---|---|
| `crates/lern-core` | die ganze Logik: Vault, Datenformat, Logs, Index, Sync, FSRS, Import |
| `crates/lern-cli` | Kommandozeile `lern` |
| `crates/lern-mcp` | MCP-Server |
| `app/` | Desktop-App, nur Oberfläche |
| `typen/` | aus Rust erzeugte TypeScript-Typen (`scripts/typen.sh`) |
| `docs/FORMAT.md`, `docs/format/` | das Datenformat des Vaults, verbindlich |
| `docs/beispiel/` | Beispiel-Vault mit erfundenen Inhalten, auf dem die Tests laufen |

Code und Kommentare sind auf Englisch, Oberfläche und Dokumente auf Deutsch.

## Trotzdem ausprobieren

Im [neuesten Release](https://github.com/Oisela/brainfog/releases/latest) liegen ein AppImage für Linux und ein Installer für Windows. Rechne mit Ecken und Kanten, und sichere alles, was dir wichtig ist.

Aus dem Quelltext bauen und testen:

```bash
cargo fmt --all
cargo clippy --all-targets -- -D warnings
cargo test --all
cd app && npm ci && npm run build && npm test
```

Einen Linux-Rechner einrichten: `scripts/setup-linux.sh`.

## Mitmachen

Pull Requests sind willkommen. Jeder PR läuft durch die Prüfläufe (`.github/workflows/ci.yml`) und wird geprüft, bevor er gemergt wird. Neue Logik kommt mit Tests. Änderungen am Datenformat beginnen in `docs/FORMAT.md`.

Persönliche Daten, Lerndaten und Schlüssel gehören nie in dieses Repo. Der Prüflauf „Namen“ hält PRs auf, die Wörter einer privaten Liste enthalten.

## Lizenz

[PolyForm Noncommercial 1.0.0](LICENSE): Nutzen, Verändern und Weitergeben sind erlaubt, kommerzielle Nutzung nicht.
