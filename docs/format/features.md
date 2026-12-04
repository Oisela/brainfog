# Features (`features.json`)

Additiv seit 12. 11., keine Versionserhöhung des Vaults. Eine Datei im Wurzelordner des Vaults listet die großen Features der Plattform, je mit einem Satz, wozu es da ist, seinem Status und den Unterpunkten, die es können muss. Die App zeigt sie unter Bau › Features als Kacheln, der Nutzer schreibt Kommentare dazu.

**Warum im Vault und nicht neben `bau.json`:** Die Liste ist keine flüchtige Momentaufnahme eines Rechners (`docs/format/plattform-stand.md`), sondern ein Stand, den der Nutzer auf jedem Gerät sehen und kommentieren soll. Die Kommentare liegen als Feedback ohnehin im Vault, so synchronisiert beides zusammen.

Die App liest die Datei nur. Geschrieben wird sie als Ganzes über die MCP-Brücke (`features_schreiben`, `docs/MCP.md`); wer sie wann pflegt, regelt `docs/ABLAUF.md`. Eine Startfassung liegt im Code-Repo unter `docs/beispiel/features.json`.

## Form
JSON, hübsch formatiert mit 2 Leerzeichen Einzug, Schlüssel sortiert (Regel 8):

```json
{
  "durchgesehen_am": "2026-11-12",
  "features": [
    {
      "id": "brett",
      "name": "Brett",
      "status": "in-arbeit",
      "unterpunkte": [
        {
          "da": true,
          "id": "bleibt-erhalten",
          "name": "Brett bleibt erhalten"
        }
      ],
      "zweck": "Die Grundplattform: eine Fläche, auf der Tutor und du gemeinsam erklären."
    }
  ],
  "schema": 1
}
```

- `durchgesehen_am` (optional): wann die Liste zuletzt durchgesehen wurde, ISO-Datum.
- `schema`: Version dieses Formats, heute `1`; fehlt es, gilt `1`.
- `features`: in der Reihenfolge, in der die App sie zeigt.
  - `id` (Pflicht): 1 bis 40 Zeichen aus `a-z`, `0-9` und `-`, eindeutig in der Datei. **Ändert sich nie**, auch wenn `name` sich ändert, denn Kommentare zeigen darauf. Ein Feature, das wegfällt, behält seine `id` für immer; sie wird nie für ein anderes verwendet.
  - `name` (Pflicht), `zweck` (ein Satz).
  - `status`: `geplant`, `in-arbeit`, `zum-testen` oder `fertig`. Ein anderes Wort zeigt die App so, wie es dasteht.
  - `unterpunkte`: je `id` (Pflicht, gleiche Zeichen, eindeutig im Feature; in zwei Features darf dieselbe stehen), `name` (Pflicht) und `da` (`true`: kann die Plattform heute; fehlt oder `false`: fehlt noch).
- Unbekannte Felder werden beim Lesen übergangen und beim Schreiben über `features_schreiben` nicht übernommen.

## Lesen und Prüfen
`lern_core::features::lies` (Tauri-Befehl `features_liste`, MCP `features_liste`); Lesen und Schreiben prüfen mit derselben Funktion `features::aus_text`. Fehlt die Datei, ist die Liste leer (`vorhanden: false`), und die App sagt freundlich, dass es noch keine gibt. Abgelehnt wird mit einer Meldung, die den Dateinamen nennt: kein gültiges JSON, eine fehlende Pflicht-`id`, eine leere, ungültige oder doppelte `id`, ein symbolischer Link. **Ein höheres `schema`** als das, das die App kennt, wird ebenfalls abgelehnt („App aktualisieren“), statt eine neuere Datei falsch zu lesen.

## Kommentare
Ein Kommentar ist ein gewöhnliches Feedback (`docs/format/feedback.md`) in `eingang/feedback/`, kein eigener Speicher. Die App schreibt es über denselben Weg wie den Feedback-Dialog, mit `ansicht: bau/features` und zwei zusätzlichen Feldern im Frontmatter:
- `feature`: die `id` des Features,
- `unterpunkt` (optional): die `id` des Unterpunkts; fehlt er, gilt der Kommentar der ganzen Kachel.

Die Kommentare bleiben unter der Kachel bzw. dem Unterpunkt stehen, mit Datum (`erstellt`) und, wenn es eine gibt, der Antwort der Leitung. Ein Kommentar, dessen `feature` oder `unterpunkt` es nicht mehr gibt, steht in Bau › Feedback weiter, an einer Kachel nicht.

`feedback_liste` (MCP) liefert bei solchen Einträgen `feature`, `unterpunkt` und den ganzen `text` mit, bei anderen fehlen die drei Felder. Beantwortet wird wie jedes Feedback mit `feedback_beantworten`. Ältere Versionen der App lesen solche Feedbacks wie jedes andere und übergehen die beiden Felder.
